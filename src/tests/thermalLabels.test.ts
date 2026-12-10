import { describe, expect, it } from 'vitest';
import {
  DEFAULT_LABEL_FIELD_OPTIONS,
  areLabelPresetSnapshotsEqual,
  buildExpandedLabelQueue,
  buildLabelPresetSkuOverrides,
  computeMatchStockLabelCounts,
  computeQuickPrintLabelCount,
  formatCentsInputValue,
  hydrateLabelPresetToStudioState,
  loadQuickPrintPrefs,
  mergeSavedProductIntoCatalog,
  parsePriceDollarsToCents,
  resolveEffectiveLabelPricing,
  sanitizeLabelPresetName,
  sanitizeTagNote,
  saveQuickPrintPrefs,
} from '../lib/thermalLabels';
import { LabelPreset, Product } from '../types/pos';

const sampleProducts: Product[] = [
  {
    id: 'p1',
    sku: 'COF-101',
    barcode: '890123456789',
    name: 'House Espresso Beans',
    category: 'Coffee',
    priceCents: 1850,
    stockQty: 6,
    lowStockThreshold: 5,
    trackInventory: true,
    imageUrl: '',
    modifierGroups: [],
    active: true,
  },
  {
    id: 'p2',
    sku: 'MUG-202',
    barcode: '',
    name: 'Stoneware Mug',
    category: 'Home',
    priceCents: 2200,
    stockQty: 0,
    lowStockThreshold: 4,
    trackInventory: true,
    imageUrl: '',
    modifierGroups: [],
    active: true,
  },
  {
    id: 'p3',
    sku: 'OLD-303',
    barcode: '',
    name: 'Archived Cup',
    category: 'Home',
    priceCents: 1200,
    stockQty: 5,
    lowStockThreshold: 2,
    trackInventory: true,
    imageUrl: '',
    modifierGroups: [],
    active: false,
  },
];

describe('thermalLabels helpers', () => {
  it('parses and formats currency sticker inputs cleanly', () => {
    expect(parsePriceDollarsToCents('14.99')).toBe(1499);
    expect(parsePriceDollarsToCents('$20')).toBe(2000);
    expect(parsePriceDollarsToCents('')).toBeNull();
    expect(formatCentsInputValue(1499)).toBe('14.99');
    expect(sanitizeTagNote('  SPRING CLEARANCE SALE 2026 EXTRA  ')).toBe(
      'SPRING CLEARANCE SALE 20',
    );
  });

  it('enforces manager role gating and compare-at price validity on label pricing', () => {
    const customization = {
      customPriceCents: 1499,
      compareAtCents: 1850,
      tagNote: 'CLEARANCE',
    };

    // Cashier cannot apply custom price overrides or tag notes
    const cashierPricing = resolveEffectiveLabelPricing(sampleProducts[0], customization, false);
    expect(cashierPricing.effectivePriceCents).toBe(1850);
    expect(cashierPricing.compareAtCents).toBeNull();
    expect(cashierPricing.tagNote).toBe('');
    expect(cashierPricing.isCustomPrice).toBe(false);

    // Manager gets custom price, valid compare-at (> effective), and tag note
    const managerPricing = resolveEffectiveLabelPricing(sampleProducts[0], customization, true);
    expect(managerPricing.effectivePriceCents).toBe(1499);
    expect(managerPricing.compareAtCents).toBe(1850);
    expect(managerPricing.tagNote).toBe('CLEARANCE');
    expect(managerPricing.isCustomPrice).toBe(true);

    // Compare-at is suppressed if it is <= effective sticker price
    const invalidCompare = resolveEffectiveLabelPricing(
      sampleProducts[0],
      { customPriceCents: 2000, compareAtCents: 1850, tagNote: '' },
      true,
    );
    expect(invalidCompare.compareAtCents).toBeNull();
  });

  it('expands label batches with SKU fallback and computes on-hand stock counts', () => {
    const queue = buildExpandedLabelQueue({
      products: sampleProducts,
      labelCounts: { p1: 1, p2: 2 },
      customizations: {
        p1: { customPriceCents: 1500, compareAtCents: 1850, tagNote: 'PROMO' },
      },
      canCustomizePricing: true,
    });

    expect(queue).toHaveLength(3);
    expect(queue[0].barcodeValue).toBe('890123456789');
    expect(queue[0].usesSkuFallback).toBe(false);
    expect(queue[0].effectivePriceCents).toBe(1500);
    expect(queue[1].barcodeValue).toBe('MUG-202');
    expect(queue[1].usesSkuFallback).toBe(true);

    const stockCounts = computeMatchStockLabelCounts(sampleProducts);
    expect(stockCounts).toEqual({ p1: 6 });
  });

  it('builds and hydrates label preset snapshots while skipping deleted catalog SKUs', () => {
    expect(sanitizeLabelPresetName(`  ${'A'.repeat(80)}  `)).toHaveLength(60);

    const { skuOverrides, truncatedCount } = buildLabelPresetSkuOverrides({
      products: sampleProducts,
      customizations: {
        // Default catalog price with no compare-at or note is excluded
        p2: { customPriceCents: 2200, compareAtCents: null, tagNote: '' },
        // Real custom markdown
        p1: { customPriceCents: 1499, compareAtCents: 1850, tagNote: 'CLEARANCE' },
        // Missing SKU
        'missing-sku': { customPriceCents: 999, compareAtCents: null, tagNote: 'GONE' },
      },
    });

    expect(truncatedCount).toBe(0);
    expect(skuOverrides).toEqual([
      {
        productId: 'p1',
        customPriceCents: 1499,
        compareAtCents: 1850,
        tagNote: 'CLEARANCE',
      },
    ]);

    const preset: LabelPreset = {
      id: 'preset-1',
      name: 'Weekend Clearance',
      layout: 'thermal',
      thermalSize: '3x2',
      fields: {
        ...DEFAULT_LABEL_FIELD_OPTIONS,
        showStoreName: true,
        priceEmphasis: 'standard',
      },
      skuOverrides: [
        ...skuOverrides,
        {
          productId: 'deleted-prod-99',
          customPriceCents: 500,
          compareAtCents: null,
          tagNote: 'OLD',
        },
      ],
      createdByUid: 'uid-mgr',
      updatedByUid: 'uid-mgr',
    };

    const hydrated = hydrateLabelPresetToStudioState({
      preset,
      products: sampleProducts,
    });

    expect(hydrated.layout).toBe('thermal');
    expect(hydrated.thermalSize).toBe('3x2');
    expect(hydrated.fields.showStoreName).toBe(true);
    expect(hydrated.fields.priceEmphasis).toBe('standard');
    expect(hydrated.appliedSkuIds).toEqual(['p1']);
    expect(hydrated.missingProductIds).toEqual(['deleted-prod-99']);
    expect(hydrated.draftInputs.p1).toEqual({
      priceText: '14.99',
      compareAtText: '18.50',
      tagNote: 'CLEARANCE',
    });

    const baseSnapshot = {
      layout: hydrated.layout,
      thermalSize: hydrated.thermalSize,
      fields: hydrated.fields,
      skuOverrides,
    };
    expect(areLabelPresetSnapshotsEqual(baseSnapshot, { ...baseSnapshot })).toBe(true);
    expect(
      areLabelPresetSnapshotsEqual(baseSnapshot, {
        ...baseSnapshot,
        thermalSize: '2x1',
      }),
    ).toBe(false);
  });

  it('persists quick-print prefs, computes single vs match-stock label counts, and merges saved products', () => {
    const store = new Map<string, string>();
    const prevWindow = (globalThis as { window?: unknown }).window;
    (globalThis as { window?: unknown }).window = {
      localStorage: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, val: string) => {
          store.set(key, val);
        },
      },
    };
    try {
      saveQuickPrintPrefs({ enabled: true, copyMode: 'match_stock' });
      expect(loadQuickPrintPrefs()).toEqual({ enabled: true, copyMode: 'match_stock' });
    } finally {
      (globalThis as { window?: unknown }).window = prevWindow;
    }

    expect(computeQuickPrintLabelCount(sampleProducts[0], 'single')).toBe(1);
    expect(computeQuickPrintLabelCount(sampleProducts[0], 'match_stock')).toBe(6);
    expect(computeQuickPrintLabelCount(sampleProducts[1], 'match_stock')).toBe(1);
    expect(
      computeQuickPrintLabelCount({ trackInventory: false, stockQty: 25 }, 'match_stock'),
    ).toBe(1);

    const newProduct: Product = {
      id: 'p-new',
      sku: 'NEW-900',
      barcode: '999888777666',
      name: 'Pour Over Carafe',
      category: 'Coffee',
      priceCents: 3400,
      stockQty: 4,
      lowStockThreshold: 2,
      trackInventory: true,
      imageUrl: '',
      modifierGroups: [],
      active: true,
    };

    const withNew = mergeSavedProductIntoCatalog(sampleProducts, newProduct);
    expect(withNew[0].id).toBe('p-new');
    expect(withNew).toHaveLength(sampleProducts.length + 1);

    const updatedExisting = { ...sampleProducts[0], priceCents: 1995 };
    const withUpdated = mergeSavedProductIntoCatalog(sampleProducts, updatedExisting);
    expect(withUpdated).toHaveLength(sampleProducts.length);
    expect(withUpdated.find((p) => p.id === 'p1')?.priceCents).toBe(1995);
  });
});
