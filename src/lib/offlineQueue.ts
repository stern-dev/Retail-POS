import { Timestamp } from 'firebase/firestore';
import { Order } from '../types/pos';
import {
  buildOrderItemsFromCart,
  loadOfflineQueueFromStorage,
  loadReconciliationsFromStorage,
  QueuedOfflineOrder,
  saveOfflineQueueToStorage,
  saveReconciliationsToStorage,
  StockReconciliationNotice,
} from './offlineQueueCore';

export type { CheckoutPayloadShape, QueuedOfflineOrder, StockReconciliationNotice } from './offlineQueueCore';

export function loadOfflineQueue(storeId: string): QueuedOfflineOrder[] {
  const storage = typeof window !== 'undefined' ? window.localStorage : null;
  return loadOfflineQueueFromStorage(storage, storeId);
}

export function saveOfflineQueue(storeId: string, queue: QueuedOfflineOrder[]): void {
  const storage = typeof window !== 'undefined' ? window.localStorage : null;
  saveOfflineQueueToStorage(storage, storeId, queue);
}

export function loadReconciliations(storeId: string): StockReconciliationNotice[] {
  const storage = typeof window !== 'undefined' ? window.localStorage : null;
  return loadReconciliationsFromStorage(storage, storeId);
}

export function saveReconciliations(
  storeId: string,
  notices: StockReconciliationNotice[],
): void {
  const storage = typeof window !== 'undefined' ? window.localStorage : null;
  saveReconciliationsToStorage(storage, storeId, notices);
}

export function queuedOrderToDisplayOrder(q: QueuedOfflineOrder): Order {
  const items = buildOrderItemsFromCart(q.payload.items);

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
    customerId: q.payload.customerId ?? null,
    customerName: q.payload.customerName ?? '',
    loyaltyPointsEarned: q.payload.loyaltyPointsEarned ?? 0,
    loyaltyPointsRedeemed: q.payload.loyaltyPointsRedeemed ?? 0,
    loyaltyDiscountCents: q.payload.loyaltyDiscountCents ?? 0,
    createdAt: Timestamp.fromMillis(q.queuedAtMs),
    updatedAt: Timestamp.fromMillis(q.queuedAtMs),
  };
}
