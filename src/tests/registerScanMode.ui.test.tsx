// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RegisterView } from '../components/RegisterView';
import { ProductEditorModal } from '../components/ProductEditorModal';
import { resetScannerAudioForTests } from '../lib/scannerAudio';
import { assignVendorBarcodeToProduct, saveProduct } from '../services/posService';
import { Product, Shift, Store } from '../types/pos';

let latestCameraDecodeCallback:
  | ((result: { getText: () => string } | undefined) => void)
  | null = null;

vi.mock('@zxing/browser', () => {
  const stop = vi.fn();
  class MockBrowserMultiFormatReader {
    decodeFromConstraints = vi.fn(
      async (
        _constraints: unknown,
        _video: unknown,
        callback: (result: { getText: () => string } | undefined) => void,
      ) => {
        latestCameraDecodeCallback = callback;
        return { stop };
      },
    );
    decodeFromVideoDevice = vi.fn(
      async (
        _deviceId: string,
        _video: unknown,
        callback: (result: { getText: () => string } | undefined) => void,
      ) => {
        latestCameraDecodeCallback = callback;
        return { stop };
      },
    );
  }
  return {
    BrowserCodeReader: {
      listVideoInputDevices: vi.fn(async () => []),
      releaseAllStreams: vi.fn(),
      mediaStreamIsTorchCompatibleTrack: vi.fn(() => false),
    },
    BrowserMultiFormatReader: MockBrowserMultiFormatReader,
  };
});

vi.mock('../lib/firebase', () => ({
  db: { __mock: true },
  auth: { currentUser: { uid: 'mgr_1', email: 'manager@store.test' } },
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
  assignVendorBarcodeToProduct: vi.fn(),
  saveProduct: vi.fn(),
  completeCheckoutTransaction: vi.fn(),
  deleteParkedCart: vi.fn(),
  fetchSuppliers: vi.fn().mockResolvedValue({ suppliers: [], fromOfflineFallback: false }),
  isOfflineNetworkError: () => false,
  parkRegisterCart: vi.fn(),
  seedStarterCatalog: vi.fn(),
}));

const mockedAssignVendorBarcode = vi.mocked(assignVendorBarcodeToProduct);
const mockedSaveProduct = vi.mocked(saveProduct);

const sampleStore: Store = {
  id: 'store_1',
  ownerId: 'owner_1',
  name: 'Counterline Flagship',
  address: '100 Main St',
  phone: '555-0100',
  currencySymbol: '$',
  taxRatePercent: 8.5,
  lowStockDefault: 3,
  receiptFooter: 'Thank you!',
  seededStarterCatalog: true,
};

const sampleShift: Shift = {
  id: 'shift_1',
  cashierUid: 'mgr_1',
  cashierName: 'Dana',
  status: 'open',
  openingCashCents: 20000,
  cashSalesCents: 0,
  cardSalesCents: 0,
  refundedCents: 0,
  paidInCents: 0,
  paidOutCents: 0,
  taxCollectedCents: 0,
  tipsCollectedCents: 0,
  orderCount: 0,
  expectedCashCents: 20000,
  countedCashCents: 0,
  varianceCents: 0,
  notes: '',
};

const sampleProducts: Product[] = [
  {
    id: 'prod_apron',
    sku: 'APP-101',
    barcode: '890111222333',
    vendorBarcodes: ['VND-APRON-09'],
    name: 'Selvedge Work Apron',
    category: 'Apparel',
    priceCents: 4800,
    stockQty: 14,
    lowStockThreshold: 3,
    trackInventory: true,
    imageUrl: '',
    modifierGroups: [],
    active: true,
  },
  {
    id: 'prod_candle',
    sku: 'HOM-204',
    barcode: '890999888777',
    vendorBarcodes: [],
    name: 'Cedarwood Soy Candle',
    category: 'Home',
    priceCents: 2800,
    stockQty: 9,
    lowStockThreshold: 2,
    trackInventory: true,
    imageUrl: '',
    modifierGroups: [],
    active: true,
  },
];

describe('RegisterView Scan Mode & Vendor Barcode Mapping', () => {
  let vibrateSpy: ReturnType<typeof vi.fn>;
  let audioCreateOscSpy: ReturnType<typeof vi.fn>;
  let audioResumeSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    resetScannerAudioForTests();
    latestCameraDecodeCallback = null;

    vibrateSpy = vi.fn(() => true);
    audioResumeSpy = vi.fn(async () => {});
    audioCreateOscSpy = vi.fn(() => ({
      type: 'sine',
      frequency: { setValueAtTime: vi.fn() },
      connect: vi.fn(),
      start: vi.fn(),
      stop: vi.fn(),
    }));

    class MockAudioContext {
      state = 'suspended';
      currentTime = 0;
      destination = {};
      resume = audioResumeSpy;
      createOscillator = audioCreateOscSpy;
      createGain = vi.fn(() => ({
        gain: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
        connect: vi.fn(),
      }));
    }

    Object.defineProperty(window, 'AudioContext', {
      configurable: true,
      writable: true,
      value: MockAudioContext,
    });

    Object.defineProperty(navigator, 'vibrate', {
      configurable: true,
      writable: true,
      value: vibrateSpy,
    });

    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: vi.fn(async () => ({ getTracks: () => [] })),
      },
    });
  });

  it('switches to inline Scan Mode, matches a vendor barcode from the camera feed, adds to cart, and triggers green pulse', async () => {
    const user = userEvent.setup();
    render(
      <RegisterView
        store={sampleStore}
        products={sampleProducts}
        customers={[]}
        parkedCarts={[]}
        activeShift={sampleShift}
        cashierUid="mgr_1"
        cashierName="Dana"
        isOnline
        canManageCatalog
        onQueueOfflineOrder={vi.fn()}
        onOpenShiftModal={vi.fn()}
      />,
    );

    await user.click(screen.getByTestId('register-mode-scan'));

    const workspace = screen.getByTestId('register-scan-workspace');
    expect(workspace).toHaveAttribute('data-scan-pulsing', 'false');
    expect(screen.getByText('Current Ticket')).toBeInTheDocument();

    // Simulate camera frame decoding a mapped vendor barcode
    expect(latestCameraDecodeCallback).not.toBeNull();
    act(() => {
      latestCameraDecodeCallback?.({ getText: () => 'VND-APRON-09' });
    });

    expect(workspace).toHaveAttribute('data-scan-pulsing', 'true');
    expect(screen.getByTestId('scan-workspace-pulse-ring')).toBeInTheDocument();

    const matchedCard = screen.getByTestId('scan-workspace-matched-card');
    expect(within(matchedCard).getByText('Selvedge Work Apron')).toBeInTheDocument();
    expect(within(matchedCard).getByText('Vendor Barcode')).toBeInTheDocument();

    // Item appears on Current Ticket beside scan workspace
    expect(screen.getByText('Charge $52.08')).toBeInTheDocument();
  });

  it('prompts managers to map unrecognized vendor barcodes to an existing SKU, persists mapping, adds to cart, and pulses green', async () => {
    const user = userEvent.setup();
    const updatedCandle: Product = {
      ...sampleProducts[1],
      vendorBarcodes: ['SUPPLIER-CANDLE-44'],
    };
    mockedAssignVendorBarcode.mockResolvedValueOnce(updatedCandle);

    render(
      <RegisterView
        store={sampleStore}
        products={sampleProducts}
        customers={[]}
        parkedCarts={[]}
        activeShift={sampleShift}
        cashierUid="mgr_1"
        cashierName="Dana"
        isOnline
        canManageCatalog
        onQueueOfflineOrder={vi.fn()}
        onOpenShiftModal={vi.fn()}
      />,
    );

    await user.click(screen.getByTestId('register-mode-scan'));

    const manualInput = screen.getByTestId('scan-workspace-manual-input');
    await user.type(manualInput, 'SUPPLIER-CANDLE-44{enter}');

    const mapper = screen.getByTestId('unknown-barcode-mapper');
    expect(within(mapper).getByText('Unrecognized Vendor Barcode')).toBeInTheDocument();
    expect(within(mapper).getByText('SUPPLIER-CANDLE-44')).toBeInTheDocument();

    const skuSearch = within(mapper).getByTestId('map-sku-search');
    await user.type(skuSearch, 'HOM-204');

    const candleRow = within(mapper).getByTestId('map-sku-option-prod_candle');
    fireEvent.click(within(candleRow).getByRole('button', { name: /Map & Add/i }));

    expect(await screen.findByTestId('scan-workspace-pulse-ring')).toBeInTheDocument();
    expect(mockedAssignVendorBarcode).toHaveBeenCalledWith({
      storeId: 'store_1',
      product: sampleProducts[1],
      vendorCode: 'SUPPLIER-CANDLE-44',
      allProducts: sampleProducts,
    });

    const workspace = screen.getByTestId('register-scan-workspace');
    expect(workspace).toHaveAttribute('data-scan-pulsing', 'true');
    expect(workspace).toHaveAttribute('data-pulse-nonce', '1');
    expect(screen.getByText('Mapped & Added')).toBeInTheDocument();
    expect(screen.getByText('Charge $30.38')).toBeInTheDocument();
  });

  it('shows read-only mapping guidance for cashiers without Map & Add or Quick-Create buttons', async () => {
    const user = userEvent.setup();
    render(
      <RegisterView
        store={sampleStore}
        products={sampleProducts}
        customers={[]}
        parkedCarts={[]}
        activeShift={sampleShift}
        cashierUid="cashier_2"
        cashierName="Sam"
        isOnline
        canManageCatalog={false}
        onQueueOfflineOrder={vi.fn()}
        onOpenShiftModal={vi.fn()}
      />,
    );

    await user.click(screen.getByTestId('register-mode-scan'));
    await user.type(screen.getByTestId('scan-workspace-manual-input'), 'UNKNOWN-999{enter}');

    const mapper = screen.getByTestId('unknown-barcode-mapper');
    expect(
      within(mapper).getByText(/Ask a store manager or owner to map this vendor barcode/i),
    ).toBeInTheDocument();
    expect(within(mapper).queryByRole('button', { name: /Map & Add/i })).toBeNull();
    expect(within(mapper).queryByRole('button', { name: /Quick-Create SKU/i })).toBeNull();
  });

  it('allows adding and removing multiple vendor barcodes in ProductEditorModal', async () => {
    const user = userEvent.setup();
    mockedSaveProduct.mockResolvedValueOnce({
      ...sampleProducts[0],
      vendorBarcodes: ['VND-APRON-09', 'VND-APRON-ALT'],
    });

    render(
      <ProductEditorModal
        storeId="store_1"
        currencySymbol="$"
        defaultLowStock={3}
        product={sampleProducts[0]}
        existingProducts={sampleProducts}
        onClose={vi.fn()}
      />,
    );

    const vendorInput = screen.getByLabelText(/Vendor Barcodes/i);
    await user.type(vendorInput, 'VND-APRON-ALT{enter}');
    expect(screen.getByText('VND-APRON-ALT')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Remove vendor barcode VND-APRON-09' }));
    expect(screen.queryByText('VND-APRON-09')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Save Changes' }));
    expect(mockedSaveProduct).toHaveBeenCalledWith(
      'store_1',
      'prod_apron',
      expect.objectContaining({
        vendorBarcodes: ['VND-APRON-ALT'],
      }),
      undefined,
    );
  });

  it('plays audio beep and fires navigator.vibrate patterns for success and error scans while allowing independent mute and haptics toggles', async () => {
    const user = userEvent.setup();
    render(
      <RegisterView
        store={sampleStore}
        products={sampleProducts}
        customers={[]}
        parkedCarts={[]}
        activeShift={sampleShift}
        cashierUid="mgr_1"
        cashierName="Dana"
        isOnline
        canManageCatalog
        onQueueOfflineOrder={vi.fn()}
        onOpenShiftModal={vi.fn()}
      />,
    );

    await user.click(screen.getByTestId('register-mode-scan'));
    // AudioContext is primed on entering Scan Mode
    expect(audioResumeSpy).toHaveBeenCalled();

    // 1. Successful scan -> beep + short 45ms pulse
    act(() => {
      latestCameraDecodeCallback?.({ getText: () => 'VND-APRON-09' });
    });
    expect(audioCreateOscSpy).toHaveBeenCalledTimes(1);
    expect(vibrateSpy).toHaveBeenLastCalledWith(45);

    // 2. Unrecognized scan -> error beep + double buzz [70, 50, 70]
    await user.type(screen.getByTestId('scan-workspace-manual-input'), 'NO-MATCH-123{enter}');
    expect(audioCreateOscSpy).toHaveBeenCalledTimes(2);
    expect(vibrateSpy).toHaveBeenLastCalledWith([70, 50, 70]);

    // 3. Mute sound only -> haptics still fires, no additional oscillator created
    await user.click(screen.getByTestId('scan-workspace-sound-toggle'));
    expect(screen.getByTestId('scan-workspace-sound-toggle')).toHaveTextContent('Sound Off');
    await user.type(screen.getByTestId('scan-workspace-manual-input'), 'HOM-204{enter}');
    expect(audioCreateOscSpy).toHaveBeenCalledTimes(2);
    expect(vibrateSpy).toHaveBeenCalledTimes(3);
    expect(vibrateSpy).toHaveBeenLastCalledWith(45);

    // 4. Unmute sound and disable haptics -> beep fires, no additional vibrate
    await user.click(screen.getByTestId('scan-workspace-sound-toggle'));
    await user.click(screen.getByTestId('scan-workspace-haptics-toggle'));
    expect(screen.getByTestId('scan-workspace-haptics-toggle')).toHaveTextContent('Vibrate Off');
    await user.type(screen.getByTestId('scan-workspace-manual-input'), '890111222333{enter}');
    expect(audioCreateOscSpy).toHaveBeenCalledTimes(3);
    expect(vibrateSpy).toHaveBeenCalledTimes(3);
  });
});
