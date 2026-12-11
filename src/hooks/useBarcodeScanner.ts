import { useEffect, useRef } from 'react';
import { HidTerminator, normalizeScannedCode } from '../lib/externalScanner';

interface UseBarcodeScannerOptions {
  enabled: boolean;
  minLength?: number;
  maxInterCharMs?: number;
  terminator?: HidTerminator;
  stripPrefix?: string;
  stripSuffix?: string;
  captureInsideInputs?: boolean;
  onScan: (code: string, rawCode: string) => void;
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (target.isContentEditable) return true;
  return Boolean(target.closest('[contenteditable="true"]'));
}

function isTerminatorKey(key: string, terminator: HidTerminator): boolean {
  if (terminator === 'enter') return key === 'Enter';
  if (terminator === 'tab') return key === 'Tab';
  return key === 'Enter' || key === 'Tab';
}

/**
 * Listens globally for USB/Bluetooth HID keyboard-wedge barcode scanners.
 * Hardware scanners emit printable characters rapidly (<55ms apart) ending with Enter or Tab.
 */
export function useBarcodeScanner({
  enabled,
  minLength = 3,
  maxInterCharMs = 55,
  terminator = 'enter',
  stripPrefix = '',
  stripSuffix = '',
  captureInsideInputs = false,
  onScan,
}: UseBarcodeScannerOptions): void {
  const onScanRef = useRef(onScan);
  onScanRef.current = onScan;

  useEffect(() => {
    if (!enabled) return;

    let buffer = '';
    let lastKeyTime = 0;
    let resetTimer: number | null = null;

    const clearBuffer = () => {
      buffer = '';
      lastKeyTime = 0;
      if (resetTimer !== null) {
        window.clearTimeout(resetTimer);
        resetTimer = null;
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (!captureInsideInputs && isEditableElement(e.target)) return;

      const now = performance.now();

      if (isTerminatorKey(e.key, terminator)) {
        if (buffer.length >= minLength && now - lastKeyTime <= maxInterCharMs * 3) {
          e.preventDefault();
          const rawCode = buffer;
          const code = normalizeScannedCode(rawCode, { stripPrefix, stripSuffix });
          clearBuffer();
          if (code.length >= minLength) {
            onScanRef.current(code, rawCode);
          }
        } else {
          clearBuffer();
        }
        return;
      }

      if (e.key.length === 1) {
        if (lastKeyTime > 0 && now - lastKeyTime > maxInterCharMs) {
          buffer = '';
        }
        buffer += e.key;
        lastKeyTime = now;

        if (resetTimer !== null) {
          window.clearTimeout(resetTimer);
        }
        resetTimer = window.setTimeout(clearBuffer, Math.max(150, maxInterCharMs * 3));
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      clearBuffer();
    };
  }, [enabled, minLength, maxInterCharMs, terminator, stripPrefix, stripSuffix, captureInsideInputs]);
}
