import { Timestamp } from 'firebase/firestore';
import { Order, Store } from '../types/pos';
import { computeCartUnitPriceCents, computeTicketTotals } from './posMath';

export { computeCartUnitPriceCents, computeTicketTotals };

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
  if (order.customerName) {
    lines.push(`Customer:${order.customerName}`);
  }
  lines.push(`Status:  ${order.status.replace('_', ' ').toUpperCase()}`);
  lines.push('----------------------------------------');
  for (const item of order.items) {
    const returnedSuffix = item.returnedQty && item.returnedQty > 0 ? ` (${item.returnedQty} returned)` : '';
    lines.push(`${item.qty}x ${item.name}${returnedSuffix}  ${formatCents(item.lineTotalCents, currencySymbol)}`);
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
  if ((order.loyaltyDiscountCents ?? 0) > 0) {
    lines.push(`  (Includes Loyalty Reward: -${formatCents(order.loyaltyDiscountCents ?? 0, currencySymbol)})`);
  }
  lines.push(`Tax (${order.taxRatePercent}%): ${formatCents(order.taxCents, currencySymbol)}`);
  if (order.tipCents > 0) {
    lines.push(`Tip:      ${formatCents(order.tipCents, currencySymbol)}`);
  }
  lines.push(`TOTAL:    ${formatCents(order.totalCents, currencySymbol)}`);
  if ((order.refundedCents ?? 0) > 0) {
    lines.push(`REFUNDED: -${formatCents(order.refundedCents ?? 0, currencySymbol)}`);
    lines.push(`NET PAID: ${formatCents(Math.max(0, order.totalCents - (order.refundedCents ?? 0)), currencySymbol)}`);
  }
  lines.push('----------------------------------------');
  lines.push(`Payment:  ${order.paymentMethod.toUpperCase()}`);
  if (order.cardPaidCents > 0) lines.push(`Card:     ${formatCents(order.cardPaidCents, currencySymbol)}`);
  if (order.cashTenderedCents > 0) lines.push(`Cash:     ${formatCents(order.cashTenderedCents, currencySymbol)}`);
  if (order.changeDueCents > 0) lines.push(`Change:   ${formatCents(order.changeDueCents, currencySymbol)}`);
  if ((order.loyaltyPointsEarned ?? 0) > 0 || (order.loyaltyPointsRedeemed ?? 0) > 0) {
    lines.push('----------------------------------------');
    if ((order.loyaltyPointsRedeemed ?? 0) > 0) {
      lines.push(`Points Redeemed: -${order.loyaltyPointsRedeemed} pts`);
    }
    if ((order.loyaltyPointsEarned ?? 0) > 0) {
      lines.push(`Points Earned:   +${order.loyaltyPointsEarned} pts`);
    }
  }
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
