import * as XLSX from 'xlsx';
import {
  SCHEMA_LIMITS,
  StockTransfer,
  StockTransferItem,
  StockTransferStatus,
  StockTransferStockImpact,
  StoreLocation,
  StoreLocationKind,
} from '../types/pos';

export const MAIN_STORE_LOCATION_ID = 'main_store';

export function generateTransferNumber(date: Date = new Date()): string {
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
  return `TRF-${yyyy}${mm}${dd}-${rand}`;
}

export function sanitizeLocationCode(raw: string, fallbackName: string): string {
  const cleaned = raw
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9_-]/g, '')
    .slice(0, SCHEMA_LIMITS.LOCATION_CODE_MAX);
  if (cleaned) return cleaned;

  const fromName = fallbackName
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, SCHEMA_LIMITS.LOCATION_CODE_MAX);
  return fromName || 'SITE';
}

export function buildMainStoreFallbackLocation(storeName: string): StoreLocation {
  return {
    id: MAIN_STORE_LOCATION_ID,
    name: storeName.trim().slice(0, SCHEMA_LIMITS.LOCATION_NAME_MAX) || 'Main Store',
    code: 'MAIN',
    kind: 'storefront',
    address: '',
    isPrimary: true,
    active: true,
    createdByUid: 'system',
  };
}

export function normalizeLocationsList(
  locations: readonly StoreLocation[],
  storeName: string,
): StoreLocation[] {
  const hasPrimary = locations.some((loc) => loc.isPrimary);
  const merged = hasPrimary
    ? [...locations]
    : [buildMainStoreFallbackLocation(storeName), ...locations];

  return merged.sort((a, b) => {
    if (a.isPrimary !== b.isPrimary) return a.isPrimary ? -1 : 1;
    if (a.active !== b.active) return a.active ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
}

export function getLocationKindLabel(kind: StoreLocationKind): string {
  return kind === 'warehouse' ? 'Warehouse' : 'Storefront';
}

export function describeTransferStockPreview(
  fromLocation: Pick<StoreLocation, 'isPrimary' | 'name'> | null | undefined,
  toLocation: Pick<StoreLocation, 'isPrimary' | 'name'> | null | undefined,
): {
  mode: 'outbound' | 'inbound' | 'external' | 'invalid';
  summary: string;
} {
  if (!fromLocation || !toLocation) {
    return { mode: 'invalid', summary: 'Select origin and destination locations.' };
  }
  if (fromLocation.isPrimary && toLocation.isPrimary) {
    return {
      mode: 'invalid',
      summary: 'Origin and destination cannot both be Main Store.',
    };
  }
  if (fromLocation.isPrimary) {
    return {
      mode: 'outbound',
      summary: `Outbound from ${fromLocation.name}: deducts Main Store catalog stock when shipped.`,
    };
  }
  if (toLocation.isPrimary) {
    return {
      mode: 'inbound',
      summary: `Inbound to ${toLocation.name}: adds Main Store catalog stock when marked received.`,
    };
  }
  return {
    mode: 'external',
    summary: 'External site movement: tracks transit history without changing Main Store stock.',
  };
}

export function getTransferStatusMeta(status: StockTransferStatus): {
  label: string;
  toneClass: string;
} {
  switch (status) {
    case 'pending':
      return { label: 'Pending', toneClass: 'text-amber-300' };
    case 'in_transit':
      return { label: 'In Transit', toneClass: 'text-sky-300' };
    case 'received':
      return { label: 'Received', toneClass: 'text-sage-400' };
    case 'cancelled':
      return { label: 'Cancelled', toneClass: 'text-red-400' };
  }
}

export function getTransferStockImpactLabel(impact: StockTransferStockImpact): string {
  switch (impact) {
    case 'outbound_deducted':
      return 'Main Store deducted on ship';
    case 'inbound_added':
      return 'Main Store added on receipt';
    case 'outbound_restored':
      return 'Outbound stock restored';
    case 'external_only':
      return 'External sites only';
    default:
      return 'Awaiting dispatch';
  }
}

export function sanitizeTransferItems(
  items: readonly StockTransferItem[],
): StockTransferItem[] {
  const byProduct = new Map<string, StockTransferItem>();
  for (const item of items) {
    if (!item.productId || !Number.isFinite(item.quantity)) continue;
    const qty = Math.min(SCHEMA_LIMITS.TRANSFER_QTY_MAX, Math.max(0, Math.round(item.quantity)));
    if (qty <= 0) continue;
    const existing = byProduct.get(item.productId);
    if (existing) {
      existing.quantity = Math.min(SCHEMA_LIMITS.TRANSFER_QTY_MAX, existing.quantity + qty);
    } else {
      byProduct.set(item.productId, {
        productId: item.productId,
        sku: item.sku.trim().slice(0, SCHEMA_LIMITS.PRODUCT_SKU_MAX) || 'SKU',
        productName: item.productName.trim().slice(0, SCHEMA_LIMITS.PRODUCT_NAME_MAX) || 'Item',
        quantity: qty,
      });
    }
    if (byProduct.size >= SCHEMA_LIMITS.TRANSFER_ITEMS_MAX) break;
  }
  return Array.from(byProduct.values());
}

export type StockTransferStatusFilter = 'all' | 'pending_group' | StockTransferStatus;
export type StockTransferStatusGroup = 'all' | 'pending_group' | 'received' | 'cancelled';

export function matchesTransferStatusFilter(
  status: StockTransferStatus,
  filter: StockTransferStatusFilter,
): boolean {
  if (filter === 'all') return true;
  if (filter === 'pending_group') return status === 'pending' || status === 'in_transit';
  return status === filter;
}

export function getTransferStatusGroup(
  filter: StockTransferStatusFilter,
): StockTransferStatusGroup {
  if (filter === 'all') return 'all';
  if (filter === 'pending_group' || filter === 'pending' || filter === 'in_transit') {
    return 'pending_group';
  }
  if (filter === 'received') return 'received';
  return 'cancelled';
}

export interface StockTransferFilterOptions {
  search: string;
  status: StockTransferStatusFilter;
  fromLocationId?: 'all' | string;
  toLocationId?: 'all' | string;
  locationId?: 'all' | string;
  locationCodesById?: ReadonlyMap<string, string> | Record<string, string>;
}

function getLocationCode(
  locationId: string,
  lookup?: ReadonlyMap<string, string> | Record<string, string>,
): string {
  if (!lookup) return '';
  if (lookup instanceof Map) return lookup.get(locationId) ?? '';
  return (lookup as Record<string, string>)[locationId] ?? '';
}

export function filterStockTransfers(
  transfers: readonly StockTransfer[],
  filters: StockTransferFilterOptions,
): StockTransfer[] {
  const q = filters.search.trim().toLowerCase();
  return transfers.filter((tr) => {
    if (!matchesTransferStatusFilter(tr.status, filters.status)) return false;
    if (
      filters.fromLocationId &&
      filters.fromLocationId !== 'all' &&
      tr.fromLocationId !== filters.fromLocationId
    ) {
      return false;
    }
    if (
      filters.toLocationId &&
      filters.toLocationId !== 'all' &&
      tr.toLocationId !== filters.toLocationId
    ) {
      return false;
    }
    if (
      filters.locationId &&
      filters.locationId !== 'all' &&
      tr.fromLocationId !== filters.locationId &&
      tr.toLocationId !== filters.locationId
    ) {
      return false;
    }
    if (!q) return true;
    const statusLabel = getTransferStatusMeta(tr.status).label.toLowerCase();
    const fromCode = getLocationCode(tr.fromLocationId, filters.locationCodesById).toLowerCase();
    const toCode = getLocationCode(tr.toLocationId, filters.locationCodesById).toLowerCase();
    return (
      tr.transferNumber.toLowerCase().includes(q) ||
      tr.fromLocationName.toLowerCase().includes(q) ||
      tr.toLocationName.toLowerCase().includes(q) ||
      (fromCode ? fromCode.includes(q) : false) ||
      (toCode ? toCode.includes(q) : false) ||
      tr.createdByName.toLowerCase().includes(q) ||
      (tr.shippedByName ? tr.shippedByName.toLowerCase().includes(q) : false) ||
      (tr.receivedByName ? tr.receivedByName.toLowerCase().includes(q) : false) ||
      (tr.cancelledByName ? tr.cancelledByName.toLowerCase().includes(q) : false) ||
      tr.notes.toLowerCase().includes(q) ||
      statusLabel.includes(q) ||
      tr.items.some(
        (item) =>
          item.sku.toLowerCase().includes(q) || item.productName.toLowerCase().includes(q),
      )
    );
  });
}

export function computeTransferSummaryStats(transfers: readonly StockTransfer[]): {
  totalCount: number;
  pendingCount: number;
  inTransitCount: number;
  inTransitUnits: number;
  receivedCount: number;
} {
  let pendingCount = 0;
  let inTransitCount = 0;
  let inTransitUnits = 0;
  let receivedCount = 0;

  for (const tr of transfers) {
    if (tr.status === 'pending') pendingCount += 1;
    else if (tr.status === 'in_transit') {
      inTransitCount += 1;
      inTransitUnits += tr.totalUnits;
    } else if (tr.status === 'received') {
      receivedCount += 1;
    }
  }

  return {
    totalCount: transfers.length,
    pendingCount,
    inTransitCount,
    inTransitUnits,
    receivedCount,
  };
}

function sanitizeCsvCell(value: string): string {
  const str = String(value ?? '');
  return /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
}

export function formatTransferTimestamp(ts?: StockTransfer['createdAt']): string {
  if (!ts) return 'Pending';
  try {
    return ts.toDate().toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });
  } catch {
    return '—';
  }
}

function formatTimestampIso(ts?: StockTransfer['createdAt']): string {
  if (!ts) return '';
  try {
    return ts.toDate().toISOString();
  } catch {
    return '';
  }
}

export function exportStockTransfersCsv(
  transfers: readonly StockTransfer[],
  locations: readonly StoreLocation[] = [],
): string {
  const locationsById = new Map<string, StoreLocation>();
  for (const loc of locations) {
    locationsById.set(loc.id, loc);
  }

  const header = [
    'Transfer #',
    'Status',
    'From Location',
    'From Code',
    'From Type',
    'To Location',
    'To Code',
    'To Type',
    'SKU Count',
    'Total Units',
    'SKUs',
    'Items & Quantities',
    'Stock Impact',
    'Created By',
    'Created At',
    'Shipped By',
    'Shipped At',
    'Received By',
    'Received At',
    'Cancelled By',
    'Cancelled At',
    'Notes',
  ];

  const rows = transfers.map((tr) => {
    const fromLoc = locationsById.get(tr.fromLocationId);
    const toLoc = locationsById.get(tr.toLocationId);
    const fromCode = fromLoc?.code ?? (tr.fromIsPrimary ? 'MAIN' : '');
    const fromType = fromLoc
      ? getLocationKindLabel(fromLoc.kind)
      : tr.fromIsPrimary
        ? 'Storefront'
        : '';
    const toCode = toLoc?.code ?? (tr.toIsPrimary ? 'MAIN' : '');
    const toType = toLoc
      ? getLocationKindLabel(toLoc.kind)
      : tr.toIsPrimary
        ? 'Storefront'
        : '';

    const skusList = tr.items.map((item) => item.sku).join('; ');
    const itemsSummary = tr.items
      .map((item) => `${item.sku} (${item.productName}) x${item.quantity}`)
      .join('; ');

    return [
      sanitizeCsvCell(tr.transferNumber),
      sanitizeCsvCell(getTransferStatusMeta(tr.status).label),
      sanitizeCsvCell(tr.fromLocationName),
      sanitizeCsvCell(fromCode),
      sanitizeCsvCell(fromType),
      sanitizeCsvCell(tr.toLocationName),
      sanitizeCsvCell(toCode),
      sanitizeCsvCell(toType),
      tr.items.length,
      tr.totalUnits,
      sanitizeCsvCell(skusList),
      sanitizeCsvCell(itemsSummary),
      sanitizeCsvCell(getTransferStockImpactLabel(tr.stockImpact)),
      sanitizeCsvCell(tr.createdByName),
      sanitizeCsvCell(formatTimestampIso(tr.createdAt)),
      sanitizeCsvCell(tr.shippedByName ?? ''),
      sanitizeCsvCell(formatTimestampIso(tr.shippedAt)),
      sanitizeCsvCell(tr.receivedByName ?? ''),
      sanitizeCsvCell(formatTimestampIso(tr.receivedAt)),
      sanitizeCsvCell(tr.cancelledByName ?? ''),
      sanitizeCsvCell(formatTimestampIso(tr.cancelledAt)),
      sanitizeCsvCell(tr.notes),
    ];
  });

  const ws = XLSX.utils.aoa_to_sheet([header, ...rows]);
  return XLSX.utils.sheet_to_csv(ws);
}
