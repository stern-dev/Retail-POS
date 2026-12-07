// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { OfflineIndicator } from '../components/OfflineIndicator';
import { RegisterView } from '../components/RegisterView';
import { Customer, Order, Product, Shift, Store } from '../types/pos';
import { completeCheckoutTransaction } from '../services/posService';
import { QueuedOfflineOrder } from '../lib/offlineQueue';

vi.mock('../lib/firebase', () => ({
  db: { __mock: true },
  auth: { currentUser: { uid: 'cashier_1', email: 'alex@store.test' } },
  OperationType: {
    CREATE: 'create',
    UPDATE: 'update',
    DELETE: 'delete',
    LIST: 'list',
    GET: 'get',
    WRITE: 'write',
  },
  handleFirestoreError: (err: unknown) => {
    throw err instanceof Error ? err : new Error(String(err));
  },
}));

vi.mock('../services/posService', () => ({
  completeCheckoutTransaction: vi.fn(),
  deleteParkedCart: vi.fn(),
  isOfflineNetworkError: (err: unknown) =>
    err instanceof Error && err.message.includes('OFFLINE_NETWORK_ERROR'),
  parkRegisterCart: vi.fn(),
  seedStarterCatalog: vi.fn(),
  createCustomer: vi.fn(),
}));

const mockedCompleteCheckout = vi.mocked(completeCheckoutTransaction);

const sampleStore: Store = {
  id: 'store_1',
  ownerId: 'owner_1',
  name: 'Counterline Atelier',
  address: '100 Main St',
  phone: '555-0100',
  currencySymbol: '$',
  taxRatePercent: 10,
  lowStockDefault: 3,
  receiptFooter: 'Thanks!',
  loyaltyEnabled: true,
  loyaltyPointsPerUnit: 1,
  loyaltyRedeemPointsBlock: 100,
  loyaltyRedeemValueCents: 500,
  seededStarterCatalog: true,
};

const sampleProducts: Product[] = [
  {
    id: 'prod_zero',
    sku: 'TEA-01',
    name: 'Matcha Tin',
    category: 'Pantry',
    priceCents: 1500,
    stockQty: 0,
    lowStockThreshold: 2,
    trackInventory: true,
    imageUrl: '',
    modifierGroups: [],
    active: true,
  },
];

const sampleCustomers: Customer[] = [
  {
    id: 'cust_1',
    name: 'Maya Lin',
    phone: '555-2345',
    email: 'maya@example.com',
    notes: '',
    pointsBalance: 300,
    lifetimeSpendCents: 10000,
    visitCount: 2,
    lastOrderAt: null,
  },
];

const openShift: Shift = {
  id: 'shift_1',
  cashierUid: 'cashier_1',
  cashierName: 'Alex',
  status: 'open',
  openingCashCents: 20000,
  cashSalesCents: 0,
  cardSalesCents: 0,
  refundedCents: 0,
  paidInCents: 0,
  paidOutCents: 0,
  taxCollectedCents: 0,
  tipsCollectedCents: 0,
  orderCount: 0,
  expectedCashCents: 20000,
  countedCashCents: 0,
  varianceCents: 0,
  notes: '',
};

describe('OfflineIndicator & Offline Register Checkout UI Integration', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders offline badge, online Sync Now retry, syncing spinner, error alert, and reconciliation dismissal', async () => {
    const user = userEvent.setup();
    const onSyncNow = vi.fn();
    const onDismissReconciliations = vi.fn();

    const { container, rerender } = render(
      <OfflineIndicator
        isOnline
        pendingCount={0}
        syncing={false}
        syncError={null}
        reconciliations={[]}
        onSyncNow={onSyncNow}
        onDismissReconciliations={onDismissReconciliations}
      />,
    );
    expect(container.firstChild).toBeNull();

    // Offline with 2 queued sales
    rerender(
      <OfflineIndicator
        isOnline={false}
        pendingCount={2}
        syncing={false}
        syncError={null}
        reconciliations={[]}
        onSyncNow={onSyncNow}
        onDismissReconciliations={onDismissReconciliations}
      />,
    );
    expect(screen.getByText(/Offline Mode — Cached catalog active · 2 queued/)).toBeInTheDocument();

    // Reconnected with error & Sync Now trigger
    rerender(
      <OfflineIndicator
        isOnline
        pendingCount={2}
        syncing={false}
        syncError="Open a register shift to sync pending offline sales."
        reconciliations={[]}
        onSyncNow={onSyncNow}
        onDismissReconciliations={onDismissReconciliations}
      />,
    );
    expect(screen.getByText('2 offline sales pending sync')).toBeInTheDocument();
    expect(
      screen.getByText('Open a register shift to sync pending offline sales.'),
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Sync Now' }));
    expect(onSyncNow).toHaveBeenCalledTimes(1);

    // Active syncing hides Sync Now and shows syncing status
    rerender(
      <OfflineIndicator
        isOnline
        pendingCount={2}
        syncing
        syncError={null}
        reconciliations={[
          {
            id: 'rec_1',
            receiptNumber: 'CL-261207-1111',
            sku: 'TEA-01',
            name: 'Matcha Tin',
            soldQty: 2,
            serverStockBeforeSync: 0,
            createdAtMs: 1700000000000,
          },
        ]}
        onSyncNow={onSyncNow}
        onDismissReconciliations={onDismissReconciliations}
      />,
    );
    expect(screen.getByText('Syncing 2 offline sales...')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sync Now' })).not.toBeInTheDocument();
    expect(screen.getByText(/Matcha Tin \(TEA-01\) sold offline above server stock/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Dismiss reconciliation alert' }));
    expect(onDismissReconciliations).toHaveBeenCalledTimes(1);
  });

  it('queues offline checkout locally when offline and pauses loyalty redemption', async () => {
    const user = userEvent.setup();
    const onQueueOfflineOrder = vi.fn((queued: QueuedOfflineOrder): Order => ({
      id: `offline_${queued.offlineId}`,
      receiptNumber: queued.receiptNumber,
      shiftId: queued.shiftId,
      cashierUid: queued.cashierUid,
      cashierName: queued.cashierName,
      status: 'completed',
      items: [
        {
          productId: 'prod_zero',
          sku: 'TEA-01',
          name: 'Matcha Tin',
          unitPriceCents: 1500,
          qty: 1,
          lineTotalCents: 1500,
          selectedModifiers: [],
          note: '',
        },
      ],
      subtotalCents: queued.payload.subtotalCents,
      discountType: queued.payload.discountType,
      discountValue: queued.payload.discountValue,
      discountCents: queued.payload.discountCents,
      taxRatePercent: queued.payload.taxRatePercent,
      taxCents: queued.payload.taxCents,
      tipCents: queued.payload.tipCents,
      totalCents: queued.payload.totalCents,
      paymentMethod: queued.payload.paymentMethod,
      cashTenderedCents: queued.payload.cashTenderedCents,
      cardPaidCents: queued.payload.cardPaidCents,
      changeDueCents: queued.payload.changeDueCents,
      orderNote: queued.payload.orderNote,
      customerId: queued.payload.customerId,
      customerName: queued.payload.customerName,
      loyaltyPointsEarned: queued.payload.loyaltyPointsEarned,
      loyaltyPointsRedeemed: queued.payload.loyaltyPointsRedeemed,
      loyaltyDiscountCents: queued.payload.loyaltyDiscountCents,
    }));

    render(
      <RegisterView
        store={sampleStore}
        products={sampleProducts}
        customers={sampleCustomers}
        parkedCarts={[]}
        activeShift={openShift}
        cashierUid="cashier_1"
        cashierName="Alex"
        isOnline={false}
        onQueueOfflineOrder={onQueueOfflineOrder}
        onOpenShiftModal={vi.fn()}
      />,
    );

    // Zero-stock cached item remains sellable offline
    expect(screen.getByText('0 cached · Sellable offline')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Matcha Tin/i }));

    // Attach customer offline: redemption paused, earning preserved
    await user.click(screen.getByRole('button', { name: /Attach Customer/i }));
    await user.click(screen.getByRole('button', { name: /Maya Lin/i }));
    expect(
      screen.getByText('Offline mode: points redemption paused; earned points will credit upon sync.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Redeem/i })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Charge $16.50' }));
    await user.click(screen.getByRole('button', { name: 'Complete Sale' }));

    expect(mockedCompleteCheckout).not.toHaveBeenCalled();
    expect(onQueueOfflineOrder).toHaveBeenCalledTimes(1);
    const queuedArg = onQueueOfflineOrder.mock.calls[0][0];
    expect(queuedArg.payload).toMatchObject({
      subtotalCents: 1500,
      taxCents: 150,
      totalCents: 1650,
      customerId: 'cust_1',
      loyaltyPointsEarned: 15,
      loyaltyPointsRedeemed: 0,
      loyaltyDiscountCents: 0,
    });
    expect(await screen.findByText(/Receipt CL-/)).toBeInTheDocument();
  });

  it('falls back to offline queue automatically when online checkout fails with OFFLINE_NETWORK_ERROR', async () => {
    const user = userEvent.setup();
    mockedCompleteCheckout.mockRejectedValueOnce(new Error('OFFLINE_NETWORK_ERROR'));
    const onQueueOfflineOrder = vi.fn((queued: QueuedOfflineOrder): Order => ({
      id: `offline_${queued.offlineId}`,
      receiptNumber: queued.receiptNumber,
      shiftId: queued.shiftId,
      cashierUid: queued.cashierUid,
      cashierName: queued.cashierName,
      status: 'completed',
      items: [],
      subtotalCents: queued.payload.subtotalCents,
      discountType: 'none',
      discountValue: 0,
      discountCents: 0,
      taxRatePercent: 10,
      taxCents: 150,
      tipCents: 0,
      totalCents: 1650,
      paymentMethod: 'card',
      cashTenderedCents: 0,
      cardPaidCents: 1650,
      changeDueCents: 0,
      orderNote: '',
    }));

    render(
      <RegisterView
        store={sampleStore}
        products={[{ ...sampleProducts[0], stockQty: 5 }]}
        customers={sampleCustomers}
        parkedCarts={[]}
        activeShift={openShift}
        cashierUid="cashier_1"
        cashierName="Alex"
        isOnline
        onQueueOfflineOrder={onQueueOfflineOrder}
        onOpenShiftModal={vi.fn()}
      />,
    );

    await user.click(screen.getByRole('button', { name: /Matcha Tin/i }));
    await user.click(screen.getByRole('button', { name: 'Charge $16.50' }));
    await user.click(screen.getByRole('button', { name: 'Complete Sale' }));

    expect(mockedCompleteCheckout).toHaveBeenCalledTimes(1);
    expect(onQueueOfflineOrder).toHaveBeenCalledTimes(1);
    expect(await screen.findByText(/Receipt CL-/)).toBeInTheDocument();
  });
});
