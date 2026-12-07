import { describe, expect, it } from 'vitest';
import {
  computeExpectedDrawerCashCents,
  computeLoyaltyPointsEarned,
  computeLoyaltyRedemption,
  computeMaxRedeemableLoyaltyBlocks,
  computePartialRefundBreakdown,
  resolveLoyaltyConfig,
} from '../lib/posMath';
import { buildAccountingReportData } from '../lib/salesExport';
import { Order, Store } from '../types/pos';

describe('Customer Loyalty Accrual & Redemption Caps', () => {
  it('resolves store defaults safely and floors earned points per whole currency unit', () => {
    const config = resolveLoyaltyConfig(undefined);
    expect(config).toEqual({
      enabled: true,
      pointsPerUnit: 1,
      redeemPointsBlock: 100,
      redeemValueCents: 500,
    });

    expect(computeLoyaltyPointsEarned({ netTaxableSalesCents: 2499, config })).toBe(24);
    expect(computeLoyaltyPointsEarned({ netTaxableSalesCents: 99, config })).toBe(0);
    expect(
      computeLoyaltyPointsEarned({
        netTaxableSalesCents: 5000,
        config: { ...config, enabled: false },
      }),
    ).toBe(0);
  });

  it('caps redeemable reward blocks by both customer points and remaining ticket subtotal', () => {
    const config = resolveLoyaltyConfig({
      loyaltyEnabled: true,
      loyaltyPointsPerUnit: 2,
      loyaltyRedeemPointsBlock: 100,
      loyaltyRedeemValueCents: 500,
    });

    const maxBlocks = computeMaxRedeemableLoyaltyBlocks({
      customerPointsBalance: 350, // allows 3 blocks
      redeemableSubtotalCents: 1200, // allows 2 blocks ($10 max)
      config,
    });
    expect(maxBlocks).toBe(2);

    const applied = computeLoyaltyRedemption({
      customerPointsBalance: 350,
      redeemableSubtotalCents: 1200,
      requestedBlocks: 5,
      config,
    });
    expect(applied.blocksApplied).toBe(2);
    expect(applied.pointsToRedeem).toBe(200);
    expect(applied.discountCents).toBe(1000);

    const disabledApplied = computeLoyaltyRedemption({
      customerPointsBalance: 500,
      redeemableSubtotalCents: 5000,
      requestedBlocks: 1,
      config: { ...config, enabled: false },
    });
    expect(disabledApplied).toEqual({ blocksApplied: 0, pointsToRedeem: 0, discountCents: 0 });
  });
});

describe('Partial Item Returns & Cash Drawer Reconciliation', () => {
  const sampleOrder: Pick<
    Order,
    | 'items'
    | 'subtotalCents'
    | 'discountCents'
    | 'taxCents'
    | 'tipCents'
    | 'totalCents'
    | 'paymentMethod'
    | 'cardPaidCents'
    | 'refundedCents'
    | 'refundedCashCents'
    | 'refundedCardCents'
    | 'loyaltyPointsEarned'
    | 'refundEvents'
  > = {
    items: [
      {
        productId: 'p1',
        sku: 'SKU-1',
        name: 'Linen Shirt',
        qty: 2,
        returnedQty: 0,
        unitPriceCents: 5000,
        selectedModifiers: [],
        note: '',
        lineTotalCents: 10000,
      },
      {
        productId: 'p2',
        sku: 'SKU-2',
        name: 'Leather Belt',
        qty: 1,
        returnedQty: 0,
        unitPriceCents: 4000,
        selectedModifiers: [],
        note: '',
        lineTotalCents: 4000,
      },
    ],
    subtotalCents: 14000,
    discountCents: 1400, // 10% off -> taxable 12600
    taxCents: 1260, // 10% tax -> 13860 ex tip
    tipCents: 500,
    totalCents: 14360,
    paymentMethod: 'split',
    cardPaidCents: 10000, // $100 card, $43.60 cash
    refundedCents: 0,
    refundedCashCents: 0,
    refundedCardCents: 0,
    loyaltyPointsEarned: 126,
    refundEvents: [],
  };

  it('prorates discount, tax, card-first split tender, and loyalty clawback for partial returns', () => {
    const calc = computePartialRefundBreakdown({
      order: sampleOrder,
      returnQtyByIndex: { 0: 1 },
    });

    expect(calc.selectedCount).toBe(1);
    expect(calc.isFullRemainingReturn).toBe(false);
    expect(calc.nextStatus).toBe('partially_refunded');
    expect(calc.grossItemsCents).toBe(5000);
    expect(calc.discountShareCents).toBe(500);
    expect(calc.netMerchandiseRefundCents).toBe(4500);
    expect(calc.taxRefundCents).toBe(450);
    expect(calc.tipRefundCents).toBe(0);
    expect(calc.totalRefundCents).toBe(4950);
    expect(calc.refundCardCents).toBe(4950);
    expect(calc.refundCashCents).toBe(0);
    expect(calc.pointsClawedBack).toBe(45);
  });

  it('snaps remaining return balances and optional tip across multi-visit returns', () => {
    const first = computePartialRefundBreakdown({
      order: sampleOrder,
      returnQtyByIndex: { 0: 1 },
    });

    const afterFirstOrder = {
      ...sampleOrder,
      items: [{ ...sampleOrder.items[0], returnedQty: 1 }, sampleOrder.items[1]],
      refundedCents: first.totalRefundCents,
      refundedCardCents: first.refundCardCents,
      refundedCashCents: first.refundCashCents,
      refundEvents: [
        {
          id: 'r1',
          createdAtMs: 1,
          staffUid: 'mgr',
          staffName: 'Manager',
          reason: 'Size',
          restocked: true,
          refundedCents: first.totalRefundCents,
          refundedCashCents: first.refundCashCents,
          refundedCardCents: first.refundCardCents,
          pointsClawedBack: first.pointsClawedBack,
          items: first.itemsToReturn,
        },
      ],
    };

    const secondExTip = computePartialRefundBreakdown({
      order: afterFirstOrder,
      returnQtyByIndex: { 0: 1, 1: 1 },
      includeTip: false,
    });
    expect(secondExTip.isFullRemainingReturn).toBe(true);
    expect(secondExTip.nextStatus).toBe('refunded');
    expect(first.totalRefundCents + secondExTip.totalRefundCents).toBe(13860);
    expect(first.pointsClawedBack + secondExTip.pointsClawedBack).toBe(126);
    expect(secondExTip.refundCardCents).toBe(5050);
    expect(secondExTip.refundCashCents).toBe(3860);

    const secondWithTip = computePartialRefundBreakdown({
      order: afterFirstOrder,
      returnQtyByIndex: { 0: 1, 1: 1 },
      includeTip: true,
    });
    expect(secondWithTip.tipRefundCents).toBe(500);
    expect(first.totalRefundCents + secondWithTip.totalRefundCents).toBe(14360);
  });

  it('reconciles expected cash drawer across float, cash sales, paid-in, paid-out, and cash refunds', () => {
    const expected = computeExpectedDrawerCashCents({
      openingCashCents: 20000,
      cashSalesCents: 15450,
      paidInCents: 5000,
      paidOutCents: 12000,
      cashRefundedCents: 1850,
    });
    expect(expected).toBe(26600);

    // Clamps to zero rather than returning negative expected cash
    expect(
      computeExpectedDrawerCashCents({
        openingCashCents: 1000,
        cashSalesCents: 0,
        paidOutCents: 2500,
      }),
    ).toBe(0);
  });
});

describe('Accounting Export Totals Across Partial Returns', () => {
  it('aggregates net collected revenue, remaining units, and shift variance cleanly', () => {
    const store: Store = {
      id: 's1',
      ownerId: 'u1',
      name: 'Atelier',
      address: '',
      phone: '',
      currencySymbol: '$',
      taxRatePercent: 10,
      lowStockDefault: 5,
      receiptFooter: '',
      seededStarterCatalog: true,
    };

    const orders: Order[] = [
      {
        id: 'o1',
        receiptNumber: 'CL-1001',
        shiftId: 'sh1',
        cashierUid: 'u1',
        cashierName: 'Alex',
        status: 'partially_refunded',
        items: [
          {
            productId: 'p1',
            sku: 'SKU-1',
            name: 'Shirt',
            qty: 2,
            returnedQty: 1,
            unitPriceCents: 5000,
            selectedModifiers: [],
            note: '',
            lineTotalCents: 10000,
          },
        ],
        subtotalCents: 10000,
        discountType: 'none',
        discountValue: 0,
        discountCents: 0,
        taxRatePercent: 10,
        taxCents: 1000,
        tipCents: 0,
        totalCents: 11000,
        paymentMethod: 'card',
        cashTenderedCents: 0,
        cardPaidCents: 11000,
        changeDueCents: 0,
        orderNote: '',
        refundedCents: 5500,
        refundedCardCents: 5500,
        refundedCashCents: 0,
      },
      {
        id: 'o2',
        receiptNumber: 'CL-1002',
        shiftId: 'sh1',
        cashierUid: 'u1',
        cashierName: 'Alex',
        status: 'refunded',
        items: [
          {
            productId: 'p2',
            sku: 'SKU-2',
            name: 'Mug',
            qty: 1,
            returnedQty: 1,
            unitPriceCents: 2000,
            selectedModifiers: [],
            note: '',
            lineTotalCents: 2000,
          },
        ],
        subtotalCents: 2000,
        discountType: 'none',
        discountValue: 0,
        discountCents: 0,
        taxRatePercent: 10,
        taxCents: 200,
        tipCents: 0,
        totalCents: 2200,
        paymentMethod: 'cash',
        cashTenderedCents: 2200,
        cardPaidCents: 0,
        changeDueCents: 0,
        orderNote: '',
        refundedCents: 2200,
        refundedCardCents: 0,
        refundedCashCents: 2200,
      },
    ];

    const report = buildAccountingReportData(store, orders, [], 'Today');
    expect(report.summary.completedCount).toBe(1);
    expect(report.summary.refundedCount).toBe(1);
    expect(report.summary.netSalesCents).toBe(5000);
    expect(report.summary.taxCents).toBe(500);
    expect(report.summary.totalCollectedCents).toBe(5500);
    expect(report.summary.cardTotalCents).toBe(5500);
    expect(report.summary.refundedCents).toBe(7700);
    expect(report.productTotals).toHaveLength(1);
    expect(report.productTotals[0].qty).toBe(1);
    expect(report.productTotals[0].revenueCents).toBe(5000);
  });
});
