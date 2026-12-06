import { useEffect, useRef } from 'react';

interface UseBarcodeScannerOptions {
  enabled: boolean;
  minLength?: number;
  maxInterCharMs?: number;
  onScan: (code: string) => void;
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (target.isContentEditable) return true;
  return Boolean(target.closest('[contenteditable="true"]'));
}

/**
 * Listens globally for USB/Bluetooth HID keyboard-wedge barcode scanners.
 * Hardware scanners emit printable characters rapidly (<55ms apart) ending with Enter.
 */
export function useBarcodeScanner({
  enabled,
  minLength = 3,
  maxInterCharMs = 55,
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
      if (isEditableElement(e.target)) return;

      const now = performance.now();

      if (e.key === 'Enter') {
        if (buffer.length >= minLength && now - lastKeyTime <= maxInterCharMs * 3) {
          e.preventDefault();
          const code = buffer.trim();
          clearBuffer();
          if (code.length >= minLength) {
            onScanRef.current(code);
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
        resetTimer = window.setTimeout(clearBuffer, 150);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      clearBuffer();
    };
  }, [enabled, minLength, maxInterCharMs]);
}
