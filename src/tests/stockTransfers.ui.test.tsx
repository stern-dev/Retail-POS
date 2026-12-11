// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Timestamp } from 'firebase/firestore';
import { InventoryView } from '../components/InventoryView';
import { Product, StockTransfer, Store, StoreLocation } from '../types/pos';
import {
  cancelStockTransfer,
  createStockTransfer,
  createStoreLocation,
  fetchStockTransfersPage,
  fetchStoreLocations,
  receiveStockTransfer,
  shipStockTransfer,
} from '../services/stockTransferService';
import { fetchStockAdjustmentsPage } from '../services/posService';

vi.mock('../lib/firebase', () => ({
  db: { __mock: true },
  auth: { currentUser: { uid: 'mgr_1', displayName: 'Clara Vance', email: 'clara@store.test' } },
  OperationType: {
    CREATE: 'create',
    UPDATE: 'update',
    DELETE: 'delete',
    LIST: 'list',
    GET: 'get',
    WRITE: 'write',
  },
  handleFirestoreError: (err: unknown) => {
    throw err instanceof Error ? err : new Error(String(err));
  },
}));

vi.mock('../services/posService', () => ({
  adjustProductStock: vi.fn(),
  applyBulkStocktake: vi.fn(),
  deleteProduct: vi.fn(),
  fetchStockAdjustmentsPage: vi.fn(),
  fetchSuppliers: vi.fn().mockResolvedValue({ suppliers: [], fromOfflineFallback: false }),
  importCatalogBatch: vi.fn(),
  saveProduct: vi.fn(),
}));

vi.mock('../services/stockTransferService', () => ({
  fetchStoreLocations: vi.fn(),
  fetchStockTransfersPage: vi.fn(),
  createStoreLocation: vi.fn(),
  updateStoreLocation: vi.fn(),
  deleteStoreLocation: vi.fn(),
  createStockTransfer: vi.fn(),
  shipStockTransfer: vi.fn(),
  receiveStockTransfer: vi.fn(),
  cancelStockTransfer: vi.fn(),
}));

const mockedFetchAdjustments = vi.mocked(fetchStockAdjustmentsPage);
const mockedFetchLocations = vi.mocked(fetchStoreLocations);
const mockedFetchTransfers = vi.mocked(fetchStockTransfersPage);
const mockedCreateLocation = vi.mocked(createStoreLocation);
const mockedCreateTransfer = vi.mocked(createStockTransfer);
const mockedShipTransfer = vi.mocked(shipStockTransfer);
const mockedReceiveTransfer = vi.mocked(receiveStockTransfer);
const mockedCancelTransfer = vi.mocked(cancelStockTransfer);

const sampleStore: Store = {
  id: 'store_1',
  ownerId: 'owner_1',
  name: 'Counterline Flagship',
  address: '100 Main St',
  phone: '555-0100',
  currencySymbol: '$',
  taxRatePercent: 8.5,
  lowStockDefault: 4,
  receiptFooter: 'Thank you!',
  seededStarterCatalog: true,
};

const sampleProducts: Product[] = [
  {
    id: 'prod_1',
    sku: 'APP-001',
    barcode: '890001',
    name: 'Linen Apron',
    category: 'Apparel',
    priceCents: 4800,
    stockQty: 15,
    lowStockThreshold: 3,
    trackInventory: true,
    imageUrl: '',
    modifierGroups: [],
    active: true,
  },
  {
    id: 'prod_2',
    sku: 'CER-002',
    barcode: '890002',
    name: 'Ceramic Pour-Over',
    category: 'Ceramics',
    priceCents: 3200,
    stockQty: 6,
    lowStockThreshold: 4,
    trackInventory: true,
    imageUrl: '',
    modifierGroups: [],
    active: true,
  },
];

const initialLocations: StoreLocation[] = [
  {
    id: 'main_store',
    name: 'Counterline Flagship',
    code: 'MAIN',
    kind: 'storefront',
    address: '100 Main St',
    isPrimary: true,
    active: true,
    createdByUid: 'mgr_1',
  },
  {
    id: 'loc_wh_north',
    name: 'Northside Warehouse',
    code: 'WH-NORTH',
    kind: 'warehouse',
    address: '420 Industrial Way',
    isPrimary: false,
    active: true,
    createdByUid: 'mgr_1',
  },
];

const pendingTransfer: StockTransfer = {
  id: 'trf_1',
  transferNumber: 'TRF-20261210-1001',
  fromLocationId: 'main_store',
  fromLocationName: 'Counterline Flagship',
  fromIsPrimary: true,
  toLocationId: 'loc_wh_north',
  toLocationName: 'Northside Warehouse',
  toIsPrimary: false,
  status: 'pending',
  stockImpact: 'none',
  totalUnits: 3,
  items: [{ productId: 'prod_1', sku: 'APP-001', productName: 'Linen Apron', quantity: 3 }],
  notes: 'Staging overflow crates',
  createdByUid: 'mgr_1',
  createdByName: 'Clara Vance',
  createdAt: Timestamp.fromDate(new Date('2026-12-10T09:00:00.000Z')),
};

describe('Stock Transfers Tracking Log UI Integration', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedFetchAdjustments.mockResolvedValue({
      adjustments: [],
      lastDoc: null,
      hasMore: false,
      fromOfflineFallback: false,
    });
    mockedFetchLocations.mockResolvedValue({
      locations: initialLocations,
      fromOfflineFallback: false,
    });
    mockedFetchTransfers.mockResolvedValue({
      transfers: [pendingTransfer],
      lastDoc: null,
      hasMore: false,
      fromOfflineFallback: false,
    });
  });

  it('switches into Stock Transfers inside Adjustment Log, creates a location, logs a transfer, and transitions Pending -> In Transit -> Received', async () => {
    const user = userEvent.setup();

    const newBranchLocation: StoreLocation = {
      id: 'loc_branch_south',
      name: 'Southside Annex',
      code: 'SOUTH',
      kind: 'storefront',
      address: '99 Harbor Blvd',
      isPrimary: false,
      active: true,
      createdByUid: 'mgr_1',
    };

    mockedCreateLocation.mockResolvedValue(newBranchLocation);
    mockedFetchLocations
      .mockResolvedValueOnce({ locations: initialLocations, fromOfflineFallback: false })
      .mockResolvedValueOnce({
        locations: [...initialLocations, newBranchLocation],
        fromOfflineFallback: false,
      });

    const createdAndShipped: StockTransfer = {
      id: 'trf_2',
      transferNumber: 'TRF-20261210-2002',
      fromLocationId: 'main_store',
      fromLocationName: 'Counterline Flagship',
      fromIsPrimary: true,
      toLocationId: 'loc_wh_north',
      toLocationName: 'Northside Warehouse',
      toIsPrimary: false,
      status: 'in_transit',
      stockImpact: 'outbound_deducted',
      totalUnits: 2,
      items: [
        { productId: 'prod_2', sku: 'CER-002', productName: 'Ceramic Pour-Over', quantity: 2 },
      ],
      notes: 'Afternoon van run',
      createdByUid: 'mgr_1',
      createdByName: 'Clara Vance',
      shippedByUid: 'mgr_1',
      shippedByName: 'Clara Vance',
      createdAt: Timestamp.fromDate(new Date('2026-12-10T10:15:00.000Z')),
      shippedAt: Timestamp.fromDate(new Date('2026-12-10T10:15:00.000Z')),
    };

    mockedCreateTransfer.mockResolvedValue(createdAndShipped);
    mockedShipTransfer.mockResolvedValue({
      ...pendingTransfer,
      status: 'in_transit',
      stockImpact: 'outbound_deducted',
      shippedByUid: 'mgr_1',
      shippedByName: 'Clara Vance',
    });
    mockedReceiveTransfer.mockResolvedValue({
      ...pendingTransfer,
      status: 'received',
      stockImpact: 'outbound_deducted',
      shippedByUid: 'mgr_1',
      shippedByName: 'Clara Vance',
      receivedByUid: 'mgr_1',
      receivedByName: 'Clara Vance',
    });

    render(
      <InventoryView
        store={sampleStore}
        products={sampleProducts}
        isOnline
        canManageCatalog
        staffUid="mgr_1"
        staffName="Clara Vance"
      />,
    );

    // Open Adjustment Log -> Stock Transfers mode
    await user.click(screen.getByRole('tab', { name: 'Adjustment Log' }));
    await user.click(screen.getByTestId('log-mode-transfers'));

    expect(await screen.findByText('TRF-20261210-1001')).toBeInTheDocument();

    // Open Location Manager and add a custom storefront site
    await user.click(screen.getByTestId('manage-locations-btn'));
    await user.type(screen.getByLabelText('Location name'), 'Southside Annex');
    await user.type(screen.getByLabelText('Location site code'), 'SOUTH');
    await user.selectOptions(screen.getByLabelText('Location type'), 'storefront');
    await user.type(screen.getByLabelText('Location address'), '99 Harbor Blvd');
    await user.click(screen.getByTestId('location-save-btn'));

    await waitFor(() =>
      expect(mockedCreateLocation).toHaveBeenCalledWith('store_1', {
        name: 'Southside Annex',
        code: 'SOUTH',
        kind: 'storefront',
        address: '99 Harbor Blvd',
      }),
    );

    await user.click(screen.getByLabelText('Close location manager'));

    // Open New Transfer modal, pick Ceramic Pour-Over qty 2, and dispatch immediately
    await user.click(screen.getByTestId('new-stock-transfer-btn'));
    expect(screen.getByTestId('transfer-impact-banner')).toHaveTextContent(
      'deducts Main Store catalog stock when shipped',
    );
    await user.click(screen.getByTestId('transfer-add-sku-prod_2'));
    await user.click(screen.getByLabelText('Increase Ceramic Pour-Over quantity'));
    await user.type(screen.getByLabelText('Transfer note'), 'Afternoon van run');
    await user.click(screen.getByTestId('transfer-submit-ship'));

    await waitFor(() =>
      expect(mockedCreateTransfer).toHaveBeenCalledWith(
        'store_1',
        expect.objectContaining({
          shipImmediately: true,
          notes: 'Afternoon van run',
          items: [
            {
              productId: 'prod_2',
              sku: 'CER-002',
              productName: 'Ceramic Pour-Over',
              quantity: 2,
            },
          ],
        }),
      ),
    );
    expect(await screen.findByText('TRF-20261210-2002')).toBeInTheDocument();

    // Transition TRF-20261210-1001 from Pending -> Ship -> Mark Received
    await user.click(screen.getByTestId('transfer-ship-btn-trf_1'));
    await waitFor(() =>
      expect(mockedShipTransfer).toHaveBeenCalledWith('store_1', 'trf_1', {
        staffUid: 'mgr_1',
        staffName: 'Clara Vance',
      }),
    );

    await user.click(screen.getByTestId('transfer-receive-btn-trf_1'));
    await waitFor(() =>
      expect(mockedReceiveTransfer).toHaveBeenCalledWith('store_1', 'trf_1', {
        staffUid: 'mgr_1',
        staffName: 'Clara Vance',
      }),
    );
  });

  it('supports inline transfer cancellation and enforces read-only cashier permissions', async () => {
    const user = userEvent.setup();
    mockedCancelTransfer.mockResolvedValue({
      ...pendingTransfer,
      status: 'cancelled',
      stockImpact: 'none',
    });

    const { rerender } = render(
      <InventoryView
        store={sampleStore}
        products={sampleProducts}
        isOnline
        canManageCatalog
        staffUid="mgr_1"
        staffName="Clara Vance"
      />,
    );

    await user.click(screen.getByRole('tab', { name: 'Adjustment Log' }));
    await user.click(screen.getByTestId('log-mode-transfers'));
    expect(await screen.findByText('TRF-20261210-1001')).toBeInTheDocument();

    // Manager cancels pending transfer with inline confirmation
    await user.click(screen.getByTestId('transfer-cancel-btn-trf_1'));
    await user.click(screen.getByTestId('transfer-confirm-cancel-btn-trf_1'));
    await waitFor(() =>
      expect(mockedCancelTransfer).toHaveBeenCalledWith('store_1', 'trf_1', {
        staffUid: 'mgr_1',
        staffName: 'Clara Vance',
      }),
    );

    // Re-render as Cashier (canManageCatalog=false): read-only view, no mutation buttons
    mockedFetchTransfers.mockResolvedValue({
      transfers: [pendingTransfer],
      lastDoc: null,
      hasMore: false,
      fromOfflineFallback: false,
    });

    rerender(
      <InventoryView
        store={sampleStore}
        products={sampleProducts}
        isOnline
        canManageCatalog={false}
        staffUid="cashier_1"
        staffName="Sam Cashier"
      />,
    );

    await user.click(screen.getByLabelText('Show details for TRF-20261210-1001'));
    expect(screen.getByText('View-only cashier access')).toBeInTheDocument();
    expect(screen.getByText('Note: Staging overflow crates')).toBeInTheDocument();
    expect(screen.queryByTestId('manage-locations-btn')).not.toBeInTheDocument();
    expect(screen.queryByTestId('new-stock-transfer-btn')).not.toBeInTheDocument();
    expect(screen.queryByTestId('transfer-ship-btn-trf_1')).not.toBeInTheDocument();
    expect(screen.queryByTestId('transfer-cancel-btn-trf_1')).not.toBeInTheDocument();
  });

  it('filters transfers independently by From and To location dropdowns (including archived sites) and searches by code, SKU, staff, and notes', async () => {
    const user = userEvent.setup();
    const createObjectUrlSpy = vi.fn(() => 'blob:mock-trf-csv');
    const revokeObjectUrlSpy = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', { value: createObjectUrlSpy, writable: true });
    Object.defineProperty(URL, 'revokeObjectURL', { value: revokeObjectUrlSpy, writable: true });
    const anchorClickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);

    const archivedSite: StoreLocation = {
      id: 'loc_old_depot',
      name: 'West Depot',
      code: 'WEST',
      kind: 'warehouse',
      address: '10 Old Mill Rd',
      isPrimary: false,
      active: false,
      createdByUid: 'mgr_1',
    };

    const outboundFromMain: StockTransfer = {
      ...pendingTransfer,
      id: 'trf_out',
      transferNumber: 'TRF-20261210-OUT1',
    };

    const inboundToMain: StockTransfer = {
      id: 'trf_in',
      transferNumber: 'TRF-20261210-IN02',
      fromLocationId: 'loc_wh_north',
      fromLocationName: 'Northside Warehouse',
      fromIsPrimary: false,
      toLocationId: 'main_store',
      toLocationName: 'Counterline Flagship',
      toIsPrimary: true,
      status: 'received',
      stockImpact: 'inbound_added',
      totalUnits: 6,
      items: [
        { productId: 'prod_2', sku: 'CER-002', productName: 'Ceramic Pour-Over', quantity: 6 },
      ],
      notes: 'Restock pallet from North',
      createdByUid: 'mgr_2',
      createdByName: 'Devon Ortiz',
      receivedByUid: 'mgr_1',
      receivedByName: 'Clara Vance',
      createdAt: Timestamp.fromDate(new Date('2026-12-10T08:00:00.000Z')),
    };

    const archivedMovement: StockTransfer = {
      id: 'trf_arch',
      transferNumber: 'TRF-20261209-OLD3',
      fromLocationId: 'loc_old_depot',
      fromLocationName: 'West Depot',
      fromIsPrimary: false,
      toLocationId: 'loc_wh_north',
      toLocationName: 'Northside Warehouse',
      toIsPrimary: false,
      status: 'received',
      stockImpact: 'external_only',
      totalUnits: 4,
      items: [{ productId: 'prod_1', sku: 'APP-001', productName: 'Linen Apron', quantity: 4 }],
      notes: 'Closing depot sweep',
      createdByUid: 'mgr_1',
      createdByName: 'Clara Vance',
      createdAt: Timestamp.fromDate(new Date('2026-12-09T08:00:00.000Z')),
    };

    mockedFetchLocations.mockResolvedValue({
      locations: [...initialLocations, archivedSite],
      fromOfflineFallback: false,
    });
    mockedFetchTransfers.mockResolvedValue({
      transfers: [outboundFromMain, inboundToMain, archivedMovement],
      lastDoc: null,
      hasMore: false,
      fromOfflineFallback: false,
    });

    render(
      <InventoryView
        store={sampleStore}
        products={sampleProducts}
        isOnline
        canManageCatalog
        staffUid="mgr_1"
        staffName="Clara Vance"
      />,
    );

    await user.click(screen.getByRole('tab', { name: 'Adjustment Log' }));
    await user.click(screen.getByTestId('log-mode-transfers'));

    expect(await screen.findByText('TRF-20261210-OUT1')).toBeInTheDocument();
    expect(screen.getByText('TRF-20261210-IN02')).toBeInTheDocument();
    expect(screen.getByText('TRF-20261209-OLD3')).toBeInTheDocument();

    const fromSelect = screen.getByTestId('transfers-from-filter');
    const toSelect = screen.getByTestId('transfers-to-filter');

    // Archived sites and Main Store both appear in From/To dropdowns
    expect(fromSelect).toHaveTextContent('West Depot (WEST) · Archived');
    expect(toSelect).toHaveTextContent('Counterline Flagship (MAIN)');

    // Filter strictly by destination = Northside Warehouse (matches outboundFromMain + archivedMovement, excludes inboundToMain)
    await user.selectOptions(toSelect, 'loc_wh_north');
    expect(screen.getByText('TRF-20261210-OUT1')).toBeInTheDocument();
    expect(screen.getByText('TRF-20261209-OLD3')).toBeInTheDocument();
    expect(screen.queryByText('TRF-20261210-IN02')).not.toBeInTheDocument();

    // Combine with source = archived West Depot
    await user.selectOptions(fromSelect, 'loc_old_depot');
    expect(screen.getByText('TRF-20261209-OLD3')).toBeInTheDocument();
    expect(screen.queryByText('TRF-20261210-OUT1')).not.toBeInTheDocument();

    // Export filtered CSV
    await user.click(screen.getByRole('button', { name: 'Export CSV' }));
    expect(createObjectUrlSpy).toHaveBeenCalledTimes(1);

    // Clear all filters
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(screen.getByText('TRF-20261210-IN02')).toBeInTheDocument();

    // Search by note/SKU/site code and clear with inline X button
    const searchInput = screen.getByTestId('transfers-search-input');
    await user.type(searchInput, 'CER-002');
    expect(screen.getByText('TRF-20261210-IN02')).toBeInTheDocument();
    expect(screen.queryByText('TRF-20261210-OUT1')).not.toBeInTheDocument();

    await user.click(screen.getByTestId('transfers-clear-search-btn'));
    expect(screen.getByText('TRF-20261210-OUT1')).toBeInTheDocument();

    // Search by archived site code WEST
    await user.type(searchInput, 'WEST');
    expect(screen.getByText('TRF-20261209-OLD3')).toBeInTheDocument();
    expect(screen.queryByText('TRF-20261210-OUT1')).not.toBeInTheDocument();

    anchorClickSpy.mockRestore();
  });

  it('syncs segmented status bar (All, Pending, Completed, Cancelled) with the status dropdown and exports filtered rows with locations, SKUs, and staff details', async () => {
    const user = userEvent.setup();
    const exportedBlobs: Blob[] = [];
    const createObjectUrlSpy = vi.fn((blob: Blob) => {
      exportedBlobs.push(blob);
      return 'blob:mock-status-csv';
    });
    const revokeObjectUrlSpy = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', { value: createObjectUrlSpy, writable: true });
    Object.defineProperty(URL, 'revokeObjectURL', { value: revokeObjectUrlSpy, writable: true });
    const anchorClickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);

    const pendingRow: StockTransfer = {
      ...pendingTransfer,
      id: 'trf_p',
      transferNumber: 'TRF-20261210-PEND',
      status: 'pending',
    };
    const inTransitRow: StockTransfer = {
      ...pendingTransfer,
      id: 'trf_t',
      transferNumber: 'TRF-20261210-TRNS',
      status: 'in_transit',
      stockImpact: 'outbound_deducted',
      shippedByUid: 'mgr_2',
      shippedByName: 'Mina Logistics',
      shippedAt: Timestamp.fromDate(new Date('2026-12-10T10:00:00.000Z')),
    };
    const completedRow: StockTransfer = {
      ...pendingTransfer,
      id: 'trf_c',
      transferNumber: 'TRF-20261210-DONE',
      status: 'received',
      stockImpact: 'outbound_deducted',
      shippedByUid: 'mgr_2',
      shippedByName: 'Mina Logistics',
      receivedByUid: 'mgr_1',
      receivedByName: 'Clara Vance',
    };
    const cancelledRow: StockTransfer = {
      ...pendingTransfer,
      id: 'trf_x',
      transferNumber: 'TRF-20261210-CANC',
      status: 'cancelled',
      cancelledByUid: 'mgr_1',
      cancelledByName: 'Clara Vance',
    };

    mockedFetchTransfers.mockResolvedValue({
      transfers: [pendingRow, inTransitRow, completedRow, cancelledRow],
      lastDoc: null,
      hasMore: false,
      fromOfflineFallback: false,
    });

    render(
      <InventoryView
        store={sampleStore}
        products={sampleProducts}
        isOnline
        canManageCatalog
        staffUid="mgr_1"
        staffName="Clara Vance"
      />,
    );

    await user.click(screen.getByRole('tab', { name: 'Adjustment Log' }));
    await user.click(screen.getByTestId('log-mode-transfers'));

    expect(await screen.findByText('TRF-20261210-PEND')).toBeInTheDocument();

    const statusSelect = screen.getByTestId('transfers-status-filter') as HTMLSelectElement;
    const allPill = screen.getByTestId('transfers-status-pill-all');
    const pendingPill = screen.getByTestId('transfers-status-pill-pending');
    const completedPill = screen.getByTestId('transfers-status-pill-completed');
    const cancelledPill = screen.getByTestId('transfers-status-pill-cancelled');

    expect(allPill).toHaveAttribute('aria-selected', 'true');
    expect(statusSelect.value).toBe('all');

    // Click Pending pill -> groups Pending + In Transit and syncs dropdown
    await user.click(pendingPill);
    expect(pendingPill).toHaveAttribute('aria-selected', 'true');
    expect(statusSelect.value).toBe('pending_group');
    expect(screen.getByText('TRF-20261210-PEND')).toBeInTheDocument();
    expect(screen.getByText('TRF-20261210-TRNS')).toBeInTheDocument();
    expect(screen.queryByText('TRF-20261210-DONE')).not.toBeInTheDocument();
    expect(screen.queryByText('TRF-20261210-CANC')).not.toBeInTheDocument();

    // Select In Transit specifically in dropdown -> keeps Pending pill active
    await user.selectOptions(statusSelect, 'in_transit');
    expect(pendingPill).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('TRF-20261210-TRNS')).toBeInTheDocument();
    expect(screen.queryByText('TRF-20261210-PEND')).not.toBeInTheDocument();

    // Export filtered CSV and verify full location, SKU, and staff columns for TRF-20261210-TRNS only
    await user.click(screen.getByTestId('transfers-export-csv-btn'));
    expect(exportedBlobs).toHaveLength(1);
    const csvText = await exportedBlobs[0].text();
    expect(csvText).toContain('From Code');
    expect(csvText).toContain('SKUs');
    expect(csvText).toContain('Shipped By');
    expect(csvText).toContain('TRF-20261210-TRNS');
    expect(csvText).toContain('Mina Logistics');
    expect(csvText).toContain('APP-001');
    expect(csvText).not.toContain('TRF-20261210-PEND');
    expect(csvText).not.toContain('TRF-20261210-DONE');

    // Click Completed pill -> filters to received and syncs dropdown
    await user.click(completedPill);
    expect(completedPill).toHaveAttribute('aria-selected', 'true');
    expect(statusSelect.value).toBe('received');
    expect(screen.getByText('TRF-20261210-DONE')).toBeInTheDocument();
    expect(screen.queryByText('TRF-20261210-TRNS')).not.toBeInTheDocument();

    // Click Cancelled pill -> filters to cancelled and syncs dropdown
    await user.click(cancelledPill);
    expect(cancelledPill).toHaveAttribute('aria-selected', 'true');
    expect(statusSelect.value).toBe('cancelled');
    expect(screen.getByText('TRF-20261210-CANC')).toBeInTheDocument();

    // Click All pill -> shows all 4 rows
    await user.click(allPill);
    expect(allPill).toHaveAttribute('aria-selected', 'true');
    expect(statusSelect.value).toBe('all');
    expect(screen.getByText('TRF-20261210-PEND')).toBeInTheDocument();
    expect(screen.getByText('TRF-20261210-DONE')).toBeInTheDocument();

    anchorClickSpy.mockRestore();
  });
});
