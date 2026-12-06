import { Timestamp } from 'firebase/firestore';
import { computeCartUnitPriceCents } from './format';
import { CheckoutPayload } from '../services/posService';
import { Order, OrderItem, SCHEMA_LIMITS } from '../types/pos';

export interface QueuedOfflineOrder {
  offlineId: string;
  storeId: string;
  shiftId: string;
  cashierUid: string;
  cashierName: string;
  receiptNumber: string;
  queuedAtMs: number;
  payload: CheckoutPayload;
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

function queueStorageKey(storeId: string): string {
  return `counterline_offline_queue_v1:${storeId}`;
}

function reconciliationStorageKey(storeId: string): string {
  return `counterline_reconciliation_v1:${storeId}`;
}

export function loadOfflineQueue(storeId: string): QueuedOfflineOrder[] {
  try {
    const raw = window.localStorage.getItem(queueStorageKey(storeId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveOfflineQueue(storeId: string, queue: QueuedOfflineOrder[]): void {
  try {
    window.localStorage.setItem(queueStorageKey(storeId), JSON.stringify(queue));
  } catch {
    // ignore quota errors
  }
}

export function loadReconciliations(storeId: string): StockReconciliationNotice[] {
  try {
    const raw = window.localStorage.getItem(reconciliationStorageKey(storeId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveReconciliations(
  storeId: string,
  notices: StockReconciliationNotice[],
): void {
  try {
    window.localStorage.setItem(reconciliationStorageKey(storeId), JSON.stringify(notices));
  } catch {
    // ignore quota errors
  }
}

export function queuedOrderToDisplayOrder(q: QueuedOfflineOrder): Order {
  const items: OrderItem[] = q.payload.items
    .slice(0, SCHEMA_LIMITS.ORDER_ITEMS_MAX)
    .map((item) => {
      const unitPriceCents = computeCartUnitPriceCents(item);
      return {
        productId: item.productId,
        sku: item.sku,
        name: item.name,
        qty: item.qty,
        unitPriceCents,
        selectedModifiers: item.selectedModifiers,
        note: item.note,
        lineTotalCents: unitPriceCents * item.qty,
      };
    });

  return {
    id: `offline_${q.offlineId}`,
    receiptNumber: q.receiptNumber,
    shiftId: q.shiftId,
    cashierUid: q.cashierUid,
    cashierName: q.cashierName,
    status: 'completed',
    items,
    subtotalCents: q.payload.subtotalCents,
    discountType: q.payload.discountType,
    discountValue: q.payload.discountValue,
    discountCents: q.payload.discountCents,
    taxRatePercent: q.payload.taxRatePercent,
    taxCents: q.payload.taxCents,
    tipCents: q.payload.tipCents,
    totalCents: q.payload.totalCents,
    paymentMethod: q.payload.paymentMethod,
    cashTenderedCents: q.payload.cashTenderedCents,
    cardPaidCents: q.payload.cardPaidCents,
    changeDueCents: q.payload.changeDueCents,
    orderNote: q.payload.orderNote,
    createdAt: Timestamp.fromMillis(q.queuedAtMs),
    updatedAt: Timestamp.fromMillis(q.queuedAtMs),
  };
}
