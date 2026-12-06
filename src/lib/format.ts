import { Timestamp } from 'firebase/firestore';
import { CartItem, DiscountType, Order, Store } from '../types/pos';

export interface ResolvedReceiptBranding {
  businessName: string;
  tagline: string;
  logoUrl: string;
  address: string;
  phone: string;
  email: string;
  website: string;
  footerPrimary: string;
  footerSecondary: string;
}

export function resolveReceiptBranding(store: Store): ResolvedReceiptBranding {
  const logoUrl = (store.receiptLogoUrl || '').trim();
  const showLogo = store.receiptShowLogo ?? Boolean(logoUrl);
  const showAddress = store.receiptShowAddress ?? true;
  const showPhone = store.receiptShowPhone ?? true;
  const showEmail = store.receiptShowEmail ?? true;
  const showWebsite = store.receiptShowWebsite ?? true;

  return {
    businessName: (store.receiptBusinessName || '').trim() || store.name || 'My Store',
    tagline: (store.receiptTagline || '').trim(),
    logoUrl: showLogo ? logoUrl : '',
    address: showAddress ? (store.address || '').trim() : '',
    phone: showPhone ? (store.phone || '').trim() : '',
    email: showEmail ? (store.receiptEmail || '').trim() : '',
    website: showWebsite ? (store.receiptWebsite || '').trim() : '',
    footerPrimary: (store.receiptFooter || '').trim(),
    footerSecondary: (store.receiptFooterSecondary || '').trim(),
  };
}

export function formatCents(cents: number, currencySymbol = '$'): string {
  const negative = cents < 0;
  const abs = Math.abs(Math.round(cents));
  const dollars = (abs / 100).toFixed(2);
  return `${negative ? '-' : ''}${currencySymbol}${dollars}`;
}

export function parseCurrencyInputToCents(raw: string): number {
  const cleaned = raw.replace(/[^0-9.]/g, '');
  if (!cleaned) return 0;
  const parsed = Number.parseFloat(cleaned);
  if (Number.isNaN(parsed) || parsed < 0) return 0;
  return Math.round(parsed * 100);
}

export function formatTimestamp(ts?: Timestamp | null): string {
  if (!ts) return 'Just now';
  const date = ts.toDate();
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function formatDateShort(ts?: Timestamp | null): string {
  if (!ts) return 'Today';
  return ts.toDate().toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export function generateReceiptNumber(): string {
  const now = new Date();
  const y = now.getFullYear().toString().slice(-2);
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const rand = Math.floor(1000 + Math.random() * 9000);
  return `CL-${y}${m}${d}-${rand}`;
}

export function computeCartUnitPriceCents(item: CartItem): number {
  const delta = item.selectedModifiers.reduce((sum, mod) => sum + mod.priceDeltaCents, 0);
  return Math.max(0, item.basePriceCents + delta);
}

export function computeTicketTotals(params: {
  items: CartItem[];
  discountType: DiscountType;
  discountValue: number;
  taxRatePercent: number;
  taxExempt: boolean;
  tipCents: number;
}) {
  const subtotalCents = params.items.reduce((sum, item) => {
    return sum + computeCartUnitPriceCents(item) * item.qty;
  }, 0);

  let discountCents = 0;
  if (params.discountType === 'percent') {
    const pct = Math.min(100, Math.max(0, params.discountValue));
    discountCents = Math.round((subtotalCents * pct) / 100);
  } else if (params.discountType === 'fixed') {
    discountCents = Math.min(subtotalCents, Math.max(0, Math.round(params.discountValue)));
  }

  const taxableBase = Math.max(0, subtotalCents - discountCents);
  const effectiveTaxRate = params.taxExempt ? 0 : Math.max(0, params.taxRatePercent);
  const taxCents = Math.round((taxableBase * effectiveTaxRate) / 100);
  const tipCents = Math.max(0, Math.round(params.tipCents));
  const totalCents = taxableBase + taxCents + tipCents;

  return {
    subtotalCents,
    discountCents,
    taxableBase,
    effectiveTaxRate,
    taxCents,
    tipCents,
    totalCents,
  };
}

export function formatPlainTextReceipt(order: Order, store: Store): string {
  const branding = resolveReceiptBranding(store);
  const currencySymbol = store.currencySymbol || '$';
  const lines: string[] = [];
  lines.push(branding.businessName.toUpperCase());
  if (branding.tagline) lines.push(branding.tagline);
  if (branding.address) lines.push(branding.address);
  if (branding.phone) lines.push(branding.phone);
  if (branding.email) lines.push(branding.email);
  if (branding.website) lines.push(branding.website);
  lines.push('----------------------------------------');
  lines.push(`Receipt: ${order.receiptNumber}`);
  lines.push(`Date:    ${formatTimestamp(order.createdAt)}`);
  lines.push(`Cashier: ${order.cashierName}`);
  lines.push(`Status:  ${order.status.toUpperCase()}`);
  lines.push('----------------------------------------');
  for (const item of order.items) {
    lines.push(`${item.qty}x ${item.name}  ${formatCents(item.lineTotalCents, currencySymbol)}`);
    for (const mod of item.selectedModifiers) {
      const deltaStr = mod.priceDeltaCents > 0 ? ` (+${formatCents(mod.priceDeltaCents, currencySymbol)})` : '';
      lines.push(`   + ${mod.groupName}: ${mod.optionLabel}${deltaStr}`);
    }
    if (item.note) {
      lines.push(`   Note: ${item.note}`);
    }
  }
  lines.push('----------------------------------------');
  lines.push(`Subtotal: ${formatCents(order.subtotalCents, currencySymbol)}`);
  if (order.discountCents > 0) {
    lines.push(`Discount: -${formatCents(order.discountCents, currencySymbol)}`);
  }
  lines.push(`Tax (${order.taxRatePercent}%): ${formatCents(order.taxCents, currencySymbol)}`);
  if (order.tipCents > 0) {
    lines.push(`Tip:      ${formatCents(order.tipCents, currencySymbol)}`);
  }
  lines.push(`TOTAL:    ${formatCents(order.totalCents, currencySymbol)}`);
  lines.push('----------------------------------------');
  lines.push(`Payment:  ${order.paymentMethod.toUpperCase()}`);
  if (order.cardPaidCents > 0) lines.push(`Card:     ${formatCents(order.cardPaidCents, currencySymbol)}`);
  if (order.cashTenderedCents > 0) lines.push(`Cash:     ${formatCents(order.cashTenderedCents, currencySymbol)}`);
  if (order.changeDueCents > 0) lines.push(`Change:   ${formatCents(order.changeDueCents, currencySymbol)}`);
  if (order.orderNote) {
    lines.push(`Note: ${order.orderNote}`);
  }
  if (branding.footerPrimary || branding.footerSecondary) {
    lines.push('----------------------------------------');
    if (branding.footerPrimary) lines.push(branding.footerPrimary);
    if (branding.footerSecondary) lines.push(branding.footerSecondary);
  }
  return lines.join('\n');
}
