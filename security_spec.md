# Counterline POS Security Specification

## 1. Data Invariants
1. **Store Ownership & RBAC Gate**: Every `/stores/{storeId}` document belongs strictly to `ownerId == request.auth.uid` with `email_verified == true`. Accepted employees in `/stores/{storeId}/staff/{uid}` grant store membership (`isStoreMember`) and role-tiered access (`isStoreManager` for managers/owners; `isStoreOwner` for owner-only staff management).
2. **Master Gate Inheritance**: Every subcollection (`/products/`, `/orders/`, `/shifts/`, `/shifts/{shiftId}/cashEvents/`, `/customers/`, `/parkedCarts/`) validates parent store membership via `isStoreMember(storeId)` or `isStoreManager(storeId)`.
3. **Shift-Order & Cash-Event Atomicity**:
   - An Order cannot be created without referencing an open `/shifts/{shiftId}` in the same store and atomically updating the shift (`getAfter(...).data.updatedAt == request.time`).
   - A `ShiftCashEvent` (paid-in / paid-out drop) cannot be created unless the parent shift is `'open'` and updated atomically (`getAfter(...).data.updatedAt == request.time`).
4. **Terminal State Locking**:
   - Once an Order reaches `'refunded'`, no further updates are permitted (`existing().status in ['completed', 'partially_refunded']`). Orders cannot be deleted.
   - Once a Shift transitions from `'open'` to `'closed'`, no further updates or cash events are permitted. Shifts and cash events cannot be deleted.
5. **Server Timestamp Integrity**: `createdAt` / `openedAt` must equal `request.time` on create and remain immutable on update; `updatedAt` must equal `request.time` on every write.
6. **Loyalty & Customer Integrity**: Customers start at zero points, spend, and visits on create (`pointsBalance == 0`, `lifetimeSpendCents == 0`, `visitCount == 0`, `lastOrderAt == null`) and are bounded by schema limits on every write.
7. **Monotonic Refund Bounds**: Orders start with zero refund totals and zero `refundEvents`; partial/full refunds must be strictly non-decreasing (`incoming().refundedCents >= existing().refundedCents`), capped at `existing().totalCents`, and satisfy `refundedCashCents + refundedCardCents == refundedCents`.

## 2. Dirty Dozen Adversarial Payloads (Must Return `PERMISSION_DENIED`)
1. **Shadow Field Injection on Store / Customer**: `{ ..., isAdmin: true }` -> Blocked by `keys().hasOnly(...)`.
2. **Identity Spoofing on Store / Order / CashEvent**: Setting `ownerId`, `cashierUid`, or `staffUid` to another UID -> Blocked by `== request.auth.uid`.
3. **Unverified Email Write**: Authenticated token with `email_verified: false` -> Blocked by `isVerifiedUser()`.
4. **Oversized Document ID Poisoning**: Creating `/customers/` + `"a".repeat(200)` -> Blocked by `isValidId(customerId)`.
5. **Client Timestamp Forgery**: Creating a `ShiftCashEvent` or `Customer` with backdated `createdAt` != `request.time` -> Blocked by `incoming().createdAt == request.time`.
6. **Orphan Cash Drop Without Atomic Shift Update**: Creating `/shifts/{shiftId}/cashEvents/{eventId}` without updating the parent shift in the same transaction -> Blocked by `getAfter(...)`.
7. **Post-Refund Order Tampering**: Updating a `'refunded'` Order's `refundedCents` or flipping status back to `'completed'` -> Blocked by `existing().status in ['completed', 'partially_refunded']` and `incoming().status in ['partially_refunded', 'refunded']`.
8. **Cashier Refund Escalation**: A Cashier attempting to issue a partial or full refund on `/orders/{orderId}` -> Blocked by `isStoreManager(storeId)`.
9. **Closed Shift Re-open or Cash Event Injection**: Adding a paid-out event to a `'closed'` shift -> Blocked by `get(.../shifts/$(shiftId)).data.status == 'open'`.
10. **Negative Points / Cash Drop Poisoning**: Creating a `ShiftCashEvent` with `amountCents <= 0` or updating a Customer with `pointsBalance: -50` -> Blocked by `isValidShiftCashEvent()` / `isValidCustomer()`.
11. **Unbounded Refund Events Array**: Updating an Order with > 30 `refundEvents` -> Blocked by `data.refundEvents.size() <= 30`.
12. **Cross-Tenant List Scraping**: Querying `/stores/{otherStoreId}/customers` without membership in `otherStoreId` -> Blocked by `isStoreMember(storeId)`.
