import { Timestamp } from 'firebase/firestore';
import { describe, expect, it } from 'vitest';
import {
  computeRevenueProjections,
  computeStaffingRequirements,
  DEFAULT_ORDERS_PER_STAFF,
  DailyForecastPoint,
  resolveProjectionBaselineRange,
  resolveStoreStaffingConfig,
  sanitizeOrdersPerStaff,
} from '../lib/revenueProjections';
import { Order, Product } from '../types/pos';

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

function makeProduct(overrides: Partial<Product> & { id: string; name: string }): Product {
  return {
    sku: `SKU-${overrides.id.toUpperCase()}`,
    category: 'Coffee',
    priceCents: 500,
    stockQty: 20,
    lowStockThreshold: 5,
    trackInventory: true,
    imageUrl: '',
    modifierGroups: [],
    active: true,
    ...overrides,
  };
}

describe('revenueProjections engine', () => {
  // Tuesday Dec 8, 2026 15:00 local time
  const fixedNow = new Date(2026, 11, 8, 15, 0, 0);

  it('resolves a 28-day rolling baseline window through end of today', () => {
    const { start, end } = resolveProjectionBaselineRange(fixedNow);
    expect(start.getFullYear()).toBe(2026);
    expect(start.getMonth()).toBe(10); // Nov
    expect(start.getDate()).toBe(10);
    expect(end.getFullYear()).toBe(2026);
    expect(end.getMonth()).toBe(11); // Dec
    expect(end.getDate()).toBe(8);
  });

  it('weights recent matching weekdays higher (4:3:2:1) and flags peak day + 3h rush window', () => {
    // Tomorrow is Wed Dec 9 (dow=3). Let's populate 4 prior Wednesdays:
    // Dec 2 (6 days ago -> weekBucket 0 -> weight 4): $400 (4 orders)
    // Nov 25 (13 days ago -> weekBucket 1 -> weight 3): $300 (3 orders)
    // Nov 18 (20 days ago -> weekBucket 2 -> weight 2): $200 (2 orders)
    // Nov 11 (27 days ago -> weekBucket 3 -> weight 1): $100 (1 order)
    // Weighted avg = (40000*4 + 30000*3 + 20000*2 + 10000*1) / (4+3+2+1) = 300000 / 10 = $300.00
    //
    // And give Saturdays (Nov 14=$500 w1, Nov 21=$600 w2, Nov 28=$700 w3, Dec 5=$800 w4)
    // Weighted Sat avg = (50000*1 + 60000*2 + 70000*3 + 80000*4) / 10 = $700.00 (70000 cents)
    // All orders sit inside 11:00–13:59 so rush window = 11:00 – 14:00
    const orders: Order[] = [
      makeOrder({ id: 'w1', createdAtDate: new Date(2026, 11, 2, 11, 15), totalCents: 40000 }),
      makeOrder({ id: 'w2', createdAtDate: new Date(2026, 10, 25, 11, 45), totalCents: 30000 }),
      makeOrder({ id: 'w3', createdAtDate: new Date(2026, 10, 18, 12, 10), totalCents: 20000 }),
      makeOrder({ id: 'w4', createdAtDate: new Date(2026, 10, 11, 12, 30), totalCents: 10000 }),
      makeOrder({ id: 'sat4', createdAtDate: new Date(2026, 10, 14, 12, 0), totalCents: 50000 }),
      makeOrder({ id: 'sat3', createdAtDate: new Date(2026, 10, 21, 12, 15), totalCents: 60000 }),
      makeOrder({ id: 'sat2', createdAtDate: new Date(2026, 10, 28, 12, 30), totalCents: 70000 }),
      makeOrder({ id: 'sat1a', createdAtDate: new Date(2026, 11, 5, 11, 20), totalCents: 30000 }),
      makeOrder({ id: 'sat1b', createdAtDate: new Date(2026, 11, 5, 12, 10), totalCents: 30000 }),
      makeOrder({ id: 'sat1c', createdAtDate: new Date(2026, 11, 5, 13, 30), totalCents: 20000 }),
    ];

    const summary = computeRevenueProjections({
      orders,
      products: [],
      now: fixedNow,
    });

    // Dec 9 is index 0 (Tomorrow / Wed)
    const wedForecast = summary.dailyForecast[0];
    expect(wedForecast.weekdayShort).toBe('Wed');
    expect(wedForecast.projectedRevenueCents).toBe(30000);
    expect(wedForecast.sampleWeeks).toBe(4);
    expect(wedForecast.usedFallbackAverage).toBe(false);

    // Dec 12 is Saturday -> highest projected revenue ($700.00 weighted)
    expect(summary.peakDay?.weekdayShort).toBe('Sat');
    expect(summary.peakDay?.projectedRevenueCents).toBe(70000);
    expect(summary.peakDay?.isPeakDay).toBe(true);

    // Peak 3-hour window should cover 11:00 – 14:00 (all 10 orders sit in hours 11..13)
    expect(summary.peakHourWindow?.label).toBe('11:00 – 14:00');
    expect(summary.peakHourWindow?.ordersCount).toBe(10);
    expect(summary.peakHourWindow?.sharePct).toBe(100);
  });

  it('excludes fully refunded orders, deducts partial refunds, and anchors active span for newer stores', () => {
    // Store started 2 days ago (Dec 6 and Dec 7 only) -> spanDays = 2 (NOT 28!).
    // Dec 6: $50 net ($60 - $10 partial refund), Dec 7: $70 net, plus a fully refunded $999 order excluded
    const orders: Order[] = [
      makeOrder({
        id: 'new_1',
        createdAtDate: new Date(2026, 11, 6, 10, 0),
        status: 'partially_refunded',
        totalCents: 6000,
        refundedCents: 1000,
      }),
      makeOrder({
        id: 'new_2',
        createdAtDate: new Date(2026, 11, 7, 10, 0),
        totalCents: 7000,
      }),
      makeOrder({
        id: 'refunded_1',
        createdAtDate: new Date(2026, 11, 7, 11, 0),
        status: 'refunded',
        totalCents: 99900,
        refundedCents: 99900,
      }),
    ];

    const summary = computeRevenueProjections({
      orders,
      products: [],
      now: fixedNow,
    });

    expect(summary.analyzedOrdersCount).toBe(2);
    expect(summary.baselineSpanDays).toBe(2);
    expect(summary.baselineSampleDays).toBe(2);
    expect(summary.confidenceLevel).toBe('early');
    // Unsampled weekdays fall back to overall weighted daily average = (5000*4 + 7000*4)/8 = 6000 ($60/day)
    // Sampled Sun=5000, Mon=7000, 5 fallback days=5*6000=30000 -> total 42000 ($420.00)
    expect(summary.projectedWeekRevenueCents).toBe(42000);
  });

  it('supports Day-1 stores when only today has completed orders', () => {
    const orders: Order[] = [
      makeOrder({
        id: 'today_1',
        createdAtDate: new Date(2026, 11, 8, 9, 30),
        totalCents: 4500,
        items: [
          {
            productId: 'p1',
            sku: 'ESP',
            name: 'Espresso',
            qty: 3,
            unitPriceCents: 1500,
            selectedModifiers: [],
            note: '',
            lineTotalCents: 4500,
          },
        ],
      }),
    ];

    const summary = computeRevenueProjections({
      orders,
      products: [makeProduct({ id: 'p1', name: 'Espresso', stockQty: 5, lowStockThreshold: 4 })],
      now: fixedNow,
    });

    expect(summary.usedDayOneFallback).toBe(true);
    expect(summary.projectedWeekRevenueCents).toBe(4500 * 7);
    expect(summary.restockPrepItems).toHaveLength(1);
    expect(summary.restockPrepItems[0].projected7dUnits).toBe(21);
    expect(summary.restockPrepItems[0].urgency).toBe('critical');
  });

  it('computes tracked SKU 7-day restock shortfalls ignoring untracked or inactive products', () => {
    // Active span: Dec 1 to Dec 7 = 7 days (earliest completed day Dec 1)
    const orders: Order[] = [
      makeOrder({
        id: 'o_dec1',
        createdAtDate: new Date(2026, 11, 1, 9, 0),
        totalCents: 4000,
        items: [
          // Oat Milk Latte: sold 16, returned 2 => net 14 in 7 days => 14 units / wk
          {
            productId: 'p_oat',
            sku: 'OAT',
            name: 'Oat Milk Latte',
            qty: 16,
            returnedQty: 2,
            unitPriceCents: 500,
            selectedModifiers: [],
            note: '',
            lineTotalCents: 8000,
          },
          // Matcha Tin: sold 7 in 7 days => 7 units / wk
          {
            productId: 'p_matcha',
            sku: 'MAT',
            name: 'Matcha Tin',
            qty: 7,
            unitPriceCents: 1500,
            selectedModifiers: [],
            note: '',
            lineTotalCents: 10500,
          },
          // Digital Gift Card (untracked)
          {
            productId: 'p_digital',
            sku: 'DIG',
            name: 'Digital Gift',
            qty: 30,
            unitPriceCents: 1000,
            selectedModifiers: [],
            note: '',
            lineTotalCents: 30000,
          },
        ],
      }),
    ];

    const products: Product[] = [
      // Critical shortfall: stock 4 < 14 projected
      makeProduct({ id: 'p_oat', name: 'Oat Milk Latte', stockQty: 4, lowStockThreshold: 5 }),
      // Low buffer: stock 10 >= 7 projected, remaining 3 <= threshold 4 => suggest +1
      makeProduct({ id: 'p_matcha', name: 'Matcha Tin', stockQty: 10, lowStockThreshold: 4 }),
      // Healthy stock: stock 50
      makeProduct({ id: 'p_healthy', name: 'Ceramic Mug', stockQty: 50, lowStockThreshold: 5 }),
      // Untracked product
      makeProduct({ id: 'p_digital', name: 'Digital Gift', trackInventory: false, stockQty: 0 }),
    ];

    const summary = computeRevenueProjections({
      orders,
      products,
      now: fixedNow,
    });

    expect(summary.restockPrepItems).toHaveLength(2);
    expect(summary.restockPrepItems[0].productId).toBe('p_oat');
    expect(summary.restockPrepItems[0].urgency).toBe('critical');
    expect(summary.restockPrepItems[0].projected7dUnits).toBe(14);
    expect(summary.restockPrepItems[0].shortfallUnits).toBe(10);
    expect(summary.restockPrepItems[0].suggestedOrderQty).toBe(15); // 14 + 5 - 4

    expect(summary.restockPrepItems[1].productId).toBe('p_matcha');
    expect(summary.restockPrepItems[1].urgency).toBe('low_buffer');
    expect(summary.restockPrepItems[1].suggestedOrderQty).toBe(1); // 7 + 4 - 10
  });

  it('computes 7-day staffing requirements with 1-staff minimum, base + rush splits, and clamped ratios', () => {
    expect(sanitizeOrdersPerStaff(Number.NaN)).toBe(DEFAULT_ORDERS_PER_STAFF);
    expect(sanitizeOrdersPerStaff(1)).toBe(5);
    expect(sanitizeOrdersPerStaff(500)).toBe(150);

    const mockForecast: DailyForecastPoint[] = [
      {
        dateKey: '2026-12-09',
        weekdayShort: 'Wed',
        weekdayLong: 'Wednesday',
        dateLabel: 'Dec 9',
        isTomorrow: true,
        projectedRevenueCents: 10000,
        lowCents: 8000,
        highCents: 12000,
        projectedOrders: 8,
        liftPct: -40,
        isPeakDay: false,
        sampleWeeks: 4,
        usedFallbackAverage: false,
      },
      {
        dateKey: '2026-12-10',
        weekdayShort: 'Thu',
        weekdayLong: 'Thursday',
        dateLabel: 'Dec 10',
        isTomorrow: false,
        projectedRevenueCents: 40000,
        lowCents: 35000,
        highCents: 45000,
        projectedOrders: 40,
        liftPct: 5,
        isPeakDay: false,
        sampleWeeks: 4,
        usedFallbackAverage: false,
      },
      {
        dateKey: '2026-12-12',
        weekdayShort: 'Sat',
        weekdayLong: 'Saturday',
        dateLabel: 'Dec 12',
        isTomorrow: false,
        projectedRevenueCents: 100000,
        lowCents: 85000,
        highCents: 115000,
        projectedOrders: 95,
        liftPct: 60,
        isPeakDay: true,
        sampleWeeks: 4,
        usedFallbackAverage: false,
      },
    ];

    // Ratio 25, moderate rush concentration (32%):
    // Wed (8 ord) -> 1 total (1 base, 0 rush), light
    // Thu (40 ord) -> ceil(40/25)=2 total (1 base, 1 rush), busy
    // Sat (95 ord) -> ceil(95/25)=4 total (3 base, 1 rush), peak
    const std = computeStaffingRequirements({
      dailyForecast: mockForecast,
      peakHourWindow: {
        startHour: 11,
        endHour: 14,
        label: '11:00 – 14:00',
        ordersCount: 32,
        sharePct: 32,
      },
      ordersPerStaff: 25,
    });

    expect(std.ordersPerStaff).toBe(25);
    expect(std.totalWeeklyShifts).toBe(7);
    expect(std.totalBaseShifts).toBe(5);
    expect(std.totalRushShifts).toBe(2);
    expect(std.peakDayTotalShifts).toBe(4);

    expect(std.dailyRows[0].baseStaff).toBe(1);
    expect(std.dailyRows[0].rushStaff).toBe(0);
    expect(std.dailyRows[0].loadLevel).toBe('light');

    expect(std.dailyRows[1].baseStaff).toBe(1);
    expect(std.dailyRows[1].rushStaff).toBe(1);
    expect(std.dailyRows[1].rushWindowLabel).toBe('11:00 – 14:00');

    expect(std.dailyRows[2].totalStaff).toBe(4);
    expect(std.dailyRows[2].baseStaff).toBe(3);
    expect(std.dailyRows[2].rushStaff).toBe(1);
    expect(std.dailyRows[2].loadLevel).toBe('peak');

    // Concentrated rush (>= 40% share) shifts more overlap onto the rush window
    const concentrated = computeStaffingRequirements({
      dailyForecast: [mockForecast[2]],
      peakHourWindow: {
        startHour: 11,
        endHour: 14,
        label: '11:00 – 14:00',
        ordersCount: 45,
        sharePct: 45,
      },
      ordersPerStaff: 25,
    });
    expect(concentrated.dailyRows[0].totalStaff).toBe(4);
    expect(concentrated.dailyRows[0].baseStaff).toBe(2);
    expect(concentrated.dailyRows[0].rushStaff).toBe(2);
  });

  it('resolves store weekday overrides and allows temporary what-if override to supersede them', () => {
    const cfg = resolveStoreStaffingConfig({
      staffingDefaultOrdersPerStaff: 30,
      staffingWeekdayOverrides: {
        '6': 15,
        '9': 40, // invalid weekday key ignored
      },
    });
    expect(cfg.defaultOrdersPerStaff).toBe(30);
    expect(cfg.customDaysCount).toBe(1);
    expect(cfg.weekdayOverrides).toEqual({ '6': 15 });

    const forecast: DailyForecastPoint[] = [
      {
        // Wed Dec 9 (dow=3, inherits default 30 -> ceil(45/30)=2)
        dateKey: '2026-12-09',
        weekdayShort: 'Wed',
        weekdayLong: 'Wednesday',
        dateLabel: 'Dec 9',
        isTomorrow: true,
        projectedRevenueCents: 30000,
        lowCents: 25000,
        highCents: 35000,
        projectedOrders: 45,
        liftPct: 0,
        isPeakDay: false,
        sampleWeeks: 4,
        usedFallbackAverage: false,
      },
      {
        // Sat Dec 12 (dow=6, custom 15 -> ceil(45/15)=3)
        dateKey: '2026-12-12',
        weekdayShort: 'Sat',
        weekdayLong: 'Saturday',
        dateLabel: 'Dec 12',
        isTomorrow: false,
        projectedRevenueCents: 45000,
        lowCents: 40000,
        highCents: 50000,
        projectedOrders: 45,
        liftPct: 20,
        isPeakDay: true,
        sampleWeeks: 4,
        usedFallbackAverage: false,
      },
    ];

    const fromSettings = computeStaffingRequirements({
      dailyForecast: forecast,
      peakHourWindow: null,
      ordersPerStaff: cfg.defaultOrdersPerStaff,
      weekdayOverrides: cfg.weekdayOverrides,
      isWhatIfOverride: false,
    });

    expect(fromSettings.hasCustomWeekdayOverrides).toBe(true);
    expect(fromSettings.isWhatIfOverride).toBe(false);
    expect(fromSettings.dailyRows[0].targetOrdersPerStaff).toBe(30);
    expect(fromSettings.dailyRows[0].isCustomRatio).toBe(false);
    expect(fromSettings.dailyRows[0].totalStaff).toBe(2);

    expect(fromSettings.dailyRows[1].targetOrdersPerStaff).toBe(15);
    expect(fromSettings.dailyRows[1].isCustomRatio).toBe(true);
    expect(fromSettings.dailyRows[1].totalStaff).toBe(3);

    // Temporary what-if override applies uniformly across all days without mutating Settings
    const whatIf = computeStaffingRequirements({
      dailyForecast: forecast,
      peakHourWindow: null,
      ordersPerStaff: 10,
      weekdayOverrides: cfg.weekdayOverrides,
      isWhatIfOverride: true,
    });

    expect(whatIf.isWhatIfOverride).toBe(true);
    expect(whatIf.dailyRows[0].targetOrdersPerStaff).toBe(10);
    expect(whatIf.dailyRows[0].isCustomRatio).toBe(false);
    expect(whatIf.dailyRows[0].totalStaff).toBe(5);
    expect(whatIf.dailyRows[1].targetOrdersPerStaff).toBe(10);
    expect(whatIf.dailyRows[1].isCustomRatio).toBe(false);
    expect(whatIf.dailyRows[1].totalStaff).toBe(5);
  });
});
