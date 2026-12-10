import { useEffect, useMemo, useState } from 'react';
import { Award, ChevronRight, Crown, Gift, Loader2, TrendingUp, Users } from 'lucide-react';
import { Customer, Order, Store } from '../types/pos';
import { formatCents } from '../lib/format';
import {
  computeLoyaltyAnalytics,
  LoyaltyTimeframe,
  resolveLoyaltyTimeframeRange,
} from '../lib/loyaltyAnalytics';
import { resolveLoyaltyConfig } from '../lib/posMath';
import { formatMonthInputValue } from '../lib/salesExport';
import { fetchLoyaltyOrdersRange } from '../services/posService';

interface CustomerLoyaltyPanelProps {
  store: Store;
  customers: Customer[];
  orders: Order[];
  isOnline: boolean;
  onSelectCustomer: (customerId: string) => void;
}

type ChartMetricMode = 'points' | 'participation';
type LeaderboardMode = 'period' | 'lifetime';

export function CustomerLoyaltyPanel({
  store,
  customers,
  orders,
  isOnline,
  onSelectCustomer,
}: CustomerLoyaltyPanelProps) {
  const now = useMemo(() => new Date(), []);
  const thisMonthStr = useMemo(() => formatMonthInputValue(now), [now]);
  const loyaltyConfig = useMemo(() => resolveLoyaltyConfig(store), [store]);

  const [timeframe, setTimeframe] = useState<LoyaltyTimeframe>('30days');
  const [selectedMonth, setSelectedMonth] = useState<string>(thisMonthStr);
  const [chartMode, setChartMode] = useState<ChartMetricMode>('points');
  const [leaderboardMode, setLeaderboardMode] = useState<LeaderboardMode>('period');
  const [inspectedDateKey, setInspectedDateKey] = useState<string | null>(null);

  const [fetchedOrders, setFetchedOrders] = useState<Order[] | null>(null);
  const [loadingRange, setLoadingRange] = useState(false);
  const [rangeTruncated, setRangeTruncated] = useState(false);
  const [offlineFallback, setOfflineFallback] = useState(false);

  const activeRange = useMemo(
    () => resolveLoyaltyTimeframeRange(timeframe, selectedMonth, now),
    [timeframe, selectedMonth, now],
  );

  useEffect(() => {
    if (!activeRange.valid) {
      setFetchedOrders([]);
      setLoadingRange(false);
      setRangeTruncated(false);
      return;
    }

    if (!isOnline) {
      setFetchedOrders(null);
      setLoadingRange(false);
      setRangeTruncated(false);
      setOfflineFallback(true);
      return;
    }

    let cancelled = false;
    setLoadingRange(true);
    setOfflineFallback(false);

    void fetchLoyaltyOrdersRange(store.id, activeRange.start, activeRange.end)
      .then((res) => {
        if (cancelled) return;
        if (res.fromOfflineFallback) {
          setFetchedOrders(null);
          setOfflineFallback(true);
          setRangeTruncated(false);
        } else {
          setFetchedOrders(res.orders);
          setRangeTruncated(res.truncated);
          setOfflineFallback(false);
        }
      })
      .catch(() => {
        if (cancelled) return;
        setFetchedOrders(null);
        setOfflineFallback(true);
        setRangeTruncated(false);
      })
      .finally(() => {
        if (!cancelled) setLoadingRange(false);
      });

    return () => {
      cancelled = true;
    };
  }, [store.id, isOnline, activeRange.valid, activeRange.start.getTime(), activeRange.end.getTime()]);

  const mergedOrders = useMemo(() => {
    if (fetchedOrders === null) return orders;
    const seen = new Set(fetchedOrders.map((o) => o.id));
    const extras = orders.filter((o) => !seen.has(o.id));
    return [...extras, ...fetchedOrders];
  }, [fetchedOrders, orders]);

  const summary = useMemo(
    () =>
      computeLoyaltyAnalytics({
        customers,
        orders: mergedOrders,
        startDate: activeRange.start,
        endDate: activeRange.end,
        now,
      }),
    [customers, mergedOrders, activeRange.start, activeRange.end, now],
  );

  const defaultInspectedBucket = useMemo(() => {
    const activeDay = [...summary.dailyBuckets]
      .reverse()
      .find((b) => b.totalOrders > 0 || b.pointsEarned > 0 || b.pointsRedeemed > 0);
    return activeDay || summary.dailyBuckets[summary.dailyBuckets.length - 1] || null;
  }, [summary.dailyBuckets]);

  const inspectedBucket = useMemo(() => {
    if (inspectedDateKey) {
      const matched = summary.dailyBuckets.find((b) => b.dateKey === inspectedDateKey);
      if (matched) return matched;
    }
    return defaultInspectedBucket;
  }, [summary.dailyBuckets, inspectedDateKey, defaultInspectedBucket]);

  const memberPct = summary.attachmentRatePct;
  const guestPct = summary.totalOrders > 0 ? 100 - memberPct : 0;

  const activeLeaderboard =
    leaderboardMode === 'period' ? summary.topSpendersPeriod : summary.topSpendersLifetime;

  const labelStep = summary.dailyBuckets.length > 10 ? 5 : 1;

  return (
    <div className="space-y-6">
      {/* Timeframe Switcher + Status */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <div
            role="group"
            aria-label="Loyalty analytics timeframe"
            className="inline-flex items-center gap-1 p-1 rounded-lg glass-panel border"
          >
            {(
              [
                { id: '7days', label: 'Last 7 Days' },
                { id: '30days', label: 'Last 30 Days' },
                { id: 'month', label: 'Monthly' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                aria-pressed={timeframe === opt.id}
                onClick={() => {
                  setTimeframe(opt.id);
                  setInspectedDateKey(null);
                }}
                className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  timeframe === opt.id
                    ? 'bg-[#242936] text-amber-300'
                    : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {timeframe === 'month' && (
            <input
              type="month"
              value={selectedMonth}
              max={thisMonthStr}
              onChange={(e) => {
                setSelectedMonth(e.target.value);
                setInspectedDateKey(null);
              }}
              aria-label="Select loyalty month"
              className="px-3 py-1.5 rounded-lg glass-panel border text-xs font-mono text-[#F1F5F9] focus:outline-none focus:border-amber-500"
            />
          )}

          {loadingRange && (
            <span className="inline-flex items-center gap-1.5 text-xs text-[#94A3B8]">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-400" />
              Loading loyalty history...
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs text-[#94A3B8]">
          {offlineFallback && (
            <span className="text-amber-300">
              Offline view · showing metrics from cached recent orders
            </span>
          )}
          {rangeTruncated && !offlineFallback && (
            <span className="text-amber-300">
              Showing latest 1,000 orders in {activeRange.label}
            </span>
          )}
          <span className="font-mono tabular-nums text-[#64748B]">{activeRange.label}</span>
        </div>
      </div>

      {/* 4 Loyalty KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-4 rounded-xl glass-panel border">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs text-[#94A3B8]">Points Redeemed</p>
            <Gift className="w-3.5 h-3.5 text-amber-400 shrink-0" aria-hidden="true" />
          </div>
          <p className="text-2xl font-mono font-semibold tabular-nums text-amber-400 mt-1">
            {summary.pointsRedeemed.toLocaleString()} pts
          </p>
          <p className="text-[11px] text-[#94A3B8] font-mono tabular-nums mt-1">
            {formatCents(summary.loyaltyDiscountCents, store.currencySymbol)} value ·{' '}
            {summary.redemptionOrderCount} order{summary.redemptionOrderCount === 1 ? '' : 's'}
          </p>
        </div>

        <div className="p-4 rounded-xl glass-panel border">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs text-[#94A3B8]">Net Points Issued</p>
            <Award className="w-3.5 h-3.5 text-sage-400 shrink-0" aria-hidden="true" />
          </div>
          <p className="text-2xl font-mono font-semibold tabular-nums text-sage-400 mt-1">
            {summary.netPointsIssued.toLocaleString()} pts
          </p>
          <p className="text-[11px] text-[#94A3B8] font-mono tabular-nums mt-1">
            {summary.pointsClawedBack > 0
              ? `-${summary.pointsClawedBack.toLocaleString()} refunded · `
              : ''}
            {summary.totalOutstandingPoints.toLocaleString()} pts held
          </p>
        </div>

        <div className="p-4 rounded-xl glass-panel border">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs text-[#94A3B8]">Participation Rate</p>
            <TrendingUp className="w-3.5 h-3.5 text-sage-300 shrink-0" aria-hidden="true" />
          </div>
          <p className="text-2xl font-mono font-semibold tabular-nums text-[#F1F5F9] mt-1">
            {summary.attachmentRatePct}%
          </p>
          <p className="text-[11px] text-[#94A3B8] font-mono tabular-nums mt-1">
            {summary.memberOrders} of {summary.totalOrders} orders attached
          </p>
        </div>

        <div className="p-4 rounded-xl glass-panel border">
          <div className="flex items-center justify-between gap-2">
            <p className="text-xs text-[#94A3B8]">Active Loyalty Members</p>
            <Users className="w-3.5 h-3.5 text-terracotta-300 shrink-0" aria-hidden="true" />
          </div>
          <p className="text-2xl font-mono font-semibold tabular-nums text-terracotta-300 mt-1">
            {summary.activeMemberCount}
          </p>
          <p className="text-[11px] text-[#94A3B8] font-mono tabular-nums mt-1">
            {summary.repeatMembersCount} repeat · {summary.enrolledMembersWithPoints} with points
          </p>
        </div>
      </div>

      {/* 2-Column Trends Chart & Program Attachment Breakdown */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="lg:col-span-2 p-5 rounded-xl glass-panel border flex flex-col justify-between space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-[#F1F5F9]">
                Participation &amp; Points Trends
              </h2>
              <p className="text-xs text-[#94A3B8] mt-0.5">
                {chartMode === 'points'
                  ? 'Daily points earned vs. redeemed across store checkouts'
                  : 'Daily member-attached orders vs. guest checkouts'}
              </p>
            </div>

            <div className="flex items-center gap-1 p-1 rounded-lg glass-inset border">
              <button
                type="button"
                aria-pressed={chartMode === 'points'}
                onClick={() => setChartMode('points')}
                className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  chartMode === 'points'
                    ? 'bg-[#242936] text-sage-300'
                    : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                }`}
              >
                Points Activity
              </button>
              <button
                type="button"
                aria-pressed={chartMode === 'participation'}
                onClick={() => setChartMode('participation')}
                className={`px-2.5 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                  chartMode === 'participation'
                    ? 'bg-[#242936] text-amber-300'
                    : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                }`}
              >
                Order Attachment
              </button>
            </div>
          </div>

          {summary.totalOrders === 0 ? (
            <div className="h-44 rounded-lg glass-inset border flex flex-col items-center justify-center text-center px-4">
              <p className="text-xs font-medium text-[#CBD5E1]">
                No loyalty or checkout activity in {activeRange.label}
              </p>
              <p className="text-[11px] text-[#64748B] mt-1">
                Attach customers at checkout or switch to a wider timeframe to inspect trends.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex items-center gap-4 text-[11px] text-[#94A3B8]">
                {chartMode === 'points' ? (
                  <>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-xs bg-sage-500" aria-hidden="true" />
                      Points Earned
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-xs bg-amber-500" aria-hidden="true" />
                      Points Redeemed
                    </span>
                  </>
                ) : (
                  <>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-xs bg-sage-500" aria-hidden="true" />
                      Member Orders
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <span className="w-2.5 h-2.5 rounded-xs bg-[#334155]" aria-hidden="true" />
                      Guest Orders
                    </span>
                  </>
                )}
              </div>

              <div
                className="h-40 flex items-end gap-1 pt-2"
                role="region"
                aria-label="Daily loyalty trend chart"
              >
                {summary.dailyBuckets.map((bucket, idx) => {
                  const isSelected = inspectedBucket?.dateKey === bucket.dateKey;
                  const showLabel =
                    idx === 0 ||
                    idx === summary.dailyBuckets.length - 1 ||
                    idx % labelStep === 0;

                  const earnedPct =
                    bucket.pointsEarned > 0
                      ? Math.max(8, Math.round((bucket.pointsEarned / summary.maxDailyPoints) * 100))
                      : 0;
                  const redeemedPct =
                    bucket.pointsRedeemed > 0
                      ? Math.max(
                          8,
                          Math.round((bucket.pointsRedeemed / summary.maxDailyPoints) * 100),
                        )
                      : 0;

                  const orderHeightPct =
                    bucket.totalOrders > 0
                      ? Math.max(10, Math.round((bucket.totalOrders / summary.maxDailyOrders) * 100))
                      : 0;
                  const memberSharePct =
                    bucket.totalOrders > 0
                      ? Math.round((bucket.memberOrders / bucket.totalOrders) * 100)
                      : 0;
                  const guestSharePct = bucket.totalOrders > 0 ? 100 - memberSharePct : 0;

                  const ariaSummary =
                    chartMode === 'points'
                      ? `${bucket.label}: ${bucket.pointsEarned} points earned, ${bucket.pointsRedeemed} points redeemed`
                      : `${bucket.label}: ${bucket.memberOrders} member orders out of ${bucket.totalOrders} total (${bucket.attachmentRatePct}%)`;

                  return (
                    <button
                      key={bucket.dateKey}
                      type="button"
                      onMouseEnter={() => setInspectedDateKey(bucket.dateKey)}
                      onFocus={() => setInspectedDateKey(bucket.dateKey)}
                      onClick={() => setInspectedDateKey(bucket.dateKey)}
                      aria-label={ariaSummary}
                      aria-pressed={isSelected}
                      className={`flex-1 min-w-0 h-full flex flex-col items-center justify-end gap-1.5 rounded-md px-0.5 py-1 transition-colors cursor-pointer ${
                        isSelected ? 'bg-white/[0.06]' : 'hover:bg-white/[0.03]'
                      }`}
                    >
                      <div className="w-full flex-1 flex items-end justify-center gap-0.5">
                        {chartMode === 'points' ? (
                          bucket.pointsEarned > 0 || bucket.pointsRedeemed > 0 ? (
                            <>
                              <div
                                style={{ height: `${earnedPct}%` }}
                                className="flex-1 max-w-[10px] rounded-t bg-sage-500/85"
                              />
                              <div
                                style={{ height: `${redeemedPct}%` }}
                                className="flex-1 max-w-[10px] rounded-t bg-amber-500/90"
                              />
                            </>
                          ) : (
                            <div
                              style={{ height: '3%' }}
                              className="w-full max-w-[16px] rounded-t bg-[#1D222D]"
                            />
                          )
                        ) : bucket.totalOrders > 0 ? (
                          <div
                            style={{ height: `${orderHeightPct}%` }}
                            className="w-full max-w-[18px] rounded-t overflow-hidden flex flex-col justify-end"
                          >
                            {guestSharePct > 0 && (
                              <div
                                style={{ height: `${guestSharePct}%` }}
                                className="w-full bg-[#334155]"
                              />
                            )}
                            {memberSharePct > 0 && (
                              <div
                                style={{ height: `${memberSharePct}%` }}
                                className="w-full bg-sage-500/85"
                              />
                            )}
                          </div>
                        ) : (
                          <div
                            style={{ height: '3%' }}
                            className="w-full max-w-[16px] rounded-t bg-[#1D222D]"
                          />
                        )}
                      </div>

                      <span className="text-[10px] font-mono tabular-nums text-[#64748B] h-3.5 leading-none whitespace-nowrap">
                        {showLabel ? bucket.shortLabel : ''}
                      </span>
                    </button>
                  );
                })}
              </div>

              {inspectedBucket && (
                <div
                  data-testid="loyalty-trend-readout"
                  className="px-3.5 py-2.5 rounded-lg glass-inset border flex flex-wrap items-center justify-between gap-2 text-xs"
                >
                  <span className="font-medium text-[#F1F5F9]">{inspectedBucket.label}</span>
                  <div className="flex flex-wrap items-center gap-3 font-mono tabular-nums text-[11px]">
                    <span className="text-sage-400">
                      +{inspectedBucket.pointsEarned.toLocaleString()} earned
                    </span>
                    <span className="text-amber-400">
                      -{inspectedBucket.pointsRedeemed.toLocaleString()} redeemed
                      {inspectedBucket.discountCents > 0
                        ? ` (${formatCents(inspectedBucket.discountCents, store.currencySymbol)})`
                        : ''}
                    </span>
                    <span className="text-[#CBD5E1]">
                      {inspectedBucket.memberOrders}/{inspectedBucket.totalOrders} attached (
                      {inspectedBucket.attachmentRatePct}%)
                    </span>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Program Attachment Breakdown */}
        <div className="p-5 rounded-xl glass-panel border flex flex-col justify-between space-y-5">
          <div className="space-y-4">
            <div className="space-y-2.5">
              <h2 className="text-sm font-semibold text-[#F1F5F9]">Program Attachment</h2>
              <div className="h-2.5 w-full rounded-full overflow-hidden bg-[#090B0E]/80 flex">
                <div style={{ width: `${memberPct}%` }} className="bg-sage-500 h-full" />
                <div style={{ width: `${guestPct}%` }} className="bg-[#334155] h-full" />
              </div>
              <div className="space-y-1.5 text-xs">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-2 text-[#94A3B8]">
                    <span className="w-2.5 h-2.5 rounded-xs bg-sage-500" aria-hidden="true" />
                    Member Checkouts ({memberPct}%)
                  </span>
                  <span className="font-mono tabular-nums text-[#F1F5F9]">
                    {summary.memberOrders}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-2 text-[#94A3B8]">
                    <span className="w-2.5 h-2.5 rounded-xs bg-[#334155]" aria-hidden="true" />
                    Guest Checkouts ({guestPct}%)
                  </span>
                  <span className="font-mono tabular-nums text-[#CBD5E1]">
                    {summary.guestOrders}
                  </span>
                </div>
              </div>
            </div>

            <div className="pt-4 border-t border-white/[0.08] space-y-2.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-[#94A3B8]">Redemption Rate</span>
                <span className="font-mono font-semibold tabular-nums text-amber-400">
                  {summary.redemptionRatePct}% of member orders
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[#94A3B8]">Avg Member Basket</span>
                <span className="font-mono tabular-nums text-sage-300">
                  {formatCents(summary.avgMemberBasketCents, store.currencySymbol)}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[#94A3B8]">Avg Guest Basket</span>
                <span className="font-mono tabular-nums text-[#CBD5E1]">
                  {formatCents(summary.avgGuestBasketCents, store.currencySymbol)}
                </span>
              </div>
            </div>
          </div>

          <div className="pt-4 border-t border-white/[0.08] space-y-1">
            <div className="flex items-center justify-between text-xs">
              <span className="text-[#94A3B8]">Reward Configuration</span>
              <span className={loyaltyConfig.enabled ? 'text-sage-400 font-medium' : 'text-amber-300'}>
                {loyaltyConfig.enabled ? 'Active' : 'Paused'}
              </span>
            </div>
            <p className="text-[11px] font-mono tabular-nums text-[#CBD5E1]">
              {loyaltyConfig.pointsPerUnit} pt / {store.currencySymbol}1 ·{' '}
              {loyaltyConfig.redeemPointsBlock} pts ={' '}
              {formatCents(loyaltyConfig.redeemValueCents, store.currencySymbol)} off
            </p>
          </div>
        </div>
      </div>

      {/* Top Spenders Leaderboard */}
      <div className="glass-panel border rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Crown className="w-4 h-4 text-amber-400 shrink-0" aria-hidden="true" />
            <div>
              <h2 className="text-sm font-semibold text-[#F1F5F9]">Top Spenders Leaderboard</h2>
              <p className="text-xs text-[#94A3B8]">
                Click any member to inspect purchase history and loyalty balance
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1 p-1 rounded-lg glass-inset border">
            <button
              type="button"
              aria-pressed={leaderboardMode === 'period'}
              onClick={() => setLeaderboardMode('period')}
              className={`px-3 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                leaderboardMode === 'period'
                  ? 'bg-[#242936] text-amber-300'
                  : 'text-[#94A3B8] hover:text-[#F1F5F9]'
              }`}
            >
              Period Spend
            </button>
            <button
              type="button"
              aria-pressed={leaderboardMode === 'lifetime'}
              onClick={() => setLeaderboardMode('lifetime')}
              className={`px-3 py-1 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                leaderboardMode === 'lifetime'
                  ? 'bg-[#242936] text-sage-300'
                  : 'text-[#94A3B8] hover:text-[#F1F5F9]'
              }`}
            >
              Lifetime Spend
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-white/[0.08] text-xs font-medium text-[#94A3B8] glass-inset">
                <th className="py-3 px-4 w-14">Rank</th>
                <th className="py-3 px-4">Member</th>
                <th className="py-3 px-4 text-right">
                  {leaderboardMode === 'period' ? 'Period Orders' : 'Total Visits'}
                </th>
                <th className="py-3 px-4 text-right">Points Balance</th>
                <th className="py-3 px-4 text-right">Period Redeemed</th>
                <th className="py-3 px-4 text-right">
                  {leaderboardMode === 'period' ? 'Period Spend' : 'Lifetime Spend'}
                </th>
                <th className="py-3 px-3 w-10" aria-hidden="true" />
              </tr>
            </thead>
            <tbody className="divide-y divide-[#242936] text-sm">
              {activeLeaderboard.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-xs text-[#64748B]">
                    {leaderboardMode === 'period' && customers.length > 0 ? (
                      <div className="space-y-2">
                        <p>No member orders recorded during {activeRange.label}.</p>
                        <button
                          type="button"
                          onClick={() => setLeaderboardMode('lifetime')}
                          className="px-3 py-1.5 rounded-lg glass-surface border text-xs text-[#F1F5F9] hover:border-sage-500/50 cursor-pointer"
                        >
                          View Lifetime Top Spenders
                        </button>
                      </div>
                    ) : (
                      'No customer loyalty activity yet. Attach customers at checkout to track top spenders.'
                    )}
                  </td>
                </tr>
              ) : (
                activeLeaderboard.map((entry, idx) => {
                  const primarySpendCents =
                    leaderboardMode === 'period' ? entry.periodSpendCents : entry.lifetimeSpendCents;
                  const secondarySpendCents =
                    leaderboardMode === 'period' ? entry.lifetimeSpendCents : entry.periodSpendCents;
                  return (
                    <tr
                      key={entry.customerId}
                      tabIndex={0}
                      onClick={() => onSelectCustomer(entry.customerId)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          onSelectCustomer(entry.customerId);
                        }
                      }}
                      className="hover:bg-[#171B23]/80 focus:outline-none focus:bg-[#171B23] transition-colors cursor-pointer"
                    >
                      <td className="py-3 px-4 font-mono tabular-nums text-xs text-[#94A3B8]">
                        #{idx + 1}
                      </td>
                      <td className="py-3 px-4">
                        <p className="font-medium text-[#F1F5F9]">{entry.name}</p>
                        <p className="text-[11px] text-[#64748B]">
                          {[entry.phone, entry.email].filter(Boolean).join(' · ') || 'Member profile'}
                        </p>
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-[#CBD5E1]">
                        {leaderboardMode === 'period' ? entry.periodOrders : entry.visitCount}
                      </td>
                      <td className="py-3 px-4 text-right font-mono font-semibold tabular-nums text-sage-400">
                        {entry.pointsBalance.toLocaleString()} pts
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-amber-400">
                        {entry.periodPointsRedeemed > 0
                          ? `${entry.periodPointsRedeemed.toLocaleString()} pts`
                          : '—'}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <p className="font-mono font-semibold tabular-nums text-[#F1F5F9]">
                          {formatCents(primarySpendCents, store.currencySymbol)}
                        </p>
                        <p className="text-[11px] font-mono tabular-nums text-[#64748B]">
                          {leaderboardMode === 'period'
                            ? `Lifetime ${formatCents(secondarySpendCents, store.currencySymbol)}`
                            : `Period ${formatCents(secondarySpendCents, store.currencySymbol)}`}
                        </p>
                      </td>
                      <td className="py-3 px-3 text-right text-[#64748B]">
                        <ChevronRight className="w-4 h-4 inline" aria-hidden="true" />
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
