import React, { useEffect, useMemo, useState } from 'react';
import { Camera, Plus, Printer, Trash2, X } from 'lucide-react';
import {
  ModifierGroup,
  Product,
  SCHEMA_LIMITS,
  StockAdjustmentReason,
  Supplier,
} from '../types/pos';
import { STUDIO_IMAGE_PRESETS } from '../lib/starterCatalog';
import { formatCents, parseCurrencyInputToCents } from '../lib/format';
import { computeProductMargin } from '../lib/poCostAnalytics';
import {
  defaultReasonForAdjustment,
  STOCK_ADJUSTMENT_REASON_OPTIONS,
} from '../lib/stockAdjustment';
import {
  findBarcodeConflict,
  normalizeBarcode,
  sanitizeVendorBarcodes,
} from '../lib/barcodeMatching';
import {
  QuickPrintPrefs,
  loadQuickPrintPrefs,
  saveQuickPrintPrefs,
} from '../lib/thermalLabels';
import { fetchSuppliers, saveProduct } from '../services/posService';
import { CameraScannerModal } from './CameraScannerModal';

interface ProductEditorModalProps {
  storeId: string;
  currencySymbol: string;
  defaultLowStock: number;
  product: Product | null;
  existingProducts?: Product[];
  suppliers?: Supplier[];
  initialBarcode?: string;
  staffUid?: string;
  staffName?: string;
  quickPrintPrefs?: QuickPrintPrefs;
  onChangeQuickPrintPrefs?: (next: QuickPrintPrefs) => void;
  onSaved?: (product: Product) => void;
  onSaveAndPrint?: (product: Product) => void;
  onClose: () => void;
}

export function ProductEditorModal({
  storeId,
  currencySymbol,
  defaultLowStock,
  product,
  existingProducts = [],
  suppliers,
  initialBarcode = '',
  staffUid = 'manager',
  staffName = 'Manager',
  quickPrintPrefs,
  onChangeQuickPrintPrefs,
  onSaved,
  onSaveAndPrint,
  onClose,
}: ProductEditorModalProps) {
  const [loadedSuppliers, setLoadedSuppliers] = useState<Supplier[]>([]);
  const [internalQuickPrintPrefs, setInternalQuickPrintPrefs] = useState<QuickPrintPrefs>(
    () => quickPrintPrefs ?? loadQuickPrintPrefs(),
  );
  const activeQuickPrintPrefs = quickPrintPrefs ?? internalQuickPrintPrefs;

  const updateQuickPrintPrefs = (next: QuickPrintPrefs) => {
    saveQuickPrintPrefs(next);
    if (onChangeQuickPrintPrefs) {
      onChangeQuickPrintPrefs(next);
    } else {
      setInternalQuickPrintPrefs(next);
    }
  };
  const effectiveSuppliers = suppliers ?? loadedSuppliers;
  const activeSuppliers = useMemo(
    () => effectiveSuppliers.filter((s) => s.active),
    [effectiveSuppliers],
  );

  const [sku, setSku] = useState(
    product?.sku || (initialBarcode ? `SKU-${initialBarcode.slice(-6).toUpperCase()}` : ''),
  );
  const [barcode, setBarcode] = useState(product?.barcode || initialBarcode);
  const [vendorBarcodes, setVendorBarcodes] = useState<string[]>(() =>
    sanitizeVendorBarcodes(product?.vendorBarcodes, product?.barcode || initialBarcode),
  );
  const [vendorBarcodeInput, setVendorBarcodeInput] = useState('');
  const [cameraTarget, setCameraTarget] = useState<'primary' | 'vendor' | null>(null);
  const [name, setName] = useState(product?.name || '');
  const [category, setCategory] = useState(product?.category || 'Apparel');
  const [priceInput, setPriceInput] = useState(
    product ? (product.priceCents / 100).toFixed(2) : '',
  );
  const [costInput, setCostInput] = useState(
    product && typeof product.costCents === 'number' && Number.isFinite(product.costCents)
      ? (product.costCents / 100).toFixed(2)
      : '',
  );
  const [defaultSupplierId, setDefaultSupplierId] = useState(product?.defaultSupplierId || '');
  const [stockQty, setStockQty] = useState(String(product?.stockQty ?? 10));
  const [lowStockThreshold, setLowStockThreshold] = useState(
    String(product?.lowStockThreshold ?? defaultLowStock),
  );
  const [trackInventory, setTrackInventory] = useState(product?.trackInventory ?? true);
  const [active, setActive] = useState(product?.active ?? true);
  const [imageUrl, setImageUrl] = useState(product?.imageUrl || '');
  const [modifierGroups, setModifierGroups] = useState<ModifierGroup[]>(
    product?.modifierGroups || [],
  );
  const [adjustmentReason, setAdjustmentReason] = useState<StockAdjustmentReason>('correction');
  const [reasonOverridden, setReasonOverridden] = useState(false);
  const [adjustmentNote, setAdjustmentNote] = useState('');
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

  const parsedPriceCents = parseCurrencyInputToCents(priceInput);
  const parsedCostCents =
    costInput.trim() === '' ? undefined : parseCurrencyInputToCents(costInput);
  const marginPreview = useMemo(
    () => computeProductMargin(parsedPriceCents, parsedCostCents),
    [parsedPriceCents, parsedCostCents],
  );

  const selectedSupplier = useMemo(
    () =>
      defaultSupplierId
        ? effectiveSuppliers.find((s) => s.id === defaultSupplierId) ?? null
        : null,
    [effectiveSuppliers, defaultSupplierId],
  );

  const parsedStockQty = Math.min(1000000, Math.max(0, Number.parseInt(stockQty, 10) || 0));
  const stockDelta = product && trackInventory ? parsedStockQty - product.stockQty : 0;
  const hasStockChange = Boolean(product && trackInventory && stockDelta !== 0);

  const addModifierGroup = () => {
    if (modifierGroups.length >= SCHEMA_LIMITS.MODIFIER_GROUPS_MAX) return;
    setModifierGroups((prev) => [
      ...prev,
      {
        id: `grp_${Date.now()}`,
        name: 'Variant',
        required: true,
        options: [{ id: `opt_${Date.now()}`, label: 'Standard', priceDeltaCents: 0 }],
      },
    ]);
  };

  const addOptionToGroup = (groupIdx: number) => {
    setModifierGroups((prev) =>
      prev.map((g, idx) =>
        idx === groupIdx
          ? {
              ...g,
              options: [
                ...g.options,
                { id: `opt_${Date.now()}_${g.options.length}`, label: 'New Option', priceDeltaCents: 0 },
              ],
            }
          : g,
      ),
    );
  };

  const addVendorBarcode = (rawCode: string) => {
    const clean = normalizeBarcode(rawCode);
    if (!clean) return;
    const lower = clean.toLowerCase();
    if (normalizeBarcode(barcode).toLowerCase() === lower) {
      setError(`"${clean}" is already the primary barcode.`);
      return;
    }
    if (vendorBarcodes.some((code) => code.toLowerCase() === lower)) {
      setVendorBarcodeInput('');
      setError(null);
      return;
    }
    if (vendorBarcodes.length >= SCHEMA_LIMITS.VENDOR_BARCODES_MAX) {
      setError(`Maximum of ${SCHEMA_LIMITS.VENDOR_BARCODES_MAX} vendor barcodes per product.`);
      return;
    }
    if (existingProducts.length > 0) {
      const conflict = findBarcodeConflict(existingProducts, clean, product?.id);
      if (conflict) {
        setError(`Barcode "${clean}" is already assigned to "${conflict.name}" (${conflict.sku}).`);
        return;
      }
    }
    setError(null);
    setVendorBarcodes((prev) => [...prev, clean]);
    setVendorBarcodeInput('');
  };

  const saveCurrentProduct = async (printAfterSave: boolean) => {
    if (!name.trim() || !sku.trim()) {
      setError('SKU and product name are required.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const resolvedSupplierName = defaultSupplierId
        ? selectedSupplier?.name || product?.defaultSupplierName || ''
        : '';

      const saved = await saveProduct(
        storeId,
        product?.id || null,
        {
          sku,
          barcode,
          vendorBarcodes: sanitizeVendorBarcodes(vendorBarcodes, barcode),
          name,
          category,
          priceCents: parsedPriceCents,
          costCents: parsedCostCents,
          defaultSupplierId: defaultSupplierId || null,
          defaultSupplierName: resolvedSupplierName,
          stockQty: parsedStockQty,
          lowStockThreshold: Math.max(0, Number.parseInt(lowStockThreshold, 10) || 0),
          trackInventory,
          imageUrl,
          modifierGroups,
          active,
        },
        hasStockChange && product
          ? {
              previousQty: product.stockQty,
              reasonCode: adjustmentReason,
              note: adjustmentNote,
              staffUid,
              staffName,
              source: 'editor',
            }
          : undefined,
      );
      onSaved?.(saved);
      if (printAfterSave && onSaveAndPrint) {
        onSaveAndPrint(saved);
      } else {
        onClose();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save product.');
    } finally {
      setSaving(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await saveCurrentProduct(activeQuickPrintPrefs.enabled && Boolean(onSaveAndPrint));
  };

  return (
    <div className="fixed inset-0 z-50 glass-backdrop flex items-center justify-center p-4">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-2xl glass-modal border rounded-xl overflow-hidden flex flex-col max-h-[90vh]"
      >
        <div className="px-6 py-4 border-b border-white/10 flex items-center justify-between">
          <h2 className="text-base font-semibold text-[#F1F5F9]">
            {product ? 'Edit Product' : 'New Product'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-white/10 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-5 overflow-y-auto">
          {error && (
            <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-xs text-red-300">
              {error}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">SKU</label>
              <input
                type="text"
                value={sku}
                onChange={(e) => setSku(e.target.value)}
                maxLength={SCHEMA_LIMITS.PRODUCT_SKU_MAX}
                required
                placeholder="e.g. APP-0109"
                className="w-full px-3.5 py-2 rounded-lg glass-inset border text-sm font-mono text-[#F1F5F9] focus:outline-none focus:border-amber-500"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">
                Barcode (Optional)
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={barcode}
                  onChange={(e) => setBarcode(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                    }
                  }}
                  maxLength={SCHEMA_LIMITS.PRODUCT_BARCODE_MAX}
                  placeholder="UPC / EAN / QR..."
                  className="flex-1 min-w-0 px-3.5 py-2 rounded-lg glass-inset border text-sm font-mono text-[#F1F5F9] focus:outline-none focus:border-amber-500"
                />
                <button
                  type="button"
                  onClick={() => setCameraTarget('primary')}
                  className="px-3 py-2 rounded-lg glass-surface border hover:border-amber-500/60 text-xs font-medium text-[#CBD5E1] hover:text-amber-400 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                  title="Scan barcode with camera"
                >
                  <Camera className="w-3.5 h-3.5" />
                  Scan
                </button>
              </div>
            </div>

            <div className="sm:col-span-2">
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <label
                  htmlFor="vendor-barcode-input"
                  className="block text-xs font-medium text-[#94A3B8]"
                >
                  Vendor Barcodes (Optional Aliases)
                </label>
                <span className="text-[11px] font-mono tabular-nums text-[#64748B]">
                  {vendorBarcodes.length}/{SCHEMA_LIMITS.VENDOR_BARCODES_MAX}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <input
                  id="vendor-barcode-input"
                  type="text"
                  value={vendorBarcodeInput}
                  onChange={(e) => setVendorBarcodeInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      addVendorBarcode(vendorBarcodeInput);
                    }
                  }}
                  maxLength={SCHEMA_LIMITS.PRODUCT_BARCODE_MAX}
                  placeholder="Add alternate supplier UPC / EAN / QR..."
                  className="flex-1 min-w-0 px-3.5 py-2 rounded-lg glass-inset border text-sm font-mono text-[#F1F5F9] focus:outline-none focus:border-amber-500"
                />
                <button
                  type="button"
                  onClick={() => addVendorBarcode(vendorBarcodeInput)}
                  disabled={!vendorBarcodeInput.trim()}
                  className="px-3 py-2 rounded-lg glass-surface border hover:border-amber-500/60 disabled:opacity-40 text-xs font-medium text-[#F1F5F9] cursor-pointer whitespace-nowrap shrink-0"
                >
                  Add
                </button>
                <button
                  type="button"
                  onClick={() => setCameraTarget('vendor')}
                  className="px-3 py-2 rounded-lg glass-surface border hover:border-amber-500/60 text-xs font-medium text-[#CBD5E1] hover:text-amber-400 inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
                  title="Scan vendor barcode with camera"
                >
                  <Camera className="w-3.5 h-3.5" />
                  Scan
                </button>
              </div>
              {vendorBarcodes.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {vendorBarcodes.map((code) => (
                    <span
                      key={code}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md glass-surface border text-xs font-mono text-[#CBD5E1]"
                    >
                      <span>{code}</span>
                      <button
                        type="button"
                        onClick={() =>
                          setVendorBarcodes((prev) => prev.filter((item) => item !== code))
                        }
                        aria-label={`Remove vendor barcode ${code}`}
                        className="text-[#64748B] hover:text-red-400 cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>

            <div>
              <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">Product Title</label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={SCHEMA_LIMITS.PRODUCT_NAME_MAX}
                required
                placeholder="e.g. Raw Selvedge Chore Coat"
                className="w-full px-3.5 py-2 rounded-lg glass-inset border text-sm text-[#F1F5F9] focus:outline-none focus:border-amber-500"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">Category</label>
              <input
                type="text"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                maxLength={SCHEMA_LIMITS.PRODUCT_CATEGORY_MAX}
                required
                placeholder="Apparel, Home, Apothecary..."
                className="w-full px-3.5 py-2 rounded-lg glass-inset border text-sm text-[#F1F5F9] focus:outline-none focus:border-amber-500"
              />
            </div>

            <div>
              <label
                htmlFor="product-unit-price-input"
                className="block text-xs font-medium text-[#94A3B8] mb-1.5"
              >
                Unit Price ({currencySymbol})
              </label>
              <input
                id="product-unit-price-input"
                type="number"
                step="0.01"
                min="0"
                value={priceInput}
                onChange={(e) => setPriceInput(e.target.value)}
                required
                placeholder="0.00"
                className="w-full px-3.5 py-2 rounded-lg glass-inset border text-sm font-mono tabular-nums text-[#F1F5F9] focus:outline-none focus:border-amber-500"
              />
            </div>

            <div>
              <div className="flex items-center justify-between gap-2 mb-1.5">
                <label
                  htmlFor="product-unit-cost-input"
                  className="block text-xs font-medium text-[#94A3B8]"
                >
                  Unit Cost ({currencySymbol}, Optional)
                </label>
                {marginPreview.hasCost && (
                  <span
                    data-testid="product-margin-preview"
                    className={`text-[11px] font-mono tabular-nums font-medium ${
                      (marginPreview.marginCents ?? 0) >= 0 ? 'text-emerald-400' : 'text-red-400'
                    }`}
                  >
                    Margin{' '}
                    {formatCents(marginPreview.marginCents ?? 0, currencySymbol)}
                    {marginPreview.marginPercent !== null
                      ? ` · ${marginPreview.marginPercent.toFixed(1)}%`
                      : ''}
                  </span>
                )}
              </div>
              <input
                id="product-unit-cost-input"
                type="number"
                step="0.01"
                min="0"
                value={costInput}
                onChange={(e) => setCostInput(e.target.value)}
                placeholder="Wholesale cost"
                className="w-full px-3.5 py-2 rounded-lg glass-inset border text-sm font-mono tabular-nums text-[#F1F5F9] focus:outline-none focus:border-amber-500"
              />
            </div>

            <div>
              <label
                htmlFor="product-default-supplier-select"
                className="block text-xs font-medium text-[#94A3B8] mb-1.5"
              >
                Default Supplier (Optional)
              </label>
              <select
                id="product-default-supplier-select"
                value={defaultSupplierId}
                onChange={(e) => setDefaultSupplierId(e.target.value)}
                className="w-full px-3.5 py-2 rounded-lg glass-inset border text-sm text-[#F1F5F9] focus:outline-none focus:border-amber-500"
              >
                <option value="">None / Unassigned</option>
                {activeSuppliers.map((sup) => (
                  <option key={sup.id} value={sup.id}>
                    {sup.name}
                  </option>
                ))}
                {defaultSupplierId &&
                  !activeSuppliers.some((sup) => sup.id === defaultSupplierId) && (
                    <option value={defaultSupplierId}>
                      {selectedSupplier?.name || product?.defaultSupplierName || 'Assigned Supplier'}
                      {selectedSupplier && !selectedSupplier.active ? ' (Archived)' : ''}
                    </option>
                  )}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">Stock Qty</label>
                <input
                  type="number"
                  min="0"
                  value={stockQty}
                  onChange={(e) => {
                    const nextValStr = e.target.value;
                    setStockQty(nextValStr);
                    if (product && !reasonOverridden) {
                      const nextNum = Math.max(0, Number.parseInt(nextValStr, 10) || 0);
                      const delta = nextNum - product.stockQty;
                      if (delta !== 0) {
                        setAdjustmentReason(defaultReasonForAdjustment(delta, 'editor'));
                      }
                    }
                  }}
                  disabled={!trackInventory}
                  aria-label="Stock Qty"
                  className="w-full px-3.5 py-2 rounded-lg glass-inset border text-sm font-mono tabular-nums text-[#F1F5F9] disabled:opacity-40 focus:outline-none focus:border-amber-500"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">Low Alert</label>
                <input
                  type="number"
                  min="0"
                  value={lowStockThreshold}
                  onChange={(e) => setLowStockThreshold(e.target.value)}
                  disabled={!trackInventory}
                  className="w-full px-3.5 py-2 rounded-lg glass-inset border text-sm font-mono tabular-nums text-[#F1F5F9] disabled:opacity-40 focus:outline-none focus:border-amber-500"
                />
              </div>
            </div>

            {hasStockChange && product && (
              <div className="sm:col-span-2 p-3.5 rounded-lg glass-inset border space-y-2.5">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-medium text-[#CBD5E1]">
                    Stock Adjustment Log ({product.stockQty} → {parsedStockQty})
                  </span>
                  <span
                    className={`font-mono tabular-nums font-semibold ${
                      stockDelta > 0 ? 'text-sage-400' : 'text-red-400'
                    }`}
                  >
                    {stockDelta > 0 ? `+${stockDelta}` : stockDelta}
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="editor-adjustment-reason"
                      className="block text-[11px] text-[#94A3B8] mb-1"
                    >
                      Reason Code
                    </label>
                    <select
                      id="editor-adjustment-reason"
                      value={adjustmentReason}
                      onChange={(e) => {
                        setAdjustmentReason(e.target.value as StockAdjustmentReason);
                        setReasonOverridden(true);
                      }}
                      aria-label="Stock adjustment reason"
                      className="w-full px-3 py-1.5 rounded-lg glass-surface border text-xs text-[#F1F5F9] focus:outline-none focus:border-amber-500"
                    >
                      {STOCK_ADJUSTMENT_REASON_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label
                      htmlFor="editor-adjustment-note"
                      className="block text-[11px] text-[#94A3B8] mb-1"
                    >
                      Note (Optional)
                    </label>
                    <input
                      id="editor-adjustment-note"
                      type="text"
                      value={adjustmentNote}
                      onChange={(e) => setAdjustmentNote(e.target.value)}
                      maxLength={SCHEMA_LIMITS.ADJUSTMENT_NOTE_MAX}
                      placeholder="e.g. Damaged box on shelf"
                      aria-label="Stock adjustment note"
                      className="w-full px-3 py-1.5 rounded-lg glass-surface border text-xs text-[#F1F5F9] focus:outline-none focus:border-amber-500"
                    />
                  </div>
                </div>
              </div>
            )}

            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">
                Product Visual Preset
              </label>
              <select
                value={imageUrl}
                onChange={(e) => setImageUrl(e.target.value)}
                className="w-full px-3.5 py-2 rounded-lg glass-inset border text-sm text-[#F1F5F9] focus:outline-none focus:border-amber-500"
              >
                <option value="">Clean Typographic Tile (No Photo)</option>
                {STUDIO_IMAGE_PRESETS.map((preset) => (
                  <option key={preset.url} value={preset.url}>
                    Studio Photo: {preset.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex flex-wrap gap-6 pt-1">
            <label className="flex items-center gap-2 text-xs text-[#CBD5E1] cursor-pointer">
              <input
                type="checkbox"
                checked={trackInventory}
                onChange={(e) => setTrackInventory(e.target.checked)}
                className="accent-amber-500"
              />
              Track inventory on checkout
            </label>
            <label className="flex items-center gap-2 text-xs text-[#CBD5E1] cursor-pointer">
              <input
                type="checkbox"
                checked={active}
                onChange={(e) => setActive(e.target.checked)}
                className="accent-amber-500"
              />
              Show on Register grid
            </label>
          </div>

          {/* Modifiers Builder */}
          <div className="border-t border-white/10 pt-4 space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-xs font-semibold text-[#F1F5F9]">Variants & Modifiers</h3>
                <p className="text-[11px] text-[#64748B]">
                  Add size choices, gift wrap, or monogramming add-ons.
                </p>
              </div>
              <button
                type="button"
                onClick={addModifierGroup}
                disabled={modifierGroups.length >= SCHEMA_LIMITS.MODIFIER_GROUPS_MAX}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg glass-surface border text-xs font-medium text-[#F1F5F9] hover:border-amber-500/60 cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Group
              </button>
            </div>

            {modifierGroups.map((group, gIdx) => (
              <div
                key={group.id}
                className="p-3.5 rounded-lg glass-inset border space-y-3"
              >
                <div className="flex items-center gap-3">
                  <input
                    type="text"
                    value={group.name}
                    onChange={(e) =>
                      setModifierGroups((prev) =>
                        prev.map((g, idx) => (idx === gIdx ? { ...g, name: e.target.value } : g)),
                      )
                    }
                    placeholder="Group name (e.g. Size)"
                    className="flex-1 px-3 py-1.5 rounded glass-inset border text-xs text-[#F1F5F9]"
                  />
                  <label className="flex items-center gap-1.5 text-xs text-[#94A3B8] cursor-pointer whitespace-nowrap">
                    <input
                      type="checkbox"
                      checked={group.required}
                      onChange={(e) =>
                        setModifierGroups((prev) =>
                          prev.map((g, idx) =>
                            idx === gIdx ? { ...g, required: e.target.checked } : g,
                          ),
                        )
                      }
                      className="accent-amber-500"
                    />
                    Required
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      setModifierGroups((prev) => prev.filter((_, idx) => idx !== gIdx))
                    }
                    className="p-1.5 text-[#64748B] hover:text-red-400 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="space-y-2">
                  {group.options.map((opt, oIdx) => (
                    <div key={opt.id} className="flex items-center gap-2">
                      <input
                        type="text"
                        value={opt.label}
                        onChange={(e) =>
                          setModifierGroups((prev) =>
                            prev.map((g, idx) =>
                              idx === gIdx
                                ? {
                                    ...g,
                                    options: g.options.map((o, j) =>
                                      j === oIdx ? { ...o, label: e.target.value } : o,
                                    ),
                                  }
                                : g,
                            ),
                          )
                        }
                        placeholder="Option label"
                        className="flex-1 px-2.5 py-1.5 rounded glass-inset border text-xs text-[#F1F5F9]"
                      />
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={(opt.priceDeltaCents / 100).toFixed(2)}
                        onChange={(e) =>
                          setModifierGroups((prev) =>
                            prev.map((g, idx) =>
                              idx === gIdx
                                ? {
                                    ...g,
                                    options: g.options.map((o, j) =>
                                      j === oIdx
                                        ? {
                                            ...o,
                                            priceDeltaCents: parseCurrencyInputToCents(
                                              e.target.value,
                                            ),
                                          }
                                        : o,
                                    ),
                                  }
                                : g,
                            ),
                          )
                        }
                        className="w-24 px-2.5 py-1.5 rounded glass-inset border text-xs font-mono tabular-nums text-[#F1F5F9]"
                        title="Additional price"
                      />
                      {group.options.length > 1 && (
                        <button
                          type="button"
                          onClick={() =>
                            setModifierGroups((prev) =>
                              prev.map((g, idx) =>
                                idx === gIdx
                                  ? {
                                      ...g,
                                      options: g.options.filter((_, j) => j !== oIdx),
                                    }
                                  : g,
                              ),
                            )
                          }
                          className="p-1 text-[#64748B] hover:text-red-400 cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  ))}
                  <button
                    type="button"
                    onClick={() => addOptionToGroup(gIdx)}
                    className="text-[11px] text-amber-400 hover:text-amber-300 cursor-pointer"
                  >
                    + Add Option
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="px-6 py-4 border-t border-white/10 glass-inset flex flex-wrap items-center justify-between gap-3">
          {onSaveAndPrint ? (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                role="switch"
                aria-checked={activeQuickPrintPrefs.enabled}
                data-testid="editor-quick-print-toggle"
                onClick={() =>
                  updateQuickPrintPrefs({
                    ...activeQuickPrintPrefs,
                    enabled: !activeQuickPrintPrefs.enabled,
                  })
                }
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-medium cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                  activeQuickPrintPrefs.enabled
                    ? 'bg-amber-500/15 border-amber-500/60 text-amber-300'
                    : 'glass-surface text-[#CBD5E1] hover:text-[#F1F5F9]'
                }`}
              >
                <Printer className="w-3.5 h-3.5" aria-hidden="true" />
                Quick-Print Thermal
              </button>

              {activeQuickPrintPrefs.enabled && (
                <div
                  role="group"
                  aria-label="Quick-print sticker count"
                  data-testid="editor-quick-print-copy-mode"
                  className="inline-flex items-center gap-1 p-0.5 rounded-lg bg-[#090B0E]/80 border border-white/[0.08]"
                >
                  <button
                    type="button"
                    aria-pressed={activeQuickPrintPrefs.copyMode === 'single'}
                    onClick={() =>
                      updateQuickPrintPrefs({
                        ...activeQuickPrintPrefs,
                        copyMode: 'single',
                      })
                    }
                    className={`px-2 py-1 rounded text-[11px] font-medium cursor-pointer whitespace-nowrap shrink-0 ${
                      activeQuickPrintPrefs.copyMode === 'single'
                        ? 'bg-white/[0.12] text-[#F1F5F9]'
                        : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                    }`}
                  >
                    1 Label
                  </button>
                  <button
                    type="button"
                    aria-pressed={activeQuickPrintPrefs.copyMode === 'match_stock'}
                    onClick={() =>
                      updateQuickPrintPrefs({
                        ...activeQuickPrintPrefs,
                        copyMode: 'match_stock',
                      })
                    }
                    className={`px-2 py-1 rounded text-[11px] font-medium cursor-pointer whitespace-nowrap shrink-0 ${
                      activeQuickPrintPrefs.copyMode === 'match_stock'
                        ? 'bg-amber-500/20 text-amber-300'
                        : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                    }`}
                  >
                    Match Stock
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div />
          )}

          <div className="flex flex-wrap items-center justify-end gap-2.5">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg glass-surface border text-xs font-medium text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer whitespace-nowrap shrink-0"
            >
              Cancel
            </button>
            {onSaveAndPrint && !activeQuickPrintPrefs.enabled && (
              <button
                type="button"
                onClick={() => void saveCurrentProduct(true)}
                disabled={saving}
                className="px-4 py-2 rounded-lg glass-surface border hover:border-amber-500/60 text-xs font-medium text-amber-300 disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0"
              >
                {saving ? 'Saving...' : 'Save & Print Label'}
              </button>
            )}
            <button
              type="submit"
              disabled={saving}
              className="px-5 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-semibold text-xs cursor-pointer whitespace-nowrap shrink-0"
            >
              {saving
                ? 'Saving...'
                : activeQuickPrintPrefs.enabled && onSaveAndPrint
                  ? product
                    ? 'Save & Review Label'
                    : 'Create & Review Label'
                  : product
                    ? 'Save Changes'
                    : 'Create Product'}
            </button>
          </div>
        </div>
      </form>

      {cameraTarget && (
        <CameraScannerModal
          title={cameraTarget === 'vendor' ? 'Scan Vendor Barcode' : 'Scan Product Barcode'}
          allowContinuous={false}
          onScan={(code) => {
            if (cameraTarget === 'vendor') {
              addVendorBarcode(code);
            } else {
              setBarcode(code);
            }
            setCameraTarget(null);
          }}
          onClose={() => setCameraTarget(null)}
        />
      )}
    </div>
  );
}
