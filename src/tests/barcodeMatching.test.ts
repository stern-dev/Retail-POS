import { describe, expect, it } from 'vitest';
import {
  findBarcodeConflict,
  findProductByBarcodeOrSku,
  normalizeBarcode,
  productMatchesSearchQuery,
  sanitizeVendorBarcodes,
} from '../lib/barcodeMatching';
import { Product, SCHEMA_LIMITS } from '../types/pos';

function makeProduct(overrides: Partial<Product>): Product {
  return {
    id: 'prod_1',
    sku: 'SKU-001',
    barcode: '100000000001',
    vendorBarcodes: [],
    name: 'Linen Apron',
    category: 'Apparel',
    priceCents: 3800,
    stockQty: 10,
    lowStockThreshold: 3,
    trackInventory: true,
    imageUrl: '',
    modifierGroups: [],
    active: true,
    ...overrides,
  };
}

describe('barcodeMatching', () => {
  it('normalizes and sanitizes vendor barcodes by trimming, deduplicating, excluding primary, and capping at max', () => {
    const raw = [
      '  VND-100  ',
      'vnd-100',
      '100000000001', // matches primary barcode
      '',
      'VND-200',
      ...Array.from({ length: 25 }, (_, i) => `EXTRA-${i}`),
    ];

    const sanitized = sanitizeVendorBarcodes(raw, '100000000001');
    expect(sanitized).toHaveLength(SCHEMA_LIMITS.VENDOR_BARCODES_MAX);
    expect(sanitized[0]).toBe('VND-100');
    expect(sanitized[1]).toBe('VND-200');
    expect(sanitized).not.toContain('100000000001');
    expect(normalizeBarcode('   ABC-123   ')).toBe('ABC-123');
  });

  it('matches products with priority: primary barcode -> vendorBarcodes -> sku', () => {
    const p1 = makeProduct({
      id: 'p1',
      sku: 'SHARED-CODE',
      barcode: 'PRIM-1',
      vendorBarcodes: ['VEND-99'],
    });
    const p2 = makeProduct({
      id: 'p2',
      sku: 'SKU-2',
      barcode: 'SHARED-CODE',
      vendorBarcodes: ['VEND-2'],
    });

    expect(findProductByBarcodeOrSku([p1, p2], 'prim-1')).toEqual({
      product: p1,
      matchType: 'barcode',
    });
    expect(findProductByBarcodeOrSku([p1, p2], '  vend-99  ')).toEqual({
      product: p1,
      matchType: 'vendor_barcode',
    });
    // Primary barcode on p2 takes priority over SKU on p1
    expect(findProductByBarcodeOrSku([p1, p2], 'SHARED-CODE')).toEqual({
      product: p2,
      matchType: 'barcode',
    });
    expect(findProductByBarcodeOrSku([p1, p2], 'sku-2')).toEqual({
      product: p2,
      matchType: 'sku',
    });
    expect(findProductByBarcodeOrSku([p1, p2], 'DOES-NOT-EXIST')).toBeNull();
  });

  it('detects barcode conflicts across primary, vendorBarcodes, and sku while respecting excludeProductId', () => {
    const p1 = makeProduct({
      id: 'p1',
      sku: 'COAT-01',
      barcode: '084111111111',
      vendorBarcodes: ['SUPPLIER-COAT-A'],
    });
    const p2 = makeProduct({
      id: 'p2',
      sku: 'MUG-01',
      barcode: '084222222222',
      vendorBarcodes: [],
    });

    expect(findBarcodeConflict([p1, p2], 'supplier-coat-a')).toEqual(p1);
    expect(findBarcodeConflict([p1, p2], 'supplier-coat-a', 'p1')).toBeNull();
    expect(findBarcodeConflict([p1, p2], 'MUG-01', 'p1')).toEqual(p2);
  });

  it('matches catalog search queries against name, sku, category, barcode, and vendorBarcodes', () => {
    const p = makeProduct({
      name: 'Stoneware Carafe',
      sku: 'CER-204',
      category: 'Home',
      barcode: '880011223344',
      vendorBarcodes: ['ACME-BOX-7788'],
    });

    expect(productMatchesSearchQuery(p, 'carafe')).toBe(true);
    expect(productMatchesSearchQuery(p, 'cer-204')).toBe(true);
    expect(productMatchesSearchQuery(p, '88001122')).toBe(true);
    expect(productMatchesSearchQuery(p, 'BOX-7788')).toBe(true);
    expect(productMatchesSearchQuery(p, 'notfound')).toBe(false);
  });
});
