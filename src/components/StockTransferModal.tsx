import React, { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  ArrowLeftRight,
  Info,
  Minus,
  Plus,
  Search,
  Send,
  Trash2,
  Truck,
  X,
} from 'lucide-react';
import {
  Product,
  SCHEMA_LIMITS,
  StockTransfer,
  StockTransferItem,
  StoreLocation,
} from '../types/pos';
import { productMatchesSearchQuery } from '../lib/barcodeMatching';
import { describeTransferStockPreview, getLocationKindLabel } from '../lib/stockTransfers';
import { createStockTransfer } from '../services/stockTransferService';

interface StockTransferModalProps {
  storeId: string;
  storeName: string;
  products: Product[];
  locations: StoreLocation[];
  isOnline: boolean;
  staffUid: string;
  staffName: string;
  onCreated: (transfer: StockTransfer) => void;
  onOpenLocations: () => void;
  onClose: () => void;
}

export function StockTransferModal({
  storeId,
  storeName,
  products,
  locations,
  isOnline,
  staffUid,
  staffName,
  onCreated,
  onOpenLocations,
  onClose,
}: StockTransferModalProps) {
  const activeLocations = useMemo(
    () => locations.filter((loc) => loc.active),
    [locations],
  );

  const primaryLoc = useMemo(
    () => activeLocations.find((l) => l.isPrimary) ?? activeLocations[0] ?? null,
    [activeLocations],
  );
  const secondaryLoc = useMemo(
    () => activeLocations.find((l) => l.id !== primaryLoc?.id) ?? null,
    [activeLocations, primaryLoc],
  );

  const [fromId, setFromId] = useState<string>(() => primaryLoc?.id ?? '');
  const [toId, setToId] = useState<string>(() => secondaryLoc?.id ?? '');
  const [skuSearch, setSkuSearch] = useState('');
  const [draftItems, setDraftItems] = useState<StockTransferItem[]>([]);
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fromLocation = useMemo(
    () => activeLocations.find((l) => l.id === fromId) ?? null,
    [activeLocations, fromId],
  );
  const toLocation = useMemo(
    () => activeLocations.find((l) => l.id === toId) ?? null,
    [activeLocations, toId],
  );

  const stockPreview = useMemo(
    () => describeTransferStockPreview(fromLocation, toLocation),
    [fromLocation, toLocation],
  );

  const productById = useMemo(() => {
    const map = new Map<string, Product>();
    for (const p of products) map.set(p.id, p);
    return map;
  }, [products]);

  const catalogMatches = useMemo(() => {
    return products
      .filter((p) => p.active && productMatchesSearchQuery(p, skuSearch))
      .slice(0, 24);
  }, [products, skuSearch]);

  const outboundShortageItem = useMemo(() => {
    if (!fromLocation?.isPrimary) return null;
    for (const item of draftItems) {
      const p = productById.get(item.productId);
      if (p && p.trackInventory && item.quantity > p.stockQty) {
        return { item, available: p.stockQty };
      }
    }
    return null;
  }, [draftItems, fromLocation, productById]);

  const totalUnits = useMemo(
    () => draftItems.reduce((sum, item) => sum + item.quantity, 0),
    [draftItems],
  );

  const handleAddProduct = (product: Product) => {
    setError(null);
    setDraftItems((prev) => {
      const existingIdx = prev.findIndex((entry) => entry.productId === product.id);
      if (existingIdx >= 0) {
        return prev.map((entry, idx) =>
          idx === existingIdx
            ? {
                ...entry,
                quantity: Math.min(SCHEMA_LIMITS.TRANSFER_QTY_MAX, entry.quantity + 1),
              }
            : entry,
        );
      }
      if (prev.length >= SCHEMA_LIMITS.TRANSFER_ITEMS_MAX) return prev;
      return [
        ...prev,
        {
          productId: product.id,
          sku: product.sku,
          productName: product.name,
          quantity: 1,
        },
      ];
    });
  };

  const handleUpdateQty = (productId: string, qty: number) => {
    const cleanQty = Math.min(SCHEMA_LIMITS.TRANSFER_QTY_MAX, Math.max(1, Math.round(qty) || 1));
    setDraftItems((prev) =>
      prev.map((item) => (item.productId === productId ? { ...item, quantity: cleanQty } : item)),
    );
  };

  const handleRemoveItem = (productId: string) => {
    setDraftItems((prev) => prev.filter((item) => item.productId !== productId));
  };

  const handleSwapRoute = () => {
    setFromId(toId);
    setToId(fromId);
  };

  const submitTransfer = async (shipImmediately: boolean) => {
    if (!isOnline || submitting) return;
    if (!fromLocation || !toLocation) {
      setError('Select both origin and destination locations.');
      return;
    }
    if (fromLocation.id === toLocation.id) {
      setError('Origin and destination locations must be different.');
      return;
    }
    if (draftItems.length === 0) {
      setError('Add at least one SKU to transfer.');
      return;
    }
    if (shipImmediately && outboundShortageItem) {
      setError(
        `Insufficient Main Store stock for ${outboundShortageItem.item.sku} (${outboundShortageItem.available} available, ${outboundShortageItem.item.quantity} requested).`,
      );
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      const created = await createStockTransfer(storeId, {
        fromLocation,
        toLocation,
        items: draftItems,
        notes,
        storeName,
        shipImmediately,
        actor: {
          staffUid,
          staffName,
        },
      });
      onCreated(created);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to record stock transfer.');
    } finally {
      setSubmitting(false);
    }
  };

  const modalContent = (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="New Stock Transfer"
    >
      <div className="w-full max-w-4xl max-h-[90vh] flex flex-col rounded-2xl glass-elevated border overflow-hidden shadow-2xl">
        <div className="px-6 py-4 border-b border-white/[0.08] flex items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Truck className="w-5 h-5 text-amber-400 shrink-0" aria-hidden="true" />
              <h2 className="text-base font-semibold text-[#F1F5F9]">New Stock Transfer</h2>
            </div>
            <p className="text-xs text-[#94A3B8] mt-0.5">
              Move stock between Main Store and saved warehouses or sister locations.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close new stock transfer"
            className="p-2 rounded-lg text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-white/[0.06] cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-6 space-y-5">
          {activeLocations.length < 2 && (
            <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/30 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-200">
              <span>
                Add at least one secondary warehouse or storefront location before logging transfers.
              </span>
              <button
                type="button"
                onClick={onOpenLocations}
                className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold whitespace-nowrap cursor-pointer"
              >
                Add Location
              </button>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="px-4 py-3 rounded-lg bg-red-500/10 border border-red-500/30 text-xs text-red-300"
            >
              {error}
            </div>
          )}

          {/* Origin & Destination Route */}
          <div className="grid grid-cols-1 md:grid-cols-11 gap-3 items-end">
            <div className="md:col-span-5">
              <label className="block text-xs text-[#94A3B8] mb-1.5">From Location (Origin)</label>
              <select
                value={fromId}
                onChange={(e) => setFromId(e.target.value)}
                aria-label="Origin location"
                data-testid="transfer-from-select"
                className="w-full px-3 py-2.5 rounded-lg glass-inset border text-xs text-[#F1F5F9] focus:outline-none focus:border-amber-500"
              >
                {activeLocations.map((loc) => (
                  <option key={loc.id} value={loc.id}>
                    {loc.name} ({loc.code}) · {getLocationKindLabel(loc.kind)}
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-1 flex justify-center">
              <button
                type="button"
                onClick={handleSwapRoute}
                aria-label="Swap origin and destination"
                title="Swap origin and destination"
                className="p-2.5 rounded-lg glass-surface border text-[#CBD5E1] hover:border-amber-500/60 hover:text-amber-300 cursor-pointer"
              >
                <ArrowLeftRight className="w-4 h-4" />
              </button>
            </div>

            <div className="md:col-span-5">
              <label className="block text-xs text-[#94A3B8] mb-1.5">
                To Location (Destination)
              </label>
              <select
                value={toId}
                onChange={(e) => setToId(e.target.value)}
                aria-label="Destination location"
                data-testid="transfer-to-select"
                className="w-full px-3 py-2.5 rounded-lg glass-inset border text-xs text-[#F1F5F9] focus:outline-none focus:border-amber-500"
              >
                <option value="">Select destination...</option>
                {activeLocations.map((loc) => (
                  <option key={loc.id} value={loc.id}>
                    {loc.name} ({loc.code}) · {getLocationKindLabel(loc.kind)}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Stock Impact Explanation */}
          <div
            data-testid="transfer-impact-banner"
            className={`px-4 py-3 rounded-xl border text-xs flex items-center gap-2.5 ${
              stockPreview.mode === 'invalid'
                ? 'bg-red-500/10 border-red-500/30 text-red-300'
                : stockPreview.mode === 'outbound'
                  ? 'bg-amber-500/10 border-amber-500/30 text-amber-200'
                  : stockPreview.mode === 'inbound'
                    ? 'bg-sage-500/10 border-sage-500/30 text-sage-200'
                    : 'bg-white/[0.04] border-white/[0.08] text-[#CBD5E1]'
            }`}
          >
            <Info className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{stockPreview.summary}</span>
          </div>

          {/* Two-Column SKU Picker + Draft Items */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className="lg:col-span-5 space-y-2.5">
              <label className="block text-xs font-medium text-[#CBD5E1]">Add Catalog SKUs</label>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={skuSearch}
                  onChange={(e) => setSkuSearch(e.target.value)}
                  placeholder="Search SKU, barcode, or product..."
                  aria-label="Search SKUs to transfer"
                  className="w-full pl-9 pr-3 py-2 rounded-lg glass-inset border text-xs text-[#F1F5F9] focus:outline-none focus:border-amber-500"
                />
              </div>
              <div className="max-h-60 overflow-y-auto rounded-xl border border-white/[0.08] bg-[#0D1015]/70 divide-y divide-white/[0.06]">
                {catalogMatches.length === 0 ? (
                  <p className="px-3 py-6 text-center text-xs text-[#64748B]">
                    No active catalog products match.
                  </p>
                ) : (
                  catalogMatches.map((product) => (
                    <div
                      key={product.id}
                      className="px-3 py-2.5 flex items-center justify-between gap-2 hover:bg-white/[0.03]"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-medium text-[#F1F5F9] truncate">
                          {product.name}
                        </p>
                        <p className="text-[11px] text-[#94A3B8] font-mono tabular-nums">
                          {product.sku} ·{' '}
                          {product.trackInventory ? `${product.stockQty} on hand` : 'Untracked'}
                        </p>
                      </div>
                      <button
                        type="button"
                        data-testid={`transfer-add-sku-${product.id}`}
                        onClick={() => handleAddProduct(product)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-white/[0.08] hover:bg-amber-500 hover:text-slate-950 text-[11px] font-medium text-[#F1F5F9] whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        <Plus className="w-3 h-3" />
                        Add
                      </button>
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="lg:col-span-7 space-y-2.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-[#CBD5E1]">Transfer Line Items</span>
                <span className="font-mono tabular-nums text-[#94A3B8]">
                  {draftItems.length} SKU{draftItems.length === 1 ? '' : 's'} · {totalUnits} unit
                  {totalUnits === 1 ? '' : 's'}
                </span>
              </div>

              <div className="min-h-[200px] max-h-60 overflow-y-auto rounded-xl border border-white/[0.08] bg-[#0D1015]/70 divide-y divide-white/[0.06]">
                {draftItems.length === 0 ? (
                  <p className="px-4 py-12 text-center text-xs text-[#64748B]">
                    Select SKUs on the left to build this stock transfer manifest.
                  </p>
                ) : (
                  draftItems.map((item) => {
                    const catalogProduct = productById.get(item.productId);
                    const isShort = Boolean(
                      fromLocation?.isPrimary &&
                        catalogProduct?.trackInventory &&
                        item.quantity > catalogProduct.stockQty,
                    );
                    return (
                      <div
                        key={item.productId}
                        className="px-3.5 py-2.5 flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-medium text-[#F1F5F9] truncate">
                            {item.productName}
                          </p>
                          <p className="text-[11px] font-mono text-[#94A3B8]">
                            {item.sku}
                            {catalogProduct?.trackInventory && (
                              <span> · {catalogProduct.stockQty} in Main Store</span>
                            )}
                          </p>
                          {isShort && (
                            <p className="text-[11px] text-red-400 flex items-center gap-1 mt-0.5">
                              <AlertTriangle className="w-3 h-3 shrink-0" />
                              Exceeds available Main Store stock
                            </p>
                          )}
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => handleUpdateQty(item.productId, item.quantity - 1)}
                            disabled={item.quantity <= 1}
                            aria-label={`Decrease ${item.productName} quantity`}
                            className="p-1.5 rounded bg-[#090B0E] border border-[#242936] text-[#CBD5E1] disabled:opacity-40 cursor-pointer"
                          >
                            <Minus className="w-3 h-3" />
                          </button>
                          <input
                            type="number"
                            min={1}
                            max={SCHEMA_LIMITS.TRANSFER_QTY_MAX}
                            value={item.quantity}
                            onChange={(e) =>
                              handleUpdateQty(item.productId, Number(e.target.value))
                            }
                            aria-label={`Quantity for ${item.productName}`}
                            className="w-16 px-2 py-1 rounded glass-inset border text-xs font-mono tabular-nums text-center text-[#F1F5F9] focus:outline-none focus:border-amber-500"
                          />
                          <button
                            type="button"
                            onClick={() => handleUpdateQty(item.productId, item.quantity + 1)}
                            aria-label={`Increase ${item.productName} quantity`}
                            className="p-1.5 rounded bg-[#090B0E] border border-[#242936] text-[#CBD5E1] cursor-pointer"
                          >
                            <Plus className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRemoveItem(item.productId)}
                            aria-label={`Remove ${item.productName}`}
                            className="p-1.5 rounded text-[#64748B] hover:text-red-400 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              <div>
                <label className="block text-xs text-[#94A3B8] mb-1">
                  Transfer / Carrier Note (Optional)
                </label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  maxLength={SCHEMA_LIMITS.TRANSFER_NOTES_MAX}
                  placeholder="e.g. Morning van replenishment or shelf rebalance..."
                  aria-label="Transfer note"
                  className="w-full px-3 py-2 rounded-lg glass-inset border text-xs text-[#F1F5F9] focus:outline-none focus:border-amber-500"
                />
              </div>
            </div>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="px-6 py-4 border-t border-white/[0.08] flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            className="px-4 py-2 rounded-lg glass-surface border text-xs font-medium text-[#CBD5E1] hover:text-[#F1F5F9] cursor-pointer whitespace-nowrap"
          >
            Cancel
          </button>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="transfer-submit-pending"
              disabled={
                !isOnline ||
                submitting ||
                activeLocations.length < 2 ||
                stockPreview.mode === 'invalid' ||
                draftItems.length === 0
              }
              onClick={() => void submitTransfer(false)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg glass-surface border text-xs font-medium text-[#F1F5F9] hover:border-amber-500/60 disabled:opacity-40 cursor-pointer whitespace-nowrap"
            >
              <Truck className="w-3.5 h-3.5 text-amber-400" />
              {submitting ? 'Saving...' : 'Save as Pending'}
            </button>

            <button
              type="button"
              data-testid="transfer-submit-ship"
              disabled={
                !isOnline ||
                submitting ||
                activeLocations.length < 2 ||
                stockPreview.mode === 'invalid' ||
                draftItems.length === 0 ||
                Boolean(outboundShortageItem)
              }
              onClick={() => void submitTransfer(true)}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-slate-950 font-semibold text-xs cursor-pointer whitespace-nowrap"
            >
              <Send className="w-3.5 h-3.5" />
              {submitting ? 'Dispatching...' : 'Create & Ship Now'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
}
