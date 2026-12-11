import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BrowserCodeReader, BrowserMultiFormatReader, IScannerControls } from '@zxing/browser';
import {
  AlertTriangle,
  ArrowLeft,
  Camera,
  CheckCircle2,
  Flashlight,
  Keyboard,
  LogOut,
  RefreshCw,
  ScanBarcode,
  SwitchCamera,
  Unplug,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  formatPhonePairingError,
  isValidPairingCode,
  normalizePairingCode,
  normalizeScannedCode,
} from '../lib/externalScanner';
import {
  loadScannerHapticsEnabled,
  loadScannerMuted,
  playScanBeep,
  primeScannerAudio,
  saveScannerMuted,
  triggerScanHaptics,
} from '../lib/scannerAudio';
import {
  connectPhoneToScannerSession,
  disconnectPhoneFromScannerSession,
  sendPhoneScanEvent,
  subscribeScannerSession,
} from '../services/scannerSessionService';
import { SCHEMA_LIMITS, ScannerSession } from '../types/pos';

interface PhoneScannerCompanionViewProps {
  defaultStoreId: string;
  targetStoreId?: string;
  storeName: string;
  userUid: string;
  userDisplayName: string;
  userEmail?: string;
  initialPairCode?: string;
  onSwitchAccount?: () => Promise<void> | void;
  onExitCompanion: () => void;
}

const TARGET_LABEL: Record<ScannerSession['targetContext'], string> = {
  auto: 'Active Screen',
  register: 'Register',
  inventory: 'Inventory',
};

export function PhoneScannerCompanionView({
  defaultStoreId,
  targetStoreId,
  storeName,
  userUid,
  userDisplayName,
  userEmail,
  initialPairCode = '',
  onSwitchAccount,
  onExitCompanion,
}: PhoneScannerCompanionViewProps) {
  const effectiveStoreId = (targetStoreId || defaultStoreId).trim();

  const [codeInput, setCodeInput] = useState(() => normalizePairingCode(initialPairCode));
  const [deviceLabelInput, setDeviceLabelInput] = useState(() =>
    (userDisplayName || 'Mobile Scanner').split(' ')[0] + "'s Phone",
  );
  const [connecting, setConnecting] = useState(false);
  const [connectError, setConnectError] = useState<string | null>(null);
  const [connectPermissionError, setConnectPermissionError] = useState(false);
  const [pairedSession, setPairedSession] = useState<ScannerSession | null>(null);

  // Camera & transmission state
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const controlsRef = useRef<IScannerControls | null>(null);
  const lastDecodedRef = useRef<{ code: string; at: number }>({ code: '', at: 0 });
  const seqRef = useRef(1);
  const autoConnectAttemptedRef = useRef(false);

  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [deviceIndex, setDeviceIndex] = useState(0);
  const [cameraStatus, setCameraStatus] = useState<'starting' | 'active' | 'error'>('starting');
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchOn, setTorchOn] = useState(false);

  const [continuousMode, setContinuousMode] = useState(true);
  const continuousModeRef = useRef(continuousMode);
  continuousModeRef.current = continuousMode;
  const tapGateArmedRef = useRef(false);
  const [tapArmed, setTapArmed] = useState(false);

  const [muted, setMuted] = useState<boolean>(() => loadScannerMuted());
  const [hapticsEnabled] = useState<boolean>(() => loadScannerHapticsEnabled());
  const [justSentFlash, setJustSentFlash] = useState(false);
  const [sentCount, setSentCount] = useState(0);
  const [lastSentCode, setLastSentCode] = useState<string | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);
  const [showManualBar, setShowManualBar] = useState(false);
  const [manualCode, setManualCode] = useState('');

  const pairedCode = pairedSession?.pairingCode ?? null;

  useEffect(() => {
    if (!justSentFlash) return;
    const timer = window.setTimeout(() => setJustSentFlash(false), 380);
    return () => window.clearTimeout(timer);
  }, [justSentFlash]);

  const handlePairConnect = useCallback(
    async (rawCode?: string) => {
      const clean = normalizePairingCode(rawCode ?? codeInput);
      if (!isValidPairingCode(clean)) {
        setConnectPermissionError(false);
        setConnectError('Enter the 6-character pairing code displayed on the workstation.');
        return;
      }
      if (!effectiveStoreId) {
        setConnectPermissionError(false);
        setConnectError('No store workspace is linked to this account yet.');
        return;
      }

      primeScannerAudio();
      setConnecting(true);
      setConnectError(null);
      setConnectPermissionError(false);
      try {
        const session = await connectPhoneToScannerSession({
          storeId: effectiveStoreId,
          pairingCode: clean,
          phoneUid: userUid,
          phoneLabel: deviceLabelInput,
        });
        seqRef.current = Math.max(1, (session.lastAckSeq || 0) + 1);
        setPairedSession(session);
      } catch (err) {
        const formatted = formatPhonePairingError(err, userEmail);
        setConnectPermissionError(formatted.isPermissionError);
        setConnectError(formatted.message);
      } finally {
        setConnecting(false);
      }
    },
    [codeInput, deviceLabelInput, effectiveStoreId, userUid, userEmail],
  );

  // Auto-pair when launched via QR code URL (?pair=XXXXXX)
  useEffect(() => {
    const clean = normalizePairingCode(initialPairCode);
    if (
      !autoConnectAttemptedRef.current &&
      isValidPairingCode(clean) &&
      effectiveStoreId &&
      userUid
    ) {
      autoConnectAttemptedRef.current = true;
      void handlePairConnect(clean);
    }
  }, [initialPairCode, effectiveStoreId, userUid, handlePairConnect]);

  // Subscribe to session status & workstation ack messages while paired
  useEffect(() => {
    if (!pairedCode || !effectiveStoreId) return;
    const unsub = subscribeScannerSession(
      effectiveStoreId,
      pairedCode,
      (session) => {
        if (!session || session.status === 'closed') {
          setPairedSession(null);
          setConnectError('Workstation ended the pairing session.');
          return;
        }
        setPairedSession(session);
      },
      (err) => {
        setSendError(err instanceof Error ? err.message : 'Lost connection to workstation.');
      },
    );
    return unsub;
  }, [pairedCode, effectiveStoreId]);

  const transmitBarcode = useCallback(
    async (rawBarcode: string, source: 'phone_camera' | 'phone_manual') => {
      if (!pairedCode || !effectiveStoreId) return;
      const clean = normalizeScannedCode(rawBarcode);
      if (!clean) return;

      const seq = seqRef.current;
      seqRef.current += 1;
      setLastSentCode(clean);
      setSentCount((n) => n + 1);
      setJustSentFlash(true);
      setSendError(null);

      if (!muted) playScanBeep('success');
      if (hapticsEnabled) triggerScanHaptics('success');

      try {
        await sendPhoneScanEvent({
          storeId: effectiveStoreId,
          pairingCode: pairedCode,
          seq,
          code: clean,
          source,
          senderUid: userUid,
        });
      } catch (err) {
        if (!muted) playScanBeep('error');
        setSendError(err instanceof Error ? err.message : 'Failed to send scan to PC.');
      }
    },
    [pairedCode, effectiveStoreId, muted, hapticsEnabled, userUid],
  );

  // Camera viewfinder loop when paired
  useEffect(() => {
    if (!pairedCode) return;

    let cancelled = false;
    const reader = new BrowserMultiFormatReader();

    async function startPhoneCamera() {
      if (!videoRef.current) return;
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setCameraStatus('error');
        setCameraError('Camera access is unavailable in this mobile browser. Use manual entry below.');
        return;
      }

      setCameraStatus('starting');
      setCameraError(null);
      setTorchSupported(false);
      setTorchOn(false);

      try {
        controlsRef.current?.stop();
        controlsRef.current = null;

        const list = await BrowserCodeReader.listVideoInputDevices().catch(() => []);
        if (!cancelled && list.length > 0) {
          setDevices(list);
        }

        const selectedDevice =
          list.length > 0 && deviceIndex > 0 ? list[deviceIndex % list.length]?.deviceId : '';

        const handleDecoded = (text: string) => {
          const clean = normalizeScannedCode(text);
          if (!clean) return;

          if (!continuousModeRef.current && !tapGateArmedRef.current) {
            return;
          }

          const now = Date.now();
          if (
            lastDecodedRef.current.code === clean &&
            now - lastDecodedRef.current.at < 1800
          ) {
            return;
          }
          lastDecodedRef.current = { code: clean, at: now };

          if (!continuousModeRef.current) {
            tapGateArmedRef.current = false;
            setTapArmed(false);
          }

          void transmitBarcode(clean, 'phone_camera');
        };

        const controls = selectedDevice
          ? await reader.decodeFromVideoDevice(selectedDevice, videoRef.current, (result) => {
              if (result) handleDecoded(result.getText());
            })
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
          if (videoRef.current?.srcObject instanceof MediaStream) {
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
      } catch (err) {
        if (cancelled) return;
        setCameraStatus('error');
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.toLowerCase().includes('permission') || msg.toLowerCase().includes('notallowed')) {
          setCameraError('Camera permission denied. Allow camera access or enter codes manually below.');
        } else {
          setCameraError('Unable to start rear camera. Check permissions or use manual entry below.');
        }
      }
    }

    void startPhoneCamera();

    return () => {
      cancelled = true;
      if (controlsRef.current?.switchTorch) {
        void controlsRef.current.switchTorch(false).catch(() => {});
      }
      controlsRef.current?.stop();
      controlsRef.current = null;
      BrowserCodeReader.releaseAllStreams();
    };
  }, [pairedCode, deviceIndex, transmitBarcode]);

  const handleDisconnect = async () => {
    const activeCode = pairedCode;
    if (controlsRef.current?.switchTorch) {
      await controlsRef.current.switchTorch(false).catch(() => {});
    }
    controlsRef.current?.stop();
    controlsRef.current = null;
    BrowserCodeReader.releaseAllStreams();
    setPairedSession(null);
    if (activeCode && effectiveStoreId) {
      await disconnectPhoneFromScannerSession({
        storeId: effectiveStoreId,
        pairingCode: activeCode,
      }).catch(() => {});
    }
  };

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
    const clean = normalizeScannedCode(manualCode);
    if (!clean) return;
    void transmitBarcode(clean, 'phone_manual');
    setManualCode('');
  };

  const ackInfo = useMemo(() => {
    if (!pairedSession || pairedSession.lastAckSeq === 0) return null;
    return {
      status: pairedSession.lastAckStatus,
      message: pairedSession.lastAckMessage,
      code: pairedSession.lastAckCode,
    };
  }, [pairedSession]);

  if (!pairedSession) {
    return (
      <div
        data-testid="phone-companion-connect-screen"
        className="relative min-h-[100dvh] bg-[#090B0E] text-[#F1F5F9] flex flex-col"
      >
        <div className="glass-ambient-canvas" aria-hidden="true" />

        <header className="relative z-10 h-14 px-4 glass-header border-b flex items-center justify-between gap-3 shrink-0">
          <button
            type="button"
            onClick={onExitCompanion}
            className="inline-flex items-center gap-1.5 min-h-[44px] px-3 rounded-lg glass-surface border text-xs font-medium text-[#CBD5E1] hover:text-[#F1F5F9] cursor-pointer whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Back to POS</span>
          </button>
          <span className="text-xs font-medium text-[#94A3B8] truncate">{storeName}</span>
        </header>

        <main className="relative z-10 flex-1 flex items-center justify-center p-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handlePairConnect();
            }}
            className="w-full max-w-md glass-elevated border rounded-2xl p-6 space-y-5"
          >
            <div className="space-y-1.5">
              <div className="flex items-center gap-2 text-amber-400">
                <ScanBarcode className="w-5 h-5 shrink-0" />
                <h1 className="text-lg font-semibold text-[#F1F5F9]">
                  Pair Phone Camera Scanner
                </h1>
              </div>
              <p className="text-xs text-[#94A3B8] leading-relaxed">
                Enter the 6-character pairing code from your PC workstation&apos;s External Scanners screen to use this phone camera for Register &amp; Inventory scanning.
              </p>
            </div>

            {connectError && (
              <div
                role="alert"
                data-testid="phone-connect-error"
                className="p-3.5 rounded-lg bg-red-500/10 border border-red-500/35 text-xs text-red-200 space-y-2.5"
              >
                <div className="flex items-start gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-300" />
                  <span className="leading-relaxed">{connectError}</span>
                </div>
                {connectPermissionError && onSwitchAccount && (
                  <button
                    type="button"
                    data-testid="phone-switch-account-btn"
                    onClick={() => void onSwitchAccount()}
                    className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-3 rounded-lg glass-surface border border-red-400/35 text-xs font-semibold text-[#F1F5F9] hover:border-amber-400 cursor-pointer"
                  >
                    <LogOut className="w-3.5 h-3.5 text-amber-400" />
                    <span>Switch Google Account</span>
                  </button>
                )}
              </div>
            )}

            <div className="space-y-1.5">
              <label
                htmlFor="phone-pair-code-input"
                className="block text-xs font-medium text-[#CBD5E1]"
              >
                Workstation Pairing Code
              </label>
              <input
                id="phone-pair-code-input"
                type="text"
                data-testid="phone-pair-code-input"
                value={codeInput}
                onChange={(e) => setCodeInput(normalizePairingCode(e.target.value))}
                placeholder="e.g. K7M9P2"
                maxLength={SCHEMA_LIMITS.SCANNER_CODE_MAX}
                autoCapitalize="characters"
                autoComplete="off"
                className="w-full min-h-[48px] px-4 rounded-xl glass-inset border text-center text-xl font-mono font-bold tracking-[0.25em] text-amber-400 placeholder-[#64748B] focus:outline-none focus:border-amber-500"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="phone-device-label-input"
                className="block text-xs font-medium text-[#CBD5E1]"
              >
                Device Name (shown on PC)
              </label>
              <input
                id="phone-device-label-input"
                type="text"
                value={deviceLabelInput}
                onChange={(e) => setDeviceLabelInput(e.target.value)}
                maxLength={SCHEMA_LIMITS.SCANNER_DEVICE_LABEL_MAX}
                placeholder="Front Counter Phone"
                className="w-full min-h-[44px] px-3.5 rounded-xl glass-inset border text-sm text-[#F1F5F9] focus:outline-none focus:border-amber-500"
              />
            </div>

            <button
              type="submit"
              data-testid="phone-pair-submit-btn"
              disabled={connecting || !isValidPairingCode(codeInput)}
              className="w-full min-h-[48px] rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-45 text-slate-950 font-semibold text-sm flex items-center justify-center gap-2 cursor-pointer"
            >
              <Camera className="w-4 h-4" />
              <span>{connecting ? 'Connecting...' : 'Connect Camera Scanner'}</span>
            </button>

            {(userEmail || onSwitchAccount) && (
              <div className="pt-3 border-t border-white/10 flex flex-wrap items-center justify-between gap-2 text-xs text-[#94A3B8]">
                <span className="truncate max-w-[230px]">
                  Account: <strong className="text-[#CBD5E1]">{userEmail || userDisplayName}</strong>
                </span>
                {onSwitchAccount && (
                  <button
                    type="button"
                    onClick={() => void onSwitchAccount()}
                    className="inline-flex items-center gap-1 min-h-[36px] px-2 text-xs font-medium text-amber-400 hover:text-amber-300 cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>Switch Account</span>
                  </button>
                )}
              </div>
            )}
          </form>
        </main>
      </div>
    );
  }

  return (
    <div
      data-testid="phone-companion-active-screen"
      className="relative h-[100dvh] bg-[#090B0E] text-[#F1F5F9] flex flex-col overflow-hidden"
    >
      {/* Slim Top Status Bar */}
      <header className="relative z-10 h-14 px-3.5 glass-header border-b flex items-center justify-between gap-2 shrink-0">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#F1F5F9]">
            <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0" aria-hidden="true" />
            <span className="truncate">
              Paired · <span className="font-mono text-amber-400">{pairedSession.pairingCode}</span>
            </span>
          </div>
          <p className="text-[11px] text-[#94A3B8] truncate">
            {TARGET_LABEL[pairedSession.targetContext]} ·{' '}
            <span className="font-mono tabular-nums">{sentCount} sent</span>
          </p>
        </div>

        <button
          type="button"
          data-testid="phone-disconnect-btn"
          onClick={() => void handleDisconnect()}
          className="inline-flex items-center gap-1.5 min-h-[44px] px-3 rounded-lg bg-red-500/15 border border-red-500/40 text-xs font-medium text-red-300 cursor-pointer whitespace-nowrap shrink-0"
        >
          <Unplug className="w-4 h-4" />
          <span>Disconnect</span>
        </button>
      </header>

      {/* Center Viewfinder Stage */}
      <div className="relative flex-1 min-h-0 flex flex-col">
        <div className="relative flex-1 min-h-0 bg-black flex items-center justify-center overflow-hidden">
          <video
            ref={videoRef}
            muted
            playsInline
            className={`w-full h-full object-cover ${cameraStatus === 'error' ? 'hidden' : 'block'}`}
          />

          {cameraStatus === 'starting' && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2.5 bg-[#090B0E]/90 text-xs text-[#94A3B8]">
              <RefreshCw className="w-6 h-6 text-amber-400 animate-spin" />
              <span>Opening rear camera...</span>
            </div>
          )}

          {cameraStatus === 'active' && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-8">
              <div className="w-full max-w-[280px] h-32 relative">
                <span
                  className={`absolute top-0 left-0 w-7 h-7 border-t-2 border-l-2 rounded-tl transition-colors ${
                    justSentFlash ? 'border-emerald-400' : 'border-amber-400'
                  }`}
                />
                <span
                  className={`absolute top-0 right-0 w-7 h-7 border-t-2 border-r-2 rounded-tr transition-colors ${
                    justSentFlash ? 'border-emerald-400' : 'border-amber-400'
                  }`}
                />
                <span
                  className={`absolute bottom-0 left-0 w-7 h-7 border-b-2 border-l-2 rounded-bl transition-colors ${
                    justSentFlash ? 'border-emerald-400' : 'border-amber-400'
                  }`}
                />
                <span
                  className={`absolute bottom-0 right-0 w-7 h-7 border-b-2 border-r-2 rounded-br transition-colors ${
                    justSentFlash ? 'border-emerald-400' : 'border-amber-400'
                  }`}
                />
                <div
                  className={`absolute inset-x-4 top-1/2 h-0.5 transition-colors ${
                    justSentFlash ? 'bg-emerald-400' : 'bg-amber-400/75'
                  }`}
                />
              </div>
            </div>
          )}

          {cameraStatus === 'error' && (
            <div className="p-6 text-center space-y-2.5 max-w-xs">
              <Camera className="w-8 h-8 text-[#64748B] mx-auto" />
              <p className="text-xs text-[#CBD5E1] leading-relaxed">{cameraError}</p>
            </div>
          )}

          {/* Workstation Live Ack Banner */}
          {(ackInfo || lastSentCode || sendError) && (
            <div className="absolute inset-x-3 bottom-3 z-10 pointer-events-none">
              <div
                data-testid="phone-ack-banner"
                className={`px-3.5 py-2.5 rounded-xl border backdrop-blur-md text-xs flex items-center justify-between gap-2 ${
                  sendError || ackInfo?.status === 'out_of_stock'
                    ? 'bg-red-950/85 border-red-500/60 text-red-100'
                    : ackInfo?.status === 'unknown' || ackInfo?.status === 'inactive'
                      ? 'bg-amber-950/85 border-amber-500/60 text-amber-100'
                      : 'bg-[#090B0E]/85 border-emerald-500/55 text-[#F1F5F9]'
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  {sendError || ackInfo?.status === 'unknown' || ackInfo?.status === 'out_of_stock' ? (
                    <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                  )}
                  <span className="truncate font-medium">
                    {sendError || ackInfo?.message || `Sent ${lastSentCode}`}
                  </span>
                </div>
                {(ackInfo?.code || lastSentCode) && (
                  <span className="font-mono text-[11px] text-[#CBD5E1] shrink-0">
                    {ackInfo?.code || lastSentCode}
                  </span>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Optional Manual Input Drawer */}
        {showManualBar && (
          <form
            onSubmit={handleManualSubmit}
            className="p-3 bg-[#11151C] border-t border-white/[0.08] flex items-center gap-2 shrink-0"
          >
            <input
              type="text"
              data-testid="phone-manual-code-input"
              value={manualCode}
              onChange={(e) => setManualCode(e.target.value)}
              placeholder="Type barcode or SKU..."
              maxLength={SCHEMA_LIMITS.PRODUCT_BARCODE_MAX}
              className="flex-1 min-w-0 min-h-[44px] px-3 rounded-lg glass-inset border text-sm font-mono text-[#F1F5F9] focus:outline-none focus:border-amber-500"
            />
            <button
              type="submit"
              disabled={!manualCode.trim()}
              className="min-h-[44px] px-4 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-45 text-slate-950 font-semibold text-xs cursor-pointer whitespace-nowrap shrink-0"
            >
              Send
            </button>
          </form>
        )}

        {/* Tap-to-Scan Big Trigger Button when Precision Hold Mode is selected */}
        {!continuousMode && (
          <div className="px-4 py-2.5 bg-[#0D1015] border-t border-white/[0.08] shrink-0">
            <button
              type="button"
              onClick={() => {
                primeScannerAudio();
                tapGateArmedRef.current = true;
                setTapArmed(true);
              }}
              className={`w-full min-h-[48px] rounded-xl font-semibold text-sm flex items-center justify-center gap-2 cursor-pointer transition-colors ${
                tapArmed
                  ? 'bg-emerald-500 text-slate-950'
                  : 'bg-amber-500 hover:bg-amber-400 text-slate-950'
              }`}
            >
              <ScanBarcode className="w-4 h-4" />
              <span>{tapArmed ? 'Reading Barcode...' : 'Tap to Capture Barcode'}</span>
            </button>
          </div>
        )}

        {/* Bottom Thumb Control Deck (>= 44px touch targets) */}
        <div className="px-3 py-2.5 bg-[#090B0E] border-t border-white/[0.08] grid grid-cols-5 gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void handleToggleTorch()}
            disabled={!torchSupported || cameraStatus !== 'active'}
            className={`min-h-[44px] px-2 rounded-lg border text-[11px] font-medium flex flex-col items-center justify-center gap-0.5 ${
              !torchSupported || cameraStatus !== 'active'
                ? 'border-white/[0.06] text-[#64748B] opacity-50'
                : torchOn
                  ? 'bg-amber-500/15 border-amber-500 text-amber-300'
                  : 'glass-surface text-[#CBD5E1]'
            }`}
          >
            <Flashlight className="w-4 h-4" />
            <span>{torchOn ? 'On' : 'Torch'}</span>
          </button>

          <button
            type="button"
            onClick={() => setDeviceIndex((i) => i + 1)}
            disabled={devices.length <= 1}
            className={`min-h-[44px] px-2 rounded-lg border text-[11px] font-medium flex flex-col items-center justify-center gap-0.5 ${
              devices.length <= 1
                ? 'border-white/[0.06] text-[#64748B] opacity-50'
                : 'glass-surface text-[#CBD5E1]'
            }`}
          >
            <SwitchCamera className="w-4 h-4" />
            <span>Flip</span>
          </button>

          <button
            type="button"
            onClick={() => {
              const next = !continuousMode;
              setContinuousMode(next);
              tapGateArmedRef.current = false;
              setTapArmed(false);
            }}
            className={`min-h-[44px] px-2 rounded-lg border text-[11px] font-medium flex flex-col items-center justify-center gap-0.5 ${
              continuousMode
                ? 'bg-emerald-500/15 border-emerald-500/45 text-emerald-300'
                : 'glass-surface border-amber-500/45 text-amber-300'
            }`}
          >
            <ScanBarcode className="w-4 h-4" />
            <span>{continuousMode ? 'Auto' : 'Tap'}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              const next = !muted;
              setMuted(next);
              saveScannerMuted(next);
              if (!next) primeScannerAudio();
            }}
            className={`min-h-[44px] px-2 rounded-lg border text-[11px] font-medium flex flex-col items-center justify-center gap-0.5 ${
              muted
                ? 'glass-surface text-[#64748B]'
                : 'glass-surface border-amber-500/45 text-amber-300'
            }`}
          >
            {muted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
            <span>{muted ? 'Muted' : 'Beep'}</span>
          </button>

          <button
            type="button"
            onClick={() => setShowManualBar((v) => !v)}
            className={`min-h-[44px] px-2 rounded-lg border text-[11px] font-medium flex flex-col items-center justify-center gap-0.5 ${
              showManualBar
                ? 'bg-amber-500/15 border-amber-500/50 text-amber-300'
                : 'glass-surface text-[#CBD5E1]'
            }`}
          >
            <Keyboard className="w-4 h-4" />
            <span>Type</span>
          </button>
        </div>
      </div>
    </div>
  );
}
