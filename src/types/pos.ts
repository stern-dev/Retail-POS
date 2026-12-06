import { Timestamp } from 'firebase/firestore';

// Blueprint validation constants (mirrored with firebase-blueprint.json & firestore.rules)
export const SCHEMA_LIMITS = {
  STORE_NAME_MAX: 80,
  STORE_ADDRESS_MAX: 160,
  STORE_PHONE_MAX: 40,
  CURRENCY_MAX: 6,
  RECEIPT_FOOTER_MAX: 200,
  PRODUCT_SKU_MAX: 40,
  PRODUCT_NAME_MAX: 100,
  PRODUCT_CATEGORY_MAX: 50,
  IMAGE_URL_MAX: 300,
  MODIFIER_GROUPS_MAX: 8,
  ORDER_NOTE_MAX: 300,
  ORDER_ITEMS_MAX: 100,
  SHIFT_NOTES_MAX: 300,
  CASHIER_NAME_MAX: 80,
} as const;

export interface ModifierOption {
  id: string;
  label: string;
  priceDeltaCents: number;
}

export interface ModifierGroup {
  id: string;
  name: string;
  required: boolean;
  options: ModifierOption[];
}

export interface Store {
  id: string;
  ownerId: string;
  name: string;
  address: string;
  phone: string;
  currencySymbol: string;
  taxRatePercent: number;
  lowStockDefault: number;
  receiptFooter: string;
  seededStarterCatalog: boolean;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface Product {
  id: string;
  sku: string;
  name: string;
  category: string;
  priceCents: number;
  stockQty: number;
  lowStockThreshold: number;
  trackInventory: boolean;
  imageUrl: string;
  modifierGroups: ModifierGroup[];
  active: boolean;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface SelectedModifier {
  groupName: string;
  optionLabel: string;
  priceDeltaCents: number;
}

export interface CartItem {
  cartKey: string;
  productId: string;
  sku: string;
  name: string;
  basePriceCents: number;
  selectedModifiers: SelectedModifier[];
  note: string;
  qty: number;
  trackInventory: boolean;
  maxStockQty: number;
}

export type DiscountType = 'none' | 'percent' | 'fixed';
export type PaymentMethod = 'card' | 'cash' | 'split';
export type OrderStatus = 'completed' | 'refunded';
export type ShiftStatus = 'open' | 'closed';

export interface OrderItem {
  productId: string;
  sku: string;
  name: string;
  qty: number;
  unitPriceCents: number;
  selectedModifiers: SelectedModifier[];
  note: string;
  lineTotalCents: number;
}

export interface Order {
  id: string;
  receiptNumber: string;
  shiftId: string;
  cashierUid: string;
  cashierName: string;
  status: OrderStatus;
  items: OrderItem[];
  subtotalCents: number;
  discountType: DiscountType;
  discountValue: number;
  discountCents: number;
  taxRatePercent: number;
  taxCents: number;
  tipCents: number;
  totalCents: number;
  paymentMethod: PaymentMethod;
  cashTenderedCents: number;
  cardPaidCents: number;
  changeDueCents: number;
  orderNote: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface Shift {
  id: string;
  cashierUid: string;
  cashierName: string;
  status: ShiftStatus;
  openingCashCents: number;
  cashSalesCents: number;
  cardSalesCents: number;
  refundedCents: number;
  taxCollectedCents: number;
  tipsCollectedCents: number;
  orderCount: number;
  expectedCashCents: number;
  countedCashCents: number;
  varianceCents: number;
  notes: string;
  openedAt?: Timestamp | null;
  closedAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export type WorkspaceTab = 'register' | 'inventory' | 'orders' | 'analytics';
