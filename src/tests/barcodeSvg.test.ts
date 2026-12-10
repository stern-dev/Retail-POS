import { describe, expect, it } from 'vitest';
import { BitArray, Code128Reader } from '@zxing/library';
import { encodeCode128B, sanitizeCode128BValue } from '../lib/barcodeSvg';

function decodeBarsWithZxing(encoded: ReturnType<typeof encodeCode128B>, scale = 2): string {
  const row = new BitArray(encoded.totalModules * scale);
  for (const bar of encoded.bars) {
    for (let px = bar.x * scale; px < (bar.x + bar.width) * scale; px += 1) {
      row.set(px);
    }
  }
  const reader = new Code128Reader();
  const result = reader.decodeRow(0, row, undefined as unknown as Map<never, never>);
  return result.getText();
}

describe('encodeCode128B vector encoder', () => {
  it('encodes Start B, Mod-103 checksum, Stop, and quiet zones', () => {
    const encoded = encodeCode128B('APP-101');
    expect(encoded.encodedValue).toBe('APP-101');
    expect(encoded.codes[0]).toBe(104); // Start B
    expect(encoded.codes[encoded.codes.length - 1]).toBe(106); // Stop
    expect(encoded.bars[0].x).toBe(encoded.quietZoneModules);
  });

  it('decodes back cleanly via @zxing/library Code128Reader for numeric, SKU, and symbol strings', () => {
    const samples = ['012345678905', 'APP-101', 'ROAST_2026-A', 'TSHIRT-BLK-M', 'VND 9981'];
    for (const sample of samples) {
      const encoded = encodeCode128B(sample);
      const decoded = decodeBarsWithZxing(encoded, 2);
      expect(decoded).toBe(sample);
    }
  });

  it('sanitizes non-ASCII input safely and falls back to SKU when empty', () => {
    expect(sanitizeCode128BValue('  SKU-10\u2022B  ')).toBe('SKU-10B');
    const fallback = encodeCode128B('   ');
    expect(fallback.encodedValue).toBe('SKU');
    expect(decodeBarsWithZxing(fallback, 2)).toBe('SKU');
  });
});
