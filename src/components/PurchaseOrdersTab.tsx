import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Barcode,
  ClipboardCheck,
  PackagePlus,
  Plus,
  RefreshCw,
  ScanBarcode,
  Search,
  XCircle,
} from 'lucide-react';
import { formatCents } from '../lib/format';
import { computePurchaseOrderProgress } from '../lib/purchaseOrders';
import { cancelPurchaseOrder, fetchPurchaseOrders } from '../services/posService';
import { Product, PurchaseOrder, Store, Supplier } from '../types/pos';
import { PurchaseOrderModal } from './PurchaseOrderModal';
import { ReceivePurchaseOrderWorkspace } from './ReceivePurchaseOrderWorkspace';

interface PurchaseOrdersTabProps {
  store: Store;
  products: Product[];
  suppliers?: Supplier[];
  initialCreateSupplierId?: string | null;
  onConsumeInitialSupplier?: () => void;
  isOnline: boolean;
  canManageCatalog: boolean;
  staffUid: string;
  staffName: string;
  onAdjustmentsCommitted: () => void;
  onPrintLabels: (counts: Record<string, number>) => void;
}

type PoStatusFilter = 'all' | 'open' | 'received' | 'cancelled';

export function PurchaseOrdersTab({
  store,
  products,
  suppliers,
  initialCreateSupplierId,
  onConsumeInitialSupplier,
  isOnline,
  canManageCatalog,
  staffUid,
  staffName,
  onAdjustmentsCommitted,
  onPrintLabels,
}: PurchaseOrdersTabProps) {
  const [orders, setOrders] = useState<PurchaseOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [offlineFallback, setOfflineFallback] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<PoStatusFilter>('all');
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [draftSupplierId, setDraftSupplierId] = useState<string | null>(null);
  const [receivingPoId, setReceivingPoId] = useState<string | null>(null);
  const [cancellingId, setCancellingId] = useState<string | null>(null);

  useEffect(() => {
    if (!initialCreateSupplierId) return;
    setDraftSupplierId(initialCreateSupplierId);
    setShowCreateModal(true);
    onConsumeInitialSupplier?.();
  }, [initialCreateSupplierId, onConsumeInitialSupplier]);

  const loadPurchaseOrders = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchPurchaseOrders(store.id);
      setOrders(res.purchaseOrders);
      setOfflineFallback(res.fromOfflineFallback);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load purchase orders.');
    } finally {
      setLoading(false);
    }
  }, [store.id]);

  useEffect(() => {
    void loadPurchaseOrders();
  }, [loadPurchaseOrders]);

  const activeReceivingPo = useMemo(
    () => orders.find((po) => po.id === receivingPoId) ?? null,
    [orders, receivingPoId],
  );

  const filteredOrders = useMemo(() => {
    const q = search.trim().toLowerCase();
    return orders.filter((po) => {
      if (statusFilter === 'open' && po.status !== 'ordered' && po.status !== 'partial') {
        return false;
      }
      if (statusFilter === 'received' && po.status !== 'received') {
        return false;
      }
      if (statusFilter === 'cancelled' && po.status !== 'cancelled') {
        return false;
      }
      if (!q) return true;
      return (
        po.poNumber.toLowerCase().includes(q) ||
        po.vendorName.toLowerCase().includes(q) ||
        po.items.some(
          (i) =>
            i.sku.toLowerCase().includes(q) ||
            i.productName.toLowerCase().includes(q),
        )
      );
    });
  }, [orders, statusFilter, search]);

  const handleCancelPo = async (po: PurchaseOrder) => {
    setCancellingId(po.id);
    setError(null);
    try {
      await cancelPurchaseOrder(store.id, po.id);
      setOrders((prev) =>
        prev.map((item) => (item.id === po.id ? { ...item, status: 'cancelled' } : item)),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to cancel purchase order.');
    } finally {
      setCancellingId(null);
    }
  };

  if (activeReceivingPo) {
    return (
      <ReceivePurchaseOrderWorkspace
        store={store}
        po={activeReceivingPo}
        products={products}
        isOnline={isOnline}
        canManageCatalog={canManageCatalog}
        staffUid={staffUid}
        staffName={staffName}
        onCommitted={(updatedPo) => {
          setOrders((prev) =>
            prev.map((item) => (item.id === updatedPo.id ? updatedPo : item)),
          );
          onAdjustmentsCommitted();
        }}
        onPrintLabels={onPrintLabels}
        onBack={() => setReceivingPoId(null)}
      />
    );
  }

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3">
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 flex-1">
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search PO #, vendor, SKU, or product..."
              aria-label="Search purchase orders"
              className="w-full pl-10 pr-4 py-2 rounded-lg glass-panel border text-sm text-[#F1F5F9] focus:outline-none focus:border-amber-500"
            />
          </div>

          <div className="flex items-center gap-1 p-1 rounded-lg glass-panel border">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'open', label: 'Open' },
                { id: 'received', label: 'Received' },
                { id: 'cancelled', label: 'Cancelled' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  statusFilter === tab.id
                    ? 'bg-[#242936] text-amber-300'
                    : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 justify-end">
          <button
            type="button"
            onClick={() => void loadPurchaseOrders()}
            disabled={loading || !isOnline}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg glass-surface border text-xs font-medium text-[#CBD5E1] hover:text-[#F1F5F9] disabled:opacity-40 cursor-pointer whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>

          <button
            type="button"
            onClick={() => {
              setDraftSupplierId(null);
              setShowCreateModal(true);
            }}
            disabled={!isOnline}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-slate-950 font-semibold text-xs cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            New Purchase Order
          </button>
        </div>
      </div>

      {(!isOnline || offlineFallback) && (
        <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/30 text-xs text-amber-300 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>Offline mode active. Reconnect to create or receive purchase orders.</span>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-xs text-red-300"
        >
          {error}
        </div>
      )}

      {/* PO List */}
      {loading ? (
        <div className="glass-panel border rounded-xl p-6 space-y-3 animate-pulse">
          <div className="h-4 w-48 rounded bg-white/10" />
          <div className="h-4 w-full rounded bg-white/10" />
          <div className="h-4 w-3/4 rounded bg-white/10" />
        </div>
      ) : filteredOrders.length === 0 ? (
        <div className="glass-panel border rounded-xl py-12 px-4 text-center">
          <PackagePlus className="w-7 h-7 text-[#64748B] mx-auto mb-2" />
          <p className="text-sm font-medium text-[#CBD5E1]">
            {orders.length === 0
              ? 'No purchase orders created yet'
              : 'No purchase orders match your current filters'}
          </p>
          <p className="text-xs text-[#64748B] mt-1 max-w-md mx-auto">
            Create a vendor purchase order to track expected deliveries and scan incoming boxes directly into inventory stock.
          </p>
          {orders.length === 0 && (
            <button
              type="button"
              onClick={() => {
                setDraftSupplierId(null);
                setShowCreateModal(true);
              }}
              disabled={!isOnline}
              className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-slate-950 font-semibold text-xs cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              New Purchase Order
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3">
          {filteredOrders.map((po) => {
            const progress = computePurchaseOrderProgress(po);
            const isOpen = po.status === 'ordered' || po.status === 'partial';
            const statusText =
              po.status === 'ordered'
                ? 'Ordered'
                : po.status === 'partial'
                  ? 'Partial Receipt'
                  : po.status === 'received'
                    ? 'Received'
                    : 'Cancelled';
            const statusTone =
              po.status === 'received'
                ? 'text-emerald-400'
                : po.status === 'partial'
                  ? 'text-amber-300'
                  : po.status === 'cancelled'
                    ? 'text-[#64748B]'
                    : 'text-[#CBD5E1]';

            const labelSeedCounts: Record<string, number> = {};
            let hasAnyUnitCost = false;
            let poOrderedCostCents = 0;
            for (const item of po.items) {
              const count = item.receivedQty > 0 ? item.receivedQty : item.orderedQty;
              if (count > 0) {
                labelSeedCounts[item.productId] = Math.min(100, count);
              }
              if (
                typeof item.unitCostCents === 'number' &&
                Number.isFinite(item.unitCostCents) &&
                item.unitCostCents >= 0
              ) {
                hasAnyUnitCost = true;
                poOrderedCostCents += Math.max(0, Math.round(item.orderedQty)) * Math.round(item.unitCostCents);
              }
            }

            return (
              <div
                key={po.id}
                data-testid={`po-card-${po.id}`}
                className="glass-panel border rounded-xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-4"
              >
                <div className="space-y-1.5 min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-mono font-semibold text-[#F1F5F9]">{po.poNumber}</span>
                    <span className="text-[#475569]" aria-hidden="true">
                      ·
                    </span>
                    <span className="font-medium text-[#CBD5E1]">{po.vendorName}</span>
                    <span className="text-[#475569]" aria-hidden="true">
                      ·
                    </span>
                    <span className={`font-medium ${statusTone}`}>{statusText}</span>
                    {progress.extraItemCount > 0 && (
                      <>
                        <span className="text-[#475569]" aria-hidden="true">
                          ·
                        </span>
                        <span className="text-amber-300 font-mono">
                          +{progress.extraItemCount} extra
                        </span>
                      </>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-3 text-xs text-[#94A3B8]">
                    <span className="font-mono tabular-nums text-[#CBD5E1]">
                      {progress.totalReceived}/{progress.totalOrdered} units received
                    </span>
                    <span className="text-[#475569]" aria-hidden="true">
                      ·
                    </span>
                    <span>
                      {po.items.length} SKU{po.items.length === 1 ? '' : 's'}
                    </span>
                    {hasAnyUnitCost && (
                      <>
                        <span className="text-[#475569]" aria-hidden="true">
                          ·
                        </span>
                        <span className="font-mono tabular-nums text-amber-300">
                          Est. {formatCents(poOrderedCostCents, store.currencySymbol)}
                        </span>
                      </>
                    )}
                    <span className="text-[#475569]" aria-hidden="true">
                      ·
                    </span>
                    <span>By {po.createdByName}</span>
                  </div>

                  {po.notes && (
                    <p className="text-xs text-[#64748B] truncate">{po.notes}</p>
                  )}

                  <div className="w-full max-w-sm h-1.5 rounded-full bg-white/10 overflow-hidden">
                    <div
                      className={`h-full transition-all ${
                        po.status === 'received' ? 'bg-emerald-500' : 'bg-amber-500'
                      }`}
                      style={{ width: `${progress.percentComplete}%` }}
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {po.status !== 'cancelled' && Object.keys(labelSeedCounts).length > 0 && (
                    <button
                      type="button"
                      onClick={() => onPrintLabels(labelSeedCounts)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg glass-surface border text-xs font-medium text-[#CBD5E1] hover:border-amber-500/60 hover:text-amber-300 cursor-pointer whitespace-nowrap"
                    >
                      <Barcode className="w-3.5 h-3.5" />
                      Print Labels
                    </button>
                  )}

                  {isOpen && (
                    <button
                      type="button"
                      onClick={() => setReceivingPoId(po.id)}
                      disabled={!isOnline}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-slate-950 font-semibold text-xs cursor-pointer whitespace-nowrap"
                    >
                      <ScanBarcode className="w-3.5 h-3.5" />
                      {po.status === 'partial' ? 'Continue Receiving' : 'Receive Shipment'}
                    </button>
                  )}

                  {po.status === 'received' && (
                    <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-400 px-2">
                      <ClipboardCheck className="w-3.5 h-3.5" />
                      Completed
                    </span>
                  )}

                  {po.status === 'ordered' && (
                    <button
                      type="button"
                      onClick={() => void handleCancelPo(po)}
                      disabled={cancellingId === po.id || !isOnline}
                      aria-label={`Cancel purchase order ${po.poNumber}`}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg glass-surface border text-xs font-medium text-[#94A3B8] hover:text-red-400 hover:border-red-500/40 disabled:opacity-40 cursor-pointer whitespace-nowrap"
                    >
                      <XCircle className="w-3.5 h-3.5" />
                      {cancellingId === po.id ? 'Cancelling...' : 'Cancel'}
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {showCreateModal && (
        <PurchaseOrderModal
          storeId={store.id}
          currencySymbol={store.currencySymbol}
          products={products}
          suppliers={suppliers}
          initialSupplierId={draftSupplierId}
          staffUid={staffUid}
          staffName={staffName}
          onCreated={(created) => {
            setOrders((prev) => [created, ...prev]);
          }}
          onClose={() => {
            setShowCreateModal(false);
            setDraftSupplierId(null);
          }}
        />
      )}
    </div>
  );
}
