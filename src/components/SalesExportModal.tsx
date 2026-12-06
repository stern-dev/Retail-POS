import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Check, Download, FileSpreadsheet, FileText, Loader2, X } from 'lucide-react';
import { Order, Shift, Store } from '../types/pos';
import { formatCents } from '../lib/format';
import { fetchAnalyticsReportRange } from '../services/posService';
import {
  buildAccountingReportData,
  downloadSalesCsvReport,
  downloadSalesExcelReport,
  ExportFileFormat,
  ExportPeriodType,
  filterOrdersAndShiftsByRange,
  formatDateInputValue,
  formatMonthInputValue,
  mergeFetchedWithOfflineOrders,
  resolveExportDateRange,
} from '../lib/salesExport';

interface SalesExportModalProps {
  store: Store;
  loadedOrders: Order[];
  loadedShifts: Shift[];
  initialPeriodType?: ExportPeriodType;
  initialDailyDate?: string;
  initialMonth?: string;
  initialCustomStart?: string;
  initialCustomEnd?: string;
  onClose: () => void;
}

export function SalesExportModal({
  store,
  loadedOrders,
  loadedShifts,
  initialPeriodType = 'daily',
  initialDailyDate,
  initialMonth,
  initialCustomStart,
  initialCustomEnd,
  onClose,
}: SalesExportModalProps) {
  const now = useMemo(() => new Date(), []);
  const todayStr = useMemo(() => formatDateInputValue(now), [now]);
  const thisMonthStr = useMemo(() => formatMonthInputValue(now), [now]);

  const [periodType, setPeriodType] = useState<ExportPeriodType>(initialPeriodType);
  const [dailyDate, setDailyDate] = useState<string>(initialDailyDate || todayStr);
  const [monthValue, setMonthValue] = useState<string>(initialMonth || thisMonthStr);
  const [customStart, setCustomStart] = useState<string>(initialCustomStart || todayStr);
  const [customEnd, setCustomEnd] = useState<string>(initialCustomEnd || todayStr);
  const [fileFormat, setFileFormat] = useState<ExportFileFormat>('xlsx');

  const [loading, setLoading] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [ordersTruncated, setOrdersTruncated] = useState(false);
  const [shiftsTruncated, setShiftsTruncated] = useState(false);
  const [fromOfflineFallback, setFromOfflineFallback] = useState(false);
  const [downloadedFilename, setDownloadedFilename] = useState<string | null>(null);

  const resolvedRange = useMemo(
    () => resolveExportDateRange(periodType, dailyDate, monthValue, customStart, customEnd),
    [periodType, dailyDate, monthValue, customStart, customEnd],
  );

  useEffect(() => {
    setDownloadedFilename(null);
    if (!resolvedRange.valid) {
      setOrders([]);
      setShifts([]);
      setFetchError(null);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setFetchError(null);

    const runFetch = async () => {
      try {
        const result = await fetchAnalyticsReportRange(
          store.id,
          resolvedRange.start,
          resolvedRange.end,
        );
        if (cancelled) return;

        if (result.fromOfflineFallback) {
          const fallback = filterOrdersAndShiftsByRange(
            loadedOrders,
            loadedShifts,
            resolvedRange.start,
            resolvedRange.end,
          );
          setOrders(fallback.orders);
          setShifts(fallback.shifts);
          setOrdersTruncated(false);
          setShiftsTruncated(false);
          setFromOfflineFallback(true);
        } else {
          const mergedOrders = mergeFetchedWithOfflineOrders(
            result.orders,
            loadedOrders,
            resolvedRange.start,
            resolvedRange.end,
          );
          setOrders(mergedOrders);
          setShifts(result.shifts);
          setOrdersTruncated(result.ordersTruncated);
          setShiftsTruncated(result.shiftsTruncated);
          setFromOfflineFallback(false);
        }
      } catch (err) {
        if (cancelled) return;
        setFetchError(
          err instanceof Error ? err.message : 'Unable to load sales records for this period.',
        );
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };

    void runFetch();
    return () => {
      cancelled = true;
    };
  }, [
    store.id,
    resolvedRange.valid,
    resolvedRange.start.getTime(),
    resolvedRange.end.getTime(),
    loadedOrders,
    loadedShifts,
  ]);

  const reportData = useMemo(
    () => buildAccountingReportData(store, orders, shifts, resolvedRange.label),
    [store, orders, shifts, resolvedRange.label],
  );

  const handleSetYesterday = () => {
    const dt = new Date();
    dt.setDate(dt.getDate() - 1);
    setDailyDate(formatDateInputValue(dt));
  };

  const handleSetLastMonth = () => {
    const dt = new Date();
    dt.setDate(1);
    dt.setMonth(dt.getMonth() - 1);
    setMonthValue(formatMonthInputValue(dt));
  };

  const handleDownload = () => {
    if (!resolvedRange.valid || loading) return;
    const filename =
      fileFormat === 'xlsx'
        ? downloadSalesExcelReport(reportData, resolvedRange.fileSlug)
        : downloadSalesCsvReport(reportData, resolvedRange.fileSlug);
    setDownloadedFilename(filename);
  };

  const hasAnyRecords = orders.length > 0 || shifts.length > 0;

  return (
    <div className="fixed inset-0 z-50 glass-backdrop flex items-center justify-center p-4 overflow-y-auto">
      <div className="w-full max-w-2xl glass-modal border rounded-xl overflow-hidden my-auto">
        <div className="px-6 py-4 border-b border-white/10 flex items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-[#F1F5F9]">Export Sales Report</h2>
            <p className="text-xs text-[#64748B]">
              Download reconciled daily, monthly, or custom accounting ledgers
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer"
            aria-label="Close export modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-5">
          {/* Period Type Segmented Selector */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium text-[#94A3B8]">Report Period</span>
              <div className="flex items-center gap-1 p-1 glass-inset border rounded-lg">
                {(
                  [
                    { id: 'daily', label: 'Daily' },
                    { id: 'monthly', label: 'Monthly' },
                    { id: 'custom', label: 'Custom Range' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setPeriodType(opt.id)}
                    className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                      periodType === opt.id
                        ? 'bg-amber-500 text-slate-950 font-semibold'
                        : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {periodType === 'daily' && (
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="date"
                  value={dailyDate}
                  max={todayStr}
                  onChange={(e) => setDailyDate(e.target.value)}
                  className="px-3.5 py-2 rounded-lg glass-inset border text-sm font-mono text-[#F1F5F9] focus:outline-none focus:border-amber-500"
                />
                <button
                  type="button"
                  onClick={() => setDailyDate(todayStr)}
                  className="px-3 py-2 rounded-lg glass-surface border text-xs text-[#CBD5E1] hover:border-amber-500/50 cursor-pointer whitespace-nowrap shrink-0"
                >
                  Today
                </button>
                <button
                  type="button"
                  onClick={handleSetYesterday}
                  className="px-3 py-2 rounded-lg glass-surface border text-xs text-[#CBD5E1] hover:border-amber-500/50 cursor-pointer whitespace-nowrap shrink-0"
                >
                  Yesterday
                </button>
              </div>
            )}

            {periodType === 'monthly' && (
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="month"
                  value={monthValue}
                  max={thisMonthStr}
                  onChange={(e) => setMonthValue(e.target.value)}
                  className="px-3.5 py-2 rounded-lg glass-inset border text-sm font-mono text-[#F1F5F9] focus:outline-none focus:border-amber-500"
                />
                <button
                  type="button"
                  onClick={() => setMonthValue(thisMonthStr)}
                  className="px-3 py-2 rounded-lg glass-surface border text-xs text-[#CBD5E1] hover:border-amber-500/50 cursor-pointer whitespace-nowrap shrink-0"
                >
                  This Month
                </button>
                <button
                  type="button"
                  onClick={handleSetLastMonth}
                  className="px-3 py-2 rounded-lg glass-surface border text-xs text-[#CBD5E1] hover:border-amber-500/50 cursor-pointer whitespace-nowrap shrink-0"
                >
                  Last Month
                </button>
              </div>
            )}

            {periodType === 'custom' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] text-[#94A3B8] mb-1">Start Date</label>
                  <input
                    type="date"
                    value={customStart}
                    max={todayStr}
                    onChange={(e) => setCustomStart(e.target.value)}
                    className="w-full px-3.5 py-2 rounded-lg glass-inset border text-sm font-mono text-[#F1F5F9] focus:outline-none focus:border-amber-500"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#94A3B8] mb-1">End Date</label>
                  <input
                    type="date"
                    value={customEnd}
                    max={todayStr}
                    onChange={(e) => setCustomEnd(e.target.value)}
                    className="w-full px-3.5 py-2 rounded-lg glass-inset border text-sm font-mono text-[#F1F5F9] focus:outline-none focus:border-amber-500"
                  />
                </div>
              </div>
            )}

            {!resolvedRange.valid && resolvedRange.error && (
              <p className="text-xs text-red-400">{resolvedRange.error}</p>
            )}
          </div>

          {/* Live Period Summary Preview */}
          <div className="p-4 rounded-xl glass-inset border space-y-3">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-medium text-[#CBD5E1]">
                Period Preview · {resolvedRange.label}
              </span>
              {loading && (
                <span className="inline-flex items-center gap-1.5 text-[#94A3B8]">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  Querying records...
                </span>
              )}
            </div>

            {fetchError ? (
              <p className="text-xs text-red-400">{fetchError}</p>
            ) : loading ? (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                {[0, 1, 2, 3].map((idx) => (
                  <div key={idx} className="h-12 rounded-lg glass-surface border" />
                ))}
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <p className="text-[11px] text-[#64748B]">Completed Orders</p>
                  <p className="text-sm font-mono font-semibold tabular-nums text-[#F1F5F9] mt-0.5">
                    {reportData.summary.completedCount}
                    {reportData.summary.refundedCount > 0 && (
                      <span className="text-xs text-red-400 font-normal">
                        {' '}
                        · {reportData.summary.refundedCount} ref
                      </span>
                    )}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-[#64748B]">Net Sales</p>
                  <p className="text-sm font-mono font-semibold tabular-nums text-[#F1F5F9] mt-0.5">
                    {formatCents(reportData.summary.netSalesCents, store.currencySymbol)}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-[#64748B]">Tax &amp; Tips</p>
                  <p className="text-sm font-mono font-semibold tabular-nums text-amber-400 mt-0.5">
                    {formatCents(
                      reportData.summary.taxCents + reportData.summary.tipCents,
                      store.currencySymbol,
                    )}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-[#64748B]">Shifts Logged</p>
                  <p className="text-sm font-mono font-semibold tabular-nums text-[#F1F5F9] mt-0.5">
                    {reportData.summary.shiftCount}
                  </p>
                </div>
              </div>
            )}

            {!loading && !fetchError && !hasAnyRecords && resolvedRange.valid && (
              <p className="text-xs text-[#64748B] pt-1 border-t border-[#1D222D]">
                No orders or cash drawer shifts were recorded during this period.
              </p>
            )}

            {(ordersTruncated || shiftsTruncated) && (
              <div className="flex items-start gap-2 pt-2 border-t border-[#1D222D] text-xs text-amber-300">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>
                  Reached the 1,000-order query cap for this window. Narrow your date range to export
                  every transaction without truncation.
                </span>
              </div>
            )}

            {fromOfflineFallback && (
              <p className="text-xs text-amber-300 pt-1 border-t border-[#1D222D]">
                Offline mode · Exporting cached recent and queued transactions matching this range.
              </p>
            )}
          </div>

          {/* File Format Picker */}
          <div className="space-y-2">
            <span className="block text-xs font-medium text-[#94A3B8]">Export Format</span>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setFileFormat('xlsx')}
                className={`p-3.5 rounded-xl border text-left transition-colors cursor-pointer ${
                  fileFormat === 'xlsx'
                    ? 'bg-amber-500/10 border-amber-500 text-[#F1F5F9]'
                    : 'glass-inset text-[#94A3B8] hover:border-white/20'
                }`}
              >
                <div className="flex items-center gap-2 text-xs font-semibold text-[#F1F5F9]">
                  <FileSpreadsheet className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span>Excel Workbook (.xlsx)</span>
                </div>
                <p className="text-[11px] text-[#64748B] mt-1 leading-relaxed">
                  5 tabs: Summary, Orders, Line Items, Product Totals &amp; Shifts.
                </p>
              </button>

              <button
                type="button"
                onClick={() => setFileFormat('csv')}
                className={`p-3.5 rounded-xl border text-left transition-colors cursor-pointer ${
                  fileFormat === 'csv'
                    ? 'bg-amber-500/10 border-amber-500 text-[#F1F5F9]'
                    : 'glass-inset text-[#94A3B8] hover:border-white/20'
                }`}
              >
                <div className="flex items-center gap-2 text-xs font-semibold text-[#F1F5F9]">
                  <FileText className="w-4 h-4 text-amber-400 shrink-0" />
                  <span>CSV Ledger (.csv)</span>
                </div>
                <p className="text-[11px] text-[#64748B] mt-1 leading-relaxed">
                  UTF-8 BOM spreadsheet compatible with QuickBooks, Xero &amp; Sheets.
                </p>
              </button>
            </div>
          </div>

          {downloadedFilename && (
            <div className="flex items-center gap-2 px-3.5 py-2.5 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-300">
              <Check className="w-4 h-4 shrink-0" />
              <span className="truncate">Downloaded {downloadedFilename}</span>
            </div>
          )}
        </div>

        <div className="px-6 py-4 border-t border-white/10 glass-inset flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg glass-surface border text-xs font-medium text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer whitespace-nowrap shrink-0"
          >
            Close
          </button>
          <button
            type="button"
            disabled={loading || !resolvedRange.valid || !hasAnyRecords || Boolean(fetchError)}
            onClick={handleDownload}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-45 disabled:pointer-events-none text-slate-950 font-semibold text-xs cursor-pointer whitespace-nowrap shrink-0"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Download {fileFormat === 'xlsx' ? '.xlsx' : '.csv'}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
