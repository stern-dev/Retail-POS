import { auth } from '../lib/firebase';
import {
  AssistantRoleId,
  ChatResponseSpeed,
  StoreChatMessage,
} from '../lib/storeChat';
import { StoreRole } from '../types/pos';

export interface SendStoreChatResult {
  reply: string;
  model: string;
  modelLabel: string;
  assistantRole: AssistantRoleId;
  speed: ChatResponseSpeed;
  authority: StoreRole;
  usedFallback?: boolean;
}

const CHAT_REQUEST_TIMEOUT_MS = 25000;

function looksLikeHtmlResponse(res: Response, text: string): boolean {
  const contentType = res.headers?.get?.('content-type')?.toLowerCase() ?? '';
  if (contentType.includes('text/html')) return true;
  const trimmed = text.trimStart().toLowerCase();
  return trimmed.startsWith('<!doctype') || trimmed.startsWith('<html');
}

export async function sendStoreChatTurn(params: {
  storeId: string;
  assistantRole: AssistantRoleId;
  speed: ChatResponseSpeed;
  message: string;
  history: StoreChatMessage[];
}): Promise<SendStoreChatResult> {
  const currentUser = auth.currentUser;
  if (!currentUser || typeof currentUser.getIdToken !== 'function') {
    throw new Error('Sign in to chat with the Store Assistant.');
  }
  const token = await currentUser.getIdToken();
  if (!token) {
    throw new Error('Unable to verify your session token. Please sign in again.');
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), CHAT_REQUEST_TIMEOUT_MS);

  let res: Response;
  try {
    res = await fetch('/api/chat', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        storeId: params.storeId,
        assistantRole: params.assistantRole,
        speed: params.speed,
        message: params.message.trim(),
        history: params.history.map((m) => ({
          role: m.role,
          text: m.text,
        })),
      }),
      signal: controller.signal,
    });
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error('Store Assistant timed out waiting for a response. Please try again.');
    }
    throw new Error(
      err instanceof Error && err.message
        ? err.message
        : 'Unable to reach Store Assistant right now.',
    );
  } finally {
    clearTimeout(timer);
  }

  const text = await res.text();
  if (res.redirected || looksLikeHtmlResponse(res, text)) {
    throw new Error(
      'The Store Assistant backend route returned a web page or sign-in redirect instead of chat data. Refresh this page, or open the live Development App link if this shared preview needs to be re-published.',
    );
  }

  let parsed: unknown = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new Error(
        res.ok
          ? 'Store Assistant received a non-JSON response from the server. Refresh the page and try again.'
          : `Chat request failed with status ${res.status}.`,
      );
    }
  }

  if (!res.ok) {
    const errObj = parsed && typeof parsed === 'object' ? (parsed as { error?: unknown }) : {};
    const msg =
      typeof errObj.error === 'string' && errObj.error.trim()
        ? errObj.error.trim()
        : `Chat request failed with status ${res.status}.`;
    throw new Error(msg);
  }

  if (!parsed || typeof parsed !== 'object' || typeof (parsed as { reply?: unknown }).reply !== 'string') {
    throw new Error('Store Assistant returned an incomplete reply. Please try again.');
  }

  return parsed as SendStoreChatResult;
}
