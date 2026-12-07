import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ImportPreviewRow } from '../lib/catalogImport';

const {
  batchCommitMock,
  batchSetMock,
  batchUpdateMock,
  setDocMock,
  updateDocMock,
} = vi.hoisted(() => ({
  batchCommitMock: vi.fn(),
  batchSetMock: vi.fn(),
  batchUpdateMock: vi.fn(),
  setDocMock: vi.fn(),
  updateDocMock: vi.fn(),
}));

vi.mock('../lib/firebase', () => ({
  db: { __mock: true },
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
    collection: (_db: unknown, ...segments: string[]) => ({ path: segments.join('/') }),
    doc: (...args: unknown[]) => {
      if (args.length === 1) {
        seq += 1;
        return { id: `auto_${seq}`, path: `auto/${seq}` };
      }
      const [, ...segments] = args;
      return { id: String(segments[segments.length - 1]), path: segments.join('/') };
    },
    writeBatch: () => ({
      set: batchSetMock,
      update: batchUpdateMock,
      commit: batchCommitMock,
    }),
    setDoc: setDocMock,
    updateDoc: updateDocMock,
    serverTimestamp: () => 'SERVER_TS',
  };
});

import { importCatalogBatch } from '../services/posService';

describe('importCatalogBatch failure isolation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('isolates individual failing rows when writeBatch commit fails and returns partial success + failedRows', async () => {
    batchCommitMock.mockRejectedValueOnce(new Error('Batch write rejected'));
    updateDocMock.mockRejectedValueOnce(new Error('Missing or insufficient permissions'));
    setDocMock.mockResolvedValueOnce(undefined);

    const previewRows: ImportPreviewRow[] = [
      {
        rowNumber: 2,
        action: 'update',
        existingProductId: 'prod_1',
        data: {
          sku: 'APP-001',
          barcode: '890001',
          name: 'Linen Apron V2',
          category: 'Apparel',
          priceCents: 5200,
          stockQty: 14,
          lowStockThreshold: 3,
          trackInventory: true,
          active: true,
        },
        errors: [],
      },
      {
        rowNumber: 3,
        action: 'create',
        data: {
          sku: 'HOME-09',
          barcode: '',
          name: 'Woven Tea Towel',
          category: 'Home',
          priceCents: 2250,
          stockQty: 18,
          lowStockThreshold: 4,
          trackInventory: true,
          active: true,
        },
        errors: [],
      },
      {
        rowNumber: 4,
        action: 'skip',
        data: {
          sku: 'CER-002',
          barcode: '',
          name: 'Ceramic Pour-Over',
          category: 'Ceramics',
          priceCents: 3200,
          stockQty: 2,
          lowStockThreshold: 4,
          trackInventory: true,
          active: true,
        },
        errors: [],
      },
    ];

    const progressUpdates: Array<[number, number]> = [];
    const result = await importCatalogBatch('store_1', previewRows, (done, total) => {
      progressUpdates.push([done, total]);
    });

    expect(result.createdCount).toBe(1);
    expect(result.updatedCount).toBe(0);
    expect(result.skippedCount).toBe(1);
    expect(result.failedRows).toHaveLength(1);
    expect(result.failedRows[0]).toMatchObject({
      rowNumber: 2,
      action: 'update',
      sku: 'APP-001',
      error: 'Missing or insufficient permissions',
    });
    expect(progressUpdates).toEqual([
      [1, 2],
      [2, 2],
    ]);
  });
});
