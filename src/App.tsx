/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged, User } from 'firebase/auth';
import { collection, limit, onSnapshot, orderBy, query, where } from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType, testConnection } from './lib/firebase';
import { Order, Product, Shift, Store, WorkspaceTab } from './types/pos';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LandingPage } from './components/LandingPage';
import { StoreOnboarding } from './components/StoreOnboarding';
import { TopBar } from './components/TopBar';
import { RegisterView } from './components/RegisterView';
import { InventoryView } from './components/InventoryView';
import { OrdersView } from './components/OrdersView';
import { AnalyticsShiftsView } from './components/AnalyticsShiftsView';
import { ShiftModal } from './components/ShiftModal';
import { StoreSettingsModal } from './components/StoreSettingsModal';

function PosWorkspace() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [storeLoading, setStoreLoading] = useState(true);
  const [store, setStore] = useState<Store | null>(null);

  const [products, setProducts] = useState<Product[]>([]);
  const [orders, setOrders] = useState<Order[]>([]);
  const [shifts, setShifts] = useState<Shift[]>([]);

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
        setStore(null);
        setStoreLoading(false);
        setProducts([]);
        setOrders([]);
        setShifts([]);
      } else {
        setStoreLoading(true);
      }
    });
    return unsubscribe;
  }, []);

  const uid = user?.uid;

  useEffect(() => {
    if (!authReady || !uid) return;
    const storesPath = 'stores';
    const q = query(collection(db, storesPath), where('ownerId', '==', uid), limit(1));
    const unsubscribe = onSnapshot(
      q,
      (snap) => {
        if (snap.empty) {
          setStore(null);
        } else {
          const docSnap = snap.docs[0];
          setStore({ id: docSnap.id, ...(docSnap.data() as Omit<Store, 'id'>) });
        }
        setStoreLoading(false);
      },
      (error) => {
        handleFirestoreError(error, OperationType.LIST, storesPath);
      },
    );
    return unsubscribe;
  }, [authReady, uid]);

  const storeId = store?.id;

  useEffect(() => {
    if (!authReady || !uid || !storeId) return;

    const productsPath = `stores/${storeId}/products`;
    const productsQuery = query(collection(db, productsPath), orderBy('name'), limit(200));
    const unsubProducts = onSnapshot(
      productsQuery,
      (snap) => {
        setProducts(snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<Product, 'id'>) })));
      },
      (error) => handleFirestoreError(error, OperationType.LIST, productsPath),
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
      (error) => handleFirestoreError(error, OperationType.LIST, ordersPath),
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
      (error) => handleFirestoreError(error, OperationType.LIST, shiftsPath),
    );

    return () => {
      unsubProducts();
      unsubOrders();
      unsubShifts();
    };
  }, [authReady, uid, storeId]);

  const activeShift = useMemo(() => {
    return shifts.find((s) => s.status === 'open') || null;
  }, [shifts]);

  const lowStockCount = useMemo(() => {
    return products.filter(
      (p) => p.trackInventory && p.stockQty <= p.lowStockThreshold,
    ).length;
  }, [products]);

  if (!authReady || (user && storeLoading)) {
    return (
      <div className="min-h-screen bg-[#090B0E] text-[#94A3B8] flex items-center justify-center text-sm">
        Loading terminal...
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
    return <StoreOnboarding uid={user.uid} onStoreCreated={setStore} />;
  }

  const cashierName = user.displayName || user.email || 'Cashier';

  return (
    <div className="h-screen flex flex-col bg-[#090B0E] text-[#F1F5F9] overflow-hidden">
      <TopBar
        store={store}
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        activeShift={activeShift}
        lowStockCount={lowStockCount}
        onOpenShiftModal={() => setShowShiftModal(true)}
        onOpenSettingsModal={() => setShowSettingsModal(true)}
      />

      <main className="no-print flex-1 flex flex-col min-h-0 overflow-hidden">
        {activeTab === 'register' && (
          <RegisterView
            store={store}
            products={products}
            activeShift={activeShift}
            cashierUid={user.uid}
            cashierName={cashierName}
            onOpenShiftModal={() => setShowShiftModal(true)}
          />
        )}
        {activeTab === 'inventory' && (
          <InventoryView store={store} products={products} />
        )}
        {activeTab === 'orders' && (
          <OrdersView store={store} orders={orders} activeShift={activeShift} />
        )}
        {activeTab === 'analytics' && (
          <AnalyticsShiftsView
            store={store}
            orders={orders}
            shifts={shifts}
            activeShift={activeShift}
            onOpenShiftModal={() => setShowShiftModal(true)}
          />
        )}
      </main>

      {showShiftModal && (
        <ShiftModal
          store={store}
          activeShift={activeShift}
          cashierUid={user.uid}
          cashierName={cashierName}
          onClose={() => setShowShiftModal(false)}
        />
      )}

      {showSettingsModal && (
        <StoreSettingsModal
          store={store}
          userEmail={user.email || ''}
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
