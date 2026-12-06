import { useEffect, useMemo, useState } from 'react';
import { Download, Loader2 } from 'lucide-react';
import { Order, Product, Shift, Store } from '../types/pos';
import { formatCents, formatTimestamp } from '../lib/format';
import { getCategoryAccentStyle } from '../lib/themeAccents';
import { fetchAnalyticsReportRange } from '../services/posService';
import {
  ExportPeriodType,
  filterOrdersAndShiftsByRange,
  formatDateInputValue,
  formatMonthInputValue,
  mergeFetchedWithOfflineOrders,
  resolveExportDateRange,
} from '../lib/salesExport';
import { SalesExportModal } from './SalesExportModal';

interface AnalyticsShiftsViewProps {
  store: Store;
  products?: Product[];
  orders: Order[];
  shifts: Shift[];
  activeShift: Shift | null;
  onOpenShiftModal: () => void;
}

type DateScope = 'today' | '7days' | 'month' | 'custom';

export function AnalyticsShiftsView({
  store,
  products = [],
  orders,
  shifts,
  activeShift,
  onOpenShiftModal,
}: AnalyticsShiftsViewProps) {
  const now = useMemo(() => new Date(), []);
  const todayStr = useMemo(() => formatDateInputValue(now), [now]);
  const thisMonthStr = useMemo(() => formatMonthInputValue(now), [now]);

  const [scope, setScope] = useState<DateScope>('today');
  const [selectedMonth, setSelectedMonth] = useState<string>(thisMonthStr);
  const [customStart, setCustomStart] = useState<string>(todayStr);
  const [customEnd, setCustomEnd] = useState<string>(todayStr);

  const [rangeOrders, setRangeOrders] = useState<Order[] | null>(null);
  const [rangeShifts, setRangeShifts] = useState<Shift[] | null>(null);
  const [rangeLoading, setRangeLoading] = useState(false);
  const [rangeError, setRangeError] = useState<string | null>(null);
  const [showExportModal, setShowExportModal] = useState(false);

  const activeRangeSpec = useMemo(() => {
    if (scope === 'month') {
      return resolveExportDateRange('monthly', todayStr, selectedMonth, customStart, customEnd);
    }
    if (scope === 'custom') {
      return resolveExportDateRange('custom', todayStr, selectedMonth, customStart, customEnd);
    }
    return null;
  }, [scope, todayStr, selectedMonth, customStart, customEnd]);

  useEffect(() => {
    if (scope !== 'month' && scope !== 'custom') {
      setRangeOrders(null);
      setRangeShifts(null);
      setRangeError(null);
      setRangeLoading(false);
      return;
    }

    if (!activeRangeSpec?.valid) {
      setRangeOrders([]);
      setRangeShifts([]);
      setRangeError(activeRangeSpec?.error || null);
      setRangeLoading(false);
      return;
    }

    let cancelled = false;
    setRangeLoading(true);
    setRangeError(null);

    const loadRange = async () => {
      try {
        const res = await fetchAnalyticsReportRange(
          store.id,
          activeRangeSpec.start,
          activeRangeSpec.end,
        );
        if (cancelled) return;

        if (res.fromOfflineFallback) {
          const fallback = filterOrdersAndShiftsByRange(
            orders,
            shifts,
            activeRangeSpec.start,
            activeRangeSpec.end,
          );
          setRangeOrders(fallback.orders);
          setRangeShifts(fallback.shifts);
        } else {
          setRangeOrders(
            mergeFetchedWithOfflineOrders(
              res.orders,
              orders,
              activeRangeSpec.start,
              activeRangeSpec.end,
            ),
          );
          setRangeShifts(res.shifts);
        }
      } catch (err) {
        if (cancelled) return;
        setRangeError(err instanceof Error ? err.message : 'Could not load sales range.');
      } finally {
        if (!cancelled) {
          setRangeLoading(false);
        }
      }
    };

    void loadRange();
    return () => {
      cancelled = true;
    };
  }, [
    scope,
    store.id,
    activeRangeSpec?.valid,
    activeRangeSpec?.start.getTime(),
    activeRangeSpec?.end.getTime(),
    orders,
    shifts,
  ]);

  const scopedOrders = useMemo(() => {
    if (scope === 'month' || scope === 'custom') {
      return rangeOrders ?? [];
    }

    const curr = new Date();
    const startOfToday = new Date(curr.getFullYear(), curr.getMonth(), curr.getDate()).getTime();
    const sevenDaysAgo = startOfToday - 6 * 24 * 60 * 60 * 1000;

    return orders.filter((order) => {
      if (!order.createdAt) return true;
      const ms = order.createdAt.toDate().getTime();
      if (scope === 'today') return ms >= startOfToday;
      return ms >= sevenDaysAgo;
    });
  }, [orders, scope, rangeOrders]);

  const scopedShifts = useMemo(() => {
    if ((scope === 'month' || scope === 'custom') && rangeShifts !== null) {
      return rangeShifts;
    }
    return shifts;
  }, [scope, rangeShifts, shifts]);

  const categoryByProductId = useMemo(() => {
    const map = new Map<string, string>();
    for (const product of products) {
      map.set(product.id, product.category || 'General');
    }
    return map;
  }, [products]);

  const metrics = useMemo(() => {
    let grossSalesCents = 0;
    let netSalesCents = 0;
    let taxCents = 0;
    let tipCents = 0;
    let completedCount = 0;
    let refundedCents = 0;
    let cardTotalCents = 0;
    let cashTotalCents = 0;

    const hourlyBuckets = Array.from({ length: 14 }, (_, idx) => ({
      hour: idx + 8, // 8 AM to 9 PM
      totalCents: 0,
      cardCents: 0,
      cashCents: 0,
    }));

    const itemTotals = new Map<
      string,
      { name: string; sku: string; category: string; qty: number; revenueCents: number }
    >();
    const categoryTotals = new Map<string, number>();

    for (const order of scopedOrders) {
      if (order.status === 'refunded') {
        refundedCents += order.totalCents;
        continue;
      }
      completedCount += 1;
      grossSalesCents += order.subtotalCents;
      netSalesCents += Math.max(0, order.subtotalCents - order.discountCents);
      taxCents += order.taxCents;
      tipCents += order.tipCents;
      const orderCard = order.cardPaidCents;
      const orderCash = Math.max(0, order.totalCents - order.cardPaidCents);
      cardTotalCents += orderCard;
      cashTotalCents += orderCash;

      if (order.createdAt) {
        const h = order.createdAt.toDate().getHours();
        const bucketIdx = Math.min(13, Math.max(0, h - 8));
        hourlyBuckets[bucketIdx].totalCents += order.totalCents;
        hourlyBuckets[bucketIdx].cardCents += orderCard;
        hourlyBuckets[bucketIdx].cashCents += orderCash;
      }

      for (const item of order.items) {
        const category = categoryByProductId.get(item.productId) || 'General';
        const existing = itemTotals.get(item.productId) || {
          name: item.name,
          sku: item.sku,
          category,
          qty: 0,
          revenueCents: 0,
        };
        existing.qty += item.qty;
        existing.revenueCents += item.lineTotalCents;
        itemTotals.set(item.productId, existing);

        categoryTotals.set(category, (categoryTotals.get(category) || 0) + item.lineTotalCents);
      }
    }

    const avgBasketCents =
      completedCount > 0 ? Math.round((netSalesCents + taxCents + tipCents) / completedCount) : 0;

    const maxHourly = Math.max(100, ...hourlyBuckets.map((b) => b.totalCents));
    const topProducts = Array.from(itemTotals.values())
      .sort((a, b) => b.revenueCents - a.revenueCents)
      .slice(0, 6);

    const categoryTotalSum = Array.from(categoryTotals.values()).reduce((s, v) => s + v, 0);
    const categoryMix = Array.from(categoryTotals.entries())
      .map(([category, revenueCents]) => ({
        category,
        revenueCents,
        pct: categoryTotalSum > 0 ? Math.round((revenueCents / categoryTotalSum) * 100) : 0,
      }))
      .sort((a, b) => b.revenueCents - a.revenueCents);

    return {
      grossSalesCents,
      netSalesCents,
      taxCents,
      tipCents,
      completedCount,
      refundedCents,
      avgBasketCents,
      cardTotalCents,
      cashTotalCents,
      hourlyBuckets,
      maxHourly,
      topProducts,
      categoryMix,
    };
  }, [scopedOrders, categoryByProductId]);

  const totalTenderCents = Math.max(1, metrics.cardTotalCents + metrics.cashTotalCents);
  const cardPct = Math.round((metrics.cardTotalCents / totalTenderCents) * 100);
  const cashPct = 100 - cardPct;

  const exportDefaults = useMemo<{
    periodType: ExportPeriodType;
    dailyDate: string;
    month: string;
    customStart: string;
    customEnd: string;
  }>(() => {
    if (scope === 'month') {
      return {
        periodType: 'monthly',
        dailyDate: todayStr,
        month: selectedMonth,
        customStart,
        customEnd,
      };
    }
    if (scope === 'custom') {
      return {
        periodType: 'custom',
        dailyDate: todayStr,
        month: selectedMonth,
        customStart,
        customEnd,
      };
    }
    if (scope === '7days') {
      const startDt = new Date();
      startDt.setDate(startDt.getDate() - 6);
      return {
        periodType: 'custom',
        dailyDate: todayStr,
        month: selectedMonth,
        customStart: formatDateInputValue(startDt),
        customEnd: todayStr,
      };
    }
    return {
      periodType: 'daily',
      dailyDate: todayStr,
      month: selectedMonth,
      customStart,
      customEnd,
    };
  }, [scope, todayStr, selectedMonth, customStart, customEnd]);

  return (
    <div className="flex-1 overflow-y-auto p-6 space-y-6">
      {/* Header & Date Scope + Export */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-[#F1F5F9]">Sales Analytics &amp; Shifts</h1>
          <p className="text-xs text-[#94A3B8] mt-0.5">
            Daily &amp; monthly revenue breakdown, top-moving products, and cash drawer shift logs.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1 p-1 rounded-lg glass-panel border">
            {(
              [
                { id: 'today', label: 'Today' },
                { id: '7days', label: 'Last 7 Days' },
                { id: 'month', label: 'Monthly' },
                { id: 'custom', label: 'Custom' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setScope(opt.id)}
                className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  scope === opt.id
                    ? 'bg-[#242936] text-amber-400'
                    : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {scope === 'month' && (
            <input
              type="month"
              value={selectedMonth}
              max={thisMonthStr}
              onChange={(e) => setSelectedMonth(e.target.value)}
              aria-label="Select analytics month"
              className="px-3 py-1.5 rounded-lg glass-panel border text-xs font-mono text-[#F1F5F9] focus:outline-none focus:border-amber-500"
            />
          )}

          {scope === 'custom' && (
            <div className="flex items-center gap-2">
              <input
                type="date"
                value={customStart}
                max={todayStr}
                onChange={(e) => setCustomStart(e.target.value)}
                aria-label="Start date"
                className="px-3 py-1.5 rounded-lg glass-panel border text-xs font-mono text-[#F1F5F9] focus:outline-none focus:border-amber-500"
              />
              <span className="text-xs text-[#64748B]">to</span>
              <input
                type="date"
                value={customEnd}
                max={todayStr}
                onChange={(e) => setCustomEnd(e.target.value)}
                aria-label="End date"
                className="px-3 py-1.5 rounded-lg glass-panel border text-xs font-mono text-[#F1F5F9] focus:outline-none focus:border-amber-500"
              />
            </div>
          )}

          {rangeLoading && (
            <span className="inline-flex items-center gap-1.5 text-xs text-[#94A3B8]">
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
              Loading...
            </span>
          )}

          <button
            type="button"
            onClick={() => setShowExportModal(true)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs cursor-pointer whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            Export Report
          </button>
        </div>
      </div>

      {rangeError && (
        <div className="px-4 py-2.5 rounded-lg bg-red-500/10 border border-red-500/30 text-xs text-red-300">
          {rangeError}
        </div>
      )}

      {/* 6-KPI Strip */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-4">
        <div className="p-4 rounded-xl glass-panel border">
          <p className="text-xs text-[#94A3B8]">Net Sales</p>
          <p className="text-xl font-mono font-semibold tabular-nums text-sage-400 mt-1">
            {formatCents(metrics.netSalesCents, store.currencySymbol)}
          </p>
        </div>
        <div className="p-4 rounded-xl glass-panel border">
          <p className="text-xs text-[#94A3B8]">Gross Sales</p>
          <p className="text-xl font-mono font-semibold tabular-nums text-[#F1F5F9] mt-1">
            {formatCents(metrics.grossSalesCents, store.currencySymbol)}
          </p>
        </div>
        <div className="p-4 rounded-xl glass-panel border">
          <p className="text-xs text-[#94A3B8]">Completed Orders</p>
          <p className="text-xl font-mono font-semibold tabular-nums text-[#F1F5F9] mt-1">
            {metrics.completedCount}
          </p>
        </div>
        <div className="p-4 rounded-xl glass-panel border">
          <p className="text-xs text-[#94A3B8]">Avg Basket</p>
          <p className="text-xl font-mono font-semibold tabular-nums text-[#F1F5F9] mt-1">
            {formatCents(metrics.avgBasketCents, store.currencySymbol)}
          </p>
        </div>
        <div className="p-4 rounded-xl glass-panel border">
          <p className="text-xs text-[#94A3B8]">Tax Collected</p>
          <p className="text-xl font-mono font-semibold tabular-nums text-terracotta-400 mt-1">
            {formatCents(metrics.taxCents, store.currencySymbol)}
          </p>
        </div>
        <div className="p-4 rounded-xl glass-panel border">
          <p className="text-xs text-[#94A3B8]">Tips</p>
          <p className="text-xl font-mono font-semibold tabular-nums text-amber-400 mt-1">
            {formatCents(metrics.tipCents, store.currencySymbol)}
          </p>
        </div>
      </div>

      {/* Charts + Tender & Category Mix */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 p-5 rounded-xl glass-panel border space-y-4 flex flex-col justify-between">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-sm font-semibold text-[#F1F5F9]">Hourly Sales Distribution</h2>
            <div className="flex items-center gap-4 text-[11px] text-[#94A3B8]">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-amber-500" aria-hidden="true" />
                Card
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-sage-500" aria-hidden="true" />
                Cash
              </span>
              <span className="text-[#64748B] font-mono">08:00 – 21:00</span>
            </div>
          </div>

          <div className="h-52 flex items-end gap-2 pt-4">
            {metrics.hourlyBuckets.map((bucket) => {
              const totalPct = Math.max(
                bucket.totalCents > 0 ? 6 : 2,
                Math.round((bucket.totalCents / metrics.maxHourly) * 100),
              );
              const cardShare =
                bucket.totalCents > 0 ? Math.round((bucket.cardCents / bucket.totalCents) * 100) : 0;
              const cashShare = bucket.totalCents > 0 ? 100 - cardShare : 0;

              return (
                <div key={bucket.hour} className="flex-1 flex flex-col items-center gap-2 h-full justify-end group">
                  <div className="w-full flex-1 flex items-end">
                    {bucket.totalCents > 0 ? (
                      <div
                        style={{ height: `${totalPct}%` }}
                        title={`${bucket.hour}:00 — ${formatCents(bucket.totalCents, store.currencySymbol)} (Card ${formatCents(bucket.cardCents, store.currencySymbol)}, Cash ${formatCents(bucket.cashCents, store.currencySymbol)})`}
                        className="w-full rounded-t overflow-hidden flex flex-col justify-end"
                      >
                        {cardShare > 0 && (
                          <div
                            style={{ height: `${cardShare}%` }}
                            className="w-full bg-amber-500/85 group-hover:bg-amber-400 transition-colors"
                          />
                        )}
                        {cashShare > 0 && (
                          <div
                            style={{ height: `${cashShare}%` }}
                            className="w-full bg-sage-500/85 group-hover:bg-sage-400 transition-colors"
                          />
                        )}
                      </div>
                    ) : (
                      <div style={{ height: '2%' }} className="w-full rounded-t bg-[#1D222D]" />
                    )}
                  </div>
                  <span className="text-[10px] font-mono tabular-nums text-[#64748B]">
                    {bucket.hour}h
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        <div className="p-5 rounded-xl glass-panel border flex flex-col justify-between space-y-5">
          <div className="space-y-5">
            <div className="space-y-3">
              <h2 className="text-sm font-semibold text-[#F1F5F9]">Payment Mix</h2>
              <div className="h-2.5 w-full rounded-full overflow-hidden bg-[#090B0E]/75 flex">
                <div style={{ width: `${cardPct}%` }} className="bg-amber-500 h-full" />
                <div style={{ width: `${cashPct}%` }} className="bg-sage-500 h-full" />
              </div>
              <div className="space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-2 text-[#94A3B8]">
                    <span className="w-2.5 h-2.5 rounded-xs bg-amber-500" aria-hidden="true" />
                    Card ({cardPct}%)
                  </span>
                  <span className="font-mono tabular-nums text-[#F1F5F9]">
                    {formatCents(metrics.cardTotalCents, store.currencySymbol)}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-2 text-[#94A3B8]">
                    <span className="w-2.5 h-2.5 rounded-xs bg-sage-500" aria-hidden="true" />
                    Cash ({cashPct}%)
                  </span>
                  <span className="font-mono tabular-nums text-[#F1F5F9]">
                    {formatCents(metrics.cashTotalCents, store.currencySymbol)}
                  </span>
                </div>
                {metrics.refundedCents > 0 && (
                  <div className="flex items-center justify-between pt-2 border-t border-white/[0.08] text-red-400">
                    <span>Refunded Total</span>
                    <span className="font-mono tabular-nums">
                      -{formatCents(metrics.refundedCents, store.currencySymbol)}
                    </span>
                  </div>
                )}
              </div>
            </div>

            {metrics.categoryMix.length > 0 && (
              <div className="pt-4 border-t border-white/[0.08] space-y-2.5">
                <h3 className="text-xs font-semibold text-[#F1F5F9]">Category Revenue Mix</h3>
                <div className="h-2 w-full rounded-full overflow-hidden bg-[#090B0E]/75 flex">
                  {metrics.categoryMix.map((entry) => {
                    const accent = getCategoryAccentStyle(entry.category);
                    return (
                      <div
                        key={entry.category}
                        style={{ width: `${Math.max(4, entry.pct)}%` }}
                        className={`${accent.barFill} h-full`}
                        title={`${entry.category}: ${formatCents(entry.revenueCents, store.currencySymbol)} (${entry.pct}%)`}
                      />
                    );
                  })}
                </div>
                <div className="space-y-1.5 text-xs">
                  {metrics.categoryMix.slice(0, 4).map((entry) => {
                    const accent = getCategoryAccentStyle(entry.category);
                    return (
                      <div key={entry.category} className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-2 text-[#94A3B8] truncate">
                          <span className={`w-2 h-2 rounded-xs ${accent.barFill} shrink-0`} aria-hidden="true" />
                          <span className="truncate">{entry.category}</span>
                        </span>
                        <span className="font-mono tabular-nums text-[#CBD5E1] shrink-0">
                          {entry.pct}%
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          <div className="pt-4 border-t border-white/[0.08] flex items-center justify-between">
            <div>
              <p className="text-xs text-[#94A3B8]">Current Register Drawer</p>
              <p
                className={`text-sm font-mono font-semibold tabular-nums mt-0.5 ${
                  activeShift ? 'text-sage-300' : 'text-[#F1F5F9]'
                }`}
              >
                {activeShift
                  ? formatCents(activeShift.expectedCashCents, store.currencySymbol)
                  : 'Closed'}
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenShiftModal}
              className={`px-3.5 py-2 rounded-lg glass-surface border text-xs font-medium cursor-pointer whitespace-nowrap ${
                activeShift
                  ? 'border-sage-500/40 text-sage-300 hover:border-sage-400'
                  : 'text-[#F1F5F9] hover:border-amber-500/60'
              }`}
            >
              {activeShift ? 'Reconcile Shift' : 'Open Shift'}
            </button>
          </div>
        </div>
      </div>

      {/* Top Selling Products + Shift Ledger */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="glass-panel border rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-white/[0.08]">
            <h2 className="text-sm font-semibold text-[#F1F5F9]">Top-Selling Products</h2>
          </div>
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-white/[0.08] text-[#94A3B8] glass-inset">
                <th className="py-2.5 px-4">Item</th>
                <th className="py-2.5 px-4 text-right">Units Sold</th>
                <th className="py-2.5 px-4 text-right">Revenue</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#242936]">
              {metrics.topProducts.length === 0 ? (
                <tr>
                  <td colSpan={3} className="py-8 text-center text-[#64748B]">
                    No sales recorded in this period.
                  </td>
                </tr>
              ) : (
                metrics.topProducts.map((item) => {
                  const catAccent = getCategoryAccentStyle(item.category);
                  return (
                    <tr key={item.sku}>
                      <td className="py-2.5 px-4">
                        <p className="font-medium text-[#F1F5F9]">{item.name}</p>
                        <p className="text-[11px] text-[#64748B]">
                          <span className="font-mono">{item.sku}</span>
                          <span className="mx-1.5" aria-hidden="true">·</span>
                          <span className={catAccent.text}>{item.category}</span>
                        </p>
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-[#CBD5E1]">
                        {item.qty}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-[#F1F5F9]">
                        {formatCents(item.revenueCents, store.currencySymbol)}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <div className="glass-panel border rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-white/[0.08]">
            <h2 className="text-sm font-semibold text-[#F1F5F9]">Shift History &amp; Drawer Audit</h2>
          </div>
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-white/[0.08] text-[#94A3B8] glass-inset">
                <th className="py-2.5 px-4">Opened</th>
                <th className="py-2.5 px-4">Status</th>
                <th className="py-2.5 px-4 text-right">Orders</th>
                <th className="py-2.5 px-4 text-right">Variance</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#242936]">
              {scopedShifts.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-8 text-center text-[#64748B]">
                    No shifts logged in this period.
                  </td>
                </tr>
              ) : (
                scopedShifts.map((shift) => (
                  <tr key={shift.id}>
                    <td className="py-2.5 px-4">
                      <p className="text-[#F1F5F9]">{formatTimestamp(shift.openedAt)}</p>
                      <p className="text-[11px] text-[#64748B]">{shift.cashierName}</p>
                    </td>
                    <td className="py-2.5 px-4 capitalize">
                      {shift.status === 'open' ? (
                        <span className="text-sage-400 font-medium">Open</span>
                      ) : (
                        <span className="text-[#94A3B8]">Closed</span>
                      )}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-[#CBD5E1]">
                      {shift.orderCount}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                      {shift.status === 'open' ? (
                        <span className="text-[#64748B]">Active</span>
                      ) : shift.varianceCents === 0 ? (
                        <span className="text-sage-400">0.00</span>
                      ) : (
                        <span className={shift.varianceCents > 0 ? 'text-amber-400' : 'text-red-400'}>
                          {shift.varianceCents > 0 ? '+' : ''}
                          {formatCents(shift.varianceCents, store.currencySymbol)}
                        </span>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {showExportModal && (
        <SalesExportModal
          store={store}
          loadedOrders={orders}
          loadedShifts={shifts}
          initialPeriodType={exportDefaults.periodType}
          initialDailyDate={exportDefaults.dailyDate}
          initialMonth={exportDefaults.month}
          initialCustomStart={exportDefaults.customStart}
          initialCustomEnd={exportDefaults.customEnd}
          onClose={() => setShowExportModal(false)}
        />
      )}
    </div>
  );
}
