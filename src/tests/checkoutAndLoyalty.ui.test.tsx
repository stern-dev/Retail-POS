// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { CheckoutModal } from '../components/CheckoutModal';
import { RegisterView } from '../components/RegisterView';
import { Customer, Order, Product, Shift, Store } from '../types/pos';
import { completeCheckoutTransaction } from '../services/posService';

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
  receiptFooter: 'Thank you!',
  loyaltyEnabled: true,
  loyaltyPointsPerUnit: 1,
  loyaltyRedeemPointsBlock: 100,
  loyaltyRedeemValueCents: 500,
  seededStarterCatalog: true,
};

const sampleProducts: Product[] = [
  {
    id: 'prod_1',
    sku: 'MUG-01',
    barcode: '123456789012',
    name: 'Ceramic Pour-Over',
    category: 'Ceramics',
    priceCents: 2000,
    stockQty: 12,
    lowStockThreshold: 3,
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
    notes: 'VIP',
    pointsBalance: 250,
    lifetimeSpendCents: 12000,
    visitCount: 4,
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

describe('CheckoutModal & Register Loyalty UI Integration', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('validates card, cash quick-bills/short-cash, and split tender calculations in CheckoutModal', async () => {
    const user = userEvent.setup();
    const onConfirmPayment = vi.fn();

    const { rerender } = render(
      <CheckoutModal
        totalCents={1620}
        currencySymbol="$"
        submitting={false}
        error={null}
        onClose={vi.fn()}
        onConfirmPayment={onConfirmPayment}
      />,
    );

    // 1. Card tender default
    await user.click(screen.getByRole('button', { name: 'Complete Sale' }));
    expect(onConfirmPayment).toHaveBeenCalledWith({
      paymentMethod: 'card',
      cashTenderedCents: 0,
      cardPaidCents: 1620,
      changeDueCents: 0,
    });

    // 2. Cash tender: short cash disables submit, quick bill $20.00 calculates $3.80 change
    await user.click(screen.getByRole('button', { name: /Cash/i }));
    const cashInput = screen.getByRole('spinbutton');
    await user.clear(cashInput);
    await user.type(cashInput, '15.00');
    expect(screen.getByText('Short $1.20')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Complete Sale' })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: '$20.00' }));
    expect(screen.getByText('$3.80')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Complete Sale' }));
    expect(onConfirmPayment).toHaveBeenLastCalledWith({
      paymentMethod: 'cash',
      cashTenderedCents: 2000,
      cardPaidCents: 0,
      changeDueCents: 380,
    });

    // 3. Split tender: validates bounds and computes remaining card balance
    rerender(
      <CheckoutModal
        totalCents={3600}
        currencySymbol="$"
        submitting={false}
        error={null}
        onClose={vi.fn()}
        onConfirmPayment={onConfirmPayment}
      />,
    );
    await user.click(screen.getByRole('button', { name: /Split/i }));
    const splitInput = screen.getByRole('spinbutton');
    await user.clear(splitInput);
    await user.type(splitInput, '40.00');
    expect(
      screen.getByText('Cash portion must be greater than zero and less than total due.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Complete Sale' })).toBeDisabled();

    await user.clear(splitInput);
    await user.type(splitInput, '15.00');
    expect(screen.getByText('$21.00')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Complete Sale' }));
    expect(onConfirmPayment).toHaveBeenLastCalledWith({
      paymentMethod: 'split',
      cashTenderedCents: 1500,
      cardPaidCents: 2100,
      changeDueCents: 0,
    });
  });

  it('attaches customer, redeems loyalty blocks, completes split tender checkout, and opens receipt', async () => {
    const user = userEvent.setup();
    const returnedOrder: Order = {
      id: 'ord_99',
      receiptNumber: 'CL-261207-9999',
      shiftId: 'shift_1',
      cashierUid: 'cashier_1',
      cashierName: 'Alex',
      status: 'completed',
      items: [
        {
          productId: 'prod_1',
          sku: 'MUG-01',
          name: 'Ceramic Pour-Over',
          unitPriceCents: 2000,
          qty: 2,
          lineTotalCents: 4000,
          selectedModifiers: [],
          note: '',
        },
      ],
      subtotalCents: 4000,
      discountType: 'none',
      discountValue: 0,
      discountCents: 1000,
      taxRatePercent: 10,
      taxCents: 300,
      tipCents: 300,
      totalCents: 3600,
      paymentMethod: 'split',
      cashTenderedCents: 1500,
      cardPaidCents: 2100,
      changeDueCents: 0,
      orderNote: '',
      customerId: 'cust_1',
      customerName: 'Maya Lin',
      loyaltyPointsEarned: 30,
      loyaltyPointsRedeemed: 200,
      loyaltyDiscountCents: 1000,
    };
    mockedCompleteCheckout.mockResolvedValueOnce(returnedOrder);

    render(
      <RegisterView
        store={sampleStore}
        products={sampleProducts}
        customers={sampleCustomers}
        parkedCarts={[]}
        activeShift={openShift}
        cashierUid="cashier_1"
        cashierName="Alex"
        isOnline
        onQueueOfflineOrder={vi.fn()}
        onOpenShiftModal={vi.fn()}
      />,
    );

    // Add 2x Ceramic Pour-Over ($40.00 subtotal)
    const productButton = screen.getByRole('button', { name: /Ceramic Pour-Over/i });
    await user.click(productButton);
    await user.click(productButton);

    // Attach Maya Lin (250 pts)
    await user.click(screen.getByRole('button', { name: /Attach Customer/i }));
    await user.click(screen.getByRole('button', { name: /Maya Lin/i }));

    // Redeem 2 loyalty blocks (200 pts = $10.00 off -> $30.00 taxable base)
    await user.click(screen.getByRole('button', { name: 'Redeem $5.00' }));
    await user.click(screen.getByRole('button', { name: 'Increase redeemed reward blocks' }));
    expect(screen.getByRole('button', { name: 'Increase redeemed reward blocks' })).toBeDisabled();
    expect(screen.getByText('Loyalty Reward (200 pts)')).toBeInTheDocument();
    expect(screen.getByText('+$30 pts on sale'.replace('$', ''))).toBeInTheDocument();

    // Apply 10% tip ($3.00 -> total $30.00 + $3.00 tax + $3.00 tip = $36.00)
    await user.click(screen.getByRole('button', { name: '10%' }));

    // Charge -> Split $15 cash + $21 card
    await user.click(screen.getByRole('button', { name: 'Charge $36.00' }));
    await user.click(screen.getByRole('button', { name: /Split/i }));

    const modalForm = screen.getByRole('button', { name: 'Complete Sale' }).closest('form')!;
    const splitInput = within(modalForm).getByRole('spinbutton');
    await user.clear(splitInput);
    await user.type(splitInput, '15.00');

    await user.click(screen.getByRole('button', { name: 'Complete Sale' }));

    expect(mockedCompleteCheckout).toHaveBeenCalledTimes(1);
    const [, shiftId, uid, name, payload] = mockedCompleteCheckout.mock.calls[0];
    expect(shiftId).toBe('shift_1');
    expect(uid).toBe('cashier_1');
    expect(name).toBe('Alex');
    expect(payload).toMatchObject({
      subtotalCents: 4000,
      discountCents: 1000,
      taxRatePercent: 10,
      taxCents: 300,
      tipCents: 300,
      totalCents: 3600,
      paymentMethod: 'split',
      cashTenderedCents: 1500,
      cardPaidCents: 2100,
      changeDueCents: 0,
      customerId: 'cust_1',
      customerName: 'Maya Lin',
      loyaltyPointsEarned: 30,
      loyaltyPointsRedeemed: 200,
      loyaltyDiscountCents: 1000,
    });

    // Receipt renders and ticket clears
    expect(await screen.findByText('Receipt CL-261207-9999')).toBeInTheDocument();
    expect(screen.getByText('Ticket is empty')).toBeInTheDocument();
  });
});
