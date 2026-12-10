// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Timestamp } from 'firebase/firestore';
import { InventoryView } from '../components/InventoryView';
import { Product, StockAdjustment, Store } from '../types/pos';
import {
  adjustProductStock,
  fetchStockAdjustmentsPage,
  saveProduct,
} from '../services/posService';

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

const mockedAdjustStock = vi.mocked(adjustProductStock);
const mockedFetchAdjustments = vi.mocked(fetchStockAdjustmentsPage);
const mockedSaveProduct = vi.mocked(saveProduct);

const sampleStore: Store = {
  id: 'store_1',
  ownerId: 'owner_1',
  name: 'Counterline Atelier',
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
    stockQty: 10,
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
    stockQty: 4,
    lowStockThreshold: 4,
    trackInventory: true,
    imageUrl: '',
    modifierGroups: [],
    active: true,
  },
];

const sampleLogs: StockAdjustment[] = [
  {
    id: 'adj_1',
    productId: 'prod_2',
    sku: 'CER-002',
    productName: 'Ceramic Pour-Over',
    previousQty: 5,
    newQty: 4,
    deltaQty: -1,
    reasonCode: 'damaged',
    note: 'Chipped spout on display',
    source: 'quick_button',
    staffUid: 'mgr_1',
    staffName: 'Clara Vance',
    createdAt: Timestamp.fromDate(new Date('2026-12-08T09:00:00.000Z')),
  },
  {
    id: 'adj_2',
    productId: 'prod_1',
    sku: 'APP-001',
    productName: 'Linen Apron',
    previousQty: 2,
    newQty: 10,
    deltaQty: 8,
    reasonCode: 'restock',
    note: 'Shipment PO #88',
    source: 'stocktake',
    staffUid: 'mgr_2',
    staffName: 'Devon Ortiz',
    createdAt: Timestamp.fromDate(new Date('2026-12-07T16:30:00.000Z')),
  },
];

describe('Stock Adjustment Log & Reason Capture UI Integration', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedAdjustStock.mockResolvedValue(undefined);
    mockedSaveProduct.mockResolvedValue(sampleProducts[0]);
    mockedFetchAdjustments.mockResolvedValue({
      adjustments: sampleLogs,
      lastDoc: null,
      hasMore: false,
      fromOfflineFallback: false,
    });
  });

  it('captures reason code and note via quick row -1 popover and +10 instant restock', async () => {
    const user = userEvent.setup();
    render(
      <InventoryView
        store={sampleStore}
        products={sampleProducts}
        isOnline
        staffUid="mgr_1"
        staffName="Clara Vance"
      />,
    );

    // Click -1 on Ceramic Pour-Over to open inline reason picker
    await user.click(screen.getByRole('button', { name: 'Subtract stock for Ceramic Pour-Over' }));
    expect(screen.getByText('Adjust Ceramic Pour-Over')).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('Quick adjustment reason'), 'damaged');
    await user.type(screen.getByLabelText('Quick adjustment note'), 'Dropped during unboxing');
    await user.click(screen.getByRole('button', { name: 'Apply Adjustment' }));

    expect(mockedAdjustStock).toHaveBeenCalledWith('store_1', 'prod_2', 3, {
      reasonCode: 'damaged',
      note: 'Dropped during unboxing',
      source: 'quick_button',
      previousQty: 4,
      sku: 'CER-002',
      productName: 'Ceramic Pour-Over',
      staffUid: 'mgr_1',
      staffName: 'Clara Vance',
    });
    expect(
      await screen.findByText('Stock adjusted: Ceramic Pour-Over -1 (Damaged).'),
    ).toBeInTheDocument();

    // Instant +10 restock logs with reason 'restock'
    await user.click(screen.getByRole('button', { name: 'Restock +10 for Linen Apron' }));
    expect(mockedAdjustStock).toHaveBeenCalledWith('store_1', 'prod_1', 20, {
      reasonCode: 'restock',
      note: '',
      source: 'quick_button',
      previousQty: 10,
      sku: 'APP-001',
      productName: 'Linen Apron',
      staffUid: 'mgr_1',
      staffName: 'Clara Vance',
    });
  });

  it('reveals reason code and note in ProductEditorModal only when editing stockQty and passes audit metadata', async () => {
    const user = userEvent.setup();
    render(
      <InventoryView
        store={sampleStore}
        products={sampleProducts}
        isOnline
        staffUid="mgr_1"
        staffName="Clara Vance"
      />,
    );

    const editButtons = screen.getAllByRole('button', { name: 'Edit product' });
    await user.click(editButtons[0]); // Linen Apron (stockQty: 10)

    expect(screen.queryByLabelText('Stock adjustment reason')).not.toBeInTheDocument();

    const qtyInput = screen.getByLabelText('Stock Qty');
    await user.clear(qtyInput);
    await user.type(qtyInput, '14');

    expect(screen.getByText('Stock Adjustment Log (10 → 14)')).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Stock adjustment reason'), 'found');
    await user.type(screen.getByLabelText('Stock adjustment note'), 'Found box in storage');
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));

    expect(mockedSaveProduct).toHaveBeenCalledWith(
      'store_1',
      'prod_1',
      expect.objectContaining({ stockQty: 14 }),
      {
        previousQty: 10,
        reasonCode: 'found',
        note: 'Found box in storage',
        staffUid: 'mgr_1',
        staffName: 'Clara Vance',
        source: 'editor',
      },
    );
  });

  it('switches to Adjustment Log sub-tab, searches, filters by reason/source/direction, and exports CSV', async () => {
    const user = userEvent.setup();
    const createObjectUrlSpy = vi.fn(() => 'blob:mock-adj-csv');
    const revokeObjectUrlSpy = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', { value: createObjectUrlSpy, writable: true });
    Object.defineProperty(URL, 'revokeObjectURL', { value: revokeObjectUrlSpy, writable: true });
    const anchorClickSpy = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);

    render(
      <InventoryView
        store={sampleStore}
        products={sampleProducts}
        isOnline
        staffUid="mgr_1"
        staffName="Clara Vance"
      />,
    );

    await user.click(screen.getByRole('tab', { name: 'Adjustment Log' }));

    await waitFor(() => expect(mockedFetchAdjustments).toHaveBeenCalledWith('store_1', null, 100));
    expect(await screen.findByText('Ceramic Pour-Over')).toBeInTheDocument();
    expect(screen.getByText('Linen Apron')).toBeInTheDocument();

    // Filter by search
    await user.type(screen.getByLabelText('Search adjustment log'), 'chipped');
    expect(screen.getByText('Ceramic Pour-Over')).toBeInTheDocument();
    expect(screen.queryByText('Linen Apron')).not.toBeInTheDocument();

    // Clear filters and filter by reason + direction
    await user.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(screen.getByText('Linen Apron')).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('Filter by reason code'), 'restock');
    expect(screen.getByText('Linen Apron')).toBeInTheDocument();
    expect(screen.queryByText('Ceramic Pour-Over')).not.toBeInTheDocument();

    // Export filtered CSV
    await user.click(screen.getByRole('button', { name: 'Export CSV' }));
    expect(createObjectUrlSpy).toHaveBeenCalledTimes(1);
    expect(anchorClickSpy).toHaveBeenCalledTimes(1);
    expect(revokeObjectUrlSpy).toHaveBeenCalledWith('blob:mock-adj-csv');

    anchorClickSpy.mockRestore();
  });
});
