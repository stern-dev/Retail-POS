import { describe, expect, it } from 'vitest';
import { Timestamp } from 'firebase/firestore';
import {
  MAIN_STORE_LOCATION_ID,
  computeTransferSummaryStats,
  describeTransferStockPreview,
  exportStockTransfersCsv,
  filterStockTransfers,
  getTransferStatusGroup,
  normalizeLocationsList,
  sanitizeLocationCode,
  sanitizeTransferItems,
} from '../lib/stockTransfers';
import { filterStockAdjustments } from '../lib/stockAdjustment';
import { StockAdjustment, StockTransfer, StoreLocation } from '../types/pos';

const mainStoreLoc: StoreLocation = {
  id: MAIN_STORE_LOCATION_ID,
  name: 'Counterline Flagship',
  code: 'MAIN',
  kind: 'storefront',
  address: '100 Main St',
  isPrimary: true,
  active: true,
  createdByUid: 'mgr_1',
};

const northWarehouseLoc: StoreLocation = {
  id: 'loc_wh_north',
  name: 'Northside Warehouse',
  code: 'WH-NORTH',
  kind: 'warehouse',
  address: '420 Industrial Way',
  isPrimary: false,
  active: true,
  createdByUid: 'mgr_1',
};

const eastStoreLoc: StoreLocation = {
  id: 'loc_store_east',
  name: 'Eastside Pop-Up',
  code: 'EAST',
  kind: 'storefront',
  address: '88 Oak Ave',
  isPrimary: false,
  active: false,
  createdByUid: 'mgr_1',
};

const sampleTransfers: StockTransfer[] = [
  {
    id: 'trf_1',
    transferNumber: 'TRF-20261210-ABCD',
    fromLocationId: MAIN_STORE_LOCATION_ID,
    fromLocationName: 'Counterline Flagship',
    fromIsPrimary: true,
    toLocationId: 'loc_wh_north',
    toLocationName: 'Northside Warehouse',
    toIsPrimary: false,
    status: 'in_transit',
    stockImpact: 'outbound_deducted',
    totalUnits: 12,
    items: [
      { productId: 'p1', sku: 'APP-001', productName: 'Linen Apron', quantity: 8 },
      { productId: 'p2', sku: 'CER-002', productName: 'Ceramic Pour-Over', quantity: 4 },
    ],
    notes: 'Overflow seasonal pallets',
    createdByUid: 'mgr_1',
    createdByName: 'Clara Vance',
    createdAt: Timestamp.fromDate(new Date('2026-12-10T09:15:00.000Z')),
  },
  {
    id: 'trf_2',
    transferNumber: 'TRF-20261209-EFGH',
    fromLocationId: 'loc_wh_north',
    fromLocationName: 'Northside Warehouse',
    fromIsPrimary: false,
    toLocationId: MAIN_STORE_LOCATION_ID,
    toLocationName: 'Counterline Flagship',
    toIsPrimary: true,
    status: 'received',
    stockImpact: 'inbound_added',
    totalUnits: 6,
    items: [{ productId: 'p2', sku: 'CER-002', productName: 'Ceramic Pour-Over', quantity: 6 }],
    notes: '=SUM(A1)',
    createdByUid: 'mgr_2',
    createdByName: 'Devon Ortiz',
    createdAt: Timestamp.fromDate(new Date('2026-12-09T14:00:00.000Z')),
  },
  {
    id: 'trf_3',
    transferNumber: 'TRF-20261208-IJKL',
    fromLocationId: 'loc_wh_north',
    fromLocationName: 'Northside Warehouse',
    fromIsPrimary: false,
    toLocationId: 'loc_store_east',
    toLocationName: 'Eastside Pop-Up',
    toIsPrimary: false,
    status: 'pending',
    stockImpact: 'none',
    totalUnits: 5,
    items: [{ productId: 'p1', sku: 'APP-001', productName: 'Linen Apron', quantity: 5 }],
    notes: 'Weekend kiosk stock',
    createdByUid: 'mgr_1',
    createdByName: 'Clara Vance',
    createdAt: Timestamp.fromDate(new Date('2026-12-08T11:30:00.000Z')),
  },
];

describe('stockTransfers helpers', () => {
  it('sanitizes location codes cleanly and falls back to location name', () => {
    expect(sanitizeLocationCode(' wh north #1 ', 'North Warehouse')).toBe('WHNORTH1');
    expect(sanitizeLocationCode('   ', 'Northside Hub!')).toBe('NORTHSIDE-HUB');
    expect(sanitizeLocationCode('!!!', '---')).toBe('SITE');
  });

  it('normalizes locations with primary Main Store first and archived last', () => {
    const withoutPrimary = normalizeLocationsList([eastStoreLoc, northWarehouseLoc], 'Main Hub');
    expect(withoutPrimary[0].id).toBe(MAIN_STORE_LOCATION_ID);
    expect(withoutPrimary[0].name).toBe('Main Hub');
    expect(withoutPrimary[1].id).toBe('loc_wh_north');
    expect(withoutPrimary[2].id).toBe('loc_store_east');

    const withPrimary = normalizeLocationsList(
      [eastStoreLoc, northWarehouseLoc, mainStoreLoc],
      'Fallback',
    );
    expect(withPrimary.map((l) => l.id)).toEqual([
      MAIN_STORE_LOCATION_ID,
      'loc_wh_north',
      'loc_store_east',
    ]);
  });

  it('describes outbound, inbound, external, and invalid transfer routes', () => {
    expect(describeTransferStockPreview(mainStoreLoc, northWarehouseLoc).mode).toBe('outbound');
    expect(describeTransferStockPreview(northWarehouseLoc, mainStoreLoc).mode).toBe('inbound');
    expect(describeTransferStockPreview(northWarehouseLoc, eastStoreLoc).mode).toBe('external');
    expect(describeTransferStockPreview(mainStoreLoc, mainStoreLoc).mode).toBe('invalid');
    expect(describeTransferStockPreview(mainStoreLoc, null).mode).toBe('invalid');
  });

  it('merges duplicate SKUs and strips zero/invalid quantities in sanitizeTransferItems', () => {
    const cleaned = sanitizeTransferItems([
      { productId: 'p1', sku: 'APP-001', productName: 'Linen Apron', quantity: 3 },
      { productId: 'p1', sku: 'APP-001', productName: 'Linen Apron', quantity: 4 },
      { productId: 'p2', sku: 'BAD-002', productName: 'Zero Qty', quantity: 0 },
      { productId: '', sku: 'NO-ID', productName: 'Missing ID', quantity: 2 },
    ]);
    expect(cleaned).toEqual([
      { productId: 'p1', sku: 'APP-001', productName: 'Linen Apron', quantity: 7 },
    ]);
  });

  it('filters transfers by search, status, and separate from/to locations, and computes KPI summary stats', () => {
    const byStatus = filterStockTransfers(sampleTransfers, {
      search: '',
      status: 'in_transit',
      fromLocationId: 'all',
      toLocationId: 'all',
    });
    expect(byStatus.map((t) => t.id)).toEqual(['trf_1']);

    const byFromLocation = filterStockTransfers(sampleTransfers, {
      search: '',
      status: 'all',
      fromLocationId: 'loc_wh_north',
      toLocationId: 'all',
    });
    expect(byFromLocation.map((t) => t.id)).toEqual(['trf_2', 'trf_3']);

    const byToLocation = filterStockTransfers(sampleTransfers, {
      search: '',
      status: 'all',
      fromLocationId: 'all',
      toLocationId: MAIN_STORE_LOCATION_ID,
    });
    expect(byToLocation.map((t) => t.id)).toEqual(['trf_2']);

    const byExactRoute = filterStockTransfers(sampleTransfers, {
      search: '',
      status: 'all',
      fromLocationId: 'loc_wh_north',
      toLocationId: 'loc_store_east',
    });
    expect(byExactRoute.map((t) => t.id)).toEqual(['trf_3']);

    const bySiteCode = filterStockTransfers(sampleTransfers, {
      search: 'WH-NORTH',
      status: 'all',
      locationCodesById: {
        [MAIN_STORE_LOCATION_ID]: 'MAIN',
        loc_wh_north: 'WH-NORTH',
        loc_store_east: 'EAST',
      },
    });
    expect(bySiteCode.map((t) => t.id)).toEqual(['trf_1', 'trf_2', 'trf_3']);

    const bySearch = filterStockTransfers(sampleTransfers, {
      search: 'Devon',
      status: 'all',
    });
    expect(bySearch.map((t) => t.id)).toEqual(['trf_2']);

    const withActors: StockTransfer[] = [
      {
        ...sampleTransfers[0],
        shippedByName: 'Mina Logistics',
        receivedByName: 'Leo Receiver',
      },
    ];
    expect(
      filterStockTransfers(withActors, { search: 'Mina', status: 'all' }).map((t) => t.id),
    ).toEqual(['trf_1']);
    expect(
      filterStockTransfers(withActors, { search: 'Leo', status: 'all' }).map((t) => t.id),
    ).toEqual(['trf_1']);

    const byPendingGroup = filterStockTransfers(sampleTransfers, {
      search: '',
      status: 'pending_group',
    });
    expect(byPendingGroup.map((t) => t.id)).toEqual(['trf_1', 'trf_3']);
    expect(getTransferStatusGroup('pending_group')).toBe('pending_group');
    expect(getTransferStatusGroup('in_transit')).toBe('pending_group');
    expect(getTransferStatusGroup('received')).toBe('received');
    expect(getTransferStatusGroup('cancelled')).toBe('cancelled');
    expect(getTransferStatusGroup('all')).toBe('all');

    expect(computeTransferSummaryStats(sampleTransfers)).toEqual({
      totalCount: 3,
      pendingCount: 1,
      inTransitCount: 1,
      inTransitUnits: 12,
      receivedCount: 1,
    });
  });

  it('exports transfer CSV with full location, SKU, and staff audit columns plus formula neutralization', () => {
    const csv = exportStockTransfersCsv(
      [
        {
          ...sampleTransfers[1],
          shippedByName: 'Mina Logistics',
          shippedAt: Timestamp.fromDate(new Date('2026-12-09T12:00:00.000Z')),
          receivedByName: 'Clara Vance',
          receivedAt: Timestamp.fromDate(new Date('2026-12-09T14:00:00.000Z')),
        },
      ],
      [mainStoreLoc, northWarehouseLoc, eastStoreLoc],
    );
    expect(csv).toContain(
      'Transfer #,Status,From Location,From Code,From Type,To Location,To Code,To Type,SKU Count,Total Units,SKUs,Items & Quantities,Stock Impact,Created By,Created At,Shipped By,Shipped At,Received By,Received At,Cancelled By,Cancelled At,Notes',
    );
    expect(csv).toContain('TRF-20261209-EFGH');
    expect(csv).toContain('Northside Warehouse,WH-NORTH,Warehouse');
    expect(csv).toContain('Counterline Flagship,MAIN,Storefront');
    expect(csv).toContain('CER-002');
    expect(csv).toContain('CER-002 (Ceramic Pour-Over) x6');
    expect(csv).toContain('Devon Ortiz');
    expect(csv).toContain('Mina Logistics');
    expect(csv).toContain('Clara Vance');
    expect(csv).toContain("'=SUM(A1)");
  });

  it('filters StockAdjustment rows by stock_transfer source, transfer reasons, and transfer number', () => {
    const entries: StockAdjustment[] = [
      {
        id: 'adj_tr_out',
        productId: 'p1',
        sku: 'APP-001',
        productName: 'Linen Apron',
        previousQty: 18,
        newQty: 10,
        deltaQty: -8,
        reasonCode: 'transfer_out',
        note: 'Shipped TRF-20261210-ABCD to Northside Warehouse',
        source: 'stock_transfer',
        stockTransferId: 'trf_1',
        stockTransferNumber: 'TRF-20261210-ABCD',
        staffUid: 'mgr_1',
        staffName: 'Clara Vance',
      },
      {
        id: 'adj_other',
        productId: 'p2',
        sku: 'CER-002',
        productName: 'Ceramic Pour-Over',
        previousQty: 4,
        newQty: 10,
        deltaQty: 6,
        reasonCode: 'restock',
        note: 'Vendor drop',
        source: 'quick_button',
        staffUid: 'mgr_1',
        staffName: 'Clara Vance',
      },
    ];

    const filtered = filterStockAdjustments(entries, {
      search: 'TRF-20261210-ABCD',
      reason: 'transfer_out',
      source: 'stock_transfer',
      direction: 'decrease',
    });
    expect(filtered).toHaveLength(1);
    expect(filtered[0].id).toBe('adj_tr_out');
  });
});
