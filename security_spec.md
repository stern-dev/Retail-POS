# Counterline POS Security Specification

## 1. Data Invariants
1. **Store Ownership Gate**: Every `/stores/{storeId}` document belongs strictly to `ownerId == request.auth.uid` with `email_verified == true`.
2. **Master Gate Inheritance**: Every subcollection (`/products/`, `/orders/`, `/shifts/`) validates parent ownership via `get(/databases/$(database)/documents/stores/$(storeId)).data.ownerId == request.auth.uid`.
3. **Shift-Order Atomicity**: An Order cannot be created without referencing an existing `/shifts/{shiftId}` in the same store, and the transaction must atomically update the shift (`getAfter(...).data.updatedAt == request.time`).
4. **Terminal State Locking**:
   - Once an Order transitions from `'completed'` to `'refunded'`, no further updates are permitted. Orders cannot be deleted.
   - Once a Shift transitions from `'open'` to `'closed'`, no further updates are permitted. Shifts cannot be deleted.
5. **Server Timestamp Integrity**: `createdAt` / `openedAt` must equal `request.time` on create and remain immutable on update; `updatedAt` must equal `request.time` on every write.

## 2. Dirty Dozen Adversarial Payloads (Must Return `PERMISSION_DENIED`)
1. **Shadow Field Injection on Store**: `{ ownerId: uid, name: "Shop", ..., isAdmin: true }` -> Blocked by `keys().hasOnly(...)`.
2. **Identity Spoofing on Store Create**: `{ ownerId: "other_uid", name: "Hijacked", ... }` -> Blocked by `data.ownerId == request.auth.uid`.
3. **Unverified Email Write**: Authenticated token with `email_verified: false` -> Blocked by `isVerifiedUser()`.
4. **Oversized Document ID Poisoning**: Creating `/products/` + `"a".repeat(200)` -> Blocked by `isValidId(productId)`.
5. **Client Timestamp Forgery**: Creating an Order with backdated `createdAt` != `request.time` -> Blocked by `incoming().createdAt == request.time`.
6. **Orphan Order Without Atomic Shift Update**: Creating an Order without updating `/shifts/{shiftId}` in the same transaction -> Blocked by `getAfter(...)`.
7. **Post-Refund Order Tampering**: Updating a `'refunded'` Order's `totalCents` or flipping status back to `'completed'` -> Blocked by `existing().status == 'completed'` and `affectedKeys().hasOnly(['status', 'updatedAt'])`.
8. **Order Deletion Attempt**: Calling `deleteDoc` on `/orders/{orderId}` -> Blocked by `allow delete: if false`.
9. **Closed Shift Re-open Attempt**: Updating a `'closed'` Shift back to `'open'` -> Blocked by `existing().status == 'open'`.
10. **Negative Price / Stock Poisoning**: Updating a Product with `priceCents: -500` or `stockQty: -1` -> Blocked by `isValidProduct()`.
11. **Unbounded Modifier Array**: Creating a Product with 25 `modifierGroups` -> Blocked by `data.modifierGroups.size() <= 8`.
12. **Cross-Tenant List Scraping**: Querying `/stores` without `where('ownerId', '==', uid)` -> Blocked by `allow list: if isVerifiedUser() && existing().ownerId == request.auth.uid`.
