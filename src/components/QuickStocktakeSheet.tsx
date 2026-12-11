import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  CheckCircle2,
  RotateCcw,
  Search,
  Smartphone,
  X,
} from 'lucide-react';
import { Product, SCHEMA_LIMITS, StockAdjustmentReason } from '../types/pos';
import { computeStocktakeRow, StocktakeMode } from '../lib/catalogImport';
import {
  defaultReasonForAdjustment,
  STOCK_ADJUSTMENT_REASON_OPTIONS,
} from '../lib/stockAdjustment';
import { applyBulkStocktake, StocktakeAdjustmentInput } from '../services/posService';
import { findProductByBarcodeOrSku, productMatchesSearchQuery } from '../lib/barcodeMatching';
import { useExternalScanConsumer, useScannerHubOptional } from '../context/ScannerHubContext';
import { useBarcodeScanner } from '../hooks/useBarcodeScanner';
import {
  ExternalScanChannel,
  getExternalScanChannelLabel,
  ScanDispatchFeedback,
} from '../lib/externalScanner';
import {
  loadScannerHapticsEnabled,
  loadScannerMuted,
  playScanBeep,
  triggerScanHaptics,
} from '../lib/scannerAudio';

interface QuickStocktakeSheetProps {
  storeId: string;
  products: Product[];
  isOnline: boolean;
  staffUid?: string;
  staffName?: string;
  onApplied?: (updatedCount: number) => void;
  onClose: () => void;
}

type SheetFilter = 'all' | 'low' | 'modified';

export function QuickStocktakeSheet({
  storeId,
  products,
  isOnline,
  staffUid = 'manager',
  staffName = 'Manager',
  onApplied,
  onClose,
}: QuickStocktakeSheetProps) {
  const [mode, setMode] = useState<StocktakeMode>('count');
  const [filter, setFilter] = useState<SheetFilter>('all');
  const [search, setSearch] = useState('');
  const [inputsById, setInputsById] = useState<Record<string, string>>({});
  const [reasonCode, setReasonCode] = useState<StockAdjustmentReason>('stocktake');
  const [reasonOverridden, setReasonOverridden] = useState(false);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [lastStocktakeScan, setLastStocktakeScan] = useState<{
    kind: 'counted' | 'unknown';
    code: string;
    channel: ExternalScanChannel;
    productName?: string;
    newQty?: number;
  } | null>(null);

  const hub = useScannerHubOptional();
  const inputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const inputsByIdRef = useRef(inputsById);
  inputsByIdRef.current = inputsById;

  const trackedProducts = useMemo(
    () => products.filter((p) => p.trackInventory),
    [products],
  );

  const evaluations = useMemo(() => {
    const map = new Map<string, ReturnType<typeof computeStocktakeRow>>();
    for (const p of trackedProducts) {
      map.set(
        p.id,
        computeStocktakeRow({
          currentStockQty: p.stockQty,
          mode,
          rawInput: inputsById[p.id] ?? '',
        }),
      );
    }
    return map;
  }, [trackedProducts, mode, inputsById]);

  const summary = useMemo(() => {
    let modifiedCount = 0;
    let invalidCount = 0;
    let netDelta = 0;
    const adjustments: StocktakeAdjustmentInput[] = [];

    for (const p of trackedProducts) {
      const calc = evaluations.get(p.id);
      if (!calc) continue;
      if (!calc.valid) {
        invalidCount += 1;
      } else if (calc.hasChange) {
        modifiedCount += 1;
        netDelta += calc.delta;
        adjustments.push({
          productId: p.id,
          sku: p.sku,
          productName: p.name,
          previousQty: p.stockQty,
          newStockQty: calc.newStockQty,
        });
      }
    }

    return { modifiedCount, invalidCount, netDelta, adjustments };
  }, [trackedProducts, evaluations]);

  const visibleProducts = useMemo(() => {
    return trackedProducts.filter((p) => {
      if (filter === 'low' && p.stockQty > p.lowStockThreshold) {
        return false;
      }
      if (filter === 'modified' && !evaluations.get(p.id)?.hasChange) {
        return false;
      }
      return productMatchesSearchQuery(p, search);
    });
  }, [trackedProducts, filter, search, evaluations]);

  const handleModeSwitch = (nextMode: StocktakeMode) => {
    if (nextMode === mode) return;
    setMode(nextMode);
    setInputsById({});
    setError(null);
    if (!reasonOverridden) {
      setReasonCode(defaultReasonForAdjustment(0, 'stocktake', nextMode));
    }
  };

  const handleRowInput = (productId: string, val: string) => {
    setInputsById((prev) => ({
      ...prev,
      [productId]: val,
    }));
  };

  const handleQuickRestock = (product: Product, addUnits: number) => {
    if (mode === 'restock') {
      const currentRaw = (inputsById[product.id] ?? '').trim();
      const currentNum = /^[+-]?\d+$/.test(currentRaw) ? Number.parseInt(currentRaw, 10) : 0;
      const next = currentNum + addUnits;
      handleRowInput(product.id, next >= 0 ? `+${next}` : String(next));
    } else {
      const currentRaw = (inputsById[product.id] ?? '').trim();
      const base = /^\d+$/.test(currentRaw) ? Number.parseInt(currentRaw, 10) : product.stockQty;
      handleRowInput(product.id, String(Math.max(0, base + addUnits)));
    }
  };

  const handleKeyAdvance = (e: React.KeyboardEvent<HTMLInputElement>, index: number) => {
    if (e.key !== 'Enter') return;
    e.preventDefault();
    const nextProd = visibleProducts[index + 1];
    if (nextProd) {
      inputRefs.current[nextProd.id]?.focus();
      inputRefs.current[nextProd.id]?.select();
    }
  };

  const handleStocktakeScan = useCallback(
    (rawCode: string, channel: ExternalScanChannel): ScanDispatchFeedback | undefined => {
      const code = rawCode.trim();
      if (!code) return undefined;

      const matched = findProductByBarcodeOrSku(trackedProducts, code);
      const muted = loadScannerMuted();
      const haptics = loadScannerHapticsEnabled();

      if (!matched) {
        if (!muted) playScanBeep('error');
        if (haptics) triggerScanHaptics('error');
        setLastStocktakeScan({
          kind: 'unknown',
          code,
          channel,
        });
        return {
          status: 'unknown',
          message: `Barcode ${code} not in tracked stocktake`,
        };
      }

      if (!muted) playScanBeep('success');
      if (haptics) triggerScanHaptics('success');

      const product = matched.product;
      const currentRaw = (inputsByIdRef.current[product.id] ?? '').trim();

      let nextInputStr = '';
      let displayNewQty = product.stockQty;

      if (mode === 'restock') {
        const currentDelta = /^[+-]?\d+$/.test(currentRaw) ? Number.parseInt(currentRaw, 10) : 0;
        const nextDelta = currentDelta + 1;
        nextInputStr = nextDelta >= 0 ? `+${nextDelta}` : String(nextDelta);
        displayNewQty = Math.max(0, product.stockQty + nextDelta);
      } else {
        const base = /^\d+$/.test(currentRaw) ? Number.parseInt(currentRaw, 10) : product.stockQty;
        const nextCount = base + 1;
        nextInputStr = String(nextCount);
        displayNewQty = nextCount;
      }

      setInputsById((prev) => ({
        ...prev,
        [product.id]: nextInputStr,
      }));
      if (search && !productMatchesSearchQuery(product, search)) {
        setSearch('');
      }
      if (filter === 'low' && product.stockQty > product.lowStockThreshold) {
        setFilter('all');
      }

      setLastStocktakeScan({
        kind: 'counted',
        code,
        channel,
        productName: product.name,
        newQty: displayNewQty,
      });

      window.setTimeout(() => {
        const el = inputRefs.current[product.id];
        if (el) {
          el.focus();
          el.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
        }
      }, 0);

      return {
        status: 'stocked',
        message: `Counted: ${product.name} (Qty ${displayNewQty})`,
      };
    },
    [trackedProducts, mode, search, filter],
  );

  const hasScannerHub = useExternalScanConsumer({
    id: 'quick-stocktake',
    enabled: !saving,
    priority: 30,
    onScan: (scan) => handleStocktakeScan(scan.code, scan.channel),
  });

  useBarcodeScanner({
    enabled: !hasScannerHub && !saving,
    onScan: (code) => handleStocktakeScan(code, 'hid'),
  });

  const handleApply = async () => {
    if (!isOnline || summary.modifiedCount === 0 || summary.invalidCount > 0 || saving) return;
    setSaving(true);
    setError(null);
    setProgress({ done: 0, total: summary.adjustments.length });
    try {
      const updated = await applyBulkStocktake(
        storeId,
        summary.adjustments,
        (done, total) => {
          setProgress({ done, total });
        },
        {
          reasonCode,
          note,
          staffUid,
          staffName,
        },
      );
      onApplied?.(updated);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to apply stocktake changes.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="flex-1 overflow-y-auto p-6 space-y-5">
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg glass-surface border text-xs font-medium text-[#CBD5E1] hover:text-[#F1F5F9] cursor-pointer whitespace-nowrap disabled:opacity-50"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Back to Catalog
          </button>
          <div>
            <h1 className="text-xl font-semibold text-[#F1F5F9]">Quick Stocktake & Restock</h1>
            <p className="text-xs text-[#94A3B8] mt-0.5">
              {trackedProducts.length} tracked SKUs · Press Enter to step down rows and apply all edits at once.
            </p>
          </div>
        </div>

        {/* External Scanners + Mode Toggle */}
        <div className="flex flex-wrap items-center gap-2.5">
          {hub && (
            <button
              type="button"
              data-testid="stocktake-external-scanners-btn"
              onClick={() => hub.setHubModalOpen(true)}
              className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-medium cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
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

          {/* Mode Toggle: Counted Qty vs Add / Restock */}
          <div className="flex items-center gap-1 p-1 rounded-lg glass-panel border">
            <button
              type="button"
              onClick={() => handleModeSwitch('count')}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                mode === 'count'
                  ? 'bg-[#242936] text-amber-300'
                  : 'text-[#94A3B8] hover:text-[#F1F5F9]'
              }`}
            >
              Counted Qty
            </button>
            <button
              type="button"
              onClick={() => handleModeSwitch('restock')}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                mode === 'restock'
                  ? 'bg-[#242936] text-sage-300'
                  : 'text-[#94A3B8] hover:text-[#F1F5F9]'
              }`}
            >
              Add / Restock
            </button>
          </div>
        </div>
      </div>

      {!isOnline && (
        <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/30 text-xs text-amber-300 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>Offline mode active. Reconnect to save batch stocktake adjustments.</span>
        </div>
      )}

      {lastStocktakeScan && (
        <div
          data-testid="stocktake-scan-status"
          role="status"
          className={`px-4 py-2.5 rounded-xl glass-panel border flex items-center justify-between gap-3 text-xs ${
            lastStocktakeScan.kind === 'counted'
              ? 'border-emerald-500/45 text-[#F1F5F9]'
              : 'border-amber-500/55 text-amber-200'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            {lastStocktakeScan.kind === 'counted' ? (
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
            )}
            <p className="truncate">
              {lastStocktakeScan.kind === 'counted' ? (
                <>
                  Counted +1: <strong className="text-[#F1F5F9]">{lastStocktakeScan.productName}</strong>{' '}
                  → <span className="font-mono text-emerald-300">{lastStocktakeScan.newQty}</span>{' '}
                  <span className="text-[#94A3B8]">
                    ({getExternalScanChannelLabel(lastStocktakeScan.channel)})
                  </span>
                </>
              ) : (
                <>
                  Barcode <span className="font-mono text-amber-300">{lastStocktakeScan.code}</span> not found in tracked inventory ({getExternalScanChannelLabel(lastStocktakeScan.channel)})
                </>
              )}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setLastStocktakeScan(null)}
            aria-label="Dismiss stocktake scan banner"
            className="p-1 rounded text-[#64748B] hover:text-[#F1F5F9] cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {error && (
        <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-xs text-red-300">
          {error}
        </div>
      )}

      {/* Search, Filter & Action Bar */}
      <div className="flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3">
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 flex-1">
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search SKU, barcode, or product..."
              className="w-full pl-10 pr-4 py-2 rounded-lg glass-panel border text-sm text-[#F1F5F9] focus:outline-none focus:border-sage-500"
            />
          </div>

          <div className="flex items-center gap-1 p-1 rounded-lg glass-panel border overflow-x-auto">
            {(
              [
                { id: 'all', label: `All Tracked (${trackedProducts.length})` },
                { id: 'low', label: 'Low / Out' },
                { id: 'modified', label: `Modified (${summary.modifiedCount})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  filter === tab.id
                    ? 'bg-[#242936] text-sage-300'
                    : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 justify-end">
          <div className="text-xs text-[#94A3B8] flex items-center gap-3">
            <span>
              Net variance:{' '}
              <strong
                className={`font-mono tabular-nums ${
                  summary.netDelta > 0
                    ? 'text-sage-400'
                    : summary.netDelta < 0
                      ? 'text-red-400'
                      : 'text-[#F1F5F9]'
                }`}
              >
                {summary.netDelta > 0 ? `+${summary.netDelta}` : summary.netDelta}
              </strong>
            </span>
            {summary.invalidCount > 0 && (
              <span className="text-red-400 font-medium">
                {summary.invalidCount} invalid input{summary.invalidCount === 1 ? '' : 's'}
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={() => setInputsById({})}
            disabled={Object.keys(inputsById).length === 0 || saving}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg glass-surface border text-xs font-medium text-[#94A3B8] hover:text-[#F1F5F9] disabled:opacity-40 cursor-pointer whitespace-nowrap"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset
          </button>

          <button
            type="button"
            onClick={handleApply}
            disabled={!isOnline || summary.modifiedCount === 0 || summary.invalidCount > 0 || saving}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-slate-950 font-semibold text-xs cursor-pointer whitespace-nowrap"
          >
            <Check className="w-3.5 h-3.5" />
            {saving && progress
              ? `Applying (${progress.done}/${progress.total})...`
              : `Apply Stocktake (${summary.modifiedCount})`}
          </button>
        </div>
      </div>

      {/* Audit Reason & Note Bar */}
      <div className="glass-panel border rounded-xl p-3.5 flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
        <div className="flex items-center gap-2.5 sm:w-64">
          <label
            htmlFor="stocktake-reason-select"
            className="text-xs font-medium text-[#94A3B8] whitespace-nowrap"
          >
            Log Reason
          </label>
          <select
            id="stocktake-reason-select"
            value={reasonCode}
            onChange={(e) => {
              setReasonCode(e.target.value as StockAdjustmentReason);
              setReasonOverridden(true);
            }}
            aria-label="Stocktake reason code"
            className="flex-1 min-w-0 px-3 py-1.5 rounded-lg glass-inset border text-xs font-medium text-[#F1F5F9] focus:outline-none focus:border-amber-500"
          >
            {STOCK_ADJUSTMENT_REASON_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>
        <div className="flex-1">
          <input
            type="text"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            maxLength={SCHEMA_LIMITS.ADJUSTMENT_NOTE_MAX}
            placeholder="Optional audit note (e.g. Monthly cycle count, Supplier PO #412)..."
            aria-label="Stocktake adjustment note"
            className="w-full px-3.5 py-1.5 rounded-lg glass-inset border text-xs text-[#F1F5F9] focus:outline-none focus:border-amber-500"
          />
        </div>
      </div>

      {/* Stocktake Table */}
      <div className="glass-panel border rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-white/[0.08] text-xs font-medium text-[#94A3B8] glass-inset">
                <th className="py-3 px-4">SKU</th>
                <th className="py-3 px-4">Product</th>
                <th className="py-3 px-4">Category</th>
                <th className="py-3 px-4 text-right">Current</th>
                <th className="py-3 px-4">
                  {mode === 'count' ? 'Counted Qty' : 'Add / Restock (+/-)'}
                </th>
                <th className="py-3 px-4 text-right">New Qty</th>
                <th className="py-3 px-4 text-right">Variance</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#242936] text-sm">
              {visibleProducts.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-xs text-[#64748B]">
                    {trackedProducts.length === 0
                      ? 'No inventory-tracked SKUs found.'
                      : 'No products match the current stocktake filter.'}
                  </td>
                </tr>
              ) : (
                visibleProducts.map((product, idx) => {
                  const calc = evaluations.get(product.id)!;
                  const rawVal = inputsById[product.id] ?? '';
                  return (
                    <tr
                      key={product.id}
                      className={`transition-colors ${
                        calc.hasChange ? 'bg-amber-500/[0.04]' : 'hover:bg-[#171B23]/60'
                      }`}
                    >
                      <td className="py-2.5 px-4 font-mono text-xs text-[#94A3B8] whitespace-nowrap">
                        <div>{product.sku}</div>
                        {product.barcode && (
                          <div className="text-[11px] text-[#64748B]">{product.barcode}</div>
                        )}
                      </td>
                      <td className="py-2.5 px-4 font-medium text-[#F1F5F9]">{product.name}</td>
                      <td className="py-2.5 px-4 text-xs text-[#94A3B8] whitespace-nowrap">
                        {product.category}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-[#CBD5E1] whitespace-nowrap">
                        {product.stockQty}
                      </td>
                      <td className="py-2.5 px-4 whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <input
                            ref={(el) => {
                              inputRefs.current[product.id] = el;
                            }}
                            type="text"
                            inputMode="numeric"
                            value={rawVal}
                            onChange={(e) => handleRowInput(product.id, e.target.value)}
                            onKeyDown={(e) => handleKeyAdvance(e, idx)}
                            placeholder={mode === 'count' ? String(product.stockQty) : '+0'}
                            aria-label={
                              mode === 'count'
                                ? `Counted quantity for ${product.name}`
                                : `Restock delta for ${product.name}`
                            }
                            className={`w-24 px-2.5 py-1.5 rounded-lg glass-inset border text-xs font-mono tabular-nums text-[#F1F5F9] focus:outline-none ${
                              !calc.valid
                                ? 'border-red-500/80'
                                : calc.hasChange
                                  ? 'border-amber-500/70'
                                  : 'focus:border-amber-500'
                            }`}
                          />
                          <button
                            type="button"
                            onClick={() => handleQuickRestock(product, 5)}
                            className="px-2 py-1 rounded bg-[#090B0E] border border-[#242936] text-[11px] font-mono text-[#CBD5E1] hover:border-[#363E52] cursor-pointer"
                            title="Add 5 units"
                          >
                            +5
                          </button>
                          <button
                            type="button"
                            onClick={() => handleQuickRestock(product, 10)}
                            className="px-2 py-1 rounded bg-[#090B0E] border border-[#242936] text-[11px] font-mono text-sage-300 hover:border-sage-500/60 cursor-pointer"
                            title="Add 10 units"
                          >
                            +10
                          </button>
                          <button
                            type="button"
                            onClick={() => handleQuickRestock(product, 24)}
                            className="px-2 py-1 rounded bg-[#090B0E] border border-[#242936] text-[11px] font-mono text-sage-300 hover:border-sage-500/60 cursor-pointer"
                            title="Add 24 units"
                          >
                            +24
                          </button>
                        </div>
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-[#F1F5F9] whitespace-nowrap">
                        {calc.valid ? calc.newStockQty : 'Err'}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono tabular-nums text-xs whitespace-nowrap">
                        {!calc.valid ? (
                          <span className="text-red-400">Invalid</span>
                        ) : calc.delta > 0 ? (
                          <span className="text-sage-400 font-medium">+{calc.delta}</span>
                        ) : calc.delta < 0 ? (
                          <span className="text-red-400 font-medium">{calc.delta}</span>
                        ) : (
                          <span className="text-[#64748B]">0</span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
