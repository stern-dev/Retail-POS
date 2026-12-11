import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  Barcode,
  CheckCircle2,
  Edit2,
  History,
  Keyboard,
  Package,
  Plus,
  Printer,
  RotateCcw,
  ScanBarcode,
  Search,
  Volume2,
  VolumeX,
  X,
  Zap,
} from 'lucide-react';
import { Product, SCHEMA_LIMITS, Store } from '../types/pos';
import { formatCents } from '../lib/format';
import { computeProductMargin } from '../lib/poCostAnalytics';
import { useBarcodeScanner } from '../hooks/useBarcodeScanner';
import { useExternalScanConsumer } from '../context/ScannerHubContext';
import { ScanDispatchFeedback } from '../lib/externalScanner';
import {
  loadScannerHapticsEnabled,
  loadScannerMuted,
  playScanBeep,
  primeScannerAudio,
  saveScannerMuted,
  triggerScanHaptics,
} from '../lib/scannerAudio';
import { QuickPrintCopyMode, computeQuickPrintLabelCount } from '../lib/thermalLabels';
import {
  ScanSimulationSource,
  ScanSimulatorMode,
  SimulatedScanResult,
  SimulatorCatalogFilter,
  appendScanHistory,
  filterSimulatorCatalogProducts,
  generateUnknownTestCode,
  getScanMatchChannelLabel,
  getScanSampleCode,
  getScanSourceLabel,
  resolveSimulatedScan,
} from '../lib/scanSimulator';
import { BarcodeSvg } from './BarcodeSvg';

interface BarcodeScanSimulatorModalProps {
  store: Store;
  products: Product[];
  canManageCatalog: boolean;
  copyMode: QuickPrintCopyMode;
  onChangeCopyMode: (next: QuickPrintCopyMode) => void;
  onLaunchThermalPrint: (product: Product, labelCount: number) => void;
  onEditProduct?: (product: Product) => void;
  onCreateProductWithBarcode?: (barcode: string) => void;
  onLocateInCatalog?: (query: string) => void;
  onClose: () => void;
}

const STOCK_STATE_META: Record<
  SimulatedScanResult['stockState'],
  { label: string; textClass: string }
> = {
  in_stock: { label: 'In Stock', textClass: 'text-sage-400' },
  low_stock: { label: 'Low Stock', textClass: 'text-amber-400' },
  out_of_stock: { label: 'Out of Stock', textClass: 'text-red-400' },
  untracked: { label: 'Untracked Inventory', textClass: 'text-sage-400' },
  inactive: { label: 'Hidden / Inactive', textClass: 'text-[#94A3B8]' },
  unmatched: { label: 'Not Found', textClass: 'text-red-400' },
};

function formatScanTime(timestampMs: number): string {
  try {
    return new Date(timestampMs).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  } catch {
    return '';
  }
}

export function BarcodeScanSimulatorModal({
  store,
  products,
  canManageCatalog,
  copyMode,
  onChangeCopyMode,
  onLaunchThermalPrint,
  onEditProduct,
  onCreateProductWithBarcode,
  onLocateInCatalog,
  onClose,
}: BarcodeScanSimulatorModalProps) {
  const [mode, setMode] = useState<ScanSimulatorMode>('lookup');
  const [inputCode, setInputCode] = useState('');
  const [catalogQuery, setCatalogQuery] = useState('');
  const [catalogFilter, setCatalogFilter] = useState<SimulatorCatalogFilter>('all');
  const [scannerMuted, setScannerMuted] = useState<boolean>(() => loadScannerMuted());
  const [hapticsEnabled] = useState<boolean>(() => loadScannerHapticsEnabled());
  const [latestResult, setLatestResult] = useState<SimulatedScanResult | null>(null);
  const [scanHistory, setScanHistory] = useState<SimulatedScanResult[]>([]);
  const [burstBuffer, setBurstBuffer] = useState<string | null>(null);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const burstTimerRef = useRef<number | null>(null);

  const clearBurstTimer = useCallback(() => {
    if (burstTimerRef.current !== null) {
      window.clearTimeout(burstTimerRef.current);
      burstTimerRef.current = null;
    }
    setBurstBuffer(null);
  }, []);

  useEffect(() => {
    inputRef.current?.focus();
    return () => {
      if (burstTimerRef.current !== null) {
        window.clearTimeout(burstTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (burstTimerRef.current !== null) {
          clearBurstTimer();
          return;
        }
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [clearBurstTimer, onClose]);

  const emitScanFeedback = useCallback(
    (kind: 'success' | 'error') => {
      if (!scannerMuted) {
        playScanBeep(kind);
      }
      if (hapticsEnabled) {
        triggerScanHaptics(kind);
      }
    },
    [hapticsEnabled, scannerMuted],
  );

  const executeScan = useCallback(
    (rawCode: string, source: ScanSimulationSource): ScanDispatchFeedback | undefined => {
      primeScannerAudio();
      const result = resolveSimulatedScan(products, rawCode, {
        source,
        mode,
        copyMode,
      });
      if (!result.code) return undefined;

      setLatestResult(result);
      setScanHistory((prev) => appendScanHistory(prev, result, 10));

      if (result.matchedProduct) {
        emitScanFeedback('success');
        if (mode === 'instant_print') {
          onLaunchThermalPrint(result.matchedProduct, result.queuedLabelCount);
        }
        return {
          status: 'matched',
          message: `Matched ${result.matchedProduct.name}`,
        };
      } else {
        emitScanFeedback('error');
        return {
          status: 'unknown',
          message: `Unknown barcode ${result.code}`,
        };
      }
    },
    [copyMode, emitScanFeedback, mode, onLaunchThermalPrint, products],
  );

  const hasScannerHub = useExternalScanConsumer({
    id: 'scan-simulator',
    enabled: burstBuffer === null,
    priority: 40,
    onScan: (scan) => {
      setInputCode(scan.code);
      const source: ScanSimulationSource =
        scan.channel === 'phone'
          ? 'phone_camera'
          : scan.channel === 'serial'
            ? 'serial_port'
            : 'hid_burst';
      return executeScan(scan.code, source);
    },
  });

  useBarcodeScanner({
    enabled: !hasScannerHub && burstBuffer === null,
    onScan: (code) => {
      setInputCode(code);
      executeScan(code, 'hid_burst');
    },
  });

  const startHidBurst = useCallback(
    (rawTargetCode: string) => {
      const code = rawTargetCode.trim();
      if (!code) return;

      clearBurstTimer();
      primeScannerAudio();
      setInputCode(code);

      let index = 0;
      const step = () => {
        index += 1;
        if (index <= code.length) {
          setBurstBuffer(code.slice(0, index));
          burstTimerRef.current = window.setTimeout(step, 16);
          return;
        }
        burstTimerRef.current = null;
        setBurstBuffer(null);
        executeScan(code, 'hid_burst');
      };

      setBurstBuffer('');
      burstTimerRef.current = window.setTimeout(step, 16);
    },
    [clearBurstTimer, executeScan],
  );

  const filteredCatalog = useMemo(
    () => filterSimulatorCatalogProducts(products, catalogQuery, catalogFilter),
    [products, catalogQuery, catalogFilter],
  );

  const fallbackSampleCode = useMemo(() => {
    if (products.length === 0) return '';
    return getScanSampleCode(products[0]);
  }, [products]);

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (burstBuffer !== null) return;
    if (!inputCode.trim()) return;
    executeScan(inputCode, 'manual');
  };

  const handleToggleSound = () => {
    const nextMuted = !scannerMuted;
    setScannerMuted(nextMuted);
    saveScannerMuted(nextMuted);
    if (!nextMuted) {
      primeScannerAudio();
      playScanBeep('success');
    }
  };

  const latestProduct = latestResult?.matchedProduct ?? null;
  const latestLabelQty = latestProduct
    ? computeQuickPrintLabelCount(latestProduct, copyMode)
    : 0;
  const latestMargin =
    latestProduct && typeof latestProduct.costCents === 'number'
      ? computeProductMargin(latestProduct.priceCents, latestProduct.costCents)
      : null;

  const modalContent = (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Barcode Scan Simulator"
    >
      <div className="w-full max-w-5xl max-h-[90vh] flex flex-col rounded-2xl glass-elevated border overflow-hidden shadow-2xl">
        {/* Top Modal Header & Mode Bar */}
        <div className="px-6 py-4 border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2.5">
              <ScanBarcode className="w-5 h-5 text-amber-400 shrink-0" aria-hidden="true" />
              <h2 className="text-base font-semibold text-[#F1F5F9] truncate">
                Barcode Scan Simulator
              </h2>
            </div>
            <p className="text-xs text-[#94A3B8] mt-0.5">
              Test stock lookup resolution, HID wedge bursts, and instant thermal label printing.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {/* Workflow Mode Switch */}
            <div
              role="group"
              aria-label="Simulator workflow mode"
              data-testid="sim-workflow-mode"
              className="inline-flex items-center gap-1 p-1 rounded-lg bg-[#090B0E]/80 border border-white/[0.08]"
            >
              <button
                type="button"
                data-testid="sim-mode-lookup"
                aria-pressed={mode === 'lookup'}
                onClick={() => setMode('lookup')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  mode === 'lookup'
                    ? 'bg-[#242936] text-amber-300'
                    : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                }`}
              >
                <Search className="w-3.5 h-3.5" aria-hidden="true" />
                Stock Lookup
              </button>
              <button
                type="button"
                data-testid="sim-mode-instant-print"
                aria-pressed={mode === 'instant_print'}
                onClick={() => setMode('instant_print')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  mode === 'instant_print'
                    ? 'bg-amber-500/20 text-amber-300'
                    : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                }`}
              >
                <Zap className="w-3.5 h-3.5" aria-hidden="true" />
                Instant Thermal Print
              </button>
            </div>

            {/* Sticker Copy Count Selector */}
            <div
              role="group"
              aria-label="Thermal sticker copy rule"
              data-testid="sim-copy-mode"
              className="inline-flex items-center gap-1 p-1 rounded-lg bg-[#090B0E]/80 border border-white/[0.08]"
            >
              <button
                type="button"
                aria-pressed={copyMode === 'single'}
                onClick={() => onChangeCopyMode('single')}
                className={`px-2.5 py-1.5 rounded-md text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                  copyMode === 'single'
                    ? 'bg-white/[0.12] text-[#F1F5F9]'
                    : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                }`}
              >
                1 Label
              </button>
              <button
                type="button"
                aria-pressed={copyMode === 'match_stock'}
                onClick={() => onChangeCopyMode('match_stock')}
                className={`px-2.5 py-1.5 rounded-md text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                  copyMode === 'match_stock'
                    ? 'bg-amber-500/20 text-amber-300'
                    : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                }`}
              >
                Match Stock
              </button>
            </div>

            <button
              type="button"
              onClick={handleToggleSound}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg glass-surface border text-xs font-medium text-[#CBD5E1] hover:text-[#F1F5F9] whitespace-nowrap shrink-0 cursor-pointer"
              title={scannerMuted ? 'Enable scan audio chime' : 'Mute scan audio chime'}
            >
              {scannerMuted ? (
                <VolumeX className="w-3.5 h-3.5 text-[#94A3B8]" aria-hidden="true" />
              ) : (
                <Volume2 className="w-3.5 h-3.5 text-sage-400" aria-hidden="true" />
              )}
              <span>{scannerMuted ? 'Sound Off' : 'Sound On'}</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close scan simulator"
              className="p-2 rounded-lg text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-white/[0.06] cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Two-Column Body */}
        <div className="flex-1 min-h-0 overflow-y-auto p-6 grid grid-cols-1 lg:grid-cols-12 gap-6">
          {/* Left Column: Trigger Stage, Result Card & Session Log */}
          <div className="lg:col-span-7 flex flex-col gap-5 min-w-0">
            {/* Scan Input & Trigger Actions */}
            <div className="space-y-3">
              <form onSubmit={handleManualSubmit} className="flex flex-wrap items-center gap-2">
                <div className="relative flex-1 min-w-[220px]">
                  <Barcode className="w-4 h-4 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    ref={inputRef}
                    type="text"
                    value={inputCode}
                    onChange={(e) => setInputCode(e.target.value)}
                    maxLength={SCHEMA_LIMITS.PRODUCT_BARCODE_MAX}
                    disabled={burstBuffer !== null}
                    data-testid="scan-simulator-input"
                    aria-label="Simulated barcode or SKU input"
                    placeholder="Enter primary barcode, vendor alias, or SKU..."
                    className="w-full pl-10 pr-3.5 py-2.5 rounded-lg glass-inset border text-sm font-mono text-[#F1F5F9] focus:outline-none focus:border-amber-500 disabled:opacity-60"
                  />
                </div>
                <button
                  type="submit"
                  disabled={burstBuffer !== null || !inputCode.trim()}
                  data-testid="scan-simulator-submit"
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-slate-950 font-semibold text-xs whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <ScanBarcode className="w-4 h-4" aria-hidden="true" />
                  Simulate Scan
                </button>
              </form>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  {burstBuffer !== null ? (
                    <button
                      type="button"
                      onClick={clearBurstTimer}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-500/15 border border-red-500/40 text-red-300 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" aria-hidden="true" />
                      Stop HID Burst
                    </button>
                  ) : (
                    <button
                      type="button"
                      data-testid="scan-simulator-hid-burst"
                      disabled={!inputCode.trim() && !fallbackSampleCode}
                      onClick={() => startHidBurst(inputCode.trim() || fallbackSampleCode)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg glass-surface border text-xs font-medium text-[#CBD5E1] hover:border-amber-500/60 hover:text-[#F1F5F9] disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Keyboard className="w-3.5 h-3.5 text-amber-400" aria-hidden="true" />
                      HID Wedge Burst
                    </button>
                  )}

                  <button
                    type="button"
                    data-testid="scan-simulator-test-unknown"
                    disabled={burstBuffer !== null}
                    onClick={() => {
                      const unknownCode = generateUnknownTestCode(products);
                      setInputCode(unknownCode);
                      executeScan(unknownCode, 'unknown_test');
                    }}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg glass-surface border text-xs font-medium text-[#CBD5E1] hover:border-red-500/50 hover:text-[#F1F5F9] disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-400" aria-hidden="true" />
                    Test Unknown Code
                  </button>
                </div>

                {mode === 'instant_print' && (
                  <span className="text-xs text-amber-300">
                    Matches open Thermal Studio ({copyMode === 'match_stock' ? 'Match Stock' : '1 Label'})
                  </span>
                )}
              </div>

              {burstBuffer !== null && (
                <div
                  data-testid="scan-simulator-burst-readout"
                  className="px-3.5 py-2.5 rounded-lg bg-[#090B0E]/90 border border-amber-500/40 flex items-center justify-between gap-3 text-xs"
                >
                  <span className="text-amber-300 font-medium whitespace-nowrap">
                    Streaming HID keystrokes
                  </span>
                  <span className="font-mono tabular-nums text-[#F1F5F9] truncate">
                    {burstBuffer || '...'}
                  </span>
                </div>
              )}
            </div>

            {/* Live Lookup / Match Card */}
            <div
              data-testid="scan-simulator-result"
              className="rounded-xl bg-[#0D1015]/90 border border-white/[0.08] p-5"
            >
              {!latestResult ? (
                <div className="py-6 text-center space-y-2">
                  <Package className="w-7 h-7 text-[#64748B] mx-auto" aria-hidden="true" />
                  <p className="text-sm font-medium text-[#F1F5F9]">Ready to simulate a scan</p>
                  <p className="text-xs text-[#94A3B8] max-w-md mx-auto">
                    Enter a barcode or SKU above, trigger an HID wedge burst, or select an item from the catalog list on the right.
                  </p>
                </div>
              ) : latestProduct ? (
                <div className="space-y-4">
                  {/* Match Summary Header */}
                  <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-white/[0.08]">
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2 text-xs text-sage-400 font-medium">
                        <CheckCircle2 className="w-4 h-4 shrink-0" aria-hidden="true" />
                        <span>{getScanMatchChannelLabel(latestResult.matchType)}</span>
                        <span aria-hidden="true" className="text-[#64748B]">
                          ·
                        </span>
                        <span className="text-[#94A3B8] font-normal">
                          {getScanSourceLabel(latestResult.source)}
                        </span>
                      </div>
                      <h3 className="text-lg font-semibold text-[#F1F5F9] truncate">
                        {latestProduct.name}
                      </h3>
                      <div className="flex flex-wrap items-center gap-2 text-xs text-[#94A3B8]">
                        <span className="font-mono text-[#CBD5E1]">{latestProduct.sku}</span>
                        <span aria-hidden="true">·</span>
                        <span>{latestProduct.category}</span>
                        <span aria-hidden="true">·</span>
                        <span>
                          Scanned{' '}
                          <span className="font-mono text-[#CBD5E1]">{latestResult.code}</span>
                        </span>
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <p className="text-xl font-mono font-semibold tabular-nums text-[#F1F5F9]">
                        {formatCents(latestProduct.priceCents, store.currencySymbol)}
                      </p>
                      <p className={`text-xs font-medium mt-0.5 ${STOCK_STATE_META[latestResult.stockState].textClass}`}>
                        {STOCK_STATE_META[latestResult.stockState].label}
                        {latestProduct.trackInventory && (
                          <span className="font-mono tabular-nums">
                            {' '}
                            · {latestProduct.stockQty} on hand
                          </span>
                        )}
                      </p>
                    </div>
                  </div>

                  {/* Secondary Details & Scannable Barcode Preview */}
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-4 items-center">
                    <div className="sm:col-span-7 space-y-2 text-xs">
                      <div className="flex items-center justify-between gap-2 py-1 border-b border-white/[0.06]">
                        <span className="text-[#94A3B8]">Primary Barcode</span>
                        <span className="font-mono text-[#F1F5F9]">
                          {latestProduct.barcode || 'None (SKU fallback)'}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2 py-1 border-b border-white/[0.06]">
                        <span className="text-[#94A3B8]">Vendor Aliases</span>
                        <span className="font-mono text-[#CBD5E1] truncate max-w-[210px]">
                          {latestProduct.vendorBarcodes && latestProduct.vendorBarcodes.length > 0
                            ? latestProduct.vendorBarcodes.join(' · ')
                            : 'None'}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2 py-1 border-b border-white/[0.06]">
                        <span className="text-[#94A3B8]">Low-Stock Threshold</span>
                        <span className="font-mono tabular-nums text-[#CBD5E1]">
                          {latestProduct.trackInventory ? latestProduct.lowStockThreshold : 'N/A'}
                        </span>
                      </div>
                      {latestMargin !== null && typeof latestProduct.costCents === 'number' && (
                        <div className="flex items-center justify-between gap-2 py-1">
                          <span className="text-[#94A3B8]">Unit Cost · Margin</span>
                          <span className="font-mono tabular-nums text-[#CBD5E1]">
                            {formatCents(latestProduct.costCents, store.currencySymbol)}
                            {latestMargin.marginPercent !== null
                              ? ` · ${latestMargin.marginPercent.toFixed(1)}%`
                              : ''}
                          </span>
                        </div>
                      )}
                    </div>

                    <div className="sm:col-span-5 bg-white rounded-lg p-3 text-slate-900">
                      <BarcodeSvg
                        value={(latestProduct.barcode || '').trim() || latestProduct.sku}
                        barHeight={38}
                        showValueText={true}
                      />
                    </div>
                  </div>

                  {/* Action Row */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/[0.08]">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        data-testid="sim-result-print-thermal"
                        onClick={() => onLaunchThermalPrint(latestProduct, latestLabelQty)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Printer className="w-3.5 h-3.5" aria-hidden="true" />
                        Print Thermal ({latestLabelQty})
                      </button>

                      {canManageCatalog && onEditProduct && (
                        <button
                          type="button"
                          data-testid="sim-result-edit-product"
                          onClick={() => onEditProduct(latestProduct)}
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg glass-surface border text-xs font-medium text-[#F1F5F9] hover:border-amber-500/60 whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <Edit2 className="w-3.5 h-3.5 text-amber-400" aria-hidden="true" />
                          Edit Product
                        </button>
                      )}
                    </div>

                    {onLocateInCatalog && (
                      <button
                        type="button"
                        data-testid="sim-result-locate-catalog"
                        onClick={() => onLocateInCatalog(latestProduct.sku)}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium text-[#CBD5E1] hover:text-[#F1F5F9] hover:bg-white/[0.06] whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Search className="w-3.5 h-3.5" aria-hidden="true" />
                        Filter in Catalog
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2 text-xs font-medium text-red-400">
                        <AlertTriangle className="w-4 h-4 shrink-0" aria-hidden="true" />
                        <span>Barcode Not Found</span>
                        <span aria-hidden="true" className="text-[#64748B]">
                          ·
                        </span>
                        <span className="text-[#94A3B8] font-normal">
                          {getScanSourceLabel(latestResult.source)}
                        </span>
                      </div>
                      <p className="text-sm font-mono font-semibold text-[#F1F5F9]">
                        {latestResult.code}
                      </p>
                      <p className="text-xs text-[#94A3B8]">
                        No catalog item matched this value across primary barcodes, vendor aliases, or SKUs.
                      </p>
                    </div>
                  </div>

                  {canManageCatalog && onCreateProductWithBarcode && (
                    <div className="pt-2 border-t border-white/[0.08]">
                      <button
                        type="button"
                        data-testid="sim-result-create-with-code"
                        onClick={() => onCreateProductWithBarcode(latestResult.code)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                        Create Product with Code
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Session Scan History */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-medium text-[#CBD5E1]">
                  <History className="w-3.5 h-3.5 text-[#94A3B8]" aria-hidden="true" />
                  <span>Recent Session Scans</span>
                  <span className="text-[#64748B] font-mono tabular-nums">
                    ({scanHistory.length})
                  </span>
                </div>
                {scanHistory.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setScanHistory([]);
                      setLatestResult(null);
                    }}
                    className="inline-flex items-center gap-1 text-xs text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <RotateCcw className="w-3 h-3" aria-hidden="true" />
                    Clear
                  </button>
                )}
              </div>

              <div
                data-testid="scan-simulator-history"
                className="rounded-xl border border-white/[0.08] bg-[#0D1015]/70 divide-y divide-white/[0.06]"
              >
                {scanHistory.length === 0 ? (
                  <p className="px-4 py-3 text-xs text-[#64748B]">
                    No scans recorded in this session yet.
                  </p>
                ) : (
                  scanHistory.map((entry) => (
                    <div
                      key={entry.id}
                      className="px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-[#F1F5F9] truncate">{entry.code}</span>
                          <span aria-hidden="true" className="text-[#64748B]">
                            ·
                          </span>
                          <span
                            className={`truncate ${
                              entry.matchedProduct ? 'text-sage-400 font-medium' : 'text-red-400'
                            }`}
                          >
                            {entry.matchedProduct ? entry.matchedProduct.name : 'Not Found'}
                          </span>
                        </div>
                        <p className="text-[11px] text-[#94A3B8] mt-0.5">
                          {getScanMatchChannelLabel(entry.matchType)} ·{' '}
                          {getScanSourceLabel(entry.source)} ·{' '}
                          <span className="font-mono tabular-nums">
                            {formatScanTime(entry.timestampMs)}
                          </span>
                        </p>
                      </div>

                      {entry.matchedProduct && (
                        <button
                          type="button"
                          onClick={() =>
                            onLaunchThermalPrint(
                              entry.matchedProduct!,
                              computeQuickPrintLabelCount(entry.matchedProduct!, copyMode),
                            )
                          }
                          aria-label={`Open thermal labels for ${entry.matchedProduct.name}`}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md glass-surface border text-[11px] font-medium text-[#CBD5E1] hover:border-amber-500/60 hover:text-amber-300 whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          <Printer className="w-3 h-3" aria-hidden="true" />
                          Thermal
                        </button>
                      )}
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>

          {/* Right Column: Searchable Catalog Sample Picker */}
          <div className="lg:col-span-5 flex flex-col gap-3 min-w-0 lg:border-l lg:border-white/[0.08] lg:pl-6">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-[#F1F5F9]">Catalog Sample Picker</h3>
              <span className="text-xs font-mono tabular-nums text-[#94A3B8]">
                {filteredCatalog.length} SKU{filteredCatalog.length === 1 ? '' : 's'}
              </span>
            </div>

            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={catalogQuery}
                onChange={(e) => setCatalogQuery(e.target.value)}
                data-testid="sim-catalog-search"
                aria-label="Search catalog sample items"
                placeholder="Filter sample SKUs or barcodes..."
                className="w-full pl-9 pr-3 py-2 rounded-lg glass-inset border text-xs text-[#F1F5F9] focus:outline-none focus:border-amber-500"
              />
            </div>

            <div
              role="group"
              aria-label="Filter catalog sample items"
              className="flex items-center gap-1 p-1 rounded-lg bg-[#090B0E]/80 border border-white/[0.08]"
            >
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'barcoded', label: 'Barcoded' },
                  { id: 'sku_fallback', label: 'SKU Fallback' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  aria-pressed={catalogFilter === tab.id}
                  onClick={() => setCatalogFilter(tab.id)}
                  className={`flex-1 px-2.5 py-1 rounded text-[11px] font-medium whitespace-nowrap shrink-0 cursor-pointer ${
                    catalogFilter === tab.id
                      ? 'bg-[#242936] text-amber-300'
                      : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div
              data-testid="sim-catalog-list"
              className="flex-1 min-h-[240px] max-h-[420px] overflow-y-auto rounded-xl border border-white/[0.08] bg-[#0D1015]/70 divide-y divide-white/[0.06]"
            >
              {filteredCatalog.length === 0 ? (
                <p className="px-4 py-8 text-center text-xs text-[#64748B]">
                  No catalog products match this filter.
                </p>
              ) : (
                filteredCatalog.map((product) => {
                  const sampleCode = getScanSampleCode(product);
                  const hasPrimary = Boolean((product.barcode || '').trim());
                  return (
                    <div
                      key={product.id}
                      className="px-3.5 py-3 flex items-center justify-between gap-3 hover:bg-white/[0.03]"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-[#F1F5F9] truncate">
                          {product.name}
                        </p>
                        <p className="text-[11px] text-[#94A3B8] truncate mt-0.5">
                          <span className="font-mono text-[#CBD5E1]">{sampleCode}</span>
                          <span aria-hidden="true"> · </span>
                          <span>{hasPrimary ? 'Primary' : 'SKU Fallback'}</span>
                          <span aria-hidden="true"> · </span>
                          <span className="font-mono tabular-nums">
                            {product.trackInventory ? `${product.stockQty} left` : 'Untracked'}
                          </span>
                        </p>
                        {product.vendorBarcodes && product.vendorBarcodes.length > 0 && (
                          <button
                            type="button"
                            disabled={burstBuffer !== null}
                            onClick={() => {
                              const alias = product.vendorBarcodes![0];
                              setInputCode(alias);
                              executeScan(alias, 'catalog_pick');
                            }}
                            className="mt-1 text-[11px] font-mono text-emerald-400/90 hover:text-emerald-300 underline decoration-dotted cursor-pointer disabled:opacity-40"
                          >
                            Scan alias: {product.vendorBarcodes[0]}
                          </button>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          data-testid={`sim-pick-scan-${product.id}`}
                          disabled={burstBuffer !== null}
                          onClick={() => {
                            setInputCode(sampleCode);
                            executeScan(sampleCode, 'catalog_pick');
                          }}
                          className="px-2.5 py-1.5 rounded-md bg-white/[0.08] hover:bg-amber-500 hover:text-slate-950 text-[#F1F5F9] text-[11px] font-medium disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          Scan
                        </button>
                        <button
                          type="button"
                          data-testid={`sim-pick-hid-${product.id}`}
                          disabled={burstBuffer !== null}
                          onClick={() => startHidBurst(sampleCode)}
                          title={`Run HID burst for ${product.name}`}
                          className="px-2 py-1.5 rounded-md glass-surface border text-[11px] font-medium text-[#CBD5E1] hover:border-amber-500/60 hover:text-amber-300 disabled:opacity-40 whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          HID
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
}
