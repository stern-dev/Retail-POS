// @vitest-environment jsdom
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useBarcodeScanner } from '../hooks/useBarcodeScanner';
import { ScannerHubProvider, useScannerHubOptional } from '../context/ScannerHubContext';
import { ExternalScannerHubModal } from '../components/ExternalScannerHubModal';
import { LandingPage } from '../components/LandingPage';
import { PhoneScannerCompanionView } from '../components/PhoneScannerCompanionView';
import { RegisterView } from '../components/RegisterView';
import { InventoryView } from '../components/InventoryView';
import { QuickStocktakeSheet } from '../components/QuickStocktakeSheet';
import { resetScannerAudioForTests } from '../lib/scannerAudio';
import { Product, ScannerSession, Shift, Store } from '../types/pos';
import {
  connectPhoneToScannerSession,
  createScannerSession,
  disconnectPhoneFromScannerSession,
  sendPhoneScanEvent,
  subscribeScannerScans,
  subscribeScannerSession,
} from '../services/scannerSessionService';

vi.mock('@zxing/browser', () => {
  class MockBrowserQRCodeSvgWriter {
    write(content: string, width: number, height: number) {
      const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      svg.setAttribute('data-qr-value', content);
      svg.setAttribute('width', String(width));
      svg.setAttribute('height', String(height));
      return svg;
    }
  }
  class MockBrowserMultiFormatReader {
    decodeFromConstraints = vi.fn(async () => ({ stop: vi.fn(), switchTorch: vi.fn() }));
    decodeFromVideoDevice = vi.fn(async () => ({ stop: vi.fn(), switchTorch: vi.fn() }));
  }
  return {
    BrowserCodeReader: {
      listVideoInputDevices: vi.fn(async () => []),
      releaseAllStreams: vi.fn(),
      mediaStreamIsTorchCompatibleTrack: vi.fn(() => false),
    },
    BrowserMultiFormatReader: MockBrowserMultiFormatReader,
    BrowserQRCodeSvgWriter: MockBrowserQRCodeSvgWriter,
  };
});

vi.mock('../lib/firebase', () => ({
  db: { __mock: true },
  auth: { currentUser: { uid: 'mgr_1', email: 'manager@store.test' } },
  googleProvider: {},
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
  assignVendorBarcodeToProduct: vi.fn(),
  completeCheckoutTransaction: vi.fn(),
  deleteParkedCart: vi.fn(),
  deleteProduct: vi.fn(),
  fetchStockAdjustmentsPage: vi.fn().mockResolvedValue({
    adjustments: [],
    lastDoc: null,
    hasMore: false,
    fromOfflineFallback: false,
  }),
  fetchSuppliers: vi.fn().mockResolvedValue({ suppliers: [], fromOfflineFallback: false }),
  importCatalogBatch: vi.fn(),
  parkRegisterCart: vi.fn(),
  saveProduct: vi.fn(),
  seedStarterCatalog: vi.fn(),
  isOfflineNetworkError: () => false,
}));

vi.mock('../services/scannerSessionService', () => ({
  acknowledgePhoneScan: vi.fn().mockResolvedValue(undefined),
  closeScannerSession: vi.fn().mockResolvedValue(undefined),
  connectPhoneToScannerSession: vi.fn(),
  createScannerSession: vi.fn(),
  disconnectPhoneFromScannerSession: vi.fn().mockResolvedValue(undefined),
  fetchScannerSession: vi.fn().mockResolvedValue(null),
  sendPhoneScanEvent: vi.fn().mockResolvedValue(undefined),
  subscribeScannerScans: vi.fn(() => () => {}),
  subscribeScannerSession: vi.fn(() => () => {}),
  updateScannerSessionTarget: vi.fn().mockResolvedValue(undefined),
}));

const mockedCreateSession = vi.mocked(createScannerSession);
const mockedConnectPhone = vi.mocked(connectPhoneToScannerSession);
const mockedSendPhoneScan = vi.mocked(sendPhoneScanEvent);
const mockedDisconnectPhone = vi.mocked(disconnectPhoneFromScannerSession);
const mockedSubscribeSession = vi.mocked(subscribeScannerSession);
const mockedSubscribeScans = vi.mocked(subscribeScannerScans);

const sampleStore: Store = {
  id: 'store_1',
  ownerId: 'owner_1',
  name: 'Counterline Test Store',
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
  cashierName: 'Manager',
  status: 'open',
  openingCashCents: 10000,
  cashSalesCents: 0,
  cardSalesCents: 0,
  refundedCents: 0,
  paidInCents: 0,
  paidOutCents: 0,
  taxCollectedCents: 0,
  tipsCollectedCents: 0,
  orderCount: 0,
  expectedCashCents: 10000,
  countedCashCents: 0,
  varianceCents: 0,
  notes: '',
};

const sampleProducts: Product[] = [
  {
    id: 'prod_1',
    sku: 'COF-001',
    barcode: '8901234567890',
    vendorBarcodes: ['VEND-555'],
    name: 'Iced Oat Latte',
    category: 'Coffee',
    priceCents: 550,
    stockQty: 18,
    lowStockThreshold: 4,
    trackInventory: true,
    imageUrl: '',
    modifierGroups: [],
    active: true,
  },
  {
    id: 'prod_2',
    sku: 'MUG-002',
    barcode: '777888999000',
    name: 'Stoneware Mug',
    category: 'Merchandise',
    priceCents: 2400,
    stockQty: 10,
    lowStockThreshold: 3,
    trackInventory: true,
    imageUrl: '',
    modifierGroups: [],
    active: true,
  },
];

function HidHookHarness({
  terminator = 'enter',
  stripPrefix = '',
  stripSuffix = '',
  onScanned,
}: {
  terminator?: 'enter' | 'tab' | 'both';
  stripPrefix?: string;
  stripSuffix?: string;
  onScanned: (clean: string, raw: string) => void;
}) {
  useBarcodeScanner({
    enabled: true,
    terminator,
    stripPrefix,
    stripSuffix,
    onScan: onScanned,
  });
  return <input aria-label="Regular typing box" />;
}

function SyntheticTriggerButton({
  code,
  channel,
}: {
  code: string;
  channel: 'phone' | 'hid' | 'serial';
}) {
  const hub = useScannerHubOptional();
  return (
    <button
      type="button"
      data-testid="synthetic-scan-btn"
      onClick={() => hub?.triggerSyntheticScan(code, channel)}
    >
      Trigger Scan
    </button>
  );
}

function HubModalHarness({
  initialTab = 'phone',
  onEnterPhoneCompanion,
}: {
  initialTab?: 'phone' | 'hid' | 'serial';
  onEnterPhoneCompanion?: () => void;
}) {
  const [open, setOpen] = useState(true);
  return (
    <ScannerHubProvider
      storeId={sampleStore.id}
      userUid="mgr_1"
      userName="Manager"
      scannerPaused={open}
      hubModalOpen={open}
      setHubModalOpen={setOpen}
    >
      {open && (
        <ExternalScannerHubModal
          storeId={sampleStore.id}
          storeName={sampleStore.name}
          initialTab={initialTab}
          onEnterPhoneCompanion={onEnterPhoneCompanion}
          onClose={() => setOpen(false)}
        />
      )}
    </ScannerHubProvider>
  );
}

describe('External Scanner Hooks, Hub, Phone Companion & Workflow Integration', () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetScannerAudioForTests();
    vi.clearAllMocks();
    mockedSubscribeSession.mockImplementation(() => () => {});
    mockedSubscribeScans.mockImplementation(() => () => {});
    delete (navigator as unknown as { serial?: unknown }).serial;
  });

  afterEach(() => {
    delete (navigator as unknown as { serial?: unknown }).serial;
  });

  it('captures HID barcode bursts with Tab terminator and prefix/suffix stripping, while ignoring editable inputs', () => {
    const onScanned = vi.fn();
    let nowMs = 1000;
    const nowSpy = vi.spyOn(performance, 'now').mockImplementation(() => {
      nowMs += 5;
      return nowMs;
    });

    try {
      render(
        <HidHookHarness
          terminator="both"
          stripPrefix="]C1"
          stripSuffix="#"
          onScanned={onScanned}
        />,
      );

      const payload = ']C1890123#';
      for (const ch of payload) {
        fireEvent.keyDown(window, { key: ch });
      }
      fireEvent.keyDown(window, { key: 'Tab' });

      expect(onScanned).toHaveBeenCalledTimes(1);
      expect(onScanned).toHaveBeenCalledWith('890123', ']C1890123#');

      // Typing inside a normal input must NOT trigger HID burst capture
      const input = screen.getByLabelText('Regular typing box');
      for (const ch of '456789') {
        fireEvent.keyDown(input, { key: ch });
      }
      fireEvent.keyDown(input, { key: 'Enter' });
      expect(onScanned).toHaveBeenCalledTimes(1);
    } finally {
      nowSpy.mockRestore();
    }
  });

  it('generates Phone QR pairing session, opens Phone Companion flow, and captures live HID test burst in Scanner Hub', async () => {
    const user = userEvent.setup();
    const session: ScannerSession = {
      id: 'AB7K9Q',
      pairingCode: 'AB7K9Q',
      hostUid: 'mgr_1',
      hostName: 'Manager',
      status: 'waiting',
      phoneUid: null,
      phoneLabel: '',
      targetContext: 'auto',
      lastAckSeq: 0,
      lastAckCode: '',
      lastAckStatus: 'info',
      lastAckMessage: '',
      createdAt: null,
      updatedAt: null,
    };
    mockedCreateSession.mockResolvedValue(session);
    const onEnterCompanion = vi.fn();

    render(<HubModalHarness onEnterPhoneCompanion={onEnterCompanion} />);

    await user.click(screen.getByTestId('start-phone-pairing-btn'));
    expect(mockedCreateSession).toHaveBeenCalledWith(
      expect.objectContaining({
        storeId: 'store_1',
        hostUid: 'mgr_1',
      }),
    );

    expect(await screen.findByTestId('scanner-pairing-code')).toHaveTextContent('AB7K9Q');
    const qrSvg = document.querySelector('svg[data-qr-value]');
    expect(qrSvg?.getAttribute('data-qr-value')).toContain('pair=AB7K9Q&store=store_1');

    // Switch to HID tab and test live trigger tester
    await user.click(screen.getByTestId('scanner-hub-tab-hid'));
    for (const ch of 'COF-001') {
      fireEvent.keyDown(window, { key: ch });
    }
    fireEvent.keyDown(window, { key: 'Enter' });
    expect(await screen.findByText('COF-001')).toBeInTheDocument();

    // Switch to Serial tab when Web Serial is unsupported
    await user.click(screen.getByTestId('scanner-hub-tab-serial'));
    expect(screen.getByTestId('serial-unsupported-notice')).toBeInTheDocument();

    // Return to Phone tab and click Close Session -> verify Use This Device as Phone Scanner is exposed
    await user.click(screen.getByTestId('scanner-hub-tab-phone'));
    await user.click(screen.getByRole('button', { name: /Close Session/i }));
    await user.click(await screen.findByTestId('enter-phone-companion-btn'));
    expect(onEnterCompanion).toHaveBeenCalledTimes(1);
  });

  it('connects a mocked Web Serial port scanner, streams line-framed barcodes, and disconnects', async () => {
    const user = userEvent.setup();
    const encoder = new TextEncoder();
    let controllerRef: ReadableStreamDefaultController<Uint8Array> | null = null;
    const mockStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controllerRef = controller;
      },
    });

    const closePort = vi.fn(async () => {});
    const mockPort = {
      open: vi.fn(async () => {}),
      close: closePort,
      readable: mockStream,
      getInfo: () => ({ usbVendorId: 0x05e0, usbProductId: 0x1701 }),
    };

    Object.defineProperty(navigator, 'serial', {
      configurable: true,
      value: {
        requestPort: vi.fn(async () => mockPort),
      },
    });

    render(<HubModalHarness initialTab="serial" />);

    await user.click(screen.getByTestId('serial-connect-btn'));
    expect(mockPort.open).toHaveBeenCalledWith(expect.objectContaining({ baudRate: 9600 }));
    expect(await screen.findByTestId('serial-disconnect-btn')).toBeInTheDocument();

    await act(async () => {
      controllerRef?.enqueue(encoder.encode('890123'));
      controllerRef?.enqueue(encoder.encode('4567890\r\n'));
      await new Promise((r) => setTimeout(r, 20));
    });

    const matches = await screen.findAllByText(/8901234567890/);
    expect(matches.length).toBeGreaterThanOrEqual(1);

    await user.click(screen.getByTestId('serial-disconnect-btn'));
    expect(await screen.findByTestId('serial-connect-btn')).toBeInTheDocument();
  });

  it('pairs PhoneScannerCompanionView via code, transmits barcode scans, and displays workstation acknowledgment', async () => {
    const user = userEvent.setup();
    const pairedSession: ScannerSession = {
      id: 'AB7K9Q',
      pairingCode: 'AB7K9Q',
      hostUid: 'mgr_1',
      hostName: 'Counter PC',
      status: 'connected',
      phoneUid: 'phone_u1',
      phoneLabel: "Alex's Phone",
      targetContext: 'register',
      lastAckSeq: 0,
      lastAckCode: '',
      lastAckStatus: 'info',
      lastAckMessage: '',
      createdAt: null,
      updatedAt: null,
    };

    mockedConnectPhone.mockResolvedValue(pairedSession);
    let sessionCallback: ((s: ScannerSession | null) => void) | null = null;
    mockedSubscribeSession.mockImplementation((_storeId, _code, onChange) => {
      sessionCallback = onChange;
      onChange(pairedSession);
      return () => {};
    });

    const onExit = vi.fn();
    render(
      <PhoneScannerCompanionView
        defaultStoreId="store_1"
        storeName="Counterline Test Store"
        userUid="phone_u1"
        userDisplayName="Alex"
        onExitCompanion={onExit}
      />,
    );

    const codeInput = screen.getByTestId('phone-pair-code-input');
    await user.type(codeInput, 'ab7k9q');
    await user.click(screen.getByTestId('phone-pair-submit-btn'));

    expect(mockedConnectPhone).toHaveBeenCalledWith(
      expect.objectContaining({
        storeId: 'store_1',
        pairingCode: 'AB7K9Q',
        phoneUid: 'phone_u1',
      }),
    );

    const typeToggleBtn = await screen.findByRole('button', { name: /^Type$/i });
    await user.click(typeToggleBtn);
    const manualInput = await screen.findByTestId('phone-manual-code-input');
    await user.type(manualInput, '8901234567890');
    await user.click(screen.getByRole('button', { name: /^Send$/i }));

    expect(mockedSendPhoneScan).toHaveBeenCalledWith(
      expect.objectContaining({
        storeId: 'store_1',
        pairingCode: 'AB7K9Q',
        code: '8901234567890',
        seq: 1,
      }),
    );

    // Simulate workstation acknowledgment coming back over Firestore listener
    act(() => {
      sessionCallback?.({
        ...pairedSession,
        lastAckSeq: 1,
        lastAckCode: '8901234567890',
        lastAckStatus: 'matched',
        lastAckMessage: 'Added Iced Oat Latte · $5.50',
      });
    });

    expect(await screen.findByTestId('phone-ack-banner')).toHaveTextContent(
      'Added Iced Oat Latte · $5.50',
    );

    await user.click(screen.getByTestId('phone-disconnect-btn'));
    expect(mockedDisconnectPhone).toHaveBeenCalled();
  });

  it('routes wireless phone scans into RegisterView cart with source channel indicator', async () => {
    const user = userEvent.setup();
    render(
      <ScannerHubProvider
        storeId={sampleStore.id}
        userUid="mgr_1"
        userName="Manager"
        scannerPaused={false}
        hubModalOpen={false}
        setHubModalOpen={() => {}}
      >
        <SyntheticTriggerButton code="8901234567890" channel="phone" />
        <RegisterView
          store={sampleStore}
          products={sampleProducts}
          customers={[]}
          parkedCarts={[]}
          activeShift={sampleShift}
          cashierUid="mgr_1"
          cashierName="Manager"
          isOnline={true}
          onQueueOfflineOrder={() => {
            throw new Error('offline disabled');
          }}
          onOpenShiftModal={() => {}}
        />
      </ScannerHubProvider>,
    );

    await user.click(screen.getByTestId('synthetic-scan-btn'));

    expect(await screen.findByText(/via Paired Phone Camera/i)).toBeInTheDocument();
    expect(screen.getAllByText('Iced Oat Latte').length).toBeGreaterThanOrEqual(2);
  });

  it('routes wired serial scans into InventoryView lookup bar and launches Quick-Print when enabled', async () => {
    const user = userEvent.setup();
    render(
      <ScannerHubProvider
        storeId={sampleStore.id}
        userUid="mgr_1"
        userName="Manager"
        scannerPaused={false}
        hubModalOpen={false}
        setHubModalOpen={() => {}}
      >
        <SyntheticTriggerButton code="777888999000" channel="serial" />
        <InventoryView
          store={sampleStore}
          products={sampleProducts}
          isOnline={true}
          canManageCatalog={true}
        />
      </ScannerHubProvider>,
    );

    await user.click(screen.getByTestId('synthetic-scan-btn'));

    const lookupCard = await screen.findByTestId('inventory-external-scan-card');
    expect(lookupCard).toHaveTextContent('Stoneware Mug');
    expect(lookupCard).toHaveTextContent('Wired Serial');

    // Enable Quick-Print and scan again -> launches thermal print notice
    await user.click(screen.getByTestId('inventory-quick-print-toggle'));
    await user.click(screen.getByTestId('synthetic-scan-btn'));
    expect(await screen.findByText(/Quick-Print: Stoneware Mug/i)).toBeInTheDocument();
  });

  it('auto-increments QuickStocktakeSheet count by +1 when scanned via paired phone', async () => {
    const user = userEvent.setup();
    render(
      <ScannerHubProvider
        storeId={sampleStore.id}
        userUid="mgr_1"
        userName="Manager"
        scannerPaused={false}
        hubModalOpen={false}
        setHubModalOpen={() => {}}
      >
        <SyntheticTriggerButton code="777888999000" channel="phone" />
        <QuickStocktakeSheet
          storeId={sampleStore.id}
          products={sampleProducts}
          isOnline={true}
          onClose={() => {}}
        />
      </ScannerHubProvider>,
    );

    await user.click(screen.getByTestId('synthetic-scan-btn'));

    const statusBanner = await screen.findByTestId('stocktake-scan-status');
    expect(statusBanner).toHaveTextContent('Counted +1: Stoneware Mug');
    expect(statusBanner).toHaveTextContent('11');

    const countInput = screen.getByLabelText('Counted quantity for Stoneware Mug') as HTMLInputElement;
    expect(countInput.value).toBe('11');

    // Second scan increments to 12
    await user.click(screen.getByTestId('synthetic-scan-btn'));
    expect(countInput.value).toBe('12');
  });

  it('switches QR pairing URLs from ais-dev preview to ais-pre Shared App URL and supports Custom URL override', async () => {
    const user = userEvent.setup();
    const session: ScannerSession = {
      id: 'AB7K9Q',
      pairingCode: 'AB7K9Q',
      hostUid: 'mgr_1',
      hostName: 'Manager',
      status: 'waiting',
      phoneUid: null,
      phoneLabel: '',
      targetContext: 'auto',
      lastAckSeq: 0,
      lastAckCode: '',
      lastAckStatus: 'none',
      lastAckMessage: '',
      createdAt: null,
      updatedAt: null,
    };
    mockedCreateSession.mockResolvedValue(session);

    const originalLocation = window.location;
    const devOrigin = 'https://ais-dev-demo123.europe-west2.run.app';
    const preOrigin = 'https://ais-pre-demo123.europe-west2.run.app';
    Object.defineProperty(window, 'location', {
      configurable: true,
      value: {
        ...originalLocation,
        origin: devOrigin,
        href: `${devOrigin}/`,
        search: '',
      },
    });

    try {
      render(<HubModalHarness />);
      await user.click(screen.getByTestId('start-phone-pairing-btn'));

      const qrHost = await screen.findByLabelText('Pairing QR code AB7K9Q');
      expect(qrHost.querySelector('svg[data-qr-value]')?.getAttribute('data-qr-value')).toBe(
        `${preOrigin}/?pair=AB7K9Q&store=store_1`,
      );
      expect(screen.getByTestId('qr-resolved-origin')).toHaveTextContent(preOrigin);
      expect(screen.getByTestId('open-shared-app-link')).toHaveAttribute('href', preOrigin);

      await user.click(screen.getByTestId('origin-mode-custom'));
      const customInput = screen.getByTestId('custom-origin-input');
      await user.type(customInput, 'https://pos.atelier.shop');
      await user.click(screen.getByTestId('custom-origin-save-btn'));

      expect(qrHost.querySelector('svg[data-qr-value]')?.getAttribute('data-qr-value')).toBe(
        'https://pos.atelier.shop/?pair=AB7K9Q&store=store_1',
      );
    } finally {
      Object.defineProperty(window, 'location', {
        configurable: true,
        value: originalLocation,
      });
    }
  });

  it('displays pending phone pairing banner on LandingPage and offers Switch Account on Firestore permission errors', async () => {
    const user = userEvent.setup();
    const origMatchMedia = window.matchMedia;
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      value: vi.fn(() => ({
        matches: false,
        media: '',
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });

    try {
      const { unmount } = render(
        <LandingPage pendingCompanionMode={true} pendingPairCode="AB7K9Q" />,
      );
      const banner = screen.getByTestId('phone-pairing-signin-banner');
      expect(banner).toHaveTextContent('Phone Camera Pairing Ready');
      expect(banner).toHaveTextContent('Code AB7K9Q');
      expect(screen.getByTestId('phone-pairing-signin-btn')).toBeInTheDocument();
      unmount();

      mockedConnectPhone.mockRejectedValueOnce(
        new Error(
          JSON.stringify({
            error: 'Missing or insufficient permissions.',
            operationType: 'get',
            path: 'stores/store_1/scannerSessions/AB7K9Q',
          }),
        ),
      );
      const onSwitchAccount = vi.fn();
      render(
        <PhoneScannerCompanionView
          defaultStoreId="store_1"
          targetStoreId="store_other"
          storeName="Atelier"
          userUid="phone_u2"
          userDisplayName="Personal Gmail"
          userEmail="personal@gmail.com"
          initialPairCode="AB7K9Q"
          onSwitchAccount={onSwitchAccount}
          onExitCompanion={() => {}}
        />,
      );

      const errorBox = await screen.findByTestId('phone-connect-error');
      expect(errorBox).toHaveTextContent('personal@gmail.com');
      expect(errorBox).toHaveTextContent('Store Settings');

      await user.click(screen.getByTestId('phone-switch-account-btn'));
      expect(onSwitchAccount).toHaveBeenCalledTimes(1);
    } finally {
      if (origMatchMedia) {
        Object.defineProperty(window, 'matchMedia', {
          configurable: true,
          value: origMatchMedia,
        });
      }
    }
  });
});
