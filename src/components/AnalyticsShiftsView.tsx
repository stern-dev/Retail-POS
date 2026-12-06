import { useMemo, useState } from 'react';
import { Order, Shift, Store } from '../types/pos';
import { formatCents, formatTimestamp } from '../lib/format';

interface AnalyticsShiftsViewProps {
  store: Store;
  orders: Order[];
  shifts: Shift[];
  activeShift: Shift | null;
  onOpenShiftModal: () => void;
}

type DateScope = 'today' | '7days' | 'all';

export function AnalyticsShiftsView({
  store,
  orders,
  shifts,
  activeShift,
  onOpenShiftModal,
}: AnalyticsShiftsViewProps) {
  const [scope, setScope] = useState<DateScope>('today');

  const scopedOrders = useMemo(() => {
    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const sevenDaysAgo = startOfToday - 6 * 24 * 60 * 60 * 1000;

    return orders.filter((order) => {
      if (!order.createdAt) return true;
      const ms = order.createdAt.toDate().getTime();
      if (scope === 'today') return ms >= startOfToday;
      if (scope === '7days') return ms >= sevenDaysAgo;
      return true;
    });
  }, [orders, scope]);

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
    }));

    const itemTotals = new Map<string, { name: string; sku: string; qty: number; revenueCents: number }>();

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
      cardTotalCents += order.cardPaidCents;
      cashTotalCents += Math.max(0, order.totalCents - order.cardPaidCents);

      if (order.createdAt) {
        const h = order.createdAt.toDate().getHours();
        const bucketIdx = Math.min(13, Math.max(0, h - 8));
        hourlyBuckets[bucketIdx].totalCents += order.totalCents;
      }

      for (const item of order.items) {
        const existing = itemTotals.get(item.productId) || {
          name: item.name,
          sku: item.sku,
          qty: 0,
          revenueCents: 0,
        };
        existing.qty += item.qty;
        existing.revenueCents += item.lineTotalCents;
        itemTotals.set(item.productId, existing);
      }
    }

    const avgBasketCents =
      completedCount > 0 ? Math.round((netSalesCents + taxCents + tipCents) / completedCount) : 0;

    const maxHourly = Math.max(100, ...hourlyBuckets.map((b) => b.totalCents));
    const topProducts = Array.from(itemTotals.values())
      .sort((a, b) => b.revenueCents - a.revenueCents)
      .slice(0, 6);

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
    };
  }, [scopedOrders]);

  const totalTenderCents = Math.max(1, metrics.cardTotalCents + metrics.cashTotalCents);
  const cardPct = Math.round((metrics.cardTotalCents / totalTenderCents) * 100);
  const cashPct = 100 - cardPct;

  return (
    <div className="flex-1 overflow-y-auto p-6 space-y-6">
      {/* Header & Date Scope */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-[#F1F5F9]">Sales Analytics & Shifts</h1>
          <p className="text-xs text-[#94A3B8] mt-0.5">
            Daily revenue breakdown, top-moving products, and cash drawer shift logs.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <div className="flex items-center gap-1 p-1 rounded-lg bg-[#11141A] border border-[#242936]">
            {(
              [
                { id: 'today', label: 'Today' },
                { id: '7days', label: 'Last 7 Days' },
                { id: 'all', label: 'Recent 100' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setScope(opt.id)}
                className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  scope === opt.id
                    ? 'bg-[#242936] text-amber-400'
                    : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* 6-KPI Strip */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-4">
        <div className="p-4 rounded-xl bg-[#11141A] border border-[#242936]">
          <p className="text-xs text-[#94A3B8]">Net Sales</p>
          <p className="text-xl font-mono font-semibold tabular-nums text-[#F1F5F9] mt-1">
            {formatCents(metrics.netSalesCents, store.currencySymbol)}
          </p>
        </div>
        <div className="p-4 rounded-xl bg-[#11141A] border border-[#242936]">
          <p className="text-xs text-[#94A3B8]">Gross Sales</p>
          <p className="text-xl font-mono font-semibold tabular-nums text-[#F1F5F9] mt-1">
            {formatCents(metrics.grossSalesCents, store.currencySymbol)}
          </p>
        </div>
        <div className="p-4 rounded-xl bg-[#11141A] border border-[#242936]">
          <p className="text-xs text-[#94A3B8]">Completed Orders</p>
          <p className="text-xl font-mono font-semibold tabular-nums text-[#F1F5F9] mt-1">
            {metrics.completedCount}
          </p>
        </div>
        <div className="p-4 rounded-xl bg-[#11141A] border border-[#242936]">
          <p className="text-xs text-[#94A3B8]">Avg Basket</p>
          <p className="text-xl font-mono font-semibold tabular-nums text-[#F1F5F9] mt-1">
            {formatCents(metrics.avgBasketCents, store.currencySymbol)}
          </p>
        </div>
        <div className="p-4 rounded-xl bg-[#11141A] border border-[#242936]">
          <p className="text-xs text-[#94A3B8]">Tax Collected</p>
          <p className="text-xl font-mono font-semibold tabular-nums text-[#F1F5F9] mt-1">
            {formatCents(metrics.taxCents, store.currencySymbol)}
          </p>
        </div>
        <div className="p-4 rounded-xl bg-[#11141A] border border-[#242936]">
          <p className="text-xs text-[#94A3B8]">Tips</p>
          <p className="text-xl font-mono font-semibold tabular-nums text-amber-400 mt-1">
            {formatCents(metrics.tipCents, store.currencySymbol)}
          </p>
        </div>
      </div>

      {/* Charts + Tender Split */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 p-5 rounded-xl bg-[#11141A] border border-[#242936] space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-[#F1F5F9]">Hourly Sales Distribution</h2>
            <span className="text-xs text-[#64748B]">08:00 – 21:00</span>
          </div>

          <div className="h-48 flex items-end gap-2 pt-4">
            {metrics.hourlyBuckets.map((bucket) => {
              const heightPct = Math.max(
                bucket.totalCents > 0 ? 6 : 2,
                Math.round((bucket.totalCents / metrics.maxHourly) * 100),
              );
              return (
                <div key={bucket.hour} className="flex-1 flex flex-col items-center gap-2 h-full justify-end group">
                  <div className="w-full flex-1 flex items-end">
                    <div
                      style={{ height: `${heightPct}%` }}
                      title={`${bucket.hour}:00 — ${formatCents(bucket.totalCents, store.currencySymbol)}`}
                      className={`w-full rounded-t transition-colors ${
                        bucket.totalCents > 0
                          ? 'bg-amber-500/80 group-hover:bg-amber-400'
                          : 'bg-[#1D222D]'
                      }`}
                    />
                  </div>
                  <span className="text-[10px] font-mono tabular-nums text-[#64748B]">
                    {bucket.hour}h
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        <div className="p-5 rounded-xl bg-[#11141A] border border-[#242936] flex flex-col justify-between space-y-5">
          <div className="space-y-4">
            <h2 className="text-sm font-semibold text-[#F1F5F9]">Payment Mix</h2>
            <div className="h-2.5 w-full rounded-full overflow-hidden bg-[#090B0E] flex">
              <div style={{ width: `${cardPct}%` }} className="bg-amber-500 h-full" />
              <div style={{ width: `${cashPct}%` }} className="bg-emerald-500 h-full" />
            </div>
            <div className="space-y-2.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-[#94A3B8]">Card ({cardPct}%)</span>
                <span className="font-mono tabular-nums text-[#F1F5F9]">
                  {formatCents(metrics.cardTotalCents, store.currencySymbol)}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[#94A3B8]">Cash ({cashPct}%)</span>
                <span className="font-mono tabular-nums text-[#F1F5F9]">
                  {formatCents(metrics.cashTotalCents, store.currencySymbol)}
                </span>
              </div>
              {metrics.refundedCents > 0 && (
                <div className="flex items-center justify-between pt-2 border-t border-[#242936] text-red-400">
                  <span>Refunded Total</span>
                  <span className="font-mono tabular-nums">
                    -{formatCents(metrics.refundedCents, store.currencySymbol)}
                  </span>
                </div>
              )}
            </div>
          </div>

          <div className="pt-4 border-t border-[#242936] flex items-center justify-between">
            <div>
              <p className="text-xs text-[#94A3B8]">Current Register Drawer</p>
              <p className="text-sm font-mono font-semibold tabular-nums text-[#F1F5F9] mt-0.5">
                {activeShift
                  ? formatCents(activeShift.expectedCashCents, store.currencySymbol)
                  : 'Closed'}
              </p>
            </div>
            <button
              type="button"
              onClick={onOpenShiftModal}
              className="px-3.5 py-2 rounded-lg bg-[#171B23] border border-[#242936] text-xs font-medium text-[#F1F5F9] hover:border-amber-500/60 cursor-pointer whitespace-nowrap"
            >
              {activeShift ? 'Reconcile Shift' : 'Open Shift'}
            </button>
          </div>
        </div>
      </div>

      {/* Top Selling Products + Shift Ledger */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-[#11141A] border border-[#242936] rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#242936]">
            <h2 className="text-sm font-semibold text-[#F1F5F9]">Top-Selling Products</h2>
          </div>
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[#242936] text-[#94A3B8] bg-[#0D1015]">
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
                metrics.topProducts.map((item) => (
                  <tr key={item.sku}>
                    <td className="py-2.5 px-4">
                      <p className="font-medium text-[#F1F5F9]">{item.name}</p>
                      <p className="font-mono text-[11px] text-[#64748B]">{item.sku}</p>
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-[#CBD5E1]">
                      {item.qty}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-[#F1F5F9]">
                      {formatCents(item.revenueCents, store.currencySymbol)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        <div className="bg-[#11141A] border border-[#242936] rounded-xl overflow-hidden">
          <div className="px-5 py-3.5 border-b border-[#242936]">
            <h2 className="text-sm font-semibold text-[#F1F5F9]">Shift History & Drawer Audit</h2>
          </div>
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-[#242936] text-[#94A3B8] bg-[#0D1015]">
                <th className="py-2.5 px-4">Opened</th>
                <th className="py-2.5 px-4">Status</th>
                <th className="py-2.5 px-4 text-right">Orders</th>
                <th className="py-2.5 px-4 text-right">Variance</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#242936]">
              {shifts.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-8 text-center text-[#64748B]">
                    No shifts opened yet.
                  </td>
                </tr>
              ) : (
                shifts.map((shift) => (
                  <tr key={shift.id}>
                    <td className="py-2.5 px-4">
                      <p className="text-[#F1F5F9]">{formatTimestamp(shift.openedAt)}</p>
                      <p className="text-[11px] text-[#64748B]">{shift.cashierName}</p>
                    </td>
                    <td className="py-2.5 px-4 capitalize">
                      {shift.status === 'open' ? (
                        <span className="text-amber-400 font-medium">Open</span>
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
                        <span className="text-emerald-400">0.00</span>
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
    </div>
  );
}
