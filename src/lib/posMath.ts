import {
  CartItem,
  DEFAULT_LOYALTY_CONFIG,
  DiscountType,
  Order,
  RefundEventItem,
  Store,
} from '../types/pos';

export interface LoyaltyConfig {
  enabled: boolean;
  pointsPerUnit: number;
  redeemPointsBlock: number;
  redeemValueCents: number;
}

export function resolveLoyaltyConfig(store?: Partial<Store> | null): LoyaltyConfig {
  return {
    enabled: store?.loyaltyEnabled ?? DEFAULT_LOYALTY_CONFIG.enabled,
    pointsPerUnit: Math.min(
      100,
      Math.max(0, Math.round(store?.loyaltyPointsPerUnit ?? DEFAULT_LOYALTY_CONFIG.pointsPerUnit)),
    ),
    redeemPointsBlock: Math.min(
      100000,
      Math.max(
        1,
        Math.round(store?.loyaltyRedeemPointsBlock ?? DEFAULT_LOYALTY_CONFIG.redeemPointsBlock),
      ),
    ),
    redeemValueCents: Math.min(
      1000000,
      Math.max(
        0,
        Math.round(store?.loyaltyRedeemValueCents ?? DEFAULT_LOYALTY_CONFIG.redeemValueCents),
      ),
    ),
  };
}

export function computeCartUnitPriceCents(item: Pick<CartItem, 'basePriceCents' | 'selectedModifiers'>): number {
  const delta = item.selectedModifiers.reduce((sum, mod) => sum + mod.priceDeltaCents, 0);
  return Math.max(0, Math.round(item.basePriceCents) + Math.round(delta));
}

export function computeTicketTotals(params: {
  items: Array<Pick<CartItem, 'basePriceCents' | 'selectedModifiers' | 'qty'>>;
  discountType: DiscountType;
  discountValue: number;
  loyaltyDiscountCents?: number;
  taxRatePercent: number;
  taxExempt: boolean;
  tipCents: number;
}) {
  const subtotalCents = params.items.reduce((sum, item) => {
    const qty = Math.max(0, Math.round(item.qty));
    return sum + computeCartUnitPriceCents(item) * qty;
  }, 0);

  let manualDiscountCents = 0;
  if (params.discountType === 'percent') {
    const pct = Math.min(100, Math.max(0, params.discountValue));
    manualDiscountCents = Math.round((subtotalCents * pct) / 100);
  } else if (params.discountType === 'fixed') {
    manualDiscountCents = Math.min(subtotalCents, Math.max(0, Math.round(params.discountValue)));
  }

  const remainingAfterManual = Math.max(0, subtotalCents - manualDiscountCents);
  const appliedLoyaltyDiscountCents = Math.min(
    remainingAfterManual,
    Math.max(0, Math.round(params.loyaltyDiscountCents ?? 0)),
  );
  const discountCents = manualDiscountCents + appliedLoyaltyDiscountCents;

  const taxableBase = Math.max(0, subtotalCents - discountCents);
  const effectiveTaxRate = params.taxExempt ? 0 : Math.max(0, params.taxRatePercent);
  const taxCents = Math.round((taxableBase * effectiveTaxRate) / 100);
  const tipCents = Math.max(0, Math.round(params.tipCents));
  const totalCents = taxableBase + taxCents + tipCents;

  return {
    subtotalCents,
    manualDiscountCents,
    loyaltyDiscountCents: appliedLoyaltyDiscountCents,
    discountCents,
    taxableBase,
    effectiveTaxRate,
    taxCents,
    tipCents,
    totalCents,
  };
}

export function computeMaxRedeemableLoyaltyBlocks(params: {
  customerPointsBalance: number;
  redeemableSubtotalCents: number;
  config: LoyaltyConfig;
}): number {
  const { customerPointsBalance, redeemableSubtotalCents, config } = params;
  if (!config.enabled || config.redeemValueCents <= 0 || config.redeemPointsBlock <= 0) {
    return 0;
  }
  const byPoints = Math.floor(Math.max(0, customerPointsBalance) / config.redeemPointsBlock);
  const bySubtotal = Math.floor(Math.max(0, redeemableSubtotalCents) / config.redeemValueCents);
  return Math.max(0, Math.min(byPoints, bySubtotal));
}

export function computeLoyaltyRedemption(params: {
  customerPointsBalance: number;
  redeemableSubtotalCents: number;
  requestedBlocks: number;
  config: LoyaltyConfig;
}): { blocksApplied: number; pointsToRedeem: number; discountCents: number } {
  const maxBlocks = computeMaxRedeemableLoyaltyBlocks({
    customerPointsBalance: params.customerPointsBalance,
    redeemableSubtotalCents: params.redeemableSubtotalCents,
    config: params.config,
  });
  const blocksApplied = Math.min(maxBlocks, Math.max(0, Math.floor(params.requestedBlocks)));
  return {
    blocksApplied,
    pointsToRedeem: blocksApplied * params.config.redeemPointsBlock,
    discountCents: blocksApplied * params.config.redeemValueCents,
  };
}

export function computeLoyaltyPointsEarned(params: {
  netTaxableSalesCents: number;
  config: LoyaltyConfig;
}): number {
  if (!params.config.enabled || params.config.pointsPerUnit <= 0) return 0;
  const wholeUnits = Math.floor(Math.max(0, params.netTaxableSalesCents) / 100);
  return wholeUnits * params.config.pointsPerUnit;
}

export interface PartialRefundCalculation {
  selectedCount: number;
  isFullRemainingReturn: boolean;
  itemsToReturn: RefundEventItem[];
  grossItemsCents: number;
  discountShareCents: number;
  netMerchandiseRefundCents: number;
  taxRefundCents: number;
  tipRefundCents: number;
  totalRefundCents: number;
  refundCashCents: number;
  refundCardCents: number;
  pointsClawedBack: number;
  nextStatus: 'completed' | 'partially_refunded' | 'refunded';
}

export function computePartialRefundBreakdown(params: {
  order: Pick<
    Order,
    | 'items'
    | 'subtotalCents'
    | 'discountCents'
    | 'taxCents'
    | 'tipCents'
    | 'totalCents'
    | 'paymentMethod'
    | 'cardPaidCents'
    | 'refundedCents'
    | 'refundedCashCents'
    | 'refundedCardCents'
    | 'loyaltyPointsEarned'
    | 'refundEvents'
  >;
  returnQtyByIndex: Record<number, number>;
  includeTip?: boolean;
}): PartialRefundCalculation {
  const { order, returnQtyByIndex, includeTip = false } = params;

  const itemsToReturn: RefundEventItem[] = [];
  let selectedCount = 0;
  let totalRemainingBefore = 0;
  let totalReturnedNow = 0;
  let grossItemsCents = 0;

  order.items.forEach((item, idx) => {
    const alreadyReturned = Math.max(0, item.returnedQty ?? 0);
    const remaining = Math.max(0, item.qty - alreadyReturned);
    totalRemainingBefore += remaining;

    const requested = Math.max(0, Math.round(returnQtyByIndex[idx] ?? 0));
    const qtyNow = Math.min(remaining, requested);

    if (qtyNow > 0) {
      selectedCount += qtyNow;
      totalReturnedNow += qtyNow;
      const refundLineCents = item.unitPriceCents * qtyNow;
      grossItemsCents += refundLineCents;
      itemsToReturn.push({
        productId: item.productId,
        sku: item.sku,
        name: item.name,
        qty: qtyNow,
        refundLineCents,
      });
    }
  });

  const isFullRemainingReturn = totalRemainingBefore > 0 && totalReturnedNow === totalRemainingBefore;

  if (selectedCount === 0) {
    return {
      selectedCount: 0,
      isFullRemainingReturn: false,
      itemsToReturn: [],
      grossItemsCents: 0,
      discountShareCents: 0,
      netMerchandiseRefundCents: 0,
      taxRefundCents: 0,
      tipRefundCents: 0,
      totalRefundCents: 0,
      refundCashCents: 0,
      refundCardCents: 0,
      pointsClawedBack: 0,
      nextStatus: (order.refundedCents ?? 0) > 0 ? 'partially_refunded' : 'completed',
    };
  }

  const alreadyRefundedTotal = Math.max(0, order.refundedCents ?? 0);
  const orderExTip = Math.max(0, order.totalCents - order.tipCents);
  const remainingRefundableTotal = Math.max(0, order.totalCents - alreadyRefundedTotal);
  const remainingExTip = Math.max(0, orderExTip - alreadyRefundedTotal);

  let discountShareCents = 0;
  let netMerchandiseRefundCents = 0;
  let taxRefundCents = 0;
  let tipRefundCents = 0;
  let totalRefundCents = 0;

  if (isFullRemainingReturn) {
    tipRefundCents = includeTip
      ? Math.max(0, remainingRefundableTotal - remainingExTip)
      : 0;
    totalRefundCents = Math.min(remainingRefundableTotal, remainingExTip + tipRefundCents);
    discountShareCents =
      order.subtotalCents > 0
        ? Math.min(grossItemsCents, Math.round((grossItemsCents * order.discountCents) / order.subtotalCents))
        : 0;
    netMerchandiseRefundCents = Math.max(0, grossItemsCents - discountShareCents);
    taxRefundCents = Math.max(0, remainingExTip - netMerchandiseRefundCents);
  } else {
    discountShareCents =
      order.subtotalCents > 0
        ? Math.min(grossItemsCents, Math.round((grossItemsCents * order.discountCents) / order.subtotalCents))
        : 0;
    netMerchandiseRefundCents = Math.max(0, grossItemsCents - discountShareCents);
    const originalTaxable = Math.max(0, order.subtotalCents - order.discountCents);
    taxRefundCents =
      order.taxCents > 0 && originalTaxable > 0
        ? Math.round((netMerchandiseRefundCents * order.taxCents) / originalTaxable)
        : 0;
    totalRefundCents = Math.min(remainingExTip, netMerchandiseRefundCents + taxRefundCents);
  }

  const origCard = Math.max(0, order.cardPaidCents);
  const origCash = Math.max(0, order.totalCents - origCard);
  const alreadyCashRefunded = Math.max(0, order.refundedCashCents ?? 0);
  const alreadyCardRefunded = Math.max(0, order.refundedCardCents ?? 0);
  const remainingCard = Math.max(0, origCard - alreadyCardRefunded);
  const remainingCash = Math.max(0, origCash - alreadyCashRefunded);

  let refundCardCents = 0;
  let refundCashCents = 0;
  if (order.paymentMethod === 'cash') {
    refundCashCents = Math.min(totalRefundCents, remainingCash);
    refundCardCents = Math.max(0, totalRefundCents - refundCashCents);
  } else if (order.paymentMethod === 'card') {
    refundCardCents = Math.min(totalRefundCents, remainingCard);
    refundCashCents = Math.max(0, totalRefundCents - refundCardCents);
  } else {
    // Split tender: refund card portion first to protect physical drawer cash
    refundCardCents = Math.min(totalRefundCents, remainingCard);
    refundCashCents = Math.min(remainingCash, Math.max(0, totalRefundCents - refundCardCents));
  }

  const earnedPoints = Math.max(0, order.loyaltyPointsEarned ?? 0);
  const priorClawedBack = (order.refundEvents ?? []).reduce(
    (s, evt) => s + Math.max(0, evt.pointsClawedBack || 0),
    0,
  );
  const remainingPointsOnOrder = Math.max(0, earnedPoints - priorClawedBack);
  let pointsClawedBack = 0;
  if (remainingPointsOnOrder > 0) {
    if (isFullRemainingReturn) {
      pointsClawedBack = remainingPointsOnOrder;
    } else if (orderExTip > 0) {
      pointsClawedBack = Math.min(
        remainingPointsOnOrder,
        Math.round((earnedPoints * Math.max(0, totalRefundCents - tipRefundCents)) / orderExTip),
      );
    }
  }

  const nextStatus = isFullRemainingReturn ? 'refunded' : 'partially_refunded';

  return {
    selectedCount,
    isFullRemainingReturn,
    itemsToReturn,
    grossItemsCents,
    discountShareCents,
    netMerchandiseRefundCents,
    taxRefundCents,
    tipRefundCents,
    totalRefundCents,
    refundCashCents,
    refundCardCents,
    pointsClawedBack,
    nextStatus,
  };
}

export function computeExpectedDrawerCashCents(params: {
  openingCashCents: number;
  cashSalesCents: number;
  paidInCents?: number;
  paidOutCents?: number;
  cashRefundedCents?: number;
}): number {
  const expected =
    Math.round(params.openingCashCents) +
    Math.round(params.cashSalesCents) +
    Math.round(params.paidInCents ?? 0) -
    Math.round(params.paidOutCents ?? 0) -
    Math.round(params.cashRefundedCents ?? 0);
  return Math.max(0, expected);
}
