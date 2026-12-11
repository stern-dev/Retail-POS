import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Barcode,
  Building2,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Edit2,
  FileSpreadsheet,
  FileText,
  History,
  Package,
  PackagePlus,
  Plus,
  Printer,
  ScanBarcode,
  Search,
  Smartphone,
  Trash2,
  X,
} from 'lucide-react';
import {
  Product,
  SCHEMA_LIMITS,
  StockAdjustmentReason,
  Store,
  Supplier,
} from '../types/pos';
import { auth } from '../lib/firebase';
import { formatCents } from '../lib/format';
import {
  defaultReasonForAdjustment,
  getStockAdjustmentReasonMeta,
  STOCK_ADJUSTMENT_REASON_OPTIONS,
} from '../lib/stockAdjustment';
import { adjustProductStock, deleteProduct, fetchSuppliers } from '../services/posService';
import {
  BarcodeMatchSource,
  findProductByBarcodeOrSku,
  productMatchesSearchQuery,
} from '../lib/barcodeMatching';
import { getCategoryAccentStyle } from '../lib/themeAccents';
import {
  LabelPrintLayout,
  QuickPrintPrefs,
  computeQuickPrintLabelCount,
  loadQuickPrintPrefs,
  mergeSavedProductIntoCatalog,
  saveQuickPrintPrefs,
} from '../lib/thermalLabels';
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
import { ProductEditorModal } from './ProductEditorModal';
import { BulkImportModal } from './BulkImportModal';
import { QuickStocktakeSheet } from './QuickStocktakeSheet';
import { StockAdjustmentLog } from './StockAdjustmentLog';
import { BarcodeLabelModal } from './BarcodeLabelModal';
import { BarcodeScanSimulatorModal } from './BarcodeScanSimulatorModal';
import { PurchaseOrdersTab } from './PurchaseOrdersTab';
import { SuppliersTab } from './SuppliersTab';
import { DocumentAnalyzerTab } from './DocumentAnalyzerTab';

interface InventoryViewProps {
  store: Store;
  products: Product[];
  isOnline?: boolean;
  canManageCatalog?: boolean;
  staffUid?: string;
  staffName?: string;
}

type StockFilter = 'all' | 'low' | 'out' | 'inactive';
type InventorySubTab = 'catalog' | 'po' | 'suppliers' | 'log' | 'docs';

interface QuickAdjustDraft {
  productId: string;
  deltaInput: string;
  reasonCode: StockAdjustmentReason;
  reasonOverridden: boolean;
  note: string;
}

export function InventoryView({
  store,
  products,
  isOnline = true,
  canManageCatalog = true,
  staffUid,
  staffName,
}: InventoryViewProps) {
  const [subTab, setSubTab] = useState<InventorySubTab>('catalog');
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<StockFilter>('all');
  const [editingProduct, setEditingProduct] = useState<Product | null | undefined>(undefined);
  const [editingInitialBarcode, setEditingInitialBarcode] = useState('');
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [showBulkImport, setShowBulkImport] = useState(false);
  const [stocktakeOpen, setStocktakeOpen] = useState(false);
  const [showScanSimulator, setShowScanSimulator] = useState(false);
  const [labelStudioLaunch, setLabelStudioLaunch] = useState<{
    counts: Record<string, number>;
    initialLayoutOverride?: LabelPrintLayout;
  } | null>(null);
  const [recentlySavedProduct, setRecentlySavedProduct] = useState<Product | null>(null);
  const [quickPrintPrefs, setQuickPrintPrefs] = useState<QuickPrintPrefs>(
    () => loadQuickPrintPrefs(),
  );
  const [bannerNotice, setBannerNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [quickAdjustDraft, setQuickAdjustDraft] = useState<QuickAdjustDraft | null>(null);
  const [quickAdjustSaving, setQuickAdjustSaving] = useState(false);
  const [logRefreshNonce, setLogRefreshNonce] = useState(0);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [suppliersLoading, setSuppliersLoading] = useState(false);
  const [suppliersOfflineFallback, setSuppliersOfflineFallback] = useState(false);
  const [pendingSupplierIdForPo, setPendingSupplierIdForPo] = useState<string | null>(null);
  const [catalogScanCard, setCatalogScanCard] = useState<{
    code: string;
    channel: ExternalScanChannel;
    matchType: BarcodeMatchSource | null;
    product: Product | null;
  } | null>(null);

  const hub = useScannerHubOptional();

  const updateQuickPrintPrefs = useCallback((next: QuickPrintPrefs) => {
    setQuickPrintPrefs(next);
    saveQuickPrintPrefs(next);
  }, []);

  const effectiveProductsForLabels = useMemo(
    () => mergeSavedProductIntoCatalog(products, recentlySavedProduct),
    [products, recentlySavedProduct],
  );

  const resolvedStaffUid = staffUid || auth.currentUser?.uid || 'manager';
  const resolvedStaffName =
    staffName || auth.currentUser?.displayName || auth.currentUser?.email || 'Manager';

  const loadSuppliers = useCallback(async () => {
    if (typeof fetchSuppliers !== 'function') {
      setSuppliers([]);
      setSuppliersLoading(false);
      return;
    }
    setSuppliersLoading(true);
    try {
      const res = await fetchSuppliers(store.id);
      setSuppliers(res.suppliers);
      setSuppliersOfflineFallback(res.fromOfflineFallback);
    } catch {
      setSuppliersOfflineFallback(!isOnline);
    } finally {
      setSuppliersLoading(false);
    }
  }, [store.id, isOnline]);

  useEffect(() => {
    void loadSuppliers();
  }, [loadSuppliers]);

  useEffect(() => {
    if (!bannerNotice) return;
    const timer = setTimeout(() => setBannerNotice(null), 6000);
    return () => clearTimeout(timer);
  }, [bannerNotice]);

  useEffect(() => {
    if (!canManageCatalog && subTab === 'docs') {
      setSubTab('catalog');
    }
  }, [canManageCatalog, subTab]);

  const stats = useMemo(() => {
    let totalUnits = 0;
    let lowCount = 0;
    let outCount = 0;
    for (const p of products) {
      if (!p.trackInventory) continue;
      totalUnits += p.stockQty;
      if (p.stockQty === 0) outCount += 1;
      else if (p.stockQty <= p.lowStockThreshold) lowCount += 1;
    }
    return { totalSkus: products.length, totalUnits, lowCount, outCount };
  }, [products]);

  const filtered = useMemo(() => {
    return products.filter((p) => {
      if (filter === 'low' && (!p.trackInventory || p.stockQty === 0 || p.stockQty > p.lowStockThreshold)) {
        return false;
      }
      if (filter === 'out' && (!p.trackInventory || p.stockQty > 0)) {
        return false;
      }
      if (filter === 'inactive' && p.active) {
        return false;
      }
      return productMatchesSearchQuery(p, search);
    });
  }, [products, filter, search]);

  const openQuickAdjustPopover = (product: Product, initialDelta: number) => {
    setActionError(null);
    setQuickAdjustDraft({
      productId: product.id,
      deltaInput: initialDelta > 0 ? `+${initialDelta}` : String(initialDelta),
      reasonCode: defaultReasonForAdjustment(initialDelta, 'quick_button'),
      reasonOverridden: false,
      note: '',
    });
  };

  const handleInstantRestock10 = async (product: Product) => {
    if (!isOnline || quickAdjustSaving) return;
    setActionError(null);
    setQuickAdjustSaving(true);
    try {
      const next = Math.min(1000000, product.stockQty + 10);
      await adjustProductStock(store.id, product.id, next, {
        reasonCode: 'restock',
        note: '',
        source: 'quick_button',
        previousQty: product.stockQty,
        sku: product.sku,
        productName: product.name,
        staffUid: resolvedStaffUid,
        staffName: resolvedStaffName,
      });
      setLogRefreshNonce((n) => n + 1);
      setBannerNotice(`Stock adjusted: ${product.name} +10 (Restock).`);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to adjust stock quantity.');
    } finally {
      setQuickAdjustSaving(false);
    }
  };

  const handleCommitQuickAdjust = async (product: Product) => {
    if (!quickAdjustDraft || !isOnline || quickAdjustSaving) return;
    const raw = quickAdjustDraft.deltaInput.trim();
    const parsedDelta = /^[+-]?\d+$/.test(raw) ? Number.parseInt(raw, 10) : 0;
    const nextQty = Math.min(1000000, Math.max(0, product.stockQty + parsedDelta));
    const actualDelta = nextQty - product.stockQty;
    if (actualDelta === 0) return;

    setQuickAdjustSaving(true);
    setActionError(null);
    try {
      await adjustProductStock(store.id, product.id, nextQty, {
        reasonCode: quickAdjustDraft.reasonCode,
        note: quickAdjustDraft.note,
        source: 'quick_button',
        previousQty: product.stockQty,
        sku: product.sku,
        productName: product.name,
        staffUid: resolvedStaffUid,
        staffName: resolvedStaffName,
      });
      const reasonLabel = getStockAdjustmentReasonMeta(quickAdjustDraft.reasonCode).label;
      const signed = actualDelta > 0 ? `+${actualDelta}` : String(actualDelta);
      setQuickAdjustDraft(null);
      setLogRefreshNonce((n) => n + 1);
      setBannerNotice(`Stock adjusted: ${product.name} ${signed} (${reasonLabel}).`);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to save stock adjustment.');
    } finally {
      setQuickAdjustSaving(false);
    }
  };

  const handleDelete = async (productId: string) => {
    await deleteProduct(store.id, productId);
    setDeletingId(null);
  };

  const handleInventoryScan = useCallback(
    (rawCode: string, channel: ExternalScanChannel): ScanDispatchFeedback | undefined => {
      const code = rawCode.trim();
      if (!code) return undefined;

      const matched = findProductByBarcodeOrSku(effectiveProductsForLabels, code);
      const muted = loadScannerMuted();
      const haptics = loadScannerHapticsEnabled();

      if (!matched) {
        if (!muted) playScanBeep('error');
        if (haptics) triggerScanHaptics('error');
        setCatalogScanCard({
          code,
          channel,
          matchType: null,
          product: null,
        });
        return {
          status: 'unknown',
          message: `Unknown barcode ${code}`,
        };
      }

      if (!muted) playScanBeep('success');
      if (haptics) triggerScanHaptics('success');

      const prod = matched.product;
      setCatalogScanCard({
        code,
        channel,
        matchType: matched.matchType,
        product: prod,
      });

      if (quickPrintPrefs.enabled && canManageCatalog) {
        const labelQty = computeQuickPrintLabelCount(prod, quickPrintPrefs.copyMode);
        setBannerNotice(
          `Quick-Print: ${prod.name} · Opened thermal labels (${labelQty} sticker${labelQty === 1 ? '' : 's'}).`,
        );
        setLabelStudioLaunch({
          counts: { [prod.id]: labelQty },
          initialLayoutOverride: 'thermal',
        });
        return {
          status: 'matched',
          message: `Quick-Print: ${prod.name} (${labelQty})`,
        };
      }

      return {
        status: 'matched',
        message: prod.trackInventory
          ? `${prod.name} · ${prod.stockQty} on hand`
          : `${prod.name} · Untracked`,
      };
    },
    [effectiveProductsForLabels, quickPrintPrefs, canManageCatalog],
  );

  const catalogScanActive =
    subTab === 'catalog' &&
    !stocktakeOpen &&
    !showScanSimulator &&
    editingProduct === undefined &&
    labelStudioLaunch === null &&
    !showBulkImport;

  const hasScannerHub = useExternalScanConsumer({
    id: 'inventory-catalog',
    enabled: catalogScanActive,
    priority: 10,
    onScan: (scan) => handleInventoryScan(scan.code, scan.channel),
  });

  useBarcodeScanner({
    enabled: !hasScannerHub && catalogScanActive,
    onScan: (code) => handleInventoryScan(code, 'hid'),
  });

  if (stocktakeOpen) {
    return (
      <QuickStocktakeSheet
        storeId={store.id}
        products={products}
        isOnline={isOnline}
        staffUid={resolvedStaffUid}
        staffName={resolvedStaffName}
        onApplied={(updatedCount) => {
          setLogRefreshNonce((n) => n + 1);
          setBannerNotice(`Stocktake saved: updated ${updatedCount} SKU${updatedCount === 1 ? '' : 's'}.`);
        }}
        onClose={() => setStocktakeOpen(false)}
      />
    );
  }

  return (
    <div className="flex-1 overflow-y-auto p-6 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-2">
          <div>
            <h1 className="text-xl font-semibold text-[#F1F5F9]">Inventory & Catalog</h1>
            <p className="text-xs text-[#94A3B8] mt-0.5">
              Track on-hand quantities, restock low-inventory SKUs, and audit manual stock adjustments.
            </p>
          </div>

          <div
            role="tablist"
            aria-label="Inventory sections"
            className="inline-flex items-center gap-1 p-1 rounded-lg glass-panel border overflow-x-auto max-w-full"
          >
            <button
              type="button"
              role="tab"
              aria-selected={subTab === 'catalog'}
              onClick={() => setSubTab('catalog')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                subTab === 'catalog'
                  ? 'bg-[#242936] text-amber-300'
                  : 'text-[#94A3B8] hover:text-[#F1F5F9]'
              }`}
            >
              <Package className="w-3.5 h-3.5" />
              Catalog
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={subTab === 'po'}
              onClick={() => setSubTab('po')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                subTab === 'po'
                  ? 'bg-[#242936] text-emerald-300'
                  : 'text-[#94A3B8] hover:text-[#F1F5F9]'
              }`}
            >
              <PackagePlus className="w-3.5 h-3.5" />
              Purchase Orders
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={subTab === 'suppliers'}
              onClick={() => setSubTab('suppliers')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                subTab === 'suppliers'
                  ? 'bg-[#242936] text-amber-300'
                  : 'text-[#94A3B8] hover:text-[#F1F5F9]'
              }`}
            >
              <Building2 className="w-3.5 h-3.5" />
              Suppliers
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={subTab === 'log'}
              onClick={() => setSubTab('log')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                subTab === 'log'
                  ? 'bg-[#242936] text-sage-300'
                  : 'text-[#94A3B8] hover:text-[#F1F5F9]'
              }`}
            >
              <History className="w-3.5 h-3.5" />
              Adjustment Log
            </button>
            {canManageCatalog && (
              <button
                type="button"
                role="tab"
                aria-selected={subTab === 'docs'}
                onClick={() => setSubTab('docs')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  subTab === 'docs'
                    ? 'bg-[#242936] text-amber-300'
                    : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                }`}
              >
                <FileText className="w-3.5 h-3.5" />
                Document Analyzer
              </button>
            )}
          </div>
        </div>

        {subTab === 'catalog' && (
          <div className="flex flex-wrap items-center gap-2">
            {canManageCatalog && (
              <div className="inline-flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  role="switch"
                  aria-checked={quickPrintPrefs.enabled}
                  data-testid="inventory-quick-print-toggle"
                  onClick={() =>
                    updateQuickPrintPrefs({
                      ...quickPrintPrefs,
                      enabled: !quickPrintPrefs.enabled,
                    })
                  }
                  className={`inline-flex items-center gap-2 px-3.5 py-2.5 rounded-lg border text-xs font-medium cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                    quickPrintPrefs.enabled
                      ? 'bg-amber-500/15 border-amber-500/60 text-amber-300'
                      : 'glass-surface text-[#CBD5E1] hover:border-amber-500/60 hover:text-[#F1F5F9]'
                  }`}
                >
                  <Printer className="w-4 h-4 text-amber-400" aria-hidden="true" />
                  Quick-Print
                </button>
                {quickPrintPrefs.enabled && (
                  <div
                    role="group"
                    aria-label="Quick-print sticker count"
                    data-testid="inventory-quick-print-copy-mode"
                    className="inline-flex items-center gap-1 p-1 rounded-lg bg-[#090B0E]/80 border border-white/[0.08]"
                  >
                    <button
                      type="button"
                      aria-pressed={quickPrintPrefs.copyMode === 'single'}
                      onClick={() =>
                        updateQuickPrintPrefs({
                          ...quickPrintPrefs,
                          copyMode: 'single',
                        })
                      }
                      className={`px-2 py-1 rounded text-[11px] font-medium cursor-pointer whitespace-nowrap shrink-0 ${
                        quickPrintPrefs.copyMode === 'single'
                          ? 'bg-white/[0.12] text-[#F1F5F9]'
                          : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                      }`}
                    >
                      1 Label
                    </button>
                    <button
                      type="button"
                      aria-pressed={quickPrintPrefs.copyMode === 'match_stock'}
                      onClick={() =>
                        updateQuickPrintPrefs({
                          ...quickPrintPrefs,
                          copyMode: 'match_stock',
                        })
                      }
                      className={`px-2 py-1 rounded text-[11px] font-medium cursor-pointer whitespace-nowrap shrink-0 ${
                        quickPrintPrefs.copyMode === 'match_stock'
                          ? 'bg-amber-500/20 text-amber-300'
                          : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                      }`}
                    >
                      Match Stock
                    </button>
                  </div>
                )}
              </div>
            )}
            {hub && (
              <button
                type="button"
                data-testid="inventory-external-scanners-btn"
                onClick={() => hub.setHubModalOpen(true)}
                className={`inline-flex items-center gap-2 px-3.5 py-2.5 rounded-lg border text-xs font-medium cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
                  hub.connectedDeviceSummary.phoneConnected ||
                  hub.connectedDeviceSummary.serialConnected
                    ? 'glass-surface border-emerald-500/45 text-emerald-300 hover:border-emerald-400'
                    : 'glass-surface text-[#F1F5F9] hover:border-amber-500/60'
                }`}
              >
                <Smartphone className="w-4 h-4 text-amber-400" />
                <span>External Scanners</span>
                {(hub.connectedDeviceSummary.phoneConnected ||
                  hub.connectedDeviceSummary.serialConnected) && (
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" aria-hidden="true" />
                )}
              </button>
            )}
            <button
              type="button"
              data-testid="inventory-scan-simulator-btn"
              onClick={() => {
                setBannerNotice(null);
                setShowScanSimulator(true);
              }}
              className="inline-flex items-center gap-2 px-3.5 py-2.5 rounded-lg glass-surface border text-xs font-medium text-[#F1F5F9] hover:border-amber-500/60 cursor-pointer whitespace-nowrap shrink-0"
            >
              <ScanBarcode className="w-4 h-4 text-amber-400" />
              Scan Simulator
            </button>
            <button
              type="button"
              onClick={() => {
                setBannerNotice(null);
                setLabelStudioLaunch({ counts: {} });
              }}
              className="inline-flex items-center gap-2 px-3.5 py-2.5 rounded-lg glass-surface border text-xs font-medium text-[#F1F5F9] hover:border-amber-500/60 cursor-pointer whitespace-nowrap shrink-0"
            >
              <Barcode className="w-4 h-4 text-amber-400" />
              Print Labels
            </button>
            {canManageCatalog && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setBannerNotice(null);
                    setStocktakeOpen(true);
                  }}
                  className="inline-flex items-center gap-2 px-3.5 py-2.5 rounded-lg glass-surface border text-xs font-medium text-[#F1F5F9] hover:border-sage-500/60 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <ClipboardCheck className="w-4 h-4 text-sage-400" />
                  Stocktake Sheet
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setBannerNotice(null);
                    setShowBulkImport(true);
                  }}
                  className="inline-flex items-center gap-2 px-3.5 py-2.5 rounded-lg glass-surface border text-xs font-medium text-[#F1F5F9] hover:border-amber-500/60 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <FileSpreadsheet className="w-4 h-4 text-amber-400" />
                  Bulk Import
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEditingInitialBarcode('');
                    setEditingProduct(null);
                  }}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Plus className="w-4 h-4" />
                  Add Product
                </button>
              </>
            )}
          </div>
        )}
      </div>

      {bannerNotice && (
        <div
          role="status"
          aria-live="polite"
          className="px-4 py-3 rounded-xl bg-sage-500/12 border border-sage-500/35 text-xs text-sage-200 flex items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <CheckCircle2 className="w-4 h-4 text-sage-400 shrink-0" />
            <span className="font-medium text-[#F1F5F9]">{bannerNotice}</span>
          </div>
          <button
            type="button"
            onClick={() => setBannerNotice(null)}
            className="inline-flex items-center gap-1 text-sage-300 hover:text-[#F1F5F9] font-medium cursor-pointer whitespace-nowrap"
          >
            <X className="w-3.5 h-3.5" />
            Dismiss
          </button>
        </div>
      )}

      {actionError && (
        <div
          role="alert"
          className="px-4 py-3 rounded-xl bg-red-500/10 border border-red-500/30 text-xs text-red-300 flex items-center justify-between gap-3"
        >
          <span>{actionError}</span>
          <button
            type="button"
            onClick={() => setActionError(null)}
            className="text-red-200 hover:text-white font-medium cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {subTab === 'log' ? (
        <StockAdjustmentLog
          storeId={store.id}
          storeName={store.name}
          products={products}
          isOnline={isOnline}
          canManageCatalog={canManageCatalog}
          staffUid={resolvedStaffUid}
          staffName={resolvedStaffName}
          refreshNonce={logRefreshNonce}
          onStockChanged={() => setLogRefreshNonce((n) => n + 1)}
          onBackToCatalog={() => setSubTab('catalog')}
        />
      ) : subTab === 'docs' && canManageCatalog ? (
        <DocumentAnalyzerTab store={store} isOnline={isOnline} />
      ) : subTab === 'po' ? (
        <PurchaseOrdersTab
          store={store}
          products={products}
          suppliers={suppliers}
          initialCreateSupplierId={pendingSupplierIdForPo}
          onConsumeInitialSupplier={() => setPendingSupplierIdForPo(null)}
          isOnline={isOnline}
          canManageCatalog={canManageCatalog}
          staffUid={resolvedStaffUid}
          staffName={resolvedStaffName}
          onAdjustmentsCommitted={() => setLogRefreshNonce((n) => n + 1)}
          onPrintLabels={(counts) => setLabelStudioLaunch({ counts })}
        />
      ) : subTab === 'suppliers' ? (
        <SuppliersTab
          storeId={store.id}
          suppliers={suppliers}
          loading={suppliersLoading}
          offlineFallback={suppliersOfflineFallback}
          products={products}
          isOnline={isOnline}
          canManageCatalog={canManageCatalog}
          staffUid={resolvedStaffUid}
          onRefresh={() => void loadSuppliers()}
          onSupplierSaved={(saved) => {
            setSuppliers((prev) => {
              const exists = prev.some((s) => s.id === saved.id);
              const next = exists
                ? prev.map((s) => (s.id === saved.id ? saved : s))
                : [...prev, saved];
              return [...next].sort((a, b) => a.name.localeCompare(b.name));
            });
            setBannerNotice(`Supplier saved: ${saved.name}.`);
          }}
          onSupplierActiveChanged={(supplierId, nextActive) => {
            setSuppliers((prev) =>
              prev.map((s) => (s.id === supplierId ? { ...s, active: nextActive } : s)),
            );
          }}
          onSupplierDeleted={(supplierId) => {
            setSuppliers((prev) => prev.filter((s) => s.id !== supplierId));
          }}
          onCreatePoForSupplier={(supplier) => {
            setPendingSupplierIdForPo(supplier.id);
            setSubTab('po');
          }}
        />
      ) : (
        <>
          {/* 4-column KPI strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="p-4 rounded-xl glass-panel border">
              <p className="text-xs text-[#94A3B8]">Total SKUs</p>
              <p className="text-2xl font-mono font-semibold tabular-nums text-[#F1F5F9] mt-1">
                {stats.totalSkus}
              </p>
            </div>
            <div className="p-4 rounded-xl glass-panel border">
              <p className="text-xs text-[#94A3B8]">Tracked Units On Hand</p>
              <p className="text-2xl font-mono font-semibold tabular-nums text-sage-400 mt-1">
                {stats.totalUnits}
              </p>
            </div>
            <div className="p-4 rounded-xl glass-panel border">
              <p className="text-xs text-[#94A3B8]">Low Stock Alerts</p>
              <p className="text-2xl font-mono font-semibold tabular-nums text-amber-400 mt-1">
                {stats.lowCount}
              </p>
            </div>
            <div className="p-4 rounded-xl glass-panel border">
              <p className="text-xs text-[#94A3B8]">Out of Stock</p>
              <p className="text-2xl font-mono font-semibold tabular-nums text-red-400 mt-1">
                {stats.outCount}
              </p>
            </div>
          </div>

          {/* Filter & Search Bar */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
            <div className="relative flex-1 max-w-md">
              <Search className="w-4 h-4 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter by SKU, barcode, name, or category..."
                className="w-full pl-10 pr-4 py-2 rounded-lg glass-panel border text-sm text-[#F1F5F9] focus:outline-none focus:border-sage-500"
              />
            </div>

            <div className="flex items-center gap-1 p-1 rounded-lg glass-panel border overflow-x-auto">
              {(
                [
                  { id: 'all', label: 'All Items' },
                  { id: 'low', label: `Low Stock (${stats.lowCount})` },
                  { id: 'out', label: `Out of Stock (${stats.outCount})` },
                  { id: 'inactive', label: 'Hidden' },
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

          {/* External Scan Lookup Action Bar */}
          {catalogScanCard && (
            <div
              data-testid="inventory-external-scan-card"
              className={`px-4 py-3 rounded-xl glass-panel border flex flex-wrap items-center justify-between gap-3 text-xs ${
                catalogScanCard.product
                  ? 'border-emerald-500/45 text-[#F1F5F9]'
                  : 'border-amber-500/55 text-[#F1F5F9]'
              }`}
            >
              {catalogScanCard.product ? (
                <>
                  <div className="flex items-center gap-2.5 min-w-0">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                    <div className="min-w-0">
                      <p className="font-semibold text-[#F1F5F9] truncate">
                        {catalogScanCard.product.name}
                        <span className="text-[#64748B] font-normal mx-1.5">·</span>
                        <span className="font-mono text-[#CBD5E1]">{catalogScanCard.product.sku}</span>
                      </p>
                      <p className="text-[11px] text-[#94A3B8] truncate mt-0.5">
                        {formatCents(catalogScanCard.product.priceCents, store.currencySymbol)}
                        {' · '}
                        {catalogScanCard.product.trackInventory
                          ? `${catalogScanCard.product.stockQty} on hand`
                          : 'Untracked'}
                        {' · '}
                        Scanned <span className="font-mono text-[#CBD5E1]">{catalogScanCard.code}</span>
                        {' via '}
                        {getExternalScanChannelLabel(catalogScanCard.channel)}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setFilter('all');
                        setSearch(catalogScanCard.product!.sku);
                      }}
                      className="px-2.5 py-1.5 rounded-lg glass-surface border text-xs font-medium text-[#CBD5E1] hover:text-[#F1F5F9] cursor-pointer whitespace-nowrap"
                    >
                      Filter in Table
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setLabelStudioLaunch({
                          counts: {
                            [catalogScanCard.product!.id]: computeQuickPrintLabelCount(
                              catalogScanCard.product!,
                              quickPrintPrefs.copyMode,
                            ),
                          },
                          initialLayoutOverride: 'thermal',
                        })
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg glass-surface border text-xs font-medium text-amber-300 hover:border-amber-500/60 cursor-pointer whitespace-nowrap"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      Print Thermal
                    </button>
                    {canManageCatalog && catalogScanCard.product.trackInventory && (
                      <button
                        type="button"
                        disabled={!isOnline || quickAdjustSaving}
                        onClick={() => void handleInstantRestock10(catalogScanCard.product!)}
                        className="px-2.5 py-1.5 rounded-lg glass-surface border border-sage-500/45 text-xs font-mono font-medium text-sage-300 hover:border-sage-400 disabled:opacity-40 cursor-pointer whitespace-nowrap"
                      >
                        +10 Stock
                      </button>
                    )}
                    {canManageCatalog && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingInitialBarcode('');
                          setEditingProduct(catalogScanCard.product!);
                        }}
                        className="px-2.5 py-1.5 rounded-lg glass-surface border text-xs font-medium text-[#CBD5E1] hover:text-[#F1F5F9] cursor-pointer whitespace-nowrap"
                      >
                        Edit
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setCatalogScanCard(null)}
                      aria-label="Dismiss scanned product card"
                      className="p-1.5 rounded text-[#64748B] hover:text-[#F1F5F9] cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <div className="flex items-center gap-2.5 min-w-0">
                    <ScanBarcode className="w-4 h-4 text-amber-400 shrink-0" />
                    <p className="truncate">
                      Barcode <span className="font-mono text-amber-300">{catalogScanCard.code}</span> not found in catalog
                      <span className="text-[#94A3B8]">
                        {' '}· via {getExternalScanChannelLabel(catalogScanCard.channel)}
                      </span>
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {canManageCatalog && (
                      <button
                        type="button"
                        onClick={() => {
                          setEditingInitialBarcode(catalogScanCard.code);
                          setEditingProduct(null);
                        }}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs cursor-pointer whitespace-nowrap"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        Create Product with Code
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setCatalogScanCard(null)}
                      aria-label="Dismiss unknown scan card"
                      className="p-1.5 rounded text-[#64748B] hover:text-[#F1F5F9] cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </>
              )}
            </div>
          )}

          {/* Inventory Table */}
          <div className="glass-panel border rounded-xl overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-white/[0.08] text-xs font-medium text-[#94A3B8] glass-inset">
                    <th className="py-3 px-4">SKU</th>
                    <th className="py-3 px-4">Product</th>
                    <th className="py-3 px-4">Category</th>
                    <th className="py-3 px-4 text-right">Price</th>
                    <th className="py-3 px-4 text-right">Stock</th>
                    <th className="py-3 px-4">Status</th>
                    <th className="py-3 px-4 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#242936] text-sm">
                  {filtered.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="py-10 text-center text-xs text-[#64748B]">
                        No inventory items match your filter.
                      </td>
                    </tr>
                  ) : (
                    filtered.map((product) => {
                      const isOut = product.trackInventory && product.stockQty === 0;
                      const isLow =
                        product.trackInventory &&
                        product.stockQty > 0 &&
                        product.stockQty <= product.lowStockThreshold;
                      const catAccent = getCategoryAccentStyle(product.category);
                      const isQuickOpen = quickAdjustDraft?.productId === product.id;

                      const parsedDraftDelta =
                        isQuickOpen && /^[+-]?\d+$/.test(quickAdjustDraft.deltaInput.trim())
                          ? Number.parseInt(quickAdjustDraft.deltaInput.trim(), 10)
                          : 0;
                      const draftNewQty = Math.min(
                        1000000,
                        Math.max(0, product.stockQty + parsedDraftDelta),
                      );
                      const draftActualDelta = draftNewQty - product.stockQty;

                      return (
                        <React.Fragment key={product.id}>
                          <tr className="hover:bg-[#171B23]/60 transition-colors">
                            <td className="py-3 px-4 font-mono text-xs text-[#94A3B8] whitespace-nowrap">
                              <div>{product.sku}</div>
                              {product.barcode && (
                                <div className="text-[11px] text-[#64748B]">{product.barcode}</div>
                              )}
                              {product.vendorBarcodes && product.vendorBarcodes.length > 0 && (
                                <div className="text-[11px] text-emerald-400/90">
                                  +{product.vendorBarcodes.length} vendor alias{product.vendorBarcodes.length === 1 ? '' : 'es'}
                                </div>
                              )}
                            </td>
                            <td className="py-3 px-4">
                              <p className="font-medium text-[#F1F5F9]">{product.name}</p>
                              {(product.modifierGroups.length > 0 ||
                                product.defaultSupplierName ||
                                typeof product.costCents === 'number') && (
                                <p className="text-[11px] text-[#64748B]">
                                  {[
                                    product.defaultSupplierName || '',
                                    typeof product.costCents === 'number'
                                      ? `Cost ${formatCents(product.costCents, store.currencySymbol)}`
                                      : '',
                                    product.modifierGroups.length > 0
                                      ? product.modifierGroups.map((g) => g.name).join(' · ')
                                      : '',
                                  ]
                                    .filter(Boolean)
                                    .join(' · ')}
                                </p>
                              )}
                            </td>
                            <td className={`py-3 px-4 text-xs font-medium whitespace-nowrap ${catAccent.text}`}>
                              {product.category}
                            </td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums text-[#F1F5F9] whitespace-nowrap">
                              {formatCents(product.priceCents, store.currencySymbol)}
                            </td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                              {product.trackInventory ? (
                                <span className="text-[#F1F5F9]">{product.stockQty}</span>
                              ) : (
                                <span className="text-[#64748B]">Untracked</span>
                              )}
                            </td>
                            <td className="py-3 px-4 text-xs whitespace-nowrap">
                              {!product.active ? (
                                <span className="text-[#64748B]">Hidden</span>
                              ) : !product.trackInventory ? (
                                <span className="text-sage-400">Available</span>
                              ) : isOut ? (
                                <span className="text-red-400 font-medium">Out of Stock</span>
                              ) : isLow ? (
                                <span className="text-amber-400 font-medium">Low Stock</span>
                              ) : (
                                <span className="text-sage-400">In Stock</span>
                              )}
                            </td>
                            <td className="py-3 px-4 text-right whitespace-nowrap">
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setLabelStudioLaunch({ counts: { [product.id]: 1 } })
                                  }
                                  className="p-1.5 rounded text-[#94A3B8] hover:text-amber-300 hover:bg-[#090B0E] cursor-pointer"
                                  aria-label={`Print barcode label for ${product.name}`}
                                  title="Print barcode label"
                                >
                                  <Barcode className="w-3.5 h-3.5" />
                                </button>
                                {canManageCatalog && (
                                  <>
                                    {product.trackInventory && (
                                      <>
                                        <button
                                          type="button"
                                          onClick={() => openQuickAdjustPopover(product, -1)}
                                          disabled={!isOnline || product.stockQty === 0 || quickAdjustSaving}
                                          aria-label={`Subtract stock for ${product.name}`}
                                          className="px-2 py-1 rounded bg-[#090B0E] border border-[#242936] text-xs font-mono text-[#CBD5E1] hover:border-[#363E52] disabled:opacity-40 cursor-pointer"
                                          title="Adjust down with reason code"
                                        >
                                          -1
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => openQuickAdjustPopover(product, 1)}
                                          disabled={!isOnline || quickAdjustSaving}
                                          aria-label={`Add stock for ${product.name}`}
                                          className="px-2 py-1 rounded bg-[#090B0E] border border-[#242936] text-xs font-mono text-[#CBD5E1] hover:border-[#363E52] disabled:opacity-40 cursor-pointer"
                                          title="Adjust up with reason code"
                                        >
                                          +1
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => void handleInstantRestock10(product)}
                                          disabled={!isOnline || quickAdjustSaving}
                                          aria-label={`Restock +10 for ${product.name}`}
                                          className="px-2 py-1 rounded bg-[#090B0E] border border-[#242936] text-xs font-mono text-sage-300 hover:border-sage-500/60 disabled:opacity-40 cursor-pointer"
                                          title="Restock +10"
                                        >
                                          +10
                                        </button>
                                      </>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setEditingInitialBarcode('');
                                        setEditingProduct(product);
                                      }}
                                      className="p-1.5 rounded text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-[#090B0E] cursor-pointer"
                                      aria-label="Edit product"
                                    >
                                      <Edit2 className="w-3.5 h-3.5" />
                                    </button>
                                    {deletingId === product.id ? (
                                      <button
                                        type="button"
                                        onClick={() => handleDelete(product.id)}
                                        className="px-2 py-1 rounded bg-red-500/20 text-red-300 text-xs font-medium cursor-pointer"
                                      >
                                        Confirm
                                      </button>
                                    ) : (
                                      <button
                                        type="button"
                                        onClick={() => setDeletingId(product.id)}
                                        className="p-1.5 rounded text-[#64748B] hover:text-red-400 cursor-pointer"
                                        aria-label="Delete product"
                                      >
                                        <Trash2 className="w-3.5 h-3.5" />
                                      </button>
                                    )}
                                  </>
                                )}
                              </div>
                            </td>
                          </tr>

                          {isQuickOpen && quickAdjustDraft && (
                            <tr className="bg-[#0D1015]/90">
                              <td colSpan={7} className="px-4 py-3">
                                <div className="flex flex-wrap items-center justify-between gap-3">
                                  <div className="flex flex-wrap items-center gap-2.5 text-xs">
                                    <span className="font-medium text-[#F1F5F9]">
                                      Adjust {product.name}
                                    </span>
                                    <span className="font-mono tabular-nums text-[#94A3B8]">
                                      {product.stockQty} → {draftNewQty}
                                    </span>
                                    <input
                                      type="text"
                                      inputMode="numeric"
                                      value={quickAdjustDraft.deltaInput}
                                      onChange={(e) => {
                                        const val = e.target.value;
                                        const num = /^[+-]?\d+$/.test(val.trim())
                                          ? Number.parseInt(val.trim(), 10)
                                          : 0;
                                        setQuickAdjustDraft((prev) =>
                                          prev
                                            ? {
                                                ...prev,
                                                deltaInput: val,
                                                reasonCode:
                                                  !prev.reasonOverridden && num !== 0
                                                    ? defaultReasonForAdjustment(num, 'quick_button')
                                                    : prev.reasonCode,
                                              }
                                            : null,
                                        );
                                      }}
                                      aria-label="Quick adjustment delta"
                                      className="w-20 px-2.5 py-1.5 rounded-lg glass-inset border text-xs font-mono tabular-nums text-[#F1F5F9] focus:outline-none focus:border-amber-500"
                                    />
                                    <select
                                      value={quickAdjustDraft.reasonCode}
                                      onChange={(e) =>
                                        setQuickAdjustDraft((prev) =>
                                          prev
                                            ? {
                                                ...prev,
                                                reasonCode: e.target.value as StockAdjustmentReason,
                                                reasonOverridden: true,
                                              }
                                            : null,
                                        )
                                      }
                                      aria-label="Quick adjustment reason"
                                      className="px-2.5 py-1.5 rounded-lg glass-inset border text-xs text-[#F1F5F9] focus:outline-none focus:border-amber-500"
                                    >
                                      {STOCK_ADJUSTMENT_REASON_OPTIONS.map((opt) => (
                                        <option key={opt.value} value={opt.value}>
                                          {opt.label}
                                        </option>
                                      ))}
                                    </select>
                                    <input
                                      type="text"
                                      value={quickAdjustDraft.note}
                                      onChange={(e) =>
                                        setQuickAdjustDraft((prev) =>
                                          prev ? { ...prev, note: e.target.value } : null,
                                        )
                                      }
                                      maxLength={SCHEMA_LIMITS.ADJUSTMENT_NOTE_MAX}
                                      placeholder="Optional note (e.g. Chipped rim)..."
                                      aria-label="Quick adjustment note"
                                      className="w-56 px-2.5 py-1.5 rounded-lg glass-inset border text-xs text-[#F1F5F9] focus:outline-none focus:border-amber-500"
                                    />
                                  </div>

                                  <div className="flex items-center gap-2">
                                    <button
                                      type="button"
                                      onClick={() => setQuickAdjustDraft(null)}
                                      disabled={quickAdjustSaving}
                                      className="px-3 py-1.5 rounded-lg glass-surface border text-xs font-medium text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer whitespace-nowrap"
                                    >
                                      Cancel
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => void handleCommitQuickAdjust(product)}
                                      disabled={
                                        !isOnline || draftActualDelta === 0 || quickAdjustSaving
                                      }
                                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-slate-950 font-semibold text-xs cursor-pointer whitespace-nowrap"
                                    >
                                      <Check className="w-3.5 h-3.5" />
                                      {quickAdjustSaving ? 'Saving...' : 'Apply Adjustment'}
                                    </button>
                                  </div>
                                </div>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {canManageCatalog && editingProduct !== undefined && (
        <ProductEditorModal
          storeId={store.id}
          currencySymbol={store.currencySymbol}
          defaultLowStock={store.lowStockDefault}
          product={editingProduct}
          existingProducts={products}
          suppliers={suppliers}
          initialBarcode={editingInitialBarcode}
          staffUid={resolvedStaffUid}
          staffName={resolvedStaffName}
          quickPrintPrefs={quickPrintPrefs}
          onChangeQuickPrintPrefs={updateQuickPrintPrefs}
          onSaved={(saved) => {
            setRecentlySavedProduct(saved);
            setEditingInitialBarcode('');
            setLogRefreshNonce((n) => n + 1);
          }}
          onSaveAndPrint={(saved) => {
            const labelQty = computeQuickPrintLabelCount(saved, quickPrintPrefs.copyMode);
            setRecentlySavedProduct(saved);
            setEditingInitialBarcode('');
            setLogRefreshNonce((n) => n + 1);
            setEditingProduct(undefined);
            setBannerNotice(
              `Saved ${saved.name} · Opened thermal labels (${labelQty} sticker${labelQty === 1 ? '' : 's'}).`,
            );
            setLabelStudioLaunch({
              counts: { [saved.id]: labelQty },
              initialLayoutOverride: 'thermal',
            });
          }}
          onClose={() => {
            setEditingInitialBarcode('');
            setEditingProduct(undefined);
          }}
        />
      )}

      {canManageCatalog && showBulkImport && (
        <BulkImportModal
          storeId={store.id}
          currencySymbol={store.currencySymbol}
          defaultLowStock={store.lowStockDefault}
          existingProducts={products}
          isOnline={isOnline}
          onCompleted={(result) => {
            const failedCount = result.failedRows?.length ?? 0;
            if (failedCount > 0) {
              setBannerNotice(
                `Bulk import partial: ${result.createdCount} created, ${result.updatedCount} updated, ${result.skippedCount} skipped, ${failedCount} failed.`,
              );
            } else {
              setBannerNotice(
                `Bulk import complete: ${result.createdCount} created, ${result.updatedCount} updated, ${result.skippedCount} skipped.`,
              );
            }
          }}
          onClose={() => setShowBulkImport(false)}
        />
      )}

      {showScanSimulator && (
        <BarcodeScanSimulatorModal
          store={store}
          products={effectiveProductsForLabels}
          canManageCatalog={canManageCatalog}
          copyMode={quickPrintPrefs.copyMode}
          onChangeCopyMode={(copyMode) =>
            updateQuickPrintPrefs({
              ...quickPrintPrefs,
              copyMode,
            })
          }
          onLaunchThermalPrint={(matchedProduct, labelQty) => {
            setShowScanSimulator(false);
            setBannerNotice(
              `Scan matched ${matchedProduct.name} · Opened thermal labels (${labelQty} sticker${labelQty === 1 ? '' : 's'}).`,
            );
            setLabelStudioLaunch({
              counts: { [matchedProduct.id]: labelQty },
              initialLayoutOverride: 'thermal',
            });
          }}
          onEditProduct={(matchedProduct) => {
            setShowScanSimulator(false);
            setEditingInitialBarcode('');
            setEditingProduct(matchedProduct);
          }}
          onCreateProductWithBarcode={(barcode) => {
            setShowScanSimulator(false);
            setEditingInitialBarcode(barcode);
            setEditingProduct(null);
          }}
          onLocateInCatalog={(query) => {
            setShowScanSimulator(false);
            setFilter('all');
            setSearch(query);
          }}
          onClose={() => setShowScanSimulator(false)}
        />
      )}

      {labelStudioLaunch !== null && (
        <BarcodeLabelModal
          store={store}
          products={effectiveProductsForLabels}
          initialSelectedCounts={labelStudioLaunch.counts}
          initialLayoutOverride={labelStudioLaunch.initialLayoutOverride}
          canCustomizePricing={canManageCatalog}
          onClose={() => {
            setLabelStudioLaunch(null);
            setRecentlySavedProduct(null);
          }}
        />
      )}
    </div>
  );
}
