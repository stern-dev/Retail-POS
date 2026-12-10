import {
  Product,
  PurchaseOrder,
  PurchaseOrderItem,
  SCHEMA_LIMITS,
} from '../types/pos';

export interface ReceivingLineState {
  productId: string;
  sku: string;
  barcode?: string;
  productName: string;
  orderedQty: number;
  previouslyReceivedQty: number;
  pendingReceiveQty: number;
  unitCostCents?: number;
  isExtra: boolean;
}

export interface PurchaseOrderProgress {
  totalOrdered: number;
  totalReceived: number;
  remainingUnits: number;
  percentComplete: number;
  extraItemCount: number;
}

export function generatePurchaseOrderNumber(now = new Date()): string {
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  const suffix = Math.floor(1000 + Math.random() * 9000);
  return `PO-${mm}${dd}-${suffix}`;
}

export function computePurchaseOrderProgress(po: PurchaseOrder): PurchaseOrderProgress {
  let totalOrdered = 0;
  let totalReceived = 0;
  let remainingUnits = 0;
  let extraItemCount = 0;

  for (const item of po.items) {
    const ordered = Math.max(0, Math.round(item.orderedQty));
    const received = Math.max(0, Math.round(item.receivedQty));
    totalOrdered += ordered;
    totalReceived += received;
    if (ordered > received) {
      remainingUnits += ordered - received;
    }
    if (item.isExtra) {
      extraItemCount += 1;
    }
  }

  const denominator = totalOrdered > 0 ? totalOrdered : totalReceived;
  const percentComplete =
    denominator === 0 ? 0 : Math.min(100, Math.round((totalReceived / denominator) * 100));

  return {
    totalOrdered,
    totalReceived,
    remainingUnits,
    percentComplete,
    extraItemCount,
  };
}

export function buildInitialReceivingLines(po: PurchaseOrder): ReceivingLineState[] {
  return po.items.map((item) => ({
    productId: item.productId,
    sku: item.sku,
    barcode: item.barcode,
    productName: item.productName,
    orderedQty: Math.max(0, Math.round(item.orderedQty)),
    previouslyReceivedQty: Math.max(0, Math.round(item.receivedQty)),
    pendingReceiveQty: 0,
    unitCostCents: item.unitCostCents,
    isExtra: Boolean(item.isExtra),
  }));
}

export type ReceivingScanResolution =
  | {
      status: 'incremented_existing';
      nextLines: ReceivingLineState[];
      matchedLineIndex: number;
    }
  | {
      status: 'needs_extra_confirmation';
      nextLines: ReceivingLineState[];
      matchedLineIndex: -1;
    };

export function applyReceivingScanToLines(
  lines: ReceivingLineState[],
  scannedProduct: Product,
  incrementBy = 1,
): ReceivingScanResolution {
  const qty = Math.max(1, Math.round(incrementBy));
  const idx = lines.findIndex((line) => line.productId === scannedProduct.id);

  if (idx === -1) {
    return {
      status: 'needs_extra_confirmation',
      nextLines: lines,
      matchedLineIndex: -1,
    };
  }

  const nextLines = lines.map((line, i) =>
    i === idx
      ? {
          ...line,
          pendingReceiveQty: Math.min(1000000, line.pendingReceiveQty + qty),
        }
      : line,
  );

  return {
    status: 'incremented_existing',
    nextLines,
    matchedLineIndex: idx,
  };
}

export function addExtraReceivingItem(
  lines: ReceivingLineState[],
  product: Product,
  initialPendingQty = 1,
): ReceivingLineState[] {
  const qty = Math.max(1, Math.round(initialPendingQty));
  const existingIdx = lines.findIndex((line) => line.productId === product.id);
  if (existingIdx !== -1) {
    return lines.map((line, i) =>
      i === existingIdx
        ? {
            ...line,
            pendingReceiveQty: Math.min(1000000, line.pendingReceiveQty + qty),
          }
        : line,
    );
  }

  if (lines.length >= SCHEMA_LIMITS.PO_ITEMS_MAX) {
    return lines;
  }

  return [
    ...lines,
    {
      productId: product.id,
      sku: product.sku,
      barcode: product.barcode || '',
      productName: product.name,
      orderedQty: 0,
      previouslyReceivedQty: 0,
      pendingReceiveQty: qty,
      ...(typeof product.costCents === 'number' &&
      Number.isFinite(product.costCents) &&
      product.costCents >= 0
        ? { unitCostCents: Math.min(100000000, Math.round(product.costCents)) }
        : {}),
      isExtra: true,
    },
  ];
}

export interface ReceivingStockUpdatePlan {
  productId: string;
  sku: string;
  productName: string;
  previousQty: number;
  deltaQty: number;
  newQty: number;
  trackInventory: boolean;
}

export interface ReceivingCommitPlan {
  updatedItems: PurchaseOrderItem[];
  stockUpdates: ReceivingStockUpdatePlan[];
  productCostUpdates: Array<{ productId: string; unitCostCents: number }>;
  totalUnitsReceived: number;
  extraItemsAdded: number;
  nextStatus: 'partial' | 'received';
}

export function computeReceivingCommitPlan(params: {
  lines: ReceivingLineState[];
  productsById: Map<string, Product>;
  markComplete?: boolean;
}): ReceivingCommitPlan {
  const updatedItems: PurchaseOrderItem[] = [];
  const stockUpdates: ReceivingStockUpdatePlan[] = [];
  const productCostUpdates: Array<{ productId: string; unitCostCents: number }> = [];
  let totalUnitsReceived = 0;
  let extraItemsAdded = 0;

  for (const line of params.lines.slice(0, SCHEMA_LIMITS.PO_ITEMS_MAX)) {
    const pending = Math.max(0, Math.round(line.pendingReceiveQty));
    const prevRcvd = Math.max(0, Math.round(line.previouslyReceivedQty));
    const nextRcvd = Math.min(1000000, prevRcvd + pending);
    const cleanCost =
      typeof line.unitCostCents === 'number' &&
      Number.isFinite(line.unitCostCents) &&
      line.unitCostCents >= 0
        ? Math.min(100000000, Math.round(line.unitCostCents))
        : undefined;

    const item: PurchaseOrderItem = {
      productId: line.productId,
      sku: line.sku,
      productName: line.productName,
      orderedQty: Math.max(0, Math.round(line.orderedQty)),
      receivedQty: nextRcvd,
      ...(line.barcode ? { barcode: line.barcode } : {}),
      ...(cleanCost !== undefined ? { unitCostCents: cleanCost } : {}),
      ...(line.isExtra ? { isExtra: true } : {}),
    };
    updatedItems.push(item);

    if (cleanCost !== undefined && (pending > 0 || prevRcvd > 0)) {
      productCostUpdates.push({
        productId: line.productId,
        unitCostCents: cleanCost,
      });
    }

    if (pending > 0) {
      totalUnitsReceived += pending;
      if (line.isExtra && prevRcvd === 0) {
        extraItemsAdded += 1;
      }

      const product = params.productsById.get(line.productId);
      const trackInventory = product ? Boolean(product.trackInventory) : true;
      const previousQty = Math.max(0, Math.round(product?.stockQty ?? 0));
      const newQty = Math.min(1000000, previousQty + pending);
      const actualDelta = newQty - previousQty;

      if (trackInventory && actualDelta > 0) {
        stockUpdates.push({
          productId: line.productId,
          sku: line.sku,
          productName: line.productName,
          previousQty,
          deltaQty: actualDelta,
          newQty,
          trackInventory,
        });
      }
    }
  }

  const allOrderedFulfilled =
    updatedItems.length > 0 &&
    updatedItems.every((item) => item.isExtra || item.receivedQty >= item.orderedQty);

  const nextStatus: 'partial' | 'received' =
    params.markComplete || allOrderedFulfilled ? 'received' : 'partial';

  return {
    updatedItems,
    stockUpdates,
    productCostUpdates,
    totalUnitsReceived,
    extraItemsAdded,
    nextStatus,
  };
}
