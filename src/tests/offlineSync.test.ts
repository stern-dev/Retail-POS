import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  applyOfflineQueueToProducts,
  applyOfflineQueueToShift,
  buildOrderItemsFromCart,
  computeSyncStockDelta,
  loadOfflineQueueFromStorage,
  loadReconciliationsFromStorage,
  QueuedOfflineOrder,
  saveOfflineQueueToStorage,
  saveReconciliationsToStorage,
  StorageLike,
} from '../lib/offlineQueueCore';
import { CartItem, Product, Shift } from '../types/pos';
import { queuedOrderToDisplayOrder } from '../lib/offlineQueue';
import { syncQueuedCheckoutTransaction } from '../services/posService';

// In-memory Firestore store used to verify syncQueuedCheckoutTransaction atomicity & fallbacks
const mockDocs = new Map<string, Record<string, unknown>>();
let mockAutoIdCounter = 0;

vi.mock('../lib/firebase', () => ({
  db: { __mock: true },
  OperationType: {
    CREATE: 'create',
    UPDATE: 'update',
    DELETE: 'delete',
    LIST: 'list',
    GET: 'get',
    WRITE: 'write',
  },
  handleFirestoreError: (error: unknown) => {
    throw error instanceof Error ? error : new Error(String(error));
  },
}));

vi.mock('firebase/firestore', () => {
  class MockTimestamp {
    private ms: number;
    constructor(ms: number) {
      this.ms = ms;
    }
    static fromMillis(ms: number) {
      return new MockTimestamp(ms);
    }
    static fromDate(dt: Date) {
      return new MockTimestamp(dt.getTime());
    }
    toDate() {
      return new Date(this.ms);
    }
    toMillis() {
      return this.ms;
    }
  }

  return {
    Timestamp: MockTimestamp,
    serverTimestamp: () => ({ __serverTimestamp: true }),
    collection: (_db: unknown, ...segments: string[]) => ({
      path: segments.join('/'),
    }),
    doc: (parent: unknown, ...segments: string[]) => {
      if (segments.length === 0 && typeof parent === 'object' && parent && 'path' in parent) {
        mockAutoIdCounter += 1;
        return {
          id: `auto_${mockAutoIdCounter}`,
          path: `${(parent as { path: string }).path}/auto_${mockAutoIdCounter}`,
        };
      }
      const cleanPath = segments.join('/');
      return {
        id: segments[segments.length - 1] || `id_${mockAutoIdCounter}`,
        path: cleanPath,
      };
    },
    runTransaction: async (
      _db: unknown,
      callback: (tx: {
        get: (ref: { path: string }) => Promise<{ exists: () => boolean; data: () => unknown }>;
        set: (ref: { path: string }, data: Record<string, unknown>) => void;
        update: (ref: { path: string }, patch: Record<string, unknown>) => void;
      }) => Promise<unknown>,
    ) => {
      const staged = new Map(
        Array.from(mockDocs.entries()).map(([k, v]) => [k, structuredClone(v)]),
      );
      const tx = {
        get: async (ref: { path: string }) => {
          const val = staged.get(ref.path);
          return {
            exists: () => val !== undefined,
            data: () => (val ? structuredClone(val) : undefined),
          };
        },
        set: (ref: { path: string }, data: Record<string, unknown>) => {
          staged.set(ref.path, structuredClone(data));
        },
        update: (ref: { path: string }, patch: Record<string, unknown>) => {
          const existing = staged.get(ref.path) || {};
          staged.set(ref.path, { ...existing, ...structuredClone(patch) });
        },
      };
      const result = await callback(tx);
      mockDocs.clear();
      for (const [k, v] of staged.entries()) {
        mockDocs.set(k, v);
      }
      return result;
    },
    getDocs: vi.fn(),
    setDoc: vi.fn(),
    updateDoc: vi.fn(),
    deleteDoc: vi.fn(),
    query: vi.fn(),
    where: vi.fn(),
    orderBy: vi.fn(),
    limit: vi.fn(),
    startAfter: vi.fn(),
    writeBatch: vi.fn(),
  };
});


function createMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, value);
    },
  };
}

function makeCartItem(overrides: Partial<CartItem> = {}): CartItem {
  return {
    cartKey: 'p1__',
    productId: 'p1',
    sku: 'SKU-1',
    name: 'Ceramic Mug',
    basePriceCents: 1800,
    selectedModifiers: [],
    note: '',
    qty: 1,
    trackInventory: true,
    maxStockQty: 10,
    ...overrides,
  };
}

function makeQueuedOrder(overrides: Partial<QueuedOfflineOrder> = {}): QueuedOfflineOrder {
  return {
    offlineId: 'off_1',
    storeId: 'store_1',
    shiftId: 'shift_1',
    cashierUid: 'u1',
    cashierName: 'Alex',
    receiptNumber: 'CL-261207-1111',
    queuedAtMs: 1700000000000,
    payload: {
      items: [makeCartItem({ productId: 'p1', qty: 3 })],
      subtotalCents: 5400,
      discountType: 'none',
      discountValue: 0,
      discountCents: 0,
      taxRatePercent: 10,
      taxCents: 540,
      tipCents: 200,
      totalCents: 6140,
      paymentMethod: 'split',
      cashTenderedCents: 3000,
      cardPaidCents: 3140,
      changeDueCents: 0,
      orderNote: '',
      customerId: 'cust_1',
      customerName: 'Maya',
      loyaltyPointsEarned: 54,
    },
    ...overrides,
  };
}

describe('Offline Queue Storage & Optimistic UI Overlays', () => {
  it('round-trips queued orders and reconciliation notices and recovers from corrupt JSON', () => {
    const storage = createMemoryStorage();
    const queued = makeQueuedOrder();

    saveOfflineQueueToStorage(storage, 'store_1', [queued]);
    expect(loadOfflineQueueFromStorage(storage, 'store_1')).toHaveLength(1);
    expect(loadOfflineQueueFromStorage(null, 'store_1')).toEqual([]);

    saveReconciliationsToStorage(storage, 'store_1', [
      {
        id: 'rec_1',
        receiptNumber: 'CL-261207-1111',
        sku: 'SKU-1',
        name: 'Ceramic Mug',
        soldQty: 3,
        serverStockBeforeSync: 2,
        createdAtMs: 1700000000000,
      },
    ]);
    expect(loadReconciliationsFromStorage(storage, 'store_1')).toHaveLength(1);

    const corruptStorage: StorageLike = {
      getItem: () => '{bad json',
      setItem: () => {},
    };
    expect(loadOfflineQueueFromStorage(corruptStorage, 'store_1')).toEqual([]);
    expect(loadReconciliationsFromStorage(corruptStorage, 'store_1')).toEqual([]);
  });

  it('builds order items, optimistic product stock, optimistic shift totals, and display orders', () => {
    const queued = makeQueuedOrder();
    const orderItems = buildOrderItemsFromCart(queued.payload.items);
    expect(orderItems[0].lineTotalCents).toBe(5400);

    const displayOrder = queuedOrderToDisplayOrder(queued);
    expect(displayOrder.id).toBe('offline_off_1');
    expect(displayOrder.customerName).toBe('Maya');
    expect(displayOrder.loyaltyPointsEarned).toBe(54);

    const catalog: Product[] = [
      {
        id: 'p1',
        sku: 'SKU-1',
        name: 'Ceramic Mug',
        category: 'Home',
        priceCents: 1800,
        stockQty: 5,
        lowStockThreshold: 2,
        trackInventory: true,
        imageUrl: '',
        modifierGroups: [],
        active: true,
      },
      {
        id: 'p2',
        sku: 'SRV-1',
        name: 'Gift Wrap',
        category: 'Services',
        priceCents: 300,
        stockQty: 0,
        lowStockThreshold: 0,
        trackInventory: false,
        imageUrl: '',
        modifierGroups: [],
        active: true,
      },
    ];

    const overlaidProducts = applyOfflineQueueToProducts(catalog, [queued]);
    expect(overlaidProducts[0].stockQty).toBe(2);
    expect(overlaidProducts[1].stockQty).toBe(0);

    const baseShift: Shift = {
      id: 'shift_1',
      cashierUid: 'u1',
      cashierName: 'Alex',
      status: 'open',
      openingCashCents: 20000,
      cashSalesCents: 0,
      cardSalesCents: 0,
      refundedCents: 0,
      paidInCents: 5000,
      paidOutCents: 0,
      taxCollectedCents: 0,
      tipsCollectedCents: 0,
      orderCount: 0,
      expectedCashCents: 25000,
      countedCashCents: 0,
      varianceCents: 0,
      notes: '',
    };

    const overlaidShift = applyOfflineQueueToShift(baseShift, [queued])!;
    expect(overlaidShift.cashSalesCents).toBe(3000);
    expect(overlaidShift.cardSalesCents).toBe(3140);
    expect(overlaidShift.taxCollectedCents).toBe(540);
    expect(overlaidShift.tipsCollectedCents).toBe(200);
    expect(overlaidShift.expectedCashCents).toBe(28000);
    expect(overlaidShift.orderCount).toBe(1);
    expect(applyOfflineQueueToShift(null, [queued])).toBeNull();
  });

  it('flags stock reconciliation shortfalls cleanly when server stock dropped while offline', () => {
    const result = computeSyncStockDelta({
      serverStockQty: 2,
      trackInventory: true,
      requestedQty: 5,
      offlineId: 'off_1',
      receiptNumber: 'CL-261207-1111',
      productId: 'p1',
      sku: 'SKU-1',
      name: 'Ceramic Mug',
      nowMs: 1700000005000,
    });

    expect(result.newStockQty).toBe(0);
    expect(result.shortfall).toEqual({
      id: 'off_1_p1',
      receiptNumber: 'CL-261207-1111',
      sku: 'SKU-1',
      name: 'Ceramic Mug',
      soldQty: 5,
      serverStockBeforeSync: 2,
      createdAtMs: 1700000005000,
    });
  });
});

describe('Offline-to-Online Sync Transaction (syncQueuedCheckoutTransaction)', () => {
  beforeEach(() => {
    mockDocs.clear();
    mockAutoIdCounter = 0;

    mockDocs.set('stores/store_1/shifts/shift_1', {
      status: 'open',
      cashSalesCents: 0,
      cardSalesCents: 0,
      taxCollectedCents: 0,
      tipsCollectedCents: 0,
      orderCount: 0,
      expectedCashCents: 20000,
    });

    mockDocs.set('stores/store_1/products/p1', {
      sku: 'SKU-1',
      name: 'Ceramic Mug',
      trackInventory: true,
      stockQty: 10,
    });

    mockDocs.set('stores/store_1/customers/cust_1', {
      name: 'Maya Lin',
      pointsBalance: 40,
      lifetimeSpendCents: 5000,
      visitCount: 2,
    });
  });

  it('commits order, decrements stock, updates shift totals, and credits customer loyalty points', async () => {
    const res = await syncQueuedCheckoutTransaction('store_1', makeQueuedOrder(), null);
    expect(res.shortfalls).toEqual([]);
    expect(res.orderId).toBe('auto_1');

    const createdOrder = mockDocs.get('stores/store_1/orders/auto_1')!;
    expect(createdOrder.receiptNumber).toBe('CL-261207-1111');
    expect(createdOrder.shiftId).toBe('shift_1');
    expect(createdOrder.customerId).toBe('cust_1');
    expect(createdOrder.customerName).toBe('Maya Lin');
    expect(createdOrder.loyaltyPointsEarned).toBe(54);
    expect(createdOrder.loyaltyPointsRedeemed).toBe(0);

    const product = mockDocs.get('stores/store_1/products/p1')!;
    expect(product.stockQty).toBe(7);

    const shift = mockDocs.get('stores/store_1/shifts/shift_1')!;
    expect(shift.cashSalesCents).toBe(3000);
    expect(shift.cardSalesCents).toBe(3140);
    expect(shift.taxCollectedCents).toBe(540);
    expect(shift.tipsCollectedCents).toBe(200);
    expect(shift.orderCount).toBe(1);
    expect(shift.expectedCashCents).toBe(23000);

    const customer = mockDocs.get('stores/store_1/customers/cust_1')!;
    expect(customer.pointsBalance).toBe(94);
    expect(customer.lifetimeSpendCents).toBe(11140);
    expect(customer.visitCount).toBe(3);
  });

  it('falls back to current open shift when original offline shift has already closed', async () => {
    mockDocs.set('stores/store_1/shifts/shift_1', {
      status: 'closed',
      cashSalesCents: 0,
      cardSalesCents: 0,
      taxCollectedCents: 0,
      tipsCollectedCents: 0,
      orderCount: 0,
      expectedCashCents: 20000,
    });
    mockDocs.set('stores/store_1/shifts/shift_2', {
      status: 'open',
      cashSalesCents: 1000,
      cardSalesCents: 2000,
      taxCollectedCents: 100,
      tipsCollectedCents: 0,
      orderCount: 1,
      expectedCashCents: 21000,
    });

    const res = await syncQueuedCheckoutTransaction('store_1', makeQueuedOrder(), 'shift_2');
    expect(res.shortfalls).toEqual([]);

    const createdOrder = mockDocs.get('stores/store_1/orders/auto_1')!;
    expect(createdOrder.shiftId).toBe('shift_2');

    const fallbackShift = mockDocs.get('stores/store_1/shifts/shift_2')!;
    expect(fallbackShift.orderCount).toBe(2);
    expect(fallbackShift.cashSalesCents).toBe(4000);
    expect(fallbackShift.expectedCashCents).toBe(24000);
  });

  it('aborts cleanly without mutating state when no open shift is available', async () => {
    mockDocs.set('stores/store_1/shifts/shift_1', {
      status: 'closed',
      cashSalesCents: 0,
      cardSalesCents: 0,
      taxCollectedCents: 0,
      tipsCollectedCents: 0,
      orderCount: 0,
      expectedCashCents: 20000,
    });

    await expect(
      syncQueuedCheckoutTransaction('store_1', makeQueuedOrder(), null),
    ).rejects.toThrow('Open a register shift to sync pending offline sales.');

    expect(mockDocs.get('stores/store_1/products/p1')!.stockQty).toBe(10);
    expect(mockDocs.get('stores/store_1/orders/auto_1')).toBeUndefined();
  });

  it('syncs order gracefully with null customerId if customer profile was deleted before reconnect', async () => {
    mockDocs.delete('stores/store_1/customers/cust_1');

    const res = await syncQueuedCheckoutTransaction('store_1', makeQueuedOrder(), null);
    expect(res.shortfalls).toEqual([]);

    const createdOrder = mockDocs.get('stores/store_1/orders/auto_1')!;
    expect(createdOrder.customerId).toBeNull();
    expect(createdOrder.customerName).toBe('Maya');
  });

  it('clamps stock to zero and emits reconciliation shortfall when server stock dropped while offline', async () => {
    mockDocs.set('stores/store_1/products/p1', {
      sku: 'SKU-1',
      name: 'Ceramic Mug',
      trackInventory: true,
      stockQty: 2,
    });

    const res = await syncQueuedCheckoutTransaction('store_1', makeQueuedOrder(), null);
    expect(mockDocs.get('stores/store_1/products/p1')!.stockQty).toBe(0);
    expect(res.shortfalls).toHaveLength(1);
    expect(res.shortfalls[0]).toMatchObject({
      receiptNumber: 'CL-261207-1111',
      sku: 'SKU-1',
      soldQty: 3,
      serverStockBeforeSync: 2,
    });
  });
});
