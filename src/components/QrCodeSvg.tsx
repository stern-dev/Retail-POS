import { useEffect, useRef } from 'react';
import { BrowserQRCodeSvgWriter } from '@zxing/browser';

interface QrCodeSvgProps {
  value: string;
  size?: number;
  label?: string;
}

export function QrCodeSvg({ value, size = 184, label = 'QR pairing code' }: QrCodeSvgProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    if (!value) {
      host.replaceChildren();
      return;
    }

    try {
      const writer = new BrowserQRCodeSvgWriter();
      const svg = writer.write(value, size, size);
      svg.setAttribute('width', String(size));
      svg.setAttribute('height', String(size));
      svg.setAttribute('aria-hidden', 'true');
      svg.style.display = 'block';
      svg.style.maxWidth = '100%';
      svg.style.height = 'auto';
      host.replaceChildren(svg);
    } catch {
      host.replaceChildren();
    }
  }, [value, size]);

  return (
    <div
      ref={hostRef}
      role="img"
      aria-label={label}
      className="inline-flex items-center justify-center bg-white rounded-xl p-3 border border-white/15 shadow-inner"
    />
  );
}
