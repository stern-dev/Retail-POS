import {
  FileState,
  GoogleGenAI,
  ThinkingLevel,
  Type,
  createPartFromUri,
} from '@google/genai';
import type { Part } from '@google/genai';
import {
  DOCUMENT_UPLOAD_MAX_BYTES,
  MAX_QA_HISTORY_TURNS,
  MAX_QUESTION_CHARS,
  resolveSupportedDocumentMeta,
  sanitizeDocumentAnalysisResult,
  selectGeminiUploadTransport,
  validateDocumentBufferSignature,
} from '../src/lib/documentAnalysis.ts';
import type {
  DocumentAnalysisResult,
  DocumentFocusPreset,
  DocumentQaTurn,
  SupportedDocumentMeta,
} from '../src/lib/documentAnalysis.ts';

export const GEMINI_DOCUMENT_MODEL = 'gemini-4-hydrogen';

export class DocumentApiError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'DocumentApiError';
    this.status = status;
  }
}

export function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    throw new DocumentApiError(
      503,
      'Gemini API key is not configured on the server. Add GEMINI_API_KEY in Settings > Secrets.',
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

export interface ValidatedUploadPayload {
  fileName: string;
  meta: SupportedDocumentMeta;
  cleanBase64: string;
  buffer: Buffer;
  transportMode: 'inline' | 'files_api';
}

export function validateIncomingDocumentPayload(input: {
  fileName?: unknown;
  mimeType?: unknown;
  dataBase64?: unknown;
}): ValidatedUploadPayload {
  const fileName = typeof input.fileName === 'string' ? input.fileName.trim() : '';
  const providedMime = typeof input.mimeType === 'string' ? input.mimeType.trim() : '';
  const rawBase64 = typeof input.dataBase64 === 'string' ? input.dataBase64.trim() : '';

  if (!fileName) {
    throw new DocumentApiError(400, 'Please select a file to analyze.');
  }

  const meta = resolveSupportedDocumentMeta(fileName, providedMime);
  if (!meta) {
    throw new DocumentApiError(
      400,
      'Unsupported file type. Upload a PDF (.pdf), Word (.docx), Excel (.xlsx), or PowerPoint (.pptx) document.',
    );
  }

  if (!rawBase64) {
    throw new DocumentApiError(400, 'Uploaded file content is empty.');
  }

  const cleanBase64 = rawBase64.includes(',') ? rawBase64.slice(rawBase64.indexOf(',') + 1) : rawBase64;
  if (!/^[A-Za-z0-9+/=\r\n]+$/.test(cleanBase64)) {
    throw new DocumentApiError(400, 'Uploaded file payload is corrupted.');
  }

  const buffer = Buffer.from(cleanBase64, 'base64');
  if (buffer.length === 0) {
    throw new DocumentApiError(400, 'Uploaded file is empty.');
  }
  if (buffer.length > DOCUMENT_UPLOAD_MAX_BYTES) {
    throw new DocumentApiError(413, 'File exceeds the 40 MB maximum upload size.');
  }

  if (!validateDocumentBufferSignature(buffer, meta.extension)) {
    throw new DocumentApiError(
      400,
      `The file "${fileName}" does not match a valid ${meta.label} format.`,
    );
  }

  return {
    fileName,
    meta,
    cleanBase64,
    buffer,
    transportMode: selectGeminiUploadTransport(buffer.length),
  };
}

interface PreparedDocumentHandle {
  part: Part;
  transportMode: 'inline' | 'files_api';
  cleanup: () => Promise<void>;
}

async function prepareDocumentPart(
  ai: GoogleGenAI,
  payload: ValidatedUploadPayload,
): Promise<PreparedDocumentHandle> {
  if (payload.transportMode === 'inline') {
    return {
      part: {
        inlineData: {
          mimeType: payload.meta.mimeType,
          data: payload.cleanBase64,
        },
      },
      transportMode: 'inline',
      cleanup: async () => {},
    };
  }

  const blob = new Blob([new Uint8Array(payload.buffer)], { type: payload.meta.mimeType });
  let uploaded = await ai.files.upload({
    file: blob,
    config: {
      mimeType: payload.meta.mimeType,
      displayName: payload.fileName.slice(0, 120),
    },
  });

  const remoteName = uploaded.name;
  let attempts = 0;
  while (remoteName && uploaded.state === FileState.PROCESSING && attempts < 15) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    uploaded = await ai.files.get({ name: remoteName });
    attempts += 1;
  }

  if (uploaded.state === FileState.FAILED || !uploaded.uri) {
    if (remoteName) {
      await ai.files.delete({ name: remoteName }).catch(() => {});
    }
    throw new DocumentApiError(422, 'The document could not be processed by Gemini.');
  }

  return {
    part: createPartFromUri(uploaded.uri, uploaded.mimeType || payload.meta.mimeType),
    transportMode: 'files_api',
    cleanup: async () => {
      if (remoteName) {
        await ai.files.delete({ name: remoteName }).catch(() => {});
      }
    },
  };
}

function describeFocusInstruction(focus: DocumentFocusPreset): string {
  switch (focus) {
    case 'sales_report':
      return 'Prioritize revenue totals, period-over-period comparisons, category performance, margin/cost insights, and operational takeaways.';
    case 'spreadsheet':
      return 'Prioritize extracting clean structured tables, column headers, totals/subtotals, top rows, and quantitative comparisons.';
    case 'presentation':
      return 'Prioritize slide-by-slide executive findings, reported KPIs, strategic recommendations, and next steps.';
    default:
      return 'Provide a crisp executive overview, salient quantitative metrics, and any structured tables present in the document.';
  }
}

export function normalizeFocusPreset(raw: unknown): DocumentFocusPreset {
  if (
    raw === 'sales_report' ||
    raw === 'spreadsheet' ||
    raw === 'presentation' ||
    raw === 'general'
  ) {
    return raw;
  }
  return 'sales_report';
}

export function mapGeminiError(err: unknown): DocumentApiError {
  if (err instanceof DocumentApiError) return err;
  const msg = err instanceof Error ? err.message : String(err);
  const statusMatch = /\b(400|401|403|404|413|429|500|502|503|504)\b/.exec(msg);
  const rawStatus = statusMatch ? Number.parseInt(statusMatch[1], 10) : 500;

  if (/API_KEY_INVALID|PERMISSION_DENIED/i.test(msg) || rawStatus === 403) {
    return new DocumentApiError(
      403,
      'Gemini API key was rejected. Check GEMINI_API_KEY in Settings > Secrets.',
    );
  }
  if (/UNAVAILABLE|high demand|overloaded/i.test(msg) || rawStatus === 503) {
    return new DocumentApiError(
      503,
      'Gemini is temporarily busy due to high demand. Please try again in a moment.',
    );
  }
  if (/RESOURCE_EXHAUSTED|quota/i.test(msg) || rawStatus === 429) {
    return new DocumentApiError(
      429,
      'Gemini free-tier quota limit reached temporarily. Please wait a moment and try again.',
    );
  }
  if (/NOT_FOUND/i.test(msg) || rawStatus === 404) {
    return new DocumentApiError(
      502,
      'Requested Gemini model or uploaded file reference was unavailable.',
    );
  }
  if (/MIME|unsupported/i.test(msg)) {
    return new DocumentApiError(
      400,
      'This document encoding or layout could not be parsed. Try exporting a fresh PDF or Office file.',
    );
  }
  const cleanMsg = msg.trim().startsWith('{')
    ? 'Gemini could not complete this request right now. Please try again.'
    : msg;
  return new DocumentApiError(
    rawStatus >= 400 && rawStatus < 600 ? rawStatus : 500,
    cleanMsg || 'Failed to complete request with Gemini.',
  );
}

const ANALYSIS_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    documentTitle: {
      type: Type.STRING,
      description: 'Concise title derived from the document header or filename.',
    },
    documentKind: {
      type: Type.STRING,
      description: 'Short category such as Sales Report, Financial Spreadsheet, or Business Presentation.',
    },
    executiveSummary: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: '4 to 6 crisp, factual bullet points summarizing key takeaways grounded in the file.',
    },
    keyMetrics: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          label: { type: Type.STRING },
          value: { type: Type.STRING },
          context: { type: Type.STRING },
        },
        required: ['label', 'value'],
      },
      description: 'Up to 8 quantitative figures directly stated in the document.',
    },
    extractedTables: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          title: { type: Type.STRING },
          columns: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
          rows: {
            type: Type.ARRAY,
            items: {
              type: Type.ARRAY,
              items: { type: Type.STRING },
            },
          },
          summaryNote: { type: Type.STRING },
        },
        required: ['title', 'columns', 'rows'],
      },
      description: 'Up to 3 structured tables extracted from spreadsheets, PDFs, or slides (max 25 rows each).',
    },
    actionItems: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: 'Up to 5 actionable insights or follow-ups for store management.',
    },
    suggestedQuestions: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
      description: '3 concise follow-up questions the manager can ask about this document.',
    },
    initialAnswer: {
      type: Type.STRING,
      description: 'Direct answer to the optional initial question, or empty string if none was asked.',
    },
  },
  required: [
    'documentTitle',
    'documentKind',
    'executiveSummary',
    'keyMetrics',
    'extractedTables',
    'actionItems',
    'suggestedQuestions',
  ],
};

export async function analyzeUploadedDocument(params: {
  fileName: string;
  mimeType?: string;
  dataBase64: string;
  focusPreset?: unknown;
  initialQuestion?: unknown;
}): Promise<DocumentAnalysisResult> {
  const validated = validateIncomingDocumentPayload(params);
  const focus = normalizeFocusPreset(params.focusPreset);
  const initialQuestion =
    typeof params.initialQuestion === 'string'
      ? params.initialQuestion.trim().slice(0, MAX_QUESTION_CHARS)
      : '';

  const ai = getGeminiClient();
  const handle = await prepareDocumentPart(ai, validated);

  try {
    const promptLines = [
      `Analyze the attached ${validated.meta.label} named "${validated.fileName}".`,
      describeFocusInstruction(focus),
      'Extract only facts, figures, and tables present in the uploaded file. Never invent or extrapolate unstated numbers.',
      'For extractedTables, ensure every row has the same number of string cells as its columns array.',
    ];
    if (initialQuestion) {
      promptLines.push(`Also answer this specific question in initialAnswer: "${initialQuestion}"`);
    }

    const response = await ai.models.generateContent({
      model: GEMINI_DOCUMENT_MODEL,
      contents: {
        parts: [handle.part, { text: promptLines.join('\n') }],
      },
      config: {
        systemInstruction:
          'You are a retail and business document analyst for a store owner/manager. Return concise, strictly grounded JSON matching the schema. Do not fabricate missing figures.',
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        responseMimeType: 'application/json',
        responseSchema: ANALYSIS_RESPONSE_SCHEMA,
      },
    });

    const rawText = (response.text ?? '').trim();
    if (!rawText) {
      throw new DocumentApiError(502, 'Gemini returned an empty response for this document.');
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawText);
    } catch {
      throw new DocumentApiError(502, 'Unable to parse structured document summary output.');
    }

    return sanitizeDocumentAnalysisResult(
      parsedJson,
      validated.fileName,
      validated.meta.label,
      handle.transportMode,
    );
  } catch (err) {
    throw mapGeminiError(err);
  } finally {
    await handle.cleanup();
  }
}

export async function askUploadedDocumentQuestion(params: {
  fileName: string;
  mimeType?: string;
  dataBase64: string;
  question: unknown;
  history?: unknown;
}): Promise<{ answer: string; transportMode: 'inline' | 'files_api' }> {
  const question =
    typeof params.question === 'string' ? params.question.trim().slice(0, MAX_QUESTION_CHARS) : '';
  if (!question) {
    throw new DocumentApiError(400, 'Please enter a question about the document.');
  }

  const validated = validateIncomingDocumentPayload(params);
  const rawHistory = Array.isArray(params.history) ? params.history : [];
  const safeHistory: DocumentQaTurn[] = [];
  for (const item of rawHistory.slice(-MAX_QA_HISTORY_TURNS)) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    if ((rec.role === 'user' || rec.role === 'assistant') && typeof rec.text === 'string') {
      const clean = rec.text.trim().slice(0, 2000);
      if (clean) safeHistory.push({ role: rec.role, text: clean });
    }
  }

  const ai = getGeminiClient();
  const handle = await prepareDocumentPart(ai, validated);

  try {
    const conversationContext =
      safeHistory.length > 0
        ? `Prior Q&A context:\n${safeHistory
            .map((t) => `${t.role === 'user' ? 'Manager' : 'Analyst'}: ${t.text}`)
            .join('\n')}\n\n`
        : '';

    const promptText = `${conversationContext}Answer the manager's question strictly using the attached ${validated.meta.label} ("${validated.fileName}"). Cite exact sheet names, slide titles, headings, or numbers when present, and clearly state if the file does not contain the requested information.\n\nQuestion: ${question}`;

    const response = await ai.models.generateContent({
      model: GEMINI_DOCUMENT_MODEL,
      contents: {
        parts: [handle.part, { text: promptText }],
      },
      config: {
        systemInstruction:
          'You are a concise, factual retail business analyst answering questions grounded strictly in the attached document. Never fabricate figures.',
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      },
    });

    const answer = (response.text ?? '').trim();
    if (!answer) {
      throw new DocumentApiError(502, 'Gemini returned an empty answer. Please try again.');
    }

    return { answer, transportMode: handle.transportMode };
  } catch (err) {
    throw mapGeminiError(err);
  } finally {
    await handle.cleanup();
  }
}
