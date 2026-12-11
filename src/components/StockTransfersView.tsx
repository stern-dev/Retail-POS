import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { DocumentData, QueryDocumentSnapshot } from 'firebase/firestore';
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  PackageCheck,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  Truck,
  X,
} from 'lucide-react';
import {
  Product,
  StockTransfer,
  StoreLocation,
} from '../types/pos';
import {
  StockTransferStatusFilter,
  computeTransferSummaryStats,
  exportStockTransfersCsv,
  filterStockTransfers,
  formatTransferTimestamp,
  getLocationKindLabel,
  getTransferStatusGroup,
  getTransferStatusMeta,
  getTransferStockImpactLabel,
  normalizeLocationsList,
} from '../lib/stockTransfers';
import {
  cancelStockTransfer,
  fetchStockTransfersPage,
  fetchStoreLocations,
  receiveStockTransfer,
  shipStockTransfer,
} from '../services/stockTransferService';
import { LocationManagerModal } from './LocationManagerModal';
import { StockTransferModal } from './StockTransferModal';

interface StockTransfersViewProps {
  storeId: string;
  storeName: string;
  products: Product[];
  isOnline: boolean;
  canManageCatalog: boolean;
  staffUid: string;
  staffName: string;
  onStockChanged?: () => void;
  onBackToCatalog: () => void;
}

export function StockTransfersView({
  storeId,
  storeName,
  products,
  isOnline,
  canManageCatalog,
  staffUid,
  staffName,
  onStockChanged,
  onBackToCatalog,
}: StockTransfersViewProps) {
  const [locations, setLocations] = useState<StoreLocation[]>(() =>
    normalizeLocationsList([], storeName),
  );
  const [transfers, setTransfers] = useState<StockTransfer[]>([]);
  const [lastDoc, setLastDoc] = useState<QueryDocumentSnapshot<DocumentData> | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [offlineFallback, setOfflineFallback] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<StockTransferStatusFilter>('all');
  const [fromLocationId, setFromLocationId] = useState<'all' | string>('all');
  const [toLocationId, setToLocationId] = useState<'all' | string>('all');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [busyTransferId, setBusyTransferId] = useState<string | null>(null);
  const [confirmCancelId, setConfirmCancelId] = useState<string | null>(null);

  const [showLocationManager, setShowLocationManager] = useState(false);
  const [showNewTransfer, setShowNewTransfer] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [locRes, trRes] = await Promise.all([
        fetchStoreLocations(storeId, storeName),
        fetchStockTransfersPage(storeId, null, 50),
      ]);
      setLocations(locRes.locations);
      setTransfers(trRes.transfers);
      setLastDoc(trRes.lastDoc);
      setHasMore(trRes.hasMore);
      setOfflineFallback(locRes.fromOfflineFallback || trRes.fromOfflineFallback);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load stock transfer log.');
    } finally {
      setLoading(false);
    }
  }, [storeId, storeName]);

  const reloadLocations = useCallback(async () => {
    try {
      const locRes = await fetchStoreLocations(storeId, storeName);
      setLocations(locRes.locations);
    } catch {
      // Keep current locations if refresh fails transiently
    }
  }, [storeId, storeName]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), 6000);
    return () => clearTimeout(timer);
  }, [notice]);

  const handleLoadMore = async () => {
    if (!hasMore || !lastDoc || loadingMore) return;
    setLoadingMore(true);
    setError(null);
    try {
      const page = await fetchStockTransfersPage(storeId, lastDoc, 50);
      setTransfers((prev) => [...prev, ...page.transfers]);
      setLastDoc(page.lastDoc);
      setHasMore(page.hasMore);
      setOfflineFallback(page.fromOfflineFallback);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load older stock transfers.');
    } finally {
      setLoadingMore(false);
    }
  };

  const summary = useMemo(() => computeTransferSummaryStats(transfers), [transfers]);

  const locationCodesById = useMemo(() => {
    const map = new Map<string, string>();
    for (const loc of locations) {
      map.set(loc.id, loc.code);
    }
    return map;
  }, [locations]);

  const filtered = useMemo(
    () =>
      filterStockTransfers(transfers, {
        search,
        status: statusFilter,
        fromLocationId,
        toLocationId,
        locationCodesById,
      }),
    [transfers, search, statusFilter, fromLocationId, toLocationId, locationCodesById],
  );

  const hasActiveFilters =
    search.trim().length > 0 ||
    statusFilter !== 'all' ||
    fromLocationId !== 'all' ||
    toLocationId !== 'all';

  const resetFilters = () => {
    setSearch('');
    setStatusFilter('all');
    setFromLocationId('all');
    setToLocationId('all');
  };

  const handleExportCsv = () => {
    if (filtered.length === 0) return;
    const csv = exportStockTransfersCsv(filtered, locations);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `stock-transfers-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleShip = async (transfer: StockTransfer) => {
    if (!canManageCatalog || !isOnline || busyTransferId) return;
    setBusyTransferId(transfer.id);
    setError(null);
    try {
      const updated = await shipStockTransfer(storeId, transfer.id, {
        staffUid,
        staffName,
      });
      setTransfers((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
      setNotice(
        updated.stockImpact === 'outbound_deducted'
          ? `Shipped ${updated.transferNumber} · Main Store stock deducted.`
          : `Shipped ${updated.transferNumber} · In transit to ${updated.toLocationName}.`,
      );
      if (updated.stockImpact === 'outbound_deducted') {
        onStockChanged?.();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to ship stock transfer.');
    } finally {
      setBusyTransferId(null);
    }
  };

  const handleReceive = async (transfer: StockTransfer) => {
    if (!canManageCatalog || !isOnline || busyTransferId) return;
    setBusyTransferId(transfer.id);
    setError(null);
    try {
      const updated = await receiveStockTransfer(storeId, transfer.id, {
        staffUid,
        staffName,
      });
      setTransfers((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
      setNotice(
        updated.stockImpact === 'inbound_added'
          ? `Received ${updated.transferNumber} · Added inbound units to Main Store.`
          : `Marked ${updated.transferNumber} received at ${updated.toLocationName}.`,
      );
      if (updated.stockImpact === 'inbound_added') {
        onStockChanged?.();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to mark transfer received.');
    } finally {
      setBusyTransferId(null);
    }
  };

  const handleCancel = async (transfer: StockTransfer) => {
    if (!canManageCatalog || !isOnline || busyTransferId) return;
    setBusyTransferId(transfer.id);
    setError(null);
    try {
      const updated = await cancelStockTransfer(storeId, transfer.id, {
        staffUid,
        staffName,
      });
      setConfirmCancelId(null);
      setTransfers((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
      setNotice(
        updated.stockImpact === 'outbound_restored'
          ? `Cancelled ${updated.transferNumber} · Restored outbound stock to Main Store.`
          : `Cancelled ${updated.transferNumber}.`,
      );
      if (updated.stockImpact === 'outbound_restored') {
        onStockChanged?.();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to cancel stock transfer.');
    } finally {
      setBusyTransferId(null);
    }
  };

  const activeLocations = useMemo(
    () => locations.filter((loc) => loc.active),
    [locations],
  );

  const activeStatusGroup = getTransferStatusGroup(statusFilter);

  return (
    <div className="space-y-4">
      {/* 4-Column Transfer KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-4 rounded-xl glass-panel border">
          <p className="text-xs text-[#94A3B8]">Logged Transfers</p>
          <p className="text-2xl font-mono font-semibold tabular-nums text-[#F1F5F9] mt-1">
            {summary.totalCount}
          </p>
        </div>
        <div className="p-4 rounded-xl glass-panel border">
          <p className="text-xs text-[#94A3B8]">Pending Dispatch</p>
          <p className="text-2xl font-mono font-semibold tabular-nums text-amber-300 mt-1">
            {summary.pendingCount}
          </p>
        </div>
        <div className="p-4 rounded-xl glass-panel border">
          <p className="text-xs text-[#94A3B8]">In Transit Units</p>
          <p className="text-2xl font-mono font-semibold tabular-nums text-sky-300 mt-1">
            {summary.inTransitUnits}
          </p>
        </div>
        <div className="p-4 rounded-xl glass-panel border">
          <p className="text-xs text-[#94A3B8]">Received Completed</p>
          <p className="text-2xl font-mono font-semibold tabular-nums text-sage-400 mt-1">
            {summary.receivedCount}
          </p>
        </div>
      </div>

      {/* Saved Locations Inline Metadata & Actions Toolbar */}
      <div className="flex flex-col xl:flex-row items-stretch xl:items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 flex-1">
          <div className="relative flex-1 min-w-[220px] max-w-sm">
            <Search className="w-4 h-4 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search transfer #, site/code, SKU, staff, or note..."
              aria-label="Search stock transfers"
              data-testid="transfers-search-input"
              className="w-full pl-10 pr-9 py-2 rounded-lg glass-panel border text-sm text-[#F1F5F9] focus:outline-none focus:border-amber-500"
            />
            {search.length > 0 && (
              <button
                type="button"
                onClick={() => setSearch('')}
                aria-label="Clear transfer search"
                data-testid="transfers-clear-search-btn"
                className="p-1 rounded text-[#94A3B8] hover:text-[#F1F5F9] absolute right-2 top-1/2 -translate-y-1/2 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <select
            value={fromLocationId}
            onChange={(e) => setFromLocationId(e.target.value)}
            aria-label="Filter transfers by source location"
            data-testid="transfers-from-filter"
            className="px-3 py-2 rounded-lg glass-panel border text-xs font-medium text-[#F1F5F9] focus:outline-none focus:border-amber-500 whitespace-nowrap shrink-0"
          >
            <option value="all">From: All Locations</option>
            {locations.map((loc) => (
              <option key={loc.id} value={loc.id}>
                From: {loc.name} ({loc.code}){loc.active ? '' : ' · Archived'}
              </option>
            ))}
          </select>

          <select
            value={toLocationId}
            onChange={(e) => setToLocationId(e.target.value)}
            aria-label="Filter transfers by destination location"
            data-testid="transfers-to-filter"
            className="px-3 py-2 rounded-lg glass-panel border text-xs font-medium text-[#F1F5F9] focus:outline-none focus:border-amber-500 whitespace-nowrap shrink-0"
          >
            <option value="all">To: All Locations</option>
            {locations.map((loc) => (
              <option key={loc.id} value={loc.id}>
                To: {loc.name} ({loc.code}){loc.active ? '' : ' · Archived'}
              </option>
            ))}
          </select>

          <div
            role="tablist"
            aria-label="Filter transfers by status group"
            data-testid="transfers-status-pills"
            className="inline-flex items-center gap-1 p-1 rounded-lg glass-panel border shrink-0"
          >
            {(
              [
                {
                  id: 'all',
                  targetFilter: 'all',
                  label: 'All',
                  activeText: 'text-[#F1F5F9]',
                  testId: 'transfers-status-pill-all',
                },
                {
                  id: 'pending_group',
                  targetFilter: 'pending_group',
                  label: 'Pending',
                  activeText: 'text-amber-300',
                  testId: 'transfers-status-pill-pending',
                },
                {
                  id: 'received',
                  targetFilter: 'received',
                  label: 'Completed',
                  activeText: 'text-sage-300',
                  testId: 'transfers-status-pill-completed',
                },
                {
                  id: 'cancelled',
                  targetFilter: 'cancelled',
                  label: 'Cancelled',
                  activeText: 'text-red-300',
                  testId: 'transfers-status-pill-cancelled',
                },
              ] as const
            ).map((tab) => {
              const isSelected = activeStatusGroup === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={isSelected}
                  data-testid={tab.testId}
                  onClick={() => setStatusFilter(tab.targetFilter)}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    isSelected
                      ? `bg-[#242936] ${tab.activeText}`
                      : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                  }`}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as StockTransferStatusFilter)}
            aria-label="Filter transfers by status"
            data-testid="transfers-status-filter"
            className="px-3 py-2 rounded-lg glass-panel border text-xs font-medium text-[#F1F5F9] focus:outline-none focus:border-amber-500 whitespace-nowrap shrink-0"
          >
            <option value="all">All Statuses</option>
            <option value="pending_group">Pending &amp; In Transit</option>
            <option value="pending">Pending Only</option>
            <option value="in_transit">In Transit</option>
            <option value="received">Completed</option>
            <option value="cancelled">Cancelled</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2 justify-between xl:justify-end">
          <button
            type="button"
            onClick={() => void loadData()}
            disabled={loading || !isOnline}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg glass-surface border text-xs font-medium text-[#CBD5E1] hover:text-[#F1F5F9] disabled:opacity-40 cursor-pointer whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>

          <button
            type="button"
            data-testid="transfers-export-csv-btn"
            onClick={handleExportCsv}
            disabled={filtered.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg glass-surface border text-xs font-medium text-[#CBD5E1] hover:border-amber-500/60 hover:text-amber-300 disabled:opacity-40 cursor-pointer whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            Export CSV
          </button>

          {canManageCatalog && (
            <>
              <button
                type="button"
                data-testid="manage-locations-btn"
                onClick={() => setShowLocationManager(true)}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg glass-surface border text-xs font-medium text-[#F1F5F9] hover:border-amber-500/60 cursor-pointer whitespace-nowrap shrink-0"
              >
                <Building2 className="w-3.5 h-3.5 text-amber-400" />
                Manage Locations
              </button>

              <button
                type="button"
                data-testid="new-stock-transfer-btn"
                disabled={!isOnline}
                onClick={() => setShowNewTransfer(true)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-slate-950 font-semibold text-xs cursor-pointer whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                New Transfer
              </button>
            </>
          )}
        </div>
      </div>

      {/* Inline Metadata Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#94A3B8]">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <span className="font-mono tabular-nums text-[#CBD5E1]">
            Showing {filtered.length} of {transfers.length} loaded
          </span>
          <span aria-hidden="true">·</span>
          <span className="truncate">
            Active Sites:{' '}
            <strong className="font-medium text-[#CBD5E1]">
              {activeLocations.map((l) => `${l.name} (${l.code})`).join(' · ')}
            </strong>
          </span>
          {!canManageCatalog && (
            <>
              <span aria-hidden="true">·</span>
              <span className="text-[#94A3B8]">View-only cashier access</span>
            </>
          )}
          {hasActiveFilters && (
            <>
              <span aria-hidden="true">·</span>
              <button
                type="button"
                onClick={resetFilters}
                className="text-amber-400 hover:text-amber-300 font-medium cursor-pointer"
              >
                Clear filters
              </button>
            </>
          )}
        </div>
      </div>

      {notice && (
        <div
          role="status"
          aria-live="polite"
          className="px-4 py-3 rounded-xl bg-sage-500/12 border border-sage-500/35 text-xs text-sage-200 flex items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <CheckCircle2 className="w-4 h-4 text-sage-400 shrink-0" />
            <span className="font-medium text-[#F1F5F9]">{notice}</span>
          </div>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="inline-flex items-center gap-1 text-sage-300 hover:text-[#F1F5F9] font-medium cursor-pointer whitespace-nowrap"
          >
            <X className="w-3.5 h-3.5" />
            Dismiss
          </button>
        </div>
      )}

      {(!isOnline || offlineFallback) && (
        <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/30 text-xs text-amber-300 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>
            Offline mode active. Reconnect to sync locations and record stock transfers.
          </span>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-xs text-red-300 flex items-center justify-between gap-3"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void loadData()}
            className="px-2.5 py-1 rounded bg-red-500/20 text-red-200 hover:bg-red-500/30 font-medium cursor-pointer whitespace-nowrap"
          >
            Retry
          </button>
        </div>
      )}

      {/* Stock Transfers Ledger Table */}
      <div className="glass-panel border rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-white/[0.08] text-xs font-medium text-[#94A3B8] glass-inset">
                <th className="py-3 px-4">Transfer & Time</th>
                <th className="py-3 px-4">Route</th>
                <th className="py-3 px-4">Manifest</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4">Catalog Impact</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#242936] text-sm">
              {loading ? (
                Array.from({ length: 4 }).map((_, idx) => (
                  <tr key={idx} className="animate-pulse">
                    <td className="py-3.5 px-4">
                      <div className="h-3.5 w-28 rounded bg-white/10" />
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="h-3.5 w-44 rounded bg-white/10" />
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="h-3.5 w-32 rounded bg-white/10" />
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="h-3.5 w-20 rounded bg-white/10" />
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="h-3.5 w-36 rounded bg-white/10" />
                    </td>
                    <td className="py-3.5 px-4 text-right">
                      <div className="h-3.5 w-20 ml-auto rounded bg-white/10" />
                    </td>
                  </tr>
                ))
              ) : transfers.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-12 px-4 text-center">
                    <Truck className="w-6 h-6 text-[#64748B] mx-auto mb-2" />
                    <p className="text-sm font-medium text-[#CBD5E1]">
                      No stock transfers logged yet
                    </p>
                    <p className="text-xs text-[#64748B] mt-1">
                      Track stock movements between Main Store, warehouses, and sister retail sites.
                    </p>
                    <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                      {canManageCatalog ? (
                        <>
                          <button
                            type="button"
                            onClick={() => setShowLocationManager(true)}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg glass-surface border text-xs font-medium text-[#F1F5F9] hover:border-amber-500/60 cursor-pointer"
                          >
                            <Building2 className="w-3.5 h-3.5 text-amber-400" />
                            Configure Locations
                          </button>
                          <button
                            type="button"
                            disabled={!isOnline}
                            onClick={() => setShowNewTransfer(true)}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-slate-950 font-semibold text-xs cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            New Transfer
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          onClick={onBackToCatalog}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg glass-surface border text-xs font-medium text-[#F1F5F9] hover:border-amber-500/60 cursor-pointer"
                        >
                          Go to Catalog
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-10 px-4 text-center">
                    <p className="text-xs text-[#94A3B8]">
                      No stock transfers match your current search or filters.
                    </p>
                    <button
                      type="button"
                      onClick={resetFilters}
                      className="mt-3 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg glass-surface border text-xs font-medium text-amber-300 hover:border-amber-500/60 cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Reset Filters
                    </button>
                  </td>
                </tr>
              ) : (
                filtered.map((tr) => {
                  const statusMeta = getTransferStatusMeta(tr.status);
                  const isExpanded = expandedId === tr.id;
                  const isBusy = busyTransferId === tr.id;
                  const firstItem = tr.items[0];
                  return (
                    <React.Fragment key={tr.id}>
                      <tr
                        data-testid={`transfer-row-${tr.id}`}
                        className="hover:bg-[#171B23]/60 transition-colors"
                      >
                        <td className="py-3 px-4 whitespace-nowrap">
                          <p className="font-mono text-xs font-semibold text-[#F1F5F9]">
                            {tr.transferNumber}
                          </p>
                          <p className="font-mono tabular-nums text-[11px] text-[#94A3B8]">
                            {formatTransferTimestamp(tr.createdAt)} · {tr.createdByName}
                          </p>
                        </td>

                        <td className="py-3 px-4 text-xs">
                          <div className="flex items-center gap-1.5 text-[#F1F5F9] font-medium">
                            <span>{tr.fromLocationName}</span>
                            <ArrowRight
                              className="w-3.5 h-3.5 text-amber-400 shrink-0"
                              aria-hidden="true"
                            />
                            <span>{tr.toLocationName}</span>
                          </div>
                        </td>

                        <td className="py-3 px-4 text-xs">
                          <p className="font-mono tabular-nums text-[#F1F5F9]">
                            {tr.items.length} SKU{tr.items.length === 1 ? '' : 's'} ·{' '}
                            {tr.totalUnits} unit{tr.totalUnits === 1 ? '' : 's'}
                          </p>
                          {firstItem && (
                            <p className="text-[11px] text-[#94A3B8] truncate max-w-xs">
                              {firstItem.productName} ×{firstItem.quantity}
                              {tr.items.length > 1 ? ` +${tr.items.length - 1} more` : ''}
                            </p>
                          )}
                        </td>

                        <td className="py-3 px-4 text-xs whitespace-nowrap">
                          <span className={`font-semibold ${statusMeta.toneClass}`}>
                            {statusMeta.label}
                          </span>
                        </td>

                        <td className="py-3 px-4 text-xs text-[#CBD5E1] whitespace-nowrap">
                          {getTransferStockImpactLabel(tr.stockImpact)}
                        </td>

                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            {canManageCatalog && tr.status === 'pending' && (
                              <button
                                type="button"
                                disabled={!isOnline || isBusy}
                                data-testid={`transfer-ship-btn-${tr.id}`}
                                onClick={() => void handleShip(tr)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-slate-950 font-semibold text-[11px] cursor-pointer whitespace-nowrap"
                              >
                                <Send className="w-3 h-3" />
                                Ship
                              </button>
                            )}

                            {canManageCatalog && tr.status === 'in_transit' && (
                              <button
                                type="button"
                                disabled={!isOnline || isBusy}
                                data-testid={`transfer-receive-btn-${tr.id}`}
                                onClick={() => void handleReceive(tr)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-sage-500 hover:bg-sage-400 disabled:opacity-40 text-slate-950 font-semibold text-[11px] cursor-pointer whitespace-nowrap"
                              >
                                <PackageCheck className="w-3 h-3" />
                                Mark Received
                              </button>
                            )}

                            {canManageCatalog &&
                              (tr.status === 'pending' || tr.status === 'in_transit') &&
                              (confirmCancelId === tr.id ? (
                                <button
                                  type="button"
                                  disabled={!isOnline || isBusy}
                                  data-testid={`transfer-confirm-cancel-btn-${tr.id}`}
                                  onClick={() => void handleCancel(tr)}
                                  className="px-2.5 py-1 rounded bg-red-500/20 text-red-300 hover:bg-red-500/30 text-[11px] font-medium cursor-pointer whitespace-nowrap"
                                >
                                  Confirm Cancel
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  disabled={!isOnline || isBusy}
                                  data-testid={`transfer-cancel-btn-${tr.id}`}
                                  onClick={() => setConfirmCancelId(tr.id)}
                                  className="px-2.5 py-1 rounded glass-surface border text-[11px] font-medium text-[#94A3B8] hover:text-red-300 cursor-pointer whitespace-nowrap"
                                >
                                  Cancel
                                </button>
                              ))}

                            <button
                              type="button"
                              onClick={() => setExpandedId(isExpanded ? null : tr.id)}
                              aria-label={
                                isExpanded
                                  ? `Hide details for ${tr.transferNumber}`
                                  : `Show details for ${tr.transferNumber}`
                              }
                              className="p-1.5 rounded text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-[#090B0E] cursor-pointer"
                            >
                              {isExpanded ? (
                                <ChevronUp className="w-3.5 h-3.5" />
                              ) : (
                                <ChevronDown className="w-3.5 h-3.5" />
                              )}
                            </button>
                          </div>
                        </td>
                      </tr>

                      {isExpanded && (
                        <tr className="bg-[#0D1015]/85">
                          <td colSpan={6} className="px-4 py-3.5 text-xs">
                            <div className="grid grid-cols-1 md:grid-cols-12 gap-4">
                              <div className="md:col-span-7 space-y-1.5">
                                <p className="font-medium text-[#CBD5E1]">Line Items</p>
                                <div className="rounded-lg border border-white/[0.06] divide-y divide-white/[0.06]">
                                  {tr.items.map((item) => (
                                    <div
                                      key={`${tr.id}-${item.productId}`}
                                      className="px-3 py-2 flex items-center justify-between gap-2"
                                    >
                                      <div className="min-w-0">
                                        <span className="font-medium text-[#F1F5F9]">
                                          {item.productName}
                                        </span>{' '}
                                        <span className="font-mono text-[11px] text-[#94A3B8]">
                                          ({item.sku})
                                        </span>
                                      </div>
                                      <span className="font-mono tabular-nums font-semibold text-[#F1F5F9] shrink-0">
                                        ×{item.quantity}
                                      </span>
                                    </div>
                                  ))}
                                </div>
                              </div>

                              <div className="md:col-span-5 space-y-1.5 text-[#94A3B8]">
                                <p className="font-medium text-[#CBD5E1]">Audit Trail</p>
                                <p>
                                  Created by <strong className="text-[#F1F5F9]">{tr.createdByName}</strong> ·{' '}
                                  {formatTransferTimestamp(tr.createdAt)}
                                </p>
                                {tr.shippedByName && (
                                  <p>
                                    Shipped by <strong className="text-[#F1F5F9]">{tr.shippedByName}</strong> ·{' '}
                                    {formatTransferTimestamp(tr.shippedAt)}
                                  </p>
                                )}
                                {tr.receivedByName && (
                                  <p>
                                    Received by <strong className="text-[#F1F5F9]">{tr.receivedByName}</strong> ·{' '}
                                    {formatTransferTimestamp(tr.receivedAt)}
                                  </p>
                                )}
                                {tr.cancelledByName && (
                                  <p>
                                    Cancelled by <strong className="text-[#F1F5F9]">{tr.cancelledByName}</strong> ·{' '}
                                    {formatTransferTimestamp(tr.cancelledAt)}
                                  </p>
                                )}
                                {tr.notes && (
                                  <p className="pt-1 text-[#CBD5E1]">Note: {tr.notes}</p>
                                )}
                                <p className="text-[11px] text-[#64748B] pt-1">
                                  Sites:{' '}
                                  {locations
                                    .filter(
                                      (loc) =>
                                        loc.id === tr.fromLocationId || loc.id === tr.toLocationId,
                                    )
                                    .map((loc) => `${loc.name} (${getLocationKindLabel(loc.kind)})`)
                                    .join(' → ') ||
                                    `${tr.fromLocationName} → ${tr.toLocationName}`}
                                </p>
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {hasMore && (
        <div className="flex justify-center">
          <button
            type="button"
            onClick={() => void handleLoadMore()}
            disabled={loadingMore || !isOnline}
            className="px-4 py-2 rounded-lg glass-surface border text-xs font-medium text-[#CBD5E1] hover:text-[#F1F5F9] disabled:opacity-40 cursor-pointer"
          >
            {loadingMore ? 'Loading older transfers...' : 'Load Older Transfers'}
          </button>
        </div>
      )}

      {canManageCatalog && showLocationManager && (
        <LocationManagerModal
          storeId={storeId}
          storeName={storeName}
          locations={locations}
          isOnline={isOnline}
          onChanged={() => {
            void reloadLocations();
            setNotice('Store locations updated.');
          }}
          onClose={() => setShowLocationManager(false)}
        />
      )}

      {canManageCatalog && showNewTransfer && (
        <StockTransferModal
          storeId={storeId}
          storeName={storeName}
          products={products}
          locations={locations}
          isOnline={isOnline}
          staffUid={staffUid}
          staffName={staffName}
          onOpenLocations={() => {
            setShowNewTransfer(false);
            setShowLocationManager(true);
          }}
          onCreated={(created) => {
            setShowNewTransfer(false);
            setTransfers((prev) => [created, ...prev.filter((t) => t.id !== created.id)]);
            setNotice(
              created.status === 'in_transit'
                ? `Logged & shipped ${created.transferNumber} (${created.totalUnits} units).`
                : `Saved pending transfer ${created.transferNumber} (${created.totalUnits} units).`,
            );
            if (created.stockImpact === 'outbound_deducted') {
              onStockChanged?.();
            }
          }}
          onClose={() => setShowNewTransfer(false)}
        />
      )}
    </div>
  );
}
