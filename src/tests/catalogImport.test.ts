import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import {
  autoMapHeaders,
  buildImportPreview,
  computeImportRowDiffs,
  computeStocktakeRow,
  deriveBulkImportSteps,
  detectPriceInputMode,
  exportCatalogToCsvString,
  exportCatalogToXlsxBytes,
  exportImportErrorReportCsv,
  parseCatalogWorkbook,
} from '../lib/catalogImport';
import { Product } from '../types/pos';

const existingCatalog: Product[] = [
  {
    id: 'p_1',
    sku: 'APP-001',
    barcode: '111222333',
    name: 'Linen Apron',
    category: 'Apparel',
    priceCents: 4800,
    stockQty: 10,
    lowStockThreshold: 3,
    trackInventory: true,
    imageUrl: '',
    modifierGroups: [],
    active: true,
  },
];

describe('catalogImport & stocktake utilities', () => {
  it('parses CSV and multi-sheet Excel workbooks into normalized headers and rows', () => {
    const csv = 'SKU,Product Name,Department,Retail Price,On Hand\nCER-10,Ceramic Mug,Ceramics,$18.50,24\n';
    const csvBuffer = new TextEncoder().encode(csv).buffer;
    const parsedCsv = parseCatalogWorkbook(csvBuffer);

    expect(parsedCsv.sheetNames).toHaveLength(1);
    const sheet = parsedCsv.sheets[parsedCsv.sheetNames[0]];
    expect(sheet.headers).toEqual(['SKU', 'Product Name', 'Department', 'Retail Price', 'On Hand']);
    expect(sheet.rows).toEqual([['CER-10', 'Ceramic Mug', 'Ceramics', '$18.50', '24']]);

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([['Ignore'], ['x']]), 'Notes');
    XLSX.utils.book_append_sheet(
      wb,
      XLSX.utils.aoa_to_sheet([
        ['Item Code', 'Title', 'Price Cents', 'Qty'],
        ['TEA-02', 'Matcha Tin', '2250', '15'],
      ]),
      'Products',
    );
    const xlsxUint8 = XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as Uint8Array;
    const parsedXlsx = parseCatalogWorkbook(xlsxUint8);

    expect(parsedXlsx.sheetNames).toEqual(['Notes', 'Products']);
    expect(parsedXlsx.sheets['Products'].rows).toEqual([['TEA-02', 'Matcha Tin', '2250', '15']]);
  });

  it('auto-maps header synonyms and detects decimal vs cents price mode', () => {
    const headers = ['Item Code', 'UPC', 'Title', 'Dept', 'Price Cents', 'Available', 'Reorder Point'];
    const mapping = autoMapHeaders(headers);

    expect(mapping).toMatchObject({
      sku: 0,
      barcode: 1,
      name: 2,
      category: 3,
      price: 4,
      stockQty: 5,
      lowStockThreshold: 6,
    });
    expect(detectPriceInputMode(headers, mapping.price)).toBe('cents');
    expect(detectPriceInputMode(['SKU', 'Price'], 1)).toBe('decimal');
  });

  it('enforces update vs skip SKU policy, preserves unmapped fields on update, and flags errors', () => {
    const rows = [
      ['app-001', 'Linen Studio Apron', '52.00', '20'], // matches APP-001 case-insensitively
      ['NEW-100', 'Brass Tray', '34.95', '8'],
      ['NEW-100', 'Duplicate Row', '12.00', '1'], // duplicate SKU within same file
      ['BAD-01', 'Broken Price', '-5.00', '3'], // negative price error
    ];
    const mapping = {
      sku: 0,
      name: 1,
      price: 2,
      stockQty: 3,
      category: null, // unmapped -> preserves 'Apparel' on existing update, 'General' on new
      lowStockThreshold: null,
      barcode: null,
      trackInventory: null,
      active: null,
    };

    const updatePreview = buildImportPreview({
      rows,
      mapping,
      existingProducts: existingCatalog,
      duplicatePolicy: 'update',
      priceMode: 'decimal',
      defaultLowStock: 5,
    });

    expect(updatePreview.updateCount).toBe(1);
    expect(updatePreview.createCount).toBe(1);
    expect(updatePreview.skipCount).toBe(0);
    expect(updatePreview.errorCount).toBe(2);

    expect(updatePreview.rows[0]).toMatchObject({
      action: 'update',
      existingProductId: 'p_1',
      data: {
        sku: 'app-001',
        barcode: '111222333', // preserved when barcode col unmapped
        name: 'Linen Studio Apron',
        category: 'Apparel', // preserved when category col unmapped
        priceCents: 5200,
        stockQty: 20,
        lowStockThreshold: 3,
      },
    });

    expect(updatePreview.rows[1]).toMatchObject({
      action: 'create',
      data: {
        sku: 'NEW-100',
        name: 'Brass Tray',
        category: 'General',
        priceCents: 3495,
        stockQty: 8,
        lowStockThreshold: 5,
      },
    });
    expect(updatePreview.rows[2].errors).toContain('Duplicate SKU in file');
    expect(updatePreview.rows[3].errors).toContain('Invalid price');

    const skipPreview = buildImportPreview({
      rows,
      mapping,
      existingProducts: existingCatalog,
      duplicatePolicy: 'skip',
      priceMode: 'decimal',
      defaultLowStock: 5,
    });
    expect(skipPreview.skipCount).toBe(1);
    expect(skipPreview.updateCount).toBe(0);
    expect(skipPreview.rows[0].action).toBe('skip');
  });

  it('computes field-level Current vs New diffs for update rows and exports sanitized error report CSV', () => {
    const preview = buildImportPreview({
      rows: [
        ['APP-001', 'Linen Studio Apron', '52.00', '20'],
        ['NEW-100', 'Brass Tray', '34.95', '8'],
      ],
      mapping: {
        sku: 0,
        name: 1,
        price: 2,
        stockQty: 3,
        category: null,
        lowStockThreshold: null,
        barcode: null,
        trackInventory: null,
        active: null,
      },
      existingProducts: existingCatalog,
      duplicatePolicy: 'update',
      priceMode: 'decimal',
      defaultLowStock: 5,
    });

    expect(computeImportRowDiffs(preview.rows[0], '$')).toEqual([
      { field: 'name', label: 'Title', beforeText: 'Linen Apron', afterText: 'Linen Studio Apron' },
      { field: 'priceCents', label: 'Price', beforeText: '$48.00', afterText: '$52.00' },
      { field: 'stockQty', label: 'Stock', beforeText: '10', afterText: '20' },
    ]);
    expect(computeImportRowDiffs(preview.rows[1], '$')).toEqual([]);

    const errorCsv = exportImportErrorReportCsv([
      {
        rowNumber: 3,
        action: 'update',
        sku: 'APP-001',
        barcode: '111222333',
        name: '=HYPERLINK("bad")',
        category: 'Apparel',
        priceCents: 5200,
        stockQty: 20,
        lowStockThreshold: 3,
        trackInventory: true,
        active: true,
        error: 'Missing or insufficient permissions',
      },
    ]);

    expect(errorCsv).toContain(
      'Row Number,Action,SKU,Barcode,Title,Category,Price,Stock Qty,Low Stock Threshold,Track Inventory,Active,Error Reason',
    );
    expect(errorCsv).toContain('3,Update,APP-001,111222333,"\'=HYPERLINK(""bad"")"');
    expect(errorCsv).toContain('Missing or insufficient permissions');
  });

  it('roundtrips exported catalog CSV and XLSX bytes', () => {
    const csv = exportCatalogToCsvString(existingCatalog);
    expect(csv).toContain('APP-001,111222333,Linen Apron,Apparel,48.00,10,3,true,true');

    const bytes = exportCatalogToXlsxBytes(existingCatalog);
    const parsed = parseCatalogWorkbook(bytes);
    const rows = parsed.sheets[parsed.sheetNames[0]].rows;
    expect(rows[0]).toEqual(['APP-001', '111222333', 'Linen Apron', 'Apparel', '48.00', '10', '3', 'true', 'true']);
  });

  it('computes Counted Qty overrides and Add/Restock deltas safely', () => {
    expect(
      computeStocktakeRow({ currentStockQty: 10, mode: 'count', rawInput: '' }),
    ).toEqual({ hasChange: false, valid: true, newStockQty: 10, delta: 0 });

    expect(
      computeStocktakeRow({ currentStockQty: 10, mode: 'count', rawInput: '14' }),
    ).toEqual({ hasChange: true, valid: true, newStockQty: 14, delta: 4 });

    expect(
      computeStocktakeRow({ currentStockQty: 10, mode: 'count', rawInput: '-3' }),
    ).toMatchObject({ valid: false });

    expect(
      computeStocktakeRow({ currentStockQty: 10, mode: 'restock', rawInput: '+12' }),
    ).toEqual({ hasChange: true, valid: true, newStockQty: 22, delta: 12 });

    expect(
      computeStocktakeRow({ currentStockQty: 4, mode: 'restock', rawInput: '-10' }),
    ).toEqual({ hasChange: true, valid: true, newStockQty: 0, delta: -4 });
  });

  it('derives accurate 5-step progress visualizer states across the full import lifecycle', () => {
    const base = {
      parsing: false,
      parseError: null,
      hasWorkbook: false,
      requiredFieldsMapped: false,
      hasActionableRows: false,
      blockingErrorCount: 0,
      confirmDialogOpen: false,
      importing: false,
      uploadFailuresCount: 0,
      submitError: null,
      progress: null,
    };

    expect(deriveBulkImportSteps(base).map((s) => s.status)).toEqual([
      'active',
      'upcoming',
      'upcoming',
      'upcoming',
      'upcoming',
    ]);

    expect(
      deriveBulkImportSteps({ ...base, parseError: 'Corrupt file' }).map((s) => s.status),
    ).toEqual(['error', 'upcoming', 'upcoming', 'upcoming', 'upcoming']);

    expect(
      deriveBulkImportSteps({ ...base, hasWorkbook: true, requiredFieldsMapped: false }).map(
        (s) => s.status,
      ),
    ).toEqual(['completed', 'active', 'upcoming', 'upcoming', 'upcoming']);

    const previewBlocking = deriveBulkImportSteps({
      ...base,
      hasWorkbook: true,
      requiredFieldsMapped: true,
      hasActionableRows: true,
      blockingErrorCount: 2,
    });
    expect(previewBlocking.map((s) => s.status)).toEqual([
      'completed',
      'completed',
      'active',
      'upcoming',
      'upcoming',
    ]);
    expect(previewBlocking[2].detail).toBe('2 errors to resolve');

    expect(
      deriveBulkImportSteps({
        ...base,
        hasWorkbook: true,
        requiredFieldsMapped: true,
        hasActionableRows: true,
        confirmDialogOpen: true,
      }).map((s) => s.status),
    ).toEqual(['completed', 'completed', 'completed', 'active', 'upcoming']);

    const uploading = deriveBulkImportSteps({
      ...base,
      hasWorkbook: true,
      requiredFieldsMapped: true,
      hasActionableRows: true,
      importing: true,
      progress: { done: 3, total: 10 },
    });
    expect(uploading.map((s) => s.status)).toEqual([
      'completed',
      'completed',
      'completed',
      'completed',
      'active',
    ]);
    expect(uploading[4].detail).toBe('3 / 10 saved');

    const failed = deriveBulkImportSteps({
      ...base,
      hasWorkbook: true,
      requiredFieldsMapped: true,
      hasActionableRows: true,
      uploadFailuresCount: 1,
      submitError: '1 row failed',
    });
    expect(failed.map((s) => s.status)).toEqual([
      'completed',
      'completed',
      'completed',
      'completed',
      'error',
    ]);
    expect(failed[4].detail).toBe('1 row failed');
  });
});
