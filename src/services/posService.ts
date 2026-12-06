import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { STARTER_CATALOG } from '../lib/starterCatalog';
import {
  CartItem,
  DiscountType,
  ModifierGroup,
  Order,
  OrderItem,
  PaymentMethod,
  Product,
  SCHEMA_LIMITS,
  Shift,
  Store,
} from '../types/pos';
import { computeCartUnitPriceCents, generateReceiptNumber } from '../lib/format';
import { QueuedOfflineOrder, StockReconciliationNotice } from '../lib/offlineQueue';

function clampText(value: string, max: number): string {
  return value.trim().slice(0, max);
}

function sanitizeModifiers(groups: ModifierGroup[]): ModifierGroup[] {
  return groups
    .slice(0, SCHEMA_LIMITS.MODIFIER_GROUPS_MAX)
    .filter((g) => g.name.trim().length > 0 && g.options.length > 0)
    .map((g) => ({
      id: g.id || `grp_${Math.random().toString(36).slice(2, 8)}`,
      name: clampText(g.name, 40),
      required: Boolean(g.required),
      options: g.options.slice(0, 12).map((o) => ({
        id: o.id || `opt_${Math.random().toString(36).slice(2, 8)}`,
        label: clampText(o.label, 40) || 'Option',
        priceDeltaCents: Math.max(0, Math.round(o.priceDeltaCents)),
      })),
    }));
}

export async function fetchUserStore(uid: string): Promise<Store | null> {
  const path = 'stores';
  try {
    const q = query(collection(db, path), where('ownerId', '==', uid), limit(1));
    const snap = await getDocs(q);
    if (snap.empty) return null;
    const first = snap.docs[0];
    return { id: first.id, ...(first.data() as Omit<Store, 'id'>) };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createStore(
  uid: string,
  input: {
    name: string;
    address: string;
    phone: string;
    currencySymbol: string;
    taxRatePercent: number;
    lowStockDefault: number;
    receiptFooter: string;
    seedCatalog: boolean;
  },
): Promise<Store> {
  const storeRef = doc(collection(db, 'stores'));
  const path = `stores/${storeRef.id}`;
  const payload = {
    ownerId: uid,
    name: clampText(input.name, SCHEMA_LIMITS.STORE_NAME_MAX) || 'My Boutique',
    address: clampText(input.address, SCHEMA_LIMITS.STORE_ADDRESS_MAX),
    phone: clampText(input.phone, SCHEMA_LIMITS.STORE_PHONE_MAX),
    currencySymbol: clampText(input.currencySymbol, SCHEMA_LIMITS.CURRENCY_MAX) || '$',
    taxRatePercent: Math.min(50, Math.max(0, Number(input.taxRatePercent) || 0)),
    lowStockDefault: Math.min(10000, Math.max(0, Math.round(input.lowStockDefault) || 5)),
    receiptFooter: clampText(input.receiptFooter, SCHEMA_LIMITS.RECEIPT_FOOTER_MAX),
    seededStarterCatalog: false,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(storeRef, payload);
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }

  if (input.seedCatalog) {
    await seedStarterCatalog(storeRef.id);
  }

  return {
    id: storeRef.id,
    ownerId: payload.ownerId,
    name: payload.name,
    address: payload.address,
    phone: payload.phone,
    currencySymbol: payload.currencySymbol,
    taxRatePercent: payload.taxRatePercent,
    lowStockDefault: payload.lowStockDefault,
    receiptFooter: payload.receiptFooter,
    seededStarterCatalog: input.seedCatalog,
  };
}

function sanitizeReceiptLogo(raw?: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('data:image/')) {
    return trimmed.length <= SCHEMA_LIMITS.RECEIPT_LOGO_URL_MAX ? trimmed : '';
  }
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed.slice(0, 300);
  }
  return '';
}

export async function updateStoreSettings(
  storeId: string,
  input: {
    name: string;
    address: string;
    phone: string;
    currencySymbol: string;
    taxRatePercent: number;
    lowStockDefault: number;
    receiptFooter: string;
    receiptBusinessName?: string;
    receiptTagline?: string;
    receiptLogoUrl?: string;
    receiptEmail?: string;
    receiptWebsite?: string;
    receiptFooterSecondary?: string;
    receiptShowLogo?: boolean;
    receiptShowAddress?: boolean;
    receiptShowPhone?: boolean;
    receiptShowEmail?: boolean;
    receiptShowWebsite?: boolean;
  },
): Promise<void> {
  const path = `stores/${storeId}`;
  try {
    await updateDoc(doc(db, 'stores', storeId), {
      name: clampText(input.name, SCHEMA_LIMITS.STORE_NAME_MAX) || 'My Boutique',
      address: clampText(input.address, SCHEMA_LIMITS.STORE_ADDRESS_MAX),
      phone: clampText(input.phone, SCHEMA_LIMITS.STORE_PHONE_MAX),
      currencySymbol: clampText(input.currencySymbol, SCHEMA_LIMITS.CURRENCY_MAX) || '$',
      taxRatePercent: Math.min(50, Math.max(0, Number(input.taxRatePercent) || 0)),
      lowStockDefault: Math.min(10000, Math.max(0, Math.round(input.lowStockDefault) || 5)),
      receiptFooter: clampText(input.receiptFooter, SCHEMA_LIMITS.RECEIPT_FOOTER_MAX),
      receiptBusinessName: clampText(input.receiptBusinessName || '', SCHEMA_LIMITS.RECEIPT_BUSINESS_NAME_MAX),
      receiptTagline: clampText(input.receiptTagline || '', SCHEMA_LIMITS.RECEIPT_TAGLINE_MAX),
      receiptLogoUrl: sanitizeReceiptLogo(input.receiptLogoUrl),
      receiptEmail: clampText(input.receiptEmail || '', SCHEMA_LIMITS.RECEIPT_EMAIL_MAX),
      receiptWebsite: clampText(input.receiptWebsite || '', SCHEMA_LIMITS.RECEIPT_WEBSITE_MAX),
      receiptFooterSecondary: clampText(
        input.receiptFooterSecondary || '',
        SCHEMA_LIMITS.RECEIPT_FOOTER_SECONDARY_MAX,
      ),
      receiptShowLogo: input.receiptShowLogo ?? Boolean(sanitizeReceiptLogo(input.receiptLogoUrl)),
      receiptShowAddress: input.receiptShowAddress ?? true,
      receiptShowPhone: input.receiptShowPhone ?? true,
      receiptShowEmail: input.receiptShowEmail ?? true,
      receiptShowWebsite: input.receiptShowWebsite ?? true,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function seedStarterCatalog(storeId: string): Promise<void> {
  const path = `stores/${storeId}/products`;
  try {
    const batch = writeBatch(db);
    for (const item of STARTER_CATALOG) {
      const productRef = doc(collection(db, 'stores', storeId, 'products'));
      batch.set(productRef, {
        sku: clampText(item.sku, SCHEMA_LIMITS.PRODUCT_SKU_MAX),
        name: clampText(item.name, SCHEMA_LIMITS.PRODUCT_NAME_MAX),
        category: clampText(item.category, SCHEMA_LIMITS.PRODUCT_CATEGORY_MAX),
        priceCents: Math.max(0, Math.round(item.priceCents)),
        stockQty: Math.max(0, Math.round(item.stockQty)),
        lowStockThreshold: Math.max(0, Math.round(item.lowStockThreshold)),
        trackInventory: item.trackInventory,
        imageUrl: clampText(item.imageUrl, SCHEMA_LIMITS.IMAGE_URL_MAX),
        modifierGroups: sanitizeModifiers(item.modifierGroups),
        active: item.active,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    batch.update(doc(db, 'stores', storeId), {
      seededStarterCatalog: true,
      updatedAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function saveProduct(
  storeId: string,
  productId: string | null,
  input: Omit<Product, 'id' | 'createdAt' | 'updatedAt'>,
): Promise<Product> {
  const sanitized = {
    sku: clampText(input.sku, SCHEMA_LIMITS.PRODUCT_SKU_MAX) || `SKU-${Date.now().toString().slice(-4)}`,
    barcode: clampText(input.barcode || '', SCHEMA_LIMITS.PRODUCT_BARCODE_MAX),
    name: clampText(input.name, SCHEMA_LIMITS.PRODUCT_NAME_MAX) || 'Untitled Item',
    category: clampText(input.category, SCHEMA_LIMITS.PRODUCT_CATEGORY_MAX) || 'General',
    priceCents: Math.min(100000000, Math.max(0, Math.round(input.priceCents))),
    stockQty: Math.min(1000000, Math.max(0, Math.round(input.stockQty))),
    lowStockThreshold: Math.min(100000, Math.max(0, Math.round(input.lowStockThreshold))),
    trackInventory: Boolean(input.trackInventory),
    imageUrl: clampText(input.imageUrl, SCHEMA_LIMITS.IMAGE_URL_MAX),
    modifierGroups: sanitizeModifiers(input.modifierGroups),
    active: Boolean(input.active),
  };

  if (productId) {
    const path = `stores/${storeId}/products/${productId}`;
    try {
      await updateDoc(doc(db, 'stores', storeId, 'products', productId), {
        ...sanitized,
        updatedAt: serverTimestamp(),
      });
      return { id: productId, ...sanitized };
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  } else {
    const ref = doc(collection(db, 'stores', storeId, 'products'));
    const path = `stores/${storeId}/products/${ref.id}`;
    try {
      await setDoc(ref, {
        ...sanitized,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return { id: ref.id, ...sanitized };
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
    }
  }
}

export async function adjustProductStock(
  storeId: string,
  productId: string,
  newStockQty: number,
): Promise<void> {
  const path = `stores/${storeId}/products/${productId}`;
  try {
    await updateDoc(doc(db, 'stores', storeId, 'products', productId), {
      stockQty: Math.min(1000000, Math.max(0, Math.round(newStockQty))),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteProduct(storeId: string, productId: string): Promise<void> {
  const path = `stores/${storeId}/products/${productId}`;
  try {
    await deleteDoc(doc(db, 'stores', storeId, 'products', productId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function openShift(
  storeId: string,
  cashierUid: string,
  cashierName: string,
  openingCashCents: number,
  notes: string,
): Promise<string> {
  const shiftRef = doc(collection(db, 'stores', storeId, 'shifts'));
  const path = `stores/${storeId}/shifts/${shiftRef.id}`;
  const cleanOpening = Math.min(100000000, Math.max(0, Math.round(openingCashCents)));

  try {
    await setDoc(shiftRef, {
      cashierUid,
      cashierName: clampText(cashierName, SCHEMA_LIMITS.CASHIER_NAME_MAX) || 'Cashier',
      status: 'open',
      openingCashCents: cleanOpening,
      cashSalesCents: 0,
      cardSalesCents: 0,
      refundedCents: 0,
      taxCollectedCents: 0,
      tipsCollectedCents: 0,
      orderCount: 0,
      expectedCashCents: cleanOpening,
      countedCashCents: 0,
      varianceCents: 0,
      notes: clampText(notes, SCHEMA_LIMITS.SHIFT_NOTES_MAX),
      openedAt: serverTimestamp(),
      closedAt: null,
      updatedAt: serverTimestamp(),
    });
    return shiftRef.id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function closeShift(
  storeId: string,
  shiftId: string,
  countedCashCents: number,
  expectedCashCents: number,
  notes: string,
): Promise<void> {
  const path = `stores/${storeId}/shifts/${shiftId}`;
  const cleanCounted = Math.min(1000000000, Math.max(0, Math.round(countedCashCents)));
  const varianceCents = cleanCounted - Math.round(expectedCashCents);

  try {
    await updateDoc(doc(db, 'stores', storeId, 'shifts', shiftId), {
      status: 'closed',
      closedAt: serverTimestamp(),
      countedCashCents: cleanCounted,
      varianceCents,
      notes: clampText(notes, SCHEMA_LIMITS.SHIFT_NOTES_MAX),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export interface CheckoutPayload {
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
}

export async function completeCheckoutTransaction(
  storeId: string,
  shiftId: string,
  cashierUid: string,
  cashierName: string,
  payload: CheckoutPayload,
): Promise<Order> {
  const ordersPath = `stores/${storeId}/orders`;
  const orderRef = doc(collection(db, 'stores', storeId, 'orders'));
  const shiftRef = doc(db, 'stores', storeId, 'shifts', shiftId);
  const receiptNumber = generateReceiptNumber();

  const orderItems: OrderItem[] = payload.items.slice(0, SCHEMA_LIMITS.ORDER_ITEMS_MAX).map((item) => {
    const unitPriceCents = computeCartUnitPriceCents(item);
    return {
      productId: item.productId,
      sku: clampText(item.sku, SCHEMA_LIMITS.PRODUCT_SKU_MAX),
      name: clampText(item.name, SCHEMA_LIMITS.PRODUCT_NAME_MAX),
      qty: Math.max(1, Math.round(item.qty)),
      unitPriceCents,
      selectedModifiers: item.selectedModifiers.slice(0, 8),
      note: clampText(item.note, 160),
      lineTotalCents: unitPriceCents * Math.max(1, Math.round(item.qty)),
    };
  });

  const netCashSalesAdded = Math.max(0, payload.totalCents - payload.cardPaidCents);
  const cardSalesAdded = Math.max(0, payload.cardPaidCents);

  try {
    await runTransaction(db, async (tx) => {
      // 1. Read shift
      const shiftSnap = await tx.get(shiftRef);
      if (!shiftSnap.exists()) {
        throw new Error('No active shift found. Please open a register shift first.');
      }
      const shiftData = shiftSnap.data() as Omit<Shift, 'id'>;
      if (shiftData.status !== 'open') {
        throw new Error('Your shift is closed. Please open a new shift before checking out.');
      }

      // 2. Read unique products in cart
      const qtyByProductId = new Map<string, number>();
      for (const item of orderItems) {
        qtyByProductId.set(item.productId, (qtyByProductId.get(item.productId) || 0) + item.qty);
      }

      const productUpdates: Array<{ ref: ReturnType<typeof doc>; newStockQty: number }> = [];
      for (const [productId, requestedQty] of qtyByProductId.entries()) {
        const productRef = doc(db, 'stores', storeId, 'products', productId);
        const productSnap = await tx.get(productRef);
        if (productSnap.exists()) {
          const pData = productSnap.data() as Omit<Product, 'id'>;
          if (pData.trackInventory) {
            if (pData.stockQty < requestedQty) {
              throw new Error(`Insufficient stock for "${pData.name}" (${pData.stockQty} remaining).`);
            }
            productUpdates.push({
              ref: productRef,
              newStockQty: pData.stockQty - requestedQty,
            });
          }
        }
      }

      // 3. Perform atomic writes
      for (const upd of productUpdates) {
        tx.update(upd.ref, {
          stockQty: upd.newStockQty,
          updatedAt: serverTimestamp(),
        });
      }

      tx.set(orderRef, {
        receiptNumber,
        shiftId,
        cashierUid,
        cashierName: clampText(cashierName, SCHEMA_LIMITS.CASHIER_NAME_MAX) || 'Cashier',
        status: 'completed',
        items: orderItems,
        subtotalCents: Math.max(0, Math.round(payload.subtotalCents)),
        discountType: payload.discountType,
        discountValue: Math.max(0, Number(payload.discountValue) || 0),
        discountCents: Math.max(0, Math.round(payload.discountCents)),
        taxRatePercent: Math.max(0, Number(payload.taxRatePercent) || 0),
        taxCents: Math.max(0, Math.round(payload.taxCents)),
        tipCents: Math.max(0, Math.round(payload.tipCents)),
        totalCents: Math.max(0, Math.round(payload.totalCents)),
        paymentMethod: payload.paymentMethod,
        cashTenderedCents: Math.max(0, Math.round(payload.cashTenderedCents)),
        cardPaidCents: Math.max(0, Math.round(payload.cardPaidCents)),
        changeDueCents: Math.max(0, Math.round(payload.changeDueCents)),
        orderNote: clampText(payload.orderNote, SCHEMA_LIMITS.ORDER_NOTE_MAX),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      tx.update(shiftRef, {
        cashSalesCents: shiftData.cashSalesCents + netCashSalesAdded,
        cardSalesCents: shiftData.cardSalesCents + cardSalesAdded,
        taxCollectedCents: shiftData.taxCollectedCents + Math.max(0, Math.round(payload.taxCents)),
        tipsCollectedCents: shiftData.tipsCollectedCents + Math.max(0, Math.round(payload.tipCents)),
        orderCount: shiftData.orderCount + 1,
        expectedCashCents: shiftData.expectedCashCents + netCashSalesAdded,
        updatedAt: serverTimestamp(),
      });
    });

    return {
      id: orderRef.id,
      receiptNumber,
      shiftId,
      cashierUid,
      cashierName: clampText(cashierName, SCHEMA_LIMITS.CASHIER_NAME_MAX) || 'Cashier',
      status: 'completed',
      items: orderItems,
      subtotalCents: payload.subtotalCents,
      discountType: payload.discountType,
      discountValue: payload.discountValue,
      discountCents: payload.discountCents,
      taxRatePercent: payload.taxRatePercent,
      taxCents: payload.taxCents,
      tipCents: payload.tipCents,
      totalCents: payload.totalCents,
      paymentMethod: payload.paymentMethod,
      cashTenderedCents: payload.cashTenderedCents,
      cardPaidCents: payload.cardPaidCents,
      changeDueCents: payload.changeDueCents,
      orderNote: clampText(payload.orderNote, SCHEMA_LIMITS.ORDER_NOTE_MAX),
    };
  } catch (error) {
    if (error instanceof Error && (error.message.startsWith('Insufficient stock') || error.message.includes('shift'))) {
      throw error;
    }
    if (isOfflineNetworkError(error)) {
      throw new Error('OFFLINE_NETWORK_ERROR');
    }
    handleFirestoreError(error, OperationType.WRITE, ordersPath);
  }
}

export function isOfflineNetworkError(error: unknown): boolean {
  if (typeof navigator !== 'undefined' && !navigator.onLine) return true;
  if (!error || typeof error !== 'object') return false;
  const msg = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
  return (
    msg.includes('offline') ||
    msg.includes('unavailable') ||
    msg.includes('network') ||
    msg.includes('failed to fetch') ||
    msg.includes('could not reach cloud firestore')
  );
}

export async function syncQueuedCheckoutTransaction(
  storeId: string,
  queuedOrder: QueuedOfflineOrder,
  fallbackOpenShiftId: string | null,
): Promise<{ orderId: string; shortfalls: StockReconciliationNotice[] }> {
  const ordersPath = `stores/${storeId}/orders`;
  const orderRef = doc(collection(db, 'stores', storeId, 'orders'));
  const payload = queuedOrder.payload;

  const orderItems: OrderItem[] = payload.items
    .slice(0, SCHEMA_LIMITS.ORDER_ITEMS_MAX)
    .map((item) => {
      const unitPriceCents = computeCartUnitPriceCents(item);
      return {
        productId: item.productId,
        sku: clampText(item.sku, SCHEMA_LIMITS.PRODUCT_SKU_MAX),
        name: clampText(item.name, SCHEMA_LIMITS.PRODUCT_NAME_MAX),
        qty: Math.max(1, Math.round(item.qty)),
        unitPriceCents,
        selectedModifiers: item.selectedModifiers.slice(0, 8),
        note: clampText(item.note, 160),
        lineTotalCents: unitPriceCents * Math.max(1, Math.round(item.qty)),
      };
    });

  const netCashSalesAdded = Math.max(0, payload.totalCents - payload.cardPaidCents);
  const cardSalesAdded = Math.max(0, payload.cardPaidCents);
  const shortfalls: StockReconciliationNotice[] = [];

  try {
    await runTransaction(db, async (tx) => {
      const primaryShiftRef = doc(db, 'stores', storeId, 'shifts', queuedOrder.shiftId);
      const primaryShiftSnap = await tx.get(primaryShiftRef);

      let targetShiftRef = primaryShiftRef;
      let targetShiftData = primaryShiftSnap.exists()
        ? (primaryShiftSnap.data() as Omit<Shift, 'id'>)
        : null;

      if (!targetShiftData || targetShiftData.status !== 'open') {
        if (fallbackOpenShiftId && fallbackOpenShiftId !== queuedOrder.shiftId) {
          const fallbackRef = doc(db, 'stores', storeId, 'shifts', fallbackOpenShiftId);
          const fallbackSnap = await tx.get(fallbackRef);
          if (fallbackSnap.exists()) {
            const fbData = fallbackSnap.data() as Omit<Shift, 'id'>;
            if (fbData.status === 'open') {
              targetShiftRef = fallbackRef;
              targetShiftData = fbData;
            }
          }
        }
      }

      if (!targetShiftData || targetShiftData.status !== 'open') {
        throw new Error('Open a register shift to sync pending offline sales.');
      }

      const qtyByProductId = new Map<string, { qty: number; sku: string; name: string }>();
      for (const item of orderItems) {
        const prev = qtyByProductId.get(item.productId);
        qtyByProductId.set(item.productId, {
          qty: (prev?.qty || 0) + item.qty,
          sku: item.sku,
          name: item.name,
        });
      }

      const productUpdates: Array<{ ref: ReturnType<typeof doc>; newStockQty: number }> = [];
      for (const [productId, info] of qtyByProductId.entries()) {
        const productRef = doc(db, 'stores', storeId, 'products', productId);
        const productSnap = await tx.get(productRef);
        if (productSnap.exists()) {
          const pData = productSnap.data() as Omit<Product, 'id'>;
          if (pData.trackInventory) {
            if (pData.stockQty < info.qty) {
              shortfalls.push({
                id: `${queuedOrder.offlineId}_${productId}`,
                receiptNumber: queuedOrder.receiptNumber,
                sku: pData.sku || info.sku,
                name: pData.name || info.name,
                soldQty: info.qty,
                serverStockBeforeSync: pData.stockQty,
                createdAtMs: Date.now(),
              });
            }
            productUpdates.push({
              ref: productRef,
              newStockQty: Math.max(0, pData.stockQty - info.qty),
            });
          }
        }
      }

      for (const upd of productUpdates) {
        tx.update(upd.ref, {
          stockQty: upd.newStockQty,
          updatedAt: serverTimestamp(),
        });
      }

      tx.set(orderRef, {
        receiptNumber: queuedOrder.receiptNumber,
        shiftId: targetShiftRef.id,
        cashierUid: queuedOrder.cashierUid,
        cashierName: clampText(queuedOrder.cashierName, SCHEMA_LIMITS.CASHIER_NAME_MAX) || 'Cashier',
        status: 'completed',
        items: orderItems,
        subtotalCents: Math.max(0, Math.round(payload.subtotalCents)),
        discountType: payload.discountType,
        discountValue: Math.max(0, Number(payload.discountValue) || 0),
        discountCents: Math.max(0, Math.round(payload.discountCents)),
        taxRatePercent: Math.max(0, Number(payload.taxRatePercent) || 0),
        taxCents: Math.max(0, Math.round(payload.taxCents)),
        tipCents: Math.max(0, Math.round(payload.tipCents)),
        totalCents: Math.max(0, Math.round(payload.totalCents)),
        paymentMethod: payload.paymentMethod,
        cashTenderedCents: Math.max(0, Math.round(payload.cashTenderedCents)),
        cardPaidCents: Math.max(0, Math.round(payload.cardPaidCents)),
        changeDueCents: Math.max(0, Math.round(payload.changeDueCents)),
        orderNote: clampText(payload.orderNote, SCHEMA_LIMITS.ORDER_NOTE_MAX),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      tx.update(targetShiftRef, {
        cashSalesCents: targetShiftData.cashSalesCents + netCashSalesAdded,
        cardSalesCents: targetShiftData.cardSalesCents + cardSalesAdded,
        taxCollectedCents:
          targetShiftData.taxCollectedCents + Math.max(0, Math.round(payload.taxCents)),
        tipsCollectedCents:
          targetShiftData.tipsCollectedCents + Math.max(0, Math.round(payload.tipCents)),
        orderCount: targetShiftData.orderCount + 1,
        expectedCashCents: targetShiftData.expectedCashCents + netCashSalesAdded,
        updatedAt: serverTimestamp(),
      });
    });

    return { orderId: orderRef.id, shortfalls };
  } catch (error) {
    if (error instanceof Error && error.message.includes('Open a register shift')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, ordersPath);
  }
}

export async function refundOrderTransaction(
  storeId: string,
  order: Order,
  activeOpenShiftId: string | null,
): Promise<void> {
  const orderPath = `stores/${storeId}/orders/${order.id}`;
  const orderRef = doc(db, 'stores', storeId, 'orders', order.id);
  const origShiftRef = doc(db, 'stores', storeId, 'shifts', order.shiftId);
  const activeShiftRef =
    activeOpenShiftId && activeOpenShiftId !== order.shiftId
      ? doc(db, 'stores', storeId, 'shifts', activeOpenShiftId)
      : null;

  try {
    await runTransaction(db, async (tx) => {
      const orderSnap = await tx.get(orderRef);
      if (!orderSnap.exists()) {
        throw new Error('Order no longer exists.');
      }
      const orderData = orderSnap.data() as Omit<Order, 'id'>;
      if (orderData.status !== 'completed') {
        throw new Error('This order has already been refunded.');
      }

      const origShiftSnap = await tx.get(origShiftRef);
      const activeShiftSnap = activeShiftRef ? await tx.get(activeShiftRef) : null;

      // Restore inventory stock
      const qtyByProductId = new Map<string, number>();
      for (const item of orderData.items) {
        qtyByProductId.set(item.productId, (qtyByProductId.get(item.productId) || 0) + item.qty);
      }

      const stockRestores: Array<{ ref: ReturnType<typeof doc>; newStockQty: number }> = [];
      for (const [productId, qty] of qtyByProductId.entries()) {
        const productRef = doc(db, 'stores', storeId, 'products', productId);
        const pSnap = await tx.get(productRef);
        if (pSnap.exists()) {
          const pData = pSnap.data() as Omit<Product, 'id'>;
          if (pData.trackInventory) {
            stockRestores.push({
              ref: productRef,
              newStockQty: Math.min(1000000, pData.stockQty + qty),
            });
          }
        }
      }

      for (const restore of stockRestores) {
        tx.update(restore.ref, {
          stockQty: restore.newStockQty,
          updatedAt: serverTimestamp(),
        });
      }

      tx.update(orderRef, {
        status: 'refunded',
        updatedAt: serverTimestamp(),
      });

      const netCashRefund = Math.max(0, orderData.totalCents - orderData.cardPaidCents);
      if (origShiftSnap.exists()) {
        const origShiftData = origShiftSnap.data() as Omit<Shift, 'id'>;
        if (origShiftData.status === 'open') {
          tx.update(origShiftRef, {
            refundedCents: origShiftData.refundedCents + orderData.totalCents,
            expectedCashCents: Math.max(0, origShiftData.expectedCashCents - netCashRefund),
            updatedAt: serverTimestamp(),
          });
          return;
        }
      }

      if (activeShiftRef && activeShiftSnap?.exists()) {
        const activeShiftData = activeShiftSnap.data() as Omit<Shift, 'id'>;
        if (activeShiftData.status === 'open') {
          tx.update(activeShiftRef, {
            refundedCents: activeShiftData.refundedCents + orderData.totalCents,
            expectedCashCents: Math.max(0, activeShiftData.expectedCashCents - netCashRefund),
            updatedAt: serverTimestamp(),
          });
        }
      }
    });
  } catch (error) {
    if (error instanceof Error && (error.message.includes('already been refunded') || error.message.includes('no longer exists'))) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, orderPath);
  }
}

export interface AnalyticsRangeFetchResult {
  orders: Order[];
  shifts: Shift[];
  ordersTruncated: boolean;
  shiftsTruncated: boolean;
  fromOfflineFallback: boolean;
}

const ANALYTICS_ORDERS_EXPORT_LIMIT = 1000;
const ANALYTICS_SHIFTS_EXPORT_LIMIT = 250;

export async function fetchAnalyticsReportRange(
  storeId: string,
  startDate: Date,
  endDate: Date,
): Promise<AnalyticsRangeFetchResult> {
  const startTs = Timestamp.fromDate(startDate);
  const endTs = Timestamp.fromDate(endDate);
  const ordersPath = `stores/${storeId}/orders`;
  const shiftsPath = `stores/${storeId}/shifts`;

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return {
      orders: [],
      shifts: [],
      ordersTruncated: false,
      shiftsTruncated: false,
      fromOfflineFallback: true,
    };
  }

  let fetchedOrders: Order[] = [];
  let fetchedShifts: Shift[] = [];
  let ordersTruncated = false;
  let shiftsTruncated = false;

  try {
    const ordersQ = query(
      collection(db, ordersPath),
      where('createdAt', '>=', startTs),
      where('createdAt', '<=', endTs),
      orderBy('createdAt', 'desc'),
      limit(ANALYTICS_ORDERS_EXPORT_LIMIT + 1),
    );
    const ordersSnap = await getDocs(ordersQ);
    ordersTruncated = ordersSnap.docs.length > ANALYTICS_ORDERS_EXPORT_LIMIT;
    fetchedOrders = ordersSnap.docs
      .slice(0, ANALYTICS_ORDERS_EXPORT_LIMIT)
      .map((d) => ({ id: d.id, ...(d.data() as Omit<Order, 'id'>) }));
  } catch (error) {
    if (isOfflineNetworkError(error)) {
      return {
        orders: [],
        shifts: [],
        ordersTruncated: false,
        shiftsTruncated: false,
        fromOfflineFallback: true,
      };
    }
    handleFirestoreError(error, OperationType.LIST, ordersPath);
  }

  try {
    const shiftsQ = query(
      collection(db, shiftsPath),
      where('openedAt', '>=', startTs),
      where('openedAt', '<=', endTs),
      orderBy('openedAt', 'desc'),
      limit(ANALYTICS_SHIFTS_EXPORT_LIMIT + 1),
    );
    const shiftsSnap = await getDocs(shiftsQ);
    shiftsTruncated = shiftsSnap.docs.length > ANALYTICS_SHIFTS_EXPORT_LIMIT;
    fetchedShifts = shiftsSnap.docs
      .slice(0, ANALYTICS_SHIFTS_EXPORT_LIMIT)
      .map((d) => ({ id: d.id, ...(d.data() as Omit<Shift, 'id'>) }));
  } catch (error) {
    if (isOfflineNetworkError(error)) {
      return {
        orders: fetchedOrders,
        shifts: [],
        ordersTruncated,
        shiftsTruncated: false,
        fromOfflineFallback: true,
      };
    }
    handleFirestoreError(error, OperationType.LIST, shiftsPath);
  }

  return {
    orders: fetchedOrders,
    shifts: fetchedShifts,
    ordersTruncated,
    shiftsTruncated,
    fromOfflineFallback: false,
  };
}
