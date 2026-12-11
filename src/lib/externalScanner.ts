import { SCHEMA_LIMITS, ScannerAckStatus } from '../types/pos';

export type ExternalScanChannel = 'hid' | 'serial' | 'phone';
export type HidTerminator = 'enter' | 'tab' | 'both';
export type SerialBaudRate = 9600 | 19200 | 38400 | 57600 | 115200;
export type SerialLineFraming = 'any' | 'cr' | 'lf' | 'crlf';

export interface HidScannerConfig {
  enabled: boolean;
  terminator: HidTerminator;
  minLength: number;
  maxInterCharMs: number;
  stripPrefix: string;
  stripSuffix: string;
}

export interface SerialScannerConfig {
  baudRate: SerialBaudRate;
  lineEnding: SerialLineFraming;
  stripPrefix: string;
  stripSuffix: string;
}

export interface IncomingExternalScan {
  id: string;
  code: string;
  rawCode: string;
  channel: ExternalScanChannel;
  receivedAtMs: number;
  seq?: number;
  senderLabel?: string;
}

export interface ScanDispatchFeedback {
  status: ScannerAckStatus;
  message: string;
}

export const HID_CONFIG_STORAGE_KEY = 'counterline.scanner.hid.v1';
export const SERIAL_CONFIG_STORAGE_KEY = 'counterline.scanner.serial.v1';
export const HOST_SESSION_STORAGE_PREFIX = 'counterline.scanner.hostSession.';

export const DEFAULT_HID_CONFIG: HidScannerConfig = {
  enabled: true,
  terminator: 'enter',
  minLength: 3,
  maxInterCharMs: 55,
  stripPrefix: '',
  stripSuffix: '',
};

export const DEFAULT_SERIAL_CONFIG: SerialScannerConfig = {
  baudRate: 9600,
  lineEnding: 'any',
  stripPrefix: '',
  stripSuffix: '',
};

export const SERIAL_BAUD_OPTIONS: readonly SerialBaudRate[] = [
  9600,
  19200,
  38400,
  57600,
  115200,
];

const PAIRING_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function clampInt(val: unknown, fallback: number, min: number, max: number): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return fallback;
  return Math.min(max, Math.max(min, Math.round(val)));
}

export function sanitizeHidConfig(raw: Partial<HidScannerConfig> | null | undefined): HidScannerConfig {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_HID_CONFIG };
  const terminator: HidTerminator =
    raw.terminator === 'tab' || raw.terminator === 'both' ? raw.terminator : 'enter';
  return {
    enabled: typeof raw.enabled === 'boolean' ? raw.enabled : DEFAULT_HID_CONFIG.enabled,
    terminator,
    minLength: clampInt(raw.minLength, DEFAULT_HID_CONFIG.minLength, 2, 12),
    maxInterCharMs: clampInt(raw.maxInterCharMs, DEFAULT_HID_CONFIG.maxInterCharMs, 25, 150),
    stripPrefix: typeof raw.stripPrefix === 'string' ? raw.stripPrefix.slice(0, 8) : '',
    stripSuffix: typeof raw.stripSuffix === 'string' ? raw.stripSuffix.slice(0, 8) : '',
  };
}

export function loadHidScannerConfig(): HidScannerConfig {
  if (typeof window === 'undefined') return { ...DEFAULT_HID_CONFIG };
  try {
    const raw = window.localStorage.getItem(HID_CONFIG_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_HID_CONFIG };
    return sanitizeHidConfig(JSON.parse(raw) as Partial<HidScannerConfig>);
  } catch {
    return { ...DEFAULT_HID_CONFIG };
  }
}

export function saveHidScannerConfig(config: HidScannerConfig): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(HID_CONFIG_STORAGE_KEY, JSON.stringify(sanitizeHidConfig(config)));
  } catch {
    // Ignore storage quota errors
  }
}

export function sanitizeSerialConfig(
  raw: Partial<SerialScannerConfig> | null | undefined,
): SerialScannerConfig {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_SERIAL_CONFIG };
  const baudRate: SerialBaudRate = SERIAL_BAUD_OPTIONS.includes(raw.baudRate as SerialBaudRate)
    ? (raw.baudRate as SerialBaudRate)
    : DEFAULT_SERIAL_CONFIG.baudRate;
  const lineEnding: SerialLineFraming =
    raw.lineEnding === 'cr' || raw.lineEnding === 'lf' || raw.lineEnding === 'crlf'
      ? raw.lineEnding
      : 'any';
  return {
    baudRate,
    lineEnding,
    stripPrefix: typeof raw.stripPrefix === 'string' ? raw.stripPrefix.slice(0, 8) : '',
    stripSuffix: typeof raw.stripSuffix === 'string' ? raw.stripSuffix.slice(0, 8) : '',
  };
}

export function loadSerialScannerConfig(): SerialScannerConfig {
  if (typeof window === 'undefined') return { ...DEFAULT_SERIAL_CONFIG };
  try {
    const raw = window.localStorage.getItem(SERIAL_CONFIG_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SERIAL_CONFIG };
    return sanitizeSerialConfig(JSON.parse(raw) as Partial<SerialScannerConfig>);
  } catch {
    return { ...DEFAULT_SERIAL_CONFIG };
  }
}

export function saveSerialScannerConfig(config: SerialScannerConfig): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      SERIAL_CONFIG_STORAGE_KEY,
      JSON.stringify(sanitizeSerialConfig(config)),
    );
  } catch {
    // Ignore storage quota errors
  }
}

/**
 * Normalizes a scanned barcode string from HID, Serial, or Phone sources:
 * - removes control characters (\r, \n, \t, \0, etc.)
 * - optionally strips configured prefix/suffix strings
 * - trims whitespace and enforces schema max length
 */
export function normalizeScannedCode(
  raw: string,
  options?: { stripPrefix?: string; stripSuffix?: string },
): string {
  // Remove ASCII control characters (0x00 - 0x1F, 0x7F)
  let clean = Array.from(raw)
    .filter((ch) => {
      const code = ch.charCodeAt(0);
      return code >= 32 && code !== 127;
    })
    .join('')
    .trim();

  const prefix = options?.stripPrefix ?? '';
  if (prefix && clean.startsWith(prefix)) {
    clean = clean.slice(prefix.length).trim();
  }

  const suffix = options?.stripSuffix ?? '';
  if (suffix && clean.endsWith(suffix)) {
    clean = clean.slice(0, clean.length - suffix.length).trim();
  }

  return clean.slice(0, SCHEMA_LIMITS.PRODUCT_BARCODE_MAX);
}

/**
 * Deterministic line framer for Web Serial streams.
 */
export function extractSerialFrames(
  previousBuffer: string,
  chunk: string,
  lineEnding: SerialLineFraming = 'any',
  options?: { stripPrefix?: string; stripSuffix?: string },
): { frames: string[]; remainder: string } {
  const combined = `${previousBuffer}${chunk}`;
  const frames: string[] = [];

  if (lineEnding === 'crlf') {
    const parts = combined.split('\r\n');
    const remainder = parts.pop() ?? '';
    for (const part of parts) {
      const normalized = normalizeScannedCode(part, options);
      if (normalized) frames.push(normalized);
    }
    return {
      frames,
      remainder: remainder.length > 512 ? '' : remainder,
    };
  }

  if (lineEnding === 'cr') {
    const parts = combined.split('\r');
    const remainder = parts.pop() ?? '';
    for (const part of parts) {
      const normalized = normalizeScannedCode(part, options);
      if (normalized) frames.push(normalized);
    }
    return {
      frames,
      remainder: remainder.length > 512 ? '' : remainder,
    };
  }

  if (lineEnding === 'lf') {
    const parts = combined.split('\n');
    const remainder = parts.pop() ?? '';
    for (const part of parts) {
      const normalized = normalizeScannedCode(part, options);
      if (normalized) frames.push(normalized);
    }
    return {
      frames,
      remainder: remainder.length > 512 ? '' : remainder,
    };
  }

  // 'any' splits on CRLF, CR, or LF
  const parts = combined.split(/\r\n|\r|\n/);
  const remainder = parts.pop() ?? '';
  for (const part of parts) {
    const normalized = normalizeScannedCode(part, options);
    if (normalized) frames.push(normalized);
  }
  return {
    frames,
    remainder: remainder.length > 512 ? '' : remainder,
  };
}

export function isWebSerialSupported(nav?: { serial?: unknown } | null): boolean {
  const target = nav ?? (typeof navigator !== 'undefined' ? (navigator as { serial?: unknown }) : null);
  if (!target || !('serial' in target) || !target.serial) return false;
  const serialObj = target.serial as { requestPort?: unknown };
  return typeof serialObj.requestPort === 'function';
}

export function generatePairingCode(length = SCHEMA_LIMITS.SCANNER_CODE_MIN): string {
  const safeLen = Math.min(SCHEMA_LIMITS.SCANNER_CODE_MAX, Math.max(SCHEMA_LIMITS.SCANNER_CODE_MIN, length));
  let out = '';
  const hasCrypto = typeof globalThis.crypto?.getRandomValues === 'function';
  if (hasCrypto) {
    const bytes = new Uint8Array(safeLen);
    globalThis.crypto.getRandomValues(bytes);
    for (let i = 0; i < safeLen; i += 1) {
      out += PAIRING_ALPHABET[bytes[i] % PAIRING_ALPHABET.length];
    }
    return out;
  }
  for (let i = 0; i < safeLen; i += 1) {
    out += PAIRING_ALPHABET[Math.floor(Math.random() * PAIRING_ALPHABET.length)];
  }
  return out;
}

export function normalizePairingCode(raw: string): string {
  return raw
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, SCHEMA_LIMITS.SCANNER_CODE_MAX);
}

export function isValidPairingCode(code: string): boolean {
  const clean = normalizePairingCode(code);
  return (
    clean.length >= SCHEMA_LIMITS.SCANNER_CODE_MIN &&
    clean.length <= SCHEMA_LIMITS.SCANNER_CODE_MAX &&
    /^[A-Z0-9]+$/.test(clean)
  );
}

export function buildPhoneCompanionUrl(
  origin: string,
  params: { pair: string; storeId?: string },
): string {
  const cleanOrigin = origin.replace(/\/+$/, '');
  const search = new URLSearchParams();
  search.set('pair', normalizePairingCode(params.pair));
  if (params.storeId) {
    search.set('store', params.storeId);
  }
  return `${cleanOrigin}/?${search.toString()}`;
}

export function parseScannerUrlParams(search: string): {
  pairCode: string;
  storeId: string;
  companionMode: boolean;
} {
  const params = new URLSearchParams(search.startsWith('?') ? search : `?${search}`);
  const pairCode = normalizePairingCode(params.get('pair') || '');
  const storeId = (params.get('store') || '').trim();
  const modeParam = (params.get('mode') || '').trim().toLowerCase();
  const companionMode = Boolean(pairCode) || modeParam === 'scanner';
  return {
    pairCode,
    storeId,
    companionMode,
  };
}

export function loadActiveHostSessionCode(storeId: string): string | null {
  if (typeof window === 'undefined' || !storeId) return null;
  try {
    const val = window.sessionStorage.getItem(`${HOST_SESSION_STORAGE_PREFIX}${storeId}`);
    if (!val) return null;
    const clean = normalizePairingCode(val);
    return isValidPairingCode(clean) ? clean : null;
  } catch {
    return null;
  }
}

export function saveActiveHostSessionCode(storeId: string, pairingCode: string | null): void {
  if (typeof window === 'undefined' || !storeId) return;
  try {
    const key = `${HOST_SESSION_STORAGE_PREFIX}${storeId}`;
    if (!pairingCode) {
      window.sessionStorage.removeItem(key);
    } else {
      window.sessionStorage.setItem(key, normalizePairingCode(pairingCode));
    }
  } catch {
    // Ignore sessionStorage errors
  }
}

export function getExternalScanChannelLabel(channel: ExternalScanChannel): string {
  switch (channel) {
    case 'phone':
      return 'Paired Phone Camera';
    case 'serial':
      return 'Wired Serial Scanner';
    case 'hid':
      return 'USB / Bluetooth Gun';
  }
}

export type CompanionOriginMode = 'shared' | 'current' | 'custom';

export interface CompanionOriginPreference {
  mode: CompanionOriginMode;
  customOrigin: string;
}

export const COMPANION_ORIGIN_STORAGE_KEY = 'counterline.scanner.companionOrigin.v1';

export function deriveSharedPreviewOrigin(origin: string): string | null {
  if (!origin) return null;
  try {
    const parsed = new URL(origin);
    if (!parsed.hostname.startsWith('ais-dev-')) return null;
    parsed.hostname = parsed.hostname.replace(/^ais-dev-/, 'ais-pre-');
    return parsed.origin;
  } catch {
    return null;
  }
}

export function isAiStudioDevOrigin(origin: string): boolean {
  return deriveSharedPreviewOrigin(origin) !== null;
}

export function normalizeCustomOrigin(raw: string): string | null {
  const trimmed = (raw || '').trim();
  if (!trimmed) return null;
  let candidate = trimmed;
  if (!/^[a-zA-Z][a-zA-Z\d+\-.]*:\/\//.test(candidate)) {
    if (!candidate.includes('.') && !candidate.startsWith('localhost')) {
      return null;
    }
    candidate = candidate.startsWith('localhost') || candidate.startsWith('127.0.0.1')
      ? `http://${candidate}`
      : `https://${candidate}`;
  }
  try {
    const parsed = new URL(candidate);
    const isLocalHost = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
    if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLocalHost)) {
      return null;
    }
    if (!parsed.hostname || !parsed.origin || parsed.origin === 'null') {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

export function sanitizeCompanionOriginPreference(
  raw: Partial<CompanionOriginPreference> | null | undefined,
): CompanionOriginPreference {
  if (!raw || typeof raw !== 'object') {
    return { mode: 'shared', customOrigin: '' };
  }
  const mode: CompanionOriginMode =
    raw.mode === 'current' || raw.mode === 'custom' ? raw.mode : 'shared';
  const normalizedCustom =
    typeof raw.customOrigin === 'string' ? normalizeCustomOrigin(raw.customOrigin) ?? '' : '';
  return {
    mode,
    customOrigin: normalizedCustom,
  };
}

export function loadCompanionOriginPreference(): CompanionOriginPreference {
  if (typeof window === 'undefined') return { mode: 'shared', customOrigin: '' };
  try {
    const raw = window.localStorage.getItem(COMPANION_ORIGIN_STORAGE_KEY);
    if (!raw) return { mode: 'shared', customOrigin: '' };
    return sanitizeCompanionOriginPreference(
      JSON.parse(raw) as Partial<CompanionOriginPreference>,
    );
  } catch {
    return { mode: 'shared', customOrigin: '' };
  }
}

export function saveCompanionOriginPreference(pref: CompanionOriginPreference): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      COMPANION_ORIGIN_STORAGE_KEY,
      JSON.stringify(sanitizeCompanionOriginPreference(pref)),
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function resolvePhoneCompanionOrigin(
  currentOrigin: string,
  pref?: Partial<CompanionOriginPreference> | null,
): {
  resolvedOrigin: string;
  sharedOrigin: string | null;
  isDevPreview: boolean;
  activeMode: CompanionOriginMode;
  customValid: boolean;
} {
  const cleanCurrent = (currentOrigin || '').replace(/\/+$/, '') || 'https://counterline.app';
  const sharedOrigin = deriveSharedPreviewOrigin(cleanCurrent);
  const isDevPreview = sharedOrigin !== null;
  const normalizedCustom =
    pref?.customOrigin ? normalizeCustomOrigin(pref.customOrigin) : null;
  const customValid = Boolean(normalizedCustom);

  if (pref?.mode === 'custom' && normalizedCustom) {
    return {
      resolvedOrigin: normalizedCustom,
      sharedOrigin,
      isDevPreview,
      activeMode: 'custom',
      customValid: true,
    };
  }

  if (pref?.mode === 'current') {
    return {
      resolvedOrigin: cleanCurrent,
      sharedOrigin,
      isDevPreview,
      activeMode: 'current',
      customValid,
    };
  }

  if (sharedOrigin) {
    return {
      resolvedOrigin: sharedOrigin,
      sharedOrigin,
      isDevPreview: true,
      activeMode: 'shared',
      customValid,
    };
  }

  return {
    resolvedOrigin: cleanCurrent,
    sharedOrigin: null,
    isDevPreview: false,
    activeMode: 'current',
    customValid,
  };
}

export function formatGoogleSignInError(err: unknown): string {
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code || '')
      : '';
  const msg = err instanceof Error ? err.message : String(err || '');
  const combined = `${code} ${msg}`.toLowerCase();

  if (combined.includes('popup-blocked')) {
    return 'Your mobile browser blocked the Google sign-in popup. Allow popups for this site, or open the link directly in Safari / Chrome and try again.';
  }
  if (combined.includes('popup-closed-by-user') || combined.includes('cancelled-popup-request')) {
    return 'Google sign-in was closed before completing. Tap Sign In again to pair your phone.';
  }
  if (combined.includes('unauthorized-domain')) {
    return 'This URL host is not authorized for Google Sign-In in Firebase Authentication.';
  }
  if (combined.includes('network-request-failed')) {
    return 'Network error during Google sign-in. Check your phone connection and retry.';
  }
  return msg || 'Unable to sign in with Google. Please allow popups and try again.';
}

export function formatPhonePairingError(
  err: unknown,
  userEmail?: string | null,
): { message: string; isPermissionError: boolean } {
  let raw = err instanceof Error ? err.message : String(err || '');
  if (raw.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(raw) as { error?: unknown };
      if (typeof parsed.error === 'string' && parsed.error.trim()) {
        raw = parsed.error;
      }
    } catch {
      // Keep original string
    }
  }

  const lower = raw.toLowerCase();
  if (
    lower.includes('missing or insufficient permissions') ||
    lower.includes('permission-denied')
  ) {
    const emailNote = userEmail
      ? `Signed-in account (${userEmail}) does not belong to this store.`
      : 'Your signed-in Google account does not belong to this store.';
    return {
      isPermissionError: true,
      message: `${emailNote} Sign in with the store owner Google account or ask the owner to invite your email in Store Settings → Staff.`,
    };
  }

  return {
    isPermissionError: false,
    message: raw || 'Unable to pair phone camera with the workstation.',
  };
}
