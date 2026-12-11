import React, { useEffect, useMemo, useRef, useState } from 'react';
import { BrowserCodeReader, BrowserMultiFormatReader, IScannerControls } from '@zxing/browser';
import {
  AlertTriangle,
  ArrowLeft,
  Camera,
  CheckCircle2,
  Flashlight,
  Link2,
  Plus,
  RefreshCw,
  ScanBarcode,
  Search,
  Smartphone,
  Vibrate,
  VibrateOff,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { BarcodeMatchSource, productMatchesSearchQuery } from '../lib/barcodeMatching';
import { formatCents } from '../lib/format';
import { isHapticsSupported, primeScannerAudio } from '../lib/scannerAudio';
import { useScannerHubOptional } from '../context/ScannerHubContext';
import { Product, Store } from '../types/pos';
import { ScanBannerState } from './CameraScannerModal';

export interface RecentScanEntry {
  id: string;
  code: string;
  productName: string;
  sku: string;
  status: 'added' | 'mapped_added' | 'out_of_stock' | 'inactive' | 'unknown';
  matchSource: BarcodeMatchSource | null;
  timeLabel: string;
}

interface RegisterScanWorkspaceProps {
  store: Store;
  activeProducts: Product[];
  cartQtyByProduct: Map<string, number>;
  isOnline: boolean;
  canManageCatalog: boolean;
  scannerMuted: boolean;
  hapticsEnabled: boolean;
  liveScanResult: ScanBannerState | null;
  lastMatchSource: BarcodeMatchSource | null;
  scanPulseNonce: number;
  recentScans: RecentScanEntry[];
  onToggleMute: () => void;
  onToggleHaptics: () => void;
  onScan: (code: string) => void;
  onMapVendorBarcode: (unknownCode: string, targetProduct: Product) => Promise<void>;
  onEditModifiers: (product: Product, cartKey: string) => void;
  onQuickCreate?: (code: string) => void;
  onExitScanMode: () => void;
}

const MATCH_SOURCE_LABEL: Record<BarcodeMatchSource, string> = {
  barcode: 'Primary Barcode',
  vendor_barcode: 'Vendor Barcode',
  sku: 'SKU Code',
};

export function RegisterScanWorkspace({
  store,
  activeProducts,
  cartQtyByProduct,
  isOnline,
  canManageCatalog,
  scannerMuted,
  hapticsEnabled,
  liveScanResult,
  lastMatchSource,
  scanPulseNonce,
  recentScans,
  onToggleMute,
  onToggleHaptics,
  onScan,
  onMapVendorBarcode,
  onEditModifiers,
  onQuickCreate,
  onExitScanMode,
}: RegisterScanWorkspaceProps) {
  const hub = useScannerHubOptional();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const controlsRef = useRef<IScannerControls | null>(null);
  const onScanRef = useRef(onScan);
  const lastScanRef = useRef<{ code: string; at: number }>({ code: '', at: 0 });
  onScanRef.current = onScan;

  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState('');
  const [continuous, setContinuous] = useState(true);
  const continuousRef = useRef(continuous);
  continuousRef.current = continuous;

  const [cameraStatus, setCameraStatus] = useState<'starting' | 'active' | 'error'>('starting');
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [justDecoded, setJustDecoded] = useState(false);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [manualCode, setManualCode] = useState('');
  const [scanCount, setScanCount] = useState(0);

  // Subtle green pulse animation state triggered whenever a scanned/mapped item enters the cart
  const [isPulsing, setIsPulsing] = useState(false);
  const prevPulseNonceRef = useRef(scanPulseNonce);

  // Unknown-barcode SKU mapper state
  const [skuQuery, setSkuQuery] = useState('');
  const [mappingProductId, setMappingProductId] = useState<string | null>(null);
  const [mappingError, setMappingError] = useState<string | null>(null);

  useEffect(() => {
    if (scanPulseNonce > prevPulseNonceRef.current) {
      prevPulseNonceRef.current = scanPulseNonce;
      setIsPulsing(true);
      const timer = window.setTimeout(() => {
        setIsPulsing(false);
      }, 700);
      return () => window.clearTimeout(timer);
    }
    prevPulseNonceRef.current = scanPulseNonce;
  }, [scanPulseNonce]);

  useEffect(() => {
    if (!justDecoded) return;
    const timer = window.setTimeout(() => setJustDecoded(false), 320);
    return () => window.clearTimeout(timer);
  }, [justDecoded]);

  useEffect(() => {
    if (liveScanResult?.kind === 'unknown') {
      setMappingError(null);
      setSkuQuery('');
    }
  }, [liveScanResult]);

  useEffect(() => {
    let active = true;
    async function loadDevices() {
      try {
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return;
        const list = await BrowserCodeReader.listVideoInputDevices();
        if (active) setDevices(list);
      } catch {
        // Ignore enumeration errors until camera permission resolves
      }
    }
    void loadDevices();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const reader = new BrowserMultiFormatReader();

    async function startScanner() {
      if (!videoRef.current) return;
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setCameraStatus('error');
        setCameraError(
          'Camera access is unavailable in this browser. Use the manual entry bar or USB scanner below.',
        );
        setTorchSupported(false);
        setTorchOn(false);
        return;
      }

      setCameraStatus('starting');
      setCameraError(null);
      setTorchSupported(false);
      setTorchOn(false);

      try {
        controlsRef.current?.stop();
        controlsRef.current = null;

        const handleDecoded = (codeRaw: string) => {
          const code = codeRaw.trim();
          if (!code) return;
          const now = Date.now();
          if (lastScanRef.current.code === code && now - lastScanRef.current.at < 1800) {
            return;
          }
          lastScanRef.current = { code, at: now };
          setScanCount((c) => c + 1);
          setJustDecoded(true);
          onScanRef.current(code);

          if (!continuousRef.current) {
            controlsRef.current?.stop();
            onExitScanMode();
          }
        };

        const controls = selectedDeviceId
          ? await reader.decodeFromVideoDevice(
              selectedDeviceId,
              videoRef.current,
              (result) => {
                if (result) handleDecoded(result.getText());
              },
            )
          : await reader.decodeFromConstraints(
              { video: { facingMode: { ideal: 'environment' } } },
              videoRef.current,
              (result) => {
                if (result) handleDecoded(result.getText());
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
          const caps = controls.streamVideoCapabilitiesGet?.((track) => [track]) as
            | (MediaTrackCapabilities & { torch?: boolean })
            | undefined;
          if (caps && 'torch' in caps && Boolean(caps.torch)) {
            hasTorch = true;
          } else if (videoRef.current?.srcObject instanceof MediaStream) {
            const track = videoRef.current.srcObject.getVideoTracks()[0];
            if (track) {
              hasTorch = BrowserCodeReader.mediaStreamIsTorchCompatibleTrack(track);
            }
          }
        } catch {
          hasTorch = false;
        }
        if (!cancelled) {
          setTorchSupported(hasTorch && Boolean(controls.switchTorch));
        }

        const refreshed = await BrowserCodeReader.listVideoInputDevices().catch(() => []);
        if (!cancelled && refreshed.length > 0) {
          setDevices(refreshed);
        }
      } catch (err) {
        if (cancelled) return;
        setCameraStatus('error');
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.toLowerCase().includes('permission') || msg.toLowerCase().includes('notallowed')) {
          setCameraError(
            'Camera permission was denied. Allow camera access or enter/scan a barcode manually below.',
          );
        } else if (msg.toLowerCase().includes('notfound') || msg.toLowerCase().includes('device')) {
          setCameraError(
            'No camera detected on this device. Connect a camera or enter a barcode manually below.',
          );
        } else {
          setCameraError(
            'Unable to start camera preview. Enter a barcode manually or use a USB scanner below.',
          );
        }
      }
    }

    void startScanner();

    return () => {
      cancelled = true;
      if (controlsRef.current?.switchTorch) {
        void controlsRef.current.switchTorch(false).catch(() => {});
      }
      controlsRef.current?.stop();
      controlsRef.current = null;
      BrowserCodeReader.releaseAllStreams();
    };
  }, [selectedDeviceId, onExitScanMode]);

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

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = manualCode.trim();
    if (!trimmed) return;
    primeScannerAudio();
    setScanCount((c) => c + 1);
    setJustDecoded(true);
    onScan(trimmed);
    setManualCode('');
  };

  const mappableProducts = useMemo(() => {
    return activeProducts
      .filter((p) => productMatchesSearchQuery(p, skuQuery))
      .slice(0, 6);
  }, [activeProducts, skuQuery]);

  const handleMapClick = async (unknownCode: string, target: Product) => {
    primeScannerAudio();
    setMappingError(null);
    setMappingProductId(target.id);
    try {
      await onMapVendorBarcode(unknownCode, target);
      setSkuQuery('');
    } catch (err) {
      setMappingError(
        err instanceof Error ? err.message : 'Unable to save vendor barcode mapping.',
      );
    } finally {
      setMappingProductId(null);
    }
  };

  return (
    <div
      data-testid="register-scan-workspace"
      data-scan-pulsing={isPulsing ? 'true' : 'false'}
      data-pulse-nonce={scanPulseNonce}
      className={`relative rounded-xl glass-panel border transition-colors duration-200 overflow-hidden ${
        isPulsing ? 'border-emerald-500/70' : ''
      }`}
    >
      {isPulsing && (
        <div
          key={scanPulseNonce}
          data-testid="scan-workspace-pulse-ring"
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 rounded-xl border-2 scan-workspace-pulse z-10"
        />
      )}

      {/* Workspace Header */}
      <div className="px-4 py-3 border-b border-white/[0.08] glass-inset flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2 min-w-0 text-xs">
          <ScanBarcode className="w-4 h-4 text-emerald-400 shrink-0" />
          <h2 className="text-sm font-semibold text-[#F1F5F9] whitespace-nowrap">
            Barcode Scan Workspace
          </h2>
          <span className="text-[#475569]" aria-hidden="true">
            ·
          </span>
          <span className="font-mono tabular-nums text-[#94A3B8] whitespace-nowrap">
            {scanCount} scanned
          </span>
          <span className="hidden sm:inline text-[#475569]" aria-hidden="true">
            ·
          </span>
          <span className="hidden sm:inline text-[11px] text-[#64748B] whitespace-nowrap">
            UPC · EAN · Code 128 · QR · Vendor Aliases
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {devices.length > 1 && (
            <select
              value={selectedDeviceId}
              onChange={(e) => setSelectedDeviceId(e.target.value)}
              aria-label="Select camera"
              className="px-2.5 py-1.5 rounded-lg glass-surface border text-xs text-[#F1F5F9] focus:outline-none focus:border-amber-500 max-w-[170px]"
            >
              <option value="">Default Rear Camera</option>
              {devices.map((d, idx) => (
                <option key={d.deviceId} value={d.deviceId}>
                  {d.label || `Camera ${idx + 1}`}
                </option>
              ))}
            </select>
          )}

          <label className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg glass-surface border text-xs text-[#CBD5E1] cursor-pointer whitespace-nowrap shrink-0">
            <input
              type="checkbox"
              checked={continuous}
              onChange={(e) => setContinuous(e.target.checked)}
              className="accent-emerald-500"
            />
            <span>Continuous</span>
          </label>

          <button
            type="button"
            onClick={() => void handleToggleTorch()}
            disabled={!torchSupported || cameraStatus !== 'active'}
            className={`px-2.5 py-1.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
              !torchSupported || cameraStatus !== 'active'
                ? 'border-white/10 text-[#64748B] opacity-50 cursor-not-allowed'
                : torchOn
                  ? 'bg-amber-500/15 border-amber-500 text-amber-300 cursor-pointer'
                  : 'glass-surface text-[#CBD5E1] hover:border-amber-500/60 cursor-pointer'
            }`}
          >
            <Flashlight className="w-3.5 h-3.5 shrink-0" />
            <span>{torchOn ? 'Torch On' : 'Torch'}</span>
          </button>

          <button
            type="button"
            data-testid="scan-workspace-sound-toggle"
            onClick={() => {
              primeScannerAudio();
              onToggleMute();
            }}
            aria-pressed={!scannerMuted}
            aria-label={scannerMuted ? 'Unmute scan sound' : 'Mute scan sound'}
            title={scannerMuted ? 'Scan sound muted' : 'Scan sound enabled'}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/70 ${
              scannerMuted
                ? 'glass-surface text-[#64748B] hover:text-[#CBD5E1]'
                : 'glass-surface border-amber-500/45 text-amber-300 hover:border-amber-400'
            }`}
          >
            {scannerMuted ? (
              <VolumeX className="w-3.5 h-3.5 shrink-0" />
            ) : (
              <Volume2 className="w-3.5 h-3.5 shrink-0" />
            )}
            <span>{scannerMuted ? 'Sound Off' : 'Sound On'}</span>
          </button>

          <button
            type="button"
            data-testid="scan-workspace-haptics-toggle"
            onClick={onToggleHaptics}
            aria-pressed={hapticsEnabled}
            aria-label={hapticsEnabled ? 'Disable scan vibration' : 'Enable scan vibration'}
            title={
              !isHapticsSupported()
                ? hapticsEnabled
                  ? 'Scan vibration enabled (unsupported on this browser)'
                  : 'Scan vibration disabled (unsupported on this browser)'
                : hapticsEnabled
                  ? 'Scan vibration enabled'
                  : 'Scan vibration disabled'
            }
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/70 ${
              hapticsEnabled
                ? 'glass-surface border-emerald-500/45 text-emerald-300 hover:border-emerald-400'
                : 'glass-surface text-[#64748B] hover:text-[#CBD5E1]'
            }`}
          >
            {hapticsEnabled ? (
              <Vibrate className="w-3.5 h-3.5 shrink-0" />
            ) : (
              <VibrateOff className="w-3.5 h-3.5 shrink-0" />
            )}
            <span>{hapticsEnabled ? 'Vibrate On' : 'Vibrate Off'}</span>
          </button>

          {hub && (
            <button
              type="button"
              data-testid="scan-workspace-open-hub-btn"
              onClick={() => hub.setHubModalOpen(true)}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                hub.connectedDeviceSummary.phoneConnected ||
                hub.connectedDeviceSummary.serialConnected
                  ? 'glass-surface border-emerald-500/45 text-emerald-300 hover:border-emerald-400'
                  : 'glass-surface text-[#CBD5E1] hover:border-amber-500/60 hover:text-[#F1F5F9]'
              }`}
            >
              <Smartphone className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span>External Scanners</span>
              {(hub.connectedDeviceSummary.phoneConnected ||
                hub.connectedDeviceSummary.serialConnected) && (
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" aria-hidden="true" />
              )}
            </button>
          )}

          <button
            type="button"
            onClick={onExitScanMode}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg glass-surface border text-xs font-medium text-[#CBD5E1] hover:text-[#F1F5F9] hover:border-white/25 cursor-pointer whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Catalog Grid</span>
          </button>
        </div>
      </div>

      {/* Camera Viewfinder + Live Controls */}
      <div className="p-4 space-y-4">
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
          {/* Left: Viewfinder & Manual Entry */}
          <div className="xl:col-span-6 space-y-3">
            <div
              className={`relative w-full aspect-[16/10] max-h-[280px] rounded-xl overflow-hidden glass-inset border flex items-center justify-center transition-colors ${
                justDecoded || isPulsing ? 'border-emerald-400' : ''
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
                  <span>Starting camera feed...</span>
                </div>
              )}

              {cameraStatus === 'active' && (
                <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-6">
                  <div className="w-full max-w-[260px] h-24 relative">
                    <span
                      className={`absolute top-0 left-0 w-5 h-5 border-t-2 border-l-2 rounded-tl transition-colors ${
                        justDecoded || isPulsing ? 'border-emerald-400' : 'border-amber-400'
                      }`}
                    />
                    <span
                      className={`absolute top-0 right-0 w-5 h-5 border-t-2 border-r-2 rounded-tr transition-colors ${
                        justDecoded || isPulsing ? 'border-emerald-400' : 'border-amber-400'
                      }`}
                    />
                    <span
                      className={`absolute bottom-0 left-0 w-5 h-5 border-b-2 border-l-2 rounded-bl transition-colors ${
                        justDecoded || isPulsing ? 'border-emerald-400' : 'border-amber-400'
                      }`}
                    />
                    <span
                      className={`absolute bottom-0 right-0 w-5 h-5 border-b-2 border-r-2 rounded-br transition-colors ${
                        justDecoded || isPulsing ? 'border-emerald-400' : 'border-amber-400'
                      }`}
                    />
                    <div
                      className={`absolute inset-x-3 top-1/2 h-px transition-colors ${
                        justDecoded || isPulsing ? 'bg-emerald-400' : 'bg-amber-400/75'
                      }`}
                    />
                  </div>
                </div>
              )}

              {cameraStatus === 'error' && (
                <div className="p-5 text-center space-y-3 max-w-xs">
                  <Camera className="w-6 h-6 text-[#64748B] mx-auto" />
                  <p className="text-xs text-[#CBD5E1] leading-relaxed">{cameraError}</p>
                  {hub && (
                    <button
                      type="button"
                      data-testid="scan-workspace-fallback-open-hub-btn"
                      onClick={() => hub.setHubModalOpen(true)}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs cursor-pointer whitespace-nowrap"
                    >
                      <Smartphone className="w-3.5 h-3.5 shrink-0" />
                      <span>Pair Phone Camera or External Scanner</span>
                    </button>
                  )}
                </div>
              )}
            </div>

            <form onSubmit={handleManualSubmit} className="flex items-center gap-2">
              <input
                type="text"
                data-testid="scan-workspace-manual-input"
                value={manualCode}
                onChange={(e) => setManualCode(e.target.value)}
                placeholder="Type or paste SKU / vendor barcode..."
                maxLength={64}
                aria-label="Enter barcode manually"
                className="flex-1 min-w-0 px-3 py-2 rounded-lg glass-inset border text-xs font-mono text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-amber-500"
              />
              <button
                type="submit"
                disabled={!manualCode.trim()}
                className="px-3.5 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-slate-950 font-semibold text-xs transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                Scan Code
              </button>
            </form>
          </div>

          {/* Right: Live Match Status OR Unrecognized Barcode SKU Mapper */}
          <div className="xl:col-span-6 space-y-3">
            {!liveScanResult ? (
              <div className="p-4 rounded-xl glass-inset border space-y-1.5">
                <p className="text-xs font-semibold text-[#F1F5F9]">Ready to Scan</p>
                <p className="text-xs text-[#94A3B8] leading-relaxed">
                  Align a product barcode, internal SKU label, or mapped vendor barcode inside the frame. Matched items are added straight to the ticket on the right.
                </p>
              </div>
            ) : liveScanResult.kind === 'matched' ? (
              <div
                data-testid="scan-workspace-matched-card"
                className="p-4 rounded-xl glass-inset border border-emerald-500/45 space-y-2"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-2.5 min-w-0">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-[#F1F5F9] truncate">
                        {liveScanResult.product.name}
                      </p>
                      <p className="text-xs text-[#94A3B8] mt-0.5 flex flex-wrap items-center gap-1.5">
                        <span className="font-mono text-[#CBD5E1]">{liveScanResult.code}</span>
                        {lastMatchSource && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-emerald-400 font-medium">
                              {MATCH_SOURCE_LABEL[lastMatchSource]}
                            </span>
                          </>
                        )}
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums text-amber-300">
                          {formatCents(liveScanResult.product.priceCents, store.currencySymbol)}
                        </span>
                      </p>
                    </div>
                  </div>
                  <span className="text-xs font-mono tabular-nums text-emerald-300 whitespace-nowrap shrink-0">
                    {cartQtyByProduct.get(liveScanResult.product.id) ?? 1} in ticket
                  </span>
                </div>

                {liveScanResult.hasModifiers && (
                  <div className="pt-1">
                    <button
                      type="button"
                      onClick={() =>
                        onEditModifiers(liveScanResult.product, liveScanResult.cartKey)
                      }
                      className="px-2.5 py-1 rounded-md glass-surface border hover:border-amber-500/60 text-xs font-medium text-amber-300 cursor-pointer whitespace-nowrap"
                    >
                      Change Options
                    </button>
                  </div>
                )}
              </div>
            ) : liveScanResult.kind === 'unknown' ? (
              <div
                data-testid="unknown-barcode-mapper"
                className="p-4 rounded-xl glass-inset border border-amber-500/55 space-y-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex items-start gap-2 min-w-0">
                    <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-[#F1F5F9]">
                        Unrecognized Vendor Barcode
                      </p>
                      <p className="text-xs text-[#94A3B8] mt-0.5">
                        Code{' '}
                        <span className="font-mono text-amber-300">{liveScanResult.code}</span>{' '}
                        is not mapped to an inventory SKU.
                      </p>
                    </div>
                  </div>
                  {canManageCatalog && onQuickCreate && (
                    <button
                      type="button"
                      onClick={() => onQuickCreate(liveScanResult.code)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg glass-surface border border-amber-500/40 text-[11px] font-medium text-amber-300 hover:bg-amber-500/10 cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <Plus className="w-3 h-3" />
                      <span>Quick-Create SKU</span>
                    </button>
                  )}
                </div>

                {canManageCatalog ? (
                  <div className="space-y-2.5">
                    {!isOnline && (
                      <p className="text-[11px] text-amber-300">
                        Offline mode active. Reconnect to save new vendor barcode mappings.
                      </p>
                    )}

                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        data-testid="map-sku-search"
                        value={skuQuery}
                        onChange={(e) => setSkuQuery(e.target.value)}
                        placeholder="Search existing SKU or item name to map..."
                        aria-label="Search existing SKU to map barcode"
                        className="w-full pl-8 pr-3 py-2 rounded-lg glass-surface border text-xs text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-amber-500"
                      />
                    </div>

                    {mappingError && (
                      <p role="alert" className="text-xs text-red-400">
                        {mappingError}
                      </p>
                    )}

                    <div className="rounded-lg glass-surface border divide-y divide-white/[0.06] max-h-48 overflow-y-auto">
                      {mappableProducts.length === 0 ? (
                        <div className="px-3 py-4 text-center text-xs text-[#64748B]">
                          No active products match "{skuQuery}". Try Quick-Create SKU above.
                        </div>
                      ) : (
                        mappableProducts.map((item) => {
                          const busy = mappingProductId === item.id;
                          return (
                            <div
                              key={item.id}
                              data-testid={`map-sku-option-${item.id}`}
                              className="px-3 py-2 flex items-center justify-between gap-2 text-xs"
                            >
                              <div className="min-w-0">
                                <p className="font-medium text-[#F1F5F9] truncate">{item.name}</p>
                                <p className="text-[11px] text-[#94A3B8] font-mono truncate">
                                  {item.sku} ·{' '}
                                  {formatCents(item.priceCents, store.currencySymbol)}
                                  {item.vendorBarcodes && item.vendorBarcodes.length > 0
                                    ? ` · ${item.vendorBarcodes.length} vendor alias${item.vendorBarcodes.length === 1 ? '' : 'es'}`
                                    : ''}
                                </p>
                              </div>
                              <button
                                type="button"
                                disabled={!isOnline || Boolean(mappingProductId)}
                                onClick={() => void handleMapClick(liveScanResult.code, item)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-slate-950 font-semibold text-[11px] cursor-pointer whitespace-nowrap shrink-0"
                              >
                                <Link2 className="w-3 h-3" />
                                <span>{busy ? 'Mapping...' : 'Map & Add'}</span>
                              </button>
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-[#94A3B8]">
                    Ask a store manager or owner to map this vendor barcode to an inventory SKU.
                  </p>
                )}
              </div>
            ) : liveScanResult.kind === 'out_of_stock' ? (
              <div className="p-4 rounded-xl glass-inset border border-red-500/50 flex items-center gap-2.5 text-xs text-red-200">
                <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
                <span>
                  Out of stock: <strong className="text-[#F1F5F9]">{liveScanResult.product.name}</strong> (
                  <span className="font-mono tabular-nums">{liveScanResult.product.stockQty}</span> left)
                </span>
              </div>
            ) : (
              <div className="p-4 rounded-xl glass-inset border border-amber-500/50 flex items-center gap-2.5 text-xs text-[#F1F5F9]">
                <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                <span>
                  <strong>{liveScanResult.product.name}</strong> is hidden in Inventory.
                </span>
              </div>
            )}

            {/* Recent Scan Activity Strip */}
            {recentScans.length > 0 && (
              <div className="rounded-xl glass-inset border overflow-hidden">
                <div className="px-3.5 py-2 border-b border-white/[0.06] flex items-center justify-between text-[11px] text-[#94A3B8]">
                  <span className="font-medium text-[#CBD5E1]">Recent Session Scans</span>
                  <span className="font-mono tabular-nums">{recentScans.length}</span>
                </div>
                <div className="divide-y divide-white/[0.05] max-h-40 overflow-y-auto">
                  {recentScans.map((item) => (
                    <div
                      key={item.id}
                      className="px-3.5 py-2 flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="font-medium text-[#F1F5F9] truncate">{item.productName}</p>
                        <p className="text-[11px] text-[#64748B] font-mono truncate">
                          {item.code}
                          {item.sku ? ` · ${item.sku}` : ''}
                        </p>
                      </div>
                      <div className="text-right shrink-0">
                        <span
                          className={`text-[11px] font-medium ${
                            item.status === 'added' || item.status === 'mapped_added'
                              ? 'text-emerald-400'
                              : item.status === 'unknown'
                                ? 'text-amber-300'
                                : 'text-red-400'
                          }`}
                        >
                          {item.status === 'mapped_added'
                            ? 'Mapped & Added'
                            : item.status === 'added'
                              ? 'Added'
                              : item.status === 'unknown'
                                ? 'Unmapped'
                                : item.status === 'out_of_stock'
                                  ? 'Out of Stock'
                                  : 'Hidden'}
                        </span>
                        <p className="text-[10px] font-mono tabular-nums text-[#64748B]">
                          {item.timeLabel}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
