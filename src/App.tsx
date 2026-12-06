/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, User } from 'firebase/auth';
import { collection, doc, limit, onSnapshot, orderBy, query, where } from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType, testConnection } from './lib/firebase';
import {
  Order,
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
import { syncQueuedCheckoutTransaction } from './services/posService';
import { normalizeEmail } from './services/staffService';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LandingPage } from './components/LandingPage';
import { StoreOnboarding } from './components/StoreOnboarding';
import { StaffInvitePrompt } from './components/StaffInvitePrompt';
import { TopBar } from './components/TopBar';
import { RegisterView } from './components/RegisterView';
import { InventoryView } from './components/InventoryView';
import { OrdersView } from './components/OrdersView';
import { AnalyticsShiftsView } from './components/AnalyticsShiftsView';
import { ShiftModal } from './components/ShiftModal';
import { StoreSettingsModal } from './components/StoreSettingsModal';
import { OfflineIndicator } from './components/OfflineIndicator';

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

  const [products, setProducts] = useState<Product[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [shifts, setShifts] = useState<Shift[]>([]);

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
        setProducts([]);
        setOrders([]);
        setShifts([]);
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
      setProducts([]);
      setOrders([]);
      setShifts([]);
      return;
    }

    const productsPath = `stores/${storeId}/products`;
    const productsQuery = query(collection(db, productsPath), orderBy('name'), limit(200));
    const unsubProducts = onSnapshot(
      productsQuery,
      (snap) => {
        setProducts(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Product, 'id'>) })));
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
        setOrders(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Order, 'id'>) })));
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

    return () => {
      unsubProducts();
      unsubOrders();
      unsubShifts();
    };
  }, [authReady, uid, storeId, ownedStore]);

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

  const displayProducts = useMemo(() => {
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
  }, [products, offlineQueue]);

  const displayOrders = useMemo(() => {
    if (offlineQueue.length === 0) return orders;
    const pendingOrders = offlineQueue.slice().reverse().map(queuedOrderToDisplayOrder);
    return [...pendingOrders, ...orders];
  }, [orders, offlineQueue]);

  const displayActiveShift = useMemo(() => {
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
  }, [activeShift, offlineQueue]);

  const displayShifts = useMemo(() => {
    if (!displayActiveShift || offlineQueue.length === 0) return shifts;
    return shifts.map((s) => (s.id === displayActiveShift.id ? displayActiveShift : s));
  }, [shifts, displayActiveShift, offlineQueue.length]);

  const lowStockCount = useMemo(() => {
    return displayProducts.filter(
      (p) => p.trackInventory && p.stockQty <= p.lowStockThreshold,
    ).length;
  }, [displayProducts]);

  if (!authReady || (user && storeLoading)) {
    return (
      <div className="relative min-h-screen bg-[#090B0E] text-[#94A3B8] flex items-center justify-center text-sm">
        <div className="glass-ambient-canvas" aria-hidden="true" />
        <span className="relative z-10">Loading terminal...</span>
      </div>
    );
  }

  if (!user) {
    return <LandingPage />;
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
    return <StoreOnboarding uid={user.uid} onStoreCreated={setOwnedStore} />;
  }

  const cashierName = user.displayName || user.email || 'Cashier';
  const canManageCatalog = userRole !== 'cashier';
  const canRefund = userRole !== 'cashier';
  const canAccessSettings = userRole !== 'cashier';

  return (
    <div className="relative h-screen flex flex-col bg-[#090B0E] text-[#F1F5F9] overflow-hidden">
      <div className="glass-ambient-canvas" aria-hidden="true" />
      <TopBar
        store={store}
        userRole={userRole}
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        activeShift={displayActiveShift}
        lowStockCount={lowStockCount}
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
        {activeTab === 'inventory' && canManageCatalog && (
          <InventoryView store={store} products={displayProducts} />
        )}
        {activeTab === 'orders' && (
          <OrdersView
            store={store}
            orders={displayOrders}
            activeShift={displayActiveShift}
            canRefund={canRefund}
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
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <PosWorkspace />
    </ErrorBoundary>
  );
}
