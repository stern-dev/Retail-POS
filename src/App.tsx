/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, signOut, User } from 'firebase/auth';
import {
  collection,
  doc,
  DocumentData,
  limit,
  onSnapshot,
  orderBy,
  query,
  QueryDocumentSnapshot,
  where,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType, testConnection } from './lib/firebase';
import {
  Customer,
  Order,
  ParkedCart,
  Product,
  Shift,
  StaffInvite,
  Store,
  StoreRole,
  StoreStaffMember,
  WorkspaceTab,
} from './types/pos';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import {
  loadOfflineQueue,
  loadReconciliations,
  QueuedOfflineOrder,
  queuedOrderToDisplayOrder,
  saveOfflineQueue,
  saveReconciliations,
  StockReconciliationNotice,
} from './lib/offlineQueue';
import { applyOfflineQueueToProducts, applyOfflineQueueToShift } from './lib/offlineQueueCore';
import {
  fetchAdditionalProducts,
  fetchOrdersPage,
  syncQueuedCheckoutTransaction,
} from './services/posService';
import { normalizeEmail } from './services/staffService';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LandingPage } from './components/LandingPage';
import { StoreOnboarding } from './components/StoreOnboarding';
import { StaffInvitePrompt } from './components/StaffInvitePrompt';
import { TopBar } from './components/TopBar';
import { RegisterView } from './components/RegisterView';
import { InventoryView } from './components/InventoryView';
import { OrdersView } from './components/OrdersView';
import { CustomersView } from './components/CustomersView';
import { AnalyticsShiftsView } from './components/AnalyticsShiftsView';
import { ShiftModal } from './components/ShiftModal';
import { StoreSettingsModal } from './components/StoreSettingsModal';
import { OfflineIndicator } from './components/OfflineIndicator';
import { FloatingStoreAssistant } from './components/FloatingStoreAssistant';
import { ExternalScannerHubModal } from './components/ExternalScannerHubModal';
import { PhoneScannerCompanionView } from './components/PhoneScannerCompanionView';
import { ScannerHubProvider, useScannerHubOptional } from './context/ScannerHubContext';
import { parseScannerUrlParams } from './lib/externalScanner';

function TopBarWithScannerHub(
  props: Omit<React.ComponentProps<typeof TopBar>, 'externalScannerActive'>,
) {
  const hub = useScannerHubOptional();
  const externalScannerActive = Boolean(
    hub?.connectedDeviceSummary.phoneConnected || hub?.connectedDeviceSummary.serialConnected,
  );
  return <TopBar {...props} externalScannerActive={externalScannerActive} />;
}

function PosWorkspace() {
  const isOnline = useOnlineStatus();
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);

  const [ownedStore, setOwnedStore] = useState<Store | null>(null);
  const [ownedStoreLoading, setOwnedStoreLoading] = useState(true);

  const [acceptedInvite, setAcceptedInvite] = useState<StaffInvite | null>(null);
  const [acceptedInviteLoading, setAcceptedInviteLoading] = useState(true);

  const [staffStore, setStaffStore] = useState<Store | null>(null);
  const [staffStoreLoading, setStaffStoreLoading] = useState(false);

  const [staffMember, setStaffMember] = useState<StoreStaffMember | null>(null);
  const [staffMemberLoading, setStaffMemberLoading] = useState(false);

  const [pendingInvites, setPendingInvites] = useState<StaffInvite[]>([]);
  const [pendingInvitesLoading, setPendingInvitesLoading] = useState(true);
  const [skipInvitesToCreateStore, setSkipInvitesToCreateStore] = useState(false);

  const [liveProducts, setLiveProducts] = useState<Product[]>([]);
  const [extraProducts, setExtraProducts] = useState<Product[]>([]);
  const [liveOrders, setLiveOrders] = useState<Order[]>([]);
  const [extraOrders, setExtraOrders] = useState<Order[]>([]);
  const [ordersCursor, setOrdersCursor] = useState<QueryDocumentSnapshot<DocumentData> | null>(null);
  const [hasMoreOrders, setHasMoreOrders] = useState(false);
  const [loadingMoreOrders, setLoadingMoreOrders] = useState(false);
  const extraOrdersCountRef = useRef(0);
  extraOrdersCountRef.current = extraOrders.length;
  const liveOrdersLastDocRef = useRef<QueryDocumentSnapshot<DocumentData> | null>(null);

  const [shifts, setShifts] = useState<Shift[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [parkedCarts, setParkedCarts] = useState<ParkedCart[]>([]);

  const [offlineQueue, setOfflineQueue] = useState<QueuedOfflineOrder[]>([]);
  const [reconciliations, setReconciliations] = useState<StockReconciliationNotice[]>([]);
  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const syncingRef = useRef(false);
  const offlineQueueRef = useRef<QueuedOfflineOrder[]>([]);
  offlineQueueRef.current = offlineQueue;

  const [activeTab, setActiveTab] = useState<WorkspaceTab>('register');
  const [showShiftModal, setShowShiftModal] = useState(false);
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [showLandingOverview, setShowLandingOverview] = useState(false);
  const [initialScannerUrl] = useState(() =>
    typeof window !== 'undefined'
      ? parseScannerUrlParams(window.location.search)
      : { pairCode: '', storeId: '', companionMode: false },
  );
  const [phoneCompanionMode, setPhoneCompanionMode] = useState(
    () => initialScannerUrl.companionMode,
  );
  const [scannerHubOpen, setScannerHubOpen] = useState(false);

  useEffect(() => {
    void testConnection();
    const unsubscribe = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      if (!nextUser) {
        setOwnedStore(null);
        setOwnedStoreLoading(false);
        setAcceptedInvite(null);
        setAcceptedInviteLoading(false);
        setStaffStore(null);
        setStaffStoreLoading(false);
        setStaffMember(null);
        setStaffMemberLoading(false);
        setPendingInvites([]);
        setPendingInvitesLoading(false);
        setSkipInvitesToCreateStore(false);
        setLiveProducts([]);
        setExtraProducts([]);
        setLiveOrders([]);
        setExtraOrders([]);
        setOrdersCursor(null);
        setHasMoreOrders(false);
        setShifts([]);
        setCustomers([]);
        setParkedCarts([]);
      } else {
        setOwnedStoreLoading(true);
        setAcceptedInviteLoading(true);
        setPendingInvitesLoading(true);
      }
    });
    return unsubscribe;
  }, []);

  const uid = user?.uid;
  const normalizedUserEmail = user?.email ? normalizeEmail(user.email) : '';

  // 1. Check owned store, accepted staff memberships, and pending email invites
  useEffect(() => {
    if (!authReady || !uid) return;

    const storesPath = 'stores';
    const ownedQ = query(collection(db, storesPath), where('ownerId', '==', uid), limit(1));
    const unsubOwned = onSnapshot(
      ownedQ,
      (snap) => {
        if (snap.empty) {
          setOwnedStore(null);
        } else {
          const docSnap = snap.docs[0];
          setOwnedStore({ id: docSnap.id, ...(docSnap.data() as Omit<Store, 'id'>) });
        }
        setOwnedStoreLoading(false);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, storesPath);
      },
    );

    const invitesPath = 'staffInvites';
    const acceptedQ = query(
      collection(db, invitesPath),
      where('staffUid', '==', uid),
      where('status', '==', 'accepted'),
      limit(1),
    );
    const unsubAccepted = onSnapshot(
      acceptedQ,
      (snap) => {
        if (snap.empty) {
          setAcceptedInvite(null);
        } else {
          const docSnap = snap.docs[0];
          setAcceptedInvite({ id: docSnap.id, ...(docSnap.data() as Omit<StaffInvite, 'id'>) });
        }
        setAcceptedInviteLoading(false);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, invitesPath);
      },
    );

    let unsubPending = () => {};
    if (normalizedUserEmail) {
      const pendingQ = query(
        collection(db, invitesPath),
        where('email', '==', normalizedUserEmail),
        where('status', '==', 'pending'),
        limit(10),
      );
      unsubPending = onSnapshot(
        pendingQ,
        (snap) => {
          setPendingInvites(
            snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<StaffInvite, 'id'>) })),
          );
          setPendingInvitesLoading(false);
        },
        (error) => {
          handleFirestoreError(error, OperationType.LIST, invitesPath);
        },
      );
    } else {
      setPendingInvites([]);
      setPendingInvitesLoading(false);
    }

    return () => {
      unsubOwned();
      unsubAccepted();
      unsubPending();
    };
  }, [authReady, uid, normalizedUserEmail]);

  // 2. If signed in as an accepted employee, subscribe to their staff membership & store doc
  const acceptedStoreId = !ownedStore ? acceptedInvite?.storeId || null : null;

  useEffect(() => {
    if (!authReady || !uid || !acceptedStoreId) {
      setStaffStore(null);
      setStaffMember(null);
      setStaffStoreLoading(false);
      setStaffMemberLoading(false);
      return;
    }

    setStaffStoreLoading(true);
    setStaffMemberLoading(true);

    const memberRef = doc(db, 'stores', acceptedStoreId, 'staff', uid);
    const unsubMember = onSnapshot(
      memberRef,
      (snap) => {
        if (snap.exists()) {
          setStaffMember(snap.data() as StoreStaffMember);
        } else {
          setStaffMember(null);
        }
        setStaffMemberLoading(false);
      },
      () => {
        setStaffMember(null);
        setStaffMemberLoading(false);
      },
    );

    const storeRef = doc(db, 'stores', acceptedStoreId);
    const unsubStaffStore = onSnapshot(
      storeRef,
      (snap) => {
        if (snap.exists()) {
          setStaffStore({ id: snap.id, ...(snap.data() as Omit<Store, 'id'>) });
        } else {
          setStaffStore(null);
        }
        setStaffStoreLoading(false);
      },
      () => {
        setStaffStore(null);
        setStaffStoreLoading(false);
      },
    );

    return () => {
      unsubMember();
      unsubStaffStore();
    };
  }, [authReady, uid, acceptedStoreId]);

  const store = ownedStore || (staffMember ? staffStore : null);
  const userRole: StoreRole = ownedStore
    ? 'owner'
    : staffMember?.role || acceptedInvite?.role || 'cashier';

  const storeLoading =
    ownedStoreLoading ||
    acceptedInviteLoading ||
    pendingInvitesLoading ||
    (!ownedStore && Boolean(acceptedStoreId) && (staffStoreLoading || staffMemberLoading));

  // Enforce Cashier navigation and modal guards whenever role resolves or changes
  useEffect(() => {
    if (userRole === 'cashier') {
      if (activeTab === 'inventory' || activeTab === 'analytics') {
        setActiveTab('register');
      }
      if (showSettingsModal) {
        setShowSettingsModal(false);
      }
    }
  }, [userRole, activeTab, showSettingsModal]);

  const storeId = store?.id;

  useEffect(() => {
    if (!storeId) {
      setOfflineQueue([]);
      setReconciliations([]);
      setSyncError(null);
      return;
    }
    setOfflineQueue(loadOfflineQueue(storeId));
    setReconciliations(loadReconciliations(storeId));
  }, [storeId]);

  useEffect(() => {
    if (!authReady || !uid || !storeId) {
      setLiveProducts([]);
      setExtraProducts([]);
      setLiveOrders([]);
      setExtraOrders([]);
      setOrdersCursor(null);
      setHasMoreOrders(false);
      liveOrdersLastDocRef.current = null;
      setShifts([]);
      setCustomers([]);
      setParkedCarts([]);
      return;
    }

    let cancelled = false;

    const productsPath = `stores/${storeId}/products`;
    const productsQuery = query(collection(db, productsPath), orderBy('name'), limit(200));
    const unsubProducts = onSnapshot(
      productsQuery,
      (snap) => {
        setLiveProducts(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Product, 'id'>) })));
        if (snap.docs.length === 200) {
          void fetchAdditionalProducts(storeId, snap.docs[199]).then((more) => {
            if (!cancelled) setExtraProducts(more);
          });
        } else {
          setExtraProducts([]);
        }
      },
      (error) => {
        if (ownedStore) handleFirestoreError(error, OperationType.LIST, productsPath);
      },
    );

    const ordersPath = `stores/${storeId}/orders`;
    const ordersQuery = query(
      collection(db, ordersPath),
      orderBy('createdAt', 'desc'),
      limit(100),
    );
    const unsubOrders = onSnapshot(
      ordersQuery,
      (snap) => {
        setLiveOrders(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Order, 'id'>) })));
        const lastDoc = snap.docs.length > 0 ? snap.docs[snap.docs.length - 1] : null;
        liveOrdersLastDocRef.current = lastDoc;
        if (extraOrdersCountRef.current === 0) {
          setOrdersCursor(lastDoc);
          setHasMoreOrders(snap.docs.length === 100);
        }
      },
      (error) => {
        if (ownedStore) handleFirestoreError(error, OperationType.LIST, ordersPath);
      },
    );

    const shiftsPath = `stores/${storeId}/shifts`;
    const shiftsQuery = query(
      collection(db, shiftsPath),
      orderBy('openedAt', 'desc'),
      limit(30),
    );
    const unsubShifts = onSnapshot(
      shiftsQuery,
      (snap) => {
        setShifts(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Shift, 'id'>) })));
      },
      (error) => {
        if (ownedStore) handleFirestoreError(error, OperationType.LIST, shiftsPath);
      },
    );

    const customersPath = `stores/${storeId}/customers`;
    const customersQuery = query(collection(db, customersPath), orderBy('name'), limit(500));
    const unsubCustomers = onSnapshot(
      customersQuery,
      (snap) => {
        setCustomers(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Customer, 'id'>) })));
      },
      (error) => {
        if (ownedStore) handleFirestoreError(error, OperationType.LIST, customersPath);
      },
    );

    const parkedPath = `stores/${storeId}/parkedCarts`;
    const parkedQuery = query(
      collection(db, parkedPath),
      orderBy('createdAt', 'desc'),
      limit(50),
    );
    const unsubParked = onSnapshot(
      parkedQuery,
      (snap) => {
        setParkedCarts(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ParkedCart, 'id'>) })));
      },
      (error) => {
        if (ownedStore) handleFirestoreError(error, OperationType.LIST, parkedPath);
      },
    );

    return () => {
      cancelled = true;
      unsubProducts();
      unsubOrders();
      unsubShifts();
      unsubCustomers();
      unsubParked();
    };
  }, [authReady, uid, storeId, ownedStore]);

  const handleLoadMoreOrders = useCallback(async () => {
    if (!storeId || !ordersCursor || loadingMoreOrders) return;
    setLoadingMoreOrders(true);
    try {
      const page = await fetchOrdersPage(storeId, ordersCursor, 100);
      setExtraOrders((prev) => {
        const seen = new Set(prev.map((o) => o.id));
        const appended = page.orders.filter((o) => !seen.has(o.id));
        return [...prev, ...appended];
      });
      setOrdersCursor(page.lastDoc);
      setHasMoreOrders(page.hasMore);
    } finally {
      setLoadingMoreOrders(false);
    }
  }, [storeId, ordersCursor, loadingMoreOrders]);

  const products = useMemo(() => {
    if (extraProducts.length === 0) return liveProducts;
    const seen = new Set(liveProducts.map((p) => p.id));
    const merged = [...liveProducts];
    for (const p of extraProducts) {
      if (!seen.has(p.id)) merged.push(p);
    }
    return merged.sort((a, b) => a.name.localeCompare(b.name));
  }, [liveProducts, extraProducts]);

  const orders = useMemo(() => {
    if (extraOrders.length === 0) return liveOrders;
    const seen = new Set(liveOrders.map((o) => o.id));
    return [...liveOrders, ...extraOrders.filter((o) => !seen.has(o.id))];
  }, [liveOrders, extraOrders]);

  const activeShift = useMemo(() => {
    return shifts.find((s) => s.status === 'open') || null;
  }, [shifts]);

  const handleQueueOfflineOrder = useCallback(
    (queued: QueuedOfflineOrder): Order => {
      setOfflineQueue((prev) => {
        const next = [...prev, queued];
        if (storeId) saveOfflineQueue(storeId, next);
        return next;
      });
      return queuedOrderToDisplayOrder(queued);
    },
    [storeId],
  );

  const syncPendingQueue = useCallback(async () => {
    if (!storeId || !isOnline || syncingRef.current) return;
    const snapshot = offlineQueueRef.current;
    if (snapshot.length === 0) return;

    syncingRef.current = true;
    setSyncing(true);
    setSyncError(null);

    const collectedShortfalls: StockReconciliationNotice[] = [];

    try {
      for (const item of snapshot) {
        if (!navigator.onLine) {
          break;
        }
        const { shortfalls } = await syncQueuedCheckoutTransaction(
          storeId,
          item,
          activeShift?.id || null,
        );
        setOfflineQueue((prev) => {
          const next = prev.filter((q) => q.offlineId !== item.offlineId);
          saveOfflineQueue(storeId, next);
          return next;
        });
        if (shortfalls.length > 0) {
          collectedShortfalls.push(...shortfalls);
        }
      }

      if (collectedShortfalls.length > 0) {
        setReconciliations((prev) => {
          const merged = [...collectedShortfalls, ...prev].slice(0, 20);
          saveReconciliations(storeId, merged);
          return merged;
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to sync offline sales.';
      setSyncError(msg);
    } finally {
      syncingRef.current = false;
      setSyncing(false);
    }
  }, [storeId, isOnline, activeShift?.id]);

  useEffect(() => {
    if (isOnline && storeId && offlineQueue.length > 0 && !syncingRef.current) {
      void syncPendingQueue();
    }
  }, [isOnline, storeId, activeShift?.id, offlineQueue.length, syncPendingQueue]);

  const handleDismissReconciliations = useCallback(() => {
    setReconciliations([]);
    if (storeId) {
      saveReconciliations(storeId, []);
    }
  }, [storeId]);

  const displayProducts = useMemo(
    () => applyOfflineQueueToProducts(products, offlineQueue),
    [products, offlineQueue],
  );

  const displayOrders = useMemo(() => {
    if (offlineQueue.length === 0) return orders;
    const pendingOrders = offlineQueue.slice().reverse().map(queuedOrderToDisplayOrder);
    return [...pendingOrders, ...orders];
  }, [orders, offlineQueue]);

  const displayActiveShift = useMemo(
    () => applyOfflineQueueToShift(activeShift, offlineQueue),
    [activeShift, offlineQueue],
  );

  const displayShifts = useMemo(() => {
    if (!displayActiveShift || offlineQueue.length === 0) return shifts;
    return shifts.map((s) => (s.id === displayActiveShift.id ? displayActiveShift : s));
  }, [shifts, displayActiveShift, offlineQueue.length]);

  const lowStockCount = useMemo(() => {
    return displayProducts.filter(
      (p) => p.trackInventory && p.stockQty <= p.lowStockThreshold,
    ).length;
  }, [displayProducts]);

  const handleSwitchAccount = useCallback(async () => {
    await signOut(auth);
  }, []);

  if (!authReady || (user && storeLoading)) {
    return (
      <div className="relative min-h-screen bg-[#090B0E] text-[#94A3B8] flex items-center justify-center text-sm">
        <div className="glass-ambient-canvas" aria-hidden="true" />
        <span className="relative z-10">Loading terminal...</span>
      </div>
    );
  }

  if (!user) {
    return (
      <LandingPage
        pendingCompanionMode={initialScannerUrl.companionMode}
        pendingPairCode={initialScannerUrl.pairCode}
      />
    );
  }

  if (showLandingOverview) {
    return (
      <LandingPage
        isAuthenticated
        onReturnToTerminal={() => setShowLandingOverview(false)}
      />
    );
  }

  if (!store) {
    if (pendingInvites.length > 0 && !skipInvitesToCreateStore) {
      return (
        <StaffInvitePrompt
          user={user}
          invites={pendingInvites}
          onCreateOwnStore={() => setSkipInvitesToCreateStore(true)}
        />
      );
    }
    return (
      <StoreOnboarding
        uid={user.uid}
        userEmail={user.email}
        pendingPairCode={
          initialScannerUrl.companionMode ? initialScannerUrl.pairCode || 'SCANNER' : undefined
        }
        onSwitchAccount={handleSwitchAccount}
        onStoreCreated={setOwnedStore}
      />
    );
  }

  const cashierName = user.displayName || user.email || 'Cashier';
  const canManageCatalog = userRole !== 'cashier';
  const canManageCustomers = userRole !== 'cashier';
  const canRefund = userRole !== 'cashier';
  const canAccessSettings = userRole !== 'cashier';

  const handleExitPhoneCompanion = () => {
    setPhoneCompanionMode(false);
    if (typeof window !== 'undefined') {
      try {
        const url = new URL(window.location.href);
        url.searchParams.delete('pair');
        url.searchParams.delete('store');
        url.searchParams.delete('mode');
        window.history.replaceState({}, '', url.pathname + url.search + url.hash);
      } catch {
        // Ignore history update failures in restricted frames
      }
    }
  };

  if (phoneCompanionMode) {
    return (
      <PhoneScannerCompanionView
        defaultStoreId={store.id}
        targetStoreId={initialScannerUrl.storeId || store.id}
        storeName={store.name}
        userUid={user.uid}
        userDisplayName={cashierName}
        userEmail={user.email || undefined}
        initialPairCode={initialScannerUrl.pairCode}
        onSwitchAccount={handleSwitchAccount}
        onExitCompanion={handleExitPhoneCompanion}
      />
    );
  }

  return (
    <ScannerHubProvider
      storeId={store.id}
      userUid={user.uid}
      userName={cashierName}
      scannerPaused={showShiftModal || showSettingsModal || scannerHubOpen}
      hubModalOpen={scannerHubOpen}
      setHubModalOpen={setScannerHubOpen}
    >
      <div className="relative h-screen flex flex-col bg-[#090B0E] text-[#F1F5F9] overflow-hidden">
        <div className="glass-ambient-canvas" aria-hidden="true" />
        <TopBarWithScannerHub
          store={store}
          userRole={userRole}
          activeTab={activeTab}
          onSelectTab={setActiveTab}
          activeShift={displayActiveShift}
          lowStockCount={lowStockCount}
          onOpenScannerHub={() => setScannerHubOpen(true)}
          onOpenShiftModal={() => setShowShiftModal(true)}
          onOpenSettingsModal={() => {
            if (canAccessSettings) setShowSettingsModal(true);
          }}
        />

      <main className="no-print relative z-10 flex-1 flex flex-col min-h-0 overflow-hidden">
        {activeTab === 'register' && (
          <RegisterView
            store={store}
            products={displayProducts}
            customers={customers}
            parkedCarts={parkedCarts}
            activeShift={displayActiveShift}
            cashierUid={user.uid}
            cashierName={cashierName}
            isOnline={isOnline}
            scannerPaused={showShiftModal || showSettingsModal}
            canManageCatalog={canManageCatalog}
            onQueueOfflineOrder={handleQueueOfflineOrder}
            onOpenShiftModal={() => setShowShiftModal(true)}
          />
        )}
        {activeTab === 'inventory' && (
          <InventoryView
            store={store}
            products={displayProducts}
            isOnline={isOnline}
            canManageCatalog={canManageCatalog}
            staffUid={user.uid}
            staffName={cashierName}
          />
        )}
        {activeTab === 'orders' && (
          <OrdersView
            store={store}
            orders={displayOrders}
            activeShift={displayActiveShift}
            staffUid={user.uid}
            staffName={cashierName}
            canRefund={canRefund}
            hasMoreOrders={hasMoreOrders}
            loadingMoreOrders={loadingMoreOrders}
            onLoadMoreOrders={() => void handleLoadMoreOrders()}
          />
        )}
        {activeTab === 'customers' && (
          <CustomersView
            store={store}
            customers={customers}
            orders={displayOrders}
            canManageCustomers={canManageCustomers}
            isOnline={isOnline}
          />
        )}
        {activeTab === 'analytics' && canManageCatalog && (
          <AnalyticsShiftsView
            store={store}
            products={displayProducts}
            orders={displayOrders}
            shifts={displayShifts}
            activeShift={displayActiveShift}
            onOpenShiftModal={() => setShowShiftModal(true)}
          />
        )}
      </main>

      <OfflineIndicator
        isOnline={isOnline}
        pendingCount={offlineQueue.length}
        syncing={syncing}
        syncError={syncError}
        reconciliations={reconciliations}
        onSyncNow={() => void syncPendingQueue()}
        onDismissReconciliations={handleDismissReconciliations}
      />

      {showShiftModal && (
        <ShiftModal
          store={store}
          activeShift={displayActiveShift}
          cashierUid={user.uid}
          cashierName={cashierName}
          isOnline={isOnline}
          onClose={() => setShowShiftModal(false)}
        />
      )}

      {showSettingsModal && canAccessSettings && (
        <StoreSettingsModal
          store={store}
          userEmail={user.email || ''}
          userUid={user.uid}
          userRole={userRole}
          onViewLandingPage={() => {
            setShowSettingsModal(false);
            setShowLandingOverview(true);
          }}
          onClose={() => setShowSettingsModal(false)}
        />
      )}

      <FloatingStoreAssistant
        store={store}
        userUid={user.uid}
        userRole={userRole}
        isOnline={isOnline}
      />

      {scannerHubOpen && (
        <ExternalScannerHubModal
          storeId={store.id}
          storeName={store.name}
          onEnterPhoneCompanion={() => {
            setScannerHubOpen(false);
            setPhoneCompanionMode(true);
          }}
          onClose={() => setScannerHubOpen(false)}
        />
      )}
    </div>
    </ScannerHubProvider>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <PosWorkspace />
    </ErrorBoundary>
  );
}
