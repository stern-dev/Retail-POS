import {
  BarcodeMatchSource,
  findProductByBarcodeOrSku,
  normalizeBarcode,
  productMatchesSearchQuery,
} from './barcodeMatching';
import {
  QuickPrintCopyMode,
  computeQuickPrintLabelCount,
} from './thermalLabels';
import { Product } from '../types/pos';

export type ScanSimulatorMode = 'lookup' | 'instant_print';

export type ScanSimulationSource =
  | 'manual'
  | 'catalog_pick'
  | 'hid_burst'
  | 'phone_camera'
  | 'serial_port'
  | 'unknown_test';

export type SimulatedStockState =
  | 'in_stock'
  | 'low_stock'
  | 'out_of_stock'
  | 'untracked'
  | 'inactive'
  | 'unmatched';

export type SimulatorCatalogFilter = 'all' | 'barcoded' | 'sku_fallback';

export interface SimulatedScanResult {
  id: string;
  code: string;
  source: ScanSimulationSource;
  mode: ScanSimulatorMode;
  timestampMs: number;
  matchedProduct: Product | null;
  matchType: BarcodeMatchSource | null;
  queuedLabelCount: number;
  stockState: SimulatedStockState;
}

export function getSimulatedStockState(product: Product | null): SimulatedStockState {
  if (!product) return 'unmatched';
  if (!product.active) return 'inactive';
  if (!product.trackInventory) return 'untracked';
  if (product.stockQty <= 0) return 'out_of_stock';
  if (product.stockQty <= product.lowStockThreshold) return 'low_stock';
  return 'in_stock';
}

export function resolveSimulatedScan(
  products: readonly Product[],
  rawCode: string,
  options: {
    source: ScanSimulationSource;
    mode: ScanSimulatorMode;
    copyMode: QuickPrintCopyMode;
    timestampMs?: number;
    id?: string;
  },
): SimulatedScanResult {
  const code = normalizeBarcode(rawCode);
  const match = code ? findProductByBarcodeOrSku(products, code) : null;
  const matchedProduct = match ? match.product : null;
  const matchType = match ? match.matchType : null;
  const timestampMs = options.timestampMs ?? Date.now();
  const queuedLabelCount = matchedProduct
    ? computeQuickPrintLabelCount(matchedProduct, options.copyMode)
    : 0;

  return {
    id: options.id ?? `sim_${timestampMs}_${Math.random().toString(36).slice(2, 7)}`,
    code,
    source: options.source,
    mode: options.mode,
    timestampMs,
    matchedProduct,
    matchType,
    queuedLabelCount,
    stockState: getSimulatedStockState(matchedProduct),
  };
}

export function getScanMatchChannelLabel(matchType: BarcodeMatchSource | null): string {
  switch (matchType) {
    case 'barcode':
      return 'Primary Barcode';
    case 'vendor_barcode':
      return 'Vendor Alias';
    case 'sku':
      return 'SKU Fallback';
    default:
      return 'No Match';
  }
}

export function getScanSourceLabel(source: ScanSimulationSource): string {
  switch (source) {
    case 'manual':
      return 'Manual';
    case 'catalog_pick':
      return 'Catalog Pick';
    case 'hid_burst':
      return 'HID Burst';
    case 'phone_camera':
      return 'Phone Camera';
    case 'serial_port':
      return 'Wired Serial';
    case 'unknown_test':
      return 'Unknown Test';
  }
}

export function getScanSampleCode(product: Product): string {
  const primary = (product.barcode || '').trim();
  if (primary) return primary;
  const firstVendor = (product.vendorBarcodes?.[0] || '').trim();
  if (firstVendor) return firstVendor;
  return product.sku.trim();
}

export function generateUnknownTestCode(products: readonly Product[]): string {
  let suffix = 999001;
  while (suffix < 999999) {
    const candidate = `UNKNOWN-${suffix}`;
    if (!findProductByBarcodeOrSku(products, candidate)) {
      return candidate;
    }
    suffix += 1;
  }
  return `UNKNOWN-${Date.now().toString().slice(-6)}`;
}

export function appendScanHistory(
  history: readonly SimulatedScanResult[],
  next: SimulatedScanResult,
  maxItems = 10,
): SimulatedScanResult[] {
  return [next, ...history].slice(0, Math.max(1, maxItems));
}

export function filterSimulatorCatalogProducts(
  products: readonly Product[],
  query: string,
  filter: SimulatorCatalogFilter,
): Product[] {
  return products.filter((product) => {
    if (!productMatchesSearchQuery(product, query)) return false;
    const hasPrimaryOrVendor = Boolean(
      (product.barcode || '').trim() ||
        (product.vendorBarcodes && product.vendorBarcodes.some((c) => c.trim().length > 0)),
    );
    if (filter === 'barcoded' && !hasPrimaryOrVendor) return false;
    if (filter === 'sku_fallback' && (product.barcode || '').trim().length > 0) return false;
    return true;
  });
}
