// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { InventoryView } from '../components/InventoryView';
import { BarcodeLabelModal } from '../components/BarcodeLabelModal';
import { LabelPreset, Product, PurchaseOrder, Store } from '../types/pos';

const mockSaveProduct = vi.fn();
const mockFetchPurchaseOrders = vi.fn();
const mockCreatePurchaseOrder = vi.fn();
const mockCommitPurchaseOrderReceipt = vi.fn();
const mockCancelPurchaseOrder = vi.fn();
const mockAssignVendorBarcodeToProduct = vi.fn();

const mockFetchLabelPresets = vi.fn();
const mockCreateLabelPreset = vi.fn();
const mockOverwriteLabelPreset = vi.fn();
const mockRenameLabelPreset = vi.fn();
const mockDeleteLabelPreset = vi.fn();

vi.mock('../services/labelPresetService', () => ({
  fetchLabelPresets: (...args: unknown[]) => mockFetchLabelPresets(...args),
  createLabelPreset: (...args: unknown[]) => mockCreateLabelPreset(...args),
  overwriteLabelPreset: (...args: unknown[]) => mockOverwriteLabelPreset(...args),
  renameLabelPreset: (...args: unknown[]) => mockRenameLabelPreset(...args),
  deleteLabelPreset: (...args: unknown[]) => mockDeleteLabelPreset(...args),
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
    mockFetchLabelPresets.mockResolvedValue({
      presets: [],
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
    expect(screen.queryByTestId('inventory-quick-print-toggle')).not.toBeInTheDocument();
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

  it('allows managers to customize sticker price, compare-at, tag note, and thermal size presets while restricting cashiers', () => {
    window.localStorage.clear();

    const { unmount } = render(
      <BarcodeLabelModal
        store={testStore}
        products={sampleProducts}
        initialSelectedCounts={{ 'prod-1': 1 }}
        canCustomizePricing={true}
        onClose={vi.fn()}
      />,
    );

    expect(
      screen.getByRole('heading', { name: /Thermal Barcode & Custom Pricing Label Studio/i }),
    ).toBeInTheDocument();

    // Switch to thermal layout and pick 3" x 2" die-cut size
    fireEvent.click(screen.getByRole('button', { name: /Thermal Roll Label/i }));
    fireEvent.click(screen.getByRole('button', { name: /3" × 2"/i }));
    expect(screen.getByTestId('barcode-label-preview')).toHaveAttribute('data-thermal-size', '3x2');

    // Open per-SKU custom pricing editor and enter custom promo price, compare-at, and tag note
    fireEvent.click(
      screen.getByRole('button', { name: /Customize label pricing for House Espresso Beans/i }),
    );
    fireEvent.change(screen.getByLabelText('Sticker price for House Espresso Beans'), {
      target: { value: '14.99' },
    });
    fireEvent.change(screen.getByLabelText('Compare-at price for House Espresso Beans'), {
      target: { value: '18.50' },
    });
    fireEvent.change(screen.getByLabelText('Tag note for House Espresso Beans'), {
      target: { value: 'CLEARANCE' },
    });

    const sticker = screen.getByTestId('printable-barcode-label');
    expect(sticker).toHaveTextContent('$14.99');
    expect(sticker).toHaveTextContent('$18.50');
    expect(sticker).toHaveTextContent('CLEARANCE');

    // Match On-Hand Stock queues House Espresso Beans (3) + Stoneware Mug (8) = 11 labels
    fireEvent.click(screen.getByRole('button', { name: /Match On-Hand Stock/i }));
    expect(screen.getAllByTestId('printable-barcode-label')).toHaveLength(11);

    // Resetting item pricing restores catalog price ($18.50)
    fireEvent.click(
      screen.getByRole('button', { name: /Reset label pricing for House Espresso Beans/i }),
    );
    expect(screen.getAllByTestId('printable-barcode-label')[0]).not.toHaveTextContent('CLEARANCE');

    unmount();

    // Cashier cannot access custom pricing overrides or Match On-Hand Stock
    render(
      <BarcodeLabelModal
        store={testStore}
        products={sampleProducts}
        initialSelectedCounts={{ 'prod-1': 1 }}
        canCustomizePricing={false}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByTestId('label-cashier-restriction-note')).toBeInTheDocument();
    expect(screen.queryByTestId('label-preset-manager')).not.toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: /Customize label pricing/i }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Match On-Hand Stock/i })).not.toBeInTheDocument();
    expect(screen.getByTestId('printable-barcode-label')).toHaveTextContent('$18.50');
  });

  it('lets managers quick-load, save new, overwrite, rename, and delete shared thermal label presets', async () => {
    window.localStorage.clear();

    const storedPreset: LabelPreset = {
      id: 'preset-clearance',
      name: 'Clearance 3x2',
      layout: 'thermal',
      thermalSize: '3x2',
      fields: {
        showTitle: true,
        showPrice: true,
        showCompareAt: true,
        showTagNote: true,
        showStoreName: true,
        showSku: true,
        priceEmphasis: 'bold',
      },
      skuOverrides: [
        {
          productId: 'prod-1',
          customPriceCents: 1399,
          compareAtCents: 1850,
          tagNote: 'FLASH',
        },
      ],
      createdByUid: 'uid-mgr',
      updatedByUid: 'uid-mgr',
    };

    mockFetchLabelPresets.mockResolvedValue({
      presets: [storedPreset],
      fromOfflineFallback: false,
    });
    mockCreateLabelPreset.mockResolvedValue({
      id: 'preset-new-2',
      name: 'Holiday 2x1',
      layout: 'thermal',
      thermalSize: '2x1',
      fields: storedPreset.fields,
      skuOverrides: storedPreset.skuOverrides,
      createdByUid: 'uid-mgr',
      updatedByUid: 'uid-mgr',
    });
    mockOverwriteLabelPreset.mockResolvedValue({
      layout: 'thermal',
      thermalSize: '2x1',
      fields: storedPreset.fields,
      skuOverrides: storedPreset.skuOverrides,
      updatedByUid: 'uid-mgr',
      updatedAt: null,
    });
    mockRenameLabelPreset.mockResolvedValue({
      name: 'Winter 2x1',
      updatedByUid: 'uid-mgr',
      updatedAt: null,
    });
    mockDeleteLabelPreset.mockResolvedValue(undefined);

    render(
      <BarcodeLabelModal
        store={testStore}
        products={sampleProducts}
        canCustomizePricing={true}
        onClose={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(mockFetchLabelPresets).toHaveBeenCalledWith('store-1');
    });

    const select = screen.getByLabelText('Saved label template preset');
    expect(select).toHaveTextContent('Clearance 3x2');

    // Quick-load saved preset (also auto-queues 1 sticker since queue was empty)
    fireEvent.change(select, { target: { value: 'preset-clearance' } });
    expect(screen.getByTestId('barcode-label-preview')).toHaveAttribute('data-layout', 'thermal');
    expect(screen.getByTestId('barcode-label-preview')).toHaveAttribute('data-thermal-size', '3x2');
    const loadedSticker = screen.getByTestId('printable-barcode-label');
    expect(loadedSticker).toHaveTextContent('$13.99');
    expect(loadedSticker).toHaveTextContent('$18.50');
    expect(loadedSticker).toHaveTextContent('FLASH');
    expect(loadedSticker).toHaveTextContent('Northside Goods');

    // Change thermal size -> triggers Unsaved edits and enables Overwrite
    fireEvent.click(screen.getByRole('button', { name: /2" × 1"/i }));
    expect(screen.getByTestId('label-preset-unsaved-indicator')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Overwrite/i }));
    await waitFor(() => {
      expect(mockOverwriteLabelPreset).toHaveBeenCalledWith(
        'store-1',
        'preset-clearance',
        expect.objectContaining({
          layout: 'thermal',
          thermalSize: '2x1',
          skuOverrides: storedPreset.skuOverrides,
        }),
      );
    });
    expect(screen.queryByTestId('label-preset-unsaved-indicator')).not.toBeInTheDocument();

    // Save New preset
    fireEvent.click(screen.getByRole('button', { name: /Save New/i }));
    fireEvent.change(screen.getByLabelText('New preset name'), {
      target: { value: 'Holiday 2x1' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(mockCreateLabelPreset).toHaveBeenCalledWith(
        'store-1',
        expect.objectContaining({
          name: 'Holiday 2x1',
          layout: 'thermal',
          thermalSize: '2x1',
        }),
      );
    });

    // Rename selected preset
    fireEvent.click(screen.getByRole('button', { name: /Rename preset Holiday 2x1/i }));
    fireEvent.change(screen.getByLabelText('Rename preset name'), {
      target: { value: 'Winter 2x1' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => {
      expect(mockRenameLabelPreset).toHaveBeenCalledWith(
        'store-1',
        'preset-new-2',
        'Winter 2x1',
      );
    });
    expect(screen.getByLabelText('Saved label template preset')).toHaveTextContent('Winter 2x1');

    // Delete active preset via inline confirmation
    fireEvent.click(screen.getByRole('button', { name: /Delete preset Winter 2x1/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Delete' }));

    await waitFor(() => {
      expect(mockDeleteLabelPreset).toHaveBeenCalledWith('store-1', 'preset-new-2');
    });
    expect(screen.getByLabelText('Saved label template preset')).not.toHaveTextContent('Winter 2x1');
  });

  it('auto-opens thermal Print Labels when quick-print is toggled on for new and updated products', async () => {
    window.localStorage.clear();
    window.localStorage.setItem(
      'counterline_label_studio_prefs_v1',
      JSON.stringify({ layout: 'grid', thermalSize: '2.25x1.25' }),
    );

    const createdCarafe: Product = {
      id: 'prod-new-carafe',
      sku: 'CAR-900',
      barcode: '777888999000',
      vendorBarcodes: [],
      name: 'Pour Over Carafe',
      category: 'Coffee',
      priceCents: 3400,
      stockQty: 4,
      lowStockThreshold: 2,
      trackInventory: true,
      imageUrl: '',
      modifierGroups: [],
      active: true,
    };

    const updatedMug: Product = {
      ...sampleProducts[1],
      priceCents: 2400,
    };

    mockSaveProduct
      .mockResolvedValueOnce(createdCarafe)
      .mockResolvedValueOnce(updatedMug);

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

    // Enable Quick-Print from Inventory Catalog toolbar
    const toolbarToggle = screen.getByTestId('inventory-quick-print-toggle');
    expect(toolbarToggle).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(toolbarToggle);
    expect(toolbarToggle).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByTestId('inventory-quick-print-copy-mode')).toBeInTheDocument();

    // Create a brand-new product: synced toggle auto-opens thermal studio with 1 sticker
    fireEvent.click(screen.getByRole('button', { name: /Add Product/i }));
    expect(screen.getByTestId('editor-quick-print-toggle')).toHaveAttribute('aria-checked', 'true');

    fireEvent.change(screen.getByPlaceholderText('e.g. APP-0109'), {
      target: { value: 'CAR-900' },
    });
    fireEvent.change(screen.getByPlaceholderText('UPC / EAN / QR...'), {
      target: { value: '777888999000' },
    });
    fireEvent.change(screen.getByPlaceholderText('e.g. Raw Selvedge Chore Coat'), {
      target: { value: 'Pour Over Carafe' },
    });
    fireEvent.change(screen.getByLabelText(/Unit Price/i), {
      target: { value: '34.00' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Create & Review Label/i }));

    await waitFor(() => {
      expect(screen.getByTestId('barcode-label-preview')).toHaveAttribute('data-layout', 'thermal');
    });
    const newStickers = screen.getAllByTestId('printable-barcode-label');
    expect(newStickers).toHaveLength(1);
    expect(newStickers[0]).toHaveTextContent('Pour Over Carafe');
    expect(newStickers[0]).toHaveTextContent('$34.00');

    // Saved standalone grid layout preference was preserved while quick-print forced thermal
    const storedStudioPrefs = JSON.parse(
      window.localStorage.getItem('counterline_label_studio_prefs_v1') || '{}',
    );
    expect(storedStudioPrefs.layout).toBe('grid');

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));

    // Edit an existing product, switch copy mode to Match Stock inside editor, and save
    const editButtons = screen.getAllByLabelText('Edit product');
    fireEvent.click(editButtons[1]);
    fireEvent.click(
      within(screen.getByTestId('editor-quick-print-copy-mode')).getByRole('button', {
        name: 'Match Stock',
      }),
    );
    expect(
      within(screen.getByTestId('inventory-quick-print-copy-mode')).getByRole('button', {
        name: 'Match Stock',
      }),
    ).toHaveAttribute('aria-pressed', 'true');
    fireEvent.change(screen.getByLabelText(/Unit Price/i), {
      target: { value: '24.00' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Save & Review Label/i }));

    await waitFor(() => {
      expect(screen.getByTestId('barcode-label-preview')).toHaveAttribute('data-layout', 'thermal');
    });
    const updatedStickers = screen.getAllByTestId('printable-barcode-label');
    expect(updatedStickers).toHaveLength(8);
    expect(updatedStickers[0]).toHaveTextContent('Stoneware Mug');
    expect(updatedStickers[0]).toHaveTextContent('$24.00');
  });

  it('simulates barcode lookup, HID wedge bursts, and instant thermal label printing in Inventory', async () => {
    window.localStorage.clear();
    window.localStorage.setItem(
      'counterline_label_studio_prefs_v1',
      JSON.stringify({ layout: 'grid', thermalSize: '2.25x1.25' }),
    );

    const { rerender } = render(
      <InventoryView
        store={testStore}
        products={sampleProducts}
        isOnline={true}
        canManageCatalog={false}
        staffUid="uid-cashier"
        staffName="Casey Cashier"
      />,
    );

    // Cashiers can open Scan Simulator for stock lookup and label verification, without catalog edit buttons
    fireEvent.click(screen.getByTestId('inventory-scan-simulator-btn'));
    expect(screen.getByRole('dialog', { name: 'Barcode Scan Simulator' })).toBeInTheDocument();

    // Scan vendor alias manually in Stock Lookup mode
    fireEvent.change(screen.getByTestId('scan-simulator-input'), {
      target: { value: 'VND-ROAST-99' },
    });
    fireEvent.click(screen.getByTestId('scan-simulator-submit'));

    const lookupResult = screen.getByTestId('scan-simulator-result');
    expect(lookupResult).toHaveTextContent('House Espresso Beans');
    expect(lookupResult).toHaveTextContent('Vendor Alias');
    expect(lookupResult).toHaveTextContent('Low Stock');
    expect(lookupResult).toHaveTextContent('3 on hand');
    expect(screen.queryByTestId('sim-result-edit-product')).not.toBeInTheDocument();

    // Unknown code hides manager creation button for cashiers
    fireEvent.click(screen.getByTestId('scan-simulator-test-unknown'));
    expect(screen.getByTestId('scan-simulator-result')).toHaveTextContent('Barcode Not Found');
    expect(screen.queryByTestId('sim-result-create-with-code')).not.toBeInTheDocument();

    fireEvent.click(screen.getByLabelText('Close scan simulator'));

    // Re-render as Manager to test unknown-code product creation, HID burst, and Instant Thermal Print
    rerender(
      <InventoryView
        store={testStore}
        products={sampleProducts}
        isOnline={true}
        canManageCatalog={true}
        staffUid="uid-mgr"
        staffName="Morgan Manager"
      />,
    );

    fireEvent.click(screen.getByTestId('inventory-scan-simulator-btn'));

    // Unknown code offers manager shortcut to prefill new product barcode
    fireEvent.click(screen.getByTestId('scan-simulator-test-unknown'));
    fireEvent.click(screen.getByTestId('sim-result-create-with-code'));
    expect(screen.getByPlaceholderText('UPC / EAN / QR...')).toHaveValue('UNKNOWN-999001');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    // Re-open simulator, switch to Instant Thermal Print + Match Stock, and run HID wedge burst on Stoneware Mug (stockQty = 8)
    fireEvent.click(screen.getByTestId('inventory-scan-simulator-btn'));
    fireEvent.click(screen.getByTestId('sim-mode-instant-print'));
    fireEvent.click(
      within(screen.getByTestId('sim-copy-mode')).getByRole('button', { name: 'Match Stock' }),
    );
    fireEvent.click(screen.getByTestId('sim-pick-hid-prod-2'));

    await waitFor(
      () => {
        expect(screen.getByTestId('barcode-label-preview')).toHaveAttribute(
          'data-layout',
          'thermal',
        );
      },
      { timeout: 2500 },
    );

    const thermalStickers = screen.getAllByTestId('printable-barcode-label');
    expect(thermalStickers).toHaveLength(8);
    expect(thermalStickers[0]).toHaveTextContent('Stoneware Mug');
    expect(thermalStickers[0]).toHaveTextContent('MUG-202');

    // Verify standalone grid layout preference was preserved
    const storedStudioPrefs = JSON.parse(
      window.localStorage.getItem('counterline_label_studio_prefs_v1') || '{}',
    );
    expect(storedStudioPrefs.layout).toBe('grid');
  });
});
