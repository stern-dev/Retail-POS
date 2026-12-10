import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Loader2,
  Package,
  ShoppingBag,
  TrendingUp,
  Users,
} from 'lucide-react';
import { Order, Product, Store } from '../types/pos';
import { formatCents } from '../lib/format';
import {
  computeRevenueProjections,
  computeStaffingRequirements,
  ProjectionConfidenceLevel,
  resolveProjectionBaselineRange,
  resolveStoreStaffingConfig,
  sanitizeOrdersPerStaff,
} from '../lib/revenueProjections';
import { fetchOrdersInRange } from '../services/posService';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { StaffingRequirementsSection } from './StaffingRequirementsSection';

interface RevenueProjectionsCardProps {
  store: Store;
  products: Product[];
  orders: Order[];
}

function confidenceLabel(level: ProjectionConfidenceLevel): string {
  switch (level) {
    case 'strong':
      return 'Strong baseline';
    case 'moderate':
      return 'Moderate baseline';
    case 'early':
      return 'Early baseline';
    default:
      return 'No baseline yet';
  }
}

export function RevenueProjectionsCard({
  store,
  products,
  orders,
}: RevenueProjectionsCardProps) {
  const isOnline = useOnlineStatus();
  const now = useMemo(() => new Date(), []);
  const baselineRange = useMemo(() => resolveProjectionBaselineRange(now), [now]);

  const [fetchedOrders, setFetchedOrders] = useState<Order[] | null>(null);
  const [loadingBaseline, setLoadingBaseline] = useState(false);
  const [baselineTruncated, setBaselineTruncated] = useState(false);
  const [offlineFallback, setOfflineFallback] = useState(false);
  const [selectedDateKey, setSelectedDateKey] = useState<string | null>(null);
  const [whatIfOrdersPerStaff, setWhatIfOrdersPerStaff] = useState<number | null>(null);

  const storeStaffing = useMemo(() => resolveStoreStaffingConfig(store), [store]);

  useEffect(() => {
    setWhatIfOrdersPerStaff(null);
  }, [store.id]);

  const handleChangeOrdersPerStaff = (nextRatio: number) => {
    setWhatIfOrdersPerStaff(sanitizeOrdersPerStaff(nextRatio));
  };

  const handleResetToStoreSettings = () => {
    setWhatIfOrdersPerStaff(null);
  };

  useEffect(() => {
    if (!isOnline) {
      setFetchedOrders(null);
      setLoadingBaseline(false);
      setBaselineTruncated(false);
      setOfflineFallback(true);
      return;
    }

    let cancelled = false;
    setLoadingBaseline(true);
    setOfflineFallback(false);

    void fetchOrdersInRange(store.id, baselineRange.start, baselineRange.end)
      .then((res) => {
        if (cancelled) return;
        if (res.fromOfflineFallback) {
          setFetchedOrders(null);
          setOfflineFallback(true);
          setBaselineTruncated(false);
        } else {
          setFetchedOrders(res.orders);
          setBaselineTruncated(res.truncated);
          setOfflineFallback(false);
        }
      })
      .catch(() => {
        if (cancelled) return;
        setFetchedOrders(null);
        setOfflineFallback(true);
        setBaselineTruncated(false);
      })
      .finally(() => {
        if (!cancelled) setLoadingBaseline(false);
      });

    return () => {
      cancelled = true;
    };
  }, [store.id, isOnline, baselineRange.start.getTime(), baselineRange.end.getTime()]);

  const mergedOrders = useMemo(() => {
    if (fetchedOrders === null) return orders;
    const seen = new Set(orders.map((o) => o.id));
    const historyOnly = fetchedOrders.filter((o) => !seen.has(o.id));
    return [...orders, ...historyOnly];
  }, [fetchedOrders, orders]);

  const summary = useMemo(
    () =>
      computeRevenueProjections({
        orders: mergedOrders,
        products,
        now,
      }),
    [mergedOrders, products, now],
  );

  const selectedDay = useMemo(() => {
    if (selectedDateKey) {
      const matched = summary.dailyForecast.find((d) => d.dateKey === selectedDateKey);
      if (matched) return matched;
    }
    return summary.peakDay || summary.dailyForecast[0] || null;
  }, [summary.dailyForecast, summary.peakDay, selectedDateKey]);

  const staffing = useMemo(
    () =>
      computeStaffingRequirements({
        dailyForecast: summary.dailyForecast,
        peakHourWindow: summary.peakHourWindow,
        ordersPerStaff: whatIfOrdersPerStaff ?? storeStaffing.defaultOrdersPerStaff,
        weekdayOverrides: storeStaffing.weekdayOverrides,
        isWhatIfOverride: whatIfOrdersPerStaff !== null,
      }),
    [summary.dailyForecast, summary.peakHourWindow, whatIfOrdersPerStaff, storeStaffing],
  );

  const trackedActiveCount = useMemo(
    () => products.filter((p) => p.active && p.trackInventory).length,
    [products],
  );

  return (
    <section
      aria-labelledby="revenue-projections-heading"
      className="p-5 rounded-xl glass-panel border space-y-5"
    >
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="revenue-projections-heading" className="text-base font-semibold text-[#F1F5F9]">
            Revenue Projections
          </h2>
          <p className="text-xs text-[#94A3B8] mt-0.5">
            Next 7 days · Recency-weighted day-of-week model from the last 28 days
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs text-[#94A3B8]">
          {loadingBaseline && (
            <span className="inline-flex items-center gap-1.5 text-[#CBD5E1]">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-400" />
              Loading 28-day baseline...
            </span>
          )}
          {offlineFallback && (
            <span className="text-amber-300">
              Offline estimate · using cached recent orders
            </span>
          )}
          {baselineTruncated && !offlineFallback && (
            <span className="text-amber-300">Sampled from latest 1,000 orders</span>
          )}
          <span className="font-mono tabular-nums text-[#64748B]">
            {confidenceLabel(summary.confidenceLevel)} · {summary.baselineSampleDays}d /{' '}
            {summary.analyzedOrdersCount} orders
          </span>
        </div>
      </div>

      {/* 3 Projection KPI Cards */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div className="p-4 rounded-xl glass-inset border">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs text-[#94A3B8]">Projected 7-Day Revenue</p>
            <TrendingUp className="w-3.5 h-3.5 text-amber-400 shrink-0" aria-hidden="true" />
          </div>
          <p
            data-testid="projected-week-revenue"
            className="text-2xl font-mono font-semibold tabular-nums text-amber-400 mt-1"
          >
            {formatCents(summary.projectedWeekRevenueCents, store.currencySymbol)}
          </p>
          <div className="flex flex-wrap items-center justify-between gap-2 mt-1 text-[11px] font-mono tabular-nums">
            <span className="text-[#94A3B8]">
              Range {formatCents(summary.projectedWeekLowCents, store.currencySymbol)} –{' '}
              {formatCents(summary.projectedWeekHighCents, store.currencySymbol)}
            </span>
            {summary.trendDeltaPct !== null ? (
              <span
                className={
                  summary.trendDeltaPct >= 0 ? 'text-sage-400' : 'text-terracotta-300'
                }
              >
                {summary.trendDeltaPct >= 0
                  ? `+${summary.trendDeltaPct}%`
                  : `${summary.trendDeltaPct}%`}{' '}
                vs. prior 7d
              </span>
            ) : (
              <span className="text-[#64748B]">Building weekly comp</span>
            )}
          </div>
        </div>

        <div className="p-4 rounded-xl glass-inset border">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs text-[#94A3B8]">Expected Order Volume</p>
            <ShoppingBag className="w-3.5 h-3.5 text-sage-400 shrink-0" aria-hidden="true" />
          </div>
          <p
            data-testid="projected-week-orders"
            className="text-2xl font-mono font-semibold tabular-nums text-[#F1F5F9] mt-1"
          >
            ~{summary.projectedWeekOrders} orders
          </p>
          <p className="text-[11px] text-[#94A3B8] font-mono tabular-nums mt-1">
            ~{summary.avgDailyOrders}/day ·{' '}
            {formatCents(summary.avgTicketCents, store.currencySymbol)} avg ticket
          </p>
        </div>

        <div className="p-4 rounded-xl glass-inset border">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs text-[#94A3B8]">Peak Prep Window</p>
            <Clock className="w-3.5 h-3.5 text-amber-300 shrink-0" aria-hidden="true" />
          </div>
          <p
            data-testid="projected-peak-window"
            className="text-lg font-semibold text-[#F1F5F9] mt-1.5 truncate"
          >
            {summary.peakDay
              ? `${summary.peakDay.weekdayLong} (${summary.peakDay.dateLabel})`
              : 'Awaiting sales history'}
          </p>
          <p className="text-[11px] text-[#94A3B8] font-mono tabular-nums mt-1">
            {summary.peakHourWindow
              ? `Rush ${summary.peakHourWindow.label} (${summary.peakHourWindow.sharePct}% of orders)`
              : 'No hourly traffic pattern yet'}
          </p>
        </div>
      </div>

      {/* Interactive 7-Day Forecast Chart (2 cols) + Staffing & Restock Prep (1 col) */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="lg:col-span-2 flex flex-col justify-between space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-[#F1F5F9]">7-Day Daily Forecast</h3>
              <p className="text-xs text-[#94A3B8] mt-0.5">
                {summary.usedDayOneFallback
                  ? 'Initial Day-1 estimate from today’s live orders; weekday sensitivity sharpens after 7 days.'
                  : 'Select a day to inspect confidence bounds, order pace, and weekday lift.'}
              </p>
            </div>

            <div className="flex items-center gap-4 text-[11px] text-[#94A3B8]">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-amber-500" aria-hidden="true" />
                Peak Day
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-xs bg-sage-500" aria-hidden="true" />
                Baseline Day
              </span>
            </div>
          </div>

          {summary.analyzedOrdersCount === 0 ? (
            <div className="h-48 rounded-xl glass-inset border flex flex-col items-center justify-center text-center px-4">
              <p className="text-xs font-medium text-[#CBD5E1]">
                No recent orders to forecast yet
              </p>
              <p className="text-[11px] text-[#64748B] mt-1 max-w-md">
                Complete register sales to build your 28-day weekday baseline for revenue, staffing,
                and inventory projections.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              <div
                className="h-44 flex items-end gap-2 pt-2"
                role="region"
                aria-label="7-day daily revenue forecast chart"
              >
                {summary.dailyForecast.map((day) => {
                  const isSelected = selectedDay?.dateKey === day.dateKey;
                  const heightPct =
                    summary.maxDailyForecastCents > 0 && day.projectedRevenueCents > 0
                      ? Math.max(
                          10,
                          Math.round(
                            (day.projectedRevenueCents / summary.maxDailyForecastCents) * 100,
                          ),
                        )
                      : 0;
                  const roundedOrders = Math.round(day.projectedOrders);

                  return (
                    <button
                      key={day.dateKey}
                      type="button"
                      onMouseEnter={() => setSelectedDateKey(day.dateKey)}
                      onFocus={() => setSelectedDateKey(day.dateKey)}
                      onClick={() => setSelectedDateKey(day.dateKey)}
                      aria-label={`${day.weekdayLong} ${day.dateLabel}: projected ${formatCents(day.projectedRevenueCents, store.currencySymbol)}, approximately ${roundedOrders} orders`}
                      aria-pressed={isSelected}
                      className={`flex-1 min-w-0 h-full flex flex-col items-center justify-end gap-1.5 rounded-lg px-1 py-1.5 transition-colors cursor-pointer ${
                        isSelected
                          ? 'bg-white/[0.07] ring-1 ring-white/15'
                          : 'hover:bg-white/[0.03]'
                      }`}
                    >
                      <span className="text-[10px] font-mono tabular-nums text-[#CBD5E1] truncate max-w-full">
                        {formatCents(day.projectedRevenueCents, store.currencySymbol)}
                      </span>

                      <div className="w-full flex-1 flex items-end justify-center">
                        {heightPct > 0 ? (
                          <div
                            style={{ height: `${heightPct}%` }}
                            className={`w-full max-w-[34px] rounded-t transition-colors ${
                              day.isPeakDay
                                ? 'bg-amber-500/90 hover:bg-amber-400'
                                : 'bg-sage-500/80 hover:bg-sage-400'
                            }`}
                          />
                        ) : (
                          <div
                            style={{ height: '3%' }}
                            className="w-full max-w-[34px] rounded-t bg-[#1D222D]"
                          />
                        )}
                      </div>

                      <div className="text-center leading-tight">
                        <p
                          className={`text-[11px] font-medium ${
                            day.isPeakDay ? 'text-amber-300' : 'text-[#F1F5F9]'
                          }`}
                        >
                          {day.isTomorrow ? 'Tmrw' : day.weekdayShort}
                        </p>
                        <p className="text-[10px] font-mono tabular-nums text-[#64748B]">
                          ~{roundedOrders} ord
                        </p>
                      </div>
                    </button>
                  );
                })}
              </div>

              {selectedDay && (
                <div
                  data-testid="projection-day-readout"
                  className="px-3.5 py-2.5 rounded-lg glass-inset border flex flex-wrap items-center justify-between gap-2 text-xs"
                >
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-[#F1F5F9]">
                      {selectedDay.weekdayLong}, {selectedDay.dateLabel}
                    </span>
                    {selectedDay.isPeakDay && (
                      <span className="text-[11px] font-medium text-amber-300">· Peak day</span>
                    )}
                    {selectedDay.isTomorrow && !selectedDay.isPeakDay && (
                      <span className="text-[11px] text-[#94A3B8]">· Tomorrow</span>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-3 font-mono tabular-nums text-[11px]">
                    <span className="text-amber-300 font-semibold">
                      {formatCents(selectedDay.projectedRevenueCents, store.currencySymbol)}
                    </span>
                    <span className="text-[#94A3B8]">
                      ({formatCents(selectedDay.lowCents, store.currencySymbol)} –{' '}
                      {formatCents(selectedDay.highCents, store.currencySymbol)})
                    </span>
                    <span className="text-[#CBD5E1]">
                      ~{Math.round(selectedDay.projectedOrders)} orders
                    </span>
                    <span
                      className={
                        selectedDay.liftPct >= 0 ? 'text-sage-400' : 'text-[#94A3B8]'
                      }
                    >
                      {selectedDay.liftPct >= 0
                        ? `+${selectedDay.liftPct}%`
                        : `${selectedDay.liftPct}%`}{' '}
                      vs avg
                    </span>
                    <span className="text-[#64748B]">
                      {selectedDay.usedFallbackAverage
                        ? 'rolling avg'
                        : `${selectedDay.sampleWeeks}w sample`}
                    </span>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Right Column: Staffing & Inventory Restock Prep */}
        <div className="flex flex-col gap-4">
          <div className="p-4 rounded-xl glass-inset border space-y-2">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-[#F1F5F9] inline-flex items-center gap-1.5">
                <Users className="w-3.5 h-3.5 text-amber-400 shrink-0" aria-hidden="true" />
                Staffing Prep
              </h3>
              {summary.peakDay && (
                <span className="text-[11px] font-mono tabular-nums text-amber-300">
                  {summary.peakDay.weekdayShort} peak
                </span>
              )}
            </div>

            {summary.peakDay ? (
              <p className="text-xs text-[#CBD5E1] leading-relaxed">
                Schedule extra register coverage on{' '}
                <span className="font-medium text-[#F1F5F9]">
                  {summary.peakDay.weekdayLong} ({summary.peakDay.dateLabel})
                </span>
                {summary.peakHourWindow
                  ? ` during ${summary.peakHourWindow.label}`
                  : ''}
                —projected at{' '}
                <span className="font-mono tabular-nums text-amber-300">
                  {formatCents(summary.peakDay.projectedRevenueCents, store.currencySymbol)}
                </span>{' '}
                (~{Math.round(summary.peakDay.projectedOrders)} orders
                {summary.peakDay.liftPct > 0
                  ? `, +${summary.peakDay.liftPct}% above daily average`
                  : ''}
                ).
              </p>
            ) : (
              <p className="text-xs text-[#64748B] leading-relaxed">
                Peak day and rush-hour staffing cues will appear once orders accumulate.
              </p>
            )}
          </div>

          <div className="p-4 rounded-xl glass-inset border flex-1 flex flex-col justify-between space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-[#F1F5F9] inline-flex items-center gap-1.5">
                <Package className="w-3.5 h-3.5 text-terracotta-300 shrink-0" aria-hidden="true" />
                Inventory Restock Prep
              </h3>
              {summary.totalRestockAlertsCount > 0 && (
                <span className="text-[11px] font-mono tabular-nums text-terracotta-300">
                  {summary.totalRestockAlertsCount} SKU
                  {summary.totalRestockAlertsCount === 1 ? '' : 's'}
                </span>
              )}
            </div>

            {summary.restockPrepItems.length === 0 ? (
              <div className="py-3 flex items-start gap-2 text-xs text-[#94A3B8]">
                <CheckCircle2
                  className="w-4 h-4 text-sage-400 shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <span>
                  {summary.analyzedOrdersCount === 0
                    ? 'No baseline sales velocity yet to project weekly restock needs.'
                    : trackedActiveCount === 0
                      ? 'Enable inventory tracking on products to surface 7-day restock alerts.'
                      : 'On-hand stock covers projected 7-day demand across all tracked SKUs.'}
                </span>
              </div>
            ) : (
              <ul className="space-y-2.5">
                {summary.restockPrepItems.map((item) => {
                  const isCritical = item.urgency === 'critical';
                  return (
                    <li
                      key={item.productId}
                      className="pt-2 first:pt-0 border-t first:border-t-0 border-white/[0.06] flex items-start justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="font-medium text-[#F1F5F9] truncate">{item.name}</p>
                        <p className="text-[11px] text-[#64748B] font-mono tabular-nums mt-0.5">
                          On hand {item.currentStockQty} · 7d need ~{item.projected7dUnits}
                          {item.daysOfCover !== null ? ` · ${item.daysOfCover}d cover` : ''}
                        </p>
                      </div>

                      <div className="text-right shrink-0">
                        <span
                          className={`inline-flex items-center gap-1 text-[11px] font-medium ${
                            isCritical ? 'text-red-400' : 'text-terracotta-300'
                          }`}
                        >
                          <AlertTriangle className="w-3 h-3 shrink-0" aria-hidden="true" />
                          {isCritical ? 'Shortfall' : 'Low buffer'}
                        </span>
                        <p className="text-[11px] font-mono tabular-nums text-[#F1F5F9] mt-0.5">
                          Order +{item.suggestedOrderQty}
                        </p>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      </div>

      {/* 7-Day Staffing Requirements Breakdown */}
      <StaffingRequirementsSection
        staffing={staffing}
        hasBaselineOrders={summary.analyzedOrdersCount > 0}
        selectedDateKey={selectedDay?.dateKey ?? null}
        onSelectDateKey={setSelectedDateKey}
        onChangeOrdersPerStaff={handleChangeOrdersPerStaff}
        onResetToStoreSettings={handleResetToStoreSettings}
      />
    </section>
  );
}
