import React, { useEffect, useMemo, useState } from 'react';
import { PackagePlus, Plus, Search, Trash2, X } from 'lucide-react';
import { Product, PurchaseOrder, SCHEMA_LIMITS, Supplier } from '../types/pos';
import { formatCents } from '../lib/format';
import { productMatchesSearchQuery } from '../lib/barcodeMatching';
import { filterLowStockProductsForSupplier } from '../lib/poCostAnalytics';
import { createPurchaseOrder, fetchSuppliers } from '../services/posService';

interface PurchaseOrderModalProps {
  storeId: string;
  currencySymbol: string;
  products: Product[];
  suppliers?: Supplier[];
  initialSupplierId?: string | null;
  staffUid: string;
  staffName: string;
  onCreated: (po: PurchaseOrder) => void;
  onClose: () => void;
}

interface DraftPoLine {
  productId: string;
  sku: string;
  barcode?: string;
  productName: string;
  currentStock: number;
  orderedQty: number;
  unitCostInput: string;
}

export function PurchaseOrderModal({
  storeId,
  currencySymbol,
  products,
  suppliers,
  initialSupplierId,
  staffUid,
  staffName,
  onCreated,
  onClose,
}: PurchaseOrderModalProps) {
  const [loadedSuppliers, setLoadedSuppliers] = useState<Supplier[]>([]);
  const effectiveSuppliers = suppliers ?? loadedSuppliers;
  const activeSuppliers = useMemo(
    () => effectiveSuppliers.filter((s) => s.active),
    [effectiveSuppliers],
  );

  const initialMatchedSupplier = useMemo(
    () =>
      initialSupplierId
        ? effectiveSuppliers.find((s) => s.id === initialSupplierId) ?? null
        : null,
    [effectiveSuppliers, initialSupplierId],
  );

  const [selectedSupplierId, setSelectedSupplierId] = useState<string>(initialSupplierId || '');
  const [vendorName, setVendorName] = useState(initialMatchedSupplier?.name || '');
  const [poNumber, setPoNumber] = useState('');
  const [notes, setNotes] = useState('');
  const [search, setSearch] = useState('');
  const [lines, setLines] = useState<DraftPoLine[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (suppliers !== undefined || typeof fetchSuppliers !== 'function') return;
    let cancelled = false;
    void fetchSuppliers(storeId)
      .then((res) => {
        if (!cancelled) setLoadedSuppliers(res.suppliers);
      })
      .catch(() => {
        if (!cancelled) setLoadedSuppliers([]);
      });
    return () => {
      cancelled = true;
    };
  }, [storeId, suppliers]);

  useEffect(() => {
    if (!selectedSupplierId) return;
    const match = effectiveSuppliers.find((s) => s.id === selectedSupplierId);
    if (match && !vendorName.trim()) {
      setVendorName(match.name);
    }
  }, [effectiveSuppliers, selectedSupplierId, vendorName]);

  const selectedSupplier = useMemo(
    () =>
      selectedSupplierId
        ? effectiveSuppliers.find((s) => s.id === selectedSupplierId) ?? null
        : null,
    [effectiveSuppliers, selectedSupplierId],
  );

  const searchResults = useMemo(() => {
    const q = search.trim();
    const pool = q ? products.filter((p) => productMatchesSearchQuery(p, q)) : products;
    return pool.slice(0, 12);
  }, [products, search]);

  const totalUnits = useMemo(
    () => lines.reduce((sum, l) => sum + Math.max(0, Math.round(l.orderedQty)), 0),
    [lines],
  );

  const estimatedTotalCents = useMemo(
    () =>
      lines.reduce((sum, l) => {
        const parsed = Number.parseFloat(l.unitCostInput);
        const unitCostCents =
          Number.isFinite(parsed) && parsed >= 0 ? Math.round(parsed * 100) : 0;
        return sum + Math.max(0, Math.round(l.orderedQty)) * unitCostCents;
      }, 0),
    [lines],
  );

  const addProductLine = (product: Product, defaultQty = 5) => {
    setError(null);
    setLines((prev) => {
      const idx = prev.findIndex((l) => l.productId === product.id);
      if (idx !== -1) {
        return prev.map((l, i) =>
          i === idx ? { ...l, orderedQty: Math.min(100000, l.orderedQty + 1) } : l,
        );
      }
      if (prev.length >= SCHEMA_LIMITS.PO_ITEMS_MAX) {
        setError(`Purchase orders support up to ${SCHEMA_LIMITS.PO_ITEMS_MAX} line items.`);
        return prev;
      }
      return [
        ...prev,
        {
          productId: product.id,
          sku: product.sku,
          barcode: product.barcode || '',
          productName: product.name,
          currentStock: product.stockQty,
          orderedQty: Math.max(1, defaultQty),
          unitCostInput:
            typeof product.costCents === 'number' &&
            Number.isFinite(product.costCents) &&
            product.costCents >= 0
              ? (product.costCents / 100).toFixed(2)
              : '',
        },
      ];
    });
  };

  const handleLoadLowStock = () => {
    let lowItems = filterLowStockProductsForSupplier(products, selectedSupplierId || null);

    if (selectedSupplierId && lowItems.length === 0) {
      const hasLinkedSkus = products.some((p) => p.defaultSupplierId === selectedSupplierId);
      if (hasLinkedSkus) {
        setError('All SKUs assigned to this supplier are currently above their low-stock threshold.');
        return;
      }
      lowItems = filterLowStockProductsForSupplier(products, null);
    }

    if (lowItems.length === 0) {
      setError('No products are currently at or below their low-stock threshold.');
      return;
    }

    setError(null);
    setLines((prev) => {
      const existingIds = new Set(prev.map((l) => l.productId));
      const additions: DraftPoLine[] = [];
      for (const p of lowItems) {
        if (existingIds.has(p.id)) continue;
        if (prev.length + additions.length >= SCHEMA_LIMITS.PO_ITEMS_MAX) break;
        const targetStock = Math.max(p.lowStockThreshold * 2, 10);
        additions.push({
          productId: p.id,
          sku: p.sku,
          barcode: p.barcode || '',
          productName: p.name,
          currentStock: p.stockQty,
          orderedQty: Math.max(1, targetStock - p.stockQty),
          unitCostInput:
            typeof p.costCents === 'number' &&
            Number.isFinite(p.costCents) &&
            p.costCents >= 0
              ? (p.costCents / 100).toFixed(2)
              : '',
        });
      }
      return [...prev, ...additions];
    });
  };

  const handleSelectSupplier = (nextId: string) => {
    setSelectedSupplierId(nextId);
    if (!nextId) return;
    const match = effectiveSuppliers.find((s) => s.id === nextId);
    if (match) {
      setVendorName(match.name);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!vendorName.trim()) {
      setError('Enter a vendor or supplier name.');
      return;
    }
    const validLines = lines.filter((l) => Math.round(l.orderedQty) > 0);
    if (validLines.length === 0) {
      setError('Add at least one SKU with an ordered quantity.');
      return;
    }

    setSaving(true);
    setError(null);
    try {
      const created = await createPurchaseOrder(storeId, {
        supplierId: selectedSupplierId || null,
        vendorName,
        poNumber: poNumber.trim() || undefined,
        notes,
        staffUid,
        staffName,
        items: validLines.map((l) => {
          const parsedCost = Number.parseFloat(l.unitCostInput);
          const unitCostCents =
            Number.isFinite(parsedCost) && parsedCost >= 0
              ? Math.round(parsedCost * 100)
              : undefined;
          return {
            productId: l.productId,
            sku: l.sku,
            barcode: l.barcode,
            productName: l.productName,
            orderedQty: Math.round(l.orderedQty),
            ...(unitCostCents !== undefined ? { unitCostCents } : {}),
          };
        }),
      });
      onCreated(created);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create purchase order.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="New Purchase Order"
      className="fixed inset-0 z-50 glass-backdrop flex items-center justify-center p-4"
    >
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-4xl glass-modal border rounded-xl overflow-hidden flex flex-col max-h-[92vh]"
      >
        <div className="px-6 py-4 border-b border-white/10 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <PackagePlus className="w-5 h-5 text-amber-400" />
            <div>
              <h2 className="text-base font-semibold text-[#F1F5F9]">New Purchase Order</h2>
              <p className="text-xs text-[#94A3B8]">
                Queue expected vendor stock so shipments can be scanned right into inventory.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close new purchase order modal"
            className="p-2 rounded-lg text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-white/10 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-5 overflow-y-auto flex-1 min-h-0">
          {error && (
            <div
              role="alert"
              className="p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-xs text-red-300"
            >
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            {effectiveSuppliers.length > 0 && (
              <div className="sm:col-span-3">
                <label
                  htmlFor="po-supplier-select"
                  className="block text-xs font-medium text-[#94A3B8] mb-1.5"
                >
                  Supplier Directory
                </label>
                <div className="flex flex-wrap items-center gap-3">
                  <select
                    id="po-supplier-select"
                    value={selectedSupplierId}
                    onChange={(e) => handleSelectSupplier(e.target.value)}
                    className="flex-1 min-w-[220px] px-3.5 py-2 rounded-lg glass-inset border text-sm text-[#F1F5F9] focus:outline-none focus:border-amber-500"
                  >
                    <option value="">Custom / One-Off Vendor</option>
                    {activeSuppliers.map((sup) => (
                      <option key={sup.id} value={sup.id}>
                        {sup.name} ({sup.paymentTerms || 'Standard'} · {sup.leadTimeDays}d lead)
                      </option>
                    ))}
                    {selectedSupplier && !selectedSupplier.active && (
                      <option value={selectedSupplier.id}>
                        {selectedSupplier.name} (Archived)
                      </option>
                    )}
                  </select>
                  {selectedSupplier && (
                    <span className="text-xs text-[#94A3B8] font-mono">
                      {selectedSupplier.paymentTerms || 'Standard'} · {selectedSupplier.leadTimeDays}d lead
                    </span>
                  )}
                </div>
              </div>
            )}

            <div className="sm:col-span-2">
              <label
                htmlFor="po-vendor-name"
                className="block text-xs font-medium text-[#94A3B8] mb-1.5"
              >
                Vendor / Supplier Name
              </label>
              <input
                id="po-vendor-name"
                type="text"
                value={vendorName}
                onChange={(e) => {
                  const nextName = e.target.value;
                  setVendorName(nextName);
                  if (selectedSupplier && nextName.trim() !== selectedSupplier.name.trim()) {
                    setSelectedSupplierId('');
                  }
                }}
                maxLength={SCHEMA_LIMITS.PO_VENDOR_MAX}
                required
                placeholder="e.g. Pacific Roasters Wholesale"
                className="w-full px-3.5 py-2 rounded-lg glass-inset border text-sm text-[#F1F5F9] focus:outline-none focus:border-amber-500"
              />
            </div>

            <div>
              <label
                htmlFor="po-number-input"
                className="block text-xs font-medium text-[#94A3B8] mb-1.5"
              >
                PO Reference (Optional)
              </label>
              <input
                id="po-number-input"
                type="text"
                value={poNumber}
                onChange={(e) => setPoNumber(e.target.value)}
                maxLength={SCHEMA_LIMITS.PO_NUMBER_MAX}
                placeholder="Auto-generated"
                className="w-full px-3.5 py-2 rounded-lg glass-inset border text-sm font-mono text-[#F1F5F9] focus:outline-none focus:border-amber-500"
              />
            </div>

            <div className="sm:col-span-3">
              <label
                htmlFor="po-notes-input"
                className="block text-xs font-medium text-[#94A3B8] mb-1.5"
              >
                Delivery Notes (Optional)
              </label>
              <input
                id="po-notes-input"
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                maxLength={SCHEMA_LIMITS.PO_NOTES_MAX}
                placeholder="e.g. Expected Thursday morning drop, pallet #2"
                className="w-full px-3.5 py-2 rounded-lg glass-inset border text-sm text-[#F1F5F9] focus:outline-none focus:border-amber-500"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
            {/* Catalog Picker */}
            <div className="lg:col-span-5 glass-inset border rounded-xl overflow-hidden">
              <div className="p-3 border-b border-white/[0.08] space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#F1F5F9]">Add Catalog Items</span>
                  <button
                    type="button"
                    onClick={handleLoadLowStock}
                    className="px-2.5 py-1 rounded-md glass-surface border text-[11px] font-medium text-amber-300 hover:border-amber-500/60 cursor-pointer whitespace-nowrap"
                  >
                    Load Low-Stock SKUs
                  </button>
                </div>
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search SKU, name, barcode..."
                    aria-label="Search catalog to add to purchase order"
                    className="w-full pl-8 pr-3 py-1.5 rounded-lg glass-panel border text-xs text-[#F1F5F9] focus:outline-none focus:border-amber-500"
                  />
                </div>
              </div>

              <div className="divide-y divide-white/[0.06] max-h-64 overflow-y-auto">
                {searchResults.length === 0 ? (
                  <p className="p-4 text-center text-xs text-[#64748B]">
                    No catalog products match "{search}".
                  </p>
                ) : (
                  searchResults.map((product) => {
                    const alreadyAdded = lines.some((l) => l.productId === product.id);
                    return (
                      <div
                        key={product.id}
                        className="px-3 py-2 flex items-center justify-between gap-2 hover:bg-white/[0.03]"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-medium text-[#F1F5F9] truncate">{product.name}</p>
                          <p className="text-[11px] font-mono text-[#64748B] truncate">
                            {product.sku} · On hand: {product.stockQty} ·{' '}
                            {formatCents(product.priceCents, currencySymbol)}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => addProductLine(product)}
                          aria-label={`Add ${product.name} to purchase order`}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md glass-surface border hover:border-amber-500/60 text-xs font-medium text-[#CBD5E1] hover:text-amber-300 cursor-pointer whitespace-nowrap shrink-0"
                        >
                          <Plus className="w-3 h-3" />
                          {alreadyAdded ? '+1' : 'Add'}
                        </button>
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            {/* Ordered Line Items */}
            <div className="lg:col-span-7 glass-inset border rounded-xl overflow-hidden">
              <div className="px-4 py-2.5 border-b border-white/[0.08] flex items-center justify-between text-xs">
                <span className="font-semibold text-[#F1F5F9]">Order Lines ({lines.length})</span>
                <span className="font-mono tabular-nums text-[#94A3B8]">
                  {totalUnits} units total
                </span>
              </div>

              {lines.length === 0 ? (
                <div className="p-8 text-center text-xs text-[#64748B]">
                  Add items from the catalog list or click &quot;Load Low-Stock SKUs&quot;.
                </div>
              ) : (
                <div className="divide-y divide-white/[0.06] max-h-72 overflow-y-auto">
                  {lines.map((line) => (
                    <div
                      key={line.productId}
                      className="px-4 py-2.5 flex flex-wrap sm:flex-nowrap items-center justify-between gap-3"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-medium text-[#F1F5F9] truncate">
                          {line.productName}
                        </p>
                        <p className="text-[11px] font-mono text-[#64748B]">
                          {line.sku} · In stock: {line.currentStock}
                        </p>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <label className="text-[11px] text-[#94A3B8]">
                          Qty
                          <input
                            type="number"
                            min={1}
                            max={100000}
                            value={line.orderedQty}
                            onChange={(e) => {
                              const qty = Math.max(1, Number.parseInt(e.target.value, 10) || 1);
                              setLines((prev) =>
                                prev.map((item) =>
                                  item.productId === line.productId
                                    ? { ...item, orderedQty: qty }
                                    : item,
                                ),
                              );
                            }}
                            aria-label={`Ordered quantity for ${line.productName}`}
                            className="ml-1.5 w-16 px-2 py-1 rounded glass-surface border text-right font-mono tabular-nums text-xs text-[#F1F5F9]"
                          />
                        </label>

                        <label className="text-[11px] text-[#94A3B8]">
                          Cost ({currencySymbol})
                          <input
                            type="number"
                            min={0}
                            step="0.01"
                            value={line.unitCostInput}
                            placeholder="0.00"
                            onChange={(e) => {
                              const val = e.target.value;
                              setLines((prev) =>
                                prev.map((item) =>
                                  item.productId === line.productId
                                    ? { ...item, unitCostInput: val }
                                    : item,
                                ),
                              );
                            }}
                            aria-label={`Unit cost for ${line.productName}`}
                            className="ml-1.5 w-20 px-2 py-1 rounded glass-surface border text-right font-mono tabular-nums text-xs text-[#F1F5F9]"
                          />
                        </label>

                        <button
                          type="button"
                          onClick={() =>
                            setLines((prev) =>
                              prev.filter((item) => item.productId !== line.productId),
                            )
                          }
                          aria-label={`Remove ${line.productName} from PO`}
                          className="p-1.5 text-[#64748B] hover:text-red-400 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="px-6 py-4 border-t border-white/10 glass-inset flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5 text-xs text-[#94A3B8] font-mono tabular-nums">
            <span>
              {lines.length} SKU{lines.length === 1 ? '' : 's'} · {totalUnits} ordered units
            </span>
            <span className="text-[#475569]" aria-hidden="true">
              ·
            </span>
            <span className="text-amber-300 font-semibold">
              Est. PO Cost: {formatCents(estimatedTotalCents, currencySymbol)}
            </span>
          </div>
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg glass-surface border text-xs font-medium text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving || lines.length === 0}
              className="px-5 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-slate-950 font-semibold text-xs cursor-pointer whitespace-nowrap"
            >
              {saving ? 'Creating...' : 'Create Purchase Order'}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
