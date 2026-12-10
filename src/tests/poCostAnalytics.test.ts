import { Timestamp } from 'firebase/firestore';
import { describe, expect, it } from 'vitest';
import {
  computeGrossMarginReport,
  computeProductMargin,
  computePurchaseOrderCostSummary,
  computeSupplierSpendMarginComparison,
  filterLowStockProductsForSupplier,
  sortSupplierComparisonRows,
} from '../lib/poCostAnalytics';
import { computeReceivingCommitPlan } from '../lib/purchaseOrders';
import { Order, Product, PurchaseOrder, Supplier } from '../types/pos';

function tsAt(iso: string): Timestamp {
  return Timestamp.fromDate(new Date(iso));
}

const sampleProducts: Product[] = [
  {
    id: 'p-coffee',
    sku: 'COF-100',
    name: 'House Espresso Beans',
    category: 'Coffee',
    priceCents: 2000,
    costCents: 900,
    defaultSupplierId: 'sup-pacific',
    defaultSupplierName: 'Pacific Roasters',
    stockQty: 3,
    lowStockThreshold: 5,
    trackInventory: true,
    imageUrl: '',
    modifierGroups: [],
    active: true,
  },
  {
    id: 'p-mug',
    sku: 'MUG-200',
    name: 'Ceramic Mug',
    category: 'Home',
    priceCents: 2500,
    costCents: 1000,
    defaultSupplierId: 'sup-kiln',
    defaultSupplierName: 'Kiln Studio',
    stockQty: 2,
    lowStockThreshold: 4,
    trackInventory: true,
    imageUrl: '',
    modifierGroups: [],
    active: true,
  },
  {
    id: 'p-tea',
    sku: 'TEA-300',
    name: 'Matcha Tin',
    category: 'Coffee',
    priceCents: 3000,
    // deliberately uncosted
    defaultSupplierId: 'sup-pacific',
    defaultSupplierName: 'Pacific Roasters',
    stockQty: 15,
    lowStockThreshold: 5,
    trackInventory: true,
    imageUrl: '',
    modifierGroups: [],
    active: true,
  },
  {
    id: 'p-hidden',
    sku: 'HID-400',
    name: 'Seasonal Roast',
    category: 'Coffee',
    priceCents: 1800,
    costCents: 800,
    defaultSupplierId: 'sup-pacific',
    defaultSupplierName: 'Pacific Roasters',
    stockQty: 0,
    lowStockThreshold: 5,
    trackInventory: true,
    imageUrl: '',
    modifierGroups: [],
    active: false,
  },
];

describe('poCostAnalytics & receiving cost sync math', () => {
  it('computes single-product margin accurately for costed, uncosted, and zero-price items', () => {
    expect(computeProductMargin(2500, undefined)).toEqual({
      hasCost: false,
      marginCents: null,
      marginPercent: null,
    });
    expect(computeProductMargin(2500, null)).toEqual({
      hasCost: false,
      marginCents: null,
      marginPercent: null,
    });
    expect(computeProductMargin(2500, 1000)).toEqual({
      hasCost: true,
      marginCents: 1500,
      marginPercent: 60,
    });
    expect(computeProductMargin(1000, 1250)).toEqual({
      hasCost: true,
      marginCents: -250,
      marginPercent: -25,
    });
    expect(computeProductMargin(0, 500)).toEqual({
      hasCost: true,
      marginCents: -500,
      marginPercent: null,
    });
  });

  it('computes COGS, gross profit, margin %, and coverage while excluding refunded & pro-rating partial refunds', () => {
    const orders: Order[] = [
      // Completed order: 2x Coffee ($40 subtotal, $4 discount -> $36 net; COGS = 2 * $9 = $18)
      {
        id: 'ord-1',
        receiptNumber: 'R-101',
        shiftId: 'sh-1',
        cashierUid: 'u-1',
        cashierName: 'Alex',
        status: 'completed',
        items: [
          {
            productId: 'p-coffee',
            sku: 'COF-100',
            name: 'House Espresso Beans',
            qty: 2,
            unitPriceCents: 2000,
            selectedModifiers: [],
            note: '',
            lineTotalCents: 4000,
          },
        ],
        subtotalCents: 4000,
        discountType: 'fixed',
        discountValue: 4,
        discountCents: 400,
        taxRatePercent: 10,
        taxCents: 360,
        tipCents: 200,
        totalCents: 4160,
        paymentMethod: 'card',
        cashTenderedCents: 0,
        cardPaidCents: 4160,
        changeDueCents: 0,
        orderNote: '',
      },
      // Fully refunded order: must be skipped
      {
        id: 'ord-2',
        receiptNumber: 'R-102',
        shiftId: 'sh-1',
        cashierUid: 'u-1',
        cashierName: 'Alex',
        status: 'refunded',
        items: [
          {
            productId: 'p-mug',
            sku: 'MUG-200',
            name: 'Ceramic Mug',
            qty: 1,
            unitPriceCents: 2500,
            selectedModifiers: [],
            note: '',
            lineTotalCents: 2500,
          },
        ],
        subtotalCents: 2500,
        discountType: 'none',
        discountValue: 0,
        discountCents: 0,
        taxRatePercent: 10,
        taxCents: 250,
        tipCents: 0,
        totalCents: 2750,
        paymentMethod: 'cash',
        cashTenderedCents: 2750,
        cardPaidCents: 0,
        changeDueCents: 0,
        orderNote: '',
        refundedCents: 2750,
      },
      // Partially refunded order: originally 2 mugs ($50), 1 returned ($27.50 of $55 ex-tip -> keptRatio 0.5 => $25 net kept)
      // Plus 1 uncosted Matcha Tin -> wait: keep separate order or same order! Let's include 1 uncosted tea separately.
      {
        id: 'ord-3',
        receiptNumber: 'R-103',
        shiftId: 'sh-1',
        cashierUid: 'u-1',
        cashierName: 'Alex',
        status: 'partially_refunded',
        items: [
          {
            productId: 'p-mug',
            sku: 'MUG-200',
            name: 'Ceramic Mug',
            qty: 2,
            returnedQty: 1,
            unitPriceCents: 2500,
            selectedModifiers: [],
            note: '',
            lineTotalCents: 5000,
          },
        ],
        subtotalCents: 5000,
        discountType: 'none',
        discountValue: 0,
        discountCents: 0,
        taxRatePercent: 10,
        taxCents: 500,
        tipCents: 300,
        totalCents: 5800,
        paymentMethod: 'card',
        cashTenderedCents: 0,
        cardPaidCents: 5800,
        changeDueCents: 0,
        orderNote: '',
        refundedCents: 2750,
      },
      // Completed order with 1 uncosted item (Matcha Tin)
      {
        id: 'ord-4',
        receiptNumber: 'R-104',
        shiftId: 'sh-1',
        cashierUid: 'u-1',
        cashierName: 'Alex',
        status: 'completed',
        items: [
          {
            productId: 'p-tea',
            sku: 'TEA-300',
            name: 'Matcha Tin',
            qty: 1,
            unitPriceCents: 3000,
            selectedModifiers: [],
            note: '',
            lineTotalCents: 3000,
          },
        ],
        subtotalCents: 3000,
        discountType: 'none',
        discountValue: 0,
        discountCents: 0,
        taxRatePercent: 10,
        taxCents: 300,
        tipCents: 0,
        totalCents: 3300,
        paymentMethod: 'cash',
        cashTenderedCents: 3300,
        cardPaidCents: 0,
        changeDueCents: 0,
        orderNote: '',
      },
    ];

    const report = computeGrossMarginReport(orders, sampleProducts);
    // ord-1: coveredSales 3600, COGS 1800, units 2
    // ord-3: origExTip=5500, refunded=2750 => keptRatio=0.5 => netKept=2500; netQty=1 => COGS 1000, units 1
    // ord-4: uncosted => netKept=3000, netQty=1
    expect(report.netSalesCents).toBe(3600 + 2500 + 3000);
    expect(report.coveredSalesCents).toBe(3600 + 2500);
    expect(report.estimatedCogsCents).toBe(1800 + 1000);
    expect(report.grossProfitCents).toBe(6100 - 2800);
    expect(report.grossMarginPercent).toBe(54.1);
    expect(report.trackedUnits).toBe(3);
    expect(report.totalSoldUnits).toBe(4);
    expect(report.coveragePercent).toBe(75);
    expect(report.uncostedSoldProductCount).toBe(1);
    expect(report.catalogUncostedCount).toBe(1);
  });

  it('summarizes scoped PO spend, live open commitment, missing cost lines, and vendor breakdown', () => {
    const suppliers: Supplier[] = [
      {
        id: 'sup-pacific',
        name: 'Pacific Roasters',
        contactName: 'Maya',
        email: 'orders@pacific.test',
        phone: '555-0101',
        leadTimeDays: 4,
        paymentTerms: 'Net 30',
        notes: '',
        active: true,
        createdByUid: 'mgr',
      },
    ];

    const startMs = new Date('2026-12-01T00:00:00Z').getTime();
    const endMs = new Date('2026-12-10T23:59:59Z').getTime();

    const pos: PurchaseOrder[] = [
      // In-range received PO linked to Pacific Roasters
      {
        id: 'po-1',
        poNumber: 'PO-1',
        supplierId: 'sup-pacific',
        vendorName: 'Pacific Roasters',
        status: 'received',
        notes: '',
        items: [
          {
            productId: 'p-coffee',
            sku: 'COF-100',
            productName: 'House Espresso Beans',
            orderedQty: 10,
            receivedQty: 10,
            unitCostCents: 900,
          },
        ],
        receivedEvents: [],
        createdByUid: 'mgr',
        createdByName: 'Manager',
        createdAt: tsAt('2026-12-05T12:00:00Z'),
      },
      // Out-of-range open PO (partial): still contributes to openCommitmentCents!
      {
        id: 'po-2',
        poNumber: 'PO-2',
        supplierId: 'sup-pacific',
        vendorName: 'Pacific Roasters Old Name',
        status: 'partial',
        notes: '',
        items: [
          {
            productId: 'p-coffee',
            sku: 'COF-100',
            productName: 'House Espresso Beans',
            orderedQty: 10,
            receivedQty: 4,
            unitCostCents: 950,
          },
          {
            productId: 'p-tea',
            sku: 'TEA-300',
            productName: 'Matcha Tin',
            orderedQty: 5,
            receivedQty: 0,
            // no unitCostCents
          },
        ],
        receivedEvents: [],
        createdByUid: 'mgr',
        createdByName: 'Manager',
        createdAt: tsAt('2026-11-20T12:00:00Z'),
      },
      // In-range unlinked vendor PO (one-off)
      {
        id: 'po-3',
        poNumber: 'PO-3',
        vendorName: 'kiln studio ',
        status: 'ordered',
        notes: '',
        items: [
          {
            productId: 'p-mug',
            sku: 'MUG-200',
            productName: 'Ceramic Mug',
            orderedQty: 8,
            receivedQty: 0,
            unitCostCents: 1000,
          },
        ],
        receivedEvents: [],
        createdByUid: 'mgr',
        createdByName: 'Manager',
        createdAt: tsAt('2026-12-08T09:00:00Z'),
      },
      // Cancelled PO must be ignored completely
      {
        id: 'po-cancelled',
        poNumber: 'PO-C',
        supplierId: 'sup-pacific',
        vendorName: 'Pacific Roasters',
        status: 'cancelled',
        notes: '',
        items: [
          {
            productId: 'p-coffee',
            sku: 'COF-100',
            productName: 'House Espresso Beans',
            orderedQty: 50,
            receivedQty: 0,
            unitCostCents: 900,
          },
        ],
        receivedEvents: [],
        createdByUid: 'mgr',
        createdByName: 'Manager',
        createdAt: tsAt('2026-12-09T09:00:00Z'),
      },
    ];

    const summary = computePurchaseOrderCostSummary({
      purchaseOrders: pos,
      suppliers,
      startMs,
      endMs,
    });

    expect(summary.scopedPoCount).toBe(2);
    expect(summary.openPoCount).toBe(2);
    expect(summary.orderedUnits).toBe(18);
    expect(summary.receivedUnits).toBe(10);
    expect(summary.fulfillmentPercent).toBe(56);
    expect(summary.receivedSpendCents).toBe(9000);
    expect(summary.openCommitmentCents).toBe(6 * 950 + 8 * 1000);
    expect(summary.missingCostLinesCount).toBe(1);
    expect(summary.vendorBreakdown).toHaveLength(2);
    const pacificRow = summary.vendorBreakdown.find((r) => r.supplierId === 'sup-pacific');
    expect(pacificRow).toMatchObject({
      vendorName: 'Pacific Roasters',
      leadTimeDays: 4,
      poCount: 1,
      openPoCount: 1,
      receivedSpendCents: 9000,
      openCommitmentCents: 5700,
    });
  });

  it('filters low-stock active tracked SKUs optionally by defaultSupplierId', () => {
    expect(filterLowStockProductsForSupplier(sampleProducts, null).map((p) => p.id)).toEqual([
      'p-coffee',
      'p-mug',
    ]);
    expect(
      filterLowStockProductsForSupplier(sampleProducts, 'sup-pacific').map((p) => p.id),
    ).toEqual(['p-coffee']);
    expect(filterLowStockProductsForSupplier(sampleProducts, 'sup-kiln').map((p) => p.id)).toEqual([
      'p-mug',
    ]);
  });

  it('produces sanitized productCostUpdates in computeReceivingCommitPlan when receiving with costs', () => {
    const productsById = new Map(sampleProducts.map((p) => [p.id, p]));
    const plan = computeReceivingCommitPlan({
      productsById,
      lines: [
        {
          productId: 'p-coffee',
          sku: 'COF-100',
          productName: 'House Espresso Beans',
          orderedQty: 5,
          previouslyReceivedQty: 0,
          pendingReceiveQty: 5,
          unitCostCents: 975.4,
          isExtra: false,
        },
        {
          productId: 'p-mug',
          sku: 'MUG-200',
          productName: 'Ceramic Mug',
          orderedQty: 4,
          previouslyReceivedQty: 0,
          pendingReceiveQty: 0,
          unitCostCents: 1100,
          isExtra: false,
        },
      ],
    });

    expect(plan.productCostUpdates).toEqual([{ productId: 'p-coffee', unitCostCents: 975 }]);
    expect(plan.updatedItems[0].unitCostCents).toBe(975);
    expect(plan.nextStatus).toBe('partial');
  });

  it('computes supplier spend exposure + realized period margins, includes SKU-only suppliers, excludes unrelated directory entries, and sorts cleanly', () => {
    const suppliers: Supplier[] = [
      {
        id: 'sup-pacific',
        name: 'Pacific Roasters',
        contactName: 'Maya',
        email: 'orders@pacific.test',
        phone: '555-0101',
        leadTimeDays: 4,
        paymentTerms: 'Net 30',
        notes: '',
        active: true,
        createdByUid: 'mgr',
      },
      {
        id: 'sup-kiln',
        name: 'Kiln Studio',
        contactName: 'Noah',
        email: 'noah@kiln.test',
        phone: '555-0102',
        leadTimeDays: 7,
        paymentTerms: 'Net 15',
        notes: '',
        active: true,
        createdByUid: 'mgr',
      },
      {
        id: 'sup-unused',
        name: 'Idle Directory Vendor',
        contactName: 'Sam',
        email: 'sam@idle.test',
        phone: '555-0103',
        leadTimeDays: 10,
        paymentTerms: 'COD',
        notes: '',
        active: true,
        createdByUid: 'mgr',
      },
    ];

    const startMs = new Date('2026-12-01T00:00:00Z').getTime();
    const endMs = new Date('2026-12-10T23:59:59Z').getTime();

    const pos: PurchaseOrder[] = [
      {
        id: 'po-p1',
        poNumber: 'PO-1',
        supplierId: 'sup-pacific',
        vendorName: 'Pacific Roasters',
        status: 'partial',
        notes: '',
        items: [
          {
            productId: 'p-coffee',
            sku: 'COF-100',
            productName: 'House Espresso Beans',
            orderedQty: 10,
            receivedQty: 6,
            unitCostCents: 900,
          },
        ],
        receivedEvents: [],
        createdByUid: 'mgr',
        createdByName: 'Manager',
        createdAt: tsAt('2026-12-04T10:00:00Z'),
      },
      {
        id: 'po-oneoff',
        poNumber: 'PO-2',
        vendorName: 'Artisan Paper Co',
        status: 'ordered',
        notes: '',
        items: [
          {
            productId: 'p-paper',
            sku: 'PAP-99',
            productName: 'Cup Sleeves',
            orderedQty: 4,
            receivedQty: 0,
            unitCostCents: 500,
          },
        ],
        receivedEvents: [],
        createdByUid: 'mgr',
        createdByName: 'Manager',
        createdAt: tsAt('2026-12-05T10:00:00Z'),
      },
    ];

    const orders: Order[] = [
      // Pacific Roasters: 2x Coffee ($40 subtotal - $4 discount => $36 net sales, $18 COGS => 50.0% margin) + 1x uncosted Matcha Tin
      {
        id: 'ord-1',
        receiptNumber: 'R-201',
        shiftId: 'sh-1',
        cashierUid: 'u-1',
        cashierName: 'Alex',
        status: 'completed',
        items: [
          {
            productId: 'p-coffee',
            sku: 'COF-100',
            name: 'House Espresso Beans',
            qty: 2,
            unitPriceCents: 2000,
            selectedModifiers: [],
            note: '',
            lineTotalCents: 4000,
          },
          {
            productId: 'p-tea',
            sku: 'TEA-300',
            name: 'Matcha Tin',
            qty: 1,
            unitPriceCents: 3000,
            selectedModifiers: [],
            note: '',
            lineTotalCents: 3000,
          },
        ],
        subtotalCents: 7000,
        discountType: 'fixed',
        discountValue: 7,
        discountCents: 700,
        taxRatePercent: 10,
        taxCents: 630,
        tipCents: 0,
        totalCents: 6930,
        paymentMethod: 'card',
        cashTenderedCents: 0,
        cardPaidCents: 6930,
        changeDueCents: 0,
        orderNote: '',
      },
      // Kiln Studio: 1x Ceramic Mug ($25 sales, $10 COGS => 60.0% margin) even though Kiln has 0 POs
      {
        id: 'ord-2',
        receiptNumber: 'R-202',
        shiftId: 'sh-1',
        cashierUid: 'u-1',
        cashierName: 'Alex',
        status: 'completed',
        items: [
          {
            productId: 'p-mug',
            sku: 'MUG-200',
            name: 'Ceramic Mug',
            qty: 1,
            unitPriceCents: 2500,
            selectedModifiers: [],
            note: '',
            lineTotalCents: 2500,
          },
        ],
        subtotalCents: 2500,
        discountType: 'none',
        discountValue: 0,
        discountCents: 0,
        taxRatePercent: 10,
        taxCents: 250,
        tipCents: 0,
        totalCents: 2750,
        paymentMethod: 'cash',
        cashTenderedCents: 2750,
        cardPaidCents: 0,
        changeDueCents: 0,
        orderNote: '',
      },
    ];

    const comparison = computeSupplierSpendMarginComparison({
      orders,
      products: sampleProducts,
      purchaseOrders: pos,
      suppliers,
      startMs,
      endMs,
    });

    // Idle Directory Vendor excluded; Pacific Roasters, Kiln Studio, and Artisan Paper Co included
    expect(comparison.rows.map((r) => r.vendorName)).toEqual([
      'Pacific Roasters',
      'Artisan Paper Co',
      'Kiln Studio',
    ]);
    expect(comparison.maxSpendExposureCents).toBe(9000);
    expect(comparison.totalSpendExposureCents).toBe(9000 + 2000);
    expect(comparison.suppliersWithMarginCount).toBe(2);

    const pacific = comparison.rows[0];
    // 4000/7000 * 6300 = 3600 net coffee sales; COGS = 1800 => profit 1800 => 50.0%
    expect(pacific).toMatchObject({
      receivedSpendCents: 5400,
      openCommitmentCents: 3600,
      totalSpendExposureCents: 9000,
      assignedSkuCount: 3,
      coveredSalesCents: 3600,
      estimatedCogsCents: 1800,
      grossProfitCents: 1800,
      avgMarginPercent: 50,
      costedSoldUnits: 2,
      uncostedSoldUnits: 1,
      marginStatus: 'computed',
    });

    const paper = comparison.rows[1];
    expect(paper).toMatchObject({
      totalSpendExposureCents: 2000,
      assignedSkuCount: 0,
      avgMarginPercent: null,
      marginStatus: 'no_sales',
    });

    const kiln = comparison.rows[2];
    expect(kiln).toMatchObject({
      totalSpendExposureCents: 0,
      assignedSkuCount: 1,
      coveredSalesCents: 2500,
      estimatedCogsCents: 1000,
      grossProfitCents: 1500,
      avgMarginPercent: 60,
      marginStatus: 'computed',
    });

    expect(
      sortSupplierComparisonRows(comparison.rows, 'margin_desc').map((r) => r.vendorName),
    ).toEqual(['Kiln Studio', 'Pacific Roasters', 'Artisan Paper Co']);

    expect(
      sortSupplierComparisonRows(comparison.rows, 'margin_asc').map((r) => r.vendorName),
    ).toEqual(['Pacific Roasters', 'Kiln Studio', 'Artisan Paper Co']);
  });
});
