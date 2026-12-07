import * as XLSX from 'xlsx';
import { Order, Shift, Store } from '../types/pos';
import { resolveReceiptBranding } from './format';

export type ExportPeriodType = 'daily' | 'monthly' | 'custom';
export type ExportFileFormat = 'xlsx' | 'csv';

export interface ResolvedDateRange {
  start: Date;
  end: Date;
  label: string;
  fileSlug: string;
  valid: boolean;
  error?: string;
}

export interface AccountingSummaryMetrics {
  completedCount: number;
  refundedCount: number;
  grossSalesCents: number;
  discountCents: number;
  netSalesCents: number;
  taxCents: number;
  tipCents: number;
  totalCollectedCents: number;
  cardTotalCents: number;
  cashTotalCents: number;
  refundedCents: number;
  shiftCount: number;
  closedShiftCount: number;
  totalVarianceCents: number;
}

export interface AccountingReportData {
  storeName: string;
  currencySymbol: string;
  periodLabel: string;
  generatedAtIso: string;
  summary: AccountingSummaryMetrics;
  orders: Order[];
  shifts: Shift[];
  productTotals: Array<{
    sku: string;
    name: string;
    qty: number;
    avgUnitPriceCents: number;
    revenueCents: number;
  }>;
}

export function formatDateInputValue(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function formatMonthInputValue(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

function parseLocalDateParts(dateStr: string): { y: number; m: number; d: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (!match) return null;
  const y = Number.parseInt(match[1], 10);
  const m = Number.parseInt(match[2], 10);
  const d = Number.parseInt(match[3], 10);
  const test = new Date(y, m - 1, d);
  if (test.getFullYear() !== y || test.getMonth() !== m - 1 || test.getDate() !== d) {
    return null;
  }
  return { y, m, d };
}

export function resolveExportDateRange(
  periodType: ExportPeriodType,
  dailyDateStr: string,
  monthStr: string,
  customStartStr: string,
  customEndStr: string,
): ResolvedDateRange {
  if (periodType === 'daily') {
    const parts = parseLocalDateParts(dailyDateStr);
    if (!parts) {
      return {
        start: new Date(),
        end: new Date(),
        label: 'Invalid Date',
        fileSlug: 'invalid',
        valid: false,
        error: 'Please select a valid report date.',
      };
    }
    const start = new Date(parts.y, parts.m - 1, parts.d, 0, 0, 0, 0);
    const end = new Date(parts.y, parts.m - 1, parts.d, 23, 59, 59, 999);
    const label = start.toLocaleDateString(undefined, {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
    return { start, end, label, fileSlug: dailyDateStr, valid: true };
  }

  if (periodType === 'monthly') {
    const match = /^(\d{4})-(\d{2})$/.exec(monthStr.trim());
    if (!match) {
      return {
        start: new Date(),
        end: new Date(),
        label: 'Invalid Month',
        fileSlug: 'invalid',
        valid: false,
        error: 'Please select a valid month.',
      };
    }
    const y = Number.parseInt(match[1], 10);
    const m = Number.parseInt(match[2], 10);
    const start = new Date(y, m - 1, 1, 0, 0, 0, 0);
    const end = new Date(y, m, 0, 23, 59, 59, 999);
    const label = start.toLocaleDateString(undefined, {
      month: 'long',
      year: 'numeric',
    });
    return { start, end, label, fileSlug: monthStr, valid: true };
  }

  const startParts = parseLocalDateParts(customStartStr);
  const endParts = parseLocalDateParts(customEndStr);
  if (!startParts || !endParts) {
    return {
      start: new Date(),
      end: new Date(),
      label: 'Invalid Range',
      fileSlug: 'invalid',
      valid: false,
      error: 'Please choose valid start and end dates.',
    };
  }
  const start = new Date(startParts.y, startParts.m - 1, startParts.d, 0, 0, 0, 0);
  const end = new Date(endParts.y, endParts.m - 1, endParts.d, 23, 59, 59, 999);
  if (end.getTime() < start.getTime()) {
    return {
      start,
      end,
      label: 'Invalid Range',
      fileSlug: 'invalid',
      valid: false,
      error: 'End date must be on or after the start date.',
    };
  }

  const fmt = (dt: Date) =>
    dt.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  return {
    start,
    end,
    label: `${fmt(start)} – ${fmt(end)}`,
    fileSlug: `${customStartStr}_to_${customEndStr}`,
    valid: true,
  };
}

export function filterOrdersAndShiftsByRange(
  orders: Order[],
  shifts: Shift[],
  start: Date,
  end: Date,
): { orders: Order[]; shifts: Shift[] } {
  const startMs = start.getTime();
  const endMs = end.getTime();

  const filteredOrders = orders.filter((order) => {
    const ms = order.createdAt ? order.createdAt.toDate().getTime() : Date.now();
    return ms >= startMs && ms <= endMs;
  });

  const filteredShifts = shifts.filter((shift) => {
    const ms = shift.openedAt ? shift.openedAt.toDate().getTime() : Date.now();
    return ms >= startMs && ms <= endMs;
  });

  return { orders: filteredOrders, shifts: filteredShifts };
}

export function mergeFetchedWithOfflineOrders(
  fetchedOrders: Order[],
  loadedOrders: Order[],
  start: Date,
  end: Date,
): Order[] {
  const startMs = start.getTime();
  const endMs = end.getTime();
  const seenIds = new Set(fetchedOrders.map((o) => o.id));
  const pendingInRange = loadedOrders.filter((order) => {
    if (!order.id.startsWith('offline_') || seenIds.has(order.id)) return false;
    const ms = order.createdAt ? order.createdAt.toDate().getTime() : Date.now();
    return ms >= startMs && ms <= endMs;
  });

  return [...pendingInRange, ...fetchedOrders].sort((a, b) => {
    const aMs = a.createdAt ? a.createdAt.toDate().getTime() : 0;
    const bMs = b.createdAt ? b.createdAt.toDate().getTime() : 0;
    return bMs - aMs;
  });
}

export function buildAccountingReportData(
  store: Store,
  orders: Order[],
  shifts: Shift[],
  periodLabel: string,
): AccountingReportData {
  const branding = resolveReceiptBranding(store);
  let completedCount = 0;
  let refundedCount = 0;
  let grossSalesCents = 0;
  let discountCents = 0;
  let netSalesCents = 0;
  let taxCents = 0;
  let tipCents = 0;
  let totalCollectedCents = 0;
  let cardTotalCents = 0;
  let cashTotalCents = 0;
  let refundedCents = 0;

  const productMap = new Map<string, { sku: string; name: string; qty: number; revenueCents: number }>();

  for (const order of orders) {
    if (order.status === 'refunded') {
      refundedCount += 1;
      refundedCents += order.refundedCents ?? order.totalCents;
      continue;
    }

    completedCount += 1;
    const orderRefunded = Math.max(0, order.refundedCents ?? 0);
    const orderRefundedCard = Math.max(0, order.refundedCardCents ?? 0);
    const orderRefundedCash = Math.max(0, order.refundedCashCents ?? 0);
    refundedCents += orderRefunded;

    const origExTip = Math.max(0, order.totalCents - order.tipCents);
    let orderGrossKept = order.subtotalCents;
    let orderDiscountKept = order.discountCents;
    let orderNetKept = Math.max(0, order.subtotalCents - order.discountCents);
    let orderTaxKept = order.taxCents;
    let orderTipKept = order.tipCents;

    if (order.status === 'partially_refunded' && orderRefunded > 0) {
      if (origExTip > 0 && orderRefunded <= origExTip) {
        const keptRatio = Math.max(0, origExTip - orderRefunded) / origExTip;
        orderGrossKept = Math.round(order.subtotalCents * keptRatio);
        orderDiscountKept = Math.round(order.discountCents * keptRatio);
        orderNetKept = Math.max(0, orderGrossKept - orderDiscountKept);
        orderTaxKept = Math.max(0, origExTip - orderRefunded - orderNetKept);
      } else {
        orderGrossKept = 0;
        orderDiscountKept = 0;
        orderNetKept = 0;
        orderTaxKept = 0;
        orderTipKept = Math.max(0, order.totalCents - orderRefunded);
      }
    }

    grossSalesCents += orderGrossKept;
    discountCents += orderDiscountKept;
    netSalesCents += orderNetKept;
    taxCents += orderTaxKept;
    tipCents += orderTipKept;
    totalCollectedCents += Math.max(0, order.totalCents - orderRefunded);
    cardTotalCents += Math.max(0, order.cardPaidCents - orderRefundedCard);
    cashTotalCents += Math.max(0, order.totalCents - order.cardPaidCents - orderRefundedCash);

    for (const item of order.items) {
      const netQty = Math.max(0, item.qty - (item.returnedQty ?? 0));
      if (netQty <= 0) continue;
      const netLineCents = item.unitPriceCents * netQty;
      const key = item.sku || item.productId || item.name;
      const existing = productMap.get(key) || {
        sku: item.sku,
        name: item.name,
        qty: 0,
        revenueCents: 0,
      };
      existing.qty += netQty;
      existing.revenueCents += netLineCents;
      productMap.set(key, existing);
    }
  }

  let closedShiftCount = 0;
  let totalVarianceCents = 0;
  for (const shift of shifts) {
    if (shift.status === 'closed') {
      closedShiftCount += 1;
      totalVarianceCents += shift.varianceCents;
    }
  }

  const productTotals = Array.from(productMap.values())
    .sort((a, b) => b.revenueCents - a.revenueCents)
    .map((item) => ({
      ...item,
      avgUnitPriceCents: item.qty > 0 ? Math.round(item.revenueCents / item.qty) : 0,
    }));

  return {
    storeName: branding.businessName,
    currencySymbol: store.currencySymbol || '$',
    periodLabel,
    generatedAtIso: new Date().toLocaleString(),
    summary: {
      completedCount,
      refundedCount,
      grossSalesCents,
      discountCents,
      netSalesCents,
      taxCents,
      tipCents,
      totalCollectedCents,
      cardTotalCents,
      cashTotalCents,
      refundedCents,
      shiftCount: shifts.length,
      closedShiftCount,
      totalVarianceCents,
    },
    orders,
    shifts,
    productTotals,
  };
}

function centsToAmount(cents: number): number {
  return Number((cents / 100).toFixed(2));
}

function formatTsForExport(ts?: { toDate: () => Date } | null): string {
  if (!ts) return 'Pending Sync';
  return ts.toDate().toLocaleString(undefined, {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

function sanitizeText(value: string): string {
  const clean = value.replace(/\r?\n/g, ' ').trim();
  if (/^[=+\-@\t\r]/.test(clean)) {
    return `'${clean}`;
  }
  return clean;
}

function buildFilename(storeName: string, fileSlug: string, ext: ExportFileFormat): string {
  const safeStore = storeName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'counterline-pos';
  return `${safeStore}-sales-report-${fileSlug}.${ext}`;
}

function buildWorkbookSheets(data: AccountingReportData) {
  const cur = data.currencySymbol;
  const summaryRows: Array<Array<string | number>> = [
    ['Store', sanitizeText(data.storeName)],
    ['Report Period', sanitizeText(data.periodLabel)],
    ['Currency', cur],
    ['Generated At', data.generatedAtIso],
    [],
    ['Metric', 'Value'],
    ['Completed Orders', data.summary.completedCount],
    ['Refunded Orders', data.summary.refundedCount],
    [`Gross Sales (${cur})`, centsToAmount(data.summary.grossSalesCents)],
    [`Discounts (${cur})`, centsToAmount(data.summary.discountCents)],
    [`Net Taxable Sales (${cur})`, centsToAmount(data.summary.netSalesCents)],
    [`Tax Collected (${cur})`, centsToAmount(data.summary.taxCents)],
    [`Tips Collected (${cur})`, centsToAmount(data.summary.tipCents)],
    [`Total Collected (${cur})`, centsToAmount(data.summary.totalCollectedCents)],
    [`Card Sales (${cur})`, centsToAmount(data.summary.cardTotalCents)],
    [`Net Cash Sales (${cur})`, centsToAmount(data.summary.cashTotalCents)],
    [`Refunded Total (${cur})`, centsToAmount(data.summary.refundedCents)],
    ['Shifts in Period', data.summary.shiftCount],
    ['Closed Shifts', data.summary.closedShiftCount],
    [`Net Cash Drawer Variance (${cur})`, centsToAmount(data.summary.totalVarianceCents)],
  ];

  const orderHeader = [
    'Receipt #',
    'Date & Time',
    'Status',
    'Cashier',
    'Customer',
    'Payment Method',
    'Items',
    `Gross Subtotal (${cur})`,
    `Discount (${cur})`,
    `Net Taxable (${cur})`,
    'Tax Rate (%)',
    `Tax (${cur})`,
    `Tip (${cur})`,
    `Order Total (${cur})`,
    `Refunded (${cur})`,
    `Card Paid (${cur})`,
    `Cash Tendered (${cur})`,
    `Change Due (${cur})`,
    'Order Note',
  ];

  const orderRows: Array<Array<string | number>> = data.orders.map((order) => {
    const itemCount = order.items.reduce((sum, item) => sum + item.qty, 0);
    const netTaxable = Math.max(0, order.subtotalCents - order.discountCents);
    const statusLabel =
      order.status === 'refunded'
        ? 'Refunded'
        : order.status === 'partially_refunded'
          ? 'Partial Return'
          : 'Completed';
    return [
      sanitizeText(order.receiptNumber),
      formatTsForExport(order.createdAt),
      statusLabel,
      sanitizeText(order.cashierName),
      sanitizeText(order.customerName || ''),
      order.paymentMethod.toUpperCase(),
      itemCount,
      centsToAmount(order.subtotalCents),
      centsToAmount(order.discountCents),
      centsToAmount(netTaxable),
      order.taxRatePercent,
      centsToAmount(order.taxCents),
      centsToAmount(order.tipCents),
      centsToAmount(order.totalCents),
      centsToAmount(order.refundedCents ?? 0),
      centsToAmount(order.cardPaidCents),
      centsToAmount(order.cashTenderedCents),
      centsToAmount(order.changeDueCents),
      sanitizeText(order.orderNote || ''),
    ];
  });

  const lineItemHeader = [
    'Receipt #',
    'Date & Time',
    'Order Status',
    'SKU',
    'Product Name',
    'Qty',
    'Returned Qty',
    `Unit Price (${cur})`,
    'Modifiers',
    `Line Total (${cur})`,
    'Item Note',
  ];

  const lineItemRows: Array<Array<string | number>> = [];
  for (const order of data.orders) {
    const dateStr = formatTsForExport(order.createdAt);
    const statusStr =
      order.status === 'refunded'
        ? 'Refunded'
        : order.status === 'partially_refunded'
          ? 'Partial Return'
          : 'Completed';
    for (const item of order.items) {
      const modStr = item.selectedModifiers
        .map((m) => `${m.groupName}: ${m.optionLabel}`)
        .join('; ');
      lineItemRows.push([
        sanitizeText(order.receiptNumber),
        dateStr,
        statusStr,
        sanitizeText(item.sku),
        sanitizeText(item.name),
        item.qty,
        item.returnedQty ?? 0,
        centsToAmount(item.unitPriceCents),
        sanitizeText(modStr),
        centsToAmount(item.lineTotalCents),
        sanitizeText(item.note || ''),
      ]);
    }
  }

  const productHeader = [
    'SKU',
    'Product Name',
    'Units Sold',
    `Avg Unit Price (${cur})`,
    `Revenue (${cur})`,
  ];

  const productRows: Array<Array<string | number>> = data.productTotals.map((p) => [
    sanitizeText(p.sku),
    sanitizeText(p.name),
    p.qty,
    centsToAmount(p.avgUnitPriceCents),
    centsToAmount(p.revenueCents),
  ]);

  const shiftHeader = [
    'Shift ID',
    'Opened At',
    'Closed At',
    'Status',
    'Cashier',
    'Orders',
    `Opening Cash (${cur})`,
    `Cash Sales (${cur})`,
    `Card Sales (${cur})`,
    `Paid In (${cur})`,
    `Paid Out (${cur})`,
    `Tax Collected (${cur})`,
    `Tips Collected (${cur})`,
    `Refunded (${cur})`,
    `Cash Refunded (${cur})`,
    `Expected Cash (${cur})`,
    `Counted Cash (${cur})`,
    `Variance (${cur})`,
    'Notes',
  ];

  const shiftRows: Array<Array<string | number>> = data.shifts.map((s) => [
    sanitizeText(s.id),
    formatTsForExport(s.openedAt),
    s.closedAt ? formatTsForExport(s.closedAt) : '',
    s.status === 'open' ? 'Open' : 'Closed',
    sanitizeText(s.cashierName),
    s.orderCount,
    centsToAmount(s.openingCashCents),
    centsToAmount(s.cashSalesCents),
    centsToAmount(s.cardSalesCents),
    centsToAmount(s.paidInCents ?? 0),
    centsToAmount(s.paidOutCents ?? 0),
    centsToAmount(s.taxCollectedCents),
    centsToAmount(s.tipsCollectedCents),
    centsToAmount(s.refundedCents),
    centsToAmount(s.cashRefundedCents ?? 0),
    centsToAmount(s.expectedCashCents),
    s.status === 'closed' ? centsToAmount(s.countedCashCents) : '',
    s.status === 'closed' ? centsToAmount(s.varianceCents) : '',
    sanitizeText(s.notes || ''),
  ]);

  return {
    summaryRows,
    orderTable: [orderHeader, ...orderRows],
    lineItemTable: [lineItemHeader, ...lineItemRows],
    productTable: [productHeader, ...productRows],
    shiftTable: [shiftHeader, ...shiftRows],
  };
}

function applyColumnWidthsAndFormats(
  ws: XLSX.WorkSheet,
  rows: Array<Array<string | number>>,
  currencyCols: number[],
) {
  if (rows.length === 0) return;
  const colCount = Math.max(...rows.map((r) => r.length));
  const widths: Array<{ wch: number }> = [];
  for (let c = 0; c < colCount; c++) {
    let maxLen = 10;
    for (const row of rows) {
      const val = row[c];
      if (val !== undefined && val !== null) {
        maxLen = Math.max(maxLen, String(val).length + 2);
      }
    }
    widths.push({ wch: Math.min(42, maxLen) });
  }
  ws['!cols'] = widths;

  const currencyColSet = new Set(currencyCols);
  for (let r = 1; r < rows.length; r++) {
    for (const c of currencyColSet) {
      const cellRef = XLSX.utils.encode_cell({ r, c });
      const cell = ws[cellRef];
      if (cell && cell.t === 'n') {
        cell.z = '#,##0.00';
      }
    }
  }
}

export function downloadSalesExcelReport(data: AccountingReportData, fileSlug: string): string {
  const { summaryRows, orderTable, lineItemTable, productTable, shiftTable } =
    buildWorkbookSheets(data);

  const wb = XLSX.utils.book_new();

  const summarySheet = XLSX.utils.aoa_to_sheet(summaryRows);
  summarySheet['!cols'] = [{ wch: 30 }, { wch: 24 }];
  for (let r = 8; r < summaryRows.length; r++) {
    if (r === 17 || r === 18) continue;
    const cellRef = XLSX.utils.encode_cell({ r, c: 1 });
    if (summarySheet[cellRef]?.t === 'n') {
      summarySheet[cellRef].z = '#,##0.00';
    }
  }
  XLSX.utils.book_append_sheet(wb, summarySheet, 'Summary');

  const ordersSheet = XLSX.utils.aoa_to_sheet(orderTable);
  applyColumnWidthsAndFormats(ordersSheet, orderTable, [7, 8, 9, 11, 12, 13, 14, 15, 16, 17]);
  XLSX.utils.book_append_sheet(wb, ordersSheet, 'Orders');

  const lineItemsSheet = XLSX.utils.aoa_to_sheet(lineItemTable);
  applyColumnWidthsAndFormats(lineItemsSheet, lineItemTable, [7, 9]);
  XLSX.utils.book_append_sheet(wb, lineItemsSheet, 'Line Items');

  const productsSheet = XLSX.utils.aoa_to_sheet(productTable);
  applyColumnWidthsAndFormats(productsSheet, productTable, [3, 4]);
  XLSX.utils.book_append_sheet(wb, productsSheet, 'Product Totals');

  const shiftsSheet = XLSX.utils.aoa_to_sheet(shiftTable);
  applyColumnWidthsAndFormats(
    shiftsSheet,
    shiftTable,
    [6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17],
  );
  XLSX.utils.book_append_sheet(wb, shiftsSheet, 'Shifts');

  const filename = buildFilename(data.storeName, fileSlug, 'xlsx');
  XLSX.writeFile(wb, filename);
  return filename;
}

function escapeCsvCell(value: string | number): string {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? String(value) : '';
  }
  const str = String(value);
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function serializeCsvRows(rows: Array<Array<string | number>>): string {
  return rows.map((row) => row.map(escapeCsvCell).join(',')).join('\r\n');
}

export function downloadSalesCsvReport(data: AccountingReportData, fileSlug: string): string {
  const { summaryRows, orderTable, lineItemTable, productTable, shiftTable } =
    buildWorkbookSheets(data);

  const combinedRows: Array<Array<string | number>> = [
    ['ACCOUNTING SUMMARY'],
    ...summaryRows,
    [],
    ['ORDERS LEDGER'],
    ...orderTable,
    [],
    ['ITEMIZED LINE ITEMS'],
    ...lineItemTable,
    [],
    ['PRODUCT SALES TOTALS'],
    ...productTable,
    [],
    ['CASH DRAWER SHIFTS'],
    ...shiftTable,
  ];

  // UTF-8 BOM ensures Excel preserves currency symbols and accented product names
  const csvContent = `\uFEFF${serializeCsvRows(combinedRows)}`;
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const filename = buildFilename(data.storeName, fileSlug, 'csv');

  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);

  return filename;
}
