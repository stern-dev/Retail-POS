import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BrowserCodeReader, BrowserMultiFormatReader, IScannerControls } from '@zxing/browser';
import {
  AlertTriangle,
  ArrowLeft,
  Barcode,
  Camera,
  CheckCircle2,
  Flashlight,
  Link2,
  Minus,
  Plus,
  RefreshCw,
  ScanBarcode,
  Search,
  Vibrate,
  VibrateOff,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { formatCents } from '../lib/format';
import {
  BarcodeMatchSource,
  findProductByBarcodeOrSku,
  productMatchesSearchQuery,
} from '../lib/barcodeMatching';
import {
  addExtraReceivingItem,
  applyReceivingScanToLines,
  buildInitialReceivingLines,
  computeReceivingCommitPlan,
  ReceivingLineState,
} from '../lib/purchaseOrders';
import {
  isHapticsSupported,
  loadScannerHapticsEnabled,
  loadScannerMuted,
  playScanBeep,
  primeScannerAudio,
  saveScannerHapticsEnabled,
  saveScannerMuted,
  triggerScanHaptics,
} from '../lib/scannerAudio';
import { useBarcodeScanner } from '../hooks/useBarcodeScanner';
import { assignVendorBarcodeToProduct, commitPurchaseOrderReceipt } from '../services/posService';
import { Product, PurchaseOrder, SCHEMA_LIMITS, Store } from '../types/pos';

interface ReceivePurchaseOrderWorkspaceProps {
  store: Store;
  po: PurchaseOrder;
  products: Product[];
  isOnline: boolean;
  canManageCatalog: boolean;
  staffUid: string;
  staffName: string;
  onCommitted: (updatedPo: PurchaseOrder) => void;
  onPrintLabels: (counts: Record<string, number>) => void;
  onBack: () => void;
}

type LiveReceiveStatus =
  | {
      kind: 'matched';
      code: string;
      product: Product;
      source: BarcodeMatchSource;
      isExtra: boolean;
    }
  | {
      kind: 'unexpected';
      code: string;
      product: Product;
      source: BarcodeMatchSource;
    }
  | {
      kind: 'unknown';
      code: string;
    };

const MATCH_SOURCE_LABEL: Record<BarcodeMatchSource, string> = {
  barcode: 'Primary Barcode',
  vendor_barcode: 'Vendor Barcode',
  sku: 'SKU Code',
};

export function ReceivePurchaseOrderWorkspace({
  store,
  po,
  products,
  isOnline,
  canManageCatalog,
  staffUid,
  staffName,
  onCommitted,
  onPrintLabels,
  onBack,
}: ReceivePurchaseOrderWorkspaceProps) {
  const [lines, setLines] = useState<ReceivingLineState[]>(() => buildInitialReceivingLines(po));
  const [costInputs, setCostInputs] = useState<Record<string, string>>(() => {
    const init: Record<string, string> = {};
    for (const item of po.items) {
      if (
        typeof item.unitCostCents === 'number' &&
        Number.isFinite(item.unitCostCents) &&
        item.unitCostCents >= 0
      ) {
        init[item.productId] = (item.unitCostCents / 100).toFixed(2);
      }
    }
    return init;
  });
  const [receiptNote, setReceiptNote] = useState('');
  const [markComplete, setMarkComplete] = useState(false);
  const [syncCatalogCosts, setSyncCatalogCosts] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [commitError, setCommitError] = useState<string | null>(null);
  const [committedSummary, setCommittedSummary] = useState<{
    nextStatus: 'partial' | 'received';
    totalUnitsReceived: number;
    stockAdjustedCount: number;
    labelCounts: Record<string, number>;
  } | null>(null);

  // Camera & Manual Scanner state
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const controlsRef = useRef<IScannerControls | null>(null);
  const lastScanRef = useRef<{ code: string; at: number }>({ code: '', at: 0 });
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState('');
  const [cameraStatus, setCameraStatus] = useState<'starting' | 'active' | 'error'>('starting');
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [manualCode, setManualCode] = useState('');

  // Audio, Haptics & Green Pulse Feedback
  const [scannerMuted, setScannerMuted] = useState<boolean>(() => loadScannerMuted());
  const [hapticsEnabled, setHapticsEnabled] = useState<boolean>(() => loadScannerHapticsEnabled());
  const [scanPulseNonce, setScanPulseNonce] = useState(0);
  const [isPulsing, setIsPulsing] = useState(false);
  const prevPulseNonceRef = useRef(0);
  const [liveStatus, setLiveStatus] = useState<LiveReceiveStatus | null>(null);

  // Inline vendor-barcode mapping + manual extra SKU search
  const [mapQuery, setMapQuery] = useState('');
  const [mappingBusyId, setMappingBusyId] = useState<string | null>(null);
  const [mappingError, setMappingError] = useState<string | null>(null);
  const [extraCatalogQuery, setExtraCatalogQuery] = useState('');

  const mutedRef = useRef(scannerMuted);
  mutedRef.current = scannerMuted;
  const hapticsRef = useRef(hapticsEnabled);
  hapticsRef.current = hapticsEnabled;

  const productsById = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);

  const plan = useMemo(
    () =>
      computeReceivingCommitPlan({
        lines,
        productsById,
        markComplete,
      }),
    [lines, productsById, markComplete],
  );

  const queuedReceiptCostCents = useMemo(
    () =>
      lines.reduce((sum, line) => {
        const unitCost =
          typeof line.unitCostCents === 'number' &&
          Number.isFinite(line.unitCostCents) &&
          line.unitCostCents >= 0
            ? Math.round(line.unitCostCents)
            : 0;
        return sum + Math.max(0, Math.round(line.pendingReceiveQty)) * unitCost;
      }, 0),
    [lines],
  );

  useEffect(() => {
    if (scanPulseNonce > prevPulseNonceRef.current) {
      prevPulseNonceRef.current = scanPulseNonce;
      setIsPulsing(true);
      const timer = window.setTimeout(() => setIsPulsing(false), 700);
      return () => window.clearTimeout(timer);
    }
    prevPulseNonceRef.current = scanPulseNonce;
  }, [scanPulseNonce]);

  const handleBarcodeScanned = useCallback(
    (rawCode: string) => {
      const code = rawCode.trim();
      if (!code || committedSummary) return;

      const match = findProductByBarcodeOrSku(products, code);
      if (!match) {
        if (!mutedRef.current) playScanBeep('error');
        if (hapticsRef.current) triggerScanHaptics('error');
        setMappingError(null);
        setMapQuery('');
        setLiveStatus({ kind: 'unknown', code });
        return;
      }

      const resolution = applyReceivingScanToLines(lines, match.product, 1);
      if (resolution.status === 'incremented_existing') {
        setLines(resolution.nextLines);
        const targetLine = resolution.nextLines[resolution.matchedLineIndex];
        if (!mutedRef.current) playScanBeep('success');
        if (hapticsRef.current) triggerScanHaptics('success');
        setScanPulseNonce((n) => n + 1);
        setLiveStatus({
          kind: 'matched',
          code,
          product: match.product,
          source: match.matchType,
          isExtra: Boolean(targetLine?.isExtra),
        });
      } else {
        if (!mutedRef.current) playScanBeep('error');
        if (hapticsRef.current) triggerScanHaptics('error');
        setLiveStatus({
          kind: 'unexpected',
          code,
          product: match.product,
          source: match.matchType,
        });
      }
    },
    [committedSummary, lines, products],
  );

  const onBarcodeRef = useRef(handleBarcodeScanned);
  onBarcodeRef.current = handleBarcodeScanned;

  // Support HID hardware USB scanners cleanly while workspace is active
  useBarcodeScanner({
    enabled: !committedSummary && !committing,
    onScan: (code) => {
      onBarcodeRef.current(code);
    },
  });

  useEffect(() => {
    let active = true;
    async function loadDevices() {
      try {
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return;
        const list = await BrowserCodeReader.listVideoInputDevices();
        if (active) setDevices(list);
      } catch {
        // Ignore until camera permission resolves
      }
    }
    void loadDevices();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (committedSummary) return;
    let cancelled = false;
    const reader = new BrowserMultiFormatReader();

    async function startCamera() {
      if (!videoRef.current) return;
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setCameraStatus('error');
        setCameraError(
          'Camera unavailable in this browser. Use a USB scanner or manual barcode entry below.',
        );
        return;
      }

      setCameraStatus('starting');
      setCameraError(null);
      setTorchSupported(false);
      setTorchOn(false);

      try {
        controlsRef.current?.stop();
        controlsRef.current = null;

        const onDecoded = (rawText: string) => {
          const code = rawText.trim();
          if (!code) return;
          const now = Date.now();
          if (lastScanRef.current.code === code && now - lastScanRef.current.at < 1600) {
            return;
          }
          lastScanRef.current = { code, at: now };
          onBarcodeRef.current(code);
        };

        const controls = selectedDeviceId
          ? await reader.decodeFromVideoDevice(selectedDeviceId, videoRef.current, (res) => {
              if (res) onDecoded(res.getText());
            })
          : await reader.decodeFromConstraints(
              { video: { facingMode: { ideal: 'environment' } } },
              videoRef.current,
              (res) => {
                if (res) onDecoded(res.getText());
              },
            );

        if (cancelled) {
          controls.stop();
          return;
        }
        controlsRef.current = controls;
        setCameraStatus('active');

        let hasTorch = false;
        try {
          const caps = controls.streamVideoCapabilitiesGet?.((t) => [t]) as
            | (MediaTrackCapabilities & { torch?: boolean })
            | undefined;
          if (caps && 'torch' in caps && Boolean(caps.torch)) {
            hasTorch = true;
          }
        } catch {
          hasTorch = false;
        }
        if (!cancelled) {
          setTorchSupported(hasTorch && Boolean(controls.switchTorch));
        }
      } catch {
        if (!cancelled) {
          setCameraStatus('error');
          setCameraError(
            'Unable to access camera feed. Enter barcodes manually or use a USB scanner below.',
          );
        }
      }
    }

    void startCamera();

    return () => {
      cancelled = true;
      if (controlsRef.current?.switchTorch) {
        void controlsRef.current.switchTorch(false).catch(() => {});
      }
      controlsRef.current?.stop();
      controlsRef.current = null;
      BrowserCodeReader.releaseAllStreams();
    };
  }, [selectedDeviceId, committedSummary]);

  const handleToggleTorch = async () => {
    if (!torchSupported || !controlsRef.current?.switchTorch || cameraStatus !== 'active') return;
    const next = !torchOn;
    try {
      await controlsRef.current.switchTorch(next);
      setTorchOn(next);
    } catch {
      setTorchSupported(false);
      setTorchOn(false);
    }
  };

  const handleToggleMute = () => {
    primeScannerAudio();
    setScannerMuted((prev) => {
      const next = !prev;
      saveScannerMuted(next);
      return next;
    });
  };

  const handleToggleHaptics = () => {
    setHapticsEnabled((prev) => {
      const next = !prev;
      saveScannerHapticsEnabled(next);
      if (next) triggerScanHaptics('success');
      return next;
    });
  };

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = manualCode.trim();
    if (!trimmed) return;
    primeScannerAudio();
    handleBarcodeScanned(trimmed);
    setManualCode('');
  };

  const handleAcceptExtraItem = (product: Product, code: string, source: BarcodeMatchSource) => {
    primeScannerAudio();
    setLines((prev) => addExtraReceivingItem(prev, product, 1));
    if (
      typeof product.costCents === 'number' &&
      Number.isFinite(product.costCents) &&
      product.costCents >= 0
    ) {
      const formatted = (product.costCents / 100).toFixed(2);
      setCostInputs((prev) => (prev[product.id] === undefined ? { ...prev, [product.id]: formatted } : prev));
    }
    if (!mutedRef.current) playScanBeep('success');
    if (hapticsRef.current) triggerScanHaptics('success');
    setScanPulseNonce((n) => n + 1);
    setLiveStatus({
      kind: 'matched',
      code,
      product,
      source,
      isExtra: true,
    });
    setExtraCatalogQuery('');
  };

  const handleMapVendorBarcode = async (unknownCode: string, targetProduct: Product) => {
    primeScannerAudio();
    setMappingError(null);
    setMappingBusyId(targetProduct.id);
    try {
      await assignVendorBarcodeToProduct({
        storeId: store.id,
        product: targetProduct,
        vendorCode: unknownCode,
        allProducts: products,
      });
      setLines((prev) => {
        const res = applyReceivingScanToLines(prev, targetProduct, 1);
        if (res.status === 'incremented_existing') {
          return res.nextLines;
        }
        return addExtraReceivingItem(prev, targetProduct, 1);
      });
      if (
        typeof targetProduct.costCents === 'number' &&
        Number.isFinite(targetProduct.costCents) &&
        targetProduct.costCents >= 0
      ) {
        const formatted = (targetProduct.costCents / 100).toFixed(2);
        setCostInputs((prev) =>
          prev[targetProduct.id] === undefined ? { ...prev, [targetProduct.id]: formatted } : prev,
        );
      }
      if (!mutedRef.current) playScanBeep('success');
      if (hapticsRef.current) triggerScanHaptics('success');
      setScanPulseNonce((n) => n + 1);
      setLiveStatus({
        kind: 'matched',
        code: unknownCode,
        product: targetProduct,
        source: 'vendor_barcode',
        isExtra: !lines.some((l) => l.productId === targetProduct.id),
      });
      setMapQuery('');
    } catch (err) {
      setMappingError(
        err instanceof Error ? err.message : 'Unable to save vendor barcode mapping.',
      );
    } finally {
      setMappingBusyId(null);
    }
  };

  const handleCommitReceipt = async () => {
    if (plan.totalUnitsReceived === 0 && !markComplete) return;
    setCommitting(true);
    setCommitError(null);
    try {
      const result = await commitPurchaseOrderReceipt(store.id, {
        po,
        lines,
        products,
        staffUid,
        staffName,
        note: receiptNote,
        markComplete,
        syncCatalogCosts: canManageCatalog ? syncCatalogCosts : false,
      });

      const labelCounts: Record<string, number> = {};
      for (const line of lines) {
        if (line.pendingReceiveQty > 0) {
          labelCounts[line.productId] = Math.min(100, line.pendingReceiveQty);
        }
      }

      const updatedPo: PurchaseOrder = {
        ...po,
        status: result.nextStatus,
        items: result.updatedItems,
        receivedEvents: [...(po.receivedEvents ?? []), result.receivedEvent].slice(
          -SCHEMA_LIMITS.PO_EVENTS_MAX,
        ),
        lastReceivedByUid: staffUid,
        lastReceivedByName: staffName,
      };
      onCommitted(updatedPo);
      setCommittedSummary({
        nextStatus: result.nextStatus,
        totalUnitsReceived: result.totalUnitsReceived,
        stockAdjustedCount: result.stockAdjustedCount,
        labelCounts,
      });
    } catch (err) {
      setCommitError(
        err instanceof Error ? err.message : 'Unable to commit shipment stock.',
      );
    } finally {
      setCommitting(false);
    }
  };

  const mappableProducts = useMemo(
    () => products.filter((p) => productMatchesSearchQuery(p, mapQuery)).slice(0, 6),
    [products, mapQuery],
  );

  const extraSearchMatches = useMemo(() => {
    const q = extraCatalogQuery.trim();
    if (!q) return [];
    const existingIds = new Set(lines.map((l) => l.productId));
    return products
      .filter((p) => !existingIds.has(p.id) && productMatchesSearchQuery(p, q))
      .slice(0, 5);
  }, [products, extraCatalogQuery, lines]);

  const anyRemainingUnfulfilled = lines.some(
    (l) => !l.isExtra && l.previouslyReceivedQty + l.pendingReceiveQty < l.orderedQty,
  );

  return (
    <div
      data-testid="po-receive-workspace"
      data-scan-pulsing={isPulsing ? 'true' : 'false'}
      className={`relative rounded-xl glass-panel border transition-colors duration-200 overflow-hidden ${
        isPulsing ? 'border-emerald-500/70' : ''
      }`}
    >
      {isPulsing && (
        <div
          key={scanPulseNonce}
          data-testid="po-receive-pulse-ring"
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 rounded-xl border-2 scan-workspace-pulse z-10"
        />
      )}

      {/* Workspace Header */}
      <div className="px-4 py-3 border-b border-white/[0.08] glass-inset flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2.5 text-xs min-w-0">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg glass-surface border text-xs font-medium text-[#CBD5E1] hover:text-[#F1F5F9] cursor-pointer whitespace-nowrap"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            All POs
          </button>
          <ScanBarcode className="w-4 h-4 text-emerald-400 shrink-0" />
          <span className="font-mono font-semibold text-[#F1F5F9]">{po.poNumber}</span>
          <span className="text-[#475569]" aria-hidden="true">
            ·
          </span>
          <span className="text-[#CBD5E1] font-medium truncate">{po.vendorName}</span>
          <span className="text-[#475569]" aria-hidden="true">
            ·
          </span>
          <span className="font-mono tabular-nums text-amber-300">
            {plan.totalUnitsReceived} unit{plan.totalUnitsReceived === 1 ? '' : 's'} queued
          </span>
        </div>

        {!committedSummary && (
          <div className="flex flex-wrap items-center gap-2">
            {devices.length > 1 && (
              <select
                value={selectedDeviceId}
                onChange={(e) => setSelectedDeviceId(e.target.value)}
                aria-label="Select receiving camera"
                className="px-2.5 py-1.5 rounded-lg glass-surface border text-xs text-[#F1F5F9] max-w-[160px]"
              >
                <option value="">Default Rear Camera</option>
                {devices.map((d, i) => (
                  <option key={d.deviceId} value={d.deviceId}>
                    {d.label || `Camera ${i + 1}`}
                  </option>
                ))}
              </select>
            )}

            <button
              type="button"
              onClick={() => void handleToggleTorch()}
              disabled={!torchSupported || cameraStatus !== 'active'}
              className={`px-2.5 py-1.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap ${
                !torchSupported || cameraStatus !== 'active'
                  ? 'border-white/10 text-[#64748B] opacity-50 cursor-not-allowed'
                  : torchOn
                    ? 'bg-amber-500/15 border-amber-500 text-amber-300 cursor-pointer'
                    : 'glass-surface text-[#CBD5E1] cursor-pointer'
              }`}
            >
              <Flashlight className="w-3.5 h-3.5" />
              <span>{torchOn ? 'Torch On' : 'Torch'}</span>
            </button>

            <button
              type="button"
              onClick={handleToggleMute}
              aria-pressed={!scannerMuted}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-medium cursor-pointer whitespace-nowrap ${
                scannerMuted
                  ? 'glass-surface text-[#64748B]'
                  : 'glass-surface border-amber-500/45 text-amber-300'
              }`}
            >
              {scannerMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
              <span>{scannerMuted ? 'Sound Off' : 'Sound On'}</span>
            </button>

            <button
              type="button"
              onClick={handleToggleHaptics}
              aria-pressed={hapticsEnabled}
              title={!isHapticsSupported() ? 'Vibration unsupported on this browser' : undefined}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-medium cursor-pointer whitespace-nowrap ${
                hapticsEnabled
                  ? 'glass-surface border-emerald-500/45 text-emerald-300'
                  : 'glass-surface text-[#64748B]'
              }`}
            >
              {hapticsEnabled ? <Vibrate className="w-3.5 h-3.5" /> : <VibrateOff className="w-3.5 h-3.5" />}
              <span>{hapticsEnabled ? 'Vibrate On' : 'Vibrate Off'}</span>
            </button>
          </div>
        )}
      </div>

      {committedSummary ? (
        <div
          data-testid="po-commit-success"
          className="p-8 text-center space-y-4 max-w-xl mx-auto"
        >
          <CheckCircle2 className="w-10 h-10 text-emerald-400 mx-auto" />
          <div>
            <h3 className="text-lg font-semibold text-[#F1F5F9]">
              Shipment Stock Committed
            </h3>
            <p className="text-xs text-[#94A3B8] mt-1">
              {committedSummary.totalUnitsReceived} unit
              {committedSummary.totalUnitsReceived === 1 ? '' : 's'} recorded across{' '}
              {committedSummary.stockAdjustedCount} tracked SKU
              {committedSummary.stockAdjustedCount === 1 ? '' : 's'} with{' '}
              <span className="text-[#CBD5E1] font-medium">restock</span> audit entries. Status:{' '}
              <span className="font-mono text-emerald-300">{committedSummary.nextStatus}</span>.
            </p>
          </div>
          <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
            {Object.keys(committedSummary.labelCounts).length > 0 && (
              <button
                type="button"
                onClick={() => onPrintLabels(committedSummary.labelCounts)}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs cursor-pointer"
              >
                <Barcode className="w-3.5 h-3.5" />
                Print Labels for Received Items
              </button>
            )}
            <button
              type="button"
              onClick={onBack}
              className="px-4 py-2 rounded-lg glass-surface border text-xs font-medium text-[#F1F5F9] hover:border-white/25 cursor-pointer"
            >
              Back to Purchase Orders
            </button>
          </div>
        </div>
      ) : (
        <div className="p-4 grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
          {/* Left: Barcode Scanner & Scan Resolution Feedback */}
          <div className="xl:col-span-5 space-y-3">
            <div
              className={`relative w-full aspect-[16/10] max-h-[250px] rounded-xl overflow-hidden glass-inset border flex items-center justify-center ${
                isPulsing ? 'border-emerald-400' : ''
              }`}
            >
              <video
                ref={videoRef}
                muted
                playsInline
                className={`w-full h-full object-cover ${cameraStatus === 'error' ? 'hidden' : 'block'}`}
              />
              {cameraStatus === 'starting' && (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-[#090B0E]/85 text-xs text-[#94A3B8]">
                  <RefreshCw className="w-5 h-5 text-amber-400 animate-spin" />
                  <span>Starting receiving scanner...</span>
                </div>
              )}
              {cameraStatus === 'active' && (
                <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-6">
                  <div className="w-full max-w-[240px] h-20 relative border border-amber-400/50 rounded-lg">
                    <div className="absolute inset-x-2 top-1/2 h-px bg-amber-400/75" />
                  </div>
                </div>
              )}
              {cameraStatus === 'error' && (
                <div className="p-5 text-center space-y-2 max-w-xs">
                  <Camera className="w-6 h-6 text-[#64748B] mx-auto" />
                  <p className="text-xs text-[#CBD5E1]">{cameraError}</p>
                </div>
              )}
            </div>

            <form onSubmit={handleManualSubmit} className="flex items-center gap-2">
              <input
                type="text"
                data-testid="po-receive-manual-input"
                value={manualCode}
                onChange={(e) => setManualCode(e.target.value)}
                placeholder="Scan or type primary, vendor, or SKU barcode..."
                maxLength={64}
                aria-label="Scan or enter barcode for receiving"
                className="flex-1 min-w-0 px-3 py-2 rounded-lg glass-inset border text-xs font-mono text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-amber-500"
              />
              <button
                type="submit"
                disabled={!manualCode.trim()}
                className="px-3.5 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-slate-950 font-semibold text-xs cursor-pointer whitespace-nowrap"
              >
                Scan Item
              </button>
            </form>

            {/* Live Match / Unexpected / Unknown Feedback */}
            {liveStatus?.kind === 'matched' && (
              <div
                data-testid="po-scan-matched-banner"
                className="p-3.5 rounded-xl glass-inset border border-emerald-500/45 flex items-start justify-between gap-2"
              >
                <div className="flex items-start gap-2 min-w-0">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-[#F1F5F9] truncate">
                      {liveStatus.product.name} (+1)
                    </p>
                    <p className="text-[11px] text-[#94A3B8] font-mono">
                      {liveStatus.code} · {MATCH_SOURCE_LABEL[liveStatus.source]}
                      {liveStatus.isExtra ? ' · Extra Line' : ''}
                    </p>
                  </div>
                </div>
              </div>
            )}

            {liveStatus?.kind === 'unexpected' && (
              <div
                data-testid="po-unexpected-item-prompt"
                className="p-3.5 rounded-xl glass-inset border border-amber-500/55 space-y-2.5"
              >
                <div className="flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-[#F1F5F9]">
                      Unexpected Item Not on Original PO
                    </p>
                    <p className="text-xs text-[#94A3B8] mt-0.5">
                      Scanned <strong className="text-[#F1F5F9]">{liveStatus.product.name}</strong> (
                      <span className="font-mono">{liveStatus.product.sku}</span>). Add it as an extra received item?
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      handleAcceptExtraItem(liveStatus.product, liveStatus.code, liveStatus.source)
                    }
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add Extra Item (+1)
                  </button>
                  <button
                    type="button"
                    onClick={() => setLiveStatus(null)}
                    className="px-3 py-1.5 rounded-lg glass-surface border text-xs text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer"
                  >
                    Dismiss
                  </button>
                </div>
              </div>
            )}

            {liveStatus?.kind === 'unknown' && (
              <div
                data-testid="po-unknown-barcode-panel"
                className="p-3.5 rounded-xl glass-inset border border-amber-500/55 space-y-2.5"
              >
                <div className="flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-[#F1F5F9]">Unrecognized Vendor Barcode</p>
                    <p className="text-xs text-[#94A3B8]">
                      Code <span className="font-mono text-amber-300">{liveStatus.code}</span> does not match any catalog barcode or SKU.
                    </p>
                  </div>
                </div>
                {canManageCatalog ? (
                  <div className="space-y-2">
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        value={mapQuery}
                        onChange={(e) => setMapQuery(e.target.value)}
                        placeholder="Search SKU to map vendor code & count +1..."
                        aria-label="Search SKU to map vendor barcode during receiving"
                        className="w-full pl-8 pr-3 py-1.5 rounded-lg glass-surface border text-xs text-[#F1F5F9] focus:outline-none focus:border-amber-500"
                      />
                    </div>
                    {mappingError && (
                      <p role="alert" className="text-xs text-red-400">
                        {mappingError}
                      </p>
                    )}
                    <div className="rounded-lg glass-surface border divide-y divide-white/[0.06] max-h-40 overflow-y-auto">
                      {mappableProducts.map((item) => (
                        <div
                          key={item.id}
                          className="px-3 py-2 flex items-center justify-between gap-2 text-xs"
                        >
                          <div className="min-w-0">
                            <p className="font-medium text-[#F1F5F9] truncate">{item.name}</p>
                            <p className="text-[11px] font-mono text-[#64748B]">{item.sku}</p>
                          </div>
                          <button
                            type="button"
                            disabled={!isOnline || Boolean(mappingBusyId)}
                            onClick={() => void handleMapVendorBarcode(liveStatus.code, item)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-slate-950 font-semibold text-[11px] cursor-pointer whitespace-nowrap"
                          >
                            <Link2 className="w-3 h-3" />
                            {mappingBusyId === item.id ? 'Mapping...' : 'Map & +1'}
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-[#94A3B8]">
                    Ask a store manager or owner to permanently map new vendor barcodes, or search &amp; add extra items in the checklist on the right.
                  </p>
                )}
              </div>
            )}
          </div>

          {/* Right: Receiving Checklist + Extra Item Adder + Commit Footer */}
          <div className="xl:col-span-7 space-y-3">
            <div className="glass-inset border rounded-xl overflow-hidden">
              <div className="px-4 py-2.5 border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#F1F5F9]">
                  Shipment Checklist ({lines.length} SKU{lines.length === 1 ? '' : 's'})
                </span>
                <div className="relative w-full sm:w-56">
                  <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={extraCatalogQuery}
                    onChange={(e) => setExtraCatalogQuery(e.target.value)}
                    placeholder="Add extra SKU manually..."
                    aria-label="Search catalog to add unexpected item"
                    className="w-full pl-8 pr-2.5 py-1 rounded-lg glass-surface border text-xs text-[#F1F5F9] focus:outline-none focus:border-amber-500"
                  />
                </div>
              </div>

              {extraSearchMatches.length > 0 && (
                <div className="border-b border-amber-500/30 bg-amber-500/5 divide-y divide-white/[0.06]">
                  {extraSearchMatches.map((extraProd) => (
                    <div
                      key={extraProd.id}
                      className="px-4 py-2 flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="font-medium text-[#F1F5F9] truncate">{extraProd.name}</p>
                        <p className="text-[11px] font-mono text-[#94A3B8]">{extraProd.sku}</p>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleAcceptExtraItem(extraProd, extraProd.sku, 'sku')}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-[11px] cursor-pointer whitespace-nowrap"
                      >
                        <Plus className="w-3 h-3" />
                        Add Extra (+1)
                      </button>
                    </div>
                  ))}
                </div>
              )}

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-white/[0.08] text-[11px] font-medium text-[#94A3B8]">
                      <th className="py-2.5 px-4">Item</th>
                      <th className="py-2.5 px-3 text-right">Ordered</th>
                      <th className="py-2.5 px-3 text-right">Prev Rcvd</th>
                      <th className="py-2.5 px-3 text-right">Unit Cost ({store.currencySymbol})</th>
                      <th className="py-2.5 px-3 text-center">This Shipment</th>
                      <th className="py-2.5 px-4 text-right">Remaining</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.06] text-xs">
                    {lines.map((line) => {
                      const totalAfter = line.previouslyReceivedQty + line.pendingReceiveQty;
                      const remaining = Math.max(0, line.orderedQty - totalAfter);
                      const costInputVal =
                        costInputs[line.productId] ??
                        (typeof line.unitCostCents === 'number'
                          ? (line.unitCostCents / 100).toFixed(2)
                          : '');
                      return (
                        <tr
                          key={line.productId}
                          data-testid={`po-receive-row-${line.productId}`}
                          className={line.pendingReceiveQty > 0 ? 'bg-emerald-500/[0.05]' : ''}
                        >
                          <td className="py-2.5 px-4">
                            <p className="font-medium text-[#F1F5F9]">
                              {line.productName}
                              {line.isExtra && (
                                <span className="ml-1.5 text-[10px] font-mono uppercase text-amber-300">
                                  Extra
                                </span>
                              )}
                            </p>
                            <p className="text-[11px] font-mono text-[#64748B]">{line.sku}</p>
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#94A3B8]">
                            {line.isExtra ? '—' : line.orderedQty}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#CBD5E1]">
                            {line.previouslyReceivedQty}
                          </td>
                          <td className="py-2.5 px-3 text-right">
                            <input
                              type="number"
                              min={0}
                              step="0.01"
                              value={costInputVal}
                              placeholder="0.00"
                              onChange={(e) => {
                                const raw = e.target.value;
                                setCostInputs((prev) => ({ ...prev, [line.productId]: raw }));
                                const trimmed = raw.trim();
                                const parsed = trimmed === '' ? undefined : Number.parseFloat(trimmed);
                                const nextCents =
                                  parsed !== undefined && Number.isFinite(parsed) && parsed >= 0
                                    ? Math.min(100000000, Math.round(parsed * 100))
                                    : undefined;
                                setLines((prev) =>
                                  prev.map((item) =>
                                    item.productId === line.productId
                                      ? { ...item, unitCostCents: nextCents }
                                      : item,
                                  ),
                                );
                              }}
                              aria-label={`Received unit cost for ${line.productName}`}
                              className="w-20 px-2 py-0.5 rounded glass-surface border text-right font-mono tabular-nums text-xs text-[#F1F5F9]"
                            />
                          </td>
                          <td className="py-2.5 px-3">
                            <div className="flex items-center justify-center gap-1">
                              <button
                                type="button"
                                onClick={() =>
                                  setLines((prev) =>
                                    prev.map((item) =>
                                      item.productId === line.productId
                                        ? {
                                            ...item,
                                            pendingReceiveQty: Math.max(
                                              0,
                                              item.pendingReceiveQty - 1,
                                            ),
                                          }
                                        : item,
                                    ),
                                  )
                                }
                                disabled={line.pendingReceiveQty <= 0}
                                aria-label={`Decrease received count for ${line.productName}`}
                                className="w-6 h-6 rounded glass-surface border flex items-center justify-center text-[#CBD5E1] disabled:opacity-30 cursor-pointer"
                              >
                                <Minus className="w-3 h-3" />
                              </button>
                              <input
                                type="number"
                                min={0}
                                max={1000000}
                                value={line.pendingReceiveQty}
                                onChange={(e) => {
                                  const qty = Math.max(
                                    0,
                                    Number.parseInt(e.target.value, 10) || 0,
                                  );
                                  setLines((prev) =>
                                    prev.map((item) =>
                                      item.productId === line.productId
                                        ? { ...item, pendingReceiveQty: qty }
                                        : item,
                                    ),
                                  );
                                }}
                                aria-label={`Receiving quantity for ${line.productName}`}
                                className="w-12 px-1 py-0.5 rounded glass-surface border text-center font-mono tabular-nums text-xs text-[#F1F5F9]"
                              />
                              <button
                                type="button"
                                onClick={() =>
                                  setLines((prev) =>
                                    prev.map((item) =>
                                      item.productId === line.productId
                                        ? {
                                            ...item,
                                            pendingReceiveQty: Math.min(
                                              1000000,
                                              item.pendingReceiveQty + 1,
                                            ),
                                          }
                                        : item,
                                    ),
                                  )
                                }
                                aria-label={`Increase received count for ${line.productName}`}
                                className="w-6 h-6 rounded glass-surface border flex items-center justify-center text-[#CBD5E1] hover:border-emerald-500/60 cursor-pointer"
                              >
                                <Plus className="w-3 h-3" />
                              </button>
                            </div>
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                            {line.isExtra ? (
                              <span className="text-amber-300">+{totalAfter}</span>
                            ) : remaining === 0 ? (
                              <span className="text-emerald-400 font-semibold">Done</span>
                            ) : (
                              <span className="text-[#CBD5E1]">{remaining} left</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            {commitError && (
              <div
                role="alert"
                className="p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-xs text-red-300"
              >
                {commitError}
              </div>
            )}

            <div className="p-4 rounded-xl glass-inset border space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
                <input
                  type="text"
                  value={receiptNote}
                  onChange={(e) => setReceiptNote(e.target.value)}
                  maxLength={SCHEMA_LIMITS.ADJUSTMENT_NOTE_MAX}
                  placeholder="Optional receiving note (e.g. Box 1 of 2, packing slip #...)"
                  aria-label="Receiving note"
                  className="w-full px-3 py-2 rounded-lg glass-surface border text-xs text-[#F1F5F9] focus:outline-none focus:border-amber-500"
                />
                <div className="flex flex-col gap-1.5">
                  {anyRemainingUnfulfilled && (
                    <label className="inline-flex items-center gap-2 text-xs text-[#CBD5E1] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={markComplete}
                        onChange={(e) => setMarkComplete(e.target.checked)}
                        className="accent-amber-500"
                      />
                      <span>Close PO as fully received (short-shipped)</span>
                    </label>
                  )}
                  {canManageCatalog && plan.productCostUpdates.length > 0 && (
                    <label className="inline-flex items-center gap-2 text-xs text-[#CBD5E1] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={syncCatalogCosts}
                        onChange={(e) => setSyncCatalogCosts(e.target.checked)}
                        className="accent-amber-500"
                      />
                      <span>Sync entered unit costs to catalog products</span>
                    </label>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                <p className="text-xs text-[#94A3B8]">
                  Will increment{' '}
                  <strong className="font-mono tabular-nums text-[#F1F5F9]">
                    {plan.totalUnitsReceived}
                  </strong>{' '}
                  unit{plan.totalUnitsReceived === 1 ? '' : 's'} across{' '}
                  <strong className="font-mono tabular-nums text-[#F1F5F9]">
                    {plan.stockUpdates.length}
                  </strong>{' '}
                  SKU{plan.stockUpdates.length === 1 ? '' : 's'} as{' '}
                  <span className="text-emerald-400 font-medium">restock</span> entries
                  {queuedReceiptCostCents > 0 && (
                    <>
                      {' '}
                      · Est. Receipt Cost{' '}
                      <strong className="font-mono tabular-nums text-amber-300">
                        {formatCents(queuedReceiptCostCents, store.currencySymbol)}
                      </strong>
                    </>
                  )}
                  .
                </p>

                <button
                  type="button"
                  onClick={() => void handleCommitReceipt()}
                  disabled={
                    committing ||
                    !isOnline ||
                    (plan.totalUnitsReceived === 0 && !markComplete)
                  }
                  className="px-5 py-2.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-slate-950 font-semibold text-xs cursor-pointer whitespace-nowrap"
                >
                  {committing
                    ? 'Committing Stock...'
                    : `Commit Received Stock (${plan.totalUnitsReceived})`}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
