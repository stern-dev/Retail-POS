import { useCallback, useEffect, useMemo, useState } from 'react';
import { DocumentData, QueryDocumentSnapshot } from 'firebase/firestore';
import {
  ArrowLeftRight,
  AlertTriangle,
  Download,
  History,
  RefreshCw,
  RotateCcw,
  Search,
} from 'lucide-react';
import {
  Product,
  StockAdjustment,
  StockAdjustmentReason,
  StockAdjustmentSource,
} from '../types/pos';
import {
  exportStockAdjustmentsCsv,
  filterStockAdjustments,
  formatAdjustmentTimestamp,
  getStockAdjustmentReasonMeta,
  getStockAdjustmentSourceLabel,
  STOCK_ADJUSTMENT_REASON_OPTIONS,
} from '../lib/stockAdjustment';
import { fetchStockAdjustmentsPage } from '../services/posService';
import { StockTransfersView } from './StockTransfersView';

interface StockAdjustmentLogProps {
  storeId: string;
  storeName?: string;
  products?: Product[];
  isOnline: boolean;
  canManageCatalog?: boolean;
  staffUid?: string;
  staffName?: string;
  refreshNonce?: number;
  onStockChanged?: () => void;
  onBackToCatalog: () => void;
}

type DirectionFilter = 'all' | 'increase' | 'decrease';
type LogSubView = 'adjustments' | 'transfers';

export function StockAdjustmentLog({
  storeId,
  storeName = 'Main Store',
  products = [],
  isOnline,
  canManageCatalog = true,
  staffUid = 'manager',
  staffName = 'Manager',
  refreshNonce = 0,
  onStockChanged,
  onBackToCatalog,
}: StockAdjustmentLogProps) {
  const [logMode, setLogMode] = useState<LogSubView>('adjustments');
  const [entries, setEntries] = useState<StockAdjustment[]>([]);
  const [lastDoc, setLastDoc] = useState<QueryDocumentSnapshot<DocumentData> | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [offlineFallback, setOfflineFallback] = useState(false);

  const [search, setSearch] = useState('');
  const [reasonFilter, setReasonFilter] = useState<'all' | StockAdjustmentReason>('all');
  const [sourceFilter, setSourceFilter] = useState<'all' | StockAdjustmentSource>('all');
  const [directionFilter, setDirectionFilter] = useState<DirectionFilter>('all');

  const loadInitial = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const page = await fetchStockAdjustmentsPage(storeId, null, 100);
      setEntries(page.adjustments);
      setLastDoc(page.lastDoc);
      setHasMore(page.hasMore);
      setOfflineFallback(page.fromOfflineFallback);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load stock adjustment history.');
    } finally {
      setLoading(false);
    }
  }, [storeId]);

  useEffect(() => {
    void loadInitial();
  }, [loadInitial, refreshNonce]);

  const handleLoadMore = async () => {
    if (!hasMore || !lastDoc || loadingMore) return;
    setLoadingMore(true);
    setError(null);
    try {
      const page = await fetchStockAdjustmentsPage(storeId, lastDoc, 100);
      setEntries((prev) => [...prev, ...page.adjustments]);
      setLastDoc(page.lastDoc);
      setHasMore(page.hasMore);
      setOfflineFallback(page.fromOfflineFallback);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load older adjustment entries.');
    } finally {
      setLoadingMore(false);
    }
  };

  const filtered = useMemo(
    () =>
      filterStockAdjustments(entries, {
        search,
        reason: reasonFilter,
        source: sourceFilter,
        direction: directionFilter,
      }),
    [entries, search, reasonFilter, sourceFilter, directionFilter],
  );

  const netDelta = useMemo(
    () => filtered.reduce((acc, item) => acc + item.deltaQty, 0),
    [filtered],
  );

  const hasActiveFilters =
    search.trim().length > 0 ||
    reasonFilter !== 'all' ||
    sourceFilter !== 'all' ||
    directionFilter !== 'all';

  const resetFilters = () => {
    setSearch('');
    setReasonFilter('all');
    setSourceFilter('all');
    setDirectionFilter('all');
  };

  const handleExportCsv = () => {
    if (filtered.length === 0) return;
    const csv = exportStockAdjustmentsCsv(filtered);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `stock-adjustment-log-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-4">
      {/* Combined Log View Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          role="tablist"
          aria-label="Inventory log view mode"
          className="inline-flex items-center gap-1 p-1 rounded-lg glass-panel border"
        >
          <button
            type="button"
            role="tab"
            aria-selected={logMode === 'adjustments'}
            data-testid="log-mode-adjustments"
            onClick={() => setLogMode('adjustments')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              logMode === 'adjustments'
                ? 'bg-[#242936] text-sage-300'
                : 'text-[#94A3B8] hover:text-[#F1F5F9]'
            }`}
          >
            <History className="w-3.5 h-3.5" />
            Stock Adjustments
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={logMode === 'transfers'}
            data-testid="log-mode-transfers"
            onClick={() => setLogMode('transfers')}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              logMode === 'transfers'
                ? 'bg-[#242936] text-amber-300'
                : 'text-[#94A3B8] hover:text-[#F1F5F9]'
            }`}
          >
            <ArrowLeftRight className="w-3.5 h-3.5" />
            Stock Transfers
          </button>
        </div>

        <p className="text-xs text-[#94A3B8]">
          {logMode === 'adjustments'
            ? 'Audit quantity edits, purchase order receipts, and transfer stock movements.'
            : 'Track stock movement manifests between Main Store and saved locations or warehouses.'}
        </p>
      </div>

      {logMode === 'transfers' ? (
        <StockTransfersView
          storeId={storeId}
          storeName={storeName}
          products={products}
          isOnline={isOnline}
          canManageCatalog={canManageCatalog}
          staffUid={staffUid}
          staffName={staffName}
          onStockChanged={onStockChanged}
          onBackToCatalog={onBackToCatalog}
        />
      ) : (
        <>
          {/* Search, Filter & Export Toolbar */}
      <div className="flex flex-col xl:flex-row items-stretch xl:items-center justify-between gap-3">
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 flex-1">
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search SKU, product, staff, or note..."
              aria-label="Search adjustment log"
              className="w-full pl-10 pr-4 py-2 rounded-lg glass-panel border text-sm text-[#F1F5F9] focus:outline-none focus:border-sage-500"
            />
          </div>

          <select
            value={reasonFilter}
            onChange={(e) => setReasonFilter(e.target.value as 'all' | StockAdjustmentReason)}
            aria-label="Filter by reason code"
            className="px-3 py-2 rounded-lg glass-panel border text-xs font-medium text-[#F1F5F9] focus:outline-none focus:border-sage-500"
          >
            <option value="all">All Reasons</option>
            {STOCK_ADJUSTMENT_REASON_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>

          <select
            value={sourceFilter}
            onChange={(e) => setSourceFilter(e.target.value as 'all' | StockAdjustmentSource)}
            aria-label="Filter by adjustment source"
            className="px-3 py-2 rounded-lg glass-panel border text-xs font-medium text-[#F1F5F9] focus:outline-none focus:border-sage-500"
          >
            <option value="all">All Sources</option>
            <option value="quick_button">Quick Action</option>
            <option value="stocktake">Stocktake Sheet</option>
            <option value="editor">Product Editor</option>
            <option value="purchase_order">Purchase Order</option>
            <option value="stock_transfer">Stock Transfer</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-2 justify-between xl:justify-end">
          <div className="flex items-center gap-1 p-1 rounded-lg glass-panel border">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'increase', label: 'Added (+)' },
                { id: 'decrease', label: 'Removed (-)' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setDirectionFilter(tab.id)}
                className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  directionFilter === tab.id
                    ? 'bg-[#242936] text-sage-300'
                    : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => void loadInitial()}
            disabled={loading || !isOnline}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg glass-surface border text-xs font-medium text-[#CBD5E1] hover:text-[#F1F5F9] disabled:opacity-40 cursor-pointer whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>

          <button
            type="button"
            onClick={handleExportCsv}
            disabled={filtered.length === 0}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg glass-surface border text-xs font-medium text-[#CBD5E1] hover:border-amber-500/60 hover:text-amber-300 disabled:opacity-40 cursor-pointer whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            Export CSV
          </button>
        </div>
      </div>

      {/* Inline Metadata Strip (Unboxed text with · separators) */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#94A3B8]">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono tabular-nums text-[#CBD5E1]">
            Showing {filtered.length} of {entries.length} loaded
          </span>
          <span aria-hidden="true">·</span>
          <span>
            Net change:{' '}
            <strong
              className={`font-mono tabular-nums ${
                netDelta > 0 ? 'text-sage-400' : netDelta < 0 ? 'text-red-400' : 'text-[#F1F5F9]'
              }`}
            >
              {netDelta > 0 ? `+${netDelta}` : netDelta}
            </strong>
          </span>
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

      {(!isOnline || offlineFallback) && (
        <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/30 text-xs text-amber-300 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>
            Offline mode active. Reconnect to load the latest stock adjustment audit history.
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
            onClick={() => void loadInitial()}
            className="px-2.5 py-1 rounded bg-red-500/20 text-red-200 hover:bg-red-500/30 font-medium cursor-pointer whitespace-nowrap"
          >
            Retry
          </button>
        </div>
      )}

      {/* Adjustment History Table */}
      <div className="glass-panel border rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-white/[0.08] text-xs font-medium text-[#94A3B8] glass-inset">
                <th className="py-3 px-4">Time</th>
                <th className="py-3 px-4">SKU & Product</th>
                <th className="py-3 px-4">Reason & Note</th>
                <th className="py-3 px-4">Source & Staff</th>
                <th className="py-3 px-4 text-right">Qty Change</th>
                <th className="py-3 px-4 text-right">Delta</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#242936] text-sm">
              {loading ? (
                Array.from({ length: 5 }).map((_, idx) => (
                  <tr key={idx} className="animate-pulse">
                    <td className="py-3.5 px-4">
                      <div className="h-3.5 w-24 rounded bg-white/10" />
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="h-3.5 w-40 rounded bg-white/10" />
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="h-3.5 w-32 rounded bg-white/10" />
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="h-3.5 w-28 rounded bg-white/10" />
                    </td>
                    <td className="py-3.5 px-4 text-right">
                      <div className="h-3.5 w-16 ml-auto rounded bg-white/10" />
                    </td>
                    <td className="py-3.5 px-4 text-right">
                      <div className="h-3.5 w-10 ml-auto rounded bg-white/10" />
                    </td>
                  </tr>
                ))
              ) : entries.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-12 px-4 text-center">
                    <History className="w-6 h-6 text-[#64748B] mx-auto mb-2" />
                    <p className="text-sm font-medium text-[#CBD5E1]">
                      No manual stock adjustments recorded yet
                    </p>
                    <p className="text-xs text-[#64748B] mt-1">
                      Quantity edits from quick row buttons, Stocktake Sheet, and the Product Editor appear here with reason codes.
                    </p>
                    <button
                      type="button"
                      onClick={onBackToCatalog}
                      className="mt-4 inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg glass-surface border text-xs font-medium text-[#F1F5F9] hover:border-amber-500/60 cursor-pointer"
                    >
                      Go to Catalog
                    </button>
                  </td>
                </tr>
              ) : filtered.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-10 px-4 text-center">
                    <p className="text-xs text-[#94A3B8]">
                      No stock adjustment entries match your current search or filters.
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
                filtered.map((entry) => {
                  const reasonMeta = getStockAdjustmentReasonMeta(entry.reasonCode);
                  const reasonColor =
                    reasonMeta.tone === 'positive'
                      ? 'text-sage-400'
                      : reasonMeta.tone === 'negative'
                        ? 'text-red-400'
                        : 'text-[#CBD5E1]';

                  return (
                    <tr key={entry.id} className="hover:bg-[#171B23]/60 transition-colors">
                      <td className="py-3 px-4 font-mono tabular-nums text-xs text-[#94A3B8] whitespace-nowrap">
                        {formatAdjustmentTimestamp(entry.createdAt)}
                      </td>
                      <td className="py-3 px-4">
                        <p className="font-medium text-[#F1F5F9]">{entry.productName}</p>
                        <p className="font-mono text-[11px] text-[#64748B]">{entry.sku}</p>
                      </td>
                      <td className="py-3 px-4 text-xs">
                        <span className={`font-medium ${reasonColor}`}>{reasonMeta.label}</span>
                        {entry.note && (
                          <span className="text-[#94A3B8]">
                            {' '}
                            · {entry.note}
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-xs text-[#94A3B8] whitespace-nowrap">
                        <span className="text-[#CBD5E1]">
                          {getStockAdjustmentSourceLabel(entry.source)}
                        </span>
                        {entry.purchaseOrderNumber && (
                          <span className="font-mono text-[#CBD5E1]">
                            {' '}
                            ({entry.purchaseOrderNumber})
                          </span>
                        )}
                        {entry.stockTransferNumber && (
                          <span className="font-mono text-[#CBD5E1]">
                            {' '}
                            ({entry.stockTransferNumber})
                          </span>
                        )}
                        <span aria-hidden="true"> · </span>
                        <span>{entry.staffName}</span>
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-xs text-[#CBD5E1] whitespace-nowrap">
                        {entry.previousQty} → {entry.newQty}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-xs font-semibold whitespace-nowrap">
                        {entry.deltaQty > 0 ? (
                          <span className="text-sage-400">+{entry.deltaQty}</span>
                        ) : (
                          <span className="text-red-400">{entry.deltaQty}</span>
                        )}
                      </td>
                    </tr>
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
            {loadingMore ? 'Loading older entries...' : 'Load Older Entries'}
          </button>
        </div>
      )}
        </>
      )}
    </div>
  );
}
