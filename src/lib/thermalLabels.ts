import {
  LabelPreset,
  LabelPresetFields,
  LabelPresetLayout,
  LabelPresetPriceEmphasis,
  LabelPresetSkuOverride,
  LabelPresetThermalSize,
  Product,
  SCHEMA_LIMITS,
} from '../types/pos';

export type LabelPrintLayout = LabelPresetLayout;
export type ThermalSizeId = LabelPresetThermalSize;
export type LabelPriceEmphasis = LabelPresetPriceEmphasis;

export interface ThermalSizePreset {
  id: ThermalSizeId;
  label: string;
  subtitle: string;
  previewWidthPx: number;
  printWidthCss: string;
  printMinHeightCss: string;
  barHeight: number;
  compact: boolean;
}

export interface LabelProductCustomization {
  customPriceCents: number | null;
  compareAtCents: number | null;
  tagNote: string;
}

export interface LabelFieldOptions {
  showTitle: boolean;
  showPrice: boolean;
  showCompareAt: boolean;
  showTagNote: boolean;
  showStoreName: boolean;
  showSku: boolean;
  priceEmphasis: LabelPriceEmphasis;
}

export interface ExpandedBarcodeLabel {
  key: string;
  product: Product;
  barcodeValue: string;
  usesSkuFallback: boolean;
  effectivePriceCents: number;
  compareAtCents: number | null;
  tagNote: string;
  isCustomPrice: boolean;
}

export const MAX_COPIES_PER_SKU = 100;
export const MAX_TOTAL_LABELS = 240;
export const MAX_TAG_NOTE_CHARS = 24;

export const THERMAL_SIZE_PRESETS: Record<ThermalSizeId, ThermalSizePreset> = {
  '2x1': {
    id: '2x1',
    label: '2" × 1"',
    subtitle: 'Compact shelf & jar tag',
    previewWidthPx: 212,
    printWidthCss: '2in',
    printMinHeightCss: '1in',
    barHeight: 28,
    compact: true,
  },
  '2.25x1.25': {
    id: '2.25x1.25',
    label: '2.25" × 1.25"',
    subtitle: 'Standard retail barcode',
    previewWidthPx: 236,
    printWidthCss: '2.25in',
    printMinHeightCss: '1.25in',
    barHeight: 36,
    compact: false,
  },
  '3x2': {
    id: '3x2',
    label: '3" × 2"',
    subtitle: 'Large promo & bin sticker',
    previewWidthPx: 296,
    printWidthCss: '3in',
    printMinHeightCss: '2in',
    barHeight: 52,
    compact: false,
  },
  '58mm': {
    id: '58mm',
    label: '58mm Roll',
    subtitle: 'Continuous thermal receipt tape',
    previewWidthPx: 224,
    printWidthCss: '58mm',
    printMinHeightCss: 'auto',
    barHeight: 44,
    compact: false,
  },
};

export const THERMAL_SIZE_LIST: ThermalSizePreset[] = [
  THERMAL_SIZE_PRESETS['2x1'],
  THERMAL_SIZE_PRESETS['2.25x1.25'],
  THERMAL_SIZE_PRESETS['3x2'],
  THERMAL_SIZE_PRESETS['58mm'],
];

export const DEFAULT_LABEL_FIELD_OPTIONS: LabelFieldOptions = {
  showTitle: true,
  showPrice: true,
  showCompareAt: true,
  showTagNote: true,
  showStoreName: false,
  showSku: true,
  priceEmphasis: 'bold',
};

export function sanitizeTagNote(raw: string): string {
  return raw.trim().slice(0, MAX_TAG_NOTE_CHARS);
}

export function formatCentsInputValue(cents: number): string {
  const safe = Math.max(0, Math.round(cents));
  return (safe / 100).toFixed(2);
}

export function parsePriceDollarsToCents(raw: string): number | null {
  const cleaned = raw.replace(/[^0-9.]/g, '').trim();
  if (!cleaned) return null;
  if (!/^\d+(\.\d{0,2})?$/.test(cleaned)) {
    const num = Number.parseFloat(cleaned);
    if (!Number.isFinite(num) || num < 0) return null;
    return Math.min(100_000_000, Math.round(num * 100));
  }
  const num = Number.parseFloat(cleaned);
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.min(100_000_000, Math.round(num * 100));
}

export function resolveEffectiveLabelPricing(
  product: Product,
  customization: LabelProductCustomization | undefined,
  canCustomizePricing: boolean,
): {
  effectivePriceCents: number;
  compareAtCents: number | null;
  tagNote: string;
  isCustomPrice: boolean;
} {
  if (!canCustomizePricing || !customization) {
    return {
      effectivePriceCents: product.priceCents,
      compareAtCents: null,
      tagNote: '',
      isCustomPrice: false,
    };
  }

  const effectivePriceCents =
    customization.customPriceCents !== null &&
    Number.isFinite(customization.customPriceCents) &&
    customization.customPriceCents >= 0
      ? Math.round(customization.customPriceCents)
      : product.priceCents;

  const compareAtCents =
    customization.compareAtCents !== null &&
    Number.isFinite(customization.compareAtCents) &&
    customization.compareAtCents > effectivePriceCents
      ? Math.round(customization.compareAtCents)
      : null;

  const tagNote = sanitizeTagNote(customization.tagNote);
  const isCustomPrice = effectivePriceCents !== product.priceCents;

  return {
    effectivePriceCents,
    compareAtCents,
    tagNote,
    isCustomPrice,
  };
}

export function buildExpandedLabelQueue(params: {
  products: ReadonlyArray<Product>;
  labelCounts: Readonly<Record<string, number>>;
  customizations: Readonly<Record<string, LabelProductCustomization>>;
  canCustomizePricing: boolean;
  maxLabels?: number;
}): ExpandedBarcodeLabel[] {
  const cap = params.maxLabels ?? MAX_TOTAL_LABELS;
  const list: ExpandedBarcodeLabel[] = [];

  for (const product of params.products) {
    const count = Math.max(0, Math.round(params.labelCounts[product.id] ?? 0));
    if (count <= 0) continue;

    const trimmedPrimary = (product.barcode || '').trim();
    const barcodeValue = trimmedPrimary || product.sku;
    const usesSkuFallback = !trimmedPrimary;
    const resolved = resolveEffectiveLabelPricing(
      product,
      params.customizations[product.id],
      params.canCustomizePricing,
    );

    for (let i = 0; i < count; i += 1) {
      if (list.length >= cap) break;
      list.push({
        key: `${product.id}_${i}`,
        product,
        barcodeValue,
        usesSkuFallback,
        ...resolved,
      });
    }
    if (list.length >= cap) break;
  }

  return list;
}

export function computeLowStockLabelCounts(products: ReadonlyArray<Product>): Record<string, number> {
  const next: Record<string, number> = {};
  for (const p of products) {
    if (p.trackInventory && p.stockQty <= p.lowStockThreshold) {
      next[p.id] = 1;
    }
  }
  return next;
}

export function computeMissingBarcodeLabelCounts(
  products: ReadonlyArray<Product>,
): Record<string, number> {
  const next: Record<string, number> = {};
  for (const p of products) {
    if (!(p.barcode || '').trim()) {
      next[p.id] = 1;
    }
  }
  return next;
}

export function computeMatchStockLabelCounts(
  products: ReadonlyArray<Product>,
): Record<string, number> {
  const next: Record<string, number> = {};
  let total = 0;
  for (const p of products) {
    if (!p.active || !p.trackInventory || p.stockQty <= 0) continue;
    const remaining = MAX_TOTAL_LABELS - total;
    if (remaining <= 0) break;
    const qty = Math.min(MAX_COPIES_PER_SKU, remaining, Math.round(p.stockQty));
    if (qty > 0) {
      next[p.id] = qty;
      total += qty;
    }
  }
  return next;
}

const PREFS_STORAGE_KEY = 'counterline_label_studio_prefs_v1';

export interface StoredLabelStudioPrefs {
  layout: LabelPrintLayout;
  thermalSize: ThermalSizeId;
  fields: LabelFieldOptions;
}

export function loadLabelStudioPrefs(): Partial<StoredLabelStudioPrefs> | null {
  if (typeof window === 'undefined' || !window.localStorage) return null;
  try {
    const raw = window.localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return null;

    const layout: LabelPrintLayout | undefined =
      parsed.layout === 'grid' || parsed.layout === 'thermal' ? parsed.layout : undefined;
    const thermalSize: ThermalSizeId | undefined =
      parsed.thermalSize === '2x1' ||
      parsed.thermalSize === '2.25x1.25' ||
      parsed.thermalSize === '3x2' ||
      parsed.thermalSize === '58mm'
        ? parsed.thermalSize
        : undefined;

    const rawFields = parsed.fields as Record<string, unknown> | undefined;
    const fields: LabelFieldOptions | undefined =
      rawFields && typeof rawFields === 'object'
        ? {
            showTitle: rawFields.showTitle !== false,
            showPrice: rawFields.showPrice !== false,
            showCompareAt: rawFields.showCompareAt !== false,
            showTagNote: rawFields.showTagNote !== false,
            showStoreName: rawFields.showStoreName === true,
            showSku: rawFields.showSku !== false,
            priceEmphasis: rawFields.priceEmphasis === 'standard' ? 'standard' : 'bold',
          }
        : undefined;

    return {
      ...(layout ? { layout } : {}),
      ...(thermalSize ? { thermalSize } : {}),
      ...(fields ? { fields } : {}),
    };
  } catch {
    return null;
  }
}

export function saveLabelStudioPrefs(prefs: StoredLabelStudioPrefs): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore storage quota errors cleanly
  }
}

export const MAX_LABEL_PRESET_NAME_CHARS = SCHEMA_LIMITS.LABEL_PRESET_NAME_MAX;
export const MAX_LABEL_PRESET_OVERRIDES = SCHEMA_LIMITS.LABEL_PRESET_OVERRIDES_MAX;

export function sanitizeLabelPresetName(raw: string): string {
  return raw.trim().slice(0, MAX_LABEL_PRESET_NAME_CHARS);
}

export function normalizeLabelPresetFields(
  raw?: Partial<LabelFieldOptions> | null,
): LabelPresetFields {
  return {
    showTitle: raw?.showTitle !== false,
    showPrice: raw?.showPrice !== false,
    showCompareAt: raw?.showCompareAt !== false,
    showTagNote: raw?.showTagNote !== false,
    showStoreName: raw?.showStoreName === true,
    showSku: raw?.showSku !== false,
    priceEmphasis: raw?.priceEmphasis === 'standard' ? 'standard' : 'bold',
  };
}

export function sanitizeSkuOverridesList(
  entries: ReadonlyArray<LabelPresetSkuOverride>,
): LabelPresetSkuOverride[] {
  const validIdRegex = /^[a-zA-Z0-9_-]{1,128}$/;
  const deduped = new Map<string, LabelPresetSkuOverride>();

  for (const entry of entries) {
    if (!entry || typeof entry.productId !== 'string') continue;
    const productId = entry.productId.trim();
    if (!validIdRegex.test(productId)) continue;

    const customPriceCents =
      typeof entry.customPriceCents === 'number' &&
      Number.isFinite(entry.customPriceCents) &&
      entry.customPriceCents >= 0
        ? Math.min(100_000_000, Math.round(entry.customPriceCents))
        : null;

    const compareAtCents =
      typeof entry.compareAtCents === 'number' &&
      Number.isFinite(entry.compareAtCents) &&
      entry.compareAtCents >= 0
        ? Math.min(100_000_000, Math.round(entry.compareAtCents))
        : null;

    const tagNote = sanitizeTagNote(typeof entry.tagNote === 'string' ? entry.tagNote : '');

    if (customPriceCents === null && compareAtCents === null && !tagNote) continue;

    deduped.set(productId, {
      productId,
      customPriceCents,
      compareAtCents,
      tagNote,
    });
  }

  return Array.from(deduped.values())
    .sort((a, b) => a.productId.localeCompare(b.productId))
    .slice(0, MAX_LABEL_PRESET_OVERRIDES);
}

export function buildLabelPresetSkuOverrides(params: {
  products: ReadonlyArray<Product>;
  customizations: Readonly<Record<string, LabelProductCustomization>>;
}): { skuOverrides: LabelPresetSkuOverride[]; truncatedCount: number } {
  const productById = new Map<string, Product>();
  for (const product of params.products) {
    productById.set(product.id, product);
  }

  const allOverrides: LabelPresetSkuOverride[] = [];
  for (const [productId, customization] of Object.entries(params.customizations)) {
    const product = productById.get(productId);
    if (!product || !customization) continue;

    const resolved = resolveEffectiveLabelPricing(product, customization, true);
    const hasCustomPrice = resolved.isCustomPrice;
    const hasCompareAt = resolved.compareAtCents !== null;
    const hasTagNote = resolved.tagNote.length > 0;
    if (!hasCustomPrice && !hasCompareAt && !hasTagNote) continue;

    allOverrides.push({
      productId,
      customPriceCents: hasCustomPrice ? resolved.effectivePriceCents : null,
      compareAtCents: resolved.compareAtCents,
      tagNote: resolved.tagNote,
    });
  }

  const sorted = allOverrides.sort((a, b) => a.productId.localeCompare(b.productId));
  const sanitized = sanitizeSkuOverridesList(sorted);
  return {
    skuOverrides: sanitized,
    truncatedCount: Math.max(0, sorted.length - sanitized.length),
  };
}

export interface HydratedLabelPresetState {
  layout: LabelPrintLayout;
  thermalSize: ThermalSizeId;
  fields: LabelFieldOptions;
  customizations: Record<string, LabelProductCustomization>;
  draftInputs: Record<string, { priceText: string; compareAtText: string; tagNote: string }>;
  appliedSkuIds: string[];
  missingProductIds: string[];
}

export function hydrateLabelPresetToStudioState(params: {
  preset: Pick<LabelPreset, 'layout' | 'thermalSize' | 'fields' | 'skuOverrides'>;
  products: ReadonlyArray<Product>;
}): HydratedLabelPresetState {
  const productById = new Map<string, Product>();
  for (const product of params.products) {
    productById.set(product.id, product);
  }

  const layout: LabelPrintLayout = params.preset.layout === 'thermal' ? 'thermal' : 'grid';
  const thermalSize: ThermalSizeId =
    params.preset.thermalSize === '2x1' ||
    params.preset.thermalSize === '2.25x1.25' ||
    params.preset.thermalSize === '3x2' ||
    params.preset.thermalSize === '58mm'
      ? params.preset.thermalSize
      : '2.25x1.25';
  const fields = normalizeLabelPresetFields(params.preset.fields);

  const customizations: Record<string, LabelProductCustomization> = {};
  const draftInputs: Record<
    string,
    { priceText: string; compareAtText: string; tagNote: string }
  > = {};
  const appliedSkuIds: string[] = [];
  const missingProductIds: string[] = [];

  for (const item of params.preset.skuOverrides || []) {
    const product = productById.get(item.productId);
    if (!product) {
      missingProductIds.push(item.productId);
      continue;
    }

    const customPriceCents =
      typeof item.customPriceCents === 'number' &&
      Number.isFinite(item.customPriceCents) &&
      item.customPriceCents >= 0
        ? Math.round(item.customPriceCents)
        : null;
    const compareAtCents =
      typeof item.compareAtCents === 'number' &&
      Number.isFinite(item.compareAtCents) &&
      item.compareAtCents >= 0
        ? Math.round(item.compareAtCents)
        : null;
    const tagNote = sanitizeTagNote(item.tagNote || '');

    customizations[product.id] = {
      customPriceCents,
      compareAtCents,
      tagNote,
    };

    const effectiveCents = customPriceCents ?? product.priceCents;
    draftInputs[product.id] = {
      priceText: formatCentsInputValue(effectiveCents),
      compareAtText: compareAtCents !== null ? formatCentsInputValue(compareAtCents) : '',
      tagNote,
    };
    appliedSkuIds.push(product.id);
  }

  return {
    layout,
    thermalSize,
    fields,
    customizations,
    draftInputs,
    appliedSkuIds,
    missingProductIds,
  };
}

export interface LabelPresetSnapshotComparable {
  layout: LabelPrintLayout;
  thermalSize: ThermalSizeId;
  fields: LabelFieldOptions;
  skuOverrides: ReadonlyArray<LabelPresetSkuOverride>;
}

export function areLabelPresetSnapshotsEqual(
  a: LabelPresetSnapshotComparable,
  b: LabelPresetSnapshotComparable,
): boolean {
  if (a.layout !== b.layout) return false;
  if (a.thermalSize !== b.thermalSize) return false;

  const fa = normalizeLabelPresetFields(a.fields);
  const fb = normalizeLabelPresetFields(b.fields);
  if (
    fa.showTitle !== fb.showTitle ||
    fa.showPrice !== fb.showPrice ||
    fa.showCompareAt !== fb.showCompareAt ||
    fa.showTagNote !== fb.showTagNote ||
    fa.showStoreName !== fb.showStoreName ||
    fa.showSku !== fb.showSku ||
    fa.priceEmphasis !== fb.priceEmphasis
  ) {
    return false;
  }

  const sa = sanitizeSkuOverridesList(a.skuOverrides);
  const sb = sanitizeSkuOverridesList(b.skuOverrides);
  if (sa.length !== sb.length) return false;

  for (let i = 0; i < sa.length; i += 1) {
    if (
      sa[i].productId !== sb[i].productId ||
      sa[i].customPriceCents !== sb[i].customPriceCents ||
      sa[i].compareAtCents !== sb[i].compareAtCents ||
      sa[i].tagNote !== sb[i].tagNote
    ) {
      return false;
    }
  }

  return true;
}

const QUICK_PRINT_PREFS_STORAGE_KEY = 'counterline_quick_print_prefs_v1';

export type QuickPrintCopyMode = 'single' | 'match_stock';

export interface QuickPrintPrefs {
  enabled: boolean;
  copyMode: QuickPrintCopyMode;
}

export const DEFAULT_QUICK_PRINT_PREFS: QuickPrintPrefs = {
  enabled: false,
  copyMode: 'single',
};

export function loadQuickPrintPrefs(): QuickPrintPrefs {
  if (typeof window === 'undefined' || !window.localStorage) {
    return { ...DEFAULT_QUICK_PRINT_PREFS };
  }
  try {
    const raw = window.localStorage.getItem(QUICK_PRINT_PREFS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_QUICK_PRINT_PREFS };
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') {
      return { ...DEFAULT_QUICK_PRINT_PREFS };
    }
    return {
      enabled: parsed.enabled === true,
      copyMode: parsed.copyMode === 'match_stock' ? 'match_stock' : 'single',
    };
  } catch {
    return { ...DEFAULT_QUICK_PRINT_PREFS };
  }
}

export function saveQuickPrintPrefs(prefs: QuickPrintPrefs): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(
      QUICK_PRINT_PREFS_STORAGE_KEY,
      JSON.stringify({
        enabled: Boolean(prefs.enabled),
        copyMode: prefs.copyMode === 'match_stock' ? 'match_stock' : 'single',
      }),
    );
  } catch {
    // Ignore storage quota errors cleanly
  }
}

export function computeQuickPrintLabelCount(
  product: Pick<Product, 'trackInventory' | 'stockQty'>,
  copyMode: QuickPrintCopyMode,
): number {
  if (copyMode !== 'match_stock') return 1;
  if (!product.trackInventory || product.stockQty <= 0) return 1;
  return Math.min(MAX_COPIES_PER_SKU, Math.max(1, Math.round(product.stockQty)));
}

export function mergeSavedProductIntoCatalog(
  products: ReadonlyArray<Product>,
  savedProduct: Product | null | undefined,
): Product[] {
  if (!savedProduct) return [...products];
  const exists = products.some((p) => p.id === savedProduct.id);
  if (exists) {
    return products.map((p) => (p.id === savedProduct.id ? savedProduct : p));
  }
  return [savedProduct, ...products];
}

