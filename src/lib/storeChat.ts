import type { StoreRole } from '../types/pos.ts';

export type AssistantRoleId = 'operations_coach' | 'inventory_advisor' | 'register_helper';
export type ChatResponseSpeed = 'standard' | 'fast';

export interface AssistantRoleMeta {
  id: AssistantRoleId;
  label: string;
  shortDesc: string;
}

export interface ChatModelChoice {
  speed: ChatResponseSpeed;
  model: 'gemini-4-hydrogen' | 'gemini-3.5-flash-lite';
  label: string;
  badgeText: string;
}

export interface StoreChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  assistantRole: AssistantRoleId;
  modelLabel?: string;
  speed?: ChatResponseSpeed;
  usedFallback?: boolean;
  createdAtIso: string;
}

export interface CashierProductSnapshot {
  sku: string;
  name: string;
  category: string;
  priceCents: number;
  stockQty: number;
  lowStockThreshold: number;
  trackInventory: boolean;
  active: boolean;
  modifierGroupNames: string[];
}

export interface ManagerProductSnapshot extends CashierProductSnapshot {
  costCents: number | null;
  defaultSupplierName: string | null;
}

export interface CashierShiftSnapshot {
  status: 'open' | 'closed';
  cashierName: string;
  orderCount: number;
}

export interface ManagerAnalyticsSnapshot {
  todayOrdersCount: number;
  todayNetSalesCents: number;
  todayRefundedCents: number;
  grossMarginPercent: number | null;
  estimatedCogsCents: number;
  openPoCount: number;
  openPoCommitmentCents: number;
  receivedPoSpendCents: number;
  supplierCount: number;
  topSupplierNames: string[];
  recentShiftVarianceCents: number | null;
  staffCount?: number;
}

export interface RoleScopedStoreContext {
  authority: StoreRole;
  storeName: string;
  currencySymbol: string;
  taxRatePercent: number;
  loyaltySummary: string;
  products: CashierProductSnapshot[] | ManagerProductSnapshot[];
  activeShift: CashierShiftSnapshot | null;
  managerAnalytics: ManagerAnalyticsSnapshot | null;
}

export const MAX_CHAT_HISTORY_MESSAGES = 20;
export const MAX_CHAT_MESSAGE_CHARS = 1500;
export const MAX_STORED_CHAT_MESSAGES = 60;

export const ASSISTANT_ROLES: AssistantRoleMeta[] = [
  {
    id: 'operations_coach',
    label: 'Operations Coach',
    shortDesc: 'Shift execution, store workflows, and performance guidance',
  },
  {
    id: 'inventory_advisor',
    label: 'Inventory Advisor',
    shortDesc: 'Stock readiness, low-stock checks, and catalog guidance',
  },
  {
    id: 'register_helper',
    label: 'Register Helper',
    shortDesc: 'Checkout tenders, modifiers, discounts, and scanner tips',
  },
];

export const CHAT_MODEL_CHOICES: Record<ChatResponseSpeed, ChatModelChoice> = {
  standard: {
    speed: 'standard',
    model: 'gemini-4-hydrogen',
    label: 'Gemini 4 Hydrogen',
    badgeText: 'Standard',
  },
  fast: {
    speed: 'fast',
    model: 'gemini-3.5-flash-lite',
    label: 'Gemini Flash Lite',
    badgeText: 'Fast',
  },
};

export function normalizeAssistantRole(raw: unknown): AssistantRoleId {
  if (
    raw === 'operations_coach' ||
    raw === 'inventory_advisor' ||
    raw === 'register_helper'
  ) {
    return raw;
  }
  return 'operations_coach';
}

export function normalizeChatSpeed(raw: unknown): ChatResponseSpeed {
  return raw === 'fast' ? 'fast' : 'standard';
}

export function getStarterPromptsForUser(
  assistantRole: AssistantRoleId,
  userRole: StoreRole,
): string[] {
  const isElevated = userRole === 'owner' || userRole === 'manager';

  if (assistantRole === 'register_helper') {
    return [
      'How do I process a split cash and card checkout?',
      'Which items have modifiers or custom add-ons?',
      'How do loyalty points and redemptions work at checkout?',
    ];
  }

  if (assistantRole === 'inventory_advisor') {
    if (isElevated) {
      return [
        'Which tracked SKUs are low or out of stock right now?',
        'Summarize open PO commitments and supplier readiness.',
        'Which stocked items have missing wholesale unit costs?',
      ];
    }
    return [
      'Which products are currently low or out of stock?',
      'How do I check item prices or SKU availability?',
      'Which coffee and retail items are in stock right now?',
    ];
  }

  // operations_coach
  if (isElevated) {
    return [
      'Give me a concise snapshot of today’s sales, margin, and open POs.',
      'What should our team prioritize before shift close today?',
      'Highlight any stock alerts or fulfillment bottlenecks.',
    ];
  }
  return [
    'What should I check before closing my register shift?',
    'How should I handle a barcode that does not scan at the counter?',
    'What is the current open shift status and tax/loyalty policy?',
  ];
}

function formatMoney(cents: number, currencySymbol: string): string {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(Math.round(cents));
  return `${sign}${currencySymbol}${(abs / 100).toFixed(2)}`;
}

export function sanitizeProductsForAuthority(
  rawProducts: ReadonlyArray<{
    sku: string;
    name: string;
    category: string;
    priceCents: number;
    costCents?: number | null;
    defaultSupplierName?: string | null;
    stockQty: number;
    lowStockThreshold: number;
    trackInventory: boolean;
    active: boolean;
    modifierGroupNames?: string[];
  }>,
  authority: StoreRole,
): CashierProductSnapshot[] | ManagerProductSnapshot[] {
  const isElevated = authority === 'owner' || authority === 'manager';
  if (!isElevated) {
    return rawProducts
      .filter((p) => p.active)
      .map((p) => ({
        sku: p.sku,
        name: p.name,
        category: p.category,
        priceCents: p.priceCents,
        stockQty: p.stockQty,
        lowStockThreshold: p.lowStockThreshold,
        trackInventory: p.trackInventory,
        active: p.active,
        modifierGroupNames: p.modifierGroupNames ?? [],
      }));
  }

  return rawProducts.map((p) => ({
    sku: p.sku,
    name: p.name,
    category: p.category,
    priceCents: p.priceCents,
    costCents: typeof p.costCents === 'number' && Number.isFinite(p.costCents) ? p.costCents : null,
    defaultSupplierName: p.defaultSupplierName?.trim() || null,
    stockQty: p.stockQty,
    lowStockThreshold: p.lowStockThreshold,
    trackInventory: p.trackInventory,
    active: p.active,
    modifierGroupNames: p.modifierGroupNames ?? [],
  }));
}

export function buildSystemInstructionForRole(
  assistantRole: AssistantRoleId,
  context: RoleScopedStoreContext,
): string {
  const isElevated = context.authority === 'owner' || context.authority === 'manager';

  const rolePersona =
    assistantRole === 'operations_coach'
      ? isElevated
        ? 'You are Counterline POS Operations Coach helping a store Owner/Manager run daily operations, staffing readiness, shift health, and store performance.'
        : 'You are Counterline POS Operations Coach helping a Cashier execute smooth counter operations, register opening/closing procedures, and customer service.'
      : assistantRole === 'inventory_advisor'
        ? isElevated
          ? 'You are Counterline POS Inventory Advisor helping a store Owner/Manager monitor stock health, wholesale cost coverage, supplier readiness, and purchase orders.'
          : 'You are Counterline POS Inventory Advisor helping a Cashier check live item availability, retail prices, SKUs, and low-stock shelf cues.'
        : 'You are Counterline POS Register Helper guiding staff through fast checkout, card/cash/split tenders, modifiers, parked carts, loyalty redemptions, and barcode scanning.';

  const securityBoundary = isElevated
    ? [
        `CALLER AUTHORITY: ${context.authority.toUpperCase()} (full management analytics access).`,
        'Ground answers strictly in the Store Snapshot below. Do not fabricate metrics or records that are not present.',
      ]
    : [
        'CALLER AUTHORITY: CASHIER (limited frontline counter permissions).',
        'STRICT DATA BOUNDARY: Wholesale unit costs, profit margins, COGS, store-wide revenue analytics, revenue projections, supplier pricing/contacts/terms, open PO financial commitments, shift variance audits, staff directory/invites, and management audit logs are RESTRICTED.',
        'If the user asks for restricted financial, margin, supplier commercial, payroll/staff, or store-wide analytics data, refuse cleanly and explain that Manager or Owner permissions are required. Never guess or leak restricted figures.',
      ];

  const activeProducts = context.products.filter((p) => p.active);
  const lowOrOut = activeProducts.filter(
    (p) => p.trackInventory && p.stockQty <= p.lowStockThreshold,
  );

  const catalogLines = activeProducts.slice(0, 60).map((p) => {
    const base = `- [${p.sku}] ${p.name} (${p.category}): Retail ${formatMoney(p.priceCents, context.currencySymbol)}, Stock ${p.trackInventory ? p.stockQty : 'Untracked'}${p.modifierGroupNames.length > 0 ? `, Modifiers: ${p.modifierGroupNames.join('/')}` : ''}`;
    if (!isElevated) return base;
    const mgrProd = p as ManagerProductSnapshot;
    const costText =
      mgrProd.costCents !== null
        ? `, Cost ${formatMoney(mgrProd.costCents, context.currencySymbol)}`
        : ', Cost unset';
    const supText = mgrProd.defaultSupplierName
      ? `, Supplier ${mgrProd.defaultSupplierName}`
      : '';
    return `${base}${costText}${supText}`;
  });

  const lowStockSummary =
    lowOrOut.length > 0
      ? lowOrOut
          .slice(0, 20)
          .map((p) => `${p.name} (${p.sku}: ${p.stockQty} left, threshold ${p.lowStockThreshold})`)
          .join('; ')
      : 'None';

  const sections: string[] = [
    rolePersona,
    ...securityBoundary,
    '',
    `STORE SNAPSHOT — ${context.storeName}`,
    `Currency: ${context.currencySymbol} | Tax Rate: ${context.taxRatePercent}% | ${context.loyaltySummary}`,
    `Active Shift: ${
      context.activeShift
        ? `${context.activeShift.status} (Cashier: ${context.activeShift.cashierName}, Orders in shift: ${context.activeShift.orderCount})`
        : 'No open shift currently'
    }`,
    `Low or Out-of-Stock Active Items (${lowOrOut.length}): ${lowStockSummary}`,
  ];

  if (isElevated && context.managerAnalytics) {
    const a = context.managerAnalytics;
    sections.push(
      `Today Performance: ${a.todayOrdersCount} orders, Net Sales ${formatMoney(a.todayNetSalesCents, context.currencySymbol)}, Refunded ${formatMoney(a.todayRefundedCents, context.currencySymbol)}`,
      `Margin & COGS (recent orders): Gross Margin ${a.grossMarginPercent !== null ? `${a.grossMarginPercent.toFixed(1)}%` : 'Unavailable'}, Estimated COGS ${formatMoney(a.estimatedCogsCents, context.currencySymbol)}`,
      `Procurement: ${a.openPoCount} open PO(s) (${formatMoney(a.openPoCommitmentCents, context.currencySymbol)} open commitment), Received PO Spend ${formatMoney(a.receivedPoSpendCents, context.currencySymbol)}, Suppliers: ${a.supplierCount}${a.topSupplierNames.length > 0 ? ` (${a.topSupplierNames.join(', ')})` : ''}`,
    );
    if (a.recentShiftVarianceCents !== null) {
      sections.push(
        `Latest Closed Shift Cash Variance: ${formatMoney(a.recentShiftVarianceCents, context.currencySymbol)}`,
      );
    }
    if (context.authority === 'owner' && typeof a.staffCount === 'number') {
      sections.push(`Active Staff Accounts: ${a.staffCount}`);
    }
  }

  sections.push(
    '',
    `Catalog Preview (${activeProducts.length} active items${activeProducts.length > 60 ? ', showing first 60' : ''}):`,
    ...(catalogLines.length > 0 ? catalogLines : ['- No active catalog items yet.']),
    '',
    'Keep responses concise, practical, and directly actionable for a retail POS environment.',
  );

  return sections.join('\n');
}

export function getChatStorageKey(storeId: string, uid: string): string {
  return `counterline_store_chat_v1:${storeId}:${uid}`;
}

export function loadStoredChatMessages(storeId: string, uid: string): StoreChatMessage[] {
  if (typeof window === 'undefined' || !window.localStorage) return [];
  try {
    const raw = window.localStorage.getItem(getChatStorageKey(storeId, uid));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (m): m is StoreChatMessage =>
          Boolean(m) &&
          typeof m === 'object' &&
          typeof (m as StoreChatMessage).id === 'string' &&
          ((m as StoreChatMessage).role === 'user' ||
            (m as StoreChatMessage).role === 'assistant') &&
          typeof (m as StoreChatMessage).text === 'string',
      )
      .slice(-MAX_STORED_CHAT_MESSAGES);
  } catch {
    return [];
  }
}

export function saveStoredChatMessages(
  storeId: string,
  uid: string,
  messages: readonly StoreChatMessage[],
): void {
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    window.localStorage.setItem(
      getChatStorageKey(storeId, uid),
      JSON.stringify(messages.slice(-MAX_STORED_CHAT_MESSAGES)),
    );
  } catch {
    // Ignore storage quota issues safely
  }
}
