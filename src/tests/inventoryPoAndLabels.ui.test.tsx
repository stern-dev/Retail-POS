// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { InventoryView } from '../components/InventoryView';
import { BarcodeLabelModal } from '../components/BarcodeLabelModal';
import { Product, PurchaseOrder, Store } from '../types/pos';

const mockFetchPurchaseOrders = vi.fn();
const mockCreatePurchaseOrder = vi.fn();
const mockCommitPurchaseOrderReceipt = vi.fn();
const mockCancelPurchaseOrder = vi.fn();
const mockAssignVendorBarcodeToProduct = vi.fn();

vi.mock('../services/posService', () => ({
  adjustProductStock: vi.fn(),
  deleteProduct: vi.fn(),
  saveProduct: vi.fn(),
  fetchStockAdjustmentsPage: vi.fn().mockResolvedValue({
    adjustments: [],
    lastDoc: null,
    hasMore: false,
    fromOfflineFallback: false,
  }),
  fetchSuppliers: vi.fn().mockResolvedValue({ suppliers: [], fromOfflineFallback: false }),
  fetchPurchaseOrders: (...args: unknown[]) => mockFetchPurchaseOrders(...args),
  createPurchaseOrder: (...args: unknown[]) => mockCreatePurchaseOrder(...args),
  commitPurchaseOrderReceipt: (...args: unknown[]) => mockCommitPurchaseOrderReceipt(...args),
  cancelPurchaseOrder: (...args: unknown[]) => mockCancelPurchaseOrder(...args),
  assignVendorBarcodeToProduct: (...args: unknown[]) => mockAssignVendorBarcodeToProduct(...args),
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
      mediaStreamIsTorchCompatibleTrack: vi.fn().mockReturnValue(false),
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

const sampleProducts: Product[] = [
  {
    id: 'prod-1',
    sku: 'COF-101',
    barcode: '890123456789',
    vendorBarcodes: ['VND-ROAST-99'],
    name: 'House Espresso Beans',
    category: 'Coffee',
    priceCents: 1850,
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
    priceCents: 2200,
    stockQty: 8,
    lowStockThreshold: 4,
    trackInventory: true,
    imageUrl: '',
    modifierGroups: [],
    active: true,
  },
];

const openPo: PurchaseOrder = {
  id: 'po-open-1',
  poNumber: 'PO-1209-4400',
  vendorName: 'Pacific Roasters',
  status: 'ordered',
  notes: 'Thursday crate',
  items: [
    {
      productId: 'prod-1',
      sku: 'COF-101',
      barcode: '890123456789',
      productName: 'House Espresso Beans',
      orderedQty: 6,
      receivedQty: 0,
    },
  ],
  receivedEvents: [],
  createdByUid: 'uid-cashier',
  createdByName: 'Casey Cashier',
};

describe('Purchase Orders, Barcode Receiving, Role Access & Barcode Labels', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockFetchPurchaseOrders.mockResolvedValue({
      purchaseOrders: [openPo],
      fromOfflineFallback: false,
    });
  });

  it('grants cashiers access to Purchase Orders and Print Labels while hiding manager catalog mutations', async () => {
    render(
      <InventoryView
        store={testStore}
        products={sampleProducts}
        isOnline={true}
        canManageCatalog={false}
        staffUid="uid-cashier"
        staffName="Casey Cashier"
      />,
    );

    expect(screen.getByRole('button', { name: /Print Labels/i })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Purchase Orders/i })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Add Product/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Bulk Import/i })).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Delete product')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('tab', { name: /Purchase Orders/i }));
    await waitFor(() => {
      expect(screen.getByText('PO-1209-4400')).toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: /New Purchase Order/i })).toBeInTheDocument();
  });

  it('creates a new Purchase Order through PurchaseOrderModal', async () => {
    const createdPo: PurchaseOrder = {
      ...openPo,
      id: 'po-new-2',
      poNumber: 'PO-1209-7788',
      vendorName: 'Kiln Ceramics Supply',
    };
    mockCreatePurchaseOrder.mockResolvedValue(createdPo);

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

    fireEvent.click(screen.getByRole('button', { name: /New Purchase Order/i }));
    fireEvent.change(screen.getByLabelText(/Vendor \/ Supplier Name/i), {
      target: { value: 'Kiln Ceramics Supply' },
    });
    fireEvent.click(screen.getByLabelText('Add Stoneware Mug to purchase order'));
    fireEvent.click(screen.getByRole('button', { name: 'Create Purchase Order' }));

    await waitFor(() => {
      expect(mockCreatePurchaseOrder).toHaveBeenCalledWith(
        'store-1',
        expect.objectContaining({
          vendorName: 'Kiln Ceramics Supply',
          items: [
            expect.objectContaining({
              productId: 'prod-2',
              sku: 'MUG-202',
              orderedQty: 5,
            }),
          ],
        }),
      );
    });
    expect(screen.getByText('PO-1209-7788')).toBeInTheDocument();
  });

  it('receives via vendor barcode, adds unexpected catalog item, pulses workspace, and commits atomically', async () => {
    mockCommitPurchaseOrderReceipt.mockResolvedValue({
      nextStatus: 'received',
      totalUnitsReceived: 2,
      stockAdjustedCount: 2,
      updatedItems: [
        {
          productId: 'prod-1',
          sku: 'COF-101',
          productName: 'House Espresso Beans',
          orderedQty: 6,
          receivedQty: 1,
        },
        {
          productId: 'prod-2',
          sku: 'MUG-202',
          productName: 'Stoneware Mug',
          orderedQty: 0,
          receivedQty: 1,
          isExtra: true,
        },
      ],
      receivedEvent: {
        id: 'por_1',
        receivedAtMs: Date.now(),
        staffUid: 'uid-cashier',
        staffName: 'Casey Cashier',
        totalUnitsReceived: 2,
        extraItemsAdded: 1,
        note: 'Box intact',
      },
    });

    render(
      <InventoryView
        store={testStore}
        products={sampleProducts}
        isOnline={true}
        canManageCatalog={false}
        staffUid="uid-cashier"
        staffName="Casey Cashier"
      />,
    );

    fireEvent.click(screen.getByRole('tab', { name: /Purchase Orders/i }));
    await waitFor(() => {
      expect(screen.getByText('PO-1209-4400')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /Receive Shipment/i }));

    // Scan mapped vendor barcode for PO line item
    const scanInput = screen.getByTestId('po-receive-manual-input');
    fireEvent.change(scanInput, { target: { value: 'VND-ROAST-99' } });
    fireEvent.click(screen.getByRole('button', { name: 'Scan Item' }));

    expect(screen.getByTestId('po-scan-matched-banner')).toHaveTextContent('House Espresso Beans (+1)');
    expect(await screen.findByTestId('po-receive-pulse-ring')).toBeInTheDocument();

    // Scan unexpected SKU not on PO (Stoneware Mug via SKU fallback)
    fireEvent.change(scanInput, { target: { value: 'MUG-202' } });
    fireEvent.click(screen.getByRole('button', { name: 'Scan Item' }));

    expect(screen.getByTestId('po-unexpected-item-prompt')).toHaveTextContent('Stoneware Mug');
    fireEvent.click(screen.getByRole('button', { name: /Add Extra Item/i }));

    fireEvent.change(screen.getByLabelText('Receiving note'), {
      target: { value: 'Box intact' },
    });

    fireEvent.click(screen.getByRole('button', { name: /Commit Received Stock \(2\)/i }));

    await waitFor(() => {
      expect(mockCommitPurchaseOrderReceipt).toHaveBeenCalledWith(
        'store-1',
        expect.objectContaining({
          po: expect.objectContaining({ id: 'po-open-1' }),
          staffUid: 'uid-cashier',
          note: 'Box intact',
          lines: expect.arrayContaining([
            expect.objectContaining({ productId: 'prod-1', pendingReceiveQty: 1 }),
            expect.objectContaining({ productId: 'prod-2', pendingReceiveQty: 1, isExtra: true }),
          ]),
        }),
      );
    });

    expect(screen.getByTestId('po-commit-success')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Print Labels for Received Items/i })).toBeInTheDocument();
  });

  it('renders Code 128B labels with SKU fallback and switches between Grid Sheet and Thermal layouts', () => {
    const printSpy = vi.spyOn(window, 'print').mockImplementation(() => {});

    render(
      <BarcodeLabelModal
        store={testStore}
        products={sampleProducts}
        initialSelectedCounts={{ 'prod-2': 2 }}
        onClose={vi.fn()}
      />,
    );

    const preview = screen.getByTestId('barcode-label-preview');
    expect(preview).toHaveAttribute('data-layout', 'grid');
    expect(screen.getAllByTestId('printable-barcode-label')).toHaveLength(2);
    expect(screen.getAllByRole('img', { name: 'Barcode MUG-202' })).toHaveLength(2);

    fireEvent.click(screen.getByRole('button', { name: /Thermal Roll Label/i }));
    expect(screen.getByTestId('barcode-label-preview')).toHaveAttribute('data-layout', 'thermal');

    fireEvent.click(screen.getByRole('button', { name: /Print Labels \(2\)/i }));
    expect(printSpy).toHaveBeenCalledTimes(1);
    printSpy.mockRestore();
  });
});
