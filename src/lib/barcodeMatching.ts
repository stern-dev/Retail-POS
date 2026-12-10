import { Product, SCHEMA_LIMITS } from '../types/pos';

export type BarcodeMatchSource = 'barcode' | 'vendor_barcode' | 'sku';

export interface BarcodeMatchResult {
  product: Product;
  matchType: BarcodeMatchSource;
}

export function normalizeBarcode(raw: string): string {
  return raw.trim().slice(0, SCHEMA_LIMITS.PRODUCT_BARCODE_MAX);
}

export function sanitizeVendorBarcodes(
  codes?: readonly string[] | null,
  primaryBarcode?: string | null,
): string[] {
  if (!codes || codes.length === 0) return [];
  const primaryLower = normalizeBarcode(primaryBarcode || '').toLowerCase();
  const seen = new Set<string>();
  const out: string[] = [];

  for (const raw of codes) {
    const clean = normalizeBarcode(String(raw || ''));
    if (!clean) continue;
    const lower = clean.toLowerCase();
    if (primaryLower && lower === primaryLower) continue;
    if (seen.has(lower)) continue;
    seen.add(lower);
    out.push(clean);
    if (out.length >= SCHEMA_LIMITS.VENDOR_BARCODES_MAX) break;
  }

  return out;
}

export function findProductByBarcodeOrSku(
  products: readonly Product[],
  rawCode: string,
): BarcodeMatchResult | null {
  const lower = normalizeBarcode(rawCode).toLowerCase();
  if (!lower) return null;

  for (const p of products) {
    if (p.barcode && p.barcode.trim().toLowerCase() === lower) {
      return { product: p, matchType: 'barcode' };
    }
  }

  for (const p of products) {
    if (
      p.vendorBarcodes &&
      p.vendorBarcodes.some((code) => code.trim().toLowerCase() === lower)
    ) {
      return { product: p, matchType: 'vendor_barcode' };
    }
  }

  for (const p of products) {
    if (p.sku.trim().toLowerCase() === lower) {
      return { product: p, matchType: 'sku' };
    }
  }

  return null;
}

export function findBarcodeConflict(
  products: readonly Product[],
  rawCode: string,
  excludeProductId?: string | null,
): Product | null {
  const lower = normalizeBarcode(rawCode).toLowerCase();
  if (!lower) return null;

  for (const p of products) {
    if (excludeProductId && p.id === excludeProductId) continue;
    if (p.barcode && p.barcode.trim().toLowerCase() === lower) return p;
    if (p.sku.trim().toLowerCase() === lower) return p;
    if (
      p.vendorBarcodes &&
      p.vendorBarcodes.some((code) => code.trim().toLowerCase() === lower)
    ) {
      return p;
    }
  }

  return null;
}

export function productMatchesSearchQuery(product: Product, rawQuery: string): boolean {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return true;

  if (product.name.toLowerCase().includes(q)) return true;
  if (product.sku.toLowerCase().includes(q)) return true;
  if (product.category.toLowerCase().includes(q)) return true;
  if (product.barcode && product.barcode.toLowerCase().includes(q)) return true;
  if (
    product.vendorBarcodes &&
    product.vendorBarcodes.some((code) => code.toLowerCase().includes(q))
  ) {
    return true;
  }

  return false;
}
