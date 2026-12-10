import * as XLSX from 'xlsx';
import { Product, SCHEMA_LIMITS } from '../types/pos';

export type CatalogImportField =
  | 'sku'
  | 'name'
  | 'category'
  | 'price'
  | 'stockQty'
  | 'lowStockThreshold'
  | 'barcode'
  | 'trackInventory'
  | 'active';

export type ColumnMapping = Record<CatalogImportField, number | null>;
export type DuplicateSkuPolicy = 'update' | 'skip';
export type PriceInputMode = 'decimal' | 'cents';
export type StocktakeMode = 'count' | 'restock';

export interface ParsedSheetTable {
  name: string;
  headers: string[];
  rows: string[][];
}

export interface ParsedWorkbook {
  sheetNames: string[];
  sheets: Record<string, ParsedSheetTable>;
}

export interface NormalizedImportProduct {
  sku: string;
  barcode: string;
  name: string;
  category: string;
  priceCents: number;
  stockQty: number;
  lowStockThreshold: number;
  trackInventory: boolean;
  active: boolean;
}

export interface ImportPreviewRow {
  rowNumber: number;
  action: 'create' | 'update' | 'skip' | 'error';
  existingProductId?: string;
  existingProduct?: Product;
  data: NormalizedImportProduct;
  errors: string[];
}

export interface ImportPreviewSummary {
  rows: ImportPreviewRow[];
  totalRows: number;
  createCount: number;
  updateCount: number;
  skipCount: number;
  errorCount: number;
}

export const IMPORT_FIELD_META: Array<{
  key: CatalogImportField;
  label: string;
  required: boolean;
  hint: string;
}> = [
  { key: 'sku', label: 'SKU', required: true, hint: 'Unique item code' },
  { key: 'name', label: 'Product Title', required: true, hint: 'Display name' },
  { key: 'category', label: 'Category', required: false, hint: 'Defaults to General' },
  { key: 'price', label: 'Unit Price', required: false, hint: 'e.g. 24.50 or cents' },
  { key: 'stockQty', label: 'Stock Qty', required: false, hint: 'Defaults to 0' },
  {
    key: 'lowStockThreshold',
    label: 'Low Alert',
    required: false,
    hint: 'Store default if blank',
  },
  { key: 'barcode', label: 'Barcode', required: false, hint: 'UPC / EAN / QR' },
  { key: 'trackInventory', label: 'Track Stock', required: false, hint: 'true / false' },
  { key: 'active', label: 'Active / Visible', required: false, hint: 'true / false' },
];

function normalizeHeaderKey(header: string): string {
  return header.trim().toLowerCase().replace(/[^a-z0-9]/g, '');
}

const FIELD_SYNONYMS: Record<CatalogImportField, string[]> = {
  sku: ['sku', 'skucode', 'itemcode', 'productcode', 'itemsku', 'partnumber', 'code'],
  barcode: ['barcode', 'upc', 'ean', 'gtin', 'isbn', 'scancode', 'qr'],
  name: ['name', 'productname', 'title', 'producttitle', 'itemname', 'product', 'item'],
  category: ['category', 'department', 'dept', 'collection', 'group', 'producttype', 'type'],
  price: [
    'price',
    'unitprice',
    'retailprice',
    'saleprice',
    'sellingprice',
    'pricecents',
    'unitpricecents',
    'amount',
  ],
  stockQty: [
    'stockqty',
    'stock',
    'qty',
    'quantity',
    'onhand',
    'stockonhand',
    'inventory',
    'count',
    'available',
  ],
  lowStockThreshold: [
    'lowstockthreshold',
    'lowstock',
    'lowalert',
    'reorderpoint',
    'reorderlevel',
    'reorder',
    'minstock',
    'threshold',
  ],
  trackInventory: ['trackinventory', 'trackstock', 'tracked', 'inventorytracking'],
  active: ['active', 'status', 'enabled', 'visible', 'onregister', 'published'],
};

export function autoMapHeaders(headers: string[]): ColumnMapping {
  const normalized = headers.map(normalizeHeaderKey);
  const usedCols = new Set<number>();

  const findMatch = (synonyms: string[]): number | null => {
    for (const syn of synonyms) {
      const exactIdx = normalized.findIndex((h, idx) => !usedCols.has(idx) && h === syn);
      if (exactIdx !== -1) {
        usedCols.add(exactIdx);
        return exactIdx;
      }
    }
    for (const syn of synonyms) {
      if (syn.length < 4) continue;
      const partialIdx = normalized.findIndex((h, idx) => !usedCols.has(idx) && h.includes(syn));
      if (partialIdx !== -1) {
        usedCols.add(partialIdx);
        return partialIdx;
      }
    }
    return null;
  };

  return {
    sku: findMatch(FIELD_SYNONYMS.sku),
    barcode: findMatch(FIELD_SYNONYMS.barcode),
    name: findMatch(FIELD_SYNONYMS.name),
    category: findMatch(FIELD_SYNONYMS.category),
    price: findMatch(FIELD_SYNONYMS.price),
    stockQty: findMatch(FIELD_SYNONYMS.stockQty),
    lowStockThreshold: findMatch(FIELD_SYNONYMS.lowStockThreshold),
    trackInventory: findMatch(FIELD_SYNONYMS.trackInventory),
    active: findMatch(FIELD_SYNONYMS.active),
  };
}

export function detectPriceInputMode(headers: string[], priceColumnIdx: number | null): PriceInputMode {
  if (priceColumnIdx === null) return 'decimal';
  const norm = normalizeHeaderKey(headers[priceColumnIdx] || '');
  return norm.includes('cents') ? 'cents' : 'decimal';
}

export function parseCatalogWorkbook(buffer: ArrayBuffer | Uint8Array): ParsedWorkbook {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  const wb = XLSX.read(bytes, { type: 'array' });
  const sheetNames = wb.SheetNames.slice();
  const sheets: Record<string, ParsedSheetTable> = {};

  for (const name of sheetNames) {
    const ws = wb.Sheets[name];
    const matrix = XLSX.utils.sheet_to_json<unknown[]>(ws, {
      header: 1,
      defval: '',
      raw: false,
    });

    const nonEmptyRows = matrix
      .map((row) => row.map((cell) => String(cell ?? '').trim()))
      .filter((row) => row.some((cell) => cell.length > 0));

    if (nonEmptyRows.length === 0) {
      sheets[name] = { name, headers: [], rows: [] };
      continue;
    }

    const rawHeaders = nonEmptyRows[0];
    const colCount = Math.max(
      rawHeaders.length,
      ...nonEmptyRows.slice(1).map((r) => r.length),
    );
    const headers = Array.from({ length: colCount }, (_, idx) => {
      const h = (rawHeaders[idx] || '').trim();
      return h || `Column ${idx + 1}`;
    });

    const rows = nonEmptyRows.slice(1).map((r) =>
      Array.from({ length: colCount }, (_, idx) => (r[idx] ?? '').trim()),
    );

    sheets[name] = { name, headers, rows };
  }

  return { sheetNames, sheets };
}

function parseBooleanCell(raw: string, fallback: boolean): { value: boolean; valid: boolean } {
  const clean = raw.trim().toLowerCase();
  if (!clean) return { value: fallback, valid: true };
  if (['true', '1', 'yes', 'y', 'on', 'active', 'visible', 'published', 'enabled'].includes(clean)) {
    return { value: true, valid: true };
  }
  if (['false', '0', 'no', 'n', 'off', 'inactive', 'hidden', 'archived', 'disabled', 'draft'].includes(clean)) {
    return { value: false, valid: true };
  }
  return { value: fallback, valid: false };
}

function parsePriceCell(
  raw: string,
  mode: PriceInputMode,
  fallbackCents: number,
): { cents: number; valid: boolean } {
  const clean = raw.trim();
  if (!clean) return { cents: fallbackCents, valid: true };
  if (clean.startsWith('-') || /^\(.*\)$/.test(clean)) {
    return { cents: 0, valid: false };
  }
  const stripped = clean.replace(/[^0-9.\-]/g, '');
  if (!stripped || !/^\d+(\.\d+)?$/.test(stripped)) {
    return { cents: 0, valid: false };
  }
  const num = Number.parseFloat(stripped);
  if (!Number.isFinite(num) || num < 0) {
    return { cents: 0, valid: false };
  }
  const cents = mode === 'cents' ? Math.round(num) : Math.round(num * 100);
  if (cents > 100_000_000) {
    return { cents: 100_000_000, valid: false };
  }
  return { cents, valid: true };
}

function parseIntegerCell(
  raw: string,
  fallback: number,
  maxAllowed: number,
): { value: number; valid: boolean } {
  const clean = raw.trim().replace(/,/g, '');
  if (!clean) return { value: fallback, valid: true };
  if (!/^\d+$/.test(clean)) {
    return { value: fallback, valid: false };
  }
  const parsed = Number.parseInt(clean, 10);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > maxAllowed) {
    return { value: fallback, valid: false };
  }
  return { value: parsed, valid: true };
}

export function buildImportPreview(params: {
  rows: string[][];
  mapping: ColumnMapping;
  existingProducts: Product[];
  duplicatePolicy: DuplicateSkuPolicy;
  priceMode: PriceInputMode;
  defaultLowStock: number;
}): ImportPreviewSummary {
  const { rows, mapping, existingProducts, duplicatePolicy, priceMode, defaultLowStock } = params;

  const existingBySku = new Map<string, Product>();
  for (const prod of existingProducts) {
    existingBySku.set(prod.sku.trim().toLowerCase(), prod);
  }

  const seenSkusInFile = new Set<string>();
  const previewRows: ImportPreviewRow[] = [];
  let createCount = 0;
  let updateCount = 0;
  let skipCount = 0;
  let errorCount = 0;

  const readCell = (row: string[], field: CatalogImportField): string => {
    const idx = mapping[field];
    if (idx === null || idx < 0 || idx >= row.length) return '';
    return row[idx].trim();
  };

  rows.forEach((row, rowIdx) => {
    const rowNumber = rowIdx + 2; // 1-indexed spreadsheet row after header
    const errors: string[] = [];

    const rawSku = readCell(row, 'sku');
    if (mapping.sku === null) {
      errors.push('Map SKU column');
    } else if (!rawSku) {
      errors.push('Missing SKU');
    } else if (rawSku.length > SCHEMA_LIMITS.PRODUCT_SKU_MAX) {
      errors.push(`SKU exceeds ${SCHEMA_LIMITS.PRODUCT_SKU_MAX} chars`);
    }

    const skuKey = rawSku.toLowerCase();
    if (rawSku) {
      if (seenSkusInFile.has(skuKey)) {
        errors.push('Duplicate SKU in file');
      } else {
        seenSkusInFile.add(skuKey);
      }
    }

    const existing = rawSku ? existingBySku.get(skuKey) : undefined;
    const isUpdateCandidate = Boolean(existing) && duplicatePolicy === 'update';

    const rawName = readCell(row, 'name');
    let name = rawName;
    if (mapping.name === null) {
      if (isUpdateCandidate && existing) {
        name = existing.name;
      } else {
        errors.push('Map Product Title column');
      }
    } else if (!rawName) {
      if (isUpdateCandidate && existing) {
        name = existing.name;
      } else {
        errors.push('Missing Product Title');
      }
    }
    name = name.slice(0, SCHEMA_LIMITS.PRODUCT_NAME_MAX);

    const rawCategory = readCell(row, 'category');
    const category = (
      rawCategory ||
      (isUpdateCandidate && existing ? existing.category : 'General')
    ).slice(0, SCHEMA_LIMITS.PRODUCT_CATEGORY_MAX);

    const rawBarcode = readCell(row, 'barcode');
    if (rawBarcode.length > SCHEMA_LIMITS.PRODUCT_BARCODE_MAX) {
      errors.push(`Barcode exceeds ${SCHEMA_LIMITS.PRODUCT_BARCODE_MAX} chars`);
    }
    const barcode =
      mapping.barcode !== null
        ? rawBarcode.slice(0, SCHEMA_LIMITS.PRODUCT_BARCODE_MAX)
        : isUpdateCandidate && existing
          ? existing.barcode || ''
          : '';

    const priceFallback = isUpdateCandidate && existing ? existing.priceCents : 0;
    const parsedPrice =
      mapping.price !== null
        ? parsePriceCell(readCell(row, 'price'), priceMode, priceFallback)
        : { cents: priceFallback, valid: true };
    if (!parsedPrice.valid) {
      errors.push('Invalid price');
    }

    const stockFallback = isUpdateCandidate && existing ? existing.stockQty : 0;
    const parsedStock =
      mapping.stockQty !== null
        ? parseIntegerCell(readCell(row, 'stockQty'), stockFallback, 1_000_000)
        : { value: stockFallback, valid: true };
    if (!parsedStock.valid) {
      errors.push('Invalid stock qty');
    }

    const lowFallback =
      isUpdateCandidate && existing ? existing.lowStockThreshold : defaultLowStock;
    const parsedLow =
      mapping.lowStockThreshold !== null
        ? parseIntegerCell(readCell(row, 'lowStockThreshold'), lowFallback, 100_000)
        : { value: lowFallback, valid: true };
    if (!parsedLow.valid) {
      errors.push('Invalid low alert');
    }

    const trackFallback = isUpdateCandidate && existing ? existing.trackInventory : true;
    const parsedTrack =
      mapping.trackInventory !== null
        ? parseBooleanCell(readCell(row, 'trackInventory'), trackFallback)
        : { value: trackFallback, valid: true };
    if (!parsedTrack.valid) {
      errors.push('Invalid track stock value');
    }

    const activeFallback = isUpdateCandidate && existing ? existing.active : true;
    const parsedActive =
      mapping.active !== null
        ? parseBooleanCell(readCell(row, 'active'), activeFallback)
        : { value: activeFallback, valid: true };
    if (!parsedActive.valid) {
      errors.push('Invalid active flag');
    }

    let action: ImportPreviewRow['action'];
    if (errors.length > 0) {
      action = 'error';
      errorCount += 1;
    } else if (existing) {
      if (duplicatePolicy === 'skip') {
        action = 'skip';
        skipCount += 1;
      } else {
        action = 'update';
        updateCount += 1;
      }
    } else {
      action = 'create';
      createCount += 1;
    }

    previewRows.push({
      rowNumber,
      action,
      existingProductId: existing?.id,
      existingProduct: existing,
      data: {
        sku: rawSku.slice(0, SCHEMA_LIMITS.PRODUCT_SKU_MAX),
        barcode,
        name,
        category,
        priceCents: parsedPrice.cents,
        stockQty: parsedStock.value,
        lowStockThreshold: parsedLow.value,
        trackInventory: parsedTrack.value,
        active: parsedActive.value,
      },
      errors,
    });
  });

  return {
    rows: previewRows,
    totalRows: rows.length,
    createCount,
    updateCount,
    skipCount,
    errorCount,
  };
}

export function buildCatalogExportMatrix(products: Product[]): string[][] {
  const header = [
    'SKU',
    'Barcode',
    'Title',
    'Category',
    'Price',
    'Stock Qty',
    'Low Stock Threshold',
    'Track Inventory',
    'Active',
  ];

  const body =
    products.length > 0
      ? products.map((p) => [
          p.sku,
          p.barcode || '',
          p.name,
          p.category,
          (p.priceCents / 100).toFixed(2),
          String(p.stockQty),
          String(p.lowStockThreshold),
          p.trackInventory ? 'true' : 'false',
          p.active ? 'true' : 'false',
        ])
      : [
          ['APP-0101', '8901234560012', 'Linen Studio Apron', 'Apparel', '48.00', '18', '4', 'true', 'true'],
          ['CER-0204', '8901234560029', 'Stoneware Pour-Over', 'Ceramics', '34.50', '12', '3', 'true', 'true'],
        ];

  return [header, ...body];
}

export function exportCatalogToXlsxBytes(products: Product[]): Uint8Array {
  const matrix = buildCatalogExportMatrix(products);
  const ws = XLSX.utils.aoa_to_sheet(matrix);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Catalog');
  return XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as Uint8Array;
}

export function exportCatalogToCsvString(products: Product[]): string {
  const matrix = buildCatalogExportMatrix(products);
  const ws = XLSX.utils.aoa_to_sheet(matrix);
  return XLSX.utils.sheet_to_csv(ws);
}

export interface StocktakeComputation {
  hasChange: boolean;
  valid: boolean;
  newStockQty: number;
  delta: number;
}

export function computeStocktakeRow(params: {
  currentStockQty: number;
  mode: StocktakeMode;
  rawInput: string;
}): StocktakeComputation {
  const { currentStockQty, mode, rawInput } = params;
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return {
      hasChange: false,
      valid: true,
      newStockQty: currentStockQty,
      delta: 0,
    };
  }

  if (mode === 'count') {
    if (!/^\d+$/.test(trimmed)) {
      return { hasChange: false, valid: false, newStockQty: currentStockQty, delta: 0 };
    }
    const parsed = Number.parseInt(trimmed, 10);
    if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1_000_000) {
      return { hasChange: false, valid: false, newStockQty: currentStockQty, delta: 0 };
    }
    return {
      hasChange: parsed !== currentStockQty,
      valid: true,
      newStockQty: parsed,
      delta: parsed - currentStockQty,
    };
  }

  // Restock (+/- delta) mode
  if (!/^[+-]?\d+$/.test(trimmed)) {
    return { hasChange: false, valid: false, newStockQty: currentStockQty, delta: 0 };
  }
  const deltaInput = Number.parseInt(trimmed, 10);
  if (!Number.isFinite(deltaInput)) {
    return { hasChange: false, valid: false, newStockQty: currentStockQty, delta: 0 };
  }
  const nextQty = Math.min(1_000_000, Math.max(0, currentStockQty + deltaInput));
  return {
    hasChange: nextQty !== currentStockQty,
    valid: true,
    newStockQty: nextQty,
    delta: nextQty - currentStockQty,
  };
}

export interface CatalogFieldDiff {
  field:
    | 'name'
    | 'category'
    | 'priceCents'
    | 'stockQty'
    | 'lowStockThreshold'
    | 'barcode'
    | 'trackInventory'
    | 'active';
  label: string;
  beforeText: string;
  afterText: string;
}

function formatDiffPrice(cents: number, currencySymbol: string): string {
  return `${currencySymbol}${(cents / 100).toFixed(2)}`;
}

export function computeImportRowDiffs(
  row: ImportPreviewRow,
  currencySymbol: string,
): CatalogFieldDiff[] {
  if (row.action !== 'update' || !row.existingProduct) {
    return [];
  }
  const existing = row.existingProduct;
  const next = row.data;
  const diffs: CatalogFieldDiff[] = [];

  if (existing.name !== next.name) {
    diffs.push({
      field: 'name',
      label: 'Title',
      beforeText: existing.name || '—',
      afterText: next.name || '—',
    });
  }
  if (existing.category !== next.category) {
    diffs.push({
      field: 'category',
      label: 'Category',
      beforeText: existing.category || '—',
      afterText: next.category || '—',
    });
  }
  if (existing.priceCents !== next.priceCents) {
    diffs.push({
      field: 'priceCents',
      label: 'Price',
      beforeText: formatDiffPrice(existing.priceCents, currencySymbol),
      afterText: formatDiffPrice(next.priceCents, currencySymbol),
    });
  }
  if (existing.stockQty !== next.stockQty) {
    diffs.push({
      field: 'stockQty',
      label: 'Stock',
      beforeText: String(existing.stockQty),
      afterText: String(next.stockQty),
    });
  }
  if (existing.lowStockThreshold !== next.lowStockThreshold) {
    diffs.push({
      field: 'lowStockThreshold',
      label: 'Low Alert',
      beforeText: String(existing.lowStockThreshold),
      afterText: String(next.lowStockThreshold),
    });
  }
  if ((existing.barcode || '') !== next.barcode) {
    diffs.push({
      field: 'barcode',
      label: 'Barcode',
      beforeText: existing.barcode || '—',
      afterText: next.barcode || '—',
    });
  }
  if (existing.trackInventory !== next.trackInventory) {
    diffs.push({
      field: 'trackInventory',
      label: 'Track Stock',
      beforeText: existing.trackInventory ? 'Tracked' : 'Untracked',
      afterText: next.trackInventory ? 'Tracked' : 'Untracked',
    });
  }
  if (existing.active !== next.active) {
    diffs.push({
      field: 'active',
      label: 'Status',
      beforeText: existing.active ? 'Visible' : 'Hidden',
      afterText: next.active ? 'Visible' : 'Hidden',
    });
  }

  return diffs;
}

export interface FailedCatalogImportRow {
  rowNumber: number;
  action: 'create' | 'update';
  sku: string;
  barcode: string;
  name: string;
  category: string;
  priceCents: number;
  stockQty: number;
  lowStockThreshold: number;
  trackInventory: boolean;
  active: boolean;
  error: string;
}

function sanitizeCsvTextCell(value: string): string {
  const str = String(value ?? '');
  return /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
}

export function exportImportErrorReportCsv(failedRows: FailedCatalogImportRow[]): string {
  const header = [
    'Row Number',
    'Action',
    'SKU',
    'Barcode',
    'Title',
    'Category',
    'Price',
    'Stock Qty',
    'Low Stock Threshold',
    'Track Inventory',
    'Active',
    'Error Reason',
  ];

  const body = failedRows.map((row) => [
    String(row.rowNumber),
    row.action === 'update' ? 'Update' : 'Create',
    sanitizeCsvTextCell(row.sku),
    sanitizeCsvTextCell(row.barcode),
    sanitizeCsvTextCell(row.name),
    sanitizeCsvTextCell(row.category),
    (row.priceCents / 100).toFixed(2),
    String(row.stockQty),
    String(row.lowStockThreshold),
    row.trackInventory ? 'true' : 'false',
    row.active ? 'true' : 'false',
    sanitizeCsvTextCell(row.error),
  ]);

  const ws = XLSX.utils.aoa_to_sheet([header, ...body]);
  return XLSX.utils.sheet_to_csv(ws);
}

export type BulkImportStepId = 'upload' | 'map' | 'preview' | 'confirm' | 'execute';
export type BulkImportStepStatus = 'completed' | 'active' | 'error' | 'upcoming';

export interface BulkImportStepItem {
  id: BulkImportStepId;
  stepNumber: number;
  label: string;
  detail: string;
  status: BulkImportStepStatus;
}

export interface DeriveBulkImportStepsInput {
  parsing: boolean;
  parseError: string | null;
  hasWorkbook: boolean;
  requiredFieldsMapped: boolean;
  hasActionableRows: boolean;
  blockingErrorCount: number;
  confirmDialogOpen: boolean;
  importing: boolean;
  uploadFailuresCount: number;
  submitError: string | null;
  progress: { done: number; total: number } | null;
}

export function deriveBulkImportSteps(input: DeriveBulkImportStepsInput): BulkImportStepItem[] {
  const {
    parsing,
    parseError,
    hasWorkbook,
    requiredFieldsMapped,
    hasActionableRows,
    blockingErrorCount,
    confirmDialogOpen,
    importing,
    uploadFailuresCount,
    submitError,
    progress,
  } = input;

  const hasExecuteError = !importing && (uploadFailuresCount > 0 || Boolean(submitError));

  let uploadStatus: BulkImportStepStatus = 'upcoming';
  let uploadDetail = 'CSV or Excel file';
  if (parsing) {
    uploadStatus = 'active';
    uploadDetail = 'Parsing file...';
  } else if (parseError && !hasWorkbook) {
    uploadStatus = 'error';
    uploadDetail = 'Invalid file or sheet';
  } else if (hasWorkbook) {
    uploadStatus = 'completed';
    uploadDetail = 'Spreadsheet loaded';
  } else {
    uploadStatus = 'active';
  }

  let mapStatus: BulkImportStepStatus = 'upcoming';
  let mapDetail = 'Match SKU & title';
  if (hasWorkbook && !parsing) {
    if (!requiredFieldsMapped) {
      mapStatus = 'active';
      mapDetail = 'Map required fields';
    } else {
      mapStatus = 'completed';
      mapDetail = 'Required fields mapped';
    }
  }

  let previewStatus: BulkImportStepStatus = 'upcoming';
  let previewDetail = 'Create vs Update diff';
  if (hasWorkbook && !parsing && requiredFieldsMapped) {
    if (confirmDialogOpen || importing || hasExecuteError) {
      previewStatus = 'completed';
      previewDetail = 'Preview reviewed';
    } else {
      previewStatus = 'active';
      if (blockingErrorCount > 0) {
        previewDetail = `${blockingErrorCount} error${blockingErrorCount === 1 ? '' : 's'} to resolve`;
      } else if (!hasActionableRows) {
        previewDetail = 'No actionable rows';
      } else {
        previewDetail = 'Ready to confirm';
      }
    }
  }

  let confirmStatus: BulkImportStepStatus = 'upcoming';
  let confirmDetail = 'Verify operation mix';
  if (hasWorkbook && !parsing && requiredFieldsMapped) {
    if (importing || hasExecuteError) {
      confirmStatus = 'completed';
      confirmDetail = 'Import approved';
    } else if (confirmDialogOpen) {
      confirmStatus = 'active';
      confirmDetail = 'Awaiting approval';
    }
  }

  let executeStatus: BulkImportStepStatus = 'upcoming';
  let executeDetail = 'Save to store';
  if (importing) {
    executeStatus = 'active';
    executeDetail = progress
      ? `${progress.done} / ${progress.total} saved`
      : 'Uploading batches...';
  } else if (hasExecuteError) {
    executeStatus = 'error';
    executeDetail =
      uploadFailuresCount > 0
        ? `${uploadFailuresCount} row${uploadFailuresCount === 1 ? '' : 's'} failed`
        : 'Upload failed';
  }

  return [
    { id: 'upload', stepNumber: 1, label: 'Upload File', detail: uploadDetail, status: uploadStatus },
    { id: 'map', stepNumber: 2, label: 'Map Columns', detail: mapDetail, status: mapStatus },
    {
      id: 'preview',
      stepNumber: 3,
      label: 'Review Preview',
      detail: previewDetail,
      status: previewStatus,
    },
    { id: 'confirm', stepNumber: 4, label: 'Confirm', detail: confirmDetail, status: confirmStatus },
    {
      id: 'execute',
      stepNumber: 5,
      label: 'Upload to Store',
      detail: executeDetail,
      status: executeStatus,
    },
  ];
}

