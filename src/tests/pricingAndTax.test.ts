import { describe, expect, it } from 'vitest';
import { formatCents, parseCurrencyInputToCents } from '../lib/format';
import { computeCartUnitPriceCents, computeTicketTotals } from '../lib/posMath';
import { CartItem } from '../types/pos';

function makeCartItem(overrides: Partial<CartItem> = {}): CartItem {
  return {
    cartKey: 'p1__',
    productId: 'p1',
    sku: 'SKU-1',
    name: 'Ceramic Mug',
    basePriceCents: 1800,
    selectedModifiers: [],
    note: '',
    qty: 1,
    trackInventory: true,
    maxStockQty: 10,
    ...overrides,
  };
}

describe('Pricing, Modifiers & Integer-Cent Precision', () => {
  it('computes modifier-adjusted unit prices accurately in integer cents', () => {
    const item = makeCartItem({
      basePriceCents: 1250,
      selectedModifiers: [
        { groupName: 'Size', optionLabel: 'Large', priceDeltaCents: 250 },
        { groupName: 'Gift', optionLabel: 'Box', priceDeltaCents: 300 },
      ],
    });
    expect(computeCartUnitPriceCents(item)).toBe(1800);
  });

  it('prevents IEEE-754 floating-point drift when parsing and formatting currency values', () => {
    const tenCents = parseCurrencyInputToCents('0.10');
    const twentyCents = parseCurrencyInputToCents('0.20');
    expect(tenCents).toBe(10);
    expect(twentyCents).toBe(20);
    expect(tenCents + twentyCents).toBe(30);
    expect(formatCents(tenCents + twentyCents, '$')).toBe('$0.30');

    expect(parseCurrencyInputToCents('$1,250.50')).toBe(125050);
    expect(parseCurrencyInputToCents('19.995')).toBe(2000);
    expect(parseCurrencyInputToCents('')).toBe(0);
    expect(parseCurrencyInputToCents('abc')).toBe(0);
    expect(formatCents(-450, '$')).toBe('-$4.50');
  });

  it('clamps negative inputs and caps percentage discounts at 100%', () => {
    const items = [makeCartItem({ basePriceCents: 2500, qty: 2 })];
    const totals = computeTicketTotals({
      items,
      discountType: 'percent',
      discountValue: 150,
      taxRatePercent: 10,
      taxExempt: false,
      tipCents: -200,
    });

    expect(totals.subtotalCents).toBe(5000);
    expect(totals.manualDiscountCents).toBe(5000);
    expect(totals.taxableBase).toBe(0);
    expect(totals.taxCents).toBe(0);
    expect(totals.tipCents).toBe(0);
    expect(totals.totalCents).toBe(0);
  });
});

describe('Tax Rounding & Discount Stacking', () => {
  it('applies half-up rounding on fractional tax rates and exact half-cent boundaries', () => {
    // 3399 * 8.25% = 280.4175 -> rounds to 280
    const lowFraction = computeTicketTotals({
      items: [
        makeCartItem({ basePriceCents: 1500, qty: 2 }),
        makeCartItem({ productId: 'p2', basePriceCents: 999, qty: 1 }),
      ],
      discountType: 'percent',
      discountValue: 15, // round(3999 * 0.15) = 600 -> taxable 3399
      taxRatePercent: 8.25,
      taxExempt: false,
      tipCents: 400,
    });
    expect(lowFraction.subtotalCents).toBe(3999);
    expect(lowFraction.manualDiscountCents).toBe(600);
    expect(lowFraction.taxableBase).toBe(3399);
    expect(lowFraction.taxCents).toBe(280);
    expect(lowFraction.totalCents).toBe(4079);

    // Exact .5 cent boundary: 10 cents * 5% = 0.5 -> 1 cent; 30 cents * 5% = 1.5 -> 2 cents
    const halfCentUp1 = computeTicketTotals({
      items: [makeCartItem({ basePriceCents: 10, qty: 1 })],
      discountType: 'none',
      discountValue: 0,
      taxRatePercent: 5,
      taxExempt: false,
      tipCents: 0,
    });
    expect(halfCentUp1.taxCents).toBe(1);
    expect(halfCentUp1.totalCents).toBe(11);

    const halfCentUp2 = computeTicketTotals({
      items: [makeCartItem({ basePriceCents: 30, qty: 1 })],
      discountType: 'none',
      discountValue: 0,
      taxRatePercent: 5,
      taxExempt: false,
      tipCents: 0,
    });
    expect(halfCentUp2.taxCents).toBe(2);
    expect(halfCentUp2.totalCents).toBe(32);

    // 1000 cents * 8.875% = 88.75 -> 89 cents
    const highFraction = computeTicketTotals({
      items: [makeCartItem({ basePriceCents: 1000, qty: 1 })],
      discountType: 'none',
      discountValue: 0,
      taxRatePercent: 8.875,
      taxExempt: false,
      tipCents: 0,
    });
    expect(highFraction.taxCents).toBe(89);
    expect(highFraction.totalCents).toBe(1089);
  });

  it('supports tax-exempt tickets and caps fixed + loyalty discounts at subtotal', () => {
    const items = [makeCartItem({ basePriceCents: 2000, qty: 1 })];
    const totals = computeTicketTotals({
      items,
      discountType: 'fixed',
      discountValue: 1500,
      loyaltyDiscountCents: 1000,
      taxRatePercent: 10,
      taxExempt: true,
      tipCents: 0,
    });

    expect(totals.manualDiscountCents).toBe(1500);
    expect(totals.loyaltyDiscountCents).toBe(500);
    expect(totals.discountCents).toBe(2000);
    expect(totals.taxableBase).toBe(0);
    expect(totals.effectiveTaxRate).toBe(0);
    expect(totals.taxCents).toBe(0);
    expect(totals.totalCents).toBe(0);
  });
});
