import { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Barcode,
  Grid2x2,
  Minus,
  Plus,
  Printer,
  Search,
  ScrollText,
  X,
} from 'lucide-react';
import { Product, Store } from '../types/pos';
import { formatCents } from '../lib/format';
import { productMatchesSearchQuery } from '../lib/barcodeMatching';
import { BarcodeSvg } from './BarcodeSvg';

export type LabelPrintLayout = 'grid' | 'thermal';

interface BarcodeLabelModalProps {
  store: Store;
  products: Product[];
  initialSelectedCounts?: Record<string, number>;
  onClose: () => void;
}

const MAX_COPIES_PER_SKU = 100;
const MAX_TOTAL_LABELS = 240;

export function BarcodeLabelModal({
  store,
  products,
  initialSelectedCounts,
  onClose,
}: BarcodeLabelModalProps) {
  const [layout, setLayout] = useState<LabelPrintLayout>('grid');
  const [showTitle, setShowTitle] = useState(true);
  const [showPrice, setShowPrice] = useState(true);
  const [showStoreName, setShowStoreName] = useState(false);
  const [search, setSearch] = useState('');
  const [labelCounts, setLabelCounts] = useState<Record<string, number>>(
    () => initialSelectedCounts ?? {},
  );

  const filteredProducts = useMemo(() => {
    const q = search.trim();
    if (!q) return products;
    return products.filter((p) => productMatchesSearchQuery(p, q));
  }, [products, search]);

  const setProductCount = (productId: string, nextVal: number) => {
    const clamped = Math.min(MAX_COPIES_PER_SKU, Math.max(0, Math.round(nextVal)));
    setLabelCounts((prev) => {
      if (clamped === 0) {
        const copy = { ...prev };
        delete copy[productId];
        return copy;
      }
      return { ...prev, [productId]: clamped };
    });
  };

  const handleLoadLowStock = () => {
    const next: Record<string, number> = {};
    for (const p of products) {
      if (p.trackInventory && p.stockQty <= p.lowStockThreshold) {
        next[p.id] = 1;
      }
    }
    setLabelCounts(next);
  };

  const handleLoadMissingBarcode = () => {
    const next: Record<string, number> = {};
    for (const p of products) {
      if (!(p.barcode || '').trim()) {
        next[p.id] = 1;
      }
    }
    setLabelCounts(next);
  };

  const expandedLabels = useMemo(() => {
    const list: Array<{
      key: string;
      product: Product;
      barcodeValue: string;
      usesSkuFallback: boolean;
    }> = [];
    for (const product of products) {
      const count = Math.max(0, Math.round(labelCounts[product.id] ?? 0));
      if (count <= 0) continue;
      const trimmedPrimary = (product.barcode || '').trim();
      const barcodeValue = trimmedPrimary || product.sku;
      const usesSkuFallback = !trimmedPrimary;
      for (let i = 0; i < count; i += 1) {
        if (list.length >= MAX_TOTAL_LABELS) break;
        list.push({
          key: `${product.id}_${i}`,
          product,
          barcodeValue,
          usesSkuFallback,
        });
      }
      if (list.length >= MAX_TOTAL_LABELS) break;
    }
    return list;
  }, [products, labelCounts]);

  const selectedSkuCount = useMemo(
    () => Object.values(labelCounts).filter((qty) => qty > 0).length,
    [labelCounts],
  );

  const modalContent = (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Printable SKU & Shelf Barcode Labels"
      className="fixed inset-0 z-50 glass-backdrop flex items-center justify-center p-4 print-only-labels-backdrop"
    >
      <div className="w-full max-w-5xl glass-modal border rounded-xl overflow-hidden flex flex-col max-h-[92vh] print-only-labels-backdrop">
        {/* Header */}
        <div className="no-print px-6 py-4 border-b border-white/10 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Barcode className="w-5 h-5 text-amber-400" />
            <div>
              <h2 className="text-base font-semibold text-[#F1F5F9]">
                Printable SKU & Shelf Barcode Labels
              </h2>
              <p className="text-xs text-[#94A3B8]">
                Generates Code 128B vector stickers using each item&apos;s primary barcode or SKU fallback.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close barcode label generator"
            className="p-2 rounded-lg text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-white/10 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body: Left Config & Picker / Right Print Sheet */}
        <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden print-only-labels">
          {/* Left Panel (hidden during print) */}
          <div className="no-print w-full lg:w-[390px] shrink-0 border-b lg:border-b-0 lg:border-r border-white/10 flex flex-col min-h-0">
            <div className="p-4 space-y-3 border-b border-white/10 glass-inset">
              <div>
                <p className="text-[11px] font-medium text-[#94A3B8] mb-1.5">Print Layout</p>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setLayout('grid')}
                    aria-pressed={layout === 'grid'}
                    className={`flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-medium cursor-pointer transition-colors ${
                      layout === 'grid'
                        ? 'bg-amber-500/15 border-amber-500/60 text-amber-300'
                        : 'glass-surface text-[#CBD5E1] hover:text-[#F1F5F9]'
                    }`}
                  >
                    <Grid2x2 className="w-3.5 h-3.5" />
                    Grid Sticker Sheet
                  </button>
                  <button
                    type="button"
                    onClick={() => setLayout('thermal')}
                    aria-pressed={layout === 'thermal'}
                    className={`flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-medium cursor-pointer transition-colors ${
                      layout === 'thermal'
                        ? 'bg-amber-500/15 border-amber-500/60 text-amber-300'
                        : 'glass-surface text-[#CBD5E1] hover:text-[#F1F5F9]'
                    }`}
                  >
                    <ScrollText className="w-3.5 h-3.5" />
                    Thermal Roll Label
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-4 text-xs text-[#CBD5E1]">
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showTitle}
                    onChange={(e) => setShowTitle(e.target.checked)}
                    className="accent-amber-500"
                  />
                  Title
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showPrice}
                    onChange={(e) => setShowPrice(e.target.checked)}
                    className="accent-amber-500"
                  />
                  Price
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showStoreName}
                    onChange={(e) => setShowStoreName(e.target.checked)}
                    className="accent-amber-500"
                  />
                  Store Name
                </label>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleLoadLowStock}
                  className="px-2.5 py-1.5 rounded-lg glass-surface border text-[11px] font-medium text-[#CBD5E1] hover:border-amber-500/60 hover:text-amber-300 cursor-pointer"
                >
                  Low Stock SKUs
                </button>
                <button
                  type="button"
                  onClick={handleLoadMissingBarcode}
                  className="px-2.5 py-1.5 rounded-lg glass-surface border text-[11px] font-medium text-[#CBD5E1] hover:border-amber-500/60 hover:text-amber-300 cursor-pointer"
                >
                  Missing Barcode
                </button>
                {selectedSkuCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setLabelCounts({})}
                    className="px-2.5 py-1.5 rounded-lg glass-surface border text-[11px] font-medium text-[#94A3B8] hover:text-red-300 cursor-pointer"
                  >
                    Clear All
                  </button>
                )}
              </div>

              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Filter SKUs, titles, or barcodes..."
                  aria-label="Filter items for barcode labels"
                  className="w-full pl-8 pr-3 py-1.5 rounded-lg glass-panel border text-xs text-[#F1F5F9] focus:outline-none focus:border-amber-500"
                />
              </div>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-white/[0.06]">
              {filteredProducts.length === 0 ? (
                <p className="p-6 text-center text-xs text-[#64748B]">
                  No catalog items match your search.
                </p>
              ) : (
                filteredProducts.map((product) => {
                  const qty = labelCounts[product.id] ?? 0;
                  const codeLabel = (product.barcode || '').trim() || product.sku;
                  const isFallback = !(product.barcode || '').trim();
                  return (
                    <div
                      key={product.id}
                      className="px-4 py-2.5 flex items-center justify-between gap-2 hover:bg-white/[0.03]"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-[#F1F5F9] truncate">{product.name}</p>
                        <p className="text-[11px] font-mono text-[#64748B] truncate">
                          {codeLabel}
                          {isFallback ? ' (SKU fallback)' : ''} · {formatCents(product.priceCents, store.currencySymbol)}
                        </p>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => setProductCount(product.id, qty - 1)}
                          disabled={qty <= 0}
                          aria-label={`Decrease label count for ${product.name}`}
                          className="w-6 h-6 rounded glass-surface border flex items-center justify-center text-[#CBD5E1] disabled:opacity-30 cursor-pointer"
                        >
                          <Minus className="w-3 h-3" />
                        </button>
                        <input
                          type="number"
                          min={0}
                          max={MAX_COPIES_PER_SKU}
                          value={qty}
                          onChange={(e) =>
                            setProductCount(product.id, Number.parseInt(e.target.value, 10) || 0)
                          }
                          aria-label={`Label copies for ${product.name}`}
                          className="w-11 px-1 py-0.5 rounded glass-inset border text-center font-mono tabular-nums text-xs text-[#F1F5F9]"
                        />
                        <button
                          type="button"
                          onClick={() => setProductCount(product.id, qty + 1)}
                          aria-label={`Increase label count for ${product.name}`}
                          className="w-6 h-6 rounded glass-surface border flex items-center justify-center text-[#CBD5E1] hover:border-amber-500/60 cursor-pointer"
                        >
                          <Plus className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Right Panel: Crisp White Label Print Surface */}
          <div className="flex-1 min-h-0 overflow-y-auto bg-[#0D1015]/70 p-4 sm:p-6 print-only-labels">
            <div className="no-print mb-3 flex items-center justify-between text-xs text-[#94A3B8]">
              <span>
                {layout === 'grid'
                  ? 'A4 / Letter 3-Column Sheet Preview'
                  : '58mm Thermal Roll Label Preview'}
              </span>
              <span className="font-mono tabular-nums text-[#CBD5E1]">
                {expandedLabels.length} label{expandedLabels.length === 1 ? '' : 's'} queued
              </span>
            </div>

            {expandedLabels.length === 0 ? (
              <div className="no-print h-64 rounded-xl border border-dashed border-white/15 flex flex-col items-center justify-center text-center p-6">
                <Barcode className="w-8 h-8 text-[#64748B] mb-2" />
                <p className="text-sm font-medium text-[#CBD5E1]">Select SKUs to generate stickers</p>
                <p className="text-xs text-[#64748B] mt-1 max-w-sm">
                  Use the quantity steppers or quick-load buttons on the left to queue printable shelf and merchandise labels.
                </p>
              </div>
            ) : (
              <div
                data-testid="barcode-label-preview"
                data-layout={layout}
                className="bg-white text-black rounded-lg p-4 sm:p-5 shadow-lg print-only-labels"
              >
                <div
                  className={
                    layout === 'grid'
                      ? 'grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3 print-label-grid'
                      : 'flex flex-col items-center gap-3 max-w-[230px] mx-auto print-label-thermal'
                  }
                >
                  {expandedLabels.map((entry) => (
                    <div
                      key={entry.key}
                      data-testid="printable-barcode-label"
                      className="w-full border border-zinc-300 rounded px-3 py-2.5 bg-white text-black flex flex-col justify-between gap-1.5 print-label-card"
                    >
                      {(showStoreName || showTitle || showPrice) && (
                        <div className="space-y-0.5">
                          {showStoreName && (
                            <p className="text-[9px] uppercase tracking-wider text-zinc-600 font-semibold truncate">
                              {store.name}
                            </p>
                          )}
                          <div className="flex items-start justify-between gap-2">
                            {showTitle && (
                              <p className="text-[11px] font-bold leading-tight text-black line-clamp-2">
                                {entry.product.name}
                              </p>
                            )}
                            {showPrice && (
                              <span className="text-xs font-mono font-bold tabular-nums text-black shrink-0">
                                {formatCents(entry.product.priceCents, store.currencySymbol)}
                              </span>
                            )}
                          </div>
                        </div>
                      )}

                      <div className="pt-0.5">
                        <BarcodeSvg
                          value={entry.barcodeValue}
                          barHeight={layout === 'thermal' ? 46 : 38}
                        />
                      </div>

                      <div className="flex items-center justify-between text-[9px] font-mono text-zinc-600">
                        <span>SKU: {entry.product.sku}</span>
                        {entry.usesSkuFallback && <span>TAG</span>}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="no-print px-6 py-3.5 border-t border-white/10 glass-inset flex items-center justify-between gap-3">
          <span className="text-xs text-[#94A3B8]">
            {expandedLabels.length >= MAX_TOTAL_LABELS
              ? `Capped at ${MAX_TOTAL_LABELS} labels per print batch.`
              : 'Code 128B tags scan directly in Register and Receiving.'}
          </span>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg glass-surface border text-xs font-medium text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer"
            >
              Close
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              disabled={expandedLabels.length === 0}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-slate-950 font-semibold text-xs cursor-pointer whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5" />
              Print Labels ({expandedLabels.length})
            </button>
          </div>
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
}
