import http from 'node:http';
import { describe, expect, it, vi } from 'vitest';
import {
  DOCUMENT_UPLOAD_MAX_BYTES,
  INLINE_DATA_MAX_BYTES,
  resolveSupportedDocumentMeta,
  sanitizeDocumentAnalysisResult,
  selectGeminiUploadTransport,
  validateDocumentBufferSignature,
} from '../lib/documentAnalysis';
import { HttpAuthError } from '../../server/firebaseAuth';
import {
  DocumentApiError,
  mapGeminiError,
  validateIncomingDocumentPayload,
} from '../../server/geminiDocuments';
import { createApiApp } from '../../server';

function makeFakePdfBase64(): string {
  return Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF', 'utf8').toString('base64');
}

function makeFakeZipBase64(): string {
  return Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00]).toString('base64');
}

async function sendJsonRequest(
  server: http.Server,
  path: string,
  options: { method?: string; headers?: Record<string, string>; body?: unknown },
): Promise<{ status: number; json: Record<string, unknown> }> {
  const address = server.address();
  if (!address || typeof address === 'string') {
    throw new Error('Test server has no bound port');
  }
  const url = `http://127.0.0.1:${address.port}${path}`;
  const res = await fetch(url, {
    method: options.method ?? 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers ?? {}),
    },
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const json = (await res.json()) as Record<string, unknown>;
  return { status: res.status, json };
}

describe('documentAnalysis validation, transport routing & server API routes', () => {
  it('resolves supported PDF, Word, Excel, and PowerPoint MIME types and rejects unsupported files', () => {
    expect(resolveSupportedDocumentMeta('Q4-Sales.pdf', 'application/pdf')).toEqual({
      extension: 'pdf',
      mimeType: 'application/pdf',
      label: 'PDF Document',
    });
    expect(resolveSupportedDocumentMeta('weekly-sales.xlsx', 'application/octet-stream')).toEqual({
      extension: 'xlsx',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      label: 'Excel Spreadsheet',
    });
    expect(resolveSupportedDocumentMeta('store-brief.docx', '')).toEqual({
      extension: 'docx',
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      label: 'Word Document',
    });
    expect(resolveSupportedDocumentMeta('board-deck.pptx', '')).toEqual({
      extension: 'pptx',
      mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      label: 'PowerPoint Deck',
    });

    expect(resolveSupportedDocumentMeta('notes.txt', 'text/plain')).toBeNull();
    expect(resolveSupportedDocumentMeta('malware.exe', 'application/x-msdownload')).toBeNull();
    expect(resolveSupportedDocumentMeta('spoofed.pdf', 'text/html')).toBeNull();
  });

  it('validates binary file signatures and transport threshold routing', () => {
    const pdfBytes = Buffer.from('%PDF-1.7 test', 'utf8');
    const zipBytes = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00]);
    const txtBytes = Buffer.from('plain text masquerading', 'utf8');

    expect(validateDocumentBufferSignature(pdfBytes, 'pdf')).toBe(true);
    expect(validateDocumentBufferSignature(txtBytes, 'pdf')).toBe(false);
    expect(validateDocumentBufferSignature(zipBytes, 'xlsx')).toBe(true);
    expect(validateDocumentBufferSignature(txtBytes, 'docx')).toBe(false);

    expect(selectGeminiUploadTransport(5 * 1024 * 1024)).toBe('inline');
    expect(selectGeminiUploadTransport(INLINE_DATA_MAX_BYTES)).toBe('inline');
    expect(selectGeminiUploadTransport(INLINE_DATA_MAX_BYTES + 1)).toBe('files_api');
    expect(DOCUMENT_UPLOAD_MAX_BYTES).toBe(40 * 1024 * 1024);
  });

  it('validates server upload payloads and sanitizes structured analysis outputs', () => {
    const validXlsx = validateIncomingDocumentPayload({
      fileName: 'sales-q4.xlsx',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      dataBase64: makeFakeZipBase64(),
    });
    expect(validXlsx.meta.extension).toBe('xlsx');
    expect(validXlsx.transportMode).toBe('inline');

    expect(() =>
      validateIncomingDocumentPayload({
        fileName: 'bad.pdf',
        mimeType: 'application/pdf',
        dataBase64: Buffer.from('not-a-pdf', 'utf8').toString('base64'),
      }),
    ).toThrow(DocumentApiError);

    const sanitized = sanitizeDocumentAnalysisResult(
      {
        documentTitle: '  Q4 Retail Performance  ',
        documentKind: 'Excel Spreadsheet',
        executiveSummary: ['Revenue rose 14% YoY.', '', 123],
        keyMetrics: [
          { label: 'Net Sales', value: '$142,500', context: 'Q4 total' },
          { label: '', value: 'ignored' },
        ],
        extractedTables: [
          {
            title: 'Top Categories',
            columns: ['Category', 'Revenue'],
            rows: [['Coffee', '$82,000'], ['Home']],
          },
        ],
        actionItems: ['Restock dark roast beans before weekend'],
        suggestedQuestions: ['What was the lowest margin SKU?'],
      },
      'fallback.xlsx',
      'Excel Spreadsheet',
      'inline',
    );

    expect(sanitized.documentTitle).toBe('Q4 Retail Performance');
    expect(sanitized.executiveSummary).toEqual(['Revenue rose 14% YoY.']);
    expect(sanitized.keyMetrics).toEqual([
      { label: 'Net Sales', value: '$142,500', context: 'Q4 total' },
    ]);
    expect(sanitized.extractedTables[0].rows).toEqual([
      ['Coffee', '$82,000'],
      ['Home', ''],
    ]);
    expect(mapGeminiError(new Error('429 RESOURCE_EXHAUSTED')).status).toBe(429);
  });

  it('enforces Bearer auth and Owner/Manager RBAC on /api/documents/analyze and /api/documents/ask', async () => {
    const analyzeMock = vi.fn().mockResolvedValue(
      sanitizeDocumentAnalysisResult(
        {
          documentTitle: 'November Sales Summary',
          documentKind: 'PDF Document',
          executiveSummary: ['Total gross sales reached $48,200.'],
          keyMetrics: [{ label: 'Gross Sales', value: '$48,200' }],
          extractedTables: [],
          actionItems: [],
          suggestedQuestions: ['How did weekend sales compare?'],
        },
        'nov-sales.pdf',
        'PDF Document',
        'inline',
      ),
    );
    const askMock = vi.fn().mockResolvedValue({
      answer: 'Weekend sales contributed 54% of monthly revenue.',
      transportMode: 'inline',
    });

    const app = createApiApp({
      verifyToken: vi.fn().mockResolvedValue({
        uid: 'uid-mgr',
        email: 'mgr@store.test',
        name: 'Morgan',
      }),
      assertRole: vi.fn().mockImplementation(async ({ uid }) => {
        if (uid === 'uid-cashier') {
          throw new HttpAuthError(
            403,
            'Only store owners and managers can analyze uploaded documents.',
          );
        }
        return 'manager';
      }),
      analyzeDocument: analyzeMock,
      askDocument: askMock,
    });

    const server = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
      // Missing auth header -> 401
      const noAuth = await sendJsonRequest(server, '/api/documents/analyze', {
        body: { storeId: 'store-1', fileName: 'nov.pdf', dataBase64: makeFakePdfBase64() },
      });
      expect(noAuth.status).toBe(401);

      // Authenticated Manager -> 200 analyze
      const okAnalyze = await sendJsonRequest(server, '/api/documents/analyze', {
        headers: { Authorization: 'Bearer valid-token' },
        body: {
          storeId: 'store-1',
          fileName: 'nov.pdf',
          mimeType: 'application/pdf',
          dataBase64: makeFakePdfBase64(),
          focusPreset: 'sales_report',
        },
      });
      expect(okAnalyze.status).toBe(200);
      expect(
        (okAnalyze.json.analysis as { documentTitle: string }).documentTitle,
      ).toBe('November Sales Summary');
      expect(analyzeMock).toHaveBeenCalledTimes(1);

      // Authenticated Manager -> 200 ask
      const okAsk = await sendJsonRequest(server, '/api/documents/ask', {
        headers: { Authorization: 'Bearer valid-token' },
        body: {
          storeId: 'store-1',
          fileName: 'nov.pdf',
          mimeType: 'application/pdf',
          dataBase64: makeFakePdfBase64(),
          question: 'How did weekend sales compare?',
          history: [],
        },
      });
      expect(okAsk.status).toBe(200);
      expect(okAsk.json.answer).toBe('Weekend sales contributed 54% of monthly revenue.');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
