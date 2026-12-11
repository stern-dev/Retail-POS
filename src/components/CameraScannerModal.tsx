import React, { useEffect, useRef, useState } from 'react';
import { BrowserCodeReader, BrowserMultiFormatReader, IScannerControls } from '@zxing/browser';
import { AlertTriangle, Camera, CheckCircle2, Flashlight, RefreshCw, ScanBarcode, Smartphone, X } from 'lucide-react';
import { Product } from '../types/pos';
import { formatCents } from '../lib/format';
import { useScannerHubOptional } from '../context/ScannerHubContext';

export type ScanBannerState =
  | {
      kind: 'matched';
      code: string;
      product: Product;
      cartKey: string;
      hasModifiers: boolean;
    }
  | {
      kind: 'out_of_stock';
      code: string;
      product: Product;
    }
  | {
      kind: 'inactive';
      code: string;
      product: Product;
    }
  | {
      kind: 'unknown';
      code: string;
    };

interface CameraScannerModalProps {
  title?: string;
  mode?: 'modal' | 'floating';
  allowContinuous?: boolean;
  defaultContinuous?: boolean;
  currencySymbol?: string;
  liveScanResult?: ScanBannerState | null;
  onEditModifiers?: (product: Product, cartKey: string) => void;
  onQuickCreate?: (code: string) => void;
  onScan: (code: string) => void;
  onClose: () => void;
}

export function CameraScannerModal({
  title = 'Camera Scanner',
  mode = 'modal',
  allowContinuous = true,
  defaultContinuous,
  currencySymbol = '$',
  liveScanResult = null,
  onEditModifiers,
  onQuickCreate,
  onScan,
  onClose,
}: CameraScannerModalProps) {
  const hub = useScannerHubOptional();
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const controlsRef = useRef<IScannerControls | null>(null);
  const onScanRef = useRef(onScan);
  const onCloseRef = useRef(onClose);
  const lastScanRef = useRef<{ code: string; at: number }>({ code: '', at: 0 });

  onScanRef.current = onScan;
  onCloseRef.current = onClose;

  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');
  const [continuous, setContinuous] = useState<boolean>(
    defaultContinuous !== undefined ? defaultContinuous : mode === 'floating',
  );
  const continuousRef = useRef(continuous);
  continuousRef.current = continuous;

  const [cameraStatus, setCameraStatus] = useState<'starting' | 'active' | 'error'>('starting');
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [lastScannedCode, setLastScannedCode] = useState<string | null>(null);
  const [scanCount, setScanCount] = useState(0);
  const [justDecoded, setJustDecoded] = useState(false);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);
  const [manualCode, setManualCode] = useState('');

  useEffect(() => {
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onCloseRef.current();
      }
    };
    window.addEventListener('keydown', handleEsc);
    return () => window.removeEventListener('keydown', handleEsc);
  }, []);

  useEffect(() => {
    if (!justDecoded) return;
    const timer = window.setTimeout(() => setJustDecoded(false), 320);
    return () => window.clearTimeout(timer);
  }, [justDecoded]);

  useEffect(() => {
    let active = true;

    async function loadDevices() {
      try {
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
          return;
        }
        const list = await BrowserCodeReader.listVideoInputDevices();
        if (!active) return;
        setDevices(list);
      } catch {
        // Ignore device enumeration errors until stream permission is checked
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
        setCameraError('Camera access is not supported in this browser.');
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
          if (
            lastScanRef.current.code === code &&
            now - lastScanRef.current.at < 1800
          ) {
            return;
          }
          lastScanRef.current = { code, at: now };
          setLastScannedCode(code);
          setScanCount((c) => c + 1);
          setJustDecoded(true);
          onScanRef.current(code);

          if (!continuousRef.current) {
            controlsRef.current?.stop();
            onCloseRef.current();
          }
        };

        const controls = selectedDeviceId
          ? await reader.decodeFromVideoDevice(
              selectedDeviceId,
              videoRef.current,
              (result) => {
                if (result) {
                  handleDecoded(result.getText());
                }
              },
            )
          : await reader.decodeFromConstraints(
              { video: { facingMode: { ideal: 'environment' } } },
              videoRef.current,
              (result) => {
                if (result) {
                  handleDecoded(result.getText());
                }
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
            'Camera permission was denied. Allow camera access or type/paste a barcode below.',
          );
        } else if (msg.toLowerCase().includes('notfound') || msg.toLowerCase().includes('device')) {
          setCameraError(
            'No camera detected on this device. Connect a camera or enter a barcode below.',
          );
        } else {
          setCameraError('Unable to start camera preview. Enter a barcode manually below.');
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
  }, [selectedDeviceId]);

  const handleToggleTorch = async () => {
    if (!torchSupported || !controlsRef.current?.switchTorch || cameraStatus !== 'active') {
      return;
    }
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
    setScanCount((c) => c + 1);
    setJustDecoded(true);
    setLastScannedCode(trimmed);
    onScan(trimmed);
    setManualCode('');
    if (!continuous) {
      onClose();
    }
  };

  const cardBody = (
    <div
      className={
        mode === 'floating'
          ? 'w-full glass-modal border rounded-xl overflow-hidden flex flex-col shadow-2xl max-h-[82vh]'
          : 'w-full max-w-lg glass-modal border rounded-xl overflow-hidden flex flex-col'
      }
    >
      {/* Header */}
      <div className="px-4 py-3 border-b border-white/10 flex items-center justify-between gap-2 glass-inset">
        <div className="flex items-center gap-2 min-w-0">
          <Camera className="w-4 h-4 text-amber-400 shrink-0" />
          <h2 className="text-sm font-semibold text-[#F1F5F9] truncate">{title}</h2>
          {mode === 'floating' && (
            <>
              <span className="text-[#64748B]" aria-hidden="true">
                ·
              </span>
              <span className="text-xs font-mono tabular-nums text-[#94A3B8] whitespace-nowrap shrink-0">
                {scanCount} scanned
              </span>
            </>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {hub && (
            <button
              type="button"
              data-testid="camera-modal-open-hub-btn"
              onClick={() => {
                onClose();
                hub.setHubModalOpen(true);
              }}
              className="px-2.5 py-1.5 rounded-lg glass-surface border border-white/10 hover:border-amber-500/60 text-xs font-medium text-[#CBD5E1] hover:text-[#F1F5F9] inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Smartphone className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span>Pair Phone / USB</span>
              {(hub.connectedDeviceSummary.phoneConnected ||
                hub.connectedDeviceSummary.serialConnected) && (
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" aria-hidden="true" />
              )}
            </button>
          )}

          <button
            type="button"
            onClick={() => void handleToggleTorch()}
            disabled={!torchSupported || cameraStatus !== 'active'}
            title={
              torchSupported
                ? torchOn
                  ? 'Turn flashlight off'
                  : 'Turn flashlight on'
                : 'Torch unavailable on this camera'
            }
            className={`px-2.5 py-1.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
              !torchSupported || cameraStatus !== 'active'
                ? 'border-white/10 text-[#64748B] opacity-50 cursor-not-allowed'
                : torchOn
                  ? 'bg-amber-500/15 border-amber-500 text-amber-400 cursor-pointer'
                  : 'glass-surface text-[#CBD5E1] hover:border-amber-500/60 cursor-pointer'
            }`}
          >
            <Flashlight className="w-3.5 h-3.5 shrink-0" />
            <span>{torchOn ? 'Torch On' : 'Torch'}</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-white/10 transition-colors cursor-pointer"
            aria-label="Close scanner"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div className="p-4 space-y-3 overflow-y-auto">
        {/* Camera Selector + Multi-Item Toggle */}
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          {devices.length > 1 ? (
            <select
              value={selectedDeviceId}
              onChange={(e) => setSelectedDeviceId(e.target.value)}
              aria-label="Select camera"
              className="flex-1 min-w-[160px] px-2.5 py-1.5 rounded-lg glass-inset border text-xs text-[#F1F5F9] focus:outline-none focus:border-amber-500"
            >
              <option value="">Default Rear Camera</option>
              {devices.map((d, idx) => (
                <option key={d.deviceId} value={d.deviceId}>
                  {d.label || `Camera ${idx + 1}`}
                </option>
              ))}
            </select>
          ) : (
            <span className="text-[11px] text-[#94A3B8]">
              UPC · EAN · Code 128 · QR
            </span>
          )}

          {allowContinuous && (
            <label className="inline-flex items-center gap-1.5 text-xs text-[#CBD5E1] cursor-pointer whitespace-nowrap shrink-0">
              <input
                type="checkbox"
                checked={continuous}
                onChange={(e) => setContinuous(e.target.checked)}
                className="accent-amber-500"
              />
              Multi-Item Mode
            </label>
          )}
        </div>

        {/* Video Viewfinder */}
        <div
          className={`relative w-full rounded-xl overflow-hidden glass-inset border transition-colors duration-150 flex items-center justify-center ${
            mode === 'floating' ? 'aspect-[16/10]' : 'aspect-[4/3]'
          } ${justDecoded ? 'border-emerald-400' : ''}`}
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
              <span>Starting camera...</span>
            </div>
          )}

          {cameraStatus === 'active' && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-6">
              <div className="w-full max-w-[240px] h-24 relative">
                <span
                  className={`absolute top-0 left-0 w-5 h-5 border-t-2 border-l-2 rounded-tl transition-colors ${
                    justDecoded ? 'border-emerald-400' : 'border-amber-400'
                  }`}
                />
                <span
                  className={`absolute top-0 right-0 w-5 h-5 border-t-2 border-r-2 rounded-tr transition-colors ${
                    justDecoded ? 'border-emerald-400' : 'border-amber-400'
                  }`}
                />
                <span
                  className={`absolute bottom-0 left-0 w-5 h-5 border-b-2 border-l-2 rounded-bl transition-colors ${
                    justDecoded ? 'border-emerald-400' : 'border-amber-400'
                  }`}
                />
                <span
                  className={`absolute bottom-0 right-0 w-5 h-5 border-b-2 border-r-2 rounded-br transition-colors ${
                    justDecoded ? 'border-emerald-400' : 'border-amber-400'
                  }`}
                />
                <div
                  className={`absolute inset-x-3 top-1/2 h-px transition-colors ${
                    justDecoded ? 'bg-emerald-400' : 'bg-amber-400/70'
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
                  data-testid="camera-fallback-open-hub-btn"
                  onClick={() => {
                    onClose();
                    hub.setHubModalOpen(true);
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs cursor-pointer whitespace-nowrap"
                >
                  <ScanBarcode className="w-3.5 h-3.5 shrink-0" />
                  <span>Connect Phone Camera or External Scanner</span>
                </button>
              )}
            </div>
          )}
        </div>

        {/* Live Matched Item Toast (Floating Mode) */}
        {mode === 'floating' && (
          <div
            className={`px-3 py-2.5 rounded-lg border text-xs flex items-center justify-between gap-2 ${
              !liveScanResult
                ? 'glass-inset text-[#94A3B8]'
                : liveScanResult.kind === 'matched'
                  ? 'glass-inset border-emerald-500/50 text-[#F1F5F9]'
                  : liveScanResult.kind === 'unknown'
                    ? 'glass-inset border-amber-500/60 text-[#F1F5F9]'
                    : 'glass-inset border-red-500/50 text-red-200'
            }`}
          >
            {!liveScanResult ? (
              <span className="truncate">
                Hold item barcode in reticle · Ticket stays live on right
              </span>
            ) : liveScanResult.kind === 'matched' ? (
              <>
                <div className="flex items-center gap-2 min-w-0">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  <p className="truncate">
                    <span className="font-semibold">{liveScanResult.product.name}</span>
                    <span className="text-[#64748B] mx-1.5">·</span>
                    <span className="font-mono tabular-nums text-amber-400">
                      {formatCents(liveScanResult.product.priceCents, currencySymbol)}
                    </span>
                  </p>
                </div>
                {liveScanResult.hasModifiers && onEditModifiers && (
                  <button
                    type="button"
                    onClick={() =>
                      onEditModifiers(liveScanResult.product, liveScanResult.cartKey)
                    }
                    className="px-2 py-1 rounded glass-surface border hover:border-amber-500/60 text-[11px] font-medium text-amber-400 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    Options
                  </button>
                )}
              </>
            ) : liveScanResult.kind === 'unknown' ? (
              <>
                <div className="flex items-center gap-2 min-w-0">
                  <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                  <p className="truncate">
                    Unknown:{' '}
                    <span className="font-mono text-amber-400">{liveScanResult.code}</span>
                  </p>
                </div>
                {onQuickCreate && (
                  <button
                    type="button"
                    onClick={() => onQuickCreate(liveScanResult.code)}
                    className="px-2.5 py-1 rounded bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-[11px] cursor-pointer whitespace-nowrap shrink-0"
                  >
                    Quick-Create
                  </button>
                )}
              </>
            ) : liveScanResult.kind === 'out_of_stock' ? (
              <div className="flex items-center gap-2 min-w-0">
                <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
                <p className="truncate">
                  Out of stock: <span className="font-semibold">{liveScanResult.product.name}</span>
                </p>
              </div>
            ) : (
              <div className="flex items-center gap-2 min-w-0">
                <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                <p className="truncate">
                  <span className="font-semibold">{liveScanResult.product.name}</span> is hidden
                </p>
              </div>
            )}
          </div>
        )}

        {mode === 'modal' && lastScannedCode && (
          <div className="px-3.5 py-2 rounded-lg glass-inset border border-amber-500/40 flex items-center justify-between gap-2 text-xs">
            <span className="text-[#94A3B8]">Last scanned</span>
            <span className="font-mono text-amber-400 truncate">{lastScannedCode}</span>
          </div>
        )}

        {/* Manual Fallback Input */}
        <form onSubmit={handleManualSubmit} className="flex items-center gap-2">
          <input
            type="text"
            value={manualCode}
            onChange={(e) => setManualCode(e.target.value)}
            placeholder="Or type / paste barcode..."
            maxLength={64}
            className="flex-1 min-w-0 px-3 py-2 rounded-lg glass-inset border text-xs font-mono text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-amber-500"
          />
          <button
            type="submit"
            disabled={!manualCode.trim()}
            className="px-3.5 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-slate-950 font-semibold text-xs transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            Apply
          </button>
        </form>
      </div>
    </div>
  );

  if (mode === 'floating') {
    return (
      <div
        role="dialog"
        aria-label={title}
        className="fixed top-20 left-4 sm:left-6 z-40 w-[calc(100vw-2rem)] sm:w-[400px]"
      >
        {cardBody}
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-50 glass-backdrop flex items-center justify-center p-4">
      {cardBody}
    </div>
  );
}
