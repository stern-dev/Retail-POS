// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { Timestamp } from 'firebase/firestore';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { InventoryView } from '../components/InventoryView';
import { ProductEditorModal } from '../components/ProductEditorModal';
import { AnalyticsShiftsView } from '../components/AnalyticsShiftsView';
import { Order, Product, PurchaseOrder, Store, Supplier } from '../types/pos';

const mockFetchSuppliers = vi.fn();
const mockSaveSupplier = vi.fn();
const mockSetSupplierActive = vi.fn();
const mockDeleteSupplier = vi.fn();
const mockFetchPurchaseOrders = vi.fn();
const mockCreatePurchaseOrder = vi.fn();
const mockCommitPurchaseOrderReceipt = vi.fn();
const mockSaveProduct = vi.fn();

vi.mock('../lib/firebase', () => ({
  db: { __mock: true },
  auth: { currentUser: { uid: 'uid-mgr', displayName: 'Morgan Manager', email: 'mgr@store.test' } },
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
  deleteProduct: vi.fn(),
  saveProduct: (...args: unknown[]) => mockSaveProduct(...args),
  fetchStockAdjustmentsPage: vi.fn().mockResolvedValue({
    adjustments: [],
    lastDoc: null,
    hasMore: false,
    fromOfflineFallback: false,
  }),
  fetchSuppliers: (...args: unknown[]) => mockFetchSuppliers(...args),
  saveSupplier: (...args: unknown[]) => mockSaveSupplier(...args),
  setSupplierActive: (...args: unknown[]) => mockSetSupplierActive(...args),
  deleteSupplier: (...args: unknown[]) => mockDeleteSupplier(...args),
  fetchPurchaseOrders: (...args: unknown[]) => mockFetchPurchaseOrders(...args),
  createPurchaseOrder: (...args: unknown[]) => mockCreatePurchaseOrder(...args),
  commitPurchaseOrderReceipt: (...args: unknown[]) => mockCommitPurchaseOrderReceipt(...args),
  cancelPurchaseOrder: vi.fn(),
  assignVendorBarcodeToProduct: vi.fn(),
  fetchAnalyticsReportRange: vi.fn().mockResolvedValue({
    orders: [],
    shifts: [],
    ordersTruncated: false,
    shiftsTruncated: false,
    fromOfflineFallback: false,
  }),
  fetchOrdersInRange: vi.fn().mockResolvedValue({
    orders: [],
    truncated: false,
    fromOfflineFallback: false,
  }),
}));

vi.mock('@zxing/browser', () => {
  const stop = vi.fn();
  class BrowserMultiFormatReader {
    decodeFromConstraints = vi.fn().mockResolvedValue({ stop });
    decodeFromVideoDevice = vi.fn().mockResolvedValue({ stop });
  }
  return {
    BrowserMultiFormatReader,
    BrowserCodeReader: {
      listVideoInputDevices: vi.fn().mockResolvedValue([]),
      releaseAllStreams: vi.fn(),
    },
  };
});

vi.mock('../lib/scannerAudio', () => ({
  primeScannerAudio: vi.fn(),
  playScanBeep: vi.fn(),
  triggerScanHaptics: vi.fn(),
  isHapticsSupported: vi.fn().mockReturnValue(true),
  loadScannerMuted: vi.fn().mockReturnValue(false),
  saveScannerMuted: vi.fn(),
  loadScannerHapticsEnabled: vi.fn().mockReturnValue(true),
  saveScannerHapticsEnabled: vi.fn(),
}));

const testStore: Store = {
  id: 'store-1',
  ownerId: 'owner-1',
  name: 'Northside Goods',
  address: '101 Main St',
  phone: '555-0199',
  currencySymbol: '$',
  taxRatePercent: 8,
  lowStockDefault: 5,
  receiptFooter: 'Thanks',
  seededStarterCatalog: true,
};

const sampleSuppliers: Supplier[] = [
  {
    id: 'sup-pacific',
    name: 'Pacific Roasters',
    contactName: 'Maya Chen',
    email: 'orders@pacific.test',
    phone: '503-555-0148',
    leadTimeDays: 4,
    paymentTerms: 'Net 30',
    notes: 'Tuesday delivery',
    active: true,
    createdByUid: 'uid-mgr',
  },
];

const sampleProducts: Product[] = [
  {
    id: 'prod-1',
    sku: 'COF-101',
    barcode: '890123456789',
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
    id: 'prod-2',
    sku: 'MUG-202',
    barcode: '',
    name: 'Stoneware Mug',
    category: 'Home',
    priceCents: 2500,
    costCents: 1000,
    stockQty: 2,
    lowStockThreshold: 5,
    trackInventory: true,
    imageUrl: '',
    modifierGroups: [],
    active: true,
  },
];

describe('Supplier Directory, Product Cost Margin, PO Cost Sync & Analytics UI', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockFetchSuppliers.mockResolvedValue({
      suppliers: sampleSuppliers,
      fromOfflineFallback: false,
    });
    mockFetchPurchaseOrders.mockResolvedValue({
      purchaseOrders: [],
      fromOfflineFallback: false,
    });
  });

  it('creates and archives suppliers and launches New PO pre-selected to the supplier', async () => {
    const newSupplier: Supplier = {
      id: 'sup-kiln',
      name: 'Kiln Studio',
      contactName: 'Noah Patel',
      email: 'noah@kiln.test',
      phone: '555-0122',
      leadTimeDays: 7,
      paymentTerms: 'Net 15',
      notes: '',
      active: true,
      createdByUid: 'uid-mgr',
    };
    mockSaveSupplier.mockResolvedValue(newSupplier);
    mockSetSupplierActive.mockResolvedValue(undefined);

    render(
      <InventoryView
        store={testStore}
        products={sampleProducts}
        isOnline={true}
        canManageCatalog={true}
        staffUid="uid-mgr"
        staffName="Morgan Manager"
      />,
    );

    fireEvent.click(screen.getByRole('tab', { name: /Suppliers/i }));
    await waitFor(() => {
      expect(screen.getByText('Pacific Roasters')).toBeInTheDocument();
    });

    // Create a new supplier
    fireEvent.click(screen.getByRole('button', { name: /Add Supplier/i }));
    fireEvent.change(screen.getByLabelText(/Supplier Name/i), {
      target: { value: 'Kiln Studio' },
    });
    fireEvent.change(screen.getByLabelText(/Account Contact/i), {
      target: { value: 'Noah Patel' },
    });
    fireEvent.change(screen.getByLabelText(/Lead Time/i), {
      target: { value: '7' },
    });
    fireEvent.change(screen.getByLabelText(/Payment Terms/i), {
      target: { value: 'Net 15' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Create Supplier' }));

    await waitFor(() => {
      expect(mockSaveSupplier).toHaveBeenCalledWith(
        'store-1',
        null,
        expect.objectContaining({
          name: 'Kiln Studio',
          contactName: 'Noah Patel',
          leadTimeDays: 7,
          paymentTerms: 'Net 15',
          active: true,
        }),
        'uid-mgr',
      );
    });
    expect(screen.getByText('Kiln Studio')).toBeInTheDocument();

    // Archive Kiln Studio
    fireEvent.click(screen.getByLabelText('Archive supplier Kiln Studio'));
    await waitFor(() => {
      expect(mockSetSupplierActive).toHaveBeenCalledWith('store-1', 'sup-kiln', false);
    });

    // Click New PO on Pacific Roasters
    fireEvent.click(screen.getByRole('button', { name: /New PO/i }));
    await waitFor(() => {
      expect(screen.getByRole('dialog', { name: 'New Purchase Order' })).toBeInTheDocument();
    });
    expect(screen.getByLabelText(/Vendor \/ Supplier Name/i)).toHaveValue('Pacific Roasters');

    // Load supplier-filtered low-stock SKUs (should add only prod-1 with cost $9.00)
    fireEvent.click(screen.getByRole('button', { name: /Load Low-Stock SKUs/i }));
    expect(screen.getByLabelText('Unit cost for House Espresso Beans')).toHaveValue(9);
    expect(screen.queryByLabelText('Unit cost for Stoneware Mug')).not.toBeInTheDocument();
    expect(screen.getByText(/Est\. PO Cost: \$63\.00/i)).toBeInTheDocument();

    mockCreatePurchaseOrder.mockResolvedValue({
      id: 'po-created-1',
      poNumber: 'PO-1209-9900',
      supplierId: 'sup-pacific',
      vendorName: 'Pacific Roasters',
      status: 'ordered',
      notes: '',
      items: [
        {
          productId: 'prod-1',
          sku: 'COF-101',
          productName: 'House Espresso Beans',
          orderedQty: 7,
          receivedQty: 0,
          unitCostCents: 900,
        },
      ],
      receivedEvents: [],
      createdByUid: 'uid-mgr',
      createdByName: 'Morgan Manager',
    });

    fireEvent.click(screen.getByRole('button', { name: 'Create Purchase Order' }));
    await waitFor(() => {
      expect(mockCreatePurchaseOrder).toHaveBeenCalledWith(
        'store-1',
        expect.objectContaining({
          supplierId: 'sup-pacific',
          vendorName: 'Pacific Roasters',
          items: [
            expect.objectContaining({
              productId: 'prod-1',
              orderedQty: 7,
              unitCostCents: 900,
            }),
          ],
        }),
      );
    });
  });

  it('previews live gross margin and saves unit cost & default supplier in ProductEditorModal', async () => {
    mockSaveProduct.mockResolvedValue({
      ...sampleProducts[1],
      costCents: 1250,
      defaultSupplierId: 'sup-pacific',
      defaultSupplierName: 'Pacific Roasters',
    });

    render(
      <ProductEditorModal
        storeId="store-1"
        currencySymbol="$"
        defaultLowStock={5}
        product={null}
        existingProducts={sampleProducts}
        suppliers={sampleSuppliers}
        onClose={vi.fn()}
      />,
    );

    fireEvent.change(screen.getByPlaceholderText(/e\.g\. APP-0109/i), {
      target: { value: 'BAG-500' },
    });
    fireEvent.change(screen.getByPlaceholderText(/e\.g\. Raw Selvedge Chore Coat/i), {
      target: { value: 'Canvas Tote' },
    });
    fireEvent.change(screen.getByLabelText(/Unit Price/i), {
      target: { value: '25.00' },
    });
    fireEvent.change(screen.getByLabelText(/Unit Cost/i), {
      target: { value: '12.50' },
    });

    expect(screen.getByTestId('product-margin-preview')).toHaveTextContent(
      'Margin $12.50 · 50.0%',
    );

    fireEvent.change(screen.getByLabelText(/Default Supplier/i), {
      target: { value: 'sup-pacific' },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Create Product' }));
    await waitFor(() => {
      expect(mockSaveProduct).toHaveBeenCalledWith(
        'store-1',
        null,
        expect.objectContaining({
          sku: 'BAG-500',
          priceCents: 2500,
          costCents: 1250,
          defaultSupplierId: 'sup-pacific',
          defaultSupplierName: 'Pacific Roasters',
        }),
        undefined,
      );
    });
  });

  it('allows managers to edit receiving unit cost and sync it to catalog products', async () => {
    const openPo: PurchaseOrder = {
      id: 'po-1',
      poNumber: 'PO-1209-4400',
      supplierId: 'sup-pacific',
      vendorName: 'Pacific Roasters',
      status: 'ordered',
      notes: '',
      items: [
        {
          productId: 'prod-1',
          sku: 'COF-101',
          barcode: '890123456789',
          productName: 'House Espresso Beans',
          orderedQty: 5,
          receivedQty: 0,
          unitCostCents: 900,
        },
      ],
      receivedEvents: [],
      createdByUid: 'uid-mgr',
      createdByName: 'Morgan Manager',
    };

    mockFetchPurchaseOrders.mockResolvedValue({
      purchaseOrders: [openPo],
      fromOfflineFallback: false,
    });
    mockCommitPurchaseOrderReceipt.mockResolvedValue({
      nextStatus: 'partial',
      totalUnitsReceived: 2,
      stockAdjustedCount: 1,
      updatedItems: [
        {
          productId: 'prod-1',
          sku: 'COF-101',
          productName: 'House Espresso Beans',
          orderedQty: 5,
          receivedQty: 2,
          unitCostCents: 1050,
        },
      ],
      receivedEvent: {
        id: 'por_1',
        receivedAtMs: Date.now(),
        staffUid: 'uid-mgr',
        staffName: 'Morgan Manager',
        totalUnitsReceived: 2,
        extraItemsAdded: 0,
        note: '',
      },
    });

    render(
      <InventoryView
        store={testStore}
        products={sampleProducts}
        isOnline={true}
        canManageCatalog={true}
        staffUid="uid-mgr"
        staffName="Morgan Manager"
      />,
    );

    fireEvent.click(screen.getByRole('tab', { name: /Purchase Orders/i }));
    await waitFor(() => {
      expect(screen.getByText('PO-1209-4400')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Receive Shipment/i }));

    fireEvent.change(screen.getByLabelText('Received unit cost for House Espresso Beans'), {
      target: { value: '10.50' },
    });
    fireEvent.change(screen.getByLabelText('Receiving quantity for House Espresso Beans'), {
      target: { value: '2' },
    });

    const syncCheckbox = screen.getByLabelText(/Sync entered unit costs to catalog products/i);
    fireEvent.click(syncCheckbox);

    fireEvent.click(screen.getByRole('button', { name: /Commit Received Stock \(2\)/i }));

    await waitFor(() => {
      expect(mockCommitPurchaseOrderReceipt).toHaveBeenCalledWith(
        'store-1',
        expect.objectContaining({
          syncCatalogCosts: true,
          lines: [
            expect.objectContaining({
              productId: 'prod-1',
              pendingReceiveQty: 2,
              unitCostCents: 1050,
            }),
          ],
        }),
      );
    });
  });

  it('renders Procurement Cost & Gross Margin analytics with COGS, Margin %, PO Spend, and Vendor table', async () => {
    const nowTs = Timestamp.fromDate(new Date());
    const todayOrders: Order[] = [
      {
        id: 'ord-today-1',
        receiptNumber: 'R-900',
        shiftId: 'sh-1',
        cashierUid: 'uid-mgr',
        cashierName: 'Morgan Manager',
        status: 'completed',
        items: [
          {
            productId: 'prod-1',
            sku: 'COF-101',
            name: 'House Espresso Beans',
            qty: 3,
            unitPriceCents: 2000,
            selectedModifiers: [],
            note: '',
            lineTotalCents: 6000,
          },
        ],
        subtotalCents: 6000,
        discountType: 'none',
        discountValue: 0,
        discountCents: 0,
        taxRatePercent: 8,
        taxCents: 480,
        tipCents: 0,
        totalCents: 6480,
        paymentMethod: 'card',
        cashTenderedCents: 0,
        cardPaidCents: 6480,
        changeDueCents: 0,
        orderNote: '',
        createdAt: nowTs,
      },
    ];

    const analyticsPos: PurchaseOrder[] = [
      {
        id: 'po-a1',
        poNumber: 'PO-10',
        supplierId: 'sup-pacific',
        vendorName: 'Pacific Roasters',
        status: 'partial',
        notes: '',
        items: [
          {
            productId: 'prod-1',
            sku: 'COF-101',
            productName: 'House Espresso Beans',
            orderedQty: 10,
            receivedQty: 6,
            unitCostCents: 900,
          },
        ],
        receivedEvents: [],
        createdByUid: 'uid-mgr',
        createdByName: 'Morgan Manager',
        createdAt: nowTs,
      },
    ];

    mockFetchPurchaseOrders.mockResolvedValue({
      purchaseOrders: analyticsPos,
      fromOfflineFallback: false,
    });

    render(
      <AnalyticsShiftsView
        store={testStore}
        products={sampleProducts}
        orders={todayOrders}
        shifts={[]}
        activeShift={null}
        onOpenShiftModal={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId('po-analytics-received-spend')).toHaveTextContent('$54.00');
    });

    expect(screen.getByTestId('po-analytics-cogs')).toHaveTextContent('$27.00');
    expect(screen.getByTestId('po-analytics-gross-profit')).toHaveTextContent('$33.00');
    expect(screen.getByTestId('po-analytics-margin-pct')).toHaveTextContent('55.0%');
    expect(screen.getByTestId('po-analytics-open-commitment')).toHaveTextContent('$36.00');
    expect(screen.getByTestId('po-vendor-row-sup:sup-pacific')).toHaveTextContent(
      'Pacific Roasters',
    );
    expect(screen.getByTestId('supplier-spend-margin-chart')).toBeInTheDocument();
    expect(screen.getByTestId('supplier-chart-row-sup:sup-pacific')).toHaveTextContent('$90.00');
    expect(screen.getByTestId('supplier-chart-row-sup:sup-pacific')).toHaveTextContent('55.0%');
    expect(screen.getByTestId('supplier-comparison-readout')).toHaveTextContent(
      'Spend $90.00 ($54.00 rcvd + $36.00 open)',
    );
  });

  it('compares PO-backed and SKU-only suppliers, switches sort order, updates readout on click, and handles empty state', async () => {
    const nowTs = Timestamp.fromDate(new Date());
    const multiSuppliers: Supplier[] = [
      ...sampleSuppliers,
      {
        id: 'sup-kiln',
        name: 'Kiln Studio',
        contactName: 'Noah Patel',
        email: 'noah@kiln.test',
        phone: '555-0122',
        leadTimeDays: 7,
        paymentTerms: 'Net 15',
        notes: '',
        active: true,
        createdByUid: 'uid-mgr',
      },
      {
        id: 'sup-unused',
        name: 'Inactive Roster Vendor',
        contactName: 'Idle',
        email: 'idle@vendor.test',
        phone: '555-0199',
        leadTimeDays: 2,
        paymentTerms: 'Net 30',
        notes: '',
        active: true,
        createdByUid: 'uid-mgr',
      },
    ];

    const multiProducts: Product[] = [
      sampleProducts[0],
      {
        ...sampleProducts[1],
        defaultSupplierId: 'sup-kiln',
        defaultSupplierName: 'Kiln Studio',
      },
    ];

    const multiOrders: Order[] = [
      {
        id: 'ord-multi-1',
        receiptNumber: 'R-910',
        shiftId: 'sh-1',
        cashierUid: 'uid-mgr',
        cashierName: 'Morgan Manager',
        status: 'completed',
        items: [
          {
            productId: 'prod-1',
            sku: 'COF-101',
            name: 'House Espresso Beans',
            qty: 2,
            unitPriceCents: 2000,
            selectedModifiers: [],
            note: '',
            lineTotalCents: 4000,
          },
          {
            productId: 'prod-2',
            sku: 'MUG-202',
            name: 'Stoneware Mug',
            qty: 1,
            unitPriceCents: 2500,
            selectedModifiers: [],
            note: '',
            lineTotalCents: 2500,
          },
        ],
        subtotalCents: 6500,
        discountType: 'none',
        discountValue: 0,
        discountCents: 0,
        taxRatePercent: 8,
        taxCents: 520,
        tipCents: 0,
        totalCents: 7020,
        paymentMethod: 'card',
        cashTenderedCents: 0,
        cardPaidCents: 7020,
        changeDueCents: 0,
        orderNote: '',
        createdAt: nowTs,
      },
    ];

    mockFetchSuppliers.mockResolvedValue({
      suppliers: multiSuppliers,
      fromOfflineFallback: false,
    });
    mockFetchPurchaseOrders.mockResolvedValue({
      purchaseOrders: [
        {
          id: 'po-m1',
          poNumber: 'PO-20',
          supplierId: 'sup-pacific',
          vendorName: 'Pacific Roasters',
          status: 'received',
          notes: '',
          items: [
            {
              productId: 'prod-1',
              sku: 'COF-101',
              productName: 'House Espresso Beans',
              orderedQty: 5,
              receivedQty: 5,
              unitCostCents: 900,
            },
          ],
          receivedEvents: [],
          createdByUid: 'uid-mgr',
          createdByName: 'Morgan Manager',
          createdAt: nowTs,
        },
      ],
      fromOfflineFallback: false,
    });

    const { unmount } = render(
      <AnalyticsShiftsView
        store={testStore}
        products={multiProducts}
        orders={multiOrders}
        shifts={[]}
        activeShift={null}
        onOpenShiftModal={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId('supplier-chart-row-sup:sup-pacific')).toHaveTextContent('$45.00');
    });

    // Kiln Studio has 0 POs but has an assigned SKU with 60.0% realized margin
    expect(screen.getByTestId('supplier-chart-row-sup:sup-kiln')).toHaveTextContent('60.0%');
    // Unrelated supplier with neither POs nor SKUs is omitted
    expect(screen.queryByText('Inactive Roster Vendor')).not.toBeInTheDocument();

    // Sort by Highest margin moves Kiln Studio (60.0%) ahead of Pacific Roasters (55.0%)
    fireEvent.click(screen.getByRole('button', { name: 'Highest margin' }));
    const chartRows = screen.getAllByTestId(/supplier-chart-row-/);
    expect(chartRows[0]).toHaveAttribute('data-testid', 'supplier-chart-row-sup:sup-kiln');
    expect(chartRows[1]).toHaveAttribute('data-testid', 'supplier-chart-row-sup:sup-pacific');

    // Clicking Pacific Roasters updates the interactive readout strip
    fireEvent.click(screen.getByTestId('supplier-chart-row-sup:sup-pacific'));
    expect(screen.getByTestId('supplier-comparison-readout')).toHaveTextContent('Pacific Roasters');
    expect(screen.getByTestId('supplier-comparison-readout')).toHaveTextContent('Profit $22.00 (55.0%, 2 units)');

    unmount();

    // Empty state when no POs and no supplier-assigned SKUs exist
    mockFetchSuppliers.mockResolvedValue({ suppliers: [], fromOfflineFallback: false });
    mockFetchPurchaseOrders.mockResolvedValue({ purchaseOrders: [], fromOfflineFallback: false });

    render(
      <AnalyticsShiftsView
        store={testStore}
        products={[sampleProducts[1]]}
        orders={[]}
        shifts={[]}
        activeShift={null}
        onOpenShiftModal={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(
        screen.getByText('No supplier spend or assigned SKUs to compare yet'),
      ).toBeInTheDocument();
    });
  });
});
