import { Timestamp } from 'firebase/firestore';
import { describe, expect, it } from 'vitest';
import {
  computeLoyaltyAnalytics,
  resolveLoyaltyTimeframeRange,
} from '../lib/loyaltyAnalytics';
import { Customer, Order } from '../types/pos';

function makeOrder(overrides: Partial<Order> & { id: string; createdAtDate: Date }): Order {
  const { createdAtDate, ...rest } = overrides;
  return {
    receiptNumber: `CL-${overrides.id}`,
    shiftId: 'shift_1',
    cashierUid: 'cashier_1',
    cashierName: 'Alex',
    status: 'completed',
    items: [],
    subtotalCents: 2000,
    discountType: 'none',
    discountValue: 0,
    discountCents: 0,
    taxRatePercent: 0,
    taxCents: 0,
    tipCents: 0,
    totalCents: 2000,
    paymentMethod: 'card',
    cashTenderedCents: 0,
    cardPaidCents: 2000,
    changeDueCents: 0,
    orderNote: '',
    createdAt: Timestamp.fromDate(createdAtDate),
    ...rest,
  };
}

const sampleCustomers: Customer[] = [
  {
    id: 'c1',
    name: 'Maya Lin',
    phone: '555-1111',
    email: 'maya@example.com',
    notes: '',
    pointsBalance: 320,
    lifetimeSpendCents: 25000,
    visitCount: 5,
  },
  {
    id: 'c2',
    name: 'Sam Patel',
    phone: '555-2222',
    email: 'sam@example.com',
    notes: '',
    pointsBalance: 80,
    lifetimeSpendCents: 42000,
    visitCount: 8,
  },
  {
    id: 'c3',
    name: 'Elena Brooks',
    phone: '',
    email: 'elena@example.com',
    notes: '',
    pointsBalance: 0,
    lifetimeSpendCents: 1200,
    visitCount: 1,
  },
];

describe('loyaltyAnalytics utilities', () => {
  const fixedNow = new Date(2026, 11, 8, 14, 0, 0); // Dec 8, 2026

  it('resolves 7days, 30days, and monthly timeframe windows deterministically', () => {
    const r7 = resolveLoyaltyTimeframeRange('7days', '2026-12', fixedNow);
    expect(r7.valid).toBe(true);
    expect(r7.start.getDate()).toBe(2);
    expect(r7.end.getDate()).toBe(8);

    const r30 = resolveLoyaltyTimeframeRange('30days', '2026-12', fixedNow);
    expect(r30.valid).toBe(true);
    expect(r30.start.getMonth()).toBe(10); // Nov 9
    expect(r30.start.getDate()).toBe(9);

    const rMonth = resolveLoyaltyTimeframeRange('month', '2026-11', fixedNow);
    expect(rMonth.valid).toBe(true);
    expect(rMonth.start.getMonth()).toBe(10);
    expect(rMonth.start.getDate()).toBe(1);
    expect(rMonth.end.getDate()).toBe(30);
  });

  it('computes points redeemed, net issued after clawbacks, participation trends, and top spenders', () => {
    const range = resolveLoyaltyTimeframeRange('7days', '2026-12', fixedNow);
    const orders: Order[] = [
      // Maya: $80 order, redeemed 100 pts ($5 discount), earned 75 pts, partially refunded $20 (clawback 20 pts)
      makeOrder({
        id: 'o1',
        createdAtDate: new Date(2026, 11, 7, 11, 0),
        customerId: 'c1',
        customerName: 'Maya Lin',
        status: 'partially_refunded',
        totalCents: 8000,
        refundedCents: 2000,
        loyaltyPointsEarned: 75,
        loyaltyPointsRedeemed: 100,
        loyaltyDiscountCents: 500,
        refundEvents: [
          {
            id: 'ref_1',
            createdAtMs: 1,
            staffUid: 'mgr_1',
            staffName: 'Manager',
            reason: 'Damaged item',
            restocked: true,
            refundedCents: 2000,
            refundedCashCents: 0,
            refundedCardCents: 2000,
            pointsClawedBack: 20,
            items: [],
          },
        ],
      }),
      // Sam: $35 order in period
      makeOrder({
        id: 'o2',
        createdAtDate: new Date(2026, 11, 8, 10, 0),
        customerId: 'c2',
        customerName: 'Sam Patel',
        totalCents: 3500,
        loyaltyPointsEarned: 35,
        loyaltyPointsRedeemed: 0,
        loyaltyDiscountCents: 0,
      }),
      // Guest checkout on Dec 8: $25
      makeOrder({
        id: 'o3',
        createdAtDate: new Date(2026, 11, 8, 12, 0),
        customerId: null,
        totalCents: 2500,
      }),
      // Fully refunded order (excluded)
      makeOrder({
        id: 'o4',
        createdAtDate: new Date(2026, 11, 8, 13, 0),
        customerId: 'c3',
        status: 'refunded',
        totalCents: 5000,
        refundedCents: 5000,
        loyaltyPointsRedeemed: 200,
      }),
      // Out of 7-day range order (excluded)
      makeOrder({
        id: 'o5',
        createdAtDate: new Date(2026, 10, 15, 12, 0),
        customerId: 'c2',
        totalCents: 9900,
        loyaltyPointsRedeemed: 100,
      }),
    ];

    const summary = computeLoyaltyAnalytics({
      customers: sampleCustomers,
      orders,
      startDate: range.start,
      endDate: range.end,
      now: fixedNow,
    });

    expect(summary.totalOrders).toBe(3);
    expect(summary.memberOrders).toBe(2);
    expect(summary.guestOrders).toBe(1);
    expect(summary.attachmentRatePct).toBe(67);
    expect(summary.redemptionOrderCount).toBe(1);
    expect(summary.redemptionRatePct).toBe(50);

    expect(summary.pointsRedeemed).toBe(100);
    expect(summary.loyaltyDiscountCents).toBe(500);
    expect(summary.pointsEarnedGross).toBe(110);
    expect(summary.pointsClawedBack).toBe(20);
    expect(summary.netPointsIssued).toBe(90);

    expect(summary.activeMemberCount).toBe(2);
    expect(summary.enrolledMembersWithPoints).toBe(2);
    expect(summary.totalOutstandingPoints).toBe(400);
    expect(summary.repeatMembersCount).toBe(2);

    expect(summary.avgMemberBasketCents).toBe(4750); // ($60 + $35) / 2
    expect(summary.avgGuestBasketCents).toBe(2500);

    // Daily trend buckets cover 7 days (Dec 2 .. Dec 8)
    expect(summary.dailyBuckets).toHaveLength(7);
    const dec7 = summary.dailyBuckets.find((b) => b.dateKey === '2026-12-07')!;
    expect(dec7).toMatchObject({
      totalOrders: 1,
      memberOrders: 1,
      pointsEarned: 55,
      pointsRedeemed: 100,
      attachmentRatePct: 100,
    });
    const dec8 = summary.dailyBuckets.find((b) => b.dateKey === '2026-12-08')!;
    expect(dec8).toMatchObject({
      totalOrders: 2,
      memberOrders: 1,
      guestOrders: 1,
      pointsEarned: 35,
      pointsRedeemed: 0,
      attachmentRatePct: 50,
    });

    // Period spend ranks Maya ($60) above Sam ($35), while Lifetime ranks Sam ($420) above Maya ($250)
    expect(summary.topSpendersPeriod.map((e) => e.customerId)).toEqual(['c1', 'c2']);
    expect(summary.topSpendersPeriod[0].periodSpendCents).toBe(6000);
    expect(summary.topSpendersLifetime.map((e) => e.customerId)).toEqual(['c2', 'c1', 'c3']);
  });
});
