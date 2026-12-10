import { Customer, Order } from '../types/pos';
import { formatDateInputValue } from './salesExport';

export type LoyaltyTimeframe = '7days' | '30days' | 'month';

export interface ResolvedLoyaltyRange {
  start: Date;
  end: Date;
  label: string;
  valid: boolean;
}

export interface LoyaltyDailyBucket {
  dateKey: string;
  label: string;
  shortLabel: string;
  totalOrders: number;
  memberOrders: number;
  guestOrders: number;
  redemptionOrders: number;
  pointsEarned: number;
  pointsRedeemed: number;
  discountCents: number;
  attachmentRatePct: number;
}

export interface TopSpenderEntry {
  customerId: string;
  name: string;
  phone: string;
  email: string;
  pointsBalance: number;
  visitCount: number;
  lifetimeSpendCents: number;
  periodOrders: number;
  periodSpendCents: number;
  periodPointsEarned: number;
  periodPointsRedeemed: number;
  periodDiscountCents: number;
}

export interface LoyaltyAnalyticsSummary {
  totalOrders: number;
  memberOrders: number;
  guestOrders: number;
  attachmentRatePct: number;
  redemptionOrderCount: number;
  redemptionRatePct: number;
  pointsEarnedGross: number;
  pointsClawedBack: number;
  netPointsIssued: number;
  pointsRedeemed: number;
  loyaltyDiscountCents: number;
  memberSpendCents: number;
  guestSpendCents: number;
  avgMemberBasketCents: number;
  avgGuestBasketCents: number;
  activeMemberCount: number;
  enrolledMembersWithPoints: number;
  totalOutstandingPoints: number;
  repeatMembersCount: number;
  dailyBuckets: LoyaltyDailyBucket[];
  maxDailyPoints: number;
  maxDailyOrders: number;
  topSpendersPeriod: TopSpenderEntry[];
  topSpendersLifetime: TopSpenderEntry[];
}

export function resolveLoyaltyTimeframeRange(
  timeframe: LoyaltyTimeframe,
  monthStr: string,
  now = new Date(),
): ResolvedLoyaltyRange {
  if (timeframe === 'month') {
    const match = /^(\d{4})-(\d{2})$/.exec(monthStr.trim());
    if (!match) {
      const start = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
      const end = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999);
      return {
        start,
        end,
        label: start.toLocaleDateString(undefined, { month: 'long', year: 'numeric' }),
        valid: false,
      };
    }
    const y = Number.parseInt(match[1], 10);
    const m = Number.parseInt(match[2], 10);
    const start = new Date(y, m - 1, 1, 0, 0, 0, 0);
    const end = new Date(y, m, 0, 23, 59, 59, 999);
    return {
      start,
      end,
      label: start.toLocaleDateString(undefined, { month: 'long', year: 'numeric' }),
      valid: true,
    };
  }

  const days = timeframe === '7days' ? 7 : 30;
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999);
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (days - 1), 0, 0, 0, 0);
  return {
    start,
    end,
    label: timeframe === '7days' ? 'Last 7 Days' : 'Last 30 Days',
    valid: true,
  };
}

function buildDailyBucketSkeleton(startDate: Date, endDate: Date): LoyaltyDailyBucket[] {
  const buckets: LoyaltyDailyBucket[] = [];
  const cursor = new Date(startDate.getFullYear(), startDate.getMonth(), startDate.getDate(), 0, 0, 0, 0);
  const endDay = new Date(endDate.getFullYear(), endDate.getMonth(), endDate.getDate(), 0, 0, 0, 0);

  let guard = 0;
  while (cursor.getTime() <= endDay.getTime() && guard < 62) {
    const dateKey = formatDateInputValue(cursor);
    const label = cursor.toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
    const shortLabel = `${cursor.getMonth() + 1}/${cursor.getDate()}`;
    buckets.push({
      dateKey,
      label,
      shortLabel,
      totalOrders: 0,
      memberOrders: 0,
      guestOrders: 0,
      redemptionOrders: 0,
      pointsEarned: 0,
      pointsRedeemed: 0,
      discountCents: 0,
      attachmentRatePct: 0,
    });
    cursor.setDate(cursor.getDate() + 1);
    guard += 1;
  }
  return buckets;
}

export function computeLoyaltyAnalytics(params: {
  customers: Customer[];
  orders: Order[];
  startDate: Date;
  endDate: Date;
  now?: Date;
}): LoyaltyAnalyticsSummary {
  const { customers, orders, startDate, endDate, now = new Date() } = params;
  const startMs = startDate.getTime();
  const endMs = endDate.getTime();

  const customerMap = new Map<string, Customer>();
  let totalOutstandingPoints = 0;
  let enrolledMembersWithPoints = 0;
  let repeatMembersCount = 0;

  for (const customer of customers) {
    customerMap.set(customer.id, customer);
    totalOutstandingPoints += Math.max(0, customer.pointsBalance);
    if (customer.pointsBalance > 0) enrolledMembersWithPoints += 1;
    if (customer.visitCount > 1) repeatMembersCount += 1;
  }

  const dailyBuckets = buildDailyBucketSkeleton(startDate, endDate);
  const bucketByKey = new Map<string, LoyaltyDailyBucket>();
  for (const bucket of dailyBuckets) {
    bucketByKey.set(bucket.dateKey, bucket);
  }

  const periodStatsByCustomer = new Map<
    string,
    {
      fallbackName: string;
      orders: number;
      spendCents: number;
      pointsEarned: number;
      pointsRedeemed: number;
      discountCents: number;
    }
  >();

  let totalOrders = 0;
  let memberOrders = 0;
  let guestOrders = 0;
  let redemptionOrderCount = 0;
  let pointsEarnedGross = 0;
  let pointsClawedBack = 0;
  let pointsRedeemed = 0;
  let loyaltyDiscountCents = 0;
  let memberSpendCents = 0;
  let guestSpendCents = 0;
  const activeMemberIds = new Set<string>();

  for (const order of orders) {
    if (order.status === 'refunded') continue;

    const orderDate = order.createdAt ? order.createdAt.toDate() : now;
    const orderMs = orderDate.getTime();
    if (orderMs < startMs || orderMs > endMs) continue;

    const netOrderSpend = Math.max(0, order.totalCents - Math.max(0, order.refundedCents ?? 0));
    const earned = Math.max(0, order.loyaltyPointsEarned ?? 0);
    const redeemed = Math.max(0, order.loyaltyPointsRedeemed ?? 0);
    const discount = Math.max(0, order.loyaltyDiscountCents ?? 0);
    const clawedBack = (order.refundEvents ?? []).reduce(
      (sum, ev) => sum + Math.max(0, ev.pointsClawedBack ?? 0),
      0,
    );
    const netEarnedForOrder = Math.max(0, earned - clawedBack);

    totalOrders += 1;
    pointsEarnedGross += earned;
    pointsClawedBack += clawedBack;
    pointsRedeemed += redeemed;
    loyaltyDiscountCents += discount;

    const isMemberOrder = Boolean(order.customerId);
    if (isMemberOrder && order.customerId) {
      memberOrders += 1;
      memberSpendCents += netOrderSpend;
      activeMemberIds.add(order.customerId);
      if (redeemed > 0) {
        redemptionOrderCount += 1;
      }

      const prev = periodStatsByCustomer.get(order.customerId) || {
        fallbackName: order.customerName || 'Member',
        orders: 0,
        spendCents: 0,
        pointsEarned: 0,
        pointsRedeemed: 0,
        discountCents: 0,
      };
      prev.orders += 1;
      prev.spendCents += netOrderSpend;
      prev.pointsEarned += netEarnedForOrder;
      prev.pointsRedeemed += redeemed;
      prev.discountCents += discount;
      periodStatsByCustomer.set(order.customerId, prev);
    } else {
      guestOrders += 1;
      guestSpendCents += netOrderSpend;
    }

    const bucket = bucketByKey.get(formatDateInputValue(orderDate));
    if (bucket) {
      bucket.totalOrders += 1;
      if (isMemberOrder) {
        bucket.memberOrders += 1;
        if (redeemed > 0) bucket.redemptionOrders += 1;
      } else {
        bucket.guestOrders += 1;
      }
      bucket.pointsEarned += netEarnedForOrder;
      bucket.pointsRedeemed += redeemed;
      bucket.discountCents += discount;
    }
  }

  let maxDailyPoints = 0;
  let maxDailyOrders = 0;
  for (const bucket of dailyBuckets) {
    bucket.attachmentRatePct =
      bucket.totalOrders > 0 ? Math.round((bucket.memberOrders / bucket.totalOrders) * 100) : 0;
    maxDailyPoints = Math.max(maxDailyPoints, bucket.pointsEarned, bucket.pointsRedeemed);
    maxDailyOrders = Math.max(maxDailyOrders, bucket.totalOrders);
  }

  const netPointsIssued = Math.max(0, pointsEarnedGross - pointsClawedBack);
  const attachmentRatePct = totalOrders > 0 ? Math.round((memberOrders / totalOrders) * 100) : 0;
  const redemptionRatePct =
    memberOrders > 0 ? Math.round((redemptionOrderCount / memberOrders) * 100) : 0;
  const avgMemberBasketCents = memberOrders > 0 ? Math.round(memberSpendCents / memberOrders) : 0;
  const avgGuestBasketCents = guestOrders > 0 ? Math.round(guestSpendCents / guestOrders) : 0;

  const topSpendersPeriod: TopSpenderEntry[] = [];
  for (const [customerId, periodStats] of periodStatsByCustomer.entries()) {
    const profile = customerMap.get(customerId);
    if (!profile) continue;
    topSpendersPeriod.push({
      customerId,
      name: profile.name,
      phone: profile.phone,
      email: profile.email,
      pointsBalance: profile.pointsBalance,
      visitCount: profile.visitCount,
      lifetimeSpendCents: profile.lifetimeSpendCents,
      periodOrders: periodStats.orders,
      periodSpendCents: periodStats.spendCents,
      periodPointsEarned: periodStats.pointsEarned,
      periodPointsRedeemed: periodStats.pointsRedeemed,
      periodDiscountCents: periodStats.discountCents,
    });
  }
  topSpendersPeriod.sort((a, b) => {
    if (b.periodSpendCents !== a.periodSpendCents) return b.periodSpendCents - a.periodSpendCents;
    if (b.periodOrders !== a.periodOrders) return b.periodOrders - a.periodOrders;
    return b.lifetimeSpendCents - a.lifetimeSpendCents;
  });

  const topSpendersLifetime: TopSpenderEntry[] = customers
    .map((profile) => {
      const periodStats = periodStatsByCustomer.get(profile.id);
      return {
        customerId: profile.id,
        name: profile.name,
        phone: profile.phone,
        email: profile.email,
        pointsBalance: profile.pointsBalance,
        visitCount: profile.visitCount,
        lifetimeSpendCents: profile.lifetimeSpendCents,
        periodOrders: periodStats?.orders ?? 0,
        periodSpendCents: periodStats?.spendCents ?? 0,
        periodPointsEarned: periodStats?.pointsEarned ?? 0,
        periodPointsRedeemed: periodStats?.pointsRedeemed ?? 0,
        periodDiscountCents: periodStats?.discountCents ?? 0,
      };
    })
    .sort((a, b) => {
      if (b.lifetimeSpendCents !== a.lifetimeSpendCents) {
        return b.lifetimeSpendCents - a.lifetimeSpendCents;
      }
      if (b.pointsBalance !== a.pointsBalance) return b.pointsBalance - a.pointsBalance;
      return b.visitCount - a.visitCount;
    });

  return {
    totalOrders,
    memberOrders,
    guestOrders,
    attachmentRatePct,
    redemptionOrderCount,
    redemptionRatePct,
    pointsEarnedGross,
    pointsClawedBack,
    netPointsIssued,
    pointsRedeemed,
    loyaltyDiscountCents,
    memberSpendCents,
    guestSpendCents,
    avgMemberBasketCents,
    avgGuestBasketCents,
    activeMemberCount: activeMemberIds.size,
    enrolledMembersWithPoints,
    totalOutstandingPoints,
    repeatMembersCount,
    dailyBuckets,
    maxDailyPoints: Math.max(10, maxDailyPoints),
    maxDailyOrders: Math.max(1, maxDailyOrders),
    topSpendersPeriod: topSpendersPeriod.slice(0, 15),
    topSpendersLifetime: topSpendersLifetime.slice(0, 15),
  };
}
