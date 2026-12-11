import { describe, expect, it } from 'vitest';
import {
  buildPhoneCompanionUrl,
  DEFAULT_HID_CONFIG,
  DEFAULT_SERIAL_CONFIG,
  deriveSharedPreviewOrigin,
  extractSerialFrames,
  formatGoogleSignInError,
  formatPhonePairingError,
  generatePairingCode,
  getExternalScanChannelLabel,
  isAiStudioDevOrigin,
  isValidPairingCode,
  loadActiveHostSessionCode,
  loadCompanionOriginPreference,
  loadHidScannerConfig,
  loadSerialScannerConfig,
  normalizeCustomOrigin,
  normalizePairingCode,
  normalizeScannedCode,
  parseScannerUrlParams,
  resolvePhoneCompanionOrigin,
  saveActiveHostSessionCode,
  saveCompanionOriginPreference,
  saveHidScannerConfig,
  saveSerialScannerConfig,
} from '../lib/externalScanner';

describe('externalScanner pure utilities', () => {
  it('normalizes scanned barcodes by stripping control chars, prefixes, and suffixes', () => {
    expect(
      normalizeScannedCode('\u0002]C1890001#\u0003', { stripPrefix: ']C1', stripSuffix: '#' }),
    ).toBe('890001');
    expect(normalizeScannedCode('  SKU-104  ')).toBe('SKU-104');
    expect(normalizeScannedCode('\r\n\t')).toBe('');
    expect(normalizeScannedCode('AB-123', { stripPrefix: 'XX', stripSuffix: 'YY' })).toBe('AB-123');
  });

  it('extracts serial frames accurately across partial chunks and line endings', () => {
    const first = extractSerialFrames('', '89000', 'crlf');
    expect(first.frames).toEqual([]);
    expect(first.remainder).toBe('89000');

    const second = extractSerialFrames(first.remainder, '1\r\n890002\r\n', 'crlf');
    expect(second.frames).toEqual(['890001', '890002']);
    expect(second.remainder).toBe('');

    const crOnly = extractSerialFrames('', 'ABC-1\rDEF-2\r', 'cr');
    expect(crOnly.frames).toEqual(['ABC-1', 'DEF-2']);

    const lfOnly = extractSerialFrames('', 'XYZ-9\n', 'lf');
    expect(lfOnly.frames).toEqual(['XYZ-9']);

    const autoMixed = extractSerialFrames('', 'ONE\rTWO\nTHREE\r\nPART', 'any');
    expect(autoMixed.frames).toEqual(['ONE', 'TWO', 'THREE']);
    expect(autoMixed.remainder).toBe('PART');
  });

  it('resets runaway unterminated serial buffers beyond 512 chars', () => {
    const oversized = 'A'.repeat(600);
    const res = extractSerialFrames('', oversized, 'any');
    expect(res.frames).toEqual([]);
    expect(res.remainder).toBe('');
  });

  it('generates and validates 6-character unambiguous pairing codes', () => {
    for (let i = 0; i < 20; i++) {
      const code = generatePairingCode();
      expect(code).toHaveLength(6);
      expect(isValidPairingCode(code)).toBe(true);
      expect(code).not.toMatch(/[01IO]/);
    }

    expect(normalizePairingCode(' ab-7k 9q ')).toBe('AB7K9Q');
    expect(isValidPairingCode('AB7K9Q')).toBe(true);
    expect(isValidPairingCode('AB7')).toBe(false);
    expect(isValidPairingCode('!@#$%^')).toBe(false);
  });

  it('builds and parses phone companion pairing URLs', () => {
    const url = buildPhoneCompanionUrl('https://pos.example.com', {
      pair: 'k7m2p9',
      storeId: 'store_abc',
    });
    expect(url).toBe('https://pos.example.com/?pair=K7M2P9&store=store_abc');

    const parsed = parseScannerUrlParams('?pair=k7m2p9&store=store_abc');
    expect(parsed).toEqual({
      pairCode: 'K7M2P9',
      storeId: 'store_abc',
      companionMode: true,
    });

    const explicitMode = parseScannerUrlParams('?mode=scanner');
    expect(explicitMode).toEqual({
      pairCode: '',
      storeId: '',
      companionMode: true,
    });

    const normalLoad = parseScannerUrlParams('?tab=register');
    expect(normalLoad).toEqual({
      pairCode: '',
      storeId: '',
      companionMode: false,
    });
  });

  it('provides human-readable channel labels', () => {
    expect(getExternalScanChannelLabel('phone')).toBe('Paired Phone Camera');
    expect(getExternalScanChannelLabel('hid')).toBe('USB / Bluetooth Gun');
    expect(getExternalScanChannelLabel('serial')).toBe('Wired Serial Scanner');
  });

  it('falls back safely to defaults when window is unavailable and supports memory storage', () => {
    expect(loadHidScannerConfig()).toEqual(DEFAULT_HID_CONFIG);
    expect(loadSerialScannerConfig()).toEqual(DEFAULT_SERIAL_CONFIG);
    expect(loadActiveHostSessionCode('store_1')).toBeNull();

    const localMem = new Map<string, string>();
    const sessionMem = new Map<string, string>();
    const origWindow = (globalThis as { window?: unknown }).window;
    Object.defineProperty(globalThis, 'window', {
      configurable: true,
      value: {
        localStorage: {
          getItem: (k: string) => localMem.get(k) ?? null,
          setItem: (k: string, v: string) => localMem.set(k, v),
          removeItem: (k: string) => localMem.delete(k),
        },
        sessionStorage: {
          getItem: (k: string) => sessionMem.get(k) ?? null,
          setItem: (k: string, v: string) => sessionMem.set(k, v),
          removeItem: (k: string) => sessionMem.delete(k),
        },
      },
    });

    try {
      saveHidScannerConfig({
        ...DEFAULT_HID_CONFIG,
        terminator: 'both',
        stripPrefix: ']C1',
        maxInterCharMs: 70,
      });
      expect(loadHidScannerConfig()).toMatchObject({
        terminator: 'both',
        stripPrefix: ']C1',
        maxInterCharMs: 70,
      });

      saveSerialScannerConfig({
        ...DEFAULT_SERIAL_CONFIG,
        baudRate: 115200,
        lineEnding: 'crlf',
      });
      expect(loadSerialScannerConfig()).toMatchObject({
        baudRate: 115200,
        lineEnding: 'crlf',
      });

      saveActiveHostSessionCode('store_1', 'kp7m2q');
      expect(loadActiveHostSessionCode('store_1')).toBe('KP7M2Q');
      saveActiveHostSessionCode('store_1', null);
      expect(loadActiveHostSessionCode('store_1')).toBeNull();

      saveCompanionOriginPreference({
        mode: 'custom',
        customOrigin: 'https://shop-pos.web.app/some/path',
      });
      expect(loadCompanionOriginPreference()).toEqual({
        mode: 'custom',
        customOrigin: 'https://shop-pos.web.app',
      });
    } finally {
      if (origWindow === undefined) {
        delete (globalThis as { window?: unknown }).window;
      } else {
        Object.defineProperty(globalThis, 'window', {
          configurable: true,
          value: origWindow,
        });
      }
    }
  });

  it('derives ais-pre shared preview origin from ais-dev URLs and validates custom origins', () => {
    const devOrigin = 'https://ais-dev-3u7x77eqlp575sqenstjiq-1029494356283.europe-west2.run.app';
    const preOrigin = 'https://ais-pre-3u7x77eqlp575sqenstjiq-1029494356283.europe-west2.run.app';

    expect(isAiStudioDevOrigin(devOrigin)).toBe(true);
    expect(isAiStudioDevOrigin(preOrigin)).toBe(false);
    expect(deriveSharedPreviewOrigin(devOrigin)).toBe(preOrigin);
    expect(deriveSharedPreviewOrigin('https://pos.boutique.com')).toBeNull();

    // Auto-selects Shared App origin in ais-dev preview
    expect(resolvePhoneCompanionOrigin(devOrigin)).toEqual({
      resolvedOrigin: preOrigin,
      sharedOrigin: preOrigin,
      isDevPreview: true,
      activeMode: 'shared',
      customValid: false,
    });

    // Supports switching to custom published origin
    expect(
      resolvePhoneCompanionOrigin(devOrigin, {
        mode: 'custom',
        customOrigin: 'pos.boutique.com',
      }),
    ).toEqual({
      resolvedOrigin: 'https://pos.boutique.com',
      sharedOrigin: preOrigin,
      isDevPreview: true,
      activeMode: 'custom',
      customValid: true,
    });

    // Supports explicit 'current' override even in dev preview
    expect(resolvePhoneCompanionOrigin(devOrigin, { mode: 'current', customOrigin: '' })).toMatchObject({
      resolvedOrigin: devOrigin,
      activeMode: 'current',
    });

    expect(normalizeCustomOrigin('javascript:alert(1)')).toBeNull();
    expect(normalizeCustomOrigin('http://insecure.example.com')).toBeNull();
    expect(normalizeCustomOrigin('http://localhost:3000/pos')).toBe('http://localhost:3000');
  });

  it('formats Google sign-in popup errors and Firestore cross-account permission errors', () => {
    expect(
      formatGoogleSignInError({ code: 'auth/popup-blocked', message: 'Firebase: Error' }),
    ).toMatch(/blocked the Google sign-in popup/i);

    const jsonWrapped = new Error(
      JSON.stringify({
        error: '7 PERMISSION_DENIED: Missing or insufficient permissions.',
        operationType: 'get',
        path: 'stores/store_1/scannerSessions/AB7K9Q',
      }),
    );
    const formatted = formatPhonePairingError(jsonWrapped, 'cashier@gmail.com');
    expect(formatted.isPermissionError).toBe(true);
    expect(formatted.message).toContain('cashier@gmail.com');
    expect(formatted.message).toContain('Store Settings');
  });
});
