import { Order, Product, Store } from '../types/pos';
import { formatDateInputValue } from './salesExport';

const DAY_MS = 24 * 60 * 60 * 1000;

export type ProjectionConfidenceLevel = 'none' | 'early' | 'moderate' | 'strong';

export interface DailyForecastPoint {
  dateKey: string;
  weekdayShort: string;
  weekdayLong: string;
  dateLabel: string;
  isTomorrow: boolean;
  projectedRevenueCents: number;
  lowCents: number;
  highCents: number;
  projectedOrders: number;
  liftPct: number;
  isPeakDay: boolean;
  sampleWeeks: number;
  usedFallbackAverage: boolean;
}

export interface PeakHourWindow {
  startHour: number;
  endHour: number;
  label: string;
  ordersCount: number;
  sharePct: number;
}

export interface RestockPrepItem {
  productId: string;
  sku: string;
  name: string;
  category: string;
  currentStockQty: number;
  lowStockThreshold: number;
  unitsSoldBaseline: number;
  projected7dUnits: number;
  shortfallUnits: number;
  suggestedOrderQty: number;
  daysOfCover: number | null;
  urgency: 'critical' | 'low_buffer';
}

export interface RevenueProjectionSummary {
  projectedWeekRevenueCents: number;
  projectedWeekLowCents: number;
  projectedWeekHighCents: number;
  priorWeekRevenueCents: number;
  trendDeltaPct: number | null;
  projectedWeekOrders: number;
  avgDailyOrders: number;
  avgTicketCents: number;
  dailyForecast: DailyForecastPoint[];
  maxDailyForecastCents: number;
  peakDay: DailyForecastPoint | null;
  peakHourWindow: PeakHourWindow | null;
  restockPrepItems: RestockPrepItem[];
  totalRestockAlertsCount: number;
  baselineSampleDays: number;
  baselineSpanDays: number;
  analyzedOrdersCount: number;
  confidenceLevel: ProjectionConfidenceLevel;
  usedDayOneFallback: boolean;
}

export function resolveProjectionBaselineRange(now = new Date()): {
  start: Date;
  end: Date;
} {
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 28, 0, 0, 0, 0);
  return { start, end };
}

function getLocalMidnightMs(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate(), 0, 0, 0, 0).getTime();
}

function formatHourWindowLabel(startHour: number, endHour: number): string {
  const fmt = (h: number) => `${String(h % 24).padStart(2, '0')}:00`;
  return `${fmt(startHour)} – ${fmt(endHour)}`;
}

interface DayAggregate {
  dateKey: string;
  midnightMs: number;
  dow: number;
  revenueCents: number;
  ordersCount: number;
}

export function computeRevenueProjections(params: {
  orders: Order[];
  products: Product[];
  now?: Date;
}): RevenueProjectionSummary {
  const { orders, products, now = new Date() } = params;
  const { start, end } = resolveProjectionBaselineRange(now);
  const startMs = start.getTime();
  const endMs = end.getTime();
  const todayMidnightMs = getLocalMidnightMs(now);

  const dayMap = new Map<string, DayAggregate>();
  const hourCounts = new Array<number>(24).fill(0);
  const hourRevenue = new Array<number>(24).fill(0);
  const completedProductUnits = new Map<string, number>();
  const todayProductUnits = new Map<string, number>();

  let analyzedOrdersCount = 0;
  let earliestCompletedMidnightMs: number | null = null;
  let hasTodayOrders = false;

  for (const order of orders) {
    if (order.status === 'refunded') continue;

    const orderDate = order.createdAt ? order.createdAt.toDate() : now;
    const orderMs = orderDate.getTime();
    if (orderMs < startMs || orderMs > endMs) continue;

    const netCents = Math.max(0, order.totalCents - Math.max(0, order.refundedCents ?? 0));
    const dayMidnightMs = getLocalMidnightMs(orderDate);
    const dateKey = formatDateInputValue(orderDate);
    const isCompletedDay = dayMidnightMs < todayMidnightMs;

    analyzedOrdersCount += 1;

    if (isCompletedDay) {
      if (earliestCompletedMidnightMs === null || dayMidnightMs < earliestCompletedMidnightMs) {
        earliestCompletedMidnightMs = dayMidnightMs;
      }
    } else if (dayMidnightMs === todayMidnightMs) {
      hasTodayOrders = true;
    }

    const existing = dayMap.get(dateKey) ?? {
      dateKey,
      midnightMs: dayMidnightMs,
      dow: orderDate.getDay(),
      revenueCents: 0,
      ordersCount: 0,
    };
    existing.revenueCents += netCents;
    existing.ordersCount += 1;
    dayMap.set(dateKey, existing);

    const hour = orderDate.getHours();
    hourCounts[hour] += 1;
    hourRevenue[hour] += netCents;

    const targetUnitMap = isCompletedDay ? completedProductUnits : todayProductUnits;
    for (const item of order.items) {
      const netQty = Math.max(0, item.qty - Math.max(0, item.returnedQty ?? 0));
      if (netQty <= 0) continue;
      targetUnitMap.set(item.productId, (targetUnitMap.get(item.productId) ?? 0) + netQty);
    }
  }

  const usedDayOneFallback = earliestCompletedMidnightMs === null && hasTodayOrders;

  if (analyzedOrdersCount === 0) {
    const emptyForecast: DailyForecastPoint[] = [];
    for (let offset = 1; offset <= 7; offset += 1) {
      const target = new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate() + offset,
        0,
        0,
        0,
        0,
      );
      emptyForecast.push({
        dateKey: formatDateInputValue(target),
        weekdayShort: target.toLocaleDateString(undefined, { weekday: 'short' }),
        weekdayLong: target.toLocaleDateString(undefined, { weekday: 'long' }),
        dateLabel: target.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }),
        isTomorrow: offset === 1,
        projectedRevenueCents: 0,
        lowCents: 0,
        highCents: 0,
        projectedOrders: 0,
        liftPct: 0,
        isPeakDay: false,
        sampleWeeks: 0,
        usedFallbackAverage: true,
      });
    }

    return {
      projectedWeekRevenueCents: 0,
      projectedWeekLowCents: 0,
      projectedWeekHighCents: 0,
      priorWeekRevenueCents: 0,
      trendDeltaPct: null,
      projectedWeekOrders: 0,
      avgDailyOrders: 0,
      avgTicketCents: 0,
      dailyForecast: emptyForecast,
      maxDailyForecastCents: 0,
      peakDay: null,
      peakHourWindow: null,
      restockPrepItems: [],
      totalRestockAlertsCount: 0,
      baselineSampleDays: 0,
      baselineSpanDays: 0,
      analyzedOrdersCount: 0,
      confidenceLevel: 'none',
      usedDayOneFallback: false,
    };
  }

  // Build weighted daily sample records across the active historical span
  const activeSamples: Array<{
    dow: number;
    revenueCents: number;
    ordersCount: number;
    weight: number;
  }> = [];

  let baselineSpanDays = 1;
  let baselineSampleDays = 0;

  if (usedDayOneFallback) {
    const todayKey = formatDateInputValue(now);
    const todayAgg = dayMap.get(todayKey);
    const rev = todayAgg?.revenueCents ?? 0;
    const cnt = todayAgg?.ordersCount ?? 0;
    activeSamples.push({
      dow: now.getDay(),
      revenueCents: rev,
      ordersCount: cnt,
      weight: 4,
    });
    baselineSpanDays = 1;
    baselineSampleDays = cnt > 0 ? 1 : 0;
  } else {
    const earliestMs = earliestCompletedMidnightMs!;
    const yesterdayDate = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() - 1,
      0,
      0,
      0,
      0,
    );
    const yesterdayMs = yesterdayDate.getTime();
    baselineSpanDays = Math.max(1, Math.round((yesterdayMs - earliestMs) / DAY_MS) + 1);

    const cursor = new Date(earliestMs);
    while (cursor.getTime() <= yesterdayMs) {
      const cMs = cursor.getTime();
      const daysAgo = Math.max(1, Math.round((todayMidnightMs - cMs) / DAY_MS));
      const weekBucket = Math.min(3, Math.floor((daysAgo - 1) / 7));
      const weight = Math.max(1, 4 - weekBucket);
      const key = formatDateInputValue(cursor);
      const agg = dayMap.get(key);
      const rev = agg?.revenueCents ?? 0;
      const cnt = agg?.ordersCount ?? 0;
      if (cnt > 0) baselineSampleDays += 1;

      activeSamples.push({
        dow: cursor.getDay(),
        revenueCents: rev,
        ordersCount: cnt,
        weight,
      });

      cursor.setDate(cursor.getDate() + 1);
    }
  }

  // Overall weighted daily averages (used as fallback for weekdays without samples)
  let totalWeight = 0;
  let totalWeightedRev = 0;
  let totalWeightedOrders = 0;
  for (const sample of activeSamples) {
    totalWeight += sample.weight;
    totalWeightedRev += sample.revenueCents * sample.weight;
    totalWeightedOrders += sample.ordersCount * sample.weight;
  }
  const overallDailyRev = totalWeight > 0 ? totalWeightedRev / totalWeight : 0;
  const overallDailyOrders = totalWeight > 0 ? totalWeightedOrders / totalWeight : 0;

  const dailyForecast: DailyForecastPoint[] = [];
  for (let offset = 1; offset <= 7; offset += 1) {
    const target = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() + offset,
      0,
      0,
      0,
      0,
    );
    const dow = target.getDay();
    const dowSamples = activeSamples.filter((s) => s.dow === dow);

    let projectedRev = 0;
    let projectedOrders = 0;
    let margin = 0;
    let usedFallbackAverage = false;

    if (dowSamples.length > 0) {
      let wSum = 0;
      let revWSum = 0;
      let ordWSum = 0;
      for (const s of dowSamples) {
        wSum += s.weight;
        revWSum += s.revenueCents * s.weight;
        ordWSum += s.ordersCount * s.weight;
      }
      projectedRev = Math.round(revWSum / wSum);
      projectedOrders = ordWSum / wSum;

      if (dowSamples.length >= 2) {
        const variance =
          dowSamples.reduce((acc, s) => {
            const diff = s.revenueCents - projectedRev;
            return acc + s.weight * diff * diff;
          }, 0) / wSum;
        const stdDev = Math.sqrt(variance);
        margin = Math.max(Math.round(projectedRev * 0.12), Math.round(stdDev * 1.1));
      } else {
        margin = Math.round(projectedRev * 0.22);
      }
    } else {
      usedFallbackAverage = true;
      projectedRev = Math.round(overallDailyRev);
      projectedOrders = overallDailyOrders;
      margin = Math.round(projectedRev * 0.28);
    }

    const lowCents = Math.max(0, projectedRev - margin);
    const highCents = projectedRev + margin;

    dailyForecast.push({
      dateKey: formatDateInputValue(target),
      weekdayShort: target.toLocaleDateString(undefined, { weekday: 'short' }),
      weekdayLong: target.toLocaleDateString(undefined, { weekday: 'long' }),
      dateLabel: target.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }),
      isTomorrow: offset === 1,
      projectedRevenueCents: projectedRev,
      lowCents,
      highCents,
      projectedOrders: Number(projectedOrders.toFixed(1)),
      liftPct: 0,
      isPeakDay: false,
      sampleWeeks: dowSamples.length,
      usedFallbackAverage,
    });
  }

  const projectedWeekRevenueCents = dailyForecast.reduce(
    (sum, d) => sum + d.projectedRevenueCents,
    0,
  );
  const projectedWeekLowCents = dailyForecast.reduce((sum, d) => sum + d.lowCents, 0);
  const projectedWeekHighCents = dailyForecast.reduce((sum, d) => sum + d.highCents, 0);
  const rawWeekOrders = dailyForecast.reduce((sum, d) => sum + d.projectedOrders, 0);
  const projectedWeekOrders = Math.round(rawWeekOrders);
  const avgDailyOrders = Number((rawWeekOrders / 7).toFixed(1));
  const avgTicketCents =
    projectedWeekOrders > 0 ? Math.round(projectedWeekRevenueCents / projectedWeekOrders) : 0;

  const meanDailyRev = projectedWeekRevenueCents / 7;
  let maxDailyForecastCents = 0;
  let peakCandidate: DailyForecastPoint | null = null;

  for (const day of dailyForecast) {
    if (day.projectedRevenueCents > maxDailyForecastCents) {
      maxDailyForecastCents = day.projectedRevenueCents;
    }
    day.liftPct =
      meanDailyRev > 0 ? Math.round(((day.projectedRevenueCents - meanDailyRev) / meanDailyRev) * 100) : 0;

    if (
      projectedWeekRevenueCents > 0 &&
      (!peakCandidate ||
        day.projectedRevenueCents > peakCandidate.projectedRevenueCents ||
        (day.projectedRevenueCents === peakCandidate.projectedRevenueCents &&
          day.projectedOrders > peakCandidate.projectedOrders))
    ) {
      peakCandidate = day;
    }
  }

  if (peakCandidate) {
    peakCandidate.isPeakDay = true;
  }

  // Prior 7 completed days revenue for week-over-week comparison
  let priorWeekRevenueCents = 0;
  for (let daysBack = 1; daysBack <= 7; daysBack += 1) {
    const priorDate = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() - daysBack,
      0,
      0,
      0,
      0,
    );
    const agg = dayMap.get(formatDateInputValue(priorDate));
    if (agg) priorWeekRevenueCents += agg.revenueCents;
  }

  const trendDeltaPct =
    priorWeekRevenueCents > 0
      ? Math.round(((projectedWeekRevenueCents - priorWeekRevenueCents) / priorWeekRevenueCents) * 100)
      : null;

  // Peak 3-hour transaction window across 28-day baseline
  let bestStartHour = -1;
  let bestOrders = 0;
  let bestRev = 0;
  for (let h = 0; h <= 21; h += 1) {
    const blockOrders = hourCounts[h] + hourCounts[h + 1] + hourCounts[h + 2];
    const blockRev = hourRevenue[h] + hourRevenue[h + 1] + hourRevenue[h + 2];
    if (blockOrders > bestOrders || (blockOrders === bestOrders && blockRev > bestRev)) {
      bestOrders = blockOrders;
      bestRev = blockRev;
      bestStartHour = h;
    }
  }

  const peakHourWindow: PeakHourWindow | null =
    bestStartHour >= 0 && bestOrders > 0
      ? {
          startHour: bestStartHour,
          endHour: bestStartHour + 3,
          label: formatHourWindowLabel(bestStartHour, bestStartHour + 3),
          ordersCount: bestOrders,
          sharePct: Math.round((bestOrders / analyzedOrdersCount) * 100),
        }
      : null;

  // Tracked SKU 7-day demand vs current inventory
  const velocityUnitsMap = usedDayOneFallback ? todayProductUnits : completedProductUnits;
  const velocitySpanDays = usedDayOneFallback ? 1 : baselineSpanDays;

  const restockAlerts: RestockPrepItem[] = [];
  for (const product of products) {
    if (!product.active || !product.trackInventory) continue;
    const unitsSoldBaseline = velocityUnitsMap.get(product.id) ?? 0;
    if (unitsSoldBaseline <= 0) continue;

    const dailyVelocity = unitsSoldBaseline / velocitySpanDays;
    const projected7dUnits = Math.max(1, Math.ceil(dailyVelocity * 7));
    const stock = Math.max(0, product.stockQty);
    const lowThreshold = Math.max(0, product.lowStockThreshold);

    const remainingAfterWeek = stock - projected7dUnits;
    if (stock >= projected7dUnits && remainingAfterWeek > lowThreshold) {
      continue;
    }

    const shortfallUnits = Math.max(0, projected7dUnits - stock);
    const targetUnits = projected7dUnits + lowThreshold;
    const suggestedOrderQty = Math.max(1, targetUnits - stock);
    const daysOfCover = dailyVelocity > 0 ? Number((stock / dailyVelocity).toFixed(1)) : null;
    const urgency: 'critical' | 'low_buffer' = stock < projected7dUnits ? 'critical' : 'low_buffer';

    restockAlerts.push({
      productId: product.id,
      sku: product.sku,
      name: product.name,
      category: product.category,
      currentStockQty: product.stockQty,
      lowStockThreshold: product.lowStockThreshold,
      unitsSoldBaseline,
      projected7dUnits,
      shortfallUnits,
      suggestedOrderQty,
      daysOfCover,
      urgency,
    });
  }

  restockAlerts.sort((a, b) => {
    if (a.urgency !== b.urgency) return a.urgency === 'critical' ? -1 : 1;
    const coverA = a.daysOfCover ?? Number.POSITIVE_INFINITY;
    const coverB = b.daysOfCover ?? Number.POSITIVE_INFINITY;
    if (coverA !== coverB) return coverA - coverB;
    if (b.shortfallUnits !== a.shortfallUnits) return b.shortfallUnits - a.shortfallUnits;
    return b.projected7dUnits - a.projected7dUnits;
  });

  let confidenceLevel: ProjectionConfidenceLevel = 'none';
  if (baselineSampleDays >= 18) confidenceLevel = 'strong';
  else if (baselineSampleDays >= 7) confidenceLevel = 'moderate';
  else if (baselineSampleDays >= 1) confidenceLevel = 'early';

  return {
    projectedWeekRevenueCents,
    projectedWeekLowCents,
    projectedWeekHighCents,
    priorWeekRevenueCents,
    trendDeltaPct,
    projectedWeekOrders,
    avgDailyOrders,
    avgTicketCents,
    dailyForecast,
    maxDailyForecastCents,
    peakDay: peakCandidate,
    peakHourWindow,
    restockPrepItems: restockAlerts.slice(0, 5),
    totalRestockAlertsCount: restockAlerts.length,
    baselineSampleDays,
    baselineSpanDays,
    analyzedOrdersCount,
    confidenceLevel,
    usedDayOneFallback,
  };
}

export const DEFAULT_ORDERS_PER_STAFF = 25;
export const MIN_ORDERS_PER_STAFF = 5;
export const MAX_ORDERS_PER_STAFF = 150;

export const WEEKDAY_STAFFING_DAYS = [
  { index: 0, key: '0', short: 'Sun', long: 'Sunday' },
  { index: 1, key: '1', short: 'Mon', long: 'Monday' },
  { index: 2, key: '2', short: 'Tue', long: 'Tuesday' },
  { index: 3, key: '3', short: 'Wed', long: 'Wednesday' },
  { index: 4, key: '4', short: 'Thu', long: 'Thursday' },
  { index: 5, key: '5', short: 'Fri', long: 'Friday' },
  { index: 6, key: '6', short: 'Sat', long: 'Saturday' },
] as const;

export type StaffingLoadLevel = 'none' | 'light' | 'steady' | 'busy' | 'peak';

export interface ResolvedStoreStaffingConfig {
  defaultOrdersPerStaff: number;
  weekdayOverrides: Record<string, number>;
  customDaysCount: number;
}

export interface DailyStaffingRequirement {
  dateKey: string;
  weekdayShort: string;
  weekdayLong: string;
  dateLabel: string;
  isTomorrow: boolean;
  isPeakDay: boolean;
  projectedOrders: number;
  roundedOrders: number;
  baseStaff: number;
  rushStaff: number;
  totalStaff: number;
  targetOrdersPerStaff: number;
  isCustomRatio: boolean;
  rushWindowLabel: string | null;
  ordersPerStaffActual: number;
  loadLevel: StaffingLoadLevel;
}

export interface StaffingRequirementsSummary {
  ordersPerStaff: number;
  defaultOrdersPerStaff: number;
  hasCustomWeekdayOverrides: boolean;
  isWhatIfOverride: boolean;
  totalWeeklyShifts: number;
  totalBaseShifts: number;
  totalRushShifts: number;
  peakDayTotalShifts: number;
  avgOrdersPerStaffShift: number;
  dailyRows: DailyStaffingRequirement[];
}

export function sanitizeOrdersPerStaff(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_ORDERS_PER_STAFF;
  return Math.min(MAX_ORDERS_PER_STAFF, Math.max(MIN_ORDERS_PER_STAFF, Math.round(value)));
}

export function resolveStoreStaffingConfig(
  store?: Pick<Store, 'staffingDefaultOrdersPerStaff' | 'staffingWeekdayOverrides'> | null,
): ResolvedStoreStaffingConfig {
  const defaultOrdersPerStaff =
    store?.staffingDefaultOrdersPerStaff !== undefined
      ? sanitizeOrdersPerStaff(store.staffingDefaultOrdersPerStaff)
      : DEFAULT_ORDERS_PER_STAFF;

  const weekdayOverrides: Record<string, number> = {};
  const rawOverrides = store?.staffingWeekdayOverrides;
  if (rawOverrides && typeof rawOverrides === 'object') {
    for (const day of WEEKDAY_STAFFING_DAYS) {
      const val = rawOverrides[day.key];
      if (val !== undefined && Number.isFinite(Number(val))) {
        weekdayOverrides[day.key] = sanitizeOrdersPerStaff(Number(val));
      }
    }
  }

  return {
    defaultOrdersPerStaff,
    weekdayOverrides,
    customDaysCount: Object.keys(weekdayOverrides).length,
  };
}

function getWeekdayIndexFromDateKey(dateKey: string): number {
  const parts = dateKey.split('-').map((p) => Number.parseInt(p, 10));
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return 0;
  return new Date(parts[0], parts[1] - 1, parts[2]).getDay();
}

export function computeStaffingRequirements(params: {
  dailyForecast: DailyForecastPoint[];
  peakHourWindow: PeakHourWindow | null;
  ordersPerStaff?: number;
  weekdayOverrides?: Record<string, number>;
  isWhatIfOverride?: boolean;
}): StaffingRequirementsSummary {
  const ratio = sanitizeOrdersPerStaff(params.ordersPerStaff ?? DEFAULT_ORDERS_PER_STAFF);
  const isWhatIfOverride = Boolean(params.isWhatIfOverride);
  const overrides = params.weekdayOverrides ?? {};
  const hasCustomWeekdayOverrides = Object.keys(overrides).some((k) =>
    ['0', '1', '2', '3', '4', '5', '6'].includes(k),
  );
  const rushSharePct = params.peakHourWindow?.sharePct ?? 0;
  const rushWindowLabel = params.peakHourWindow?.label ?? null;

  let totalWeeklyShifts = 0;
  let totalBaseShifts = 0;
  let totalRushShifts = 0;
  let peakDayTotalShifts = 0;
  let totalRoundedOrders = 0;

  const dailyRows: DailyStaffingRequirement[] = params.dailyForecast.map((day) => {
    const hasActivity = day.projectedOrders > 0 || day.projectedRevenueCents > 0;
    const roundedOrders = hasActivity ? Math.max(1, Math.round(day.projectedOrders)) : 0;

    const dowKey = String(getWeekdayIndexFromDateKey(day.dateKey));
    const overrideRaw = !isWhatIfOverride ? overrides[dowKey] : undefined;
    const isCustomRatio = overrideRaw !== undefined && Number.isFinite(Number(overrideRaw));
    const targetOrdersPerStaff = isCustomRatio
      ? sanitizeOrdersPerStaff(Number(overrideRaw))
      : ratio;

    let totalStaff = 0;
    let baseStaff = 0;
    let rushStaff = 0;

    if (hasActivity) {
      totalStaff = Math.max(1, Math.ceil(roundedOrders / targetOrdersPerStaff));
      if (totalStaff === 1) {
        baseStaff = 1;
        rushStaff = 0;
      } else if (totalStaff === 2) {
        baseStaff = 1;
        rushStaff = 1;
      } else {
        const rushRatio = rushSharePct >= 40 ? 0.5 : 0.35;
        rushStaff = Math.max(
          1,
          Math.min(totalStaff - 1, Math.round(totalStaff * rushRatio)),
        );
        baseStaff = totalStaff - rushStaff;
      }
    }

    const ordersPerStaffActual = totalStaff > 0 ? Math.round(roundedOrders / totalStaff) : 0;
    const utilization = totalStaff > 0 ? roundedOrders / (totalStaff * targetOrdersPerStaff) : 0;

    let loadLevel: StaffingLoadLevel = 'none';
    if (totalStaff > 0) {
      if (day.isPeakDay) {
        loadLevel = 'peak';
      } else if (day.liftPct >= 15 || (totalStaff >= 2 && utilization >= 0.8)) {
        loadLevel = 'busy';
      } else if (day.liftPct <= -20 || utilization < 0.45) {
        loadLevel = 'light';
      } else {
        loadLevel = 'steady';
      }
    }

    totalWeeklyShifts += totalStaff;
    totalBaseShifts += baseStaff;
    totalRushShifts += rushStaff;
    totalRoundedOrders += roundedOrders;
    if (totalStaff > peakDayTotalShifts) {
      peakDayTotalShifts = totalStaff;
    }

    return {
      dateKey: day.dateKey,
      weekdayShort: day.weekdayShort,
      weekdayLong: day.weekdayLong,
      dateLabel: day.dateLabel,
      isTomorrow: day.isTomorrow,
      isPeakDay: day.isPeakDay,
      projectedOrders: day.projectedOrders,
      roundedOrders,
      baseStaff,
      rushStaff,
      totalStaff,
      targetOrdersPerStaff,
      isCustomRatio,
      rushWindowLabel: totalStaff > 0 ? rushWindowLabel : null,
      ordersPerStaffActual,
      loadLevel,
    };
  });

  return {
    ordersPerStaff: ratio,
    defaultOrdersPerStaff: ratio,
    hasCustomWeekdayOverrides,
    isWhatIfOverride,
    totalWeeklyShifts,
    totalBaseShifts,
    totalRushShifts,
    peakDayTotalShifts,
    avgOrdersPerStaffShift:
      totalWeeklyShifts > 0 ? Math.round(totalRoundedOrders / totalWeeklyShifts) : 0,
    dailyRows,
  };
}

