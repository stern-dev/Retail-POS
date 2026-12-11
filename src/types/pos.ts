import { Timestamp } from 'firebase/firestore';

// Blueprint validation constants (mirrored with firebase-blueprint.json & firestore.rules)
export const SCHEMA_LIMITS = {
  STORE_NAME_MAX: 80,
  STORE_ADDRESS_MAX: 160,
  STORE_PHONE_MAX: 40,
  CURRENCY_MAX: 6,
  RECEIPT_FOOTER_MAX: 200,
  RECEIPT_BUSINESS_NAME_MAX: 80,
  RECEIPT_TAGLINE_MAX: 100,
  RECEIPT_LOGO_URL_MAX: 24000,
  RECEIPT_EMAIL_MAX: 100,
  RECEIPT_WEBSITE_MAX: 120,
  RECEIPT_FOOTER_SECONDARY_MAX: 160,
  PRODUCT_SKU_MAX: 40,
  PRODUCT_BARCODE_MAX: 64,
  VENDOR_BARCODES_MAX: 20,
  PRODUCT_NAME_MAX: 100,
  PRODUCT_CATEGORY_MAX: 50,
  IMAGE_URL_MAX: 300,
  MODIFIER_GROUPS_MAX: 8,
  ORDER_NOTE_MAX: 300,
  ORDER_ITEMS_MAX: 100,
  REFUND_EVENTS_MAX: 30,
  REFUND_REASON_MAX: 160,
  SHIFT_NOTES_MAX: 300,
  CASHIER_NAME_MAX: 80,
  STAFF_EMAIL_MAX: 120,
  STAFF_NAME_MAX: 80,
  CUSTOMER_NAME_MAX: 80,
  CUSTOMER_PHONE_MAX: 40,
  CUSTOMER_EMAIL_MAX: 120,
  CUSTOMER_NOTES_MAX: 300,
  PARKED_LABEL_MAX: 80,
  CASH_EVENT_REASON_MAX: 160,
  ADJUSTMENT_NOTE_MAX: 200,
  AUDIT_SUMMARY_MAX: 160,
  AUDIT_VALUE_MAX: 220,
  PO_VENDOR_MAX: 80,
  PO_NUMBER_MAX: 40,
  PO_NOTES_MAX: 300,
  PO_ITEMS_MAX: 100,
  PO_EVENTS_MAX: 30,
  SUPPLIER_NAME_MAX: 80,
  SUPPLIER_CONTACT_MAX: 80,
  SUPPLIER_EMAIL_MAX: 120,
  SUPPLIER_PHONE_MAX: 40,
  SUPPLIER_TERMS_MAX: 60,
  SUPPLIER_NOTES_MAX: 300,
  LABEL_PRESET_NAME_MAX: 60,
  LABEL_PRESET_OVERRIDES_MAX: 50,
  LABEL_TAG_NOTE_MAX: 24,
  LABEL_PRESET_FETCH_LIMIT: 50,
  LOCATION_NAME_MAX: 80,
  LOCATION_CODE_MAX: 16,
  LOCATION_ADDRESS_MAX: 160,
  TRANSFER_NUMBER_MAX: 40,
  TRANSFER_NOTES_MAX: 300,
  TRANSFER_ITEMS_MAX: 50,
  TRANSFER_QTY_MAX: 100000,
  SCANNER_CODE_MIN: 6,
  SCANNER_CODE_MAX: 12,
  SCANNER_DEVICE_LABEL_MAX: 60,
  SCANNER_ACK_MESSAGE_MAX: 140,
} as const;

export const DEFAULT_LOYALTY_CONFIG = {
  enabled: true,
  pointsPerUnit: 1,
  redeemPointsBlock: 100,
  redeemValueCents: 500,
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
  receiptBusinessName?: string;
  receiptTagline?: string;
  receiptLogoUrl?: string;
  receiptEmail?: string;
  receiptWebsite?: string;
  receiptFooterSecondary?: string;
  receiptShowLogo?: boolean;
  receiptShowAddress?: boolean;
  receiptShowPhone?: boolean;
  receiptShowEmail?: boolean;
  receiptShowWebsite?: boolean;
  loyaltyEnabled?: boolean;
  loyaltyPointsPerUnit?: number;
  loyaltyRedeemPointsBlock?: number;
  loyaltyRedeemValueCents?: number;
  staffingDefaultOrdersPerStaff?: number;
  staffingWeekdayOverrides?: Record<string, number>;
  seededStarterCatalog: boolean;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface Product {
  id: string;
  sku: string;
  barcode?: string;
  vendorBarcodes?: string[];
  name: string;
  category: string;
  priceCents: number;
  costCents?: number;
  defaultSupplierId?: string | null;
  defaultSupplierName?: string;
  stockQty: number;
  lowStockThreshold: number;
  trackInventory: boolean;
  imageUrl: string;
  modifierGroups: ModifierGroup[];
  active: boolean;
  lastPoReceiptId?: string;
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
export type OrderStatus = 'completed' | 'partially_refunded' | 'refunded';
export type ShiftStatus = 'open' | 'closed';

export interface OrderItem {
  productId: string;
  sku: string;
  name: string;
  qty: number;
  returnedQty?: number;
  unitPriceCents: number;
  selectedModifiers: SelectedModifier[];
  note: string;
  lineTotalCents: number;
}

export interface RefundEventItem {
  productId: string;
  sku: string;
  name: string;
  qty: number;
  refundLineCents: number;
}

export interface RefundEvent {
  id: string;
  createdAtMs: number;
  staffUid: string;
  staffName: string;
  reason: string;
  restocked: boolean;
  refundedCents: number;
  refundedCashCents: number;
  refundedCardCents: number;
  pointsClawedBack: number;
  items: RefundEventItem[];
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
  customerId?: string | null;
  customerName?: string;
  loyaltyPointsEarned?: number;
  loyaltyPointsRedeemed?: number;
  loyaltyDiscountCents?: number;
  refundedCents?: number;
  refundedCashCents?: number;
  refundedCardCents?: number;
  refundEvents?: RefundEvent[];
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
  cashRefundedCents?: number;
  paidInCents?: number;
  paidOutCents?: number;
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

export type CashEventType = 'paid_in' | 'paid_out';

export interface ShiftCashEvent {
  id: string;
  type: CashEventType;
  amountCents: number;
  reason: string;
  staffUid: string;
  staffName: string;
  createdAt?: Timestamp | null;
}

export interface Customer {
  id: string;
  name: string;
  phone: string;
  email: string;
  notes: string;
  pointsBalance: number;
  lifetimeSpendCents: number;
  visitCount: number;
  lastOrderAt?: Timestamp | null;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface ParkedCart {
  id: string;
  label: string;
  cashierUid: string;
  cashierName: string;
  items: CartItem[];
  discountType: DiscountType;
  discountValue: number;
  taxExempt: boolean;
  orderNote: string;
  customerId: string | null;
  customerName: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export type StoreRole = 'owner' | 'manager' | 'cashier';
export type StaffRole = 'manager' | 'cashier';
export type InviteStatus = 'pending' | 'accepted' | 'declined';

export interface StoreStaffMember {
  uid: string;
  email: string;
  displayName: string;
  role: StaffRole;
  inviteId: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface StaffInvite {
  id: string;
  storeId: string;
  storeName: string;
  ownerId: string;
  invitedByEmail: string;
  email: string;
  role: StaffRole;
  status: InviteStatus;
  staffUid: string | null;
  staffName: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export type StockAdjustmentReason =
  | 'restock'
  | 'transfer_out'
  | 'transfer_in'
  | 'damaged'
  | 'expired'
  | 'found'
  | 'shrinkage'
  | 'stocktake'
  | 'correction'
  | 'other';

export type StockAdjustmentSource =
  | 'quick_button'
  | 'stocktake'
  | 'editor'
  | 'purchase_order'
  | 'stock_transfer';

export interface StockAdjustment {
  id: string;
  productId: string;
  sku: string;
  productName: string;
  previousQty: number;
  newQty: number;
  deltaQty: number;
  reasonCode: StockAdjustmentReason;
  note: string;
  source: StockAdjustmentSource;
  purchaseOrderId?: string;
  purchaseOrderNumber?: string;
  stockTransferId?: string;
  stockTransferNumber?: string;
  staffUid: string;
  staffName: string;
  createdAt?: Timestamp | null;
}

export type PurchaseOrderStatus = 'ordered' | 'partial' | 'received' | 'cancelled';

export interface PurchaseOrderItem {
  productId: string;
  sku: string;
  barcode?: string;
  productName: string;
  orderedQty: number;
  receivedQty: number;
  unitCostCents?: number;
  isExtra?: boolean;
}

export interface PurchaseOrderReceiptEvent {
  id: string;
  receivedAtMs: number;
  staffUid: string;
  staffName: string;
  totalUnitsReceived: number;
  extraItemsAdded: number;
  note: string;
}

export interface Supplier {
  id: string;
  name: string;
  contactName: string;
  email: string;
  phone: string;
  leadTimeDays: number;
  paymentTerms: string;
  notes: string;
  active: boolean;
  createdByUid: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export interface PurchaseOrder {
  id: string;
  poNumber: string;
  supplierId?: string | null;
  vendorName: string;
  status: PurchaseOrderStatus;
  notes: string;
  items: PurchaseOrderItem[];
  receivedEvents: PurchaseOrderReceiptEvent[];
  createdByUid: string;
  createdByName: string;
  lastReceivedByUid?: string;
  lastReceivedByName?: string;
  receivedAt?: Timestamp | null;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export type StoreActivityAuditSection = 'general' | 'loyalty' | 'staffing' | 'receipt' | 'staff';

export type StoreActivityAuditAction =
  | 'settings_updated'
  | 'staff_invited'
  | 'staff_role_changed'
  | 'staff_invite_resent'
  | 'staff_removed';

export interface StoreActivityAuditDiff {
  field: string;
  before: string;
  after: string;
}

export interface StoreActivityAuditEntry {
  id: string;
  section: StoreActivityAuditSection;
  action: StoreActivityAuditAction;
  summary: string;
  actorUid: string;
  actorEmail: string;
  actorRole: 'owner' | 'manager';
  changes: StoreActivityAuditDiff[];
  createdAt?: Timestamp | null;
}

export type LabelPresetLayout = 'grid' | 'thermal';
export type LabelPresetThermalSize = '2x1' | '2.25x1.25' | '3x2' | '58mm';
export type LabelPresetPriceEmphasis = 'standard' | 'bold';

export interface LabelPresetFields {
  showTitle: boolean;
  showPrice: boolean;
  showCompareAt: boolean;
  showTagNote: boolean;
  showStoreName: boolean;
  showSku: boolean;
  priceEmphasis: LabelPresetPriceEmphasis;
}

export interface LabelPresetSkuOverride {
  productId: string;
  customPriceCents: number | null;
  compareAtCents: number | null;
  tagNote: string;
}

export interface LabelPreset {
  id: string;
  name: string;
  layout: LabelPresetLayout;
  thermalSize: LabelPresetThermalSize;
  fields: LabelPresetFields;
  skuOverrides: LabelPresetSkuOverride[];
  createdByUid: string;
  updatedByUid: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export type StoreLocationKind = 'storefront' | 'warehouse';

export interface StoreLocation {
  id: string;
  name: string;
  code: string;
  kind: StoreLocationKind;
  address: string;
  isPrimary: boolean;
  active: boolean;
  createdByUid: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export type StockTransferStatus = 'pending' | 'in_transit' | 'received' | 'cancelled';

export type StockTransferStockImpact =
  | 'none'
  | 'outbound_deducted'
  | 'inbound_added'
  | 'outbound_restored'
  | 'external_only';

export interface StockTransferItem {
  productId: string;
  sku: string;
  productName: string;
  quantity: number;
}

export interface StockTransfer {
  id: string;
  transferNumber: string;
  fromLocationId: string;
  fromLocationName: string;
  fromIsPrimary: boolean;
  toLocationId: string;
  toLocationName: string;
  toIsPrimary: boolean;
  status: StockTransferStatus;
  stockImpact: StockTransferStockImpact;
  totalUnits: number;
  items: StockTransferItem[];
  notes: string;
  createdByUid: string;
  createdByName: string;
  shippedByUid?: string;
  shippedByName?: string;
  shippedAt?: Timestamp | null;
  receivedByUid?: string;
  receivedByName?: string;
  receivedAt?: Timestamp | null;
  cancelledByUid?: string;
  cancelledByName?: string;
  cancelledAt?: Timestamp | null;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export type ScannerSessionStatus = 'waiting' | 'connected' | 'closed';
export type ScannerTargetContext = 'auto' | 'register' | 'inventory';
export type ScannerAckStatus =
  | 'none'
  | 'matched'
  | 'unknown'
  | 'out_of_stock'
  | 'inactive'
  | 'stocked'
  | 'info';

export interface ScannerSession {
  id: string;
  pairingCode: string;
  hostUid: string;
  hostName: string;
  status: ScannerSessionStatus;
  targetContext: ScannerTargetContext;
  phoneUid: string | null;
  phoneLabel: string;
  lastAckSeq: number;
  lastAckCode: string;
  lastAckStatus: ScannerAckStatus;
  lastAckMessage: string;
  createdAt?: Timestamp | null;
  updatedAt?: Timestamp | null;
}

export type ScannerPhoneSource = 'phone_camera' | 'phone_manual';

export interface ScannerScanEvent {
  id: string;
  seq: number;
  code: string;
  source: ScannerPhoneSource;
  senderUid: string;
  createdAt?: Timestamp | null;
}

export type WorkspaceTab = 'register' | 'inventory' | 'orders' | 'customers' | 'analytics';
