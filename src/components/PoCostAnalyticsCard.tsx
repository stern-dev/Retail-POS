import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Building2,
  ClipboardList,
  DollarSign,
  Loader2,
  RefreshCw,
  TrendingUp,
} from 'lucide-react';
import { formatCents } from '../lib/format';
import {
  computeGrossMarginReport,
  computePurchaseOrderCostSummary,
  computeSupplierSpendMarginComparison,
} from '../lib/poCostAnalytics';
import { fetchPurchaseOrders, fetchSuppliers } from '../services/posService';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { Order, Product, PurchaseOrder, Store, Supplier } from '../types/pos';
import { SupplierSpendMarginChart } from './SupplierSpendMarginChart';

interface PoCostAnalyticsCardProps {
  store: Store;
  products: Product[];
  scopedOrders: Order[];
  dateScopeLabel: string;
  startMs?: number | null;
  endMs?: number | null;
}

export function PoCostAnalyticsCard({
  store,
  products,
  scopedOrders,
  dateScopeLabel,
  startMs = null,
  endMs = null,
}: PoCostAnalyticsCardProps) {
  const isOnline = useOnlineStatus();
  const [purchaseOrders, setPurchaseOrders] = useState<PurchaseOrder[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [loading, setLoading] = useState(false);
  const [offlineFallback, setOfflineFallback] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadProcurementData = useCallback(async () => {
    if (!isOnline) {
      setOfflineFallback(true);
      setLoading(false);
      return;
    }

    const hasPoFetch = typeof fetchPurchaseOrders === 'function';
    const hasSupFetch = typeof fetchSuppliers === 'function';
    if (!hasPoFetch && !hasSupFetch) {
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);
    setOfflineFallback(false);

    try {
      const [poRes, supRes] = await Promise.all([
        hasPoFetch
          ? fetchPurchaseOrders(store.id, 150)
          : Promise.resolve({ purchaseOrders: [] as PurchaseOrder[], fromOfflineFallback: false }),
        hasSupFetch
          ? fetchSuppliers(store.id, 150)
          : Promise.resolve({ suppliers: [] as Supplier[], fromOfflineFallback: false }),
      ]);
      setPurchaseOrders(poRes.purchaseOrders);
      setSuppliers(supRes.suppliers);
      setOfflineFallback(poRes.fromOfflineFallback || supRes.fromOfflineFallback);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Unable to load procurement analytics right now.',
      );
    } finally {
      setLoading(false);
    }
  }, [store.id, isOnline]);

  useEffect(() => {
    void loadProcurementData();
  }, [loadProcurementData]);

  const grossMargin = useMemo(
    () => computeGrossMarginReport(scopedOrders, products),
    [scopedOrders, products],
  );

  const poSummary = useMemo(
    () =>
      computePurchaseOrderCostSummary({
        purchaseOrders,
        suppliers,
        startMs,
        endMs,
      }),
    [purchaseOrders, suppliers, startMs, endMs],
  );

  const supplierComparison = useMemo(
    () =>
      computeSupplierSpendMarginComparison({
        orders: scopedOrders,
        products,
        purchaseOrders,
        suppliers,
        poSummary,
        startMs,
        endMs,
      }),
    [scopedOrders, products, purchaseOrders, suppliers, poSummary, startMs, endMs],
  );

  return (
    <section
      aria-labelledby="po-cost-analytics-heading"
      data-testid="po-cost-analytics-card"
      className="p-5 rounded-xl glass-panel border space-y-5"
    >
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="po-cost-analytics-heading" className="text-base font-semibold text-[#F1F5F9]">
            Procurement Cost &amp; Gross Margin
          </h2>
          <p className="text-xs text-[#94A3B8] mt-0.5">
            {dateScopeLabel} · Costed coverage:{' '}
            <span className="font-mono tabular-nums text-[#CBD5E1]">
              {grossMargin.coveragePercent}%
            </span>{' '}
            of {grossMargin.totalSoldUnits} sold unit{grossMargin.totalSoldUnits === 1 ? '' : 's'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs">
          {loading && (
            <span className="inline-flex items-center gap-1.5 text-[#CBD5E1]">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-400" />
              Loading procurement data...
            </span>
          )}
          {offlineFallback && (
            <span className="text-amber-300">Offline mode · reconnect to refresh PO spend</span>
          )}
          <button
            type="button"
            onClick={() => void loadProcurementData()}
            disabled={loading || !isOnline}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg glass-surface border text-xs font-medium text-[#CBD5E1] hover:text-[#F1F5F9] disabled:opacity-40 cursor-pointer whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="px-4 py-2.5 rounded-lg bg-red-500/10 border border-red-500/30 text-xs text-red-300"
        >
          {error}
        </div>
      )}

      {/* 4-Column Financial & Procurement KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="p-4 rounded-xl glass-inset border">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs text-[#94A3B8]">Estimated COGS</p>
            <DollarSign className="w-3.5 h-3.5 text-[#94A3B8] shrink-0" aria-hidden="true" />
          </div>
          <p
            data-testid="po-analytics-cogs"
            className="text-2xl font-mono font-semibold tabular-nums text-[#F1F5F9] mt-1"
          >
            {formatCents(grossMargin.estimatedCogsCents, store.currencySymbol)}
          </p>
          <p className="text-[11px] font-mono tabular-nums text-[#94A3B8] mt-1">
            {grossMargin.trackedUnits}/{grossMargin.totalSoldUnits} sold units costed
          </p>
        </div>

        <div className="p-4 rounded-xl glass-inset border">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs text-[#94A3B8]">Gross Profit &amp; Margin</p>
            <TrendingUp className="w-3.5 h-3.5 text-emerald-400 shrink-0" aria-hidden="true" />
          </div>
          <div className="flex items-baseline gap-2 mt-1">
            <p
              data-testid="po-analytics-gross-profit"
              className={`text-2xl font-mono font-semibold tabular-nums ${
                grossMargin.grossProfitCents >= 0 ? 'text-emerald-400' : 'text-red-400'
              }`}
            >
              {formatCents(grossMargin.grossProfitCents, store.currencySymbol)}
            </p>
            <span
              data-testid="po-analytics-margin-pct"
              className={`text-sm font-mono font-semibold tabular-nums ${
                (grossMargin.grossMarginPercent ?? 0) >= 0 ? 'text-emerald-300' : 'text-red-400'
              }`}
            >
              {grossMargin.grossMarginPercent !== null
                ? `${grossMargin.grossMarginPercent.toFixed(1)}%`
                : '—'}
            </span>
          </div>
          <p className="text-[11px] font-mono tabular-nums text-[#94A3B8] mt-1">
            On {formatCents(grossMargin.coveredSalesCents, store.currencySymbol)} costed sales
          </p>
        </div>

        <div className="p-4 rounded-xl glass-inset border">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs text-[#94A3B8]">Received PO Spend</p>
            <Building2 className="w-3.5 h-3.5 text-amber-400 shrink-0" aria-hidden="true" />
          </div>
          <p
            data-testid="po-analytics-received-spend"
            className="text-2xl font-mono font-semibold tabular-nums text-amber-400 mt-1"
          >
            {formatCents(poSummary.receivedSpendCents, store.currencySymbol)}
          </p>
          <p className="text-[11px] font-mono tabular-nums text-[#94A3B8] mt-1">
            {poSummary.receivedUnits}/{poSummary.orderedUnits} units · {poSummary.fulfillmentPercent}% fulfilled
          </p>
        </div>

        <div className="p-4 rounded-xl glass-inset border">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs text-[#94A3B8]">Open PO Commitment</p>
            <ClipboardList className="w-3.5 h-3.5 text-sage-400 shrink-0" aria-hidden="true" />
          </div>
          <p
            data-testid="po-analytics-open-commitment"
            className="text-2xl font-mono font-semibold tabular-nums text-[#F1F5F9] mt-1"
          >
            {formatCents(poSummary.openCommitmentCents, store.currencySymbol)}
          </p>
          <p className="text-[11px] font-mono tabular-nums text-[#94A3B8] mt-1">
            {poSummary.openPoCount} open PO{poSummary.openPoCount === 1 ? '' : 's'} awaiting stock
          </p>
        </div>
      </div>

      {(grossMargin.catalogUncostedCount > 0 || poSummary.missingCostLinesCount > 0) && (
        <p className="text-xs text-[#94A3B8]">
          {grossMargin.catalogUncostedCount > 0 && (
            <span>
              {grossMargin.catalogUncostedCount} catalog SKU
              {grossMargin.catalogUncostedCount === 1 ? '' : 's'} missing wholesale unit cost
            </span>
          )}
          {grossMargin.catalogUncostedCount > 0 && poSummary.missingCostLinesCount > 0 && (
            <span className="mx-1.5 text-[#475569]" aria-hidden="true">
              ·
            </span>
          )}
          {poSummary.missingCostLinesCount > 0 && (
            <span>
              {poSummary.missingCostLinesCount} PO line
              {poSummary.missingCostLinesCount === 1 ? '' : 's'} recorded without unit cost
            </span>
          )}
        </p>
      )}

      {/* Dual-Bar Vendor Spend & Realized Margin Comparison Chart */}
      <SupplierSpendMarginChart
        comparison={supplierComparison}
        currencySymbol={store.currencySymbol}
        dateScopeLabel={dateScopeLabel}
      />

      {/* Supplier Spend & Fulfillment Table */}
      <div className="glass-inset border rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-semibold text-[#F1F5F9]">Supplier Spend &amp; Fulfillment</h3>
          <span className="text-[11px] font-mono tabular-nums text-[#64748B]">
            {poSummary.vendorBreakdown.length} supplier
            {poSummary.vendorBreakdown.length === 1 ? '' : 's'} · {poSummary.scopedPoCount} PO
            {poSummary.scopedPoCount === 1 ? '' : 's'} in range
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-white/[0.08] text-[#94A3B8]">
                <th className="py-2.5 px-4">Supplier</th>
                <th className="py-2.5 px-3 text-right">Lead Time</th>
                <th className="py-2.5 px-3 text-right">POs (Open)</th>
                <th className="py-2.5 px-3 text-right">Ordered / Rcvd</th>
                <th className="py-2.5 px-3 text-right">Fulfillment</th>
                <th className="py-2.5 px-3 text-right">Received Spend</th>
                <th className="py-2.5 px-4 text-right">Open Commitment</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06]">
              {poSummary.vendorBreakdown.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-[#64748B]">
                    No active or historical purchase orders in this period yet.
                  </td>
                </tr>
              ) : (
                poSummary.vendorBreakdown.map((row) => (
                  <tr key={row.key} data-testid={`po-vendor-row-${row.key}`}>
                    <td className="py-2.5 px-4 font-medium text-[#F1F5F9]">{row.vendorName}</td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#94A3B8]">
                      {row.leadTimeDays !== null ? `${row.leadTimeDays}d` : '—'}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#CBD5E1]">
                      {row.poCount}{' '}
                      <span className="text-[#64748B]">({row.openPoCount})</span>
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#CBD5E1]">
                      {row.receivedUnits}/{row.orderedUnits}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-sage-400">
                      {row.fulfillmentPercent}%
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-amber-300">
                      {formatCents(row.receivedSpendCents, store.currencySymbol)}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-[#F1F5F9]">
                      {formatCents(row.openCommitmentCents, store.currencySymbol)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
