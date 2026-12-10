import { auth } from '../lib/firebase';
import {
  DocumentAnalysisResult,
  DocumentFocusPreset,
  DocumentQaTurn,
  SupportedDocumentMeta,
} from '../lib/documentAnalysis';

export async function encodeFileToBase64(file: File): Promise<string> {
  let bytes: Uint8Array;
  if (typeof file.arrayBuffer === 'function') {
    const buffer = await file.arrayBuffer();
    bytes = new Uint8Array(buffer);
  } else {
    bytes = await new Promise<Uint8Array>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        if (reader.result instanceof ArrayBuffer) {
          resolve(new Uint8Array(reader.result));
        } else {
          reject(new Error('Unable to read uploaded file bytes.'));
        }
      };
      reader.onerror = () => reject(new Error('Failed to read uploaded file.'));
      reader.readAsArrayBuffer(file);
    });
  }

  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

async function getAuthHeaders(): Promise<Record<string, string>> {
  const currentUser = auth.currentUser;
  if (!currentUser || typeof currentUser.getIdToken !== 'function') {
    throw new Error('Sign in as a store owner or manager to analyze documents.');
  }
  const token = await currentUser.getIdToken();
  if (!token) {
    throw new Error('Unable to obtain authentication token. Please sign in again.');
  }
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
  };
}

async function parseApiJson<T>(res: Response): Promise<T> {
  const text = await res.text();
  let parsed: unknown = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new Error(
        res.ok
          ? 'Received an unexpected response from the server.'
          : `Request failed with status ${res.status}.`,
      );
    }
  }
  if (!res.ok) {
    const errObj = parsed && typeof parsed === 'object' ? (parsed as { error?: unknown }) : {};
    const msg =
      typeof errObj.error === 'string' && errObj.error.trim()
        ? errObj.error.trim()
        : `Request failed with status ${res.status}.`;
    throw new Error(msg);
  }
  return parsed as T;
}

export async function analyzeDocumentFile(params: {
  storeId: string;
  fileName: string;
  meta: SupportedDocumentMeta;
  dataBase64: string;
  focusPreset: DocumentFocusPreset;
  initialQuestion?: string;
}): Promise<DocumentAnalysisResult> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/documents/analyze', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      storeId: params.storeId,
      fileName: params.fileName,
      mimeType: params.meta.mimeType,
      dataBase64: params.dataBase64,
      focusPreset: params.focusPreset,
      initialQuestion: params.initialQuestion?.trim() || undefined,
    }),
  });

  const payload = await parseApiJson<{ analysis: DocumentAnalysisResult }>(res);
  return payload.analysis;
}

export async function askDocumentFileQuestion(params: {
  storeId: string;
  fileName: string;
  meta: SupportedDocumentMeta;
  dataBase64: string;
  question: string;
  history: DocumentQaTurn[];
}): Promise<{ answer: string; transportMode: 'inline' | 'files_api' }> {
  const headers = await getAuthHeaders();
  const res = await fetch('/api/documents/ask', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      storeId: params.storeId,
      fileName: params.fileName,
      mimeType: params.meta.mimeType,
      dataBase64: params.dataBase64,
      question: params.question.trim(),
      history: params.history,
    }),
  });

  return parseApiJson<{ answer: string; transportMode: 'inline' | 'files_api' }>(res);
}
