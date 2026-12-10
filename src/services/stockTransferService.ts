import {
  collection,
  deleteDoc,
  doc,
  DocumentData,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  QueryDocumentSnapshot,
  runTransaction,
  serverTimestamp,
  setDoc,
  startAfter,
  Timestamp,
  updateDoc,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  MAIN_STORE_LOCATION_ID,
  generateTransferNumber,
  normalizeLocationsList,
  sanitizeLocationCode,
  sanitizeTransferItems,
} from '../lib/stockTransfers';
import {
  Product,
  SCHEMA_LIMITS,
  StockTransfer,
  StockTransferItem,
  StockTransferStockImpact,
  StoreLocation,
  StoreLocationKind,
} from '../types/pos';
import { isOfflineNetworkError } from './posService';

function clampText(value: string, max: number): string {
  return value.trim().slice(0, max);
}

export interface TransferActorContext {
  staffUid?: string;
  staffName: string;
}

export interface SaveStoreLocationInput {
  name: string;
  code: string;
  kind: StoreLocationKind;
  address: string;
}

export interface CreateStockTransferInput {
  fromLocation: StoreLocation;
  toLocation: StoreLocation;
  items: StockTransferItem[];
  notes: string;
  storeName: string;
  shipImmediately?: boolean;
  actor: TransferActorContext;
}

export interface PaginatedStockTransfersResult {
  transfers: StockTransfer[];
  lastDoc: QueryDocumentSnapshot<DocumentData> | null;
  hasMore: boolean;
  fromOfflineFallback: boolean;
}

export async function ensureMainStoreLocation(
  storeId: string,
  storeName: string,
): Promise<StoreLocation> {
  const uid = auth.currentUser?.uid;
  if (!uid) {
    throw new Error('Sign in with a verified manager account to configure store locations.');
  }

  const path = `stores/${storeId}/locations/${MAIN_STORE_LOCATION_ID}`;
  const ref = doc(db, path);
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const data = snap.data() as Omit<StoreLocation, 'id'>;
      return { id: snap.id, ...data };
    }

    const cleanName = clampText(storeName, SCHEMA_LIMITS.LOCATION_NAME_MAX) || 'Main Store';
    await setDoc(ref, {
      name: cleanName,
      code: 'MAIN',
      kind: 'storefront',
      address: '',
      isPrimary: true,
      active: true,
      createdByUid: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    const now = Timestamp.now();
    return {
      id: MAIN_STORE_LOCATION_ID,
      name: cleanName,
      code: 'MAIN',
      kind: 'storefront',
      address: '',
      isPrimary: true,
      active: true,
      createdByUid: uid,
      createdAt: now,
      updatedAt: now,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function fetchStoreLocations(
  storeId: string,
  storeName: string,
): Promise<{ locations: StoreLocation[]; fromOfflineFallback: boolean }> {
  const path = `stores/${storeId}/locations`;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return {
      locations: normalizeLocationsList([], storeName),
      fromOfflineFallback: true,
    };
  }
  try {
    const q = query(collection(db, path), orderBy('name'), limit(60));
    const snap = await getDocs(q);
    const loaded: StoreLocation[] = snap.docs.map((d) => ({
      id: d.id,
      ...(d.data() as Omit<StoreLocation, 'id'>),
    }));
    return {
      locations: normalizeLocationsList(loaded, storeName),
      fromOfflineFallback: false,
    };
  } catch (error) {
    if (isOfflineNetworkError(error)) {
      return {
        locations: normalizeLocationsList([], storeName),
        fromOfflineFallback: true,
      };
    }
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createStoreLocation(
  storeId: string,
  input: SaveStoreLocationInput,
): Promise<StoreLocation> {
  const uid = auth.currentUser?.uid;
  if (!uid) {
    throw new Error('Sign in with a verified manager account to add locations.');
  }

  const cleanName = clampText(input.name, SCHEMA_LIMITS.LOCATION_NAME_MAX);
  if (!cleanName) {
    throw new Error('Location name is required.');
  }

  const cleanCode = sanitizeLocationCode(input.code, cleanName);
  const cleanAddress = clampText(input.address, SCHEMA_LIMITS.LOCATION_ADDRESS_MAX);
  const ref = doc(collection(db, 'stores', storeId, 'locations'));
  const path = `stores/${storeId}/locations/${ref.id}`;

  try {
    await setDoc(ref, {
      name: cleanName,
      code: cleanCode,
      kind: input.kind,
      address: cleanAddress,
      isPrimary: false,
      active: true,
      createdByUid: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    const now = Timestamp.now();
    return {
      id: ref.id,
      name: cleanName,
      code: cleanCode,
      kind: input.kind,
      address: cleanAddress,
      isPrimary: false,
      active: true,
      createdByUid: uid,
      createdAt: now,
      updatedAt: now,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function updateStoreLocation(
  storeId: string,
  locationId: string,
  input: SaveStoreLocationInput & { active: boolean; isPrimary?: boolean; storeName?: string },
): Promise<void> {
  const cleanName = clampText(input.name, SCHEMA_LIMITS.LOCATION_NAME_MAX);
  if (!cleanName) {
    throw new Error('Location name is required.');
  }

  const cleanCode = sanitizeLocationCode(input.code, cleanName);
  const cleanAddress = clampText(input.address, SCHEMA_LIMITS.LOCATION_ADDRESS_MAX);
  const path = `stores/${storeId}/locations/${locationId}`;

  try {
    if (locationId === MAIN_STORE_LOCATION_ID) {
      await ensureMainStoreLocation(storeId, input.storeName || cleanName);
    }
    await updateDoc(doc(db, path), {
      name: cleanName,
      code: cleanCode,
      kind: input.kind,
      address: cleanAddress,
      active: input.isPrimary ? true : Boolean(input.active),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteStoreLocation(storeId: string, locationId: string): Promise<void> {
  if (locationId === MAIN_STORE_LOCATION_ID) {
    throw new Error('Main Store cannot be deleted.');
  }
  const path = `stores/${storeId}/locations/${locationId}`;
  try {
    await deleteDoc(doc(db, path));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}

export async function fetchStockTransfersPage(
  storeId: string,
  cursorDoc: QueryDocumentSnapshot<DocumentData> | null,
  pageSize = 50,
): Promise<PaginatedStockTransfersResult> {
  const path = `stores/${storeId}/stockTransfers`;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { transfers: [], lastDoc: null, hasMore: false, fromOfflineFallback: true };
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
      transfers: pageDocs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<StockTransfer, 'id'>),
      })),
      lastDoc: pageDocs.length > 0 ? pageDocs[pageDocs.length - 1] : null,
      hasMore,
      fromOfflineFallback: false,
    };
  } catch (error) {
    if (isOfflineNetworkError(error)) {
      return { transfers: [], lastDoc: null, hasMore: false, fromOfflineFallback: true };
    }
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createStockTransfer(
  storeId: string,
  input: CreateStockTransferInput,
): Promise<StockTransfer> {
  const uid = auth.currentUser?.uid || input.actor.staffUid;
  if (!uid) {
    throw new Error('Sign in with a verified manager account to log stock transfers.');
  }

  if (input.fromLocation.id === input.toLocation.id) {
    throw new Error('Origin and destination locations must be different.');
  }
  if (input.fromLocation.isPrimary && input.toLocation.isPrimary) {
    throw new Error('Origin and destination cannot both be Main Store.');
  }

  const sanitizedItems = sanitizeTransferItems(input.items);
  if (sanitizedItems.length === 0) {
    throw new Error('Add at least one SKU with a quantity greater than zero.');
  }

  if (input.fromLocation.isPrimary || input.toLocation.isPrimary) {
    await ensureMainStoreLocation(storeId, input.storeName);
  }

  const totalUnits = sanitizedItems.reduce((sum, item) => sum + item.quantity, 0);
  const transferNumber = generateTransferNumber();
  const cleanNotes = clampText(input.notes, SCHEMA_LIMITS.TRANSFER_NOTES_MAX);
  const actorName = clampText(input.actor.staffName, SCHEMA_LIMITS.CASHIER_NAME_MAX) || 'Manager';

  const ref = doc(collection(db, 'stores', storeId, 'stockTransfers'));
  const path = `stores/${storeId}/stockTransfers/${ref.id}`;

  try {
    await setDoc(ref, {
      transferNumber,
      fromLocationId: input.fromLocation.id,
      fromLocationName: clampText(input.fromLocation.name, SCHEMA_LIMITS.LOCATION_NAME_MAX),
      fromIsPrimary: Boolean(input.fromLocation.isPrimary),
      toLocationId: input.toLocation.id,
      toLocationName: clampText(input.toLocation.name, SCHEMA_LIMITS.LOCATION_NAME_MAX),
      toIsPrimary: Boolean(input.toLocation.isPrimary),
      status: 'pending',
      stockImpact: 'none',
      totalUnits,
      items: sanitizedItems,
      notes: cleanNotes,
      createdByUid: uid,
      createdByName: actorName,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }

  const now = Timestamp.now();
  const createdTransfer: StockTransfer = {
    id: ref.id,
    transferNumber,
    fromLocationId: input.fromLocation.id,
    fromLocationName: clampText(input.fromLocation.name, SCHEMA_LIMITS.LOCATION_NAME_MAX),
    fromIsPrimary: Boolean(input.fromLocation.isPrimary),
    toLocationId: input.toLocation.id,
    toLocationName: clampText(input.toLocation.name, SCHEMA_LIMITS.LOCATION_NAME_MAX),
    toIsPrimary: Boolean(input.toLocation.isPrimary),
    status: 'pending',
    stockImpact: 'none',
    totalUnits,
    items: sanitizedItems,
    notes: cleanNotes,
    createdByUid: uid,
    createdByName: actorName,
    createdAt: now,
    updatedAt: now,
  };

  if (input.shipImmediately) {
    return shipStockTransfer(storeId, ref.id, input.actor);
  }

  return createdTransfer;
}

export async function shipStockTransfer(
  storeId: string,
  transferId: string,
  actor: TransferActorContext,
): Promise<StockTransfer> {
  const uid = auth.currentUser?.uid || actor.staffUid;
  if (!uid) {
    throw new Error('Sign in with a verified manager account to ship transfers.');
  }

  const transferPath = `stores/${storeId}/stockTransfers/${transferId}`;
  const actorName = clampText(actor.staffName, SCHEMA_LIMITS.CASHIER_NAME_MAX) || 'Manager';

  try {
    return await runTransaction(db, async (tx) => {
      const transferRef = doc(db, transferPath);
      const transferSnap = await tx.get(transferRef);
      if (!transferSnap.exists()) {
        throw new Error('Stock transfer record not found.');
      }

      const transfer = {
        id: transferSnap.id,
        ...(transferSnap.data() as Omit<StockTransfer, 'id'>),
      };
      if (transfer.status !== 'pending') {
        throw new Error('Only pending transfers can be shipped.');
      }

      const productSnaps = transfer.fromIsPrimary
        ? await Promise.all(
            transfer.items.map((item) =>
              tx.get(doc(db, 'stores', storeId, 'products', item.productId)),
            ),
          )
        : [];

      const stockUpdates: Array<{
        productId: string;
        sku: string;
        productName: string;
        prevQty: number;
        newQty: number;
      }> = [];

      if (transfer.fromIsPrimary) {
        for (let idx = 0; idx < transfer.items.length; idx += 1) {
          const item = transfer.items[idx];
          const pSnap = productSnaps[idx];
          if (!pSnap.exists()) {
            throw new Error(`Product ${item.sku} no longer exists in catalog.`);
          }
          const product = pSnap.data() as Omit<Product, 'id'>;
          if (!product.trackInventory) continue;

          const prevQty = Math.max(0, Math.round(product.stockQty));
          if (prevQty < item.quantity) {
            throw new Error(
              `Insufficient stock for ${item.sku} (${prevQty} available, ${item.quantity} needed).`,
            );
          }
          stockUpdates.push({
            productId: item.productId,
            sku: item.sku,
            productName: item.productName,
            prevQty,
            newQty: prevQty - item.quantity,
          });
        }
      }

      const nextImpact: StockTransferStockImpact = transfer.fromIsPrimary
        ? 'outbound_deducted'
        : 'external_only';

      tx.update(transferRef, {
        status: 'in_transit',
        stockImpact: nextImpact,
        shippedByUid: uid,
        shippedByName: actorName,
        shippedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      for (const upd of stockUpdates) {
        const productRef = doc(db, 'stores', storeId, 'products', upd.productId);
        const adjRef = doc(collection(db, 'stores', storeId, 'stockAdjustments'));
        tx.update(productRef, {
          stockQty: upd.newQty,
          updatedAt: serverTimestamp(),
        });
        tx.set(adjRef, {
          productId: upd.productId,
          sku: clampText(upd.sku, SCHEMA_LIMITS.PRODUCT_SKU_MAX) || 'SKU',
          productName: clampText(upd.productName, SCHEMA_LIMITS.PRODUCT_NAME_MAX) || 'Item',
          previousQty: upd.prevQty,
          newQty: upd.newQty,
          deltaQty: upd.newQty - upd.prevQty,
          reasonCode: 'transfer_out',
          note: clampText(
            `Shipped ${transfer.transferNumber} to ${transfer.toLocationName}`,
            SCHEMA_LIMITS.ADJUSTMENT_NOTE_MAX,
          ),
          source: 'stock_transfer',
          stockTransferId: transferId,
          stockTransferNumber: clampText(transfer.transferNumber, SCHEMA_LIMITS.TRANSFER_NUMBER_MAX),
          staffUid: uid,
          staffName: actorName,
          createdAt: serverTimestamp(),
        });
      }

      const now = Timestamp.now();
      return {
        ...transfer,
        status: 'in_transit',
        stockImpact: nextImpact,
        shippedByUid: uid,
        shippedByName: actorName,
        shippedAt: now,
        updatedAt: now,
      };
    });
  } catch (error) {
    if (error instanceof Error && !error.message.includes('permission')) {
      if (
        error.message.startsWith('Insufficient stock') ||
        error.message.startsWith('Only pending') ||
        error.message.startsWith('Product ') ||
        error.message.startsWith('Stock transfer record')
      ) {
        throw error;
      }
    }
    handleFirestoreError(error, OperationType.UPDATE, transferPath);
  }
}

export async function receiveStockTransfer(
  storeId: string,
  transferId: string,
  actor: TransferActorContext,
): Promise<StockTransfer> {
  const uid = auth.currentUser?.uid || actor.staffUid;
  if (!uid) {
    throw new Error('Sign in with a verified manager account to receive transfers.');
  }

  const transferPath = `stores/${storeId}/stockTransfers/${transferId}`;
  const actorName = clampText(actor.staffName, SCHEMA_LIMITS.CASHIER_NAME_MAX) || 'Manager';

  try {
    return await runTransaction(db, async (tx) => {
      const transferRef = doc(db, transferPath);
      const transferSnap = await tx.get(transferRef);
      if (!transferSnap.exists()) {
        throw new Error('Stock transfer record not found.');
      }

      const transfer = {
        id: transferSnap.id,
        ...(transferSnap.data() as Omit<StockTransfer, 'id'>),
      };
      if (transfer.status !== 'in_transit') {
        throw new Error('Only in-transit transfers can be marked received.');
      }

      const productSnaps = transfer.toIsPrimary
        ? await Promise.all(
            transfer.items.map((item) =>
              tx.get(doc(db, 'stores', storeId, 'products', item.productId)),
            ),
          )
        : [];

      const stockUpdates: Array<{
        productId: string;
        sku: string;
        productName: string;
        prevQty: number;
        newQty: number;
      }> = [];

      if (transfer.toIsPrimary) {
        for (let idx = 0; idx < transfer.items.length; idx += 1) {
          const item = transfer.items[idx];
          const pSnap = productSnaps[idx];
          if (!pSnap.exists()) continue;
          const product = pSnap.data() as Omit<Product, 'id'>;
          if (!product.trackInventory) continue;

          const prevQty = Math.max(0, Math.round(product.stockQty));
          const newQty = Math.min(1000000, prevQty + item.quantity);
          if (newQty === prevQty) continue;

          stockUpdates.push({
            productId: item.productId,
            sku: item.sku,
            productName: item.productName,
            prevQty,
            newQty,
          });
        }
      }

      const nextImpact: StockTransferStockImpact = transfer.toIsPrimary
        ? 'inbound_added'
        : transfer.stockImpact;

      tx.update(transferRef, {
        status: 'received',
        stockImpact: nextImpact,
        receivedByUid: uid,
        receivedByName: actorName,
        receivedAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      for (const upd of stockUpdates) {
        const productRef = doc(db, 'stores', storeId, 'products', upd.productId);
        const adjRef = doc(collection(db, 'stores', storeId, 'stockAdjustments'));
        tx.update(productRef, {
          stockQty: upd.newQty,
          updatedAt: serverTimestamp(),
        });
        tx.set(adjRef, {
          productId: upd.productId,
          sku: clampText(upd.sku, SCHEMA_LIMITS.PRODUCT_SKU_MAX) || 'SKU',
          productName: clampText(upd.productName, SCHEMA_LIMITS.PRODUCT_NAME_MAX) || 'Item',
          previousQty: upd.prevQty,
          newQty: upd.newQty,
          deltaQty: upd.newQty - upd.prevQty,
          reasonCode: 'transfer_in',
          note: clampText(
            `Received ${transfer.transferNumber} from ${transfer.fromLocationName}`,
            SCHEMA_LIMITS.ADJUSTMENT_NOTE_MAX,
          ),
          source: 'stock_transfer',
          stockTransferId: transferId,
          stockTransferNumber: clampText(transfer.transferNumber, SCHEMA_LIMITS.TRANSFER_NUMBER_MAX),
          staffUid: uid,
          staffName: actorName,
          createdAt: serverTimestamp(),
        });
      }

      const now = Timestamp.now();
      return {
        ...transfer,
        status: 'received',
        stockImpact: nextImpact,
        receivedByUid: uid,
        receivedByName: actorName,
        receivedAt: now,
        updatedAt: now,
      };
    });
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.startsWith('Only in-transit') ||
        error.message.startsWith('Stock transfer record'))
    ) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, transferPath);
  }
}

export async function cancelStockTransfer(
  storeId: string,
  transferId: string,
  actor: TransferActorContext,
): Promise<StockTransfer> {
  const uid = auth.currentUser?.uid || actor.staffUid;
  if (!uid) {
    throw new Error('Sign in with a verified manager account to cancel transfers.');
  }

  const transferPath = `stores/${storeId}/stockTransfers/${transferId}`;
  const actorName = clampText(actor.staffName, SCHEMA_LIMITS.CASHIER_NAME_MAX) || 'Manager';

  try {
    return await runTransaction(db, async (tx) => {
      const transferRef = doc(db, transferPath);
      const transferSnap = await tx.get(transferRef);
      if (!transferSnap.exists()) {
        throw new Error('Stock transfer record not found.');
      }

      const transfer = {
        id: transferSnap.id,
        ...(transferSnap.data() as Omit<StockTransfer, 'id'>),
      };
      if (transfer.status !== 'pending' && transfer.status !== 'in_transit') {
        throw new Error('Completed or cancelled transfers cannot be cancelled.');
      }

      const shouldRestoreOutbound =
        transfer.status === 'in_transit' && transfer.fromIsPrimary;

      const productSnaps = shouldRestoreOutbound
        ? await Promise.all(
            transfer.items.map((item) =>
              tx.get(doc(db, 'stores', storeId, 'products', item.productId)),
            ),
          )
        : [];

      const stockUpdates: Array<{
        productId: string;
        sku: string;
        productName: string;
        prevQty: number;
        newQty: number;
      }> = [];

      if (shouldRestoreOutbound) {
        for (let idx = 0; idx < transfer.items.length; idx += 1) {
          const item = transfer.items[idx];
          const pSnap = productSnaps[idx];
          if (!pSnap.exists()) continue;
          const product = pSnap.data() as Omit<Product, 'id'>;
          if (!product.trackInventory) continue;

          const prevQty = Math.max(0, Math.round(product.stockQty));
          const newQty = Math.min(1000000, prevQty + item.quantity);
          if (newQty === prevQty) continue;

          stockUpdates.push({
            productId: item.productId,
            sku: item.sku,
            productName: item.productName,
            prevQty,
            newQty,
          });
        }
      }

      const nextImpact: StockTransferStockImpact = shouldRestoreOutbound
        ? 'outbound_restored'
        : 'none';

      tx.update(transferRef, {
        status: 'cancelled',
        stockImpact: nextImpact,
        cancelledByUid: uid,
        cancelledByName: actorName,
        cancelledAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      for (const upd of stockUpdates) {
        const productRef = doc(db, 'stores', storeId, 'products', upd.productId);
        const adjRef = doc(collection(db, 'stores', storeId, 'stockAdjustments'));
        tx.update(productRef, {
          stockQty: upd.newQty,
          updatedAt: serverTimestamp(),
        });
        tx.set(adjRef, {
          productId: upd.productId,
          sku: clampText(upd.sku, SCHEMA_LIMITS.PRODUCT_SKU_MAX) || 'SKU',
          productName: clampText(upd.productName, SCHEMA_LIMITS.PRODUCT_NAME_MAX) || 'Item',
          previousQty: upd.prevQty,
          newQty: upd.newQty,
          deltaQty: upd.newQty - upd.prevQty,
          reasonCode: 'correction',
          note: clampText(
            `Cancelled ${transfer.transferNumber} outbound to ${transfer.toLocationName}`,
            SCHEMA_LIMITS.ADJUSTMENT_NOTE_MAX,
          ),
          source: 'stock_transfer',
          stockTransferId: transferId,
          stockTransferNumber: clampText(transfer.transferNumber, SCHEMA_LIMITS.TRANSFER_NUMBER_MAX),
          staffUid: uid,
          staffName: actorName,
          createdAt: serverTimestamp(),
        });
      }

      const now = Timestamp.now();
      return {
        ...transfer,
        status: 'cancelled',
        stockImpact: nextImpact,
        cancelledByUid: uid,
        cancelledByName: actorName,
        cancelledAt: now,
        updatedAt: now,
      };
    });
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message.startsWith('Completed or cancelled') ||
        error.message.startsWith('Stock transfer record'))
    ) {
      throw error;
    }
    handleFirestoreError(error, OperationType.UPDATE, transferPath);
  }
}
