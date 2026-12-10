import * as XLSX from 'xlsx';
import {
  StockAdjustment,
  StockAdjustmentReason,
  StockAdjustmentSource,
} from '../types/pos';

export interface StockAdjustmentReasonMeta {
  value: StockAdjustmentReason;
  label: string;
  tone: 'positive' | 'negative' | 'neutral';
}

export const STOCK_ADJUSTMENT_REASON_OPTIONS: readonly StockAdjustmentReasonMeta[] = [
  { value: 'restock', label: 'Restock', tone: 'positive' },
  { value: 'transfer_in', label: 'Transfer In', tone: 'positive' },
  { value: 'transfer_out', label: 'Transfer Out', tone: 'negative' },
  { value: 'stocktake', label: 'Stocktake Count', tone: 'neutral' },
  { value: 'found', label: 'Found / Recount +', tone: 'positive' },
  { value: 'damaged', label: 'Damaged', tone: 'negative' },
  { value: 'expired', label: 'Expired', tone: 'negative' },
  { value: 'shrinkage', label: 'Shrinkage / Loss', tone: 'negative' },
  { value: 'correction', label: 'Correction', tone: 'neutral' },
  { value: 'other', label: 'Other', tone: 'neutral' },
] as const;

export const STOCK_ADJUSTMENT_SOURCE_LABELS: Record<StockAdjustmentSource, string> = {
  quick_button: 'Quick Action',
  stocktake: 'Stocktake Sheet',
  editor: 'Product Editor',
  purchase_order: 'Purchase Order',
  stock_transfer: 'Stock Transfer',
};

export function getStockAdjustmentReasonMeta(
  reasonCode: StockAdjustmentReason,
): StockAdjustmentReasonMeta {
  return (
    STOCK_ADJUSTMENT_REASON_OPTIONS.find((opt) => opt.value === reasonCode) ?? {
      value: 'other',
      label: 'Other',
      tone: 'neutral',
    }
  );
}

export function getStockAdjustmentSourceLabel(source: StockAdjustmentSource): string {
  return STOCK_ADJUSTMENT_SOURCE_LABELS[source] ?? 'Manual Edit';
}

export function defaultReasonForAdjustment(
  delta: number,
  source: StockAdjustmentSource,
  stocktakeMode?: 'count' | 'restock',
): StockAdjustmentReason {
  if (source === 'stocktake') {
    return stocktakeMode === 'restock' ? 'restock' : 'stocktake';
  }
  if (delta > 0) {
    return 'restock';
  }
  return 'correction';
}

export interface StockAdjustmentFilterOptions {
  search: string;
  reason: 'all' | StockAdjustmentReason;
  source: 'all' | StockAdjustmentSource;
  direction: 'all' | 'increase' | 'decrease';
}

export function filterStockAdjustments(
  entries: StockAdjustment[],
  filters: StockAdjustmentFilterOptions,
): StockAdjustment[] {
  const q = filters.search.trim().toLowerCase();

  return entries.filter((entry) => {
    if (filters.reason !== 'all' && entry.reasonCode !== filters.reason) {
      return false;
    }
    if (filters.source !== 'all' && entry.source !== filters.source) {
      return false;
    }
    if (filters.direction === 'increase' && entry.deltaQty <= 0) {
      return false;
    }
    if (filters.direction === 'decrease' && entry.deltaQty >= 0) {
      return false;
    }
    if (!q) return true;

    const reasonLabel = getStockAdjustmentReasonMeta(entry.reasonCode).label.toLowerCase();
    const sourceLabel = getStockAdjustmentSourceLabel(entry.source).toLowerCase();

    return (
      entry.sku.toLowerCase().includes(q) ||
      entry.productName.toLowerCase().includes(q) ||
      entry.staffName.toLowerCase().includes(q) ||
      entry.note.toLowerCase().includes(q) ||
      (entry.purchaseOrderNumber ? entry.purchaseOrderNumber.toLowerCase().includes(q) : false) ||
      (entry.stockTransferNumber ? entry.stockTransferNumber.toLowerCase().includes(q) : false) ||
      reasonLabel.includes(q) ||
      sourceLabel.includes(q)
    );
  });
}

function sanitizeCsvCell(value: string): string {
  const str = String(value ?? '');
  return /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
}

export function formatAdjustmentTimestamp(ts?: StockAdjustment['createdAt']): string {
  if (!ts) return 'Pending';
  try {
    const date = ts.toDate();
    return date.toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });
  } catch {
    return '—';
  }
}

export function exportStockAdjustmentsCsv(entries: StockAdjustment[]): string {
  const header = [
    'Timestamp',
    'SKU',
    'Product',
    'Previous Qty',
    'New Qty',
    'Delta',
    'Reason',
    'Source',
    'Staff',
    'Note',
  ];

  const rows = entries.map((entry) => {
    let isoTime = '';
    if (entry.createdAt) {
      try {
        isoTime = entry.createdAt.toDate().toISOString();
      } catch {
        isoTime = '';
      }
    }
    return [
      sanitizeCsvCell(isoTime),
      sanitizeCsvCell(entry.sku),
      sanitizeCsvCell(entry.productName),
      entry.previousQty,
      entry.newQty,
      entry.deltaQty,
      sanitizeCsvCell(getStockAdjustmentReasonMeta(entry.reasonCode).label),
      sanitizeCsvCell(getStockAdjustmentSourceLabel(entry.source)),
      sanitizeCsvCell(entry.staffName),
      sanitizeCsvCell(entry.note),
    ];
  });

  const ws = XLSX.utils.aoa_to_sheet([header, ...rows]);
  return XLSX.utils.sheet_to_csv(ws);
}
