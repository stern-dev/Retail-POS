import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Timestamp } from 'firebase/firestore';
import {
  defaultReasonForAdjustment,
  exportStockAdjustmentsCsv,
  filterStockAdjustments,
} from '../lib/stockAdjustment';
import { StockAdjustment } from '../types/pos';

const { batchUpdateSpy, batchSetSpy, batchCommitSpy, writeBatchSpy } = vi.hoisted(() => {
  const batchUpdateSpy = vi.fn();
  const batchSetSpy = vi.fn();
  const batchCommitSpy = vi.fn().mockResolvedValue(undefined);
  const writeBatchSpy = vi.fn(() => ({
    update: batchUpdateSpy,
    set: batchSetSpy,
    commit: batchCommitSpy,
  }));
  return { batchUpdateSpy, batchSetSpy, batchCommitSpy, writeBatchSpy };
});

vi.mock('../lib/firebase', () => ({
  db: { __mockDb: true },
  auth: { currentUser: { uid: 'mgr_1', email: 'mgr@store.test' } },
  OperationType: {
    CREATE: 'create',
    UPDATE: 'update',
    DELETE: 'delete',
    LIST: 'list',
    GET: 'get',
    WRITE: 'write',
  },
  handleFirestoreError: (err: unknown) => {
    throw err instanceof Error ? err : new Error(String(err));
  },
}));

vi.mock('firebase/firestore', async (importOriginal) => {
  const actual = await importOriginal<typeof import('firebase/firestore')>();
  let seq = 0;
  return {
    ...actual,
    collection: vi.fn((_db, ...segments: string[]) => ({ path: segments.join('/') })),
    doc: vi.fn((arg1: { path?: string }, ...segments: string[]) => {
      if (segments.length === 0 && arg1 && typeof arg1 === 'object' && 'path' in arg1) {
        seq += 1;
        return { id: `auto_${seq}`, path: `${arg1.path}/auto_${seq}` };
      }
      return { id: segments[segments.length - 1], path: segments.join('/') };
    }),
    writeBatch: writeBatchSpy,
    serverTimestamp: vi.fn(() => ({ __serverTimestamp: true })),
    updateDoc: vi.fn().mockResolvedValue(undefined),
    setDoc: vi.fn().mockResolvedValue(undefined),
  };
});

import {
  adjustProductStock,
  applyBulkStocktake,
  saveProduct,
} from '../services/posService';

function makeEntry(overrides: Partial<StockAdjustment> = {}): StockAdjustment {
  return {
    id: 'adj_1',
    productId: 'prod_1',
    sku: 'APP-001',
    productName: 'Linen Apron',
    previousQty: 10,
    newQty: 8,
    deltaQty: -2,
    reasonCode: 'damaged',
    note: 'Water stain on pocket',
    source: 'quick_button',
    staffUid: 'mgr_1',
    staffName: 'Clara Vance',
    createdAt: Timestamp.fromDate(new Date('2026-12-08T10:15:00.000Z')),
    ...overrides,
  };
}

describe('stockAdjustment utilities & atomic batch logging', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    batchCommitSpy.mockResolvedValue(undefined);
  });

  it('chooses sensible default reasons by source and direction', () => {
    expect(defaultReasonForAdjustment(10, 'quick_button')).toBe('restock');
    expect(defaultReasonForAdjustment(-1, 'quick_button')).toBe('correction');
    expect(defaultReasonForAdjustment(0, 'stocktake', 'count')).toBe('stocktake');
    expect(defaultReasonForAdjustment(0, 'stocktake', 'restock')).toBe('restock');
    expect(defaultReasonForAdjustment(5, 'editor')).toBe('restock');
    expect(defaultReasonForAdjustment(-3, 'editor')).toBe('correction');
  });

  it('filters entries by search text, reasonCode, source, and direction', () => {
    const entries = [
      makeEntry({ id: 'a1' }),
      makeEntry({
        id: 'a2',
        sku: 'CER-002',
        productName: 'Ceramic Pour-Over',
        previousQty: 2,
        newQty: 14,
        deltaQty: 12,
        reasonCode: 'restock',
        note: 'Supplier box #19',
        source: 'stocktake',
        staffName: 'Devon Ortiz',
      }),
      makeEntry({
        id: 'a3',
        sku: 'TEA-004',
        productName: 'Matcha Tin',
        previousQty: 6,
        newQty: 4,
        deltaQty: -2,
        reasonCode: 'expired',
        note: 'Past best-by date',
        source: 'editor',
        staffName: 'Clara Vance',
      }),
    ];

    expect(
      filterStockAdjustments(entries, {
        search: 'supplier',
        reason: 'all',
        source: 'all',
        direction: 'all',
      }).map((e) => e.id),
    ).toEqual(['a2']);

    expect(
      filterStockAdjustments(entries, {
        search: '',
        reason: 'expired',
        source: 'editor',
        direction: 'decrease',
      }).map((e) => e.id),
    ).toEqual(['a3']);

    expect(
      filterStockAdjustments(entries, {
        search: 'clara',
        reason: 'all',
        source: 'all',
        direction: 'decrease',
      }).map((e) => e.id),
    ).toEqual(['a1', 'a3']);
  });

  it('exports formula-safe RFC 4180 CSV rows for audit logs', () => {
    const csv = exportStockAdjustmentsCsv([
      makeEntry({
        note: '=CMD|calc, "cracked" handle',
      }),
    ]);

    expect(csv).toContain('Timestamp,SKU,Product,Previous Qty,New Qty,Delta,Reason,Source,Staff,Note');
    expect(csv).toContain('APP-001,Linen Apron,10,8,-2,Damaged,Quick Action,Clara Vance');
    expect(csv).toContain('"\'=CMD|calc, ""cracked"" handle"');
  });

  it('skips zero-delta quick adjustments and commits atomic batches when qty changes', async () => {
    await adjustProductStock('store_1', 'prod_1', 0, {
      reasonCode: 'damaged',
      note: 'Already zero',
      source: 'quick_button',
      previousQty: 0,
      sku: 'APP-001',
      productName: 'Linen Apron',
      staffUid: 'mgr_1',
      staffName: 'Clara',
    });
    expect(writeBatchSpy).not.toHaveBeenCalled();

    await adjustProductStock('store_1', 'prod_1', 7, {
      reasonCode: 'damaged',
      note: 'Torn seam',
      source: 'quick_button',
      previousQty: 10,
      sku: 'APP-001',
      productName: 'Linen Apron',
      staffUid: 'mgr_1',
      staffName: 'Clara',
    });

    expect(writeBatchSpy).toHaveBeenCalledTimes(1);
    expect(batchUpdateSpy).toHaveBeenCalledWith(
      expect.objectContaining({ path: 'stores/store_1/products/prod_1' }),
      expect.objectContaining({ stockQty: 7 }),
    );
    expect(batchSetSpy).toHaveBeenCalledWith(
      expect.objectContaining({ path: expect.stringContaining('stores/store_1/stockAdjustments/') }),
      expect.objectContaining({
        productId: 'prod_1',
        previousQty: 10,
        newQty: 7,
        deltaQty: -3,
        reasonCode: 'damaged',
        note: 'Torn seam',
        source: 'quick_button',
        staffUid: 'mgr_1',
        staffName: 'Clara',
      }),
    );
    expect(batchCommitSpy).toHaveBeenCalledTimes(1);
  });

  it('writes product + audit entry atomically in saveProduct when tracked stockQty changes', async () => {
    await saveProduct(
      'store_1',
      'prod_1',
      {
        sku: 'APP-001',
        barcode: '',
        name: 'Linen Apron',
        category: 'Apparel',
        priceCents: 4800,
        stockQty: 15,
        lowStockThreshold: 3,
        trackInventory: true,
        imageUrl: '',
        modifierGroups: [],
        active: true,
      },
      {
        previousQty: 10,
        reasonCode: 'found',
        note: 'Backroom shelf box',
        staffUid: 'mgr_1',
        staffName: 'Clara',
      },
    );

    expect(writeBatchSpy).toHaveBeenCalledTimes(1);
    expect(batchSetSpy).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        previousQty: 10,
        newQty: 15,
        deltaQty: 5,
        reasonCode: 'found',
        note: 'Backroom shelf box',
        source: 'editor',
      }),
    );
  });

  it('chunks bulk stocktake with audit logs at 200 items per Firestore batch', async () => {
    const items = Array.from({ length: 205 }, (_, idx) => ({
      productId: `p_${idx}`,
      sku: `SKU-${idx}`,
      productName: `Item ${idx}`,
      previousQty: 5,
      newStockQty: 8,
    }));

    const processed = await applyBulkStocktake('store_1', items, undefined, {
      reasonCode: 'stocktake',
      note: 'Annual count',
      staffUid: 'mgr_1',
      staffName: 'Clara',
    });

    expect(processed).toBe(205);
    expect(writeBatchSpy).toHaveBeenCalledTimes(2);
    expect(batchCommitSpy).toHaveBeenCalledTimes(2);
    expect(batchSetSpy).toHaveBeenCalledTimes(205);
  });
});
