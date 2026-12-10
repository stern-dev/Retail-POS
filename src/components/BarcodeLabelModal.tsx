import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Barcode,
  Bookmark,
  Check,
  Grid2x2,
  Minus,
  Pencil,
  Plus,
  Printer,
  RotateCcw,
  Save,
  ScrollText,
  Search,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import { LabelPreset, Product, Store } from '../types/pos';
import { formatCents } from '../lib/format';
import { productMatchesSearchQuery } from '../lib/barcodeMatching';
import {
  DEFAULT_LABEL_FIELD_OPTIONS,
  LabelFieldOptions,
  LabelPresetSnapshotComparable,
  LabelPrintLayout,
  LabelProductCustomization,
  MAX_COPIES_PER_SKU,
  MAX_LABEL_PRESET_NAME_CHARS,
  MAX_TAG_NOTE_CHARS,
  MAX_TOTAL_LABELS,
  THERMAL_SIZE_LIST,
  THERMAL_SIZE_PRESETS,
  ThermalSizeId,
  areLabelPresetSnapshotsEqual,
  buildExpandedLabelQueue,
  buildLabelPresetSkuOverrides,
  computeLowStockLabelCounts,
  computeMatchStockLabelCounts,
  computeMissingBarcodeLabelCounts,
  formatCentsInputValue,
  hydrateLabelPresetToStudioState,
  loadLabelStudioPrefs,
  parsePriceDollarsToCents,
  resolveEffectiveLabelPricing,
  sanitizeLabelPresetName,
  sanitizeTagNote,
  saveLabelStudioPrefs,
} from '../lib/thermalLabels';
import {
  createLabelPreset,
  deleteLabelPreset,
  fetchLabelPresets,
  overwriteLabelPreset,
  renameLabelPreset,
} from '../services/labelPresetService';
import { BarcodeSvg } from './BarcodeSvg';

export type { LabelPrintLayout };

interface BarcodeLabelModalProps {
  store: Store;
  products: Product[];
  initialSelectedCounts?: Record<string, number>;
  initialLayoutOverride?: LabelPrintLayout;
  canCustomizePricing?: boolean;
  onClose: () => void;
}

interface PriceDraftInput {
  priceText: string;
  compareAtText: string;
  tagNote: string;
}

function parsePresetError(err: unknown, fallback: string): string {
  if (!(err instanceof Error)) return fallback;
  const raw = err.message.trim();
  if (raw.startsWith('{')) {
    try {
      const parsed = JSON.parse(raw) as { error?: unknown };
      if (typeof parsed.error === 'string' && parsed.error.trim()) {
        return parsed.error.trim();
      }
    } catch {
      // Ignore JSON parse fallback
    }
  }
  return raw || fallback;
}

export function BarcodeLabelModal({
  store,
  products,
  initialSelectedCounts,
  initialLayoutOverride,
  canCustomizePricing = false,
  onClose,
}: BarcodeLabelModalProps) {
  const initialPrefs = useMemo(() => loadLabelStudioPrefs(), []);
  const userTouchedLayoutRef = useRef(false);
  const [layout, setLayout] = useState<LabelPrintLayout>(
    () => initialLayoutOverride ?? initialPrefs?.layout ?? 'grid',
  );
  const [thermalSize, setThermalSize] = useState<ThermalSizeId>(
    () => initialPrefs?.thermalSize ?? '2.25x1.25',
  );
  const [fields, setFields] = useState<LabelFieldOptions>(
    () => initialPrefs?.fields ?? DEFAULT_LABEL_FIELD_OPTIONS,
  );
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [labelCounts, setLabelCounts] = useState<Record<string, number>>(
    () => initialSelectedCounts ?? {},
  );
  const [customizations, setCustomizations] = useState<Record<string, LabelProductCustomization>>(
    {},
  );
  const [draftInputs, setDraftInputs] = useState<Record<string, PriceDraftInput>>({});
  const [expandedEditorId, setExpandedEditorId] = useState<string | null>(null);

  // Manager-only store-shared preset state
  const [presets, setPresets] = useState<LabelPreset[]>([]);
  const [presetsLoading, setPresetsLoading] = useState(false);
  const [activePresetId, setActivePresetId] = useState('');
  const [presetBaseline, setPresetBaseline] = useState<LabelPresetSnapshotComparable | null>(null);
  const [presetMode, setPresetMode] = useState<'idle' | 'creating' | 'renaming' | 'confirmDelete'>(
    'idle',
  );
  const [presetNameDraft, setPresetNameDraft] = useState('');
  const [presetBusy, setPresetBusy] = useState(false);
  const [presetNotice, setPresetNotice] = useState<{
    kind: 'info' | 'warning' | 'error';
    text: string;
  } | null>(null);

  useEffect(() => {
    const persistedLayout =
      initialLayoutOverride && !userTouchedLayoutRef.current
        ? (initialPrefs?.layout ?? 'grid')
        : layout;
    saveLabelStudioPrefs({ layout: persistedLayout, thermalSize, fields });
  }, [layout, thermalSize, fields, initialLayoutOverride, initialPrefs?.layout]);

  useEffect(() => {
    if (!canCustomizePricing || !store.id) return;
    let cancelled = false;
    setPresetsLoading(true);
    fetchLabelPresets(store.id)
      .then((res) => {
        if (cancelled) return;
        setPresets(res.presets);
        if (res.fromOfflineFallback) {
          setPresetNotice({
            kind: 'warning',
            text: 'Offline — shared store templates cannot be synced right now.',
          });
        }
      })
      .catch((err) => {
        if (cancelled) return;
        setPresetNotice({
          kind: 'error',
          text: parsePresetError(err, 'Unable to load store label presets.'),
        });
      })
      .finally(() => {
        if (!cancelled) setPresetsLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [canCustomizePricing, store.id]);

  const categories = useMemo(() => {
    const set = new Set<string>();
    for (const p of products) {
      if (p.category.trim()) set.add(p.category.trim());
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b));
  }, [products]);

  const filteredProducts = useMemo(() => {
    const q = search.trim();
    return products.filter((p) => {
      if (categoryFilter !== 'all' && p.category.trim() !== categoryFilter) {
        return false;
      }
      if (!q) return true;
      return productMatchesSearchQuery(p, q);
    });
  }, [products, search, categoryFilter]);

  const activeThermalPreset = THERMAL_SIZE_PRESETS[thermalSize];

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

  const openOrToggleEditor = (product: Product) => {
    if (!canCustomizePricing) return;
    if (expandedEditorId === product.id) {
      setExpandedEditorId(null);
      return;
    }
    const existing = customizations[product.id];
    setDraftInputs((prev) => ({
      ...prev,
      [product.id]: prev[product.id] ?? {
        priceText: formatCentsInputValue(
          existing?.customPriceCents ?? product.priceCents,
        ),
        compareAtText:
          existing?.compareAtCents !== null && existing?.compareAtCents !== undefined
            ? formatCentsInputValue(existing.compareAtCents)
            : '',
        tagNote: existing?.tagNote ?? '',
      },
    }));
    setExpandedEditorId(product.id);
  };

  const updateProductCustomization = (
    product: Product,
    patch: Partial<PriceDraftInput>,
  ) => {
    if (!canCustomizePricing) return;

    const currentDraft: PriceDraftInput = draftInputs[product.id] ?? {
      priceText: formatCentsInputValue(
        customizations[product.id]?.customPriceCents ?? product.priceCents,
      ),
      compareAtText:
        customizations[product.id]?.compareAtCents !== null &&
        customizations[product.id]?.compareAtCents !== undefined
          ? formatCentsInputValue(customizations[product.id]!.compareAtCents!)
          : '',
      tagNote: customizations[product.id]?.tagNote ?? '',
    };

    const nextDraft: PriceDraftInput = {
      ...currentDraft,
      ...patch,
    };

    setDraftInputs((prev) => ({
      ...prev,
      [product.id]: nextDraft,
    }));

    const parsedCustom = parsePriceDollarsToCents(nextDraft.priceText);
    const parsedCompareAt = parsePriceDollarsToCents(nextDraft.compareAtText);
    const cleanTag = sanitizeTagNote(nextDraft.tagNote);

    setCustomizations((prev) => ({
      ...prev,
      [product.id]: {
        customPriceCents: parsedCustom,
        compareAtCents: parsedCompareAt,
        tagNote: cleanTag,
      },
    }));

    // Auto-queue 1 sticker if manager customizes an unselected item
    if ((labelCounts[product.id] ?? 0) === 0) {
      setProductCount(product.id, 1);
    }
  };

  const resetProductCustomization = (product: Product) => {
    setCustomizations((prev) => {
      const next = { ...prev };
      delete next[product.id];
      return next;
    });
    setDraftInputs((prev) => ({
      ...prev,
      [product.id]: {
        priceText: formatCentsInputValue(product.priceCents),
        compareAtText: '',
        tagNote: '',
      },
    }));
  };

  const handleLoadLowStock = () => {
    setLabelCounts(computeLowStockLabelCounts(products));
  };

  const handleLoadMissingBarcode = () => {
    setLabelCounts(computeMissingBarcodeLabelCounts(products));
  };

  const handleLoadMatchStock = () => {
    if (!canCustomizePricing) return;
    setLabelCounts(computeMatchStockLabelCounts(products));
  };

  const handleQueueFiltered = () => {
    setLabelCounts((prev) => {
      const next = { ...prev };
      for (const p of filteredProducts) {
        if ((next[p.id] ?? 0) === 0) {
          next[p.id] = 1;
        }
      }
      return next;
    });
  };

  const expandedLabels = useMemo(
    () =>
      buildExpandedLabelQueue({
        products,
        labelCounts,
        customizations,
        canCustomizePricing,
        maxLabels: MAX_TOTAL_LABELS,
      }),
    [products, labelCounts, customizations, canCustomizePricing],
  );

  const selectedSkuCount = useMemo(
    () => Object.values(labelCounts).filter((qty) => qty > 0).length,
    [labelCounts],
  );

  const customizedCount = useMemo(() => {
    if (!canCustomizePricing) return 0;
    return Object.entries(customizations).filter(([id, c]) => {
      const prod = products.find((p) => p.id === id);
      if (!prod) return false;
      const resolved = resolveEffectiveLabelPricing(prod, c, true);
      return resolved.isCustomPrice || resolved.compareAtCents !== null || Boolean(resolved.tagNote);
    }).length;
  }, [canCustomizePricing, customizations, products]);

  const activePreset = useMemo(
    () => presets.find((p) => p.id === activePresetId) ?? null,
    [presets, activePresetId],
  );

  const currentSnapshot = useMemo(() => {
    const { skuOverrides, truncatedCount } = buildLabelPresetSkuOverrides({
      products,
      customizations,
    });
    return {
      snapshot: {
        layout,
        thermalSize,
        fields,
        skuOverrides,
      } satisfies LabelPresetSnapshotComparable,
      truncatedCount,
    };
  }, [products, customizations, layout, thermalSize, fields]);

  const hasUnsavedChanges = useMemo(() => {
    if (!activePreset || !presetBaseline) return false;
    return !areLabelPresetSnapshotsEqual(currentSnapshot.snapshot, presetBaseline);
  }, [activePreset, presetBaseline, currentSnapshot.snapshot]);

  const handleSelectPreset = (nextPresetId: string) => {
    setPresetMode('idle');
    if (!nextPresetId) {
      setActivePresetId('');
      setPresetBaseline(null);
      setPresetNotice(null);
      return;
    }

    const chosen = presets.find((p) => p.id === nextPresetId);
    if (!chosen) return;

    const hydrated = hydrateLabelPresetToStudioState({
      preset: chosen,
      products,
    });

    setLayout(hydrated.layout);
    setThermalSize(hydrated.thermalSize);
    setFields(hydrated.fields);
    setCustomizations(hydrated.customizations);
    setDraftInputs(hydrated.draftInputs);
    setExpandedEditorId(null);
    setActivePresetId(chosen.id);

    const hydratedOverrides = buildLabelPresetSkuOverrides({
      products,
      customizations: hydrated.customizations,
    }).skuOverrides;

    setPresetBaseline({
      layout: hydrated.layout,
      thermalSize: hydrated.thermalSize,
      fields: hydrated.fields,
      skuOverrides: hydratedOverrides,
    });

    // If print queue is currently empty, auto-queue 1 label per hydrated SKU override
    const hasQueuedLabels = Object.values(labelCounts).some((qty) => qty > 0);
    if (!hasQueuedLabels && hydrated.appliedSkuIds.length > 0) {
      const autoQueued: Record<string, number> = {};
      for (const id of hydrated.appliedSkuIds.slice(0, MAX_TOTAL_LABELS)) {
        autoQueued[id] = 1;
      }
      setLabelCounts(autoQueued);
    }

    if (hydrated.missingProductIds.length > 0) {
      setPresetNotice({
        kind: 'warning',
        text: `Loaded "${chosen.name}" (${hydrated.appliedSkuIds.length} SKU override(s)). ${hydrated.missingProductIds.length} removed catalog item(s) skipped.`,
      });
    } else {
      setPresetNotice({
        kind: 'info',
        text: `Loaded "${chosen.name}".`,
      });
    }
  };

  const handleStartCreatePreset = () => {
    if (!canCustomizePricing || presetBusy) return;
    setPresetNameDraft('');
    setPresetMode('creating');
    setPresetNotice(null);
  };

  const handleStartRenamePreset = () => {
    if (!canCustomizePricing || !activePreset || presetBusy) return;
    setPresetNameDraft(activePreset.name);
    setPresetMode('renaming');
    setPresetNotice(null);
  };

  const handleCreatePresetSubmit = async () => {
    if (!canCustomizePricing || presetBusy) return;
    const cleanName = sanitizeLabelPresetName(presetNameDraft);
    if (!cleanName) {
      setPresetNotice({ kind: 'error', text: 'Enter a template name before saving.' });
      return;
    }

    setPresetBusy(true);
    try {
      const created = await createLabelPreset(store.id, {
        name: cleanName,
        layout: currentSnapshot.snapshot.layout,
        thermalSize: currentSnapshot.snapshot.thermalSize,
        fields: currentSnapshot.snapshot.fields,
        skuOverrides: [...currentSnapshot.snapshot.skuOverrides],
      });
      setPresets((prev) =>
        [...prev, created].sort((a, b) => a.name.localeCompare(b.name)),
      );
      setActivePresetId(created.id);
      setPresetBaseline({
        layout: created.layout,
        thermalSize: created.thermalSize,
        fields: created.fields,
        skuOverrides: created.skuOverrides,
      });
      setPresetMode('idle');
      setPresetNameDraft('');
      setPresetNotice(
        currentSnapshot.truncatedCount > 0
          ? {
              kind: 'warning',
              text: `Saved "${created.name}" with first ${created.skuOverrides.length} SKU overrides (${currentSnapshot.truncatedCount} extra skipped).`,
            }
          : {
              kind: 'info',
              text: `Saved "${created.name}" to store templates.`,
            },
      );
    } catch (err) {
      setPresetNotice({
        kind: 'error',
        text: parsePresetError(err, 'Failed to save label preset.'),
      });
    } finally {
      setPresetBusy(false);
    }
  };

  const handleOverwritePreset = async () => {
    if (!canCustomizePricing || !activePreset || presetBusy) return;
    setPresetBusy(true);
    try {
      const updated = await overwriteLabelPreset(store.id, activePreset.id, {
        layout: currentSnapshot.snapshot.layout,
        thermalSize: currentSnapshot.snapshot.thermalSize,
        fields: currentSnapshot.snapshot.fields,
        skuOverrides: [...currentSnapshot.snapshot.skuOverrides],
      });
      setPresets((prev) =>
        prev.map((p) =>
          p.id === activePreset.id
            ? {
                ...p,
                layout: updated.layout,
                thermalSize: updated.thermalSize,
                fields: updated.fields,
                skuOverrides: updated.skuOverrides,
                updatedByUid: updated.updatedByUid,
                updatedAt: updated.updatedAt,
              }
            : p,
        ),
      );
      setPresetBaseline({
        layout: updated.layout,
        thermalSize: updated.thermalSize,
        fields: updated.fields,
        skuOverrides: updated.skuOverrides,
      });
      setPresetNotice(
        currentSnapshot.truncatedCount > 0
          ? {
              kind: 'warning',
              text: `Updated "${activePreset.name}" with first ${updated.skuOverrides.length} SKU overrides (${currentSnapshot.truncatedCount} extra skipped).`,
            }
          : {
              kind: 'info',
              text: `Updated "${activePreset.name}".`,
            },
      );
    } catch (err) {
      setPresetNotice({
        kind: 'error',
        text: parsePresetError(err, 'Failed to update label preset.'),
      });
    } finally {
      setPresetBusy(false);
    }
  };

  const handleRenamePresetSubmit = async () => {
    if (!canCustomizePricing || !activePreset || presetBusy) return;
    const cleanName = sanitizeLabelPresetName(presetNameDraft);
    if (!cleanName) {
      setPresetNotice({ kind: 'error', text: 'Enter a valid template name.' });
      return;
    }

    setPresetBusy(true);
    try {
      const renamed = await renameLabelPreset(store.id, activePreset.id, cleanName);
      setPresets((prev) =>
        prev
          .map((p) =>
            p.id === activePreset.id
              ? {
                  ...p,
                  name: renamed.name,
                  updatedByUid: renamed.updatedByUid,
                  updatedAt: renamed.updatedAt,
                }
              : p,
          )
          .sort((a, b) => a.name.localeCompare(b.name)),
      );
      setPresetMode('idle');
      setPresetNameDraft('');
      setPresetNotice({
        kind: 'info',
        text: `Renamed template to "${renamed.name}".`,
      });
    } catch (err) {
      setPresetNotice({
        kind: 'error',
        text: parsePresetError(err, 'Failed to rename label preset.'),
      });
    } finally {
      setPresetBusy(false);
    }
  };

  const handleDeletePresetConfirm = async () => {
    if (!canCustomizePricing || !activePreset || presetBusy) return;
    const deleting = activePreset;
    setPresetBusy(true);
    try {
      await deleteLabelPreset(store.id, deleting.id);
      setPresets((prev) => prev.filter((p) => p.id !== deleting.id));
      setActivePresetId('');
      setPresetBaseline(null);
      setPresetMode('idle');
      setPresetNotice({
        kind: 'info',
        text: `Deleted "${deleting.name}".`,
      });
    } catch (err) {
      setPresetNotice({
        kind: 'error',
        text: parsePresetError(err, 'Failed to delete label preset.'),
      });
    } finally {
      setPresetBusy(false);
    }
  };

  const modalContent = (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Printable SKU & Shelf Barcode Labels"
      className="fixed inset-0 z-50 glass-backdrop flex items-center justify-center p-4 print-only-labels-backdrop"
    >
      <div className="w-full max-w-6xl glass-modal border rounded-xl overflow-hidden flex flex-col max-h-[92vh] print-only-labels-backdrop">
        {/* Header */}
        <div className="no-print px-6 py-4 border-b border-white/10 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <Barcode className="w-5 h-5 text-amber-400 shrink-0" aria-hidden="true" />
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-[#F1F5F9] truncate">
                {canCustomizePricing
                  ? 'Thermal Barcode & Custom Pricing Label Studio'
                  : 'Printable SKU & Shelf Barcode Labels'}
              </h2>
              <p className="text-xs text-[#94A3B8] truncate">
                {canCustomizePricing
                  ? 'Select products, customize sticker prices or promo tags, and print Code 128B thermal labels or sheets.'
                  : 'Generates Code 128B vector stickers using catalog retail prices and SKU/barcode identifiers.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close barcode label generator"
            className="p-2 rounded-lg text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-white/10 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body: Left Config & Picker / Right Print Sheet */}
        <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden print-only-labels">
          {/* Left Panel (hidden during print) */}
          <div className="no-print w-full lg:w-[440px] shrink-0 border-b lg:border-b-0 lg:border-r border-white/10 flex flex-col min-h-0">
            <div className="p-4 space-y-3 border-b border-white/10 glass-inset max-h-[60%] overflow-y-auto">
              {/* Saved Store Templates (Owner & Manager Only) */}
              {canCustomizePricing && (
                <div
                  data-testid="label-preset-manager"
                  className="rounded-lg bg-[#090B0E]/70 border border-white/10 p-2.5 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <Bookmark className="w-3.5 h-3.5 text-amber-400 shrink-0" aria-hidden="true" />
                      <span className="text-[11px] font-medium text-[#CBD5E1] truncate">
                        Saved Templates
                      </span>
                      <span className="text-[10px] font-mono tabular-nums text-[#64748B] shrink-0">
                        ({presets.length})
                      </span>
                    </div>
                    <span className="text-[10px] tabular-nums shrink-0">
                      {presetsLoading ? (
                        <span className="text-[#94A3B8]">Loading...</span>
                      ) : activePreset && hasUnsavedChanges ? (
                        <span
                          data-testid="label-preset-unsaved-indicator"
                          className="text-amber-300 font-medium"
                        >
                          Unsaved edits
                        </span>
                      ) : activePreset ? (
                        <span className="text-[#94A3B8]">
                          {activePreset.skuOverrides.length} SKU override
                          {activePreset.skuOverrides.length === 1 ? '' : 's'}
                        </span>
                      ) : (
                        <span className="text-[#64748B]">Store-shared</span>
                      )}
                    </span>
                  </div>

                  {presetMode === 'idle' && (
                    <div className="space-y-1.5">
                      <div className="flex items-center gap-1.5">
                        <select
                          aria-label="Saved label template preset"
                          value={activePresetId}
                          onChange={(e) => handleSelectPreset(e.target.value)}
                          disabled={presetBusy}
                          className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg glass-panel border text-xs text-[#F1F5F9] focus:outline-none focus:border-amber-500"
                        >
                          <option value="">
                            {presets.length === 0
                              ? 'No saved templates yet...'
                              : 'Quick load saved template...'}
                          </option>
                          {presets.map((preset) => (
                            <option key={preset.id} value={preset.id}>
                              {preset.name} ·{' '}
                              {preset.layout === 'thermal'
                                ? THERMAL_SIZE_PRESETS[preset.thermalSize].label
                                : 'Grid Sheet'}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          onClick={handleStartCreatePreset}
                          disabled={presetBusy}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg glass-surface border text-[11px] font-medium text-[#CBD5E1] hover:border-amber-500/60 hover:text-amber-300 disabled:opacity-40 cursor-pointer whitespace-nowrap shrink-0"
                        >
                          <Plus className="w-3 h-3" aria-hidden="true" />
                          Save New
                        </button>
                      </div>

                      {activePreset && (
                        <div className="flex items-center justify-between gap-1.5 pt-0.5">
                          <button
                            type="button"
                            onClick={handleOverwritePreset}
                            disabled={!hasUnsavedChanges || presetBusy}
                            className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border text-[11px] font-medium cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
                              hasUnsavedChanges
                                ? 'bg-amber-500/15 border-amber-500/60 text-amber-300 hover:bg-amber-500/25'
                                : 'glass-surface text-[#64748B] opacity-50 cursor-not-allowed'
                            }`}
                          >
                            <Save className="w-3 h-3" aria-hidden="true" />
                            Overwrite
                          </button>

                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={handleStartRenamePreset}
                              disabled={presetBusy}
                              aria-label={`Rename preset ${activePreset.name}`}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg glass-surface border text-[11px] font-medium text-[#CBD5E1] hover:text-[#F1F5F9] disabled:opacity-40 cursor-pointer whitespace-nowrap shrink-0"
                            >
                              <Pencil className="w-3 h-3" aria-hidden="true" />
                              Rename
                            </button>
                            <button
                              type="button"
                              onClick={() => setPresetMode('confirmDelete')}
                              disabled={presetBusy}
                              aria-label={`Delete preset ${activePreset.name}`}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg glass-surface border text-[11px] font-medium text-[#94A3B8] hover:text-red-300 hover:border-red-500/50 disabled:opacity-40 cursor-pointer whitespace-nowrap shrink-0"
                            >
                              <Trash2 className="w-3 h-3" aria-hidden="true" />
                              Delete
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {(presetMode === 'creating' || presetMode === 'renaming') && (
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        value={presetNameDraft}
                        onChange={(e) => setPresetNameDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            if (presetMode === 'creating') {
                              void handleCreatePresetSubmit();
                            } else {
                              void handleRenamePresetSubmit();
                            }
                          } else if (e.key === 'Escape') {
                            e.preventDefault();
                            setPresetMode('idle');
                          }
                        }}
                        maxLength={MAX_LABEL_PRESET_NAME_CHARS}
                        autoFocus
                        aria-label={
                          presetMode === 'creating' ? 'New preset name' : 'Rename preset name'
                        }
                        placeholder={
                          presetMode === 'creating'
                            ? 'e.g. Weekend Clearance 2x1'
                            : 'Enter new template name'
                        }
                        className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg glass-panel border text-xs text-[#F1F5F9] focus:outline-none focus:border-amber-500"
                      />
                      <button
                        type="button"
                        onClick={() =>
                          presetMode === 'creating'
                            ? void handleCreatePresetSubmit()
                            : void handleRenamePresetSubmit()
                        }
                        disabled={presetBusy}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-slate-950 font-semibold text-[11px] cursor-pointer whitespace-nowrap shrink-0"
                      >
                        <Check className="w-3 h-3" aria-hidden="true" />
                        Save
                      </button>
                      <button
                        type="button"
                        onClick={() => setPresetMode('idle')}
                        disabled={presetBusy}
                        className="px-2 py-1.5 rounded-lg glass-surface border text-[11px] font-medium text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer whitespace-nowrap shrink-0"
                      >
                        Cancel
                      </button>
                    </div>
                  )}

                  {presetMode === 'confirmDelete' && activePreset && (
                    <div className="flex items-center justify-between gap-2 rounded-lg bg-red-500/10 border border-red-500/30 px-2.5 py-1.5">
                      <span className="text-[11px] text-red-200 truncate">
                        Delete &ldquo;{activePreset.name}&rdquo;?
                      </span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => void handleDeletePresetConfirm()}
                          disabled={presetBusy}
                          className="px-2.5 py-1 rounded bg-red-500 hover:bg-red-400 disabled:opacity-40 text-white font-semibold text-[11px] cursor-pointer whitespace-nowrap shrink-0"
                        >
                          Confirm Delete
                        </button>
                        <button
                          type="button"
                          onClick={() => setPresetMode('idle')}
                          disabled={presetBusy}
                          className="px-2 py-1 rounded glass-surface border text-[11px] font-medium text-[#CBD5E1] hover:text-[#F1F5F9] cursor-pointer whitespace-nowrap shrink-0"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  )}

                  {presetNotice && (
                    <div
                      data-testid="label-preset-notice"
                      className={`flex items-center justify-between gap-2 text-[11px] ${
                        presetNotice.kind === 'error'
                          ? 'text-red-300'
                          : presetNotice.kind === 'warning'
                            ? 'text-amber-300'
                            : 'text-emerald-300'
                      }`}
                    >
                      <span className="truncate">{presetNotice.text}</span>
                      <button
                        type="button"
                        onClick={() => setPresetNotice(null)}
                        aria-label="Dismiss preset notice"
                        className="text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer shrink-0"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Layout Mode */}
              <div>
                <p className="text-[11px] font-medium text-[#94A3B8] mb-1.5">Print Layout</p>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      userTouchedLayoutRef.current = true;
                      setLayout('grid');
                    }}
                    aria-pressed={layout === 'grid'}
                    className={`flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-medium cursor-pointer transition-colors whitespace-nowrap ${
                      layout === 'grid'
                        ? 'bg-amber-500/15 border-amber-500/60 text-amber-300'
                        : 'glass-surface text-[#CBD5E1] hover:text-[#F1F5F9]'
                    }`}
                  >
                    <Grid2x2 className="w-3.5 h-3.5" aria-hidden="true" />
                    Grid Sticker Sheet
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      userTouchedLayoutRef.current = true;
                      setLayout('thermal');
                    }}
                    aria-pressed={layout === 'thermal'}
                    className={`flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-medium cursor-pointer transition-colors whitespace-nowrap ${
                      layout === 'thermal'
                        ? 'bg-amber-500/15 border-amber-500/60 text-amber-300'
                        : 'glass-surface text-[#CBD5E1] hover:text-[#F1F5F9]'
                    }`}
                  >
                    <ScrollText className="w-3.5 h-3.5" aria-hidden="true" />
                    Thermal Roll Label
                  </button>
                </div>
              </div>

              {/* Thermal Sticker Size Presets */}
              {layout === 'thermal' && (
                <div>
                  <p className="text-[11px] font-medium text-[#94A3B8] mb-1.5">
                    Thermal Sticker Size
                  </p>
                  <div
                    role="group"
                    aria-label="Thermal sticker size presets"
                    className="grid grid-cols-2 gap-1.5"
                  >
                    {THERMAL_SIZE_LIST.map((preset) => {
                      const active = thermalSize === preset.id;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => setThermalSize(preset.id)}
                          aria-pressed={active}
                          className={`px-2.5 py-1.5 rounded-lg border text-left cursor-pointer transition-colors ${
                            active
                              ? 'bg-amber-500/15 border-amber-500/60 text-amber-200'
                              : 'glass-surface text-[#CBD5E1] hover:text-[#F1F5F9]'
                          }`}
                        >
                          <div className="text-xs font-semibold tabular-nums whitespace-nowrap">
                            {preset.label}
                          </div>
                          <div className="text-[10px] text-[#94A3B8] truncate">
                            {preset.subtitle}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Field Toggles & Price Weight */}
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1.5 text-xs text-[#CBD5E1]">
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={fields.showTitle}
                      onChange={(e) =>
                        setFields((prev) => ({ ...prev, showTitle: e.target.checked }))
                      }
                      className="accent-amber-500"
                    />
                    Title
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={fields.showPrice}
                      onChange={(e) =>
                        setFields((prev) => ({ ...prev, showPrice: e.target.checked }))
                      }
                      className="accent-amber-500"
                    />
                    Price
                  </label>
                  {canCustomizePricing && (
                    <>
                      <label className="inline-flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={fields.showCompareAt}
                          onChange={(e) =>
                            setFields((prev) => ({ ...prev, showCompareAt: e.target.checked }))
                          }
                          className="accent-amber-500"
                        />
                        Compare-At
                      </label>
                      <label className="inline-flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={fields.showTagNote}
                          onChange={(e) =>
                            setFields((prev) => ({ ...prev, showTagNote: e.target.checked }))
                          }
                          className="accent-amber-500"
                        />
                        Tag Note
                      </label>
                    </>
                  )}
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={fields.showStoreName}
                      onChange={(e) =>
                        setFields((prev) => ({ ...prev, showStoreName: e.target.checked }))
                      }
                      className="accent-amber-500"
                    />
                    Store Name
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={fields.showSku}
                      onChange={(e) =>
                        setFields((prev) => ({ ...prev, showSku: e.target.checked }))
                      }
                      className="accent-amber-500"
                    />
                    SKU
                  </label>
                </div>

                {fields.showPrice && (
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="text-[#94A3B8]">Price style</span>
                    <div
                      role="group"
                      aria-label="Sticker price emphasis"
                      className="inline-flex items-center gap-1 p-0.5 rounded-lg bg-[#090B0E]/80 border border-white/[0.08]"
                    >
                      <button
                        type="button"
                        onClick={() =>
                          setFields((prev) => ({ ...prev, priceEmphasis: 'standard' }))
                        }
                        aria-pressed={fields.priceEmphasis === 'standard'}
                        className={`px-2 py-0.5 rounded text-[11px] font-medium cursor-pointer whitespace-nowrap ${
                          fields.priceEmphasis === 'standard'
                            ? 'bg-white/[0.12] text-[#F1F5F9]'
                            : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                        }`}
                      >
                        Standard
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setFields((prev) => ({ ...prev, priceEmphasis: 'bold' }))
                        }
                        aria-pressed={fields.priceEmphasis === 'bold'}
                        className={`px-2 py-0.5 rounded text-[11px] font-medium cursor-pointer whitespace-nowrap ${
                          fields.priceEmphasis === 'bold'
                            ? 'bg-amber-500/20 text-amber-300'
                            : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                        }`}
                      >
                        Bold Price
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {!canCustomizePricing && (
                <p
                  data-testid="label-cashier-restriction-note"
                  className="text-[11px] text-[#94A3B8]"
                >
                  Cashier access · Printing standard catalog prices. Custom pricing overrides require
                  Manager or Owner access.
                </p>
              )}

              {/* Quick-Load Batch Actions */}
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleLoadLowStock}
                  className="px-2.5 py-1.5 rounded-lg glass-surface border text-[11px] font-medium text-[#CBD5E1] hover:border-amber-500/60 hover:text-amber-300 cursor-pointer whitespace-nowrap"
                >
                  Low Stock SKUs
                </button>
                <button
                  type="button"
                  onClick={handleLoadMissingBarcode}
                  className="px-2.5 py-1.5 rounded-lg glass-surface border text-[11px] font-medium text-[#CBD5E1] hover:border-amber-500/60 hover:text-amber-300 cursor-pointer whitespace-nowrap"
                >
                  Missing Barcode
                </button>
                {canCustomizePricing && (
                  <button
                    type="button"
                    onClick={handleLoadMatchStock}
                    className="px-2.5 py-1.5 rounded-lg glass-surface border text-[11px] font-medium text-[#CBD5E1] hover:border-sage-500/60 hover:text-sage-300 cursor-pointer whitespace-nowrap"
                  >
                    Match On-Hand Stock
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleQueueFiltered}
                  disabled={filteredProducts.length === 0}
                  className="px-2.5 py-1.5 rounded-lg glass-surface border text-[11px] font-medium text-[#CBD5E1] hover:border-amber-500/60 hover:text-amber-300 disabled:opacity-40 cursor-pointer whitespace-nowrap"
                >
                  Queue Visible (+1)
                </button>
                {selectedSkuCount > 0 && (
                  <button
                    type="button"
                    onClick={() => setLabelCounts({})}
                    className="px-2.5 py-1.5 rounded-lg glass-surface border text-[11px] font-medium text-[#94A3B8] hover:text-red-300 cursor-pointer whitespace-nowrap"
                  >
                    Clear All
                  </button>
                )}
                {canCustomizePricing && customizedCount > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setCustomizations({});
                      setDraftInputs({});
                    }}
                    className="px-2.5 py-1.5 rounded-lg glass-surface border text-[11px] font-medium text-[#94A3B8] hover:text-amber-300 cursor-pointer whitespace-nowrap"
                  >
                    Reset Prices ({customizedCount})
                  </button>
                )}
              </div>

              {/* Search + Category Filter */}
              <div className="flex items-center gap-2">
                <div className="relative flex-1">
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
                {categories.length > 0 && (
                  <select
                    value={categoryFilter}
                    onChange={(e) => setCategoryFilter(e.target.value)}
                    aria-label="Filter label catalog by category"
                    className="px-2.5 py-1.5 rounded-lg glass-panel border text-xs text-[#CBD5E1] focus:outline-none focus:border-amber-500 max-w-[130px]"
                  >
                    <option value="all">All Categories</option>
                    {categories.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            </div>

            {/* Product Picker & Per-Item Custom Pricing List */}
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
                  const resolved = resolveEffectiveLabelPricing(
                    product,
                    customizations[product.id],
                    canCustomizePricing,
                  );
                  const hasCustomization =
                    resolved.isCustomPrice ||
                    resolved.compareAtCents !== null ||
                    Boolean(resolved.tagNote);
                  const isEditorOpen = canCustomizePricing && expandedEditorId === product.id;
                  const draft = draftInputs[product.id] ?? {
                    priceText: formatCentsInputValue(resolved.effectivePriceCents),
                    compareAtText:
                      resolved.compareAtCents !== null
                        ? formatCentsInputValue(resolved.compareAtCents)
                        : '',
                    tagNote: resolved.tagNote,
                  };

                  return (
                    <div key={product.id} className="hover:bg-white/[0.02]">
                      <div className="px-4 py-2.5 flex items-center justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-medium text-[#F1F5F9] truncate">
                            {product.name}
                          </p>
                          <p className="text-[11px] font-mono text-[#64748B] truncate tabular-nums">
                            {codeLabel}
                            {isFallback ? ' (SKU)' : ''} ·{' '}
                            <span className={resolved.isCustomPrice ? 'text-amber-300 font-semibold' : ''}>
                              {formatCents(resolved.effectivePriceCents, store.currencySymbol)}
                            </span>
                            {resolved.compareAtCents !== null && (
                              <span className="ml-1 line-through text-[#64748B]">
                                {formatCents(resolved.compareAtCents, store.currencySymbol)}
                              </span>
                            )}
                            {resolved.tagNote && (
                              <span className="ml-1.5 text-amber-300 font-sans">
                                · {resolved.tagNote}
                              </span>
                            )}
                          </p>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          {canCustomizePricing && (
                            <button
                              type="button"
                              onClick={() => openOrToggleEditor(product)}
                              aria-expanded={isEditorOpen}
                              aria-label={`Customize label pricing for ${product.name}`}
                              className={`inline-flex items-center gap-1 px-2 py-1 rounded border text-[11px] font-medium cursor-pointer whitespace-nowrap transition-colors ${
                                isEditorOpen || hasCustomization
                                  ? 'bg-amber-500/15 border-amber-500/50 text-amber-300'
                                  : 'glass-surface text-[#94A3B8] hover:text-[#F1F5F9]'
                              }`}
                            >
                              <SlidersHorizontal className="w-3 h-3" aria-hidden="true" />
                              Price / Tag
                            </button>
                          )}

                          <div className="flex items-center gap-1">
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
                      </div>

                      {isEditorOpen && (
                        <div
                          data-testid={`label-price-editor-${product.id}`}
                          className="px-4 py-3 bg-[#090B0E]/65 border-t border-white/[0.06] space-y-2.5"
                        >
                          <div className="grid grid-cols-2 gap-2.5">
                            <div>
                              <label className="block text-[10px] font-medium text-[#94A3B8] mb-1">
                                Sticker Price ({store.currencySymbol})
                              </label>
                              <input
                                type="text"
                                inputMode="decimal"
                                value={draft.priceText}
                                onChange={(e) =>
                                  updateProductCustomization(product, {
                                    priceText: e.target.value,
                                  })
                                }
                                aria-label={`Sticker price for ${product.name}`}
                                placeholder={formatCentsInputValue(product.priceCents)}
                                className="w-full px-2.5 py-1.5 rounded-lg glass-panel border font-mono tabular-nums text-xs text-[#F1F5F9] focus:outline-none focus:border-amber-500"
                              />
                            </div>
                            <div>
                              <label className="block text-[10px] font-medium text-[#94A3B8] mb-1">
                                Compare-At ({store.currencySymbol})
                              </label>
                              <input
                                type="text"
                                inputMode="decimal"
                                value={draft.compareAtText}
                                onChange={(e) =>
                                  updateProductCustomization(product, {
                                    compareAtText: e.target.value,
                                  })
                                }
                                aria-label={`Compare-at price for ${product.name}`}
                                placeholder="Optional original"
                                className="w-full px-2.5 py-1.5 rounded-lg glass-panel border font-mono tabular-nums text-xs text-[#F1F5F9] focus:outline-none focus:border-amber-500"
                              />
                            </div>
                          </div>

                          <div className="flex items-end gap-2">
                            <div className="flex-1">
                              <label className="block text-[10px] font-medium text-[#94A3B8] mb-1">
                                Tag Note (max {MAX_TAG_NOTE_CHARS} chars)
                              </label>
                              <input
                                type="text"
                                maxLength={MAX_TAG_NOTE_CHARS}
                                value={draft.tagNote}
                                onChange={(e) =>
                                  updateProductCustomization(product, {
                                    tagNote: e.target.value,
                                  })
                                }
                                aria-label={`Tag note for ${product.name}`}
                                placeholder="e.g. SALE, CLEARANCE, 2 FOR $30"
                                className="w-full px-2.5 py-1.5 rounded-lg glass-panel border text-xs text-[#F1F5F9] focus:outline-none focus:border-amber-500"
                              />
                            </div>
                            <button
                              type="button"
                              onClick={() => resetProductCustomization(product)}
                              disabled={!hasCustomization}
                              aria-label={`Reset label pricing for ${product.name}`}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg glass-surface border text-[11px] font-medium text-[#94A3B8] hover:text-[#F1F5F9] disabled:opacity-40 cursor-pointer whitespace-nowrap shrink-0"
                            >
                              <RotateCcw className="w-3 h-3" aria-hidden="true" />
                              Reset
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Right Panel: Crisp Monochrome Thermal & Sheet Print Surface */}
          <div className="flex-1 min-h-0 overflow-y-auto bg-[#0D1015]/70 p-4 sm:p-6 print-only-labels">
            <div className="no-print mb-3 flex items-center justify-between gap-2 text-xs text-[#94A3B8]">
              <span>
                {layout === 'grid'
                  ? 'A4 / Letter 3-Column Sheet Preview'
                  : `Thermal Die-Cut Preview · ${activeThermalPreset.label} (${activeThermalPreset.subtitle})`}
              </span>
              <span className="font-mono tabular-nums text-[#CBD5E1] shrink-0">
                {expandedLabels.length} label{expandedLabels.length === 1 ? '' : 's'} queued
              </span>
            </div>

            {expandedLabels.length === 0 ? (
              <div className="no-print h-64 rounded-xl border border-dashed border-white/15 flex flex-col items-center justify-center text-center p-6">
                <Barcode className="w-8 h-8 text-[#64748B] mb-2" />
                <p className="text-sm font-medium text-[#CBD5E1]">
                  Select products to generate thermal stickers
                </p>
                <p className="text-xs text-[#64748B] mt-1 max-w-sm">
                  Use the quantity steppers or quick-load presets on the left to queue customized
                  pricing and Code 128B barcode stickers.
                </p>
              </div>
            ) : (
              <div
                data-testid="barcode-label-preview"
                data-layout={layout}
                data-thermal-size={layout === 'thermal' ? thermalSize : 'sheet'}
                className="bg-white text-black rounded-lg p-4 sm:p-5 shadow-lg print-only-labels"
              >
                <div
                  data-thermal-size={layout === 'thermal' ? thermalSize : undefined}
                  style={
                    layout === 'thermal'
                      ? { maxWidth: `${activeThermalPreset.previewWidthPx}px` }
                      : undefined
                  }
                  className={
                    layout === 'grid'
                      ? 'grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3 print-label-grid'
                      : 'flex flex-col items-center gap-3 mx-auto print-label-thermal'
                  }
                >
                  {expandedLabels.map((entry) => {
                    const isCompactThermal = layout === 'thermal' && activeThermalPreset.compact;
                    const priceClass =
                      fields.priceEmphasis === 'bold'
                        ? isCompactThermal
                          ? 'text-xs font-mono font-extrabold tabular-nums text-black shrink-0'
                          : 'text-sm font-mono font-extrabold tabular-nums text-black shrink-0'
                        : 'text-xs font-mono font-semibold tabular-nums text-black shrink-0';

                    return (
                      <div
                        key={entry.key}
                        data-testid="printable-barcode-label"
                        style={
                          layout === 'thermal' && activeThermalPreset.printMinHeightCss !== 'auto'
                            ? { minHeight: activeThermalPreset.printMinHeightCss }
                            : undefined
                        }
                        className={`w-full border border-zinc-300 rounded bg-white text-black flex flex-col justify-between gap-1 print-label-card ${
                          isCompactThermal ? 'px-2.5 py-1.5' : 'px-3 py-2.5'
                        }`}
                      >
                        {fields.showTagNote && entry.tagNote && (
                          <div className="bg-black text-white px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-center truncate">
                            {entry.tagNote}
                          </div>
                        )}

                        {(fields.showStoreName || fields.showTitle || fields.showPrice) && (
                          <div className="space-y-0.5">
                            {fields.showStoreName && (
                              <p className="text-[9px] uppercase tracking-wider text-zinc-600 font-semibold truncate">
                                {store.name}
                              </p>
                            )}
                            <div className="flex items-start justify-between gap-2">
                              {fields.showTitle && (
                                <p
                                  className={`font-bold leading-tight text-black line-clamp-2 ${
                                    isCompactThermal ? 'text-[10px]' : 'text-[11px]'
                                  }`}
                                >
                                  {entry.product.name}
                                </p>
                              )}
                              {fields.showPrice && (
                                <div className="flex flex-col items-end shrink-0">
                                  <span className={priceClass}>
                                    {formatCents(entry.effectivePriceCents, store.currencySymbol)}
                                  </span>
                                  {fields.showCompareAt && entry.compareAtCents !== null && (
                                    <span className="text-[9px] font-mono tabular-nums line-through text-zinc-500">
                                      {formatCents(entry.compareAtCents, store.currencySymbol)}
                                    </span>
                                  )}
                                </div>
                              )}
                            </div>
                          </div>
                        )}

                        <div className="pt-0.5">
                          <BarcodeSvg
                            value={entry.barcodeValue}
                            barHeight={layout === 'thermal' ? activeThermalPreset.barHeight : 38}
                          />
                        </div>

                        {fields.showSku && (
                          <div className="flex items-center justify-between text-[9px] font-mono text-zinc-600">
                            <span>SKU: {entry.product.sku}</span>
                            {entry.usesSkuFallback && <span>TAG</span>}
                          </div>
                        )}
                      </div>
                    );
                  })}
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
              className="px-4 py-2 rounded-lg glass-surface border text-xs font-medium text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer whitespace-nowrap"
            >
              Close
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              disabled={expandedLabels.length === 0}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-slate-950 font-semibold text-xs cursor-pointer whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5" aria-hidden="true" />
              Print Labels ({expandedLabels.length})
            </button>
          </div>
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
}
