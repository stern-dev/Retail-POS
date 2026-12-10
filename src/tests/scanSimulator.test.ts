import { describe, expect, it } from 'vitest';
import {
  appendScanHistory,
  filterSimulatorCatalogProducts,
  generateUnknownTestCode,
  getScanMatchChannelLabel,
  getScanSampleCode,
  getSimulatedStockState,
  resolveSimulatedScan,
} from '../lib/scanSimulator';
import { Product } from '../types/pos';

function makeProduct(overrides: Partial<Product>): Product {
  return {
    id: 'prod_1',
    sku: 'SKU-001',
    barcode: '890123456789',
    vendorBarcodes: ['VND-ROAST-99'],
    name: 'House Espresso Beans',
    category: 'Coffee',
    priceCents: 1850,
    stockQty: 12,
    lowStockThreshold: 5,
    trackInventory: true,
    imageUrl: '',
    modifierGroups: [],
    active: true,
    ...overrides,
  };
}

describe('scanSimulator helpers', () => {
  const barcodedLow = makeProduct({
    id: 'p-low',
    sku: 'COF-101',
    barcode: '890123456789',
    vendorBarcodes: ['VND-ROAST-99'],
    stockQty: 3,
    lowStockThreshold: 5,
  });

  const skuOnlyOk = makeProduct({
    id: 'p-sku',
    sku: 'MUG-202',
    barcode: '',
    vendorBarcodes: [],
    name: 'Stoneware Mug',
    stockQty: 8,
    lowStockThreshold: 3,
  });

  const outOfStock = makeProduct({
    id: 'p-out',
    sku: 'TEA-303',
    barcode: '555666777888',
    vendorBarcodes: [],
    name: 'Matcha Tin',
    stockQty: 0,
    lowStockThreshold: 2,
  });

  const untracked = makeProduct({
    id: 'p-untracked',
    sku: 'GIFT-1',
    barcode: '999888777666',
    vendorBarcodes: [],
    name: 'Gift Wrapping',
    trackInventory: false,
    stockQty: 0,
  });

  const inactive = makeProduct({
    id: 'p-inactive',
    sku: 'OLD-1',
    barcode: '111222333444',
    vendorBarcodes: [],
    name: 'Retired Blend',
    active: false,
  });

  const catalog = [barcodedLow, skuOnlyOk, outOfStock, untracked, inactive];

  it('resolves primary, vendor alias, SKU fallback, and unmatched codes with copy counts', () => {
    const primaryRes = resolveSimulatedScan(catalog, '890123456789', {
      source: 'manual',
      mode: 'lookup',
      copyMode: 'single',
      timestampMs: 1000,
    });
    expect(primaryRes.matchedProduct?.id).toBe('p-low');
    expect(primaryRes.matchType).toBe('barcode');
    expect(primaryRes.stockState).toBe('low_stock');
    expect(primaryRes.queuedLabelCount).toBe(1);
    expect(getScanMatchChannelLabel(primaryRes.matchType)).toBe('Primary Barcode');

    const vendorRes = resolveSimulatedScan(catalog, ' vnd-roast-99 ', {
      source: 'hid_burst',
      mode: 'instant_print',
      copyMode: 'match_stock',
      timestampMs: 2000,
    });
    expect(vendorRes.matchedProduct?.id).toBe('p-low');
    expect(vendorRes.matchType).toBe('vendor_barcode');
    expect(vendorRes.queuedLabelCount).toBe(3);
    expect(getScanMatchChannelLabel(vendorRes.matchType)).toBe('Vendor Alias');

    const skuRes = resolveSimulatedScan(catalog, 'MUG-202', {
      source: 'catalog_pick',
      mode: 'instant_print',
      copyMode: 'match_stock',
      timestampMs: 3000,
    });
    expect(skuRes.matchedProduct?.id).toBe('p-sku');
    expect(skuRes.matchType).toBe('sku');
    expect(skuRes.queuedLabelCount).toBe(8);
    expect(getScanMatchChannelLabel(skuRes.matchType)).toBe('SKU Fallback');

    const missRes = resolveSimulatedScan(catalog, 'NOPE-404', {
      source: 'unknown_test',
      mode: 'lookup',
      copyMode: 'single',
      timestampMs: 4000,
    });
    expect(missRes.matchedProduct).toBeNull();
    expect(missRes.matchType).toBeNull();
    expect(missRes.stockState).toBe('unmatched');
    expect(missRes.queuedLabelCount).toBe(0);
  });

  it('evaluates stock states accurately and chooses deterministic sample & unknown codes', () => {
    expect(getSimulatedStockState(barcodedLow)).toBe('low_stock');
    expect(getSimulatedStockState(skuOnlyOk)).toBe('in_stock');
    expect(getSimulatedStockState(outOfStock)).toBe('out_of_stock');
    expect(getSimulatedStockState(untracked)).toBe('untracked');
    expect(getSimulatedStockState(inactive)).toBe('inactive');
    expect(getSimulatedStockState(null)).toBe('unmatched');

    expect(getScanSampleCode(barcodedLow)).toBe('890123456789');
    expect(getScanSampleCode(skuOnlyOk)).toBe('MUG-202');

    const unknownCode = generateUnknownTestCode([
      ...catalog,
      makeProduct({ id: 'p-collision', sku: 'SKU-COLLIDE', barcode: 'UNKNOWN-999001' }),
    ]);
    expect(unknownCode).toBe('UNKNOWN-999002');
  });

  it('filters catalog sample picker items and caps session scan history', () => {
    expect(filterSimulatorCatalogProducts(catalog, '', 'all')).toHaveLength(5);
    expect(filterSimulatorCatalogProducts(catalog, '', 'barcoded').map((p) => p.id)).toEqual([
      'p-low',
      'p-out',
      'p-untracked',
      'p-inactive',
    ]);
    expect(filterSimulatorCatalogProducts(catalog, '', 'sku_fallback').map((p) => p.id)).toEqual([
      'p-sku',
    ]);
    expect(filterSimulatorCatalogProducts(catalog, 'stoneware', 'all').map((p) => p.id)).toEqual([
      'p-sku',
    ]);

    let history = [] as ReturnType<typeof appendScanHistory>;
    for (let i = 0; i < 14; i += 1) {
      const next = resolveSimulatedScan(catalog, 'MUG-202', {
        source: 'manual',
        mode: 'lookup',
        copyMode: 'single',
        timestampMs: 1000 + i,
        id: `scan_${i}`,
      });
      history = appendScanHistory(history, next, 10);
    }
    expect(history).toHaveLength(10);
    expect(history[0].id).toBe('scan_13');
    expect(history[9].id).toBe('scan_4');
  });
});
