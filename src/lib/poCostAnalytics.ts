import { Order, Product, PurchaseOrder, Supplier } from '../types/pos';

export interface ProductMarginResult {
  hasCost: boolean;
  marginCents: number | null;
  marginPercent: number | null;
}

export function computeProductMargin(
  priceCents: number,
  costCents?: number | null,
): ProductMarginResult {
  if (costCents === undefined || costCents === null || !Number.isFinite(costCents) || costCents < 0) {
    return { hasCost: false, marginCents: null, marginPercent: null };
  }
  const cleanPrice = Math.max(0, Math.round(priceCents));
  const cleanCost = Math.max(0, Math.round(costCents));
  const marginCents = cleanPrice - cleanCost;
  const marginPercent =
    cleanPrice > 0 ? Math.round((marginCents / cleanPrice) * 1000) / 10 : null;
  return {
    hasCost: true,
    marginCents,
    marginPercent,
  };
}

export interface GrossMarginReport {
  netSalesCents: number;
  coveredSalesCents: number;
  estimatedCogsCents: number;
  grossProfitCents: number;
  grossMarginPercent: number | null;
  trackedUnits: number;
  totalSoldUnits: number;
  coveragePercent: number;
  uncostedSoldProductCount: number;
  catalogUncostedCount: number;
}

export function computeGrossMarginReport(
  orders: readonly Order[],
  products: readonly Product[],
): GrossMarginReport {
  const productsById = new Map(products.map((p) => [p.id, p]));
  const uncostedSoldIds = new Set<string>();

  let netSalesCents = 0;
  let coveredSalesCents = 0;
  let estimatedCogsCents = 0;
  let trackedUnits = 0;
  let totalSoldUnits = 0;

  for (const order of orders) {
    if (order.status === 'refunded') continue;

    const orderRefunded = Math.max(0, order.refundedCents ?? 0);
    const origExTip = Math.max(0, order.totalCents - order.tipCents);

    let orderNetKept = Math.max(0, order.subtotalCents - order.discountCents);
    if (order.status === 'partially_refunded' && orderRefunded > 0) {
      if (origExTip > 0 && orderRefunded <= origExTip) {
        const keptRatio = Math.max(0, origExTip - orderRefunded) / origExTip;
        const orderGrossKept = Math.round(order.subtotalCents * keptRatio);
        const orderDiscountKept = Math.round(order.discountCents * keptRatio);
        orderNetKept = Math.max(0, orderGrossKept - orderDiscountKept);
      } else {
        orderNetKept = 0;
      }
    }

    netSalesCents += orderNetKept;

    let orderKeptItemRawSum = 0;
    const keptItems: Array<{ productId: string; netQty: number; rawLineCents: number }> = [];
    for (const item of order.items) {
      const netQty = Math.max(0, item.qty - (item.returnedQty ?? 0));
      if (netQty <= 0) continue;
      const rawLineCents = Math.max(0, item.unitPriceCents * netQty);
      orderKeptItemRawSum += rawLineCents;
      keptItems.push({ productId: item.productId, netQty, rawLineCents });
    }

    for (const entry of keptItems) {
      totalSoldUnits += entry.netQty;
      const lineNetCents =
        orderKeptItemRawSum > 0
          ? Math.round((entry.rawLineCents / orderKeptItemRawSum) * orderNetKept)
          : 0;

      const product = productsById.get(entry.productId);
      if (
        product &&
        typeof product.costCents === 'number' &&
        Number.isFinite(product.costCents) &&
        product.costCents >= 0
      ) {
        trackedUnits += entry.netQty;
        estimatedCogsCents += entry.netQty * Math.round(product.costCents);
        coveredSalesCents += lineNetCents;
      } else {
        uncostedSoldIds.add(entry.productId);
      }
    }
  }

  const grossProfitCents = coveredSalesCents - estimatedCogsCents;
  const grossMarginPercent =
    coveredSalesCents > 0 ? Math.round((grossProfitCents / coveredSalesCents) * 1000) / 10 : null;
  const coveragePercent =
    totalSoldUnits > 0 ? Math.round((trackedUnits / totalSoldUnits) * 100) : 0;
  const catalogUncostedCount = products.filter(
    (p) => typeof p.costCents !== 'number' || !Number.isFinite(p.costCents) || p.costCents < 0,
  ).length;

  return {
    netSalesCents,
    coveredSalesCents,
    estimatedCogsCents,
    grossProfitCents,
    grossMarginPercent,
    trackedUnits,
    totalSoldUnits,
    coveragePercent,
    uncostedSoldProductCount: uncostedSoldIds.size,
    catalogUncostedCount,
  };
}

export interface VendorSpendBreakdownRow {
  key: string;
  supplierId: string | null;
  vendorName: string;
  poCount: number;
  openPoCount: number;
  orderedUnits: number;
  receivedUnits: number;
  fulfillmentPercent: number;
  receivedSpendCents: number;
  orderedValueCents: number;
  openCommitmentCents: number;
  leadTimeDays: number | null;
}

export interface PurchaseOrderCostSummary {
  scopedPoCount: number;
  openPoCount: number;
  orderedUnits: number;
  receivedUnits: number;
  fulfillmentPercent: number;
  receivedSpendCents: number;
  orderedValueCents: number;
  openCommitmentCents: number;
  missingCostLinesCount: number;
  vendorBreakdown: VendorSpendBreakdownRow[];
}

export function computePurchaseOrderCostSummary(params: {
  purchaseOrders: readonly PurchaseOrder[];
  suppliers: readonly Supplier[];
  startMs?: number | null;
  endMs?: number | null;
}): PurchaseOrderCostSummary {
  const suppliersById = new Map(params.suppliers.map((s) => [s.id, s]));
  const hasRange =
    typeof params.startMs === 'number' &&
    typeof params.endMs === 'number' &&
    Number.isFinite(params.startMs) &&
    Number.isFinite(params.endMs);

  let scopedPoCount = 0;
  let openPoCount = 0;
  let orderedUnits = 0;
  let receivedUnits = 0;
  let receivedSpendCents = 0;
  let orderedValueCents = 0;
  let openCommitmentCents = 0;
  let missingCostLinesCount = 0;

  const vendorMap = new Map<string, VendorSpendBreakdownRow>();

  const ensureVendorRow = (po: PurchaseOrder): VendorSpendBreakdownRow => {
    const matchedSupplier = po.supplierId ? suppliersById.get(po.supplierId) : undefined;
    const key = po.supplierId
      ? `sup:${po.supplierId}`
      : `name:${po.vendorName.trim().toLowerCase()}`;
    const existing = vendorMap.get(key);
    if (existing) return existing;

    const created: VendorSpendBreakdownRow = {
      key,
      supplierId: po.supplierId ?? null,
      vendorName: matchedSupplier?.name || po.vendorName,
      poCount: 0,
      openPoCount: 0,
      orderedUnits: 0,
      receivedUnits: 0,
      fulfillmentPercent: 0,
      receivedSpendCents: 0,
      orderedValueCents: 0,
      openCommitmentCents: 0,
      leadTimeDays: matchedSupplier ? matchedSupplier.leadTimeDays : null,
    };
    vendorMap.set(key, created);
    return created;
  };

  for (const po of params.purchaseOrders) {
    if (po.status === 'cancelled') continue;

    const poTimestampMs = po.createdAt
      ? po.createdAt.toDate().getTime()
      : po.receivedAt
        ? po.receivedAt.toDate().getTime()
        : null;

    const inScope =
      !hasRange ||
      poTimestampMs === null ||
      (poTimestampMs >= (params.startMs as number) && poTimestampMs <= (params.endMs as number));

    const isOpen = po.status === 'ordered' || po.status === 'partial';
    if (!inScope && !isOpen) continue;

    const vendorRow = ensureVendorRow(po);

    if (inScope) {
      scopedPoCount += 1;
      vendorRow.poCount += 1;
    }
    if (isOpen) {
      openPoCount += 1;
      vendorRow.openPoCount += 1;
    }

    for (const item of po.items) {
      const ordQty = Math.max(0, Math.round(item.orderedQty));
      const rcvQty = Math.max(0, Math.round(item.receivedQty));
      const hasUnitCost =
        typeof item.unitCostCents === 'number' &&
        Number.isFinite(item.unitCostCents) &&
        item.unitCostCents >= 0;
      const unitCost = hasUnitCost ? Math.round(item.unitCostCents as number) : 0;

      if (!hasUnitCost) {
        missingCostLinesCount += 1;
      }

      if (inScope) {
        const lineOrderedVal = ordQty * unitCost;
        const lineReceivedVal = rcvQty * unitCost;
        orderedUnits += ordQty;
        receivedUnits += rcvQty;
        orderedValueCents += lineOrderedVal;
        receivedSpendCents += lineReceivedVal;

        vendorRow.orderedUnits += ordQty;
        vendorRow.receivedUnits += rcvQty;
        vendorRow.orderedValueCents += lineOrderedVal;
        vendorRow.receivedSpendCents += lineReceivedVal;
      }

      if (isOpen && ordQty > rcvQty) {
        const remainingVal = (ordQty - rcvQty) * unitCost;
        openCommitmentCents += remainingVal;
        vendorRow.openCommitmentCents += remainingVal;
      }
    }
  }

  const fulfillmentPercent =
    orderedUnits > 0 ? Math.min(100, Math.round((receivedUnits / orderedUnits) * 100)) : 0;

  const vendorBreakdown = Array.from(vendorMap.values())
    .map((row) => ({
      ...row,
      fulfillmentPercent:
        row.orderedUnits > 0
          ? Math.min(100, Math.round((row.receivedUnits / row.orderedUnits) * 100))
          : 0,
    }))
    .sort(
      (a, b) =>
        b.receivedSpendCents +
        b.openCommitmentCents -
        (a.receivedSpendCents + a.openCommitmentCents) || b.poCount - a.poCount,
    );

  return {
    scopedPoCount,
    openPoCount,
    orderedUnits,
    receivedUnits,
    fulfillmentPercent,
    receivedSpendCents,
    orderedValueCents,
    openCommitmentCents,
    missingCostLinesCount,
    vendorBreakdown,
  };
}

export function filterLowStockProductsForSupplier(
  products: readonly Product[],
  supplierId?: string | null,
): Product[] {
  const lowItems = products.filter(
    (p) => p.active && p.trackInventory && p.stockQty <= p.lowStockThreshold,
  );
  if (!supplierId) return lowItems;
  return lowItems.filter((p) => p.defaultSupplierId === supplierId);
}

export type SupplierComparisonSortMode = 'spend_desc' | 'margin_desc' | 'margin_asc';

export interface SupplierSpendMarginRow {
  key: string;
  supplierId: string | null;
  vendorName: string;
  leadTimeDays: number | null;
  poCount: number;
  openPoCount: number;
  assignedSkuCount: number;
  receivedSpendCents: number;
  openCommitmentCents: number;
  totalSpendExposureCents: number;
  coveredSalesCents: number;
  estimatedCogsCents: number;
  grossProfitCents: number;
  avgMarginPercent: number | null;
  costedSoldUnits: number;
  uncostedSoldUnits: number;
  marginStatus: 'computed' | 'missing_cost' | 'no_sales';
}

export interface SupplierSpendMarginComparison {
  rows: SupplierSpendMarginRow[];
  maxSpendExposureCents: number;
  maxAbsMarginPercent: number;
  totalSpendExposureCents: number;
  suppliersWithMarginCount: number;
}

export function sortSupplierComparisonRows(
  rows: readonly SupplierSpendMarginRow[],
  sortMode: SupplierComparisonSortMode,
): SupplierSpendMarginRow[] {
  const copy = [...rows];
  if (sortMode === 'spend_desc') {
    return copy.sort(
      (a, b) =>
        b.totalSpendExposureCents - a.totalSpendExposureCents ||
        (b.avgMarginPercent ?? -Infinity) - (a.avgMarginPercent ?? -Infinity) ||
        b.assignedSkuCount - a.assignedSkuCount ||
        a.vendorName.localeCompare(b.vendorName),
    );
  }

  return copy.sort((a, b) => {
    const aHas = a.avgMarginPercent !== null;
    const bHas = b.avgMarginPercent !== null;
    if (aHas !== bHas) return aHas ? -1 : 1;
    if (aHas && bHas) {
      const diff =
        sortMode === 'margin_desc'
          ? (b.avgMarginPercent as number) - (a.avgMarginPercent as number)
          : (a.avgMarginPercent as number) - (b.avgMarginPercent as number);
      if (diff !== 0) return diff;
    }
    return (
      b.totalSpendExposureCents - a.totalSpendExposureCents ||
      a.vendorName.localeCompare(b.vendorName)
    );
  });
}

export function computeSupplierSpendMarginComparison(params: {
  orders: readonly Order[];
  products: readonly Product[];
  purchaseOrders: readonly PurchaseOrder[];
  suppliers: readonly Supplier[];
  poSummary?: PurchaseOrderCostSummary;
  startMs?: number | null;
  endMs?: number | null;
}): SupplierSpendMarginComparison {
  const poSummary =
    params.poSummary ??
    computePurchaseOrderCostSummary({
      purchaseOrders: params.purchaseOrders,
      suppliers: params.suppliers,
      startMs: params.startMs,
      endMs: params.endMs,
    });

  const suppliersById = new Map(params.suppliers.map((s) => [s.id, s]));
  const suppliersByLowerName = new Map<string, Supplier>();
  for (const supplier of params.suppliers) {
    const normalized = supplier.name.trim().toLowerCase();
    if (normalized && !suppliersByLowerName.has(normalized)) {
      suppliersByLowerName.set(normalized, supplier);
    }
  }

  const rowMap = new Map<string, SupplierSpendMarginRow>();

  const ensureRow = (
    key: string,
    supplierId: string | null,
    vendorName: string,
    leadTimeDays: number | null,
  ): SupplierSpendMarginRow => {
    const existing = rowMap.get(key);
    if (existing) return existing;
    const created: SupplierSpendMarginRow = {
      key,
      supplierId,
      vendorName,
      leadTimeDays,
      poCount: 0,
      openPoCount: 0,
      assignedSkuCount: 0,
      receivedSpendCents: 0,
      openCommitmentCents: 0,
      totalSpendExposureCents: 0,
      coveredSalesCents: 0,
      estimatedCogsCents: 0,
      grossProfitCents: 0,
      avgMarginPercent: null,
      costedSoldUnits: 0,
      uncostedSoldUnits: 0,
      marginStatus: 'no_sales',
    };
    rowMap.set(key, created);
    return created;
  };

  for (const poRow of poSummary.vendorBreakdown) {
    const row = ensureRow(poRow.key, poRow.supplierId, poRow.vendorName, poRow.leadTimeDays);
    row.poCount = poRow.poCount;
    row.openPoCount = poRow.openPoCount;
    row.receivedSpendCents = poRow.receivedSpendCents;
    row.openCommitmentCents = poRow.openCommitmentCents;
    row.totalSpendExposureCents = poRow.receivedSpendCents + poRow.openCommitmentCents;
  }

  const productSupplierKeyById = new Map<string, string>();
  const productsById = new Map<string, Product>();

  const resolveProductSupplier = (
    product: Product,
  ): { key: string; supplierId: string | null; vendorName: string; leadTimeDays: number | null } | null => {
    if (product.defaultSupplierId) {
      const matched = suppliersById.get(product.defaultSupplierId);
      return {
        key: `sup:${product.defaultSupplierId}`,
        supplierId: product.defaultSupplierId,
        vendorName: matched?.name || product.defaultSupplierName?.trim() || 'Assigned Supplier',
        leadTimeDays: matched ? matched.leadTimeDays : null,
      };
    }

    const trimmedName = product.defaultSupplierName?.trim();
    if (!trimmedName) return null;
    const lowerName = trimmedName.toLowerCase();
    const matchedByName = suppliersByLowerName.get(lowerName);
    if (matchedByName) {
      return {
        key: `sup:${matchedByName.id}`,
        supplierId: matchedByName.id,
        vendorName: matchedByName.name,
        leadTimeDays: matchedByName.leadTimeDays,
      };
    }
    return {
      key: `name:${lowerName}`,
      supplierId: null,
      vendorName: trimmedName,
      leadTimeDays: null,
    };
  };

  for (const product of params.products) {
    productsById.set(product.id, product);
    const resolved = resolveProductSupplier(product);
    if (!resolved) continue;
    const row = ensureRow(
      resolved.key,
      resolved.supplierId,
      resolved.vendorName,
      resolved.leadTimeDays,
    );
    row.assignedSkuCount += 1;
    productSupplierKeyById.set(product.id, resolved.key);
  }

  for (const order of params.orders) {
    if (order.status === 'refunded') continue;

    const orderRefunded = Math.max(0, order.refundedCents ?? 0);
    const origExTip = Math.max(0, order.totalCents - order.tipCents);

    let orderNetKept = Math.max(0, order.subtotalCents - order.discountCents);
    if (order.status === 'partially_refunded' && orderRefunded > 0) {
      if (origExTip > 0 && orderRefunded <= origExTip) {
        const keptRatio = Math.max(0, origExTip - orderRefunded) / origExTip;
        const orderGrossKept = Math.round(order.subtotalCents * keptRatio);
        const orderDiscountKept = Math.round(order.discountCents * keptRatio);
        orderNetKept = Math.max(0, orderGrossKept - orderDiscountKept);
      } else {
        orderNetKept = 0;
      }
    }

    let orderKeptItemRawSum = 0;
    const keptItems: Array<{ productId: string; netQty: number; rawLineCents: number }> = [];
    for (const item of order.items) {
      const netQty = Math.max(0, item.qty - (item.returnedQty ?? 0));
      if (netQty <= 0) continue;
      const rawLineCents = Math.max(0, item.unitPriceCents * netQty);
      orderKeptItemRawSum += rawLineCents;
      keptItems.push({ productId: item.productId, netQty, rawLineCents });
    }

    for (const entry of keptItems) {
      const supplierKey = productSupplierKeyById.get(entry.productId);
      if (!supplierKey) continue;
      const row = rowMap.get(supplierKey);
      if (!row) continue;

      const lineNetCents =
        orderKeptItemRawSum > 0
          ? Math.round((entry.rawLineCents / orderKeptItemRawSum) * orderNetKept)
          : 0;

      const product = productsById.get(entry.productId);
      if (
        product &&
        typeof product.costCents === 'number' &&
        Number.isFinite(product.costCents) &&
        product.costCents >= 0
      ) {
        row.costedSoldUnits += entry.netQty;
        row.estimatedCogsCents += entry.netQty * Math.round(product.costCents);
        row.coveredSalesCents += lineNetCents;
      } else {
        row.uncostedSoldUnits += entry.netQty;
      }
    }
  }

  const rows: SupplierSpendMarginRow[] = [];
  let maxSpendExposureCents = 0;
  let maxAbsMarginPercent = 0;
  let totalSpendExposureCents = 0;
  let suppliersWithMarginCount = 0;

  for (const row of rowMap.values()) {
    const hasPoActivity =
      row.poCount > 0 ||
      row.openPoCount > 0 ||
      row.receivedSpendCents > 0 ||
      row.openCommitmentCents > 0;
    if (!hasPoActivity && row.assignedSkuCount === 0) continue;

    row.grossProfitCents = row.coveredSalesCents - row.estimatedCogsCents;
    row.avgMarginPercent =
      row.coveredSalesCents > 0
        ? Math.round((row.grossProfitCents / row.coveredSalesCents) * 1000) / 10
        : null;

    if (row.avgMarginPercent !== null) {
      row.marginStatus = 'computed';
      suppliersWithMarginCount += 1;
      maxAbsMarginPercent = Math.max(maxAbsMarginPercent, Math.abs(row.avgMarginPercent));
    } else if (row.uncostedSoldUnits > 0) {
      row.marginStatus = 'missing_cost';
    } else {
      row.marginStatus = 'no_sales';
    }

    maxSpendExposureCents = Math.max(maxSpendExposureCents, row.totalSpendExposureCents);
    totalSpendExposureCents += row.totalSpendExposureCents;
    rows.push(row);
  }

  return {
    rows: sortSupplierComparisonRows(rows, 'spend_desc'),
    maxSpendExposureCents,
    maxAbsMarginPercent: Math.max(100, maxAbsMarginPercent),
    totalSpendExposureCents,
    suppliersWithMarginCount,
  };
}

