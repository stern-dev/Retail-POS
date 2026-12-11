# Counterline POS Security Specification

## 1. Data Invariants
1. **Store Ownership & RBAC Gate**: Every `/stores/{storeId}` document belongs strictly to `ownerId == request.auth.uid` with `email_verified == true`. Accepted employees in `/stores/{storeId}/staff/{uid}` grant store membership (`isStoreMember`) and role-tiered access (`isStoreManager` for managers/owners; `isStoreOwner` for owner-only staff management).
2. **Master Gate Inheritance**: Every subcollection (`/products/`, `/stockAdjustments/`, `/orders/`, `/shifts/`, `/shifts/{shiftId}/cashEvents/`, `/customers/`, `/parkedCarts/`) validates parent store membership via `isStoreMember(storeId)` or `isStoreManager(storeId)`.
3. **Shift-Order, Cash-Event & Stock-Adjustment Atomicity**:
   - An Order cannot be created without referencing an open `/shifts/{shiftId}` in the same store and atomically updating the shift (`getAfter(...).data.updatedAt == request.time`).
   - A `ShiftCashEvent` (paid-in / paid-out drop) cannot be created unless the parent shift is `'open'` and updated atomically (`getAfter(...).data.updatedAt == request.time`).
   - A `StockAdjustment` audit record cannot be created unless the referenced `/products/{productId}` exists and is atomically updated in the same batch (`getAfter(...).data.updatedAt == request.time` and `getAfter(...).data.stockQty == incoming().newQty`).
4. **Terminal State Locking**:
   - Once an Order reaches `'refunded'`, no further updates are permitted (`existing().status in ['completed', 'partially_refunded']`). Orders cannot be deleted.
   - Once a Shift transitions from `'open'` to `'closed'`, no further updates or cash events are permitted. Shifts and cash events cannot be deleted.
   - `StockAdjustment` entries are append-only (`allow update, delete: if false`).
5. **Server Timestamp Integrity**: `createdAt` / `openedAt` must equal `request.time` on create and remain immutable on update; `updatedAt` must equal `request.time` on every write.
6. **Loyalty & Customer Integrity**: Customers start at zero points, spend, and visits on create (`pointsBalance == 0`, `lifetimeSpendCents == 0`, `visitCount == 0`, `lastOrderAt == null`) and are bounded by schema limits on every write.
7. **Monotonic Refund Bounds**: Orders start with zero refund totals and zero `refundEvents`; partial/full refunds must be strictly non-decreasing (`incoming().refundedCents >= existing().refundedCents`), capped at `existing().totalCents`, and satisfy `refundedCashCents + refundedCardCents == refundedCents`.

## 2. Dirty Dozen Adversarial Payloads (Must Return `PERMISSION_DENIED`)
1. **Shadow Field Injection on Store / Customer / StockAdjustment**: `{ ..., isAdmin: true }` -> Blocked by `keys().hasOnly(...)`.
2. **Identity Spoofing on Store / Order / CashEvent / StockAdjustment**: Setting `ownerId`, `cashierUid`, or `staffUid` to another UID -> Blocked by `== request.auth.uid`.
3. **Unverified Email Write**: Authenticated token with `email_verified: false` -> Blocked by `isVerifiedUser()`.
4. **Oversized Document ID Poisoning**: Creating `/customers/` or `/stockAdjustments/` + `"a".repeat(200)` -> Blocked by `isValidId(...)`.
5. **Client Timestamp Forgery**: Creating a `ShiftCashEvent`, `StockAdjustment`, or `Customer` with backdated `createdAt` != `request.time` -> Blocked by `incoming().createdAt == request.time`.
6. **Orphan Cash Drop / Stock Adjustment Without Atomic Parent Update**: Creating `/shifts/{shiftId}/cashEvents/{eventId}` or `/stockAdjustments/{adjustmentId}` without updating the parent shift or target product in the same transaction -> Blocked by `getAfter(...)`.
7. **Post-Refund Order Tampering**: Updating a `'refunded'` Order's `refundedCents` or flipping status back to `'completed'` -> Blocked by `existing().status in ['completed', 'partially_refunded']` and `incoming().status in ['partially_refunded', 'refunded']`.
8. **Cashier Refund & Stock Adjustment Escalation**: A Cashier attempting to issue a refund on `/orders/{orderId}` or create `/stockAdjustments/{adjustmentId}` -> Blocked by `isStoreManager(storeId)`.
9. **Closed Shift Re-open or Cash Event Injection**: Adding a paid-out event to a `'closed'` shift -> Blocked by `get(.../shifts/$(shiftId)).data.status == 'open'`.
10. **Negative Points / Cash Drop / Mismatched Stock Delta Poisoning**: Creating a `ShiftCashEvent` with `amountCents <= 0`, updating a Customer with `pointsBalance: -50`, or creating a `StockAdjustment` with `deltaQty == 0` or `deltaQty != newQty - previousQty` -> Blocked by `isValidShiftCashEvent()` / `isValidCustomer()` / `isValidStockAdjustment()`.
11. **Unbounded Refund Events Array**: Updating an Order with > 30 `refundEvents` -> Blocked by `data.refundEvents.size() <= 30`.
12. **Cross-Tenant List Scraping**: Querying `/stores/{otherStoreId}/customers` or `/stores/{otherStoreId}/stockAdjustments` without membership in `otherStoreId` -> Blocked by `isStoreMember(storeId)`.
13. **Cashier Label Preset Escalation or Oversized Overrides**: A Cashier reading/writing `/stores/{storeId}/labelPresets/{presetId}` or a Manager submitting > 50 `skuOverrides` or invalid `thermalSize` -> Blocked by `isStoreManager(storeId)` and `isValidLabelPreset()`.
14. **Cashier Location/Transfer Write & Terminal Transfer Tampering**: A Cashier creating or updating `/stores/{storeId}/locations/{locationId}` or `/stores/{storeId}/stockTransfers/{transferId}`, or any user mutating a `'received'` or `'cancelled'` transfer or creating a self-transfer (`fromLocationId == toLocationId`) -> Blocked by `isStoreManager(storeId)`, `existing().status in ['pending', 'in_transit']`, and `isValidStockTransfer()`.
15. **Orphan Stock-Transfer Adjustment Injection**: Creating a `StockAdjustment` with `source == 'stock_transfer'` without atomically updating the referenced `/stockTransfers/{transferId}` and target `/products/{productId}` in the same transaction -> Blocked by `getAfter(...)` on both sibling documents.
16. **Unauthorized Cross-Store Scanner Pairing or Closed-Session Scan Injection**: A non-member attempting to read/write `/stores/{storeId}/scannerSessions/{sessionId}` or emitting a scan event to a `'closed'` session or with spoofed `senderUid` -> Blocked by `isStoreMember(storeId)`, `get(...).data.status != 'closed'`, and `incoming().senderUid == request.auth.uid`.

