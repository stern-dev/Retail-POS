import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  Cable,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Globe,
  Keyboard,
  Link2,
  PlugZap,
  QrCode,
  RefreshCw,
  RotateCcw,
  ScanBarcode,
  Smartphone,
  Unplug,
  X,
} from 'lucide-react';
import {
  buildPhoneCompanionUrl,
  CompanionOriginMode,
  CompanionOriginPreference,
  DEFAULT_HID_CONFIG,
  DEFAULT_SERIAL_CONFIG,
  getExternalScanChannelLabel,
  HidTerminator,
  loadCompanionOriginPreference,
  normalizeCustomOrigin,
  resolvePhoneCompanionOrigin,
  saveCompanionOriginPreference,
  SERIAL_BAUD_OPTIONS,
  SerialBaudRate,
  SerialLineFraming,
} from '../lib/externalScanner';
import { useScannerHubOptional } from '../context/ScannerHubContext';
import { QrCodeSvg } from './QrCodeSvg';

export type ScannerHubTab = 'phone' | 'hid' | 'serial';

interface ExternalScannerHubModalProps {
  storeId: string;
  storeName: string;
  initialTab?: ScannerHubTab;
  onEnterPhoneCompanion?: () => void;
  onClose: () => void;
}

export function ExternalScannerHubModal({
  storeId,
  storeName,
  initialTab = 'phone',
  onEnterPhoneCompanion,
  onClose,
}: ExternalScannerHubModalProps) {
  const hub = useScannerHubOptional();
  const [activeTab, setActiveTab] = useState<ScannerHubTab>(initialTab);
  const [copiedKind, setCopiedKind] = useState<'code' | 'link' | null>(null);
  const [originPref, setOriginPref] = useState<CompanionOriginPreference>(() =>
    loadCompanionOriginPreference(),
  );
  const [customOriginDraft, setCustomOriginDraft] = useState(() =>
    loadCompanionOriginPreference().customOrigin,
  );
  const [customOriginError, setCustomOriginError] = useState<string | null>(null);

  useEffect(() => {
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [onClose]);

  useEffect(() => {
    if (!copiedKind) return;
    const timer = window.setTimeout(() => setCopiedKind(null), 2000);
    return () => window.clearTimeout(timer);
  }, [copiedKind]);

  const currentOrigin =
    typeof window !== 'undefined' ? window.location.origin : 'https://counterline.app';

  const originResolution = useMemo(
    () => resolvePhoneCompanionOrigin(currentOrigin, originPref),
    [currentOrigin, originPref],
  );

  const companionUrl = useMemo(() => {
    if (!hub?.phoneSession?.pairingCode) return '';
    return buildPhoneCompanionUrl(originResolution.resolvedOrigin, {
      pair: hub.phoneSession.pairingCode,
      storeId,
    });
  }, [hub?.phoneSession?.pairingCode, originResolution.resolvedOrigin, storeId]);

  const handleSelectOriginMode = (mode: CompanionOriginMode) => {
    setCustomOriginError(null);
    if (mode === 'custom') {
      const normalized = normalizeCustomOrigin(customOriginDraft || originPref.customOrigin);
      const nextPref: CompanionOriginPreference = {
        mode: 'custom',
        customOrigin: normalized ?? originPref.customOrigin,
      };
      setOriginPref(nextPref);
      saveCompanionOriginPreference(nextPref);
      return;
    }
    const nextPref: CompanionOriginPreference = {
      ...originPref,
      mode,
    };
    setOriginPref(nextPref);
    saveCompanionOriginPreference(nextPref);
  };

  const handleApplyCustomOrigin = (e: React.FormEvent) => {
    e.preventDefault();
    const normalized = normalizeCustomOrigin(customOriginDraft);
    if (!normalized) {
      setCustomOriginError('Enter a valid https:// app URL (for example https://your-pos.web.app).');
      return;
    }
    setCustomOriginError(null);
    setCustomOriginDraft(normalized);
    const nextPref: CompanionOriginPreference = {
      mode: 'custom',
      customOrigin: normalized,
    };
    setOriginPref(nextPref);
    saveCompanionOriginPreference(nextPref);
  };

  if (!hub) return null;

  const {
    hidConfig,
    setHidConfig,
    hidTestCaptures,
    serialConfig,
    setSerialConfig,
    serialState,
    phoneSession,
    phoneLoading,
    phoneError,
    startPhonePairing,
    regeneratePhonePairing,
    setPhoneTargetContext,
    stopPhonePairing,
    lastScan,
    totalExternalScans,
    connectedDeviceSummary,
  } = hub;

  const handleCopy = async (text: string, kind: 'code' | 'link') => {
    if (!text || typeof navigator === 'undefined' || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKind(kind);
    } catch {
      // Clipboard write unavailable in non-focused context
    }
  };

  const modalBody = (
    <div
      className="fixed inset-0 z-50 glass-backdrop flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="External Scanners Hub"
    >
      <div className="w-full max-w-3xl max-h-[90vh] flex flex-col rounded-2xl glass-elevated border overflow-hidden shadow-2xl">
        {/* Header */}
        <div className="px-6 py-4 border-b border-white/[0.08] glass-inset flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2.5">
              <ScanBarcode className="w-5 h-5 text-amber-400 shrink-0" />
              <h2 className="text-base font-semibold text-[#F1F5F9] truncate">
                Workstation External Scanners
              </h2>
            </div>
            <p className="text-xs text-[#94A3B8] mt-0.5 truncate">
              Pair a phone camera, USB/Bluetooth gun, or wired serial scanner to {storeName} for Register &amp; Inventory.
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close external scanners hub"
            className="p-2 rounded-lg text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-white/[0.06] cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Device Tabs */}
        <div className="px-6 pt-4 pb-0 border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-3">
          <div
            role="tablist"
            aria-label="External scanner device channels"
            className="inline-flex items-center gap-1 pb-3 overflow-x-auto max-w-full"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'phone'}
              data-testid="scanner-hub-tab-phone"
              onClick={() => setActiveTab('phone')}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'phone'
                  ? 'bg-[#242936] border-amber-500/60 text-[#F1F5F9]'
                  : 'glass-surface border-white/[0.08] text-[#94A3B8] hover:text-[#F1F5F9]'
              }`}
            >
              <Smartphone className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span>Phone Camera (Wireless)</span>
              {connectedDeviceSummary.phoneConnected && (
                <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0" aria-hidden="true" />
              )}
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'hid'}
              data-testid="scanner-hub-tab-hid"
              onClick={() => setActiveTab('hid')}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'hid'
                  ? 'bg-[#242936] border-amber-500/60 text-[#F1F5F9]'
                  : 'glass-surface border-white/[0.08] text-[#94A3B8] hover:text-[#F1F5F9]'
              }`}
            >
              <Keyboard className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span>USB / Bluetooth Gun</span>
              {connectedDeviceSummary.hidArmed && (
                <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0" aria-hidden="true" />
              )}
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'serial'}
              data-testid="scanner-hub-tab-serial"
              onClick={() => setActiveTab('serial')}
              className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === 'serial'
                  ? 'bg-[#242936] border-amber-500/60 text-[#F1F5F9]'
                  : 'glass-surface border-white/[0.08] text-[#94A3B8] hover:text-[#F1F5F9]'
              }`}
            >
              <Cable className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span>Wired Serial Port</span>
              {connectedDeviceSummary.serialConnected && (
                <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-y-auto p-6 space-y-5">
          {activeTab === 'phone' && (
            <div className="space-y-4">
              {phoneError && (
                <div
                  role="alert"
                  className="p-3 rounded-lg bg-red-500/10 border border-red-500/35 text-xs text-red-300 flex items-center gap-2"
                >
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{phoneError}</span>
                </div>
              )}

              {!phoneSession ? (
                <div className="space-y-3">
                  <div className="p-6 rounded-xl glass-inset border border-white/[0.08] flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                    <div className="space-y-1.5 max-w-lg">
                      <div className="flex items-center gap-2 text-sm font-semibold text-[#F1F5F9]">
                        <QrCode className="w-4 h-4 text-amber-400 shrink-0" />
                        <span>Use Any Smartphone Camera as a Wireless Scanner</span>
                      </div>
                      <p className="text-xs text-[#94A3B8] leading-relaxed">
                        Generate a live QR code and 6-character pairing code. Scan the QR code with your phone or enter the code from the mobile screen to beam barcodes straight to Register checkout or Inventory.
                      </p>
                    </div>
                    <button
                      type="button"
                      data-testid="start-phone-pairing-btn"
                      disabled={phoneLoading}
                      onClick={() => void startPhonePairing()}
                      className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-semibold text-xs whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <QrCode className="w-4 h-4" />
                      <span>{phoneLoading ? 'Starting...' : 'Generate Pairing QR'}</span>
                    </button>
                  </div>

                  {onEnterPhoneCompanion && (
                    <div className="p-4 rounded-xl glass-inset border border-white/[0.08] flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-[#F1F5F9]">
                          Opening this POS on your phone?
                        </p>
                        <p className="text-xs text-[#94A3B8] mt-0.5">
                          Switch this browser straight into Phone Camera Companion mode and enter a pairing code from your PC.
                        </p>
                      </div>
                      <button
                        type="button"
                        data-testid="enter-phone-companion-btn"
                        onClick={() => {
                          onClose();
                          onEnterPhoneCompanion();
                        }}
                        className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg glass-surface border border-amber-500/45 text-xs font-medium text-amber-300 hover:border-amber-400 cursor-pointer whitespace-nowrap shrink-0"
                      >
                        <Smartphone className="w-3.5 h-3.5" />
                        <span>Use This Device as Phone Scanner</span>
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-12 gap-5 items-start">
                  {/* QR + Code Card */}
                  <div className="md:col-span-5 p-5 rounded-xl glass-inset border border-white/[0.08] flex flex-col items-center text-center gap-4">
                    <QrCodeSvg
                      value={companionUrl}
                      size={180}
                      label={`Pairing QR code ${phoneSession.pairingCode}`}
                    />

                    <div className="space-y-1 w-full">
                      <p className="text-[11px] uppercase tracking-wider text-[#94A3B8]">
                        Manual Pairing Code
                      </p>
                      <p
                        data-testid="scanner-pairing-code"
                        className="text-2xl font-mono font-bold tracking-[0.22em] text-amber-400 tabular-nums"
                      >
                        {phoneSession.pairingCode}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center justify-center gap-2 w-full">
                      <button
                        type="button"
                        onClick={() => void handleCopy(phoneSession.pairingCode, 'code')}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg glass-surface border text-xs font-medium text-[#CBD5E1] hover:text-[#F1F5F9] cursor-pointer whitespace-nowrap shrink-0"
                      >
                        {copiedKind === 'code' ? (
                          <Check className="w-3.5 h-3.5 text-emerald-400" />
                        ) : (
                          <Copy className="w-3.5 h-3.5 text-amber-400" />
                        )}
                        <span>{copiedKind === 'code' ? 'Copied Code' : 'Copy Code'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => void handleCopy(companionUrl, 'link')}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg glass-surface border text-xs font-medium text-[#CBD5E1] hover:text-[#F1F5F9] cursor-pointer whitespace-nowrap shrink-0"
                      >
                        {copiedKind === 'link' ? (
                          <Check className="w-3.5 h-3.5 text-emerald-400" />
                        ) : (
                          <Link2 className="w-3.5 h-3.5 text-amber-400" />
                        )}
                        <span>{copiedKind === 'link' ? 'Copied Link' : 'Copy Link'}</span>
                      </button>
                    </div>
                  </div>

                  {/* Connection Status & Routing */}
                  <div className="md:col-span-7 space-y-4">
                    <div
                      className={`p-4 rounded-xl border ${
                        phoneSession.status === 'connected'
                          ? 'bg-emerald-500/10 border-emerald-500/45'
                          : 'glass-inset border-white/[0.08]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-start gap-2.5 min-w-0">
                          {phoneSession.status === 'connected' ? (
                            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                          ) : (
                            <RefreshCw className="w-4 h-4 text-amber-400 animate-spin shrink-0 mt-0.5" />
                          )}
                          <div className="min-w-0">
                            <p className="text-xs font-semibold text-[#F1F5F9]">
                              {phoneSession.status === 'connected'
                                ? `Connected: ${phoneSession.phoneLabel || 'Phone Camera'}`
                                : 'Waiting for phone camera to pair...'}
                            </p>
                            <p className="text-xs text-[#94A3B8] mt-1 leading-relaxed">
                              {phoneSession.status === 'connected'
                                ? 'Camera scans from your phone are streaming live into this workstation.'
                                : 'Scan the QR code with your phone camera, or open this POS URL on your phone and tap Pair Camera.'}
                            </p>
                          </div>
                        </div>
                      </div>
                    </div>

                    {/* Scan Route Mode */}
                    <div className="p-4 rounded-xl glass-inset border border-white/[0.08] space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-medium text-[#F1F5F9]">
                          Phone Scan Destination
                        </span>
                        <span className="text-[11px] text-[#94A3B8]">
                          Shown on mobile screen
                        </span>
                      </div>
                      <div
                        role="group"
                        aria-label="Phone scan destination"
                        className="grid grid-cols-3 gap-1.5 p-1 rounded-lg bg-[#090B0E]/85 border border-white/[0.08]"
                      >
                        {(
                          [
                            { id: 'auto', label: 'Active Screen' },
                            { id: 'register', label: 'Register' },
                            { id: 'inventory', label: 'Inventory' },
                          ] as const
                        ).map((opt) => (
                          <button
                            key={opt.id}
                            type="button"
                            onClick={() => void setPhoneTargetContext(opt.id)}
                            className={`px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                              phoneSession.targetContext === opt.id
                                ? 'bg-[#242936] text-amber-300'
                                : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="p-3.5 rounded-xl glass-inset border border-white/[0.08] space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 min-w-0">
                          <Globe className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                          <span className="text-xs font-medium text-[#F1F5F9]">QR Link Host</span>
                        </div>
                        <span
                          data-testid="qr-resolved-origin"
                          className="text-[11px] font-mono text-[#94A3B8] truncate max-w-[260px]"
                          title={companionUrl}
                        >
                          {originResolution.resolvedOrigin}
                        </span>
                      </div>

                      <div
                        role="group"
                        aria-label="QR link host mode"
                        className={`grid gap-1.5 p-1 rounded-lg bg-[#090B0E]/85 border border-white/[0.08] ${
                          originResolution.isDevPreview ? 'grid-cols-3' : 'grid-cols-2'
                        }`}
                      >
                        {originResolution.isDevPreview && (
                          <button
                            type="button"
                            data-testid="origin-mode-shared"
                            onClick={() => handleSelectOriginMode('shared')}
                            className={`px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                              originResolution.activeMode === 'shared'
                                ? 'bg-[#242936] text-amber-300'
                                : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                            }`}
                          >
                            Shared App
                          </button>
                        )}
                        <button
                          type="button"
                          data-testid="origin-mode-current"
                          onClick={() => handleSelectOriginMode('current')}
                          className={`px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                            originResolution.activeMode === 'current'
                              ? 'bg-[#242936] text-amber-300'
                              : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                          }`}
                        >
                          {originResolution.isDevPreview ? 'Dev URL' : 'This URL'}
                        </button>
                        <button
                          type="button"
                          data-testid="origin-mode-custom"
                          onClick={() => handleSelectOriginMode('custom')}
                          className={`px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                            originPref.mode === 'custom'
                              ? 'bg-[#242936] text-amber-300'
                              : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                          }`}
                        >
                          Custom URL
                        </button>
                      </div>

                      {originPref.mode === 'custom' && (
                        <form onSubmit={handleApplyCustomOrigin} className="space-y-2">
                          <div className="flex items-center gap-2">
                            <input
                              type="url"
                              data-testid="custom-origin-input"
                              value={customOriginDraft}
                              onChange={(e) => {
                                setCustomOriginDraft(e.target.value);
                                setCustomOriginError(null);
                              }}
                              placeholder="https://your-published-pos.web.app"
                              aria-label="Custom phone pairing URL"
                              className="flex-1 min-w-0 px-3 py-1.5 rounded-lg bg-[#090B0E] border border-white/15 text-xs text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-amber-500"
                            />
                            <button
                              type="submit"
                              data-testid="custom-origin-save-btn"
                              className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs whitespace-nowrap shrink-0 cursor-pointer"
                            >
                              Use URL
                            </button>
                          </div>
                          {customOriginError && (
                            <p className="text-[11px] text-red-300">{customOriginError}</p>
                          )}
                        </form>
                      )}

                      {originResolution.isDevPreview && originResolution.sharedOrigin && (
                        <div
                          data-testid="dev-preview-phone-notice"
                          className={`p-3 rounded-lg border text-xs leading-relaxed space-y-2 ${
                            originResolution.activeMode === 'current'
                              ? 'bg-red-500/10 border-red-500/35 text-red-200'
                              : 'bg-amber-500/10 border-amber-500/30 text-[#CBD5E1]'
                          }`}
                        >
                          <p>
                            {originResolution.activeMode === 'current' ? (
                              <>
                                <strong className="text-red-300">Private Dev URL Selected:</strong>{' '}
                                Phones return <span className="font-mono">403</span> on{' '}
                                <span className="font-mono">ais-dev-*</span> links. Switch to{' '}
                                <strong>Shared App</strong> above so your phone can load Counterline.
                              </>
                            ) : (
                              <>
                                <strong className="text-amber-300">Shared App Link Ready:</strong>{' '}
                                Developer preview (<span className="font-mono">ais-dev-*</span>) blocks external phones with <span className="font-mono">403</span>, so this QR targets your{' '}
                                <span className="font-mono">ais-pre-*</span> Shared App link. Turn on{' '}
                                <strong>Share</strong> in AI Studio&apos;s top-right toolbar if your phone still hits 403, then sign in on your phone with the same Google account or an invited staff account.
                              </>
                            )}
                          </p>
                          <div className="flex flex-wrap items-center gap-2">
                            <a
                              href={originResolution.sharedOrigin}
                              target="_blank"
                              rel="noopener noreferrer"
                              data-testid="open-shared-app-link"
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md glass-surface border border-amber-500/40 text-[11px] font-medium text-amber-300 hover:border-amber-400 whitespace-nowrap shrink-0"
                            >
                              <ExternalLink className="w-3 h-3" />
                              <span>Open Shared App</span>
                            </a>
                          </div>
                        </div>
                      )}
                    </div>

                    <div className="p-3.5 rounded-xl glass-inset border border-white/[0.08] text-xs text-[#94A3B8] leading-relaxed">
                      <strong className="text-[#CBD5E1]">Phone Sign-In &amp; Access:</strong> On your mobile browser, sign in with the <strong className="text-[#F1F5F9]">same Google account</strong> or an <strong className="text-[#F1F5F9]">invited store staff account</strong> (<span className="text-[#CBD5E1]">Store Settings → Staff</span>) to link securely.
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <button
                        type="button"
                        disabled={phoneLoading}
                        onClick={() => void regeneratePhonePairing()}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg glass-surface border text-xs font-medium text-[#CBD5E1] hover:text-[#F1F5F9] cursor-pointer whitespace-nowrap shrink-0"
                      >
                        <RefreshCw className="w-3.5 h-3.5 text-amber-400" />
                        <span>New Pairing Code</span>
                      </button>

                      <button
                        type="button"
                        disabled={phoneLoading}
                        onClick={() => void stopPhonePairing()}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-red-500/15 border border-red-500/40 text-xs font-medium text-red-300 hover:bg-red-500/20 cursor-pointer whitespace-nowrap shrink-0"
                      >
                        <Unplug className="w-3.5 h-3.5" />
                        <span>Close Session</span>
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {activeTab === 'hid' && (
            <div className="space-y-4">
              <div className="p-4 rounded-xl glass-inset border border-white/[0.08] flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-[#F1F5F9]">
                    USB &amp; Bluetooth HID Keyboard-Wedge Gun
                  </p>
                  <p className="text-xs text-[#94A3B8] mt-0.5">
                    Works automatically with any plug-and-play USB or Bluetooth barcode scanner paired as a keyboard—no click inside a search field required.
                  </p>
                </div>

                <button
                  type="button"
                  role="switch"
                  aria-checked={hidConfig.enabled}
                  data-testid="hid-enabled-toggle"
                  onClick={() =>
                    setHidConfig({ ...hidConfig, enabled: !hidConfig.enabled })
                  }
                  className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0 ${
                    hidConfig.enabled
                      ? 'bg-emerald-500/15 border-emerald-500/50 text-emerald-300'
                      : 'glass-surface border-white/15 text-[#94A3B8]'
                  }`}
                >
                  <span>{hidConfig.enabled ? 'Capture Armed' : 'Capture Paused'}</span>
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label
                    htmlFor="hid-terminator"
                    className="block text-xs font-medium text-[#CBD5E1]"
                  >
                    Scanner Terminator Key
                  </label>
                  <select
                    id="hid-terminator"
                    value={hidConfig.terminator}
                    onChange={(e) =>
                      setHidConfig({
                        ...hidConfig,
                        terminator: e.target.value as HidTerminator,
                      })
                    }
                    className="w-full px-3 py-2 rounded-lg glass-inset border text-xs text-[#F1F5F9] focus:outline-none focus:border-amber-500"
                  >
                    <option value="enter">Enter / Return (Default)</option>
                    <option value="tab">Tab</option>
                    <option value="both">Enter or Tab</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="hid-speed"
                    className="block text-xs font-medium text-[#CBD5E1]"
                  >
                    Max Inter-Keystroke Gap (ms)
                  </label>
                  <input
                    id="hid-speed"
                    type="number"
                    min={25}
                    max={150}
                    value={hidConfig.maxInterCharMs}
                    onChange={(e) =>
                      setHidConfig({
                        ...hidConfig,
                        maxInterCharMs: Math.min(
                          150,
                          Math.max(25, Number.parseInt(e.target.value, 10) || 55),
                        ),
                      })
                    }
                    className="w-full px-3 py-2 rounded-lg glass-inset border text-xs font-mono tabular-nums text-[#F1F5F9] focus:outline-none focus:border-amber-500"
                  />
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="hid-prefix"
                    className="block text-xs font-medium text-[#CBD5E1]"
                  >
                    Strip Leading Prefix (optional)
                  </label>
                  <input
                    id="hid-prefix"
                    type="text"
                    maxLength={8}
                    value={hidConfig.stripPrefix}
                    onChange={(e) =>
                      setHidConfig({ ...hidConfig, stripPrefix: e.target.value })
                    }
                    placeholder="e.g. ]C1"
                    className="w-full px-3 py-2 rounded-lg glass-inset border text-xs font-mono text-[#F1F5F9] focus:outline-none focus:border-amber-500"
                  />
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="hid-suffix"
                    className="block text-xs font-medium text-[#CBD5E1]"
                  >
                    Strip Trailing Suffix (optional)
                  </label>
                  <input
                    id="hid-suffix"
                    type="text"
                    maxLength={8}
                    value={hidConfig.stripSuffix}
                    onChange={(e) =>
                      setHidConfig({ ...hidConfig, stripSuffix: e.target.value })
                    }
                    placeholder="e.g. #"
                    className="w-full px-3 py-2 rounded-lg glass-inset border text-xs font-mono text-[#F1F5F9] focus:outline-none focus:border-amber-500"
                  />
                </div>
              </div>

              {/* Live HID Trigger Test Box */}
              <div className="p-4 rounded-xl glass-inset border border-white/[0.08] space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#F1F5F9]">
                    Live HID Trigger Test
                  </span>
                  <button
                    type="button"
                    onClick={() => setHidConfig({ ...DEFAULT_HID_CONFIG })}
                    className="inline-flex items-center gap-1 text-xs text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer whitespace-nowrap"
                  >
                    <RotateCcw className="w-3 h-3" />
                    Reset Defaults
                  </button>
                </div>
                <p className="text-xs text-[#94A3B8]">
                  Pull your barcode scanner trigger while this window is open to verify raw input and prefix/suffix trimming without modifying a cart or stock count.
                </p>
                {hidTestCaptures.length === 0 ? (
                  <p className="text-xs font-mono text-[#64748B] py-2">
                    Waiting for hardware scanner keystroke burst...
                  </p>
                ) : (
                  <div className="divide-y divide-white/[0.06] rounded-lg bg-[#090B0E]/80 border border-white/[0.06]">
                    {hidTestCaptures.map((cap) => (
                      <div
                        key={cap.id}
                        className="px-3 py-2 flex items-center justify-between gap-2 text-xs font-mono"
                      >
                        <span className="text-emerald-400 truncate">{cap.clean}</span>
                        {cap.raw !== cap.clean && (
                          <span className="text-[#64748B] truncate">raw: {cap.raw}</span>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {activeTab === 'serial' && (
            <div className="space-y-4">
              {!serialState.supported ? (
                <div
                  data-testid="serial-unsupported-notice"
                  className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/40 flex items-start gap-3 text-xs text-amber-200"
                >
                  <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                  <div className="space-y-1">
                    <p className="font-semibold text-[#F1F5F9]">
                      Wired Serial Port API is unavailable in this browser
                    </p>
                    <p className="text-[#CBD5E1] leading-relaxed">
                      Direct COM / RS-232 / USB-CDC serial scanners require desktop Chrome, Edge, or Opera over HTTPS. If your USB/Bluetooth scanner emulates a keyboard, use the{' '}
                      <strong className="text-amber-300">USB / Bluetooth Gun</strong> tab, or pair a smartphone in{' '}
                      <strong className="text-amber-300">Phone Camera</strong>.
                    </p>
                  </div>
                </div>
              ) : (
                <>
                  <div className="p-4 rounded-xl glass-inset border border-white/[0.08] flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-[#F1F5F9]">
                        {serialState.status === 'connected'
                          ? `Connected: ${serialState.portLabel}`
                          : 'Wired Serial Port Scanner (Web Serial)'}
                      </p>
                      <p className="text-xs text-[#94A3B8] mt-0.5">
                        {serialState.status === 'connected'
                          ? `Listening at ${serialConfig.baudRate} baud · ${serialState.scanCount} scan${serialState.scanCount === 1 ? '' : 's'} received.`
                          : 'Connect an RS-232, USB-to-Serial, or USB-CDC virtual COM scanner directly to this terminal.'}
                      </p>
                    </div>

                    {serialState.status === 'connected' ? (
                      <button
                        type="button"
                        data-testid="serial-disconnect-btn"
                        onClick={() => void serialState.disconnect()}
                        className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-red-500/15 border border-red-500/45 text-xs font-semibold text-red-300 hover:bg-red-500/25 cursor-pointer whitespace-nowrap shrink-0"
                      >
                        <Unplug className="w-3.5 h-3.5" />
                        <span>Disconnect Port</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        data-testid="serial-connect-btn"
                        disabled={serialState.status === 'connecting'}
                        onClick={() => void serialState.connect()}
                        className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-semibold text-xs cursor-pointer whitespace-nowrap shrink-0"
                      >
                        <PlugZap className="w-3.5 h-3.5" />
                        <span>
                          {serialState.status === 'connecting'
                            ? 'Connecting...'
                            : 'Connect Serial Scanner'}
                        </span>
                      </button>
                    )}
                  </div>

                  {serialState.errorMessage && (
                    <div
                      role="alert"
                      className="p-3 rounded-lg bg-red-500/10 border border-red-500/35 text-xs text-red-300"
                    >
                      {serialState.errorMessage}
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="space-y-1.5">
                      <label
                        htmlFor="serial-baud"
                        className="block text-xs font-medium text-[#CBD5E1]"
                      >
                        Baud Rate
                      </label>
                      <select
                        id="serial-baud"
                        disabled={serialState.status === 'connected'}
                        value={serialConfig.baudRate}
                        onChange={(e) =>
                          setSerialConfig({
                            ...serialConfig,
                            baudRate: Number.parseInt(e.target.value, 10) as SerialBaudRate,
                          })
                        }
                        className="w-full px-3 py-2 rounded-lg glass-inset border text-xs font-mono tabular-nums text-[#F1F5F9] focus:outline-none focus:border-amber-500 disabled:opacity-55"
                      >
                        {SERIAL_BAUD_OPTIONS.map((baud) => (
                          <option key={baud} value={baud}>
                            {baud} bps
                          </option>
                        ))}
                      </select>
                    </div>

                    <div className="space-y-1.5">
                      <label
                        htmlFor="serial-framing"
                        className="block text-xs font-medium text-[#CBD5E1]"
                      >
                        Line Framing Terminator
                      </label>
                      <select
                        id="serial-framing"
                        value={serialConfig.lineEnding}
                        onChange={(e) =>
                          setSerialConfig({
                            ...serialConfig,
                            lineEnding: e.target.value as SerialLineFraming,
                          })
                        }
                        className="w-full px-3 py-2 rounded-lg glass-inset border text-xs text-[#F1F5F9] focus:outline-none focus:border-amber-500"
                      >
                        <option value="any">Auto (CR / LF / CRLF)</option>
                        <option value="crlf">CRLF (\r\n)</option>
                        <option value="cr">CR (\r)</option>
                        <option value="lf">LF (\n)</option>
                      </select>
                    </div>

                    <div className="space-y-1.5">
                      <label
                        htmlFor="serial-prefix"
                        className="block text-xs font-medium text-[#CBD5E1]"
                      >
                        Strip Leading Prefix
                      </label>
                      <input
                        id="serial-prefix"
                        type="text"
                        maxLength={8}
                        value={serialConfig.stripPrefix}
                        onChange={(e) =>
                          setSerialConfig({ ...serialConfig, stripPrefix: e.target.value })
                        }
                        placeholder="Optional prefix"
                        className="w-full px-3 py-2 rounded-lg glass-inset border text-xs font-mono text-[#F1F5F9] focus:outline-none focus:border-amber-500"
                      />
                    </div>

                    <div className="space-y-1.5">
                      <label
                        htmlFor="serial-suffix"
                        className="block text-xs font-medium text-[#CBD5E1]"
                      >
                        Strip Trailing Suffix
                      </label>
                      <input
                        id="serial-suffix"
                        type="text"
                        maxLength={8}
                        value={serialConfig.stripSuffix}
                        onChange={(e) =>
                          setSerialConfig({ ...serialConfig, stripSuffix: e.target.value })
                        }
                        placeholder="Optional suffix"
                        className="w-full px-3 py-2 rounded-lg glass-inset border text-xs font-mono text-[#F1F5F9] focus:outline-none focus:border-amber-500"
                      />
                    </div>
                  </div>

                  <div className="flex items-center justify-between gap-2 text-xs text-[#94A3B8]">
                    <span>
                      Last serial frame:{' '}
                      <strong className="font-mono text-[#F1F5F9]">
                        {serialState.lastRawFrame || 'None yet'}
                      </strong>
                    </span>
                    <button
                      type="button"
                      onClick={() => setSerialConfig({ ...DEFAULT_SERIAL_CONFIG })}
                      className="inline-flex items-center gap-1 text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" />
                      Reset Serial Defaults
                    </button>
                  </div>
                </>
              )}
            </div>
          )}
        </div>

        {/* Footer Telemetry */}
        <div className="px-6 py-3 border-t border-white/[0.08] glass-inset flex flex-wrap items-center justify-between gap-3 text-xs text-[#94A3B8]">
          <div className="flex items-center gap-2 min-w-0">
            <span className="whitespace-nowrap shrink-0">Last external scan:</span>
            {lastScan ? (
              <span className="truncate font-mono text-[#F1F5F9]">
                {lastScan.code}{' '}
                <span className="font-sans text-[#94A3B8]">
                  ({getExternalScanChannelLabel(lastScan.channel)})
                </span>
              </span>
            ) : (
              <span className="text-[#64748B]">None yet</span>
            )}
          </div>
          <span className="font-mono tabular-nums whitespace-nowrap shrink-0">
            {totalExternalScans} external scan{totalExternalScans === 1 ? '' : 's'}
          </span>
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalBody, document.body) : modalBody;
}
