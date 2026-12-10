import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  DocumentData,
  getDocs,
  limit,
  orderBy,
  Query,
  query,
  QueryDocumentSnapshot,
  QuerySnapshot,
  runTransaction,
  serverTimestamp,
  setDoc,
  startAfter,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { STARTER_CATALOG } from '../lib/starterCatalog';
import {
  CashEventType,
  CartItem,
  Customer,
  DiscountType,
  ModifierGroup,
  Order,
  OrderItem,
  ParkedCart,
  Product,
  PurchaseOrder,
  PurchaseOrderItem,
  PurchaseOrderReceiptEvent,
  RefundEvent,
  SCHEMA_LIMITS,
  Shift,
  StockAdjustment,
  StockAdjustmentReason,
  StockAdjustmentSource,
  Store,
  StoreActivityAuditEntry,
  Supplier,
} from '../types/pos';
import { generateReceiptNumber } from '../lib/format';
import { computePartialRefundBreakdown } from '../lib/posMath';
import {
  buildOrderItemsFromCart,
  CheckoutPayloadShape,
  computeSyncStockDelta,
  QueuedOfflineOrder,
  StockReconciliationNotice,
} from '../lib/offlineQueueCore';
import { FailedCatalogImportRow, ImportPreviewRow } from '../lib/catalogImport';
import {
  findBarcodeConflict,
  normalizeBarcode,
  sanitizeVendorBarcodes,
} from '../lib/barcodeMatching';
import {
  computeReceivingCommitPlan,
  generatePurchaseOrderNumber,
  ReceivingLineState,
} from '../lib/purchaseOrders';
import {
  AuditActorContext,
  clampAuditText,
  computeStoreSettingsAuditDrafts,
  sanitizeAuditChanges,
  StoreSettingsUpdatePayload,
} from '../lib/settingsAudit';

export type CheckoutPayload = CheckoutPayloadShape;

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
    loyaltyEnabled: true,
    loyaltyPointsPerUnit: 1,
    loyaltyRedeemPointsBlock: 100,
    loyaltyRedeemValueCents: 500,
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
    loyaltyEnabled: payload.loyaltyEnabled,
    loyaltyPointsPerUnit: payload.loyaltyPointsPerUnit,
    loyaltyRedeemPointsBlock: payload.loyaltyRedeemPointsBlock,
    loyaltyRedeemValueCents: payload.loyaltyRedeemValueCents,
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

export interface UpdateStoreSettingsAuditContext {
  previousStore: Store;
  actor: AuditActorContext;
}

export async function updateStoreSettings(
  storeId: string,
  input: StoreSettingsUpdatePayload,
  auditContext?: UpdateStoreSettingsAuditContext,
): Promise<void> {
  const path = `stores/${storeId}`;
  try {
    const payload: Record<string, unknown> = {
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
      loyaltyEnabled: input.loyaltyEnabled ?? true,
      loyaltyPointsPerUnit: Math.min(100, Math.max(0, Math.round(input.loyaltyPointsPerUnit ?? 1))),
      loyaltyRedeemPointsBlock: Math.min(
        100000,
        Math.max(1, Math.round(input.loyaltyRedeemPointsBlock ?? 100)),
      ),
      loyaltyRedeemValueCents: Math.min(
        1000000,
        Math.max(0, Math.round(input.loyaltyRedeemValueCents ?? 500)),
      ),
      updatedAt: serverTimestamp(),
    };

    if (input.staffingDefaultOrdersPerStaff !== undefined) {
      const parsedDefault = Number(input.staffingDefaultOrdersPerStaff);
      payload.staffingDefaultOrdersPerStaff = Number.isFinite(parsedDefault)
        ? Math.min(150, Math.max(5, Math.round(parsedDefault)))
        : 25;
    }

    if (input.staffingWeekdayOverrides !== undefined) {
      const cleanedOverrides: Record<string, number> = {};
      for (const key of ['0', '1', '2', '3', '4', '5', '6']) {
        const raw = input.staffingWeekdayOverrides[key];
        if (raw !== undefined && Number.isFinite(Number(raw))) {
          cleanedOverrides[key] = Math.min(150, Math.max(5, Math.round(Number(raw))));
        }
      }
      payload.staffingWeekdayOverrides = cleanedOverrides;
    }

    const drafts =
      auditContext?.previousStore && auditContext?.actor?.uid
        ? computeStoreSettingsAuditDrafts({
            previousStore: auditContext.previousStore,
            nextInput: input,
          })
        : [];

    if (drafts.length > 0 && auditContext?.actor?.uid) {
      const batch = writeBatch(db);
      batch.update(doc(db, 'stores', storeId), payload);
      const actorEmail =
        clampText(auditContext.actor.email || 'staff@store.local', SCHEMA_LIMITS.STAFF_EMAIL_MAX) ||
        'staff@store.local';
      const actorRole = auditContext.actor.role === 'owner' ? 'owner' : 'manager';

      for (const draft of drafts) {
        const auditRef = doc(collection(db, 'stores', storeId, 'activityAudit'));
        batch.set(auditRef, {
          section: draft.section,
          action: draft.action,
          summary:
            clampAuditText(draft.summary, SCHEMA_LIMITS.AUDIT_SUMMARY_MAX) || 'Updated settings',
          actorUid: auditContext.actor.uid,
          actorEmail,
          actorRole,
          changes: sanitizeAuditChanges(draft.changes),
          createdAt: serverTimestamp(),
        });
      }

      await batch.commit();
    } else {
      await updateDoc(doc(db, 'stores', storeId), payload);
    }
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

export interface StockAdjustmentAuditInput {
  reasonCode: StockAdjustmentReason;
  note?: string;
  staffUid: string;
  staffName: string;
  source?: StockAdjustmentSource;
  previousQty?: number;
  sku?: string;
  productName?: string;
}

export async function saveProduct(
  storeId: string,
  productId: string | null,
  input: Omit<Product, 'id' | 'createdAt' | 'updatedAt'>,
  audit?: StockAdjustmentAuditInput,
): Promise<Product> {
  const barcode = clampText(input.barcode || '', SCHEMA_LIMITS.PRODUCT_BARCODE_MAX);
  const cleanCost =
    typeof input.costCents === 'number' &&
    Number.isFinite(input.costCents) &&
    input.costCents >= 0
      ? Math.min(100000000, Math.round(input.costCents))
      : undefined;
  const cleanSupplierId = input.defaultSupplierId ? input.defaultSupplierId.trim() : null;
  const cleanSupplierName = cleanSupplierId
    ? clampText(input.defaultSupplierName || '', SCHEMA_LIMITS.SUPPLIER_NAME_MAX)
    : '';

  const baseSanitized = {
    sku: clampText(input.sku, SCHEMA_LIMITS.PRODUCT_SKU_MAX) || `SKU-${Date.now().toString().slice(-4)}`,
    barcode,
    vendorBarcodes: sanitizeVendorBarcodes(input.vendorBarcodes, barcode),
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

  const returnProductBase: Product = {
    id: productId || '',
    ...baseSanitized,
    ...(cleanCost !== undefined ? { costCents: cleanCost } : {}),
    ...(cleanSupplierId ? { defaultSupplierId: cleanSupplierId, defaultSupplierName: cleanSupplierName } : {}),
  };

  if (productId) {
    const path = `stores/${storeId}/products/${productId}`;
    const prevQty =
      audit?.previousQty !== undefined
        ? Math.min(1000000, Math.max(0, Math.round(audit.previousQty)))
        : null;
    const hasTrackedStockDelta =
      Boolean(baseSanitized.trackInventory) &&
      prevQty !== null &&
      prevQty !== baseSanitized.stockQty &&
      Boolean(audit?.staffUid);

    const updatePayload = {
      ...baseSanitized,
      costCents: cleanCost !== undefined ? cleanCost : deleteField(),
      defaultSupplierId: cleanSupplierId || null,
      defaultSupplierName: cleanSupplierName,
      updatedAt: serverTimestamp(),
    };

    try {
      if (hasTrackedStockDelta && prevQty !== null && audit) {
        const batch = writeBatch(db);
        const productRef = doc(db, 'stores', storeId, 'products', productId);
        const adjRef = doc(collection(db, 'stores', storeId, 'stockAdjustments'));
        batch.update(productRef, updatePayload);
        batch.set(adjRef, {
          productId,
          sku: baseSanitized.sku,
          productName: baseSanitized.name,
          previousQty: prevQty,
          newQty: baseSanitized.stockQty,
          deltaQty: baseSanitized.stockQty - prevQty,
          reasonCode:
            audit.reasonCode || (baseSanitized.stockQty > prevQty ? 'restock' : 'correction'),
          note: clampText(audit.note || '', SCHEMA_LIMITS.ADJUSTMENT_NOTE_MAX),
          source: 'editor',
          staffUid: audit.staffUid,
          staffName: clampText(audit.staffName || '', SCHEMA_LIMITS.CASHIER_NAME_MAX) || 'Manager',
          createdAt: serverTimestamp(),
        });
        await batch.commit();
      } else {
        await updateDoc(doc(db, 'stores', storeId, 'products', productId), updatePayload);
      }
      return { ...returnProductBase, id: productId };
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  } else {
    const ref = doc(collection(db, 'stores', storeId, 'products'));
    const path = `stores/${storeId}/products/${ref.id}`;
    try {
      await setDoc(ref, {
        ...baseSanitized,
        ...(cleanCost !== undefined ? { costCents: cleanCost } : {}),
        ...(cleanSupplierId
          ? { defaultSupplierId: cleanSupplierId, defaultSupplierName: cleanSupplierName }
          : {}),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return { ...returnProductBase, id: ref.id };
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
    }
  }
}

export async function assignVendorBarcodeToProduct(params: {
  storeId: string;
  product: Product;
  vendorCode: string;
  allProducts: readonly Product[];
}): Promise<Product> {
  const { storeId, product, allProducts } = params;
  const cleanCode = normalizeBarcode(params.vendorCode);
  if (!cleanCode) {
    throw new Error('Barcode value cannot be empty.');
  }

  const conflict = findBarcodeConflict(allProducts, cleanCode, product.id);
  if (conflict) {
    throw new Error(
      `Barcode "${cleanCode}" is already mapped to ${conflict.name} (${conflict.sku}).`,
    );
  }

  const existingAliases = sanitizeVendorBarcodes(product.vendorBarcodes, product.barcode);
  const alreadyPresent =
    (product.barcode && product.barcode.trim().toLowerCase() === cleanCode.toLowerCase()) ||
    product.sku.trim().toLowerCase() === cleanCode.toLowerCase() ||
    existingAliases.some((c) => c.toLowerCase() === cleanCode.toLowerCase());

  if (alreadyPresent) {
    return product;
  }

  if (existingAliases.length >= SCHEMA_LIMITS.VENDOR_BARCODES_MAX) {
    throw new Error(
      `${product.name} already has the maximum of ${SCHEMA_LIMITS.VENDOR_BARCODES_MAX} vendor barcodes.`,
    );
  }

  const nextVendorBarcodes = sanitizeVendorBarcodes(
    [...existingAliases, cleanCode],
    product.barcode,
  );
  const path = `stores/${storeId}/products/${product.id}`;

  try {
    await updateDoc(doc(db, 'stores', storeId, 'products', product.id), {
      vendorBarcodes: nextVendorBarcodes,
      updatedAt: serverTimestamp(),
    });
    return {
      ...product,
      vendorBarcodes: nextVendorBarcodes,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function adjustProductStock(
  storeId: string,
  productId: string,
  newStockQty: number,
  audit?: StockAdjustmentAuditInput,
): Promise<void> {
  const path = `stores/${storeId}/products/${productId}`;
  const clampedNew = Math.min(1000000, Math.max(0, Math.round(newStockQty)));
  try {
    if (audit && audit.previousQty !== undefined && audit.staffUid) {
      const prevQty = Math.min(1000000, Math.max(0, Math.round(audit.previousQty)));
      const deltaQty = clampedNew - prevQty;
      if (deltaQty === 0) return;

      const batch = writeBatch(db);
      const productRef = doc(db, 'stores', storeId, 'products', productId);
      const adjRef = doc(collection(db, 'stores', storeId, 'stockAdjustments'));

      batch.update(productRef, {
        stockQty: clampedNew,
        updatedAt: serverTimestamp(),
      });
      batch.set(adjRef, {
        productId,
        sku: clampText(audit.sku || '', SCHEMA_LIMITS.PRODUCT_SKU_MAX) || 'SKU',
        productName: clampText(audit.productName || '', SCHEMA_LIMITS.PRODUCT_NAME_MAX) || 'Item',
        previousQty: prevQty,
        newQty: clampedNew,
        deltaQty,
        reasonCode: audit.reasonCode,
        note: clampText(audit.note || '', SCHEMA_LIMITS.ADJUSTMENT_NOTE_MAX),
        source: audit.source || 'quick_button',
        staffUid: audit.staffUid,
        staffName: clampText(audit.staffName || '', SCHEMA_LIMITS.CASHIER_NAME_MAX) || 'Manager',
        createdAt: serverTimestamp(),
      });
      await batch.commit();
      return;
    }

    await updateDoc(doc(db, 'stores', storeId, 'products', productId), {
      stockQty: clampedNew,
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

export async function fetchAdditionalProducts(
  storeId: string,
  cursorDoc: QueryDocumentSnapshot<DocumentData>,
  maxTotalExtra = 1800,
): Promise<Product[]> {
  const path = `stores/${storeId}/products`;
  const results: Product[] = [];
  let currentCursor: QueryDocumentSnapshot<DocumentData> | null = cursorDoc;

  try {
    while (currentCursor && results.length < maxTotalExtra) {
      const q: Query<DocumentData> = query(
        collection(db, path),
        orderBy('name'),
        startAfter(currentCursor),
        limit(500),
      );
      const snap: QuerySnapshot<DocumentData> = await getDocs(q);
      if (snap.empty) break;
      for (const d of snap.docs) {
        results.push({ id: d.id, ...(d.data() as Omit<Product, 'id'>) });
      }
      if (snap.docs.length < 500) break;
      currentCursor = snap.docs[snap.docs.length - 1];
    }
    return results;
  } catch (error) {
    if (isOfflineNetworkError(error)) return results;
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createCustomer(
  storeId: string,
  input: {
    name: string;
    phone: string;
    email: string;
    notes: string;
  },
): Promise<Customer> {
  const ref = doc(collection(db, 'stores', storeId, 'customers'));
  const path = `stores/${storeId}/customers/${ref.id}`;
  const cleanName = clampText(input.name, SCHEMA_LIMITS.CUSTOMER_NAME_MAX) || 'Walk-in Guest';
  const cleanPhone = clampText(input.phone, SCHEMA_LIMITS.CUSTOMER_PHONE_MAX);
  const cleanEmail = clampText(input.email, SCHEMA_LIMITS.CUSTOMER_EMAIL_MAX);
  const cleanNotes = clampText(input.notes, SCHEMA_LIMITS.CUSTOMER_NOTES_MAX);

  try {
    await setDoc(ref, {
      name: cleanName,
      phone: cleanPhone,
      email: cleanEmail,
      notes: cleanNotes,
      pointsBalance: 0,
      lifetimeSpendCents: 0,
      visitCount: 0,
      lastOrderAt: null,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return {
      id: ref.id,
      name: cleanName,
      phone: cleanPhone,
      email: cleanEmail,
      notes: cleanNotes,
      pointsBalance: 0,
      lifetimeSpendCents: 0,
      visitCount: 0,
      lastOrderAt: null,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateCustomerProfile(
  storeId: string,
  customerId: string,
  input: {
    name: string;
    phone: string;
    email: string;
    notes: string;
    pointsBalance: number;
  },
): Promise<void> {
  const path = `stores/${storeId}/customers/${customerId}`;
  try {
    await updateDoc(doc(db, 'stores', storeId, 'customers', customerId), {
      name: clampText(input.name, SCHEMA_LIMITS.CUSTOMER_NAME_MAX) || 'Customer',
      phone: clampText(input.phone, SCHEMA_LIMITS.CUSTOMER_PHONE_MAX),
      email: clampText(input.email, SCHEMA_LIMITS.CUSTOMER_EMAIL_MAX),
      notes: clampText(input.notes, SCHEMA_LIMITS.CUSTOMER_NOTES_MAX),
      pointsBalance: Math.min(100000000, Math.max(0, Math.round(input.pointsBalance))),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteCustomer(storeId: string, customerId: string): Promise<void> {
  const path = `stores/${storeId}/customers/${customerId}`;
  try {
    await deleteDoc(doc(db, 'stores', storeId, 'customers', customerId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function fetchCustomerOrders(
  storeId: string,
  customerId: string,
  maxLimit = 50,
): Promise<Order[]> {
  const path = `stores/${storeId}/orders`;
  try {
    const q = query(
      collection(db, path),
      where('customerId', '==', customerId),
      limit(maxLimit),
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<Order, 'id'>) }))
      .sort((a, b) => {
        const aMs = a.createdAt ? a.createdAt.toDate().getTime() : 0;
        const bMs = b.createdAt ? b.createdAt.toDate().getTime() : 0;
        return bMs - aMs;
      });
  } catch (error) {
    if (isOfflineNetworkError(error)) return [];
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function parkRegisterCart(
  storeId: string,
  input: {
    label: string;
    cashierUid: string;
    cashierName: string;
    items: CartItem[];
    discountType: DiscountType;
    discountValue: number;
    taxExempt: boolean;
    orderNote: string;
    customerId: string | null;
    customerName: string;
  },
): Promise<string> {
  const ref = doc(collection(db, 'stores', storeId, 'parkedCarts'));
  const path = `stores/${storeId}/parkedCarts/${ref.id}`;
  try {
    await setDoc(ref, {
      label: clampText(input.label, SCHEMA_LIMITS.PARKED_LABEL_MAX) || 'Held Order',
      cashierUid: input.cashierUid,
      cashierName: clampText(input.cashierName, SCHEMA_LIMITS.CASHIER_NAME_MAX) || 'Cashier',
      items: input.items.slice(0, SCHEMA_LIMITS.ORDER_ITEMS_MAX),
      discountType: input.discountType,
      discountValue: Math.max(0, Number(input.discountValue) || 0),
      taxExempt: Boolean(input.taxExempt),
      orderNote: clampText(input.orderNote, SCHEMA_LIMITS.ORDER_NOTE_MAX),
      customerId: input.customerId || null,
      customerName: clampText(input.customerName || '', SCHEMA_LIMITS.CUSTOMER_NAME_MAX),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return ref.id;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteParkedCart(storeId: string, cartId: string): Promise<void> {
  const path = `stores/${storeId}/parkedCarts/${cartId}`;
  try {
    await deleteDoc(doc(db, 'stores', storeId, 'parkedCarts', cartId));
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
      cashRefundedCents: 0,
      paidInCents: 0,
      paidOutCents: 0,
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

export async function recordShiftCashEvent(
  storeId: string,
  shiftId: string,
  input: {
    type: CashEventType;
    amountCents: number;
    reason: string;
    staffUid: string;
    staffName: string;
  },
): Promise<void> {
  const shiftRef = doc(db, 'stores', storeId, 'shifts', shiftId);
  const eventRef = doc(collection(db, 'stores', storeId, 'shifts', shiftId, 'cashEvents'));
  const eventPath = `stores/${storeId}/shifts/${shiftId}/cashEvents/${eventRef.id}`;
  const cleanAmount = Math.min(100000000, Math.max(1, Math.round(input.amountCents)));
  const cleanReason = clampText(input.reason, SCHEMA_LIMITS.CASH_EVENT_REASON_MAX);
  if (!cleanReason) {
    throw new Error('Please enter a reason for this drawer adjustment.');
  }

  try {
    await runTransaction(db, async (tx) => {
      const shiftSnap = await tx.get(shiftRef);
      if (!shiftSnap.exists()) {
        throw new Error('Active shift not found.');
      }
      const shiftData = shiftSnap.data() as Omit<Shift, 'id'>;
      if (shiftData.status !== 'open') {
        throw new Error('Cannot log cash drops on a closed shift.');
      }

      if (input.type === 'paid_out' && cleanAmount > shiftData.expectedCashCents) {
        throw new Error('Paid-out amount exceeds expected cash currently in the drawer.');
      }

      const nextPaidIn = (shiftData.paidInCents ?? 0) + (input.type === 'paid_in' ? cleanAmount : 0);
      const nextPaidOut =
        (shiftData.paidOutCents ?? 0) + (input.type === 'paid_out' ? cleanAmount : 0);
      const nextExpectedCash =
        input.type === 'paid_in'
          ? shiftData.expectedCashCents + cleanAmount
          : Math.max(0, shiftData.expectedCashCents - cleanAmount);

      tx.set(eventRef, {
        type: input.type,
        amountCents: cleanAmount,
        reason: cleanReason,
        staffUid: input.staffUid,
        staffName: clampText(input.staffName, SCHEMA_LIMITS.CASHIER_NAME_MAX) || 'Staff',
        createdAt: serverTimestamp(),
      });

      tx.update(shiftRef, {
        paidInCents: nextPaidIn,
        paidOutCents: nextPaidOut,
        expectedCashCents: nextExpectedCash,
        updatedAt: serverTimestamp(),
      });
    });
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('drawer') ||
        error.message.includes('closed shift') ||
        error.message.includes('not found') ||
        error.message.includes('reason'))
    ) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, eventPath);
  }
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
  const customerRef = payload.customerId
    ? doc(db, 'stores', storeId, 'customers', payload.customerId)
    : null;
  const receiptNumber = generateReceiptNumber();

  const orderItems = buildOrderItemsFromCart(payload.items);
  const netCashSalesAdded = Math.max(0, payload.totalCents - payload.cardPaidCents);
  const cardSalesAdded = Math.max(0, payload.cardPaidCents);
  const pointsEarned = Math.max(0, Math.round(payload.loyaltyPointsEarned ?? 0));
  const pointsRedeemed = Math.max(0, Math.round(payload.loyaltyPointsRedeemed ?? 0));
  const loyaltyDiscountCents = Math.max(0, Math.round(payload.loyaltyDiscountCents ?? 0));

  try {
    let resolvedCustomerId: string | null = payload.customerId ?? null;
    let resolvedCustomerName = clampText(
      payload.customerName || '',
      SCHEMA_LIMITS.CUSTOMER_NAME_MAX,
    );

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

      // 2. Read optional customer
      let customerData: Omit<Customer, 'id'> | null = null;
      if (customerRef) {
        const custSnap = await tx.get(customerRef);
        if (!custSnap.exists()) {
          throw new Error('Selected customer profile no longer exists.');
        }
        customerData = custSnap.data() as Omit<Customer, 'id'>;
        if (pointsRedeemed > customerData.pointsBalance) {
          throw new Error(
            `Customer only has ${customerData.pointsBalance} pts available to redeem.`,
          );
        }
        resolvedCustomerName = customerData.name;
      }

      // 3. Read unique products in cart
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

      // 4. Perform atomic writes
      for (const upd of productUpdates) {
        tx.update(upd.ref, {
          stockQty: upd.newStockQty,
          updatedAt: serverTimestamp(),
        });
      }

      if (customerRef && customerData) {
        const nextPoints = Math.min(
          100000000,
          Math.max(0, customerData.pointsBalance - pointsRedeemed + pointsEarned),
        );
        tx.update(customerRef, {
          pointsBalance: nextPoints,
          lifetimeSpendCents: Math.min(
            1000000000,
            customerData.lifetimeSpendCents + Math.max(0, Math.round(payload.totalCents)),
          ),
          visitCount: Math.min(1000000, customerData.visitCount + 1),
          lastOrderAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        resolvedCustomerId = null;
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
        customerId: resolvedCustomerId,
        customerName: resolvedCustomerName,
        loyaltyPointsEarned: pointsEarned,
        loyaltyPointsRedeemed: pointsRedeemed,
        loyaltyDiscountCents,
        refundedCents: 0,
        refundedCashCents: 0,
        refundedCardCents: 0,
        refundEvents: [],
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
      customerId: resolvedCustomerId,
      customerName: resolvedCustomerName,
      loyaltyPointsEarned: pointsEarned,
      loyaltyPointsRedeemed: pointsRedeemed,
      loyaltyDiscountCents,
      refundedCents: 0,
      refundedCashCents: 0,
      refundedCardCents: 0,
      refundEvents: [],
    };
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.startsWith('Insufficient stock') ||
        error.message.includes('shift') ||
        error.message.includes('Customer') ||
        error.message.includes('customer'))
    ) {
      throw error;
    }
    if (isOfflineNetworkError(error)) {
      throw new Error('OFFLINE_NETWORK_ERROR');
    }
    handleFirestoreError(error, OperationType.WRITE, ordersPath);
  }
}

export function isOfflineNetworkError(error: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;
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

  const orderItems = buildOrderItemsFromCart(payload.items);
  const netCashSalesAdded = Math.max(0, payload.totalCents - payload.cardPaidCents);
  const cardSalesAdded = Math.max(0, payload.cardPaidCents);
  const pointsEarned = Math.max(0, Math.round(payload.loyaltyPointsEarned ?? 0));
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

      const customerRef = payload.customerId
        ? doc(db, 'stores', storeId, 'customers', payload.customerId)
        : null;
      let customerData: Omit<Customer, 'id'> | null = null;
      if (customerRef) {
        const custSnap = await tx.get(customerRef);
        if (custSnap.exists()) {
          customerData = custSnap.data() as Omit<Customer, 'id'>;
        }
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
          const delta = computeSyncStockDelta({
            serverStockQty: pData.stockQty,
            trackInventory: pData.trackInventory,
            requestedQty: info.qty,
            offlineId: queuedOrder.offlineId,
            receiptNumber: queuedOrder.receiptNumber,
            productId,
            sku: pData.sku || info.sku,
            name: pData.name || info.name,
          });
          if (delta.shortfall) {
            shortfalls.push(delta.shortfall);
          }
          if (pData.trackInventory) {
            productUpdates.push({
              ref: productRef,
              newStockQty: delta.newStockQty,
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

      const activeCustomerId = customerData ? payload.customerId || null : null;
      const activeCustomerName = customerData
        ? customerData.name
        : clampText(payload.customerName || '', SCHEMA_LIMITS.CUSTOMER_NAME_MAX);

      if (customerRef && customerData) {
        tx.update(customerRef, {
          pointsBalance: Math.min(100000000, customerData.pointsBalance + pointsEarned),
          lifetimeSpendCents: Math.min(
            1000000000,
            customerData.lifetimeSpendCents + Math.max(0, Math.round(payload.totalCents)),
          ),
          visitCount: Math.min(1000000, customerData.visitCount + 1),
          lastOrderAt: serverTimestamp(),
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
        customerId: activeCustomerId,
        customerName: activeCustomerName,
        loyaltyPointsEarned: pointsEarned,
        loyaltyPointsRedeemed: 0,
        loyaltyDiscountCents: 0,
        refundedCents: 0,
        refundedCashCents: 0,
        refundedCardCents: 0,
        refundEvents: [],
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

export async function processPartialRefundTransaction(
  storeId: string,
  orderId: string,
  activeOpenShiftId: string | null,
  params: {
    staffUid: string;
    staffName: string;
    returnQtyByIndex: Record<number, number>;
    reason: string;
    restockInventory: boolean;
    includeTip: boolean;
  },
): Promise<void> {
  const orderPath = `stores/${storeId}/orders/${orderId}`;
  const orderRef = doc(db, 'stores', storeId, 'orders', orderId);

  try {
    await runTransaction(db, async (tx) => {
      const orderSnap = await tx.get(orderRef);
      if (!orderSnap.exists()) {
        throw new Error('Order no longer exists.');
      }
      const orderData = orderSnap.data() as Omit<Order, 'id'>;
      if (orderData.status === 'refunded') {
        throw new Error('This order has already been fully refunded.');
      }

      const breakdown = computePartialRefundBreakdown({
        order: orderData,
        returnQtyByIndex: params.returnQtyByIndex,
        includeTip: params.includeTip,
      });
      if (breakdown.selectedCount === 0) {
        throw new Error('Select at least one item quantity to refund.');
      }

      const origShiftRef = doc(db, 'stores', storeId, 'shifts', orderData.shiftId);
      const origShiftSnap = await tx.get(origShiftRef);

      const activeShiftRef =
        activeOpenShiftId && activeOpenShiftId !== orderData.shiftId
          ? doc(db, 'stores', storeId, 'shifts', activeOpenShiftId)
          : null;
      const activeShiftSnap = activeShiftRef ? await tx.get(activeShiftRef) : null;

      const customerRef = orderData.customerId
        ? doc(db, 'stores', storeId, 'customers', orderData.customerId)
        : null;
      const customerSnap = customerRef ? await tx.get(customerRef) : null;

      // Read products to restock before any writes
      const stockRestores: Array<{ ref: ReturnType<typeof doc>; newStockQty: number }> = [];
      if (params.restockInventory) {
        const qtyByProductId = new Map<string, number>();
        for (const item of breakdown.itemsToReturn) {
          qtyByProductId.set(item.productId, (qtyByProductId.get(item.productId) || 0) + item.qty);
        }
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
      }

      // Apply all writes
      for (const restore of stockRestores) {
        tx.update(restore.ref, {
          stockQty: restore.newStockQty,
          updatedAt: serverTimestamp(),
        });
      }

      const updatedItems: OrderItem[] = orderData.items.map((item, idx) => {
        const prevRet = Math.max(0, item.returnedQty ?? 0);
        const addedRet = Math.min(
          Math.max(0, item.qty - prevRet),
          Math.max(0, Math.round(params.returnQtyByIndex[idx] ?? 0)),
        );
        return {
          ...item,
          returnedQty: prevRet + addedRet,
        };
      });

      const refundEvent: RefundEvent = {
        id: `ref_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        createdAtMs: Date.now(),
        staffUid: params.staffUid,
        staffName: clampText(params.staffName, SCHEMA_LIMITS.CASHIER_NAME_MAX) || 'Manager',
        reason: clampText(params.reason, SCHEMA_LIMITS.REFUND_REASON_MAX) || 'Customer return',
        restocked: params.restockInventory,
        refundedCents: breakdown.totalRefundCents,
        refundedCashCents: breakdown.refundCashCents,
        refundedCardCents: breakdown.refundCardCents,
        pointsClawedBack: breakdown.pointsClawedBack,
        items: breakdown.itemsToReturn,
      };

      const nextRefundEvents = [...(orderData.refundEvents ?? []), refundEvent].slice(
        -SCHEMA_LIMITS.REFUND_EVENTS_MAX,
      );

      tx.update(orderRef, {
        status: breakdown.nextStatus,
        items: updatedItems,
        refundedCents: (orderData.refundedCents ?? 0) + breakdown.totalRefundCents,
        refundedCashCents: (orderData.refundedCashCents ?? 0) + breakdown.refundCashCents,
        refundedCardCents: (orderData.refundedCardCents ?? 0) + breakdown.refundCardCents,
        refundEvents: nextRefundEvents,
        updatedAt: serverTimestamp(),
      });

      if (origShiftSnap.exists() && (origShiftSnap.data() as Omit<Shift, 'id'>).status === 'open') {
        const origShiftData = origShiftSnap.data() as Omit<Shift, 'id'>;
        tx.update(origShiftRef, {
          refundedCents: origShiftData.refundedCents + breakdown.totalRefundCents,
          cashRefundedCents: (origShiftData.cashRefundedCents ?? 0) + breakdown.refundCashCents,
          expectedCashCents: Math.max(0, origShiftData.expectedCashCents - breakdown.refundCashCents),
          updatedAt: serverTimestamp(),
        });
      } else if (activeShiftRef && activeShiftSnap?.exists()) {
        const activeShiftData = activeShiftSnap.data() as Omit<Shift, 'id'>;
        if (activeShiftData.status === 'open') {
          tx.update(activeShiftRef, {
            refundedCents: activeShiftData.refundedCents + breakdown.totalRefundCents,
            cashRefundedCents: (activeShiftData.cashRefundedCents ?? 0) + breakdown.refundCashCents,
            expectedCashCents: Math.max(
              0,
              activeShiftData.expectedCashCents - breakdown.refundCashCents,
            ),
            updatedAt: serverTimestamp(),
          });
        }
      }

      if (customerRef && customerSnap?.exists()) {
        const custData = customerSnap.data() as Omit<Customer, 'id'>;
        tx.update(customerRef, {
          pointsBalance: Math.max(0, custData.pointsBalance - breakdown.pointsClawedBack),
          lifetimeSpendCents: Math.max(0, custData.lifetimeSpendCents - breakdown.totalRefundCents),
          visitCount: custData.visitCount,
          lastOrderAt: custData.lastOrderAt ?? null,
          updatedAt: serverTimestamp(),
        });
      }
    });
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('fully refunded') ||
        error.message.includes('no longer exists') ||
        error.message.includes('Select at least one'))
    ) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, orderPath);
  }
}

export interface PaginatedOrdersResult {
  orders: Order[];
  lastDoc: QueryDocumentSnapshot<DocumentData> | null;
  hasMore: boolean;
}

export async function fetchOrdersPage(
  storeId: string,
  cursorDoc: QueryDocumentSnapshot<DocumentData> | null,
  pageSize = 100,
): Promise<PaginatedOrdersResult> {
  const path = `stores/${storeId}/orders`;
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return { orders: [], lastDoc: null, hasMore: false };
  }
  try {
    const q = cursorDoc
      ? query(
          collection(db, path),
          orderBy('createdAt', 'desc'),
          startAfter(cursorDoc),
          limit(pageSize + 1),
        )
      : query(collection(db, path), orderBy('createdAt', 'desc'), limit(pageSize + 1));

    const snap = await getDocs(q);
    const hasMore = snap.docs.length > pageSize;
    const pageDocs = snap.docs.slice(0, pageSize);
    return {
      orders: pageDocs.map((d) => ({ id: d.id, ...(d.data() as Omit<Order, 'id'>) })),
      lastDoc: pageDocs.length > 0 ? pageDocs[pageDocs.length - 1] : null,
      hasMore,
    };
  } catch (error) {
    if (isOfflineNetworkError(error)) {
      return { orders: [], lastDoc: null, hasMore: false };
    }
    handleFirestoreError(error, OperationType.LIST, path);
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

export interface OrdersRangeResult {
  orders: Order[];
  truncated: boolean;
  fromOfflineFallback: boolean;
}

export type LoyaltyOrdersRangeResult = OrdersRangeResult;

export async function fetchOrdersInRange(
  storeId: string,
  startDate: Date,
  endDate: Date,
): Promise<OrdersRangeResult> {
  const startTs = Timestamp.fromDate(startDate);
  const endTs = Timestamp.fromDate(endDate);
  const ordersPath = `stores/${storeId}/orders`;

  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { orders: [], truncated: false, fromOfflineFallback: true };
  }

  try {
    const ordersQ = query(
      collection(db, ordersPath),
      where('createdAt', '>=', startTs),
      where('createdAt', '<=', endTs),
      orderBy('createdAt', 'desc'),
      limit(ANALYTICS_ORDERS_EXPORT_LIMIT + 1),
    );
    const snap = await getDocs(ordersQ);
    const truncated = snap.docs.length > ANALYTICS_ORDERS_EXPORT_LIMIT;
    const orders = snap.docs
      .slice(0, ANALYTICS_ORDERS_EXPORT_LIMIT)
      .map((d) => ({ id: d.id, ...(d.data() as Omit<Order, 'id'>) }));

    return { orders, truncated, fromOfflineFallback: false };
  } catch (error) {
    if (isOfflineNetworkError(error)) {
      return { orders: [], truncated: false, fromOfflineFallback: true };
    }
    handleFirestoreError(error, OperationType.LIST, ordersPath);
  }
}

export const fetchLoyaltyOrdersRange = fetchOrdersInRange;

const FIRESTORE_BATCH_CHUNK_SIZE = 400;

export interface BulkCatalogImportResult {
  createdCount: number;
  updatedCount: number;
  skippedCount: number;
  failedRows: FailedCatalogImportRow[];
}

function buildSanitizedProductFields(row: ImportPreviewRow) {
  return {
    sku: clampText(row.data.sku, SCHEMA_LIMITS.PRODUCT_SKU_MAX),
    barcode: clampText(row.data.barcode, SCHEMA_LIMITS.PRODUCT_BARCODE_MAX),
    name: clampText(row.data.name, SCHEMA_LIMITS.PRODUCT_NAME_MAX) || 'Untitled Item',
    category: clampText(row.data.category, SCHEMA_LIMITS.PRODUCT_CATEGORY_MAX) || 'General',
    priceCents: Math.min(100000000, Math.max(0, Math.round(row.data.priceCents))),
    stockQty: Math.min(1000000, Math.max(0, Math.round(row.data.stockQty))),
    lowStockThreshold: Math.min(100000, Math.max(0, Math.round(row.data.lowStockThreshold))),
    trackInventory: Boolean(row.data.trackInventory),
    active: Boolean(row.data.active),
  };
}

function toFailedImportRow(row: ImportPreviewRow, errorMsg: string): FailedCatalogImportRow {
  const fields = buildSanitizedProductFields(row);
  return {
    rowNumber: row.rowNumber,
    action: row.action === 'update' ? 'update' : 'create',
    sku: fields.sku,
    barcode: fields.barcode,
    name: fields.name,
    category: fields.category,
    priceCents: fields.priceCents,
    stockQty: fields.stockQty,
    lowStockThreshold: fields.lowStockThreshold,
    trackInventory: fields.trackInventory,
    active: fields.active,
    error: errorMsg || 'Batch write failed',
  };
}

function recordStructuredFirestoreFailure(
  error: unknown,
  opType: OperationType,
  path: string,
): string {
  const rawMessage = error instanceof Error ? error.message : String(error);
  try {
    handleFirestoreError(error, opType, path);
  } catch {
    // handleFirestoreError logs full FirestoreErrorInfo JSON diagnostics before throwing
  }
  return rawMessage || 'Firestore write failed';
}

export async function importCatalogBatch(
  storeId: string,
  previewRows: ImportPreviewRow[],
  onProgress?: (done: number, total: number) => void,
): Promise<BulkCatalogImportResult> {
  const collectionPath = `stores/${storeId}/products`;
  const actionable = previewRows.filter((r) => r.action === 'create' || r.action === 'update');
  const skippedCount = previewRows.filter((r) => r.action === 'skip').length;
  let createdCount = 0;
  let updatedCount = 0;
  const failedRows: FailedCatalogImportRow[] = [];

  if (actionable.length === 0) {
    return { createdCount: 0, updatedCount: 0, skippedCount, failedRows };
  }

  let processed = 0;
  for (let i = 0; i < actionable.length; i += FIRESTORE_BATCH_CHUNK_SIZE) {
    const chunk = actionable.slice(i, i + FIRESTORE_BATCH_CHUNK_SIZE);
    const batch = writeBatch(db);
    let chunkUpdates = 0;
    let chunkCreates = 0;

    for (const row of chunk) {
      const sanitized = buildSanitizedProductFields(row);

      if (row.action === 'update' && row.existingProductId) {
        const ref = doc(db, 'stores', storeId, 'products', row.existingProductId);
        batch.update(ref, {
          ...sanitized,
          updatedAt: serverTimestamp(),
        });
        chunkUpdates += 1;
      } else {
        const ref = doc(collection(db, 'stores', storeId, 'products'));
        batch.set(ref, {
          ...sanitized,
          imageUrl: '',
          modifierGroups: [],
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        chunkCreates += 1;
      }
    }

    try {
      await batch.commit();
      createdCount += chunkCreates;
      updatedCount += chunkUpdates;
      processed += chunk.length;
      onProgress?.(processed, actionable.length);
    } catch (chunkError) {
      // If chunk has only 1 row, capture error directly without a redundant write attempt
      if (chunk.length === 1) {
        const row = chunk[0];
        const rowPath =
          row.action === 'update' && row.existingProductId
            ? `${collectionPath}/${row.existingProductId}`
            : collectionPath;
        const rowOp =
          row.action === 'update' && row.existingProductId
            ? OperationType.UPDATE
            : OperationType.CREATE;
        const errMsg = recordStructuredFirestoreFailure(chunkError, rowOp, rowPath);
        failedRows.push(toFailedImportRow(row, errMsg));
        processed += 1;
        onProgress?.(processed, actionable.length);
        continue;
      }

      // Isolate failing rows individually so valid rows in the same chunk still commit
      for (let idx = 0; idx < chunk.length; idx += 1) {
        const row = chunk[idx];
        const sanitized = buildSanitizedProductFields(row);
        const isUpdate = row.action === 'update' && Boolean(row.existingProductId);
        const rowPath = isUpdate
          ? `${collectionPath}/${row.existingProductId}`
          : collectionPath;
        const rowOp = isUpdate ? OperationType.UPDATE : OperationType.CREATE;

        try {
          if (isUpdate && row.existingProductId) {
            await updateDoc(doc(db, 'stores', storeId, 'products', row.existingProductId), {
              ...sanitized,
              updatedAt: serverTimestamp(),
            });
            updatedCount += 1;
          } else {
            const ref = doc(collection(db, 'stores', storeId, 'products'));
            await setDoc(ref, {
              ...sanitized,
              imageUrl: '',
              modifierGroups: [],
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
            createdCount += 1;
          }
          processed += 1;
          onProgress?.(processed, actionable.length);
        } catch (rowError) {
          const errMsg = recordStructuredFirestoreFailure(rowError, rowOp, rowPath);
          failedRows.push(toFailedImportRow(row, errMsg));
          processed += 1;
          onProgress?.(processed, actionable.length);

          if (isOfflineNetworkError(rowError)) {
            for (let rem = idx + 1; rem < chunk.length; rem += 1) {
              failedRows.push(
                toFailedImportRow(chunk[rem], 'Network unavailable — upload interrupted'),
              );
              processed += 1;
            }
            onProgress?.(processed, actionable.length);
            break;
          }
        }
      }
    }
  }

  return { createdCount, updatedCount, skippedCount, failedRows };
}

export interface StocktakeAdjustmentInput {
  productId: string;
  newStockQty: number;
  previousQty?: number;
  sku?: string;
  productName?: string;
}

export interface StocktakeAuditInput {
  reasonCode: StockAdjustmentReason;
  note?: string;
  staffUid: string;
  staffName: string;
}

export async function applyBulkStocktake(
  storeId: string,
  adjustments: StocktakeAdjustmentInput[],
  onProgress?: (done: number, total: number) => void,
  audit?: StocktakeAuditInput,
): Promise<number> {
  const path = `stores/${storeId}/products`;
  if (adjustments.length === 0) return 0;

  // Each item with an audit log writes 2 ops (product update + adjustment create); keep batches <= 400 ops
  const chunkSize = audit ? 200 : FIRESTORE_BATCH_CHUNK_SIZE;

  try {
    let processed = 0;
    for (let i = 0; i < adjustments.length; i += chunkSize) {
      const chunk = adjustments.slice(i, i + chunkSize);
      const batch = writeBatch(db);
      for (const adj of chunk) {
        const clampedNew = Math.min(1000000, Math.max(0, Math.round(adj.newStockQty)));
        const ref = doc(db, 'stores', storeId, 'products', adj.productId);
        batch.update(ref, {
          stockQty: clampedNew,
          updatedAt: serverTimestamp(),
        });

        if (audit && adj.previousQty !== undefined && audit.staffUid) {
          const prevQty = Math.min(1000000, Math.max(0, Math.round(adj.previousQty)));
          const deltaQty = clampedNew - prevQty;
          if (deltaQty !== 0) {
            const adjRef = doc(collection(db, 'stores', storeId, 'stockAdjustments'));
            batch.set(adjRef, {
              productId: adj.productId,
              sku: clampText(adj.sku || '', SCHEMA_LIMITS.PRODUCT_SKU_MAX) || 'SKU',
              productName:
                clampText(adj.productName || '', SCHEMA_LIMITS.PRODUCT_NAME_MAX) || 'Item',
              previousQty: prevQty,
              newQty: clampedNew,
              deltaQty,
              reasonCode: audit.reasonCode,
              note: clampText(audit.note || '', SCHEMA_LIMITS.ADJUSTMENT_NOTE_MAX),
              source: 'stocktake',
              staffUid: audit.staffUid,
              staffName:
                clampText(audit.staffName || '', SCHEMA_LIMITS.CASHIER_NAME_MAX) || 'Manager',
              createdAt: serverTimestamp(),
            });
          }
        }
      }
      await batch.commit();
      processed += chunk.length;
      onProgress?.(processed, adjustments.length);
    }
    return processed;
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export interface PaginatedStockAdjustmentsResult {
  adjustments: StockAdjustment[];
  lastDoc: QueryDocumentSnapshot<DocumentData> | null;
  hasMore: boolean;
  fromOfflineFallback: boolean;
}

export async function fetchStockAdjustmentsPage(
  storeId: string,
  cursorDoc: QueryDocumentSnapshot<DocumentData> | null,
  pageSize = 100,
): Promise<PaginatedStockAdjustmentsResult> {
  const path = `stores/${storeId}/stockAdjustments`;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { adjustments: [], lastDoc: null, hasMore: false, fromOfflineFallback: true };
  }
  try {
    const q = cursorDoc
      ? query(
          collection(db, path),
          orderBy('createdAt', 'desc'),
          startAfter(cursorDoc),
          limit(pageSize + 1),
        )
      : query(collection(db, path), orderBy('createdAt', 'desc'), limit(pageSize + 1));

    const snap = await getDocs(q);
    const hasMore = snap.docs.length > pageSize;
    const pageDocs = snap.docs.slice(0, pageSize);
    return {
      adjustments: pageDocs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<StockAdjustment, 'id'>),
      })),
      lastDoc: pageDocs.length > 0 ? pageDocs[pageDocs.length - 1] : null,
      hasMore,
      fromOfflineFallback: false,
    };
  } catch (error) {
    if (isOfflineNetworkError(error)) {
      return { adjustments: [], lastDoc: null, hasMore: false, fromOfflineFallback: true };
    }
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export interface PaginatedStoreActivityAuditResult {
  entries: StoreActivityAuditEntry[];
  lastDoc: QueryDocumentSnapshot<DocumentData> | null;
  hasMore: boolean;
  fromOfflineFallback: boolean;
}

export async function fetchStoreActivityAuditPage(
  storeId: string,
  cursorDoc: QueryDocumentSnapshot<DocumentData> | null,
  pageSize = 50,
): Promise<PaginatedStoreActivityAuditResult> {
  const path = `stores/${storeId}/activityAudit`;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { entries: [], lastDoc: null, hasMore: false, fromOfflineFallback: true };
  }
  try {
    const q = cursorDoc
      ? query(
          collection(db, path),
          orderBy('createdAt', 'desc'),
          startAfter(cursorDoc),
          limit(pageSize + 1),
        )
      : query(collection(db, path), orderBy('createdAt', 'desc'), limit(pageSize + 1));

    const snap = await getDocs(q);
    const hasMore = snap.docs.length > pageSize;
    const pageDocs = snap.docs.slice(0, pageSize);
    return {
      entries: pageDocs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<StoreActivityAuditEntry, 'id'>),
      })),
      lastDoc: pageDocs.length > 0 ? pageDocs[pageDocs.length - 1] : null,
      hasMore,
      fromOfflineFallback: false,
    };
  } catch (error) {
    if (isOfflineNetworkError(error)) {
      return { entries: [], lastDoc: null, hasMore: false, fromOfflineFallback: true };
    }
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export interface SaveSupplierInput {
  name: string;
  contactName: string;
  email: string;
  phone: string;
  leadTimeDays: number;
  paymentTerms: string;
  notes: string;
  active: boolean;
}

export async function fetchSuppliers(
  storeId: string,
  maxItems = 150,
): Promise<{ suppliers: Supplier[]; fromOfflineFallback: boolean }> {
  const path = `stores/${storeId}/suppliers`;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { suppliers: [], fromOfflineFallback: true };
  }
  try {
    const q = query(collection(db, path), orderBy('name'), limit(maxItems));
    const snap = await getDocs(q);
    return {
      suppliers: snap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<Supplier, 'id'>),
      })),
      fromOfflineFallback: false,
    };
  } catch (error) {
    if (isOfflineNetworkError(error)) {
      return { suppliers: [], fromOfflineFallback: true };
    }
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function saveSupplier(
  storeId: string,
  supplierId: string | null,
  input: SaveSupplierInput,
  staffUid: string,
): Promise<Supplier> {
  const cleanName = clampText(input.name, SCHEMA_LIMITS.SUPPLIER_NAME_MAX);
  if (!cleanName) {
    throw new Error('Supplier name is required.');
  }

  const sanitized = {
    name: cleanName,
    contactName: clampText(input.contactName || '', SCHEMA_LIMITS.SUPPLIER_CONTACT_MAX),
    email: clampText(input.email || '', SCHEMA_LIMITS.SUPPLIER_EMAIL_MAX),
    phone: clampText(input.phone || '', SCHEMA_LIMITS.SUPPLIER_PHONE_MAX),
    leadTimeDays: Math.min(365, Math.max(0, Math.round(Number(input.leadTimeDays) || 0))),
    paymentTerms: clampText(input.paymentTerms || '', SCHEMA_LIMITS.SUPPLIER_TERMS_MAX),
    notes: clampText(input.notes || '', SCHEMA_LIMITS.SUPPLIER_NOTES_MAX),
    active: Boolean(input.active),
  };

  if (supplierId) {
    const path = `stores/${storeId}/suppliers/${supplierId}`;
    try {
      await updateDoc(doc(db, path), {
        ...sanitized,
        updatedAt: serverTimestamp(),
      });
      return {
        id: supplierId,
        ...sanitized,
        createdByUid: staffUid,
        updatedAt: Timestamp.now(),
      };
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  } else {
    const ref = doc(collection(db, 'stores', storeId, 'suppliers'));
    const path = `stores/${storeId}/suppliers/${ref.id}`;
    try {
      await setDoc(ref, {
        ...sanitized,
        createdByUid: staffUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      return {
        id: ref.id,
        ...sanitized,
        createdByUid: staffUid,
        createdAt: Timestamp.now(),
        updatedAt: Timestamp.now(),
      };
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
    }
  }
}

export async function setSupplierActive(
  storeId: string,
  supplierId: string,
  active: boolean,
): Promise<void> {
  const path = `stores/${storeId}/suppliers/${supplierId}`;
  try {
    await updateDoc(doc(db, path), {
      active: Boolean(active),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteSupplier(storeId: string, supplierId: string): Promise<void> {
  const path = `stores/${storeId}/suppliers/${supplierId}`;
  try {
    await deleteDoc(doc(db, path));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function fetchPurchaseOrders(
  storeId: string,
  maxItems = 100,
): Promise<{ purchaseOrders: PurchaseOrder[]; fromOfflineFallback: boolean }> {
  const path = `stores/${storeId}/purchaseOrders`;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { purchaseOrders: [], fromOfflineFallback: true };
  }
  try {
    const q = query(
      collection(db, path),
      orderBy('createdAt', 'desc'),
      limit(maxItems),
    );
    const snap = await getDocs(q);
    return {
      purchaseOrders: snap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<PurchaseOrder, 'id'>),
      })),
      fromOfflineFallback: false,
    };
  } catch (error) {
    if (isOfflineNetworkError(error)) {
      return { purchaseOrders: [], fromOfflineFallback: true };
    }
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export interface CreatePurchaseOrderInput {
  supplierId?: string | null;
  vendorName: string;
  notes?: string;
  poNumber?: string;
  items: Array<{
    productId: string;
    sku: string;
    barcode?: string;
    productName: string;
    orderedQty: number;
    unitCostCents?: number;
  }>;
  staffUid: string;
  staffName: string;
}

export async function createPurchaseOrder(
  storeId: string,
  input: CreatePurchaseOrderInput,
): Promise<PurchaseOrder> {
  const path = `stores/${storeId}/purchaseOrders`;
  const vendorName = clampText(input.vendorName, SCHEMA_LIMITS.PO_VENDOR_MAX);
  if (!vendorName) {
    throw new Error('Enter a vendor name for the purchase order.');
  }

  const sanitizedItems: PurchaseOrderItem[] = input.items
    .filter((item) => item.productId && Math.round(item.orderedQty) > 0)
    .slice(0, SCHEMA_LIMITS.PO_ITEMS_MAX)
    .map((item) => ({
      productId: item.productId,
      sku: clampText(item.sku, SCHEMA_LIMITS.PRODUCT_SKU_MAX) || 'SKU',
      productName: clampText(item.productName, SCHEMA_LIMITS.PRODUCT_NAME_MAX) || 'Item',
      orderedQty: Math.min(100000, Math.max(1, Math.round(item.orderedQty))),
      receivedQty: 0,
      ...(item.barcode ? { barcode: clampText(item.barcode, SCHEMA_LIMITS.PRODUCT_BARCODE_MAX) } : {}),
      ...(item.unitCostCents !== undefined && item.unitCostCents >= 0
        ? { unitCostCents: Math.min(100000000, Math.round(item.unitCostCents)) }
        : {}),
    }));

  if (sanitizedItems.length === 0) {
    throw new Error('Add at least one SKU with an ordered quantity.');
  }

  const poRef = doc(collection(db, path));
  const poNumber =
    clampText(input.poNumber || '', SCHEMA_LIMITS.PO_NUMBER_MAX) || generatePurchaseOrderNumber();
  const cleanSupplierId = input.supplierId?.trim() || null;

  const payload = {
    poNumber,
    ...(cleanSupplierId ? { supplierId: cleanSupplierId } : {}),
    vendorName,
    status: 'ordered' as const,
    notes: clampText(input.notes || '', SCHEMA_LIMITS.PO_NOTES_MAX),
    items: sanitizedItems,
    receivedEvents: [] as PurchaseOrderReceiptEvent[],
    createdByUid: input.staffUid,
    createdByName: clampText(input.staffName, SCHEMA_LIMITS.CASHIER_NAME_MAX) || 'Staff',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  try {
    await setDoc(poRef, payload);
    return {
      id: poRef.id,
      ...payload,
      createdAt: Timestamp.now(),
      updatedAt: Timestamp.now(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `${path}/${poRef.id}`);
  }
}

export async function cancelPurchaseOrder(
  storeId: string,
  poId: string,
): Promise<void> {
  const poPath = `stores/${storeId}/purchaseOrders/${poId}`;
  try {
    await updateDoc(doc(db, poPath), {
      status: 'cancelled',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, poPath);
  }
}

export interface CommitPurchaseOrderReceiptParams {
  po: PurchaseOrder;
  lines: ReceivingLineState[];
  products: Product[];
  staffUid: string;
  staffName: string;
  note?: string;
  markComplete?: boolean;
  syncCatalogCosts?: boolean;
}

export interface CommitPurchaseOrderReceiptResult {
  nextStatus: 'partial' | 'received';
  totalUnitsReceived: number;
  stockAdjustedCount: number;
  updatedItems: PurchaseOrderItem[];
  receivedEvent: PurchaseOrderReceiptEvent;
}

const PO_TX_CHUNK_SIZE = 8;

export async function commitPurchaseOrderReceipt(
  storeId: string,
  params: CommitPurchaseOrderReceiptParams,
): Promise<CommitPurchaseOrderReceiptResult> {
  const poPath = `stores/${storeId}/purchaseOrders/${params.po.id}`;
  const poRef = doc(db, poPath);
  const productsById = new Map(params.products.map((p) => [p.id, p]));

  const plan = computeReceivingCommitPlan({
    lines: params.lines,
    productsById,
    markComplete: params.markComplete,
  });

  if (plan.totalUnitsReceived === 0 && !params.markComplete) {
    throw new Error('Scan or enter at least 1 received unit before committing.');
  }

  const staffName = clampText(params.staffName, SCHEMA_LIMITS.CASHIER_NAME_MAX) || 'Staff';
  const note = clampText(
    params.note || '',
    SCHEMA_LIMITS.ADJUSTMENT_NOTE_MAX,
  );
  const receiptEvent: PurchaseOrderReceiptEvent = {
    id: `por_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    receivedAtMs: Date.now(),
    staffUid: params.staffUid,
    staffName,
    totalUnitsReceived: plan.totalUnitsReceived,
    extraItemsAdded: plan.extraItemsAdded,
    note,
  };

  const syncCostMap = new Map<string, number>();
  if (params.syncCatalogCosts) {
    for (const entry of plan.productCostUpdates) {
      syncCostMap.set(entry.productId, entry.unitCostCents);
    }
  }

  try {
    if (plan.stockUpdates.length <= PO_TX_CHUNK_SIZE) {
      await runTransaction(db, async (tx) => {
        const poSnap = await tx.get(poRef);
        if (!poSnap.exists()) {
          throw new Error('This purchase order no longer exists.');
        }
        const livePo = poSnap.data() as Omit<PurchaseOrder, 'id'>;
        if (livePo.status !== 'ordered' && livePo.status !== 'partial') {
          throw new Error('Only open purchase orders can receive stock.');
        }

        const freshStockSnaps = await Promise.all(
          plan.stockUpdates.map(async (upd) => {
            const ref = doc(db, 'stores', storeId, 'products', upd.productId);
            const snap = await tx.get(ref);
            return { upd, ref, snap };
          }),
        );

        const nextEvents = [...(livePo.receivedEvents ?? []), receiptEvent].slice(
          -SCHEMA_LIMITS.PO_EVENTS_MAX,
        );

        tx.update(poRef, {
          status: plan.nextStatus,
          items: plan.updatedItems,
          receivedEvents: nextEvents,
          lastReceivedByUid: params.staffUid,
          lastReceivedByName: staffName,
          ...(plan.nextStatus === 'received' ? { receivedAt: serverTimestamp() } : {}),
          updatedAt: serverTimestamp(),
        });

        for (const { upd, ref, snap } of freshStockSnaps) {
          if (!snap.exists()) continue;
          const pData = snap.data() as Omit<Product, 'id'>;
          if (!pData.trackInventory) continue;
          const prevQty = Math.max(0, Math.round(pData.stockQty));
          const newQty = Math.min(1000000, prevQty + upd.deltaQty);
          const actualDelta = newQty - prevQty;
          if (actualDelta <= 0) continue;

          const syncedCost = syncCostMap.get(upd.productId);

          tx.update(ref, {
            stockQty: newQty,
            lastPoReceiptId: params.po.id,
            ...(syncedCost !== undefined ? { costCents: syncedCost } : {}),
            updatedAt: serverTimestamp(),
          });

          const adjRef = doc(collection(db, 'stores', storeId, 'stockAdjustments'));
          tx.set(adjRef, {
            productId: upd.productId,
            sku: clampText(upd.sku, SCHEMA_LIMITS.PRODUCT_SKU_MAX) || 'SKU',
            productName: clampText(upd.productName, SCHEMA_LIMITS.PRODUCT_NAME_MAX) || 'Item',
            previousQty: prevQty,
            newQty,
            deltaQty: actualDelta,
            reasonCode: 'restock',
            note:
              note ||
              clampText(
                `Received via ${params.po.poNumber} (${params.po.vendorName})`,
                SCHEMA_LIMITS.ADJUSTMENT_NOTE_MAX,
              ),
            source: 'purchase_order',
            purchaseOrderId: params.po.id,
            purchaseOrderNumber: clampText(params.po.poNumber, SCHEMA_LIMITS.PO_NUMBER_MAX),
            staffUid: params.staffUid,
            staffName,
            createdAt: serverTimestamp(),
          });
        }
      });
    } else {
      // Split across <= 8-product chunks to stay comfortably below Firestore's 20 rule-read limit per batch
      for (let i = 0; i < plan.stockUpdates.length; i += PO_TX_CHUNK_SIZE) {
        const chunk = plan.stockUpdates.slice(i, i + PO_TX_CHUNK_SIZE);
        const isFinalChunk = i + PO_TX_CHUNK_SIZE >= plan.stockUpdates.length;
        const batch = writeBatch(db);
        const nextEvents = [...(params.po.receivedEvents ?? []), receiptEvent].slice(
          -SCHEMA_LIMITS.PO_EVENTS_MAX,
        );

        batch.update(poRef, {
          status: isFinalChunk ? plan.nextStatus : 'partial',
          items: plan.updatedItems,
          receivedEvents: nextEvents,
          lastReceivedByUid: params.staffUid,
          lastReceivedByName: staffName,
          ...(isFinalChunk && plan.nextStatus === 'received'
            ? { receivedAt: serverTimestamp() }
            : {}),
          updatedAt: serverTimestamp(),
        });

        for (const upd of chunk) {
          const ref = doc(db, 'stores', storeId, 'products', upd.productId);
          const syncedCost = syncCostMap.get(upd.productId);
          batch.update(ref, {
            stockQty: upd.newQty,
            lastPoReceiptId: params.po.id,
            ...(syncedCost !== undefined ? { costCents: syncedCost } : {}),
            updatedAt: serverTimestamp(),
          });
          const adjRef = doc(collection(db, 'stores', storeId, 'stockAdjustments'));
          batch.set(adjRef, {
            productId: upd.productId,
            sku: clampText(upd.sku, SCHEMA_LIMITS.PRODUCT_SKU_MAX) || 'SKU',
            productName: clampText(upd.productName, SCHEMA_LIMITS.PRODUCT_NAME_MAX) || 'Item',
            previousQty: upd.previousQty,
            newQty: upd.newQty,
            deltaQty: upd.deltaQty,
            reasonCode: 'restock',
            note:
              note ||
              clampText(
                `Received via ${params.po.poNumber} (${params.po.vendorName})`,
                SCHEMA_LIMITS.ADJUSTMENT_NOTE_MAX,
              ),
            source: 'purchase_order',
            purchaseOrderId: params.po.id,
            purchaseOrderNumber: clampText(params.po.poNumber, SCHEMA_LIMITS.PO_NUMBER_MAX),
            staffUid: params.staffUid,
            staffName,
            createdAt: serverTimestamp(),
          });
        }

        await batch.commit();
      }
    }

    return {
      nextStatus: plan.nextStatus,
      totalUnitsReceived: plan.totalUnitsReceived,
      stockAdjustedCount: plan.stockUpdates.length,
      updatedItems: plan.updatedItems,
      receivedEvent: receiptEvent,
    };
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.includes('no longer exists') ||
        error.message.includes('Only open purchase orders'))
    ) {
      throw error;
    }
    handleFirestoreError(error, OperationType.WRITE, poPath);
  }
}
