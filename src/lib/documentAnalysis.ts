export type SupportedDocExtension = 'pdf' | 'docx' | 'xlsx' | 'pptx';

export type DocumentFocusPreset = 'sales_report' | 'spreadsheet' | 'presentation' | 'general';

export interface SupportedDocumentMeta {
  extension: SupportedDocExtension;
  mimeType: string;
  label: string;
}

export interface DocumentKeyMetric {
  label: string;
  value: string;
  context?: string;
}

export interface DocumentExtractedTable {
  title: string;
  columns: string[];
  rows: string[][];
  summaryNote?: string;
}

export interface DocumentAnalysisResult {
  documentTitle: string;
  documentKind: string;
  executiveSummary: string[];
  keyMetrics: DocumentKeyMetric[];
  extractedTables: DocumentExtractedTable[];
  actionItems: string[];
  suggestedQuestions: string[];
  initialAnswer?: string;
  transportMode: 'inline' | 'files_api';
  analyzedAtIso: string;
}

export interface DocumentQaTurn {
  role: 'user' | 'assistant';
  text: string;
}

export const INLINE_DATA_MAX_BYTES = 14 * 1024 * 1024;
export const DOCUMENT_UPLOAD_MAX_BYTES = 40 * 1024 * 1024;
export const MAX_QA_HISTORY_TURNS = 10;
export const MAX_QUESTION_CHARS = 1000;

export const SUPPORTED_DOCUMENT_ACCEPT =
  '.pdf,.docx,.xlsx,.pptx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.openxmlformats-officedocument.presentationml.presentation';

const EXTENSION_META_MAP: Record<SupportedDocExtension, SupportedDocumentMeta> = {
  pdf: {
    extension: 'pdf',
    mimeType: 'application/pdf',
    label: 'PDF Document',
  },
  docx: {
    extension: 'docx',
    mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    label: 'Word Document',
  },
  xlsx: {
    extension: 'xlsx',
    mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    label: 'Excel Spreadsheet',
  },
  pptx: {
    extension: 'pptx',
    mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    label: 'PowerPoint Deck',
  },
};

const VALID_MIME_TO_EXTENSION: Record<string, SupportedDocExtension> = {
  'application/pdf': 'pdf',
  'application/x-pdf': 'pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': 'pptx',
};

export const DOCUMENT_FOCUS_OPTIONS: Array<{
  id: DocumentFocusPreset;
  label: string;
  hint: string;
}> = [
  {
    id: 'sales_report',
    label: 'Sales & Financial',
    hint: 'Revenue KPIs, period variance, category mix, and margin trends',
  },
  {
    id: 'spreadsheet',
    label: 'Spreadsheet Tables',
    hint: 'Structured rows, totals, SKU/category performance, and anomalies',
  },
  {
    id: 'presentation',
    label: 'Presentation Deck',
    hint: 'Slide takeaways, core figures, and strategic action items',
  },
  {
    id: 'general',
    label: 'General Overview',
    hint: 'Balanced summary, key numbers, and structured highlights',
  },
];

export function resolveSupportedDocumentMeta(
  fileName: string,
  providedMimeType?: string | null,
): SupportedDocumentMeta | null {
  const cleanName = fileName.trim().toLowerCase();
  const lastDot = cleanName.lastIndexOf('.');
  const extRaw = lastDot >= 0 ? cleanName.slice(lastDot + 1) : '';
  const normalizedMime = (providedMimeType ?? '').trim().toLowerCase().split(';')[0];

  if (
    extRaw === 'pdf' ||
    extRaw === 'docx' ||
    extRaw === 'xlsx' ||
    extRaw === 'pptx'
  ) {
    const extMeta = EXTENSION_META_MAP[extRaw];
    if (
      normalizedMime &&
      normalizedMime !== 'application/octet-stream' &&
      normalizedMime !== 'application/zip' &&
      normalizedMime !== 'application/x-zip-compressed'
    ) {
      const mimeExt = VALID_MIME_TO_EXTENSION[normalizedMime];
      if (!mimeExt || mimeExt !== extRaw) {
        return null;
      }
    }
    return extMeta;
  }

  if (normalizedMime && normalizedMime in VALID_MIME_TO_EXTENSION) {
    return EXTENSION_META_MAP[VALID_MIME_TO_EXTENSION[normalizedMime]];
  }

  return null;
}

export function validateDocumentBufferSignature(
  bytes: Uint8Array,
  extension: SupportedDocExtension,
): boolean {
  if (bytes.length < 4) return false;
  if (extension === 'pdf') {
    // Allow optional UTF-8 BOM or leading whitespace before %PDF-
    const scanLen = Math.min(bytes.length, 32);
    let header = '';
    for (let i = 0; i < scanLen; i += 1) {
      header += String.fromCharCode(bytes[i]);
    }
    return header.includes('%PDF-');
  }
  // OOXML (.docx, .xlsx, .pptx) files are ZIP containers starting with PK\x03\x04 or PK\x05\x06
  return (
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    ((bytes[2] === 0x03 && bytes[3] === 0x04) || (bytes[2] === 0x05 && bytes[3] === 0x06))
  );
}

export function selectGeminiUploadTransport(byteLength: number): 'inline' | 'files_api' {
  return byteLength <= INLINE_DATA_MAX_BYTES ? 'inline' : 'files_api';
}

export function formatFileBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function asTrimmedString(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
}

function asStringArray(value: unknown, maxItems: number, maxLen: number): string[] {
  if (!Array.isArray(value)) return [];
  const result: string[] = [];
  for (const item of value) {
    const clean = asTrimmedString(item, maxLen);
    if (clean) result.push(clean);
    if (result.length >= maxItems) break;
  }
  return result;
}

export function sanitizeDocumentAnalysisResult(
  raw: unknown,
  fallbackTitle: string,
  fallbackKind: string,
  transportMode: 'inline' | 'files_api',
): DocumentAnalysisResult {
  const obj = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};

  const documentTitle = asTrimmedString(obj.documentTitle, 160) || fallbackTitle;
  const documentKind = asTrimmedString(obj.documentKind, 80) || fallbackKind;
  const executiveSummary = asStringArray(obj.executiveSummary, 10, 400);

  const rawMetrics = Array.isArray(obj.keyMetrics) ? obj.keyMetrics : [];
  const keyMetrics: DocumentKeyMetric[] = [];
  for (const entry of rawMetrics) {
    if (!entry || typeof entry !== 'object') continue;
    const rec = entry as Record<string, unknown>;
    const label = asTrimmedString(rec.label, 80);
    const value = asTrimmedString(rec.value, 80);
    const context = asTrimmedString(rec.context, 140);
    if (label && value) {
      keyMetrics.push(context ? { label, value, context } : { label, value });
    }
    if (keyMetrics.length >= 12) break;
  }

  const rawTables = Array.isArray(obj.extractedTables) ? obj.extractedTables : [];
  const extractedTables: DocumentExtractedTable[] = [];
  for (const entry of rawTables) {
    if (!entry || typeof entry !== 'object') continue;
    const rec = entry as Record<string, unknown>;
    const title = asTrimmedString(rec.title, 120) || `Extracted Table ${extractedTables.length + 1}`;
    const columns = asStringArray(rec.columns, 12, 80);
    if (columns.length === 0) continue;

    const rawRows = Array.isArray(rec.rows) ? rec.rows : [];
    const rows: string[][] = [];
    for (const rawRow of rawRows) {
      if (!Array.isArray(rawRow)) continue;
      const normalizedRow = columns.map((_, idx) => {
        const cell = rawRow[idx];
        if (typeof cell === 'number' || typeof cell === 'boolean') return String(cell);
        return asTrimmedString(cell, 200);
      });
      if (normalizedRow.some((c) => c.length > 0)) {
        rows.push(normalizedRow);
      }
      if (rows.length >= 40) break;
    }

    if (rows.length > 0) {
      const summaryNote = asTrimmedString(rec.summaryNote, 240);
      extractedTables.push(
        summaryNote ? { title, columns, rows, summaryNote } : { title, columns, rows },
      );
    }
    if (extractedTables.length >= 5) break;
  }

  const actionItems = asStringArray(obj.actionItems, 8, 300);
  const suggestedQuestions = asStringArray(obj.suggestedQuestions, 5, 180);
  const initialAnswer = asTrimmedString(obj.initialAnswer, 3000) || undefined;

  return {
    documentTitle,
    documentKind,
    executiveSummary,
    keyMetrics,
    extractedTables,
    actionItems,
    suggestedQuestions,
    initialAnswer,
    transportMode,
    analyzedAtIso: new Date().toISOString(),
  };
}
