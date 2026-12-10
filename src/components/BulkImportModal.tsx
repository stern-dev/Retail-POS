import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Loader2,
  MinusCircle,
  PlusCircle,
  RefreshCw,
  Upload,
  X,
} from 'lucide-react';
import { Product } from '../types/pos';
import { formatCents } from '../lib/format';
import {
  autoMapHeaders,
  buildImportPreview,
  CatalogImportField,
  ColumnMapping,
  computeImportRowDiffs,
  deriveBulkImportSteps,
  detectPriceInputMode,
  DuplicateSkuPolicy,
  exportCatalogToCsvString,
  exportCatalogToXlsxBytes,
  exportImportErrorReportCsv,
  FailedCatalogImportRow,
  IMPORT_FIELD_META,
  ImportPreviewRow,
  parseCatalogWorkbook,
  ParsedWorkbook,
  PriceInputMode,
} from '../lib/catalogImport';
import { BulkCatalogImportResult, importCatalogBatch } from '../services/posService';
import { BulkImportStepper } from './BulkImportStepper';

interface BulkImportModalProps {
  storeId: string;
  currencySymbol: string;
  defaultLowStock: number;
  existingProducts: Product[];
  isOnline: boolean;
  onCompleted?: (result: BulkCatalogImportResult) => void;
  onClose: () => void;
}

type PreviewFilter = 'all' | 'create' | 'update' | 'skip' | 'error';

const OPERATION_BADGE_CONFIG: Record<
  ImportPreviewRow['action'],
  {
    label: string;
    sublabel?: string;
    badgeClass: string;
    iconClass: string;
    sublabelClass?: string;
  }
> = {
  create: {
    label: 'Create',
    sublabel: 'New SKU',
    badgeClass: 'bg-sage-500/15 border-sage-400/45 text-sage-300',
    iconClass: 'text-sage-400',
    sublabelClass: 'text-sage-300/80',
  },
  update: {
    label: 'Update',
    sublabel: 'Existing SKU',
    badgeClass: 'bg-amber-500/15 border-amber-400/45 text-amber-300',
    iconClass: 'text-amber-400',
    sublabelClass: 'text-amber-300/80',
  },
  skip: {
    label: 'Skip',
    badgeClass: 'bg-white/[0.05] border-[#242936] text-[#CBD5E1]',
    iconClass: 'text-[#94A3B8]',
  },
  error: {
    label: 'Error',
    badgeClass: 'bg-red-500/15 border-red-400/45 text-red-300',
    iconClass: 'text-red-400',
  },
};

function ImportOperationBadge({
  action,
  showSublabel = false,
}: {
  action: ImportPreviewRow['action'];
  showSublabel?: boolean;
}) {
  const cfg = OPERATION_BADGE_CONFIG[action];
  const Icon =
    action === 'create'
      ? PlusCircle
      : action === 'update'
        ? RefreshCw
        : action === 'skip'
          ? MinusCircle
          : AlertTriangle;

  return (
    <div className="inline-flex flex-col items-start">
      <span
        data-operation-badge={action}
        className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md border text-[11px] font-semibold whitespace-nowrap ${cfg.badgeClass}`}
      >
        <Icon className={`w-3 h-3 shrink-0 ${cfg.iconClass}`} aria-hidden="true" />
        <span>{cfg.label}</span>
      </span>
      {showSublabel && cfg.sublabel && (
        <div className={`text-[10px] mt-0.5 pl-0.5 ${cfg.sublabelClass}`}>{cfg.sublabel}</div>
      )}
    </div>
  );
}

function triggerFileDownload(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

export function BulkImportModal({
  storeId,
  currencySymbol,
  defaultLowStock,
  existingProducts,
  isOnline,
  onCompleted,
  onClose,
}: BulkImportModalProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [fileName, setFileName] = useState<string>('');
  const [workbook, setWorkbook] = useState<ParsedWorkbook | null>(null);
  const [activeSheetName, setActiveSheetName] = useState<string>('');
  const [mapping, setMapping] = useState<ColumnMapping>({
    sku: null,
    name: null,
    category: null,
    price: null,
    stockQty: null,
    lowStockThreshold: null,
    barcode: null,
    trackInventory: null,
    active: null,
  });
  const [duplicatePolicy, setDuplicatePolicy] = useState<DuplicateSkuPolicy>('update');
  const [priceMode, setPriceMode] = useState<PriceInputMode>('decimal');
  const [skipInvalidRows, setSkipInvalidRows] = useState(false);
  const [previewFilter, setPreviewFilter] = useState<PreviewFilter>('all');
  const [confirmDialogOpen, setConfirmDialogOpen] = useState(false);
  const [parseError, setParseError] = useState<string | null>(null);
  const [parsing, setParsing] = useState(false);
  const [parseStage, setParseStage] = useState<'reading' | 'parsing' | null>(null);
  const [importing, setImporting] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [uploadFailures, setUploadFailures] = useState<FailedCatalogImportRow[]>([]);
  const [toast, setToast] = useState<{
    tone: 'info' | 'success' | 'error';
    message: string;
    detail?: string;
  } | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  useEffect(() => {
    if (!toast || parsing || importing || toast.tone === 'error') return;
    const timer = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(timer);
  }, [toast, parsing, importing]);

  const activeTable = useMemo(() => {
    if (!workbook || !activeSheetName) return null;
    return workbook.sheets[activeSheetName] || null;
  }, [workbook, activeSheetName]);

  const loadSheetState = (wb: ParsedWorkbook, sheetName: string, sourceName = fileName) => {
    const table = wb.sheets[sheetName];
    setActiveSheetName(sheetName);
    setPreviewFilter('all');
    setConfirmDialogOpen(false);
    setUploadFailures([]);
    if (!table || table.headers.length === 0) {
      const msg = 'The selected sheet does not contain any header or product rows.';
      setParseError(msg);
      setToast({ tone: 'error', message: 'No product rows found', detail: msg });
      return;
    }
    const auto = autoMapHeaders(table.headers);
    setMapping(auto);
    setPriceMode(detectPriceInputMode(table.headers, auto.price));
    setSkipInvalidRows(false);
    setParseError(null);
    const mappedCount = Object.values(auto).filter((val) => val !== null).length;
    setToast({
      tone: 'success',
      message: `Loaded ${table.rows.length} row${table.rows.length === 1 ? '' : 's'} from ${sourceName || sheetName}`,
      detail: `${mappedCount} field${mappedCount === 1 ? '' : 's'} auto-mapped`,
    });
  };

  const handleFile = async (file: File) => {
    setParseError(null);
    setSubmitError(null);
    setUploadFailures([]);
    setConfirmDialogOpen(false);
    setParsing(true);
    setParseStage('reading');
    setToast({
      tone: 'info',
      message: `Parsing ${file.name}...`,
      detail: 'Reading spreadsheet file',
    });

    try {
      const buffer = await file.arrayBuffer();
      setParseStage('parsing');
      setToast({
        tone: 'info',
        message: `Parsing ${file.name}...`,
        detail: 'Extracting rows & auto-mapping columns',
      });
      await new Promise((resolve) => setTimeout(resolve, 0));

      const parsed = parseCatalogWorkbook(buffer);
      if (parsed.sheetNames.length === 0) {
        const msg = 'No readable worksheets were found in this file.';
        setParseError(msg);
        setToast({ tone: 'error', message: 'Spreadsheet parse failed', detail: msg });
        return;
      }
      setFileName(file.name);
      setWorkbook(parsed);
      loadSheetState(parsed, parsed.sheetNames[0], file.name);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to parse spreadsheet file.';
      setParseError(msg);
      setToast({ tone: 'error', message: 'Spreadsheet parse failed', detail: msg });
    } finally {
      setParsing(false);
      setParseStage(null);
    }
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      void handleFile(file);
    }
    e.target.value = '';
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) {
      void handleFile(file);
    }
  };

  const preview = useMemo(() => {
    if (!activeTable) return null;
    return buildImportPreview({
      rows: activeTable.rows,
      mapping,
      existingProducts,
      duplicatePolicy,
      priceMode,
      defaultLowStock,
    });
  }, [activeTable, mapping, existingProducts, duplicatePolicy, priceMode, defaultLowStock]);

  const rowDiffMap = useMemo(() => {
    const map = new Map<number, ReturnType<typeof computeImportRowDiffs>>();
    if (!preview) return map;
    for (const row of preview.rows) {
      if (row.action === 'update') {
        map.set(row.rowNumber, computeImportRowDiffs(row, currencySymbol));
      }
    }
    return map;
  }, [preview, currencySymbol]);

  const filteredPreviewRows = useMemo(() => {
    if (!preview) return [];
    if (previewFilter === 'all') return preview.rows;
    return preview.rows.filter((r) => r.action === previewFilter);
  }, [preview, previewFilter]);

  const updatePreviewHighlights = useMemo(() => {
    if (!preview) return [];
    return preview.rows
      .filter((r) => r.action === 'update')
      .slice(0, 5)
      .map((r) => ({
        rowNumber: r.rowNumber,
        sku: r.data.sku,
        name: r.data.name,
        diffs: rowDiffMap.get(r.rowNumber) ?? [],
      }));
  }, [preview, rowDiffMap]);

  const failedRowSet = useMemo(() => {
    return new Set(uploadFailures.map((f) => f.rowNumber));
  }, [uploadFailures]);

  const actionableCount = preview ? preview.createCount + preview.updateCount : 0;
  const requiredFieldsMapped = useMemo(
    () => IMPORT_FIELD_META.filter((field) => field.required).every((field) => mapping[field.key] !== null),
    [mapping],
  );
  const hasValidTable = Boolean(workbook && activeTable && activeTable.headers.length > 0);
  const blockingErrorCount = preview ? (skipInvalidRows ? 0 : preview.errorCount) : 0;

  const steps = useMemo(
    () =>
      deriveBulkImportSteps({
        parsing,
        parseError,
        hasWorkbook: hasValidTable,
        requiredFieldsMapped,
        hasActionableRows: actionableCount > 0,
        blockingErrorCount,
        confirmDialogOpen,
        importing,
        uploadFailuresCount: uploadFailures.length,
        submitError,
        progress,
      }),
    [
      parsing,
      parseError,
      hasValidTable,
      requiredFieldsMapped,
      actionableCount,
      blockingErrorCount,
      confirmDialogOpen,
      importing,
      uploadFailures.length,
      submitError,
      progress,
    ],
  );

  const canCommit =
    Boolean(preview) &&
    isOnline &&
    !parsing &&
    !importing &&
    actionableCount > 0 &&
    (preview!.errorCount === 0 || skipInvalidRows);

  const handleDownloadCsvTemplate = () => {
    const csv = exportCatalogToCsvString([]);
    triggerFileDownload(
      new Blob([csv], { type: 'text/csv;charset=utf-8' }),
      'counterline-catalog-template.csv',
    );
  };

  const handleExportCurrentXlsx = () => {
    const bytes = exportCatalogToXlsxBytes(existingProducts);
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    triggerFileDownload(
      new Blob([copy.buffer], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      }),
      existingProducts.length > 0 ? 'counterline-catalog.xlsx' : 'counterline-catalog-template.xlsx',
    );
  };

  const handleDownloadErrorReport = () => {
    if (uploadFailures.length === 0) return;
    const csv = exportImportErrorReportCsv(uploadFailures);
    triggerFileDownload(
      new Blob([csv], { type: 'text/csv;charset=utf-8' }),
      'counterline-import-error-report.csv',
    );
  };

  const handleFieldMapChange = (field: CatalogImportField, rawVal: string) => {
    const nextIdx = rawVal === '' ? null : Number.parseInt(rawVal, 10);
    setMapping((prev) => ({
      ...prev,
      [field]: Number.isNaN(nextIdx as number) ? null : nextIdx,
    }));
  };

  const executeCommit = async () => {
    if (!preview || !canCommit) return;
    setConfirmDialogOpen(false);
    setImporting(true);
    setSubmitError(null);
    setUploadFailures([]);
    setProgress({ done: 0, total: actionableCount });
    setToast({
      tone: 'info',
      message: `Uploading ${actionableCount} product${actionableCount === 1 ? '' : 's'} to Firestore...`,
      detail: `0 / ${actionableCount} processed (0%)`,
    });
    try {
      const result = await importCatalogBatch(storeId, preview.rows, (done, total) => {
        setProgress({ done, total });
        const pct = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 100;
        setToast({
          tone: 'info',
          message: `Uploading ${total} product${total === 1 ? '' : 's'} to Firestore...`,
          detail: `${done} / ${total} processed (${pct}%)`,
        });
      });

      const failed = result.failedRows ?? [];
      if (failed.length === 0) {
        onCompleted?.(result);
        onClose();
        return;
      }

      const succeeded = result.createdCount + result.updatedCount;
      setUploadFailures(failed);
      if (succeeded > 0) {
        onCompleted?.(result);
      }
      const summaryMsg =
        succeeded > 0
          ? `Uploaded ${succeeded} product${succeeded === 1 ? '' : 's'}; ${failed.length} failed`
          : `Upload failed for ${failed.length} row${failed.length === 1 ? '' : 's'}`;
      setSubmitError(
        `${summaryMsg}. Download the error report CSV to review and fix failed rows.`,
      );
      setToast({
        tone: 'error',
        message: summaryMsg,
        detail: `${failed[0]?.sku || 'Row ' + failed[0]?.rowNumber}: ${failed[0]?.error}`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to import catalog rows.';
      const fallbackFailures: FailedCatalogImportRow[] = preview.rows
        .filter((r) => r.action === 'create' || r.action === 'update')
        .map((r) => ({
          rowNumber: r.rowNumber,
          action: r.action === 'update' ? 'update' : 'create',
          sku: r.data.sku,
          barcode: r.data.barcode,
          name: r.data.name,
          category: r.data.category,
          priceCents: r.data.priceCents,
          stockQty: r.data.stockQty,
          lowStockThreshold: r.data.lowStockThreshold,
          trackInventory: r.data.trackInventory,
          active: r.data.active,
          error: msg,
        }));
      setUploadFailures(fallbackFailures);
      setSubmitError(msg);
      setToast({
        tone: 'error',
        message: 'Firestore batch upload failed',
        detail: msg,
      });
    } finally {
      setImporting(false);
    }
  };

  const progressStats = useMemo(() => {
    if (parsing) {
      const percent = parseStage === 'parsing' ? 72 : 32;
      return {
        active: true,
        label:
          parseStage === 'parsing'
            ? 'Parsing spreadsheet rows & auto-mapping columns...'
            : 'Reading spreadsheet file...',
        percent,
        valueNow: percent,
        valueMax: 100,
        counterText: `${percent}%`,
        ariaLabel: 'Spreadsheet file parsing progress',
      };
    }
    if (importing && progress) {
      const percent =
        progress.total > 0 ? Math.min(100, Math.round((progress.done / progress.total) * 100)) : 100;
      return {
        active: true,
        label: 'Uploading product batches to Firestore...',
        percent,
        valueNow: progress.done,
        valueMax: Math.max(1, progress.total),
        counterText: `${progress.done} / ${progress.total} (${percent}%)`,
        ariaLabel: 'Firestore batch upload progress',
      };
    }
    return null;
  }, [parsing, parseStage, importing, progress]);

  const sampleRow = activeTable?.rows[0] || [];

  return (
    <div className="fixed inset-0 z-50 glass-backdrop flex items-center justify-center p-4">
      <div className="relative w-full max-w-5xl glass-modal border rounded-xl overflow-hidden flex flex-col max-h-[92vh]">
        <div className="px-6 py-4 border-b border-white/10 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-lg glass-surface border flex items-center justify-center text-amber-400 shrink-0">
              <FileSpreadsheet className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-semibold text-[#F1F5F9]">Bulk Catalog Import</h2>
              <p className="text-xs text-[#94A3B8] truncate">
                Upload CSV or Excel (.xlsx / .xls), review Create vs Update diffs, and confirm before saving.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={importing || parsing}
            className="p-2 rounded-lg text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-white/10 cursor-pointer disabled:opacity-50"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <BulkImportStepper steps={steps} isBusy={parsing || importing} />

        <div className="p-6 space-y-5 overflow-y-auto flex-1">
          {toast && (
            <div
              role={toast.tone === 'error' ? 'alert' : 'status'}
              aria-live="polite"
              className={`px-3.5 py-2.5 rounded-xl border flex items-center justify-between gap-3 text-xs transition-opacity duration-150 ${
                toast.tone === 'error'
                  ? 'bg-red-500/12 border-red-500/35 text-red-200'
                  : toast.tone === 'success'
                    ? 'bg-sage-500/12 border-sage-500/35 text-sage-200'
                    : 'bg-amber-500/12 border-amber-500/35 text-amber-200'
              }`}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                {toast.tone === 'error' ? (
                  <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
                ) : toast.tone === 'success' ? (
                  <CheckCircle2 className="w-4 h-4 text-sage-400 shrink-0" />
                ) : (
                  <Loader2 className="w-4 h-4 text-amber-400 animate-spin shrink-0" />
                )}
                <div className="min-w-0">
                  <p className="font-medium text-[#F1F5F9] truncate">{toast.message}</p>
                  {toast.detail && (
                    <p className="text-[11px] opacity-80 font-mono tabular-nums truncate">
                      {toast.detail}
                    </p>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setToast(null)}
                aria-label="Dismiss status toast"
                className="p-1 rounded text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {progressStats && (
            <div className="p-3.5 rounded-xl glass-inset border border-white/10 space-y-2">
              <div className="flex items-center justify-between gap-3 text-xs">
                <span className="text-[#F1F5F9] font-medium">{progressStats.label}</span>
                <span className="font-mono tabular-nums text-amber-300">
                  {progressStats.counterText}
                </span>
              </div>
              <div
                role="progressbar"
                aria-label={progressStats.ariaLabel}
                aria-valuemin={0}
                aria-valuemax={progressStats.valueMax}
                aria-valuenow={progressStats.valueNow}
                className="w-full h-2 rounded-full bg-white/10 overflow-hidden"
              >
                <svg
                  className="w-full h-full block"
                  viewBox="0 0 100 4"
                  preserveAspectRatio="none"
                  aria-hidden="true"
                >
                  <rect
                    x="0"
                    y="0"
                    width={Math.max(4, progressStats.percent)}
                    height="4"
                    rx="2"
                    className={
                      parsing
                        ? 'fill-sage-400 transition-all duration-200'
                        : 'fill-amber-400 transition-all duration-200'
                    }
                  />
                </svg>
              </div>
            </div>
          )}

          {uploadFailures.length > 0 && (
            <div className="p-4 rounded-xl bg-red-500/10 border border-red-500/35 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-start gap-2.5 min-w-0">
                  <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                  <div className="space-y-0.5">
                    <p className="text-xs font-semibold text-red-200">
                      {uploadFailures.length} row{uploadFailures.length === 1 ? '' : 's'} failed to
                      upload to Firestore
                    </p>
                    <p className="text-[11px] text-red-300/80">
                      Export the failed rows with their exact error reasons to fix and re-import.
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleDownloadErrorReport}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-red-500/20 hover:bg-red-500/30 border border-red-400/40 text-xs font-semibold text-red-100 cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Download className="w-3.5 h-3.5" />
                  Download Error Report
                </button>
              </div>
              <div className="space-y-1 text-[11px] font-mono text-red-200/90 border-t border-red-500/20 pt-2">
                {uploadFailures.slice(0, 4).map((f) => (
                  <div key={`${f.rowNumber}-${f.sku}`} className="truncate">
                    Row {f.rowNumber} · {f.sku || 'No SKU'} ({f.action}) — {f.error}
                  </div>
                ))}
                {uploadFailures.length > 4 && (
                  <div className="text-red-300/75">
                    + {uploadFailures.length - 4} more failed row(s) included in CSV report
                  </div>
                )}
              </div>
            </div>
          )}

          {!isOnline && (
            <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/30 text-xs text-amber-300 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>Offline mode active. Reconnect to commit bulk catalog imports to your store.</span>
            </div>
          )}

          {(parseError || (submitError && uploadFailures.length === 0)) && (
            <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-xs text-red-300">
              {parseError || submitError}
            </div>
          )}

          {/* Upload & Template Controls */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDrop}
            className={`p-5 rounded-xl border transition-colors flex flex-col md:flex-row items-start md:items-center justify-between gap-4 ${
              isDragging
                ? 'border-amber-500/80 bg-amber-500/10'
                : 'glass-inset border-white/10'
            }`}
          >
            <div className="space-y-1">
              <p className="text-sm font-medium text-[#F1F5F9]">
                {fileName ? `Loaded: ${fileName}` : 'Drop a CSV or Excel spreadsheet here'}
              </p>
              <p className="text-xs text-[#94A3B8]">
                {activeTable
                  ? `${activeTable.rows.length} rows detected across ${activeTable.headers.length} columns`
                  : 'Supports .csv, .xlsx, and .xls files up to thousands of SKUs.'}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleDownloadCsvTemplate}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg glass-surface border text-xs font-medium text-[#CBD5E1] hover:text-[#F1F5F9] hover:border-white/25 cursor-pointer whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                CSV Template
              </button>
              <button
                type="button"
                onClick={handleExportCurrentXlsx}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg glass-surface border text-xs font-medium text-[#CBD5E1] hover:text-[#F1F5F9] hover:border-white/25 cursor-pointer whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                {existingProducts.length > 0 ? 'Export Catalog (.xlsx)' : 'Excel Template'}
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".csv,.xlsx,.xls,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel"
                onChange={handleInputChange}
                className="hidden"
                aria-label="Upload CSV or Excel file"
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={parsing || importing}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-semibold text-xs cursor-pointer whitespace-nowrap"
              >
                <Upload className="w-3.5 h-3.5" />
                {parsing ? 'Parsing...' : fileName ? 'Replace File' : 'Choose File'}
              </button>
            </div>
          </div>

          {workbook && activeTable && activeTable.headers.length > 0 && (
            <>
              {/* Workbook Sheet, Existing SKU Policy & Price Format Controls */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-1">
                {workbook.sheetNames.length > 1 && (
                  <div>
                    <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">
                      Worksheet
                    </label>
                    <select
                      value={activeSheetName}
                      onChange={(e) => loadSheetState(workbook, e.target.value)}
                      className="w-full px-3 py-2 rounded-lg glass-inset border text-xs text-[#F1F5F9] focus:outline-none focus:border-amber-500"
                    >
                      {workbook.sheetNames.map((name) => (
                        <option key={name} value={name}>
                          {name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                <div className={workbook.sheetNames.length > 1 ? '' : 'md:col-span-2'}>
                  <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">
                    Duplicate SKU Handling
                  </label>
                  <div className="inline-flex items-center gap-1 p-1 rounded-lg glass-inset border">
                    <button
                      type="button"
                      onClick={() => setDuplicatePolicy('update')}
                      className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                        duplicatePolicy === 'update'
                          ? 'bg-[#242936] text-amber-300'
                          : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                      }`}
                    >
                      Update Existing SKUs
                    </button>
                    <button
                      type="button"
                      onClick={() => setDuplicatePolicy('skip')}
                      className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                        duplicatePolicy === 'skip'
                          ? 'bg-[#242936] text-sage-300'
                          : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                      }`}
                    >
                      Skip Existing SKUs
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">
                    Price Column Format
                  </label>
                  <div className="inline-flex items-center gap-1 p-1 rounded-lg glass-inset border">
                    <button
                      type="button"
                      onClick={() => setPriceMode('decimal')}
                      className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                        priceMode === 'decimal'
                          ? 'bg-[#242936] text-[#F1F5F9]'
                          : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                      }`}
                    >
                      Decimal ({currencySymbol}19.99)
                    </button>
                    <button
                      type="button"
                      onClick={() => setPriceMode('cents')}
                      className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                        priceMode === 'cents'
                          ? 'bg-[#242936] text-[#F1F5F9]'
                          : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                      }`}
                    >
                      Cents (1999)
                    </button>
                  </div>
                </div>
              </div>

              {/* Interactive Column Mapper */}
              <div className="border-t border-white/10 pt-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold text-[#F1F5F9]">Column Mapping</h3>
                  <span
                    className={`text-[11px] ${
                      requiredFieldsMapped ? 'text-[#94A3B8]' : 'text-amber-300 font-medium'
                    }`}
                  >
                    {requiredFieldsMapped
                      ? 'Match spreadsheet headers to catalog fields'
                      : 'Map required fields marked * to validate preview'}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  {IMPORT_FIELD_META.map((field) => {
                    const selectedIdx = mapping[field.key];
                    const sampleVal =
                      selectedIdx !== null && selectedIdx < sampleRow.length
                        ? sampleRow[selectedIdx]
                        : '';
                    return (
                      <div key={field.key} className="space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <label
                            htmlFor={`map-${field.key}`}
                            className="font-medium text-[#CBD5E1]"
                          >
                            {field.label}
                            {field.required && <span className="text-amber-400 ml-0.5">*</span>}
                          </label>
                          <span className="text-[11px] text-[#64748B] truncate max-w-[120px]">
                            {sampleVal ? `e.g. "${sampleVal}"` : field.hint}
                          </span>
                        </div>
                        <select
                          id={`map-${field.key}`}
                          value={selectedIdx === null ? '' : String(selectedIdx)}
                          onChange={(e) => handleFieldMapChange(field.key, e.target.value)}
                          className="w-full px-3 py-1.5 rounded-lg glass-inset border text-xs text-[#F1F5F9] focus:outline-none focus:border-amber-500"
                        >
                          <option value="">-- Unmapped --</option>
                          {activeTable.headers.map((header, idx) => (
                            <option key={`${header}-${idx}`} value={String(idx)}>
                              {header}
                            </option>
                          ))}
                        </select>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Summary Preview Table with Intent Highlighting & Current -> New Diffs */}
              {preview && (
                <div className="border-t border-white/10 pt-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="space-y-0.5">
                      <h3 className="text-xs font-semibold text-[#F1F5F9]">Summary Preview</h3>
                      <p className="text-[11px] text-[#94A3B8] font-mono tabular-nums">
                        <span className="text-sage-400">{preview.createCount} new</span>
                        <span className="mx-1.5 text-[#64748B]">·</span>
                        <span className="text-amber-400">{preview.updateCount} updates</span>
                        <span className="mx-1.5 text-[#64748B]">·</span>
                        <span>{preview.skipCount} skipped</span>
                        {preview.errorCount > 0 && (
                          <>
                            <span className="mx-1.5 text-[#64748B]">·</span>
                            <span className="text-red-400">{preview.errorCount} validation errors</span>
                          </>
                        )}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-3">
                      {preview.errorCount > 0 && actionableCount > 0 && (
                        <label className="inline-flex items-center gap-2 text-xs text-amber-300 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={skipInvalidRows}
                            onChange={(e) => setSkipInvalidRows(e.target.checked)}
                            className="accent-amber-500"
                          />
                          Skip {preview.errorCount} invalid row{preview.errorCount === 1 ? '' : 's'}
                        </label>
                      )}

                      <div
                        role="tablist"
                        aria-label="Preview row filter"
                        className="inline-flex items-center gap-1 p-1 rounded-lg glass-inset border"
                      >
                        {(
                          [
                            { id: 'all', label: `All (${preview.totalRows})` },
                            { id: 'create', label: `Create (${preview.createCount})` },
                            { id: 'update', label: `Update (${preview.updateCount})` },
                            { id: 'skip', label: `Skip (${preview.skipCount})` },
                            ...(preview.errorCount > 0
                              ? [{ id: 'error' as const, label: `Errors (${preview.errorCount})` }]
                              : []),
                          ] as Array<{ id: PreviewFilter; label: string }>
                        ).map((tab) => (
                          <button
                            key={tab.id}
                            type="button"
                            role="tab"
                            aria-selected={previewFilter === tab.id}
                            onClick={() => setPreviewFilter(tab.id)}
                            className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                              previewFilter === tab.id
                                ? 'bg-[#242936] text-[#F1F5F9]'
                                : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                            }`}
                          >
                            {tab.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div className="glass-inset border rounded-xl overflow-hidden">
                    <div className="overflow-x-auto max-h-72 overflow-y-auto">
                      <table className="w-full text-left border-collapse">
                        <thead className="sticky top-0 bg-[#0D1015] border-b border-white/[0.08] text-[11px] font-medium text-[#94A3B8]">
                          <tr>
                            <th className="py-2.5 px-3">Row</th>
                            <th className="py-2.5 px-3">Intent</th>
                            <th className="py-2.5 px-3">SKU</th>
                            <th className="py-2.5 px-3">Title</th>
                            <th className="py-2.5 px-3">Category</th>
                            <th className="py-2.5 px-3 text-right">Price</th>
                            <th className="py-2.5 px-3 text-right">Stock</th>
                            <th className="py-2.5 px-3">Changes / Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#242936] text-xs">
                          {filteredPreviewRows.length === 0 ? (
                            <tr>
                              <td colSpan={8} className="py-8 text-center text-xs text-[#64748B]">
                                No rows match the selected preview filter.
                              </td>
                            </tr>
                          ) : (
                            filteredPreviewRows.slice(0, 100).map((row) => {
                              const existing = row.existingProduct;
                              const diffs = rowDiffMap.get(row.rowNumber) ?? [];
                              const failedUpload = failedRowSet.has(row.rowNumber);
                              const rowSurfaceClass = failedUpload
                                ? 'bg-red-500/[0.10] hover:bg-red-500/[0.14]'
                                : row.action === 'update'
                                  ? 'bg-amber-500/[0.06] hover:bg-amber-500/[0.10]'
                                  : row.action === 'create'
                                    ? 'bg-sage-500/[0.05] hover:bg-sage-500/[0.09]'
                                    : row.action === 'error'
                                      ? 'bg-red-500/[0.06]'
                                      : 'opacity-70 hover:bg-white/[0.02]';

                              const titleChanged =
                                row.action === 'update' &&
                                existing &&
                                existing.name !== row.data.name;
                              const categoryChanged =
                                row.action === 'update' &&
                                existing &&
                                existing.category !== row.data.category;
                              const priceChanged =
                                row.action === 'update' &&
                                existing &&
                                existing.priceCents !== row.data.priceCents;
                              const stockChanged =
                                row.action === 'update' &&
                                existing &&
                                (existing.stockQty !== row.data.stockQty ||
                                  existing.trackInventory !== row.data.trackInventory);

                              return (
                                <tr
                                  key={row.rowNumber}
                                  data-import-action={row.action}
                                  className={`transition-colors ${rowSurfaceClass}`}
                                >
                                  <td className="py-2.5 px-3 font-mono tabular-nums text-[#64748B]">
                                    {row.rowNumber}
                                  </td>
                                  <td className="py-2.5 px-3 whitespace-nowrap">
                                    <ImportOperationBadge action={row.action} showSublabel />
                                  </td>
                                  <td className="py-2.5 px-3 font-mono text-[#CBD5E1] whitespace-nowrap">
                                    {row.data.sku || '—'}
                                  </td>
                                  <td className="py-2.5 px-3 max-w-[220px]">
                                    {titleChanged && existing ? (
                                      <div className="space-y-0.5">
                                        <div className="text-[11px] text-[#64748B] line-through truncate">
                                          {existing.name}
                                        </div>
                                        <div className="text-amber-300 font-medium truncate">
                                          {row.data.name}
                                        </div>
                                      </div>
                                    ) : (
                                      <span className="text-[#F1F5F9] block truncate">
                                        {row.data.name || '—'}
                                      </span>
                                    )}
                                  </td>
                                  <td className="py-2.5 px-3 whitespace-nowrap">
                                    {categoryChanged && existing ? (
                                      <div className="space-y-0.5">
                                        <div className="text-[11px] text-[#64748B] line-through">
                                          {existing.category}
                                        </div>
                                        <div className="text-amber-300 font-medium">
                                          {row.data.category}
                                        </div>
                                      </div>
                                    ) : (
                                      <span className="text-[#94A3B8]">{row.data.category}</span>
                                    )}
                                  </td>
                                  <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                                    {priceChanged && existing ? (
                                      <div className="space-y-0.5">
                                        <div className="text-[11px] text-[#64748B] line-through">
                                          {formatCents(existing.priceCents, currencySymbol)}
                                        </div>
                                        <div className="text-amber-300 font-semibold">
                                          {formatCents(row.data.priceCents, currencySymbol)}
                                        </div>
                                      </div>
                                    ) : (
                                      <span className="text-[#F1F5F9]">
                                        {formatCents(row.data.priceCents, currencySymbol)}
                                      </span>
                                    )}
                                  </td>
                                  <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                                    {stockChanged && existing ? (
                                      <div className="space-y-0.5">
                                        <div className="text-[11px] text-[#64748B] line-through">
                                          {existing.trackInventory
                                            ? existing.stockQty
                                            : 'Untracked'}
                                        </div>
                                        <div className="text-amber-300 font-semibold">
                                          {row.data.trackInventory
                                            ? row.data.stockQty
                                            : 'Untracked'}
                                        </div>
                                      </div>
                                    ) : (
                                      <span className="text-[#CBD5E1]">
                                        {row.data.trackInventory ? row.data.stockQty : 'Untracked'}
                                      </span>
                                    )}
                                  </td>
                                  <td className="py-2.5 px-3 text-[11px]">
                                    {failedUpload ? (
                                      <span className="text-red-300 font-medium">
                                        Upload failed (see error report)
                                      </span>
                                    ) : row.errors.length > 0 ? (
                                      <span className="text-red-300">{row.errors.join(' · ')}</span>
                                    ) : row.action === 'skip' ? (
                                      <span className="text-[#64748B]">Existing SKU skipped</span>
                                    ) : row.action === 'update' ? (
                                      diffs.length > 0 ? (
                                        <div className="space-y-0.5 text-amber-200/90 font-mono tabular-nums">
                                          {diffs.map((d) => (
                                            <div key={d.field} className="truncate max-w-[240px]">
                                              <span className="text-[#94A3B8]">{d.label}: </span>
                                              <span className="text-[#64748B] line-through">
                                                {d.beforeText}
                                              </span>
                                              <span className="mx-1 text-[#64748B]">→</span>
                                              <span className="text-amber-300">{d.afterText}</span>
                                            </div>
                                          ))}
                                        </div>
                                      ) : (
                                        <span className="text-[#94A3B8]">No field changes</span>
                                      )
                                    ) : (
                                      <span className="text-sage-400 inline-flex items-center gap-1">
                                        <CheckCircle2 className="w-3 h-3" />
                                        Ready to create
                                      </span>
                                    )}
                                  </td>
                                </tr>
                              );
                            })
                          )}
                        </tbody>
                      </table>
                    </div>
                    {filteredPreviewRows.length > 100 && (
                      <div className="px-3 py-2 border-t border-white/[0.06] text-[11px] text-[#64748B]">
                        Showing first 100 of {filteredPreviewRows.length} rows. All valid rows will
                        be imported.
                      </div>
                    )}
                  </div>
                </div>
              )}
            </>
          )}
        </div>

        <div className="px-6 py-4 border-t border-white/10 glass-inset flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-[#94A3B8]">
            {importing && progress
              ? `Saving products (${progress.done} / ${progress.total})...`
              : preview
                ? `${actionableCount} product${actionableCount === 1 ? '' : 's'} queued (${preview.createCount} create · ${preview.updateCount} update)`
                : 'Upload a CSV or Excel workbook to preview rows'}
          </div>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onClose}
              disabled={importing || parsing}
              className="px-4 py-2 rounded-lg glass-surface border text-xs font-medium text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={() => setConfirmDialogOpen(true)}
              disabled={!canCommit}
              className="px-5 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-slate-950 font-semibold text-xs cursor-pointer whitespace-nowrap"
            >
              {importing
                ? 'Importing...'
                : actionableCount > 0
                  ? `Import ${actionableCount} Product${actionableCount === 1 ? '' : 's'}`
                  : 'Import Products'}
            </button>
          </div>
        </div>

        {/* Pre-Commit Confirmation Dialog */}
        {confirmDialogOpen && preview && (
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="confirm-bulk-import-title"
            className="absolute inset-0 z-20 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4"
          >
            <div className="w-full max-w-lg glass-modal border border-white/15 rounded-xl p-6 space-y-5 shadow-2xl">
              <div className="space-y-1">
                <p className="text-[11px] font-mono text-amber-300">
                  Step 4 of 5 · Confirm &amp; Import
                </p>
                <h3 id="confirm-bulk-import-title" className="text-base font-semibold text-[#F1F5F9]">
                  Confirm Catalog Import
                </h3>
                <p className="text-xs text-[#94A3B8]">
                  Review the summary of catalog changes before writing to Firestore.
                </p>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div className="p-3 rounded-lg glass-inset border border-sage-500/30 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <ImportOperationBadge action="create" />
                  </div>
                  <p className="text-[11px] text-[#94A3B8]">Create New</p>
                  <p className="text-lg font-mono font-semibold tabular-nums text-sage-400">
                    {preview.createCount}
                  </p>
                </div>
                <div className="p-3 rounded-lg glass-inset border border-amber-500/30 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <ImportOperationBadge action="update" />
                  </div>
                  <p className="text-[11px] text-[#94A3B8]">Update Existing</p>
                  <p className="text-lg font-mono font-semibold tabular-nums text-amber-400">
                    {preview.updateCount}
                  </p>
                </div>
                <div className="p-3 rounded-lg glass-inset border border-white/10 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <ImportOperationBadge action="skip" />
                  </div>
                  <p className="text-[11px] text-[#94A3B8]">Skipped</p>
                  <p className="text-lg font-mono font-semibold tabular-nums text-[#CBD5E1]">
                    {preview.skipCount + (skipInvalidRows ? preview.errorCount : 0)}
                  </p>
                </div>
              </div>

              {preview.updateCount > 0 && (
                <div className="p-3.5 rounded-lg bg-amber-500/10 border border-amber-500/30 space-y-2">
                  <div className="flex items-start gap-2 text-xs text-amber-200">
                    <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                    <span>
                      {preview.updateCount} existing product{preview.updateCount === 1 ? '' : 's'}{' '}
                      will have catalog fields overwritten with values from this file.
                    </span>
                  </div>
                  <div className="space-y-1.5 text-[11px] font-mono tabular-nums text-[#CBD5E1] pl-6">
                    {updatePreviewHighlights.map((item) => (
                      <div key={item.rowNumber} className="flex items-center gap-2 min-w-0">
                        <ImportOperationBadge action="update" />
                        <div className="truncate">
                          <span className="text-amber-300 font-semibold">{item.sku}</span>
                          {item.diffs.length > 0 ? (
                            <span className="text-[#94A3B8]">
                              {' '}
                              — {item.diffs[0].label}: {item.diffs[0].beforeText}{' '}
                              <ArrowRight className="w-3 h-3 inline mx-0.5" />{' '}
                              {item.diffs[0].afterText}
                              {item.diffs.length > 1 ? ` (+${item.diffs.length - 1} more)` : ''}
                            </span>
                          ) : (
                            <span className="text-[#64748B]"> — unchanged values</span>
                          )}
                        </div>
                      </div>
                    ))}
                    {preview.updateCount > updatePreviewHighlights.length && (
                      <div className="text-[#94A3B8]">
                        + {preview.updateCount - updatePreviewHighlights.length} more updated SKU(s)
                      </div>
                    )}
                  </div>
                </div>
              )}

              <div className="flex items-center justify-end gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => setConfirmDialogOpen(false)}
                  className="px-4 py-2 rounded-lg glass-surface border text-xs font-medium text-[#CBD5E1] hover:text-[#F1F5F9] cursor-pointer"
                >
                  Back to Preview
                </button>
                <button
                  type="button"
                  onClick={() => void executeCommit()}
                  className="px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs cursor-pointer whitespace-nowrap"
                >
                  Confirm & Import
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
