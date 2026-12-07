import {
  CartItem,
  DiscountType,
  OrderItem,
  PaymentMethod,
  Product,
  SCHEMA_LIMITS,
  Shift,
} from '../types/pos';
import { computeCartUnitPriceCents } from './posMath';

export interface CheckoutPayloadShape {
  items: CartItem[];
  subtotalCents: number;
  discountType: DiscountType;
  discountValue: number;
  discountCents: number;
  taxRatePercent: number;
  taxCents: number;
  tipCents: number;
  totalCents: number;
  paymentMethod: PaymentMethod;
  cashTenderedCents: number;
  cardPaidCents: number;
  changeDueCents: number;
  orderNote: string;
  customerId?: string | null;
  customerName?: string;
  loyaltyPointsEarned?: number;
  loyaltyPointsRedeemed?: number;
  loyaltyDiscountCents?: number;
}

export interface QueuedOfflineOrder {
  offlineId: string;
  storeId: string;
  shiftId: string;
  cashierUid: string;
  cashierName: string;
  receiptNumber: string;
  queuedAtMs: number;
  payload: CheckoutPayloadShape;
  lastSyncError?: string;
}

export interface StockReconciliationNotice {
  id: string;
  receiptNumber: string;
  sku: string;
  name: string;
  soldQty: number;
  serverStockBeforeSync: number;
  createdAtMs: number;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export function queueStorageKey(storeId: string): string {
  return `counterline_offline_queue_v1:${storeId}`;
}

export function reconciliationStorageKey(storeId: string): string {
  return `counterline_reconciliation_v1:${storeId}`;
}

export function loadOfflineQueueFromStorage(
  storage: StorageLike | null | undefined,
  storeId: string,
): QueuedOfflineOrder[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(queueStorageKey(storeId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveOfflineQueueToStorage(
  storage: StorageLike | null | undefined,
  storeId: string,
  queue: QueuedOfflineOrder[],
): void {
  if (!storage) return;
  try {
    storage.setItem(queueStorageKey(storeId), JSON.stringify(queue));
  } catch {
    // ignore storage quota errors
  }
}

export function loadReconciliationsFromStorage(
  storage: StorageLike | null | undefined,
  storeId: string,
): StockReconciliationNotice[] {
  if (!storage) return [];
  try {
    const raw = storage.getItem(reconciliationStorageKey(storeId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveReconciliationsToStorage(
  storage: StorageLike | null | undefined,
  storeId: string,
  notices: StockReconciliationNotice[],
): void {
  if (!storage) return;
  try {
    storage.setItem(reconciliationStorageKey(storeId), JSON.stringify(notices));
  } catch {
    // ignore storage quota errors
  }
}

export function buildOrderItemsFromCart(items: CartItem[]): OrderItem[] {
  return items.slice(0, SCHEMA_LIMITS.ORDER_ITEMS_MAX).map((item) => {
    const unitPriceCents = computeCartUnitPriceCents(item);
    const qty = Math.max(1, Math.round(item.qty));
    return {
      productId: item.productId,
      sku: item.sku.trim().slice(0, SCHEMA_LIMITS.PRODUCT_SKU_MAX),
      name: item.name.trim().slice(0, SCHEMA_LIMITS.PRODUCT_NAME_MAX),
      qty,
      unitPriceCents,
      selectedModifiers: item.selectedModifiers.slice(0, 8),
      note: item.note.trim().slice(0, 160),
      lineTotalCents: unitPriceCents * qty,
    };
  });
}

export function applyOfflineQueueToProducts(
  products: Product[],
  offlineQueue: QueuedOfflineOrder[],
): Product[] {
  if (offlineQueue.length === 0) return products;
  const pendingSoldByProduct = new Map<string, number>();
  for (const q of offlineQueue) {
    for (const item of q.payload.items) {
      pendingSoldByProduct.set(
        item.productId,
        (pendingSoldByProduct.get(item.productId) || 0) + item.qty,
      );
    }
  }
  return products.map((p) => {
    if (!p.trackInventory) return p;
    const sold = pendingSoldByProduct.get(p.id) || 0;
    if (sold === 0) return p;
    return { ...p, stockQty: Math.max(0, p.stockQty - sold) };
  });
}

export function applyOfflineQueueToShift(
  activeShift: Shift | null,
  offlineQueue: QueuedOfflineOrder[],
): Shift | null {
  if (!activeShift || offlineQueue.length === 0) return activeShift;
  let cashAdded = 0;
  let cardAdded = 0;
  let taxAdded = 0;
  let tipAdded = 0;
  let countAdded = 0;
  for (const q of offlineQueue) {
    const netCash = Math.max(0, q.payload.totalCents - q.payload.cardPaidCents);
    cashAdded += netCash;
    cardAdded += Math.max(0, q.payload.cardPaidCents);
    taxAdded += Math.max(0, Math.round(q.payload.taxCents));
    tipAdded += Math.max(0, Math.round(q.payload.tipCents));
    countAdded += 1;
  }
  return {
    ...activeShift,
    cashSalesCents: activeShift.cashSalesCents + cashAdded,
    cardSalesCents: activeShift.cardSalesCents + cardAdded,
    taxCollectedCents: activeShift.taxCollectedCents + taxAdded,
    tipsCollectedCents: activeShift.tipsCollectedCents + tipAdded,
    orderCount: activeShift.orderCount + countAdded,
    expectedCashCents: activeShift.expectedCashCents + cashAdded,
  };
}

export function computeSyncStockDelta(params: {
  serverStockQty: number;
  trackInventory: boolean;
  requestedQty: number;
  offlineId: string;
  receiptNumber: string;
  productId: string;
  sku: string;
  name: string;
  nowMs?: number;
}): {
  newStockQty: number;
  shortfall: StockReconciliationNotice | null;
} {
  if (!params.trackInventory) {
    return { newStockQty: params.serverStockQty, shortfall: null };
  }
  const shortfall =
    params.serverStockQty < params.requestedQty
      ? {
          id: `${params.offlineId}_${params.productId}`,
          receiptNumber: params.receiptNumber,
          sku: params.sku,
          name: params.name,
          soldQty: params.requestedQty,
          serverStockBeforeSync: params.serverStockQty,
          createdAtMs: params.nowMs ?? Date.now(),
        }
      : null;
  return {
    newStockQty: Math.max(0, params.serverStockQty - params.requestedQty),
    shortfall,
  };
}
