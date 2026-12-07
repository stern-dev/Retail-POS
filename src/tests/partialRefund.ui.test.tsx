// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PartialRefundModal } from '../components/PartialRefundModal';
import { Order, Shift, Store } from '../types/pos';
import { processPartialRefundTransaction } from '../services/posService';

vi.mock('../lib/firebase', () => ({
  db: { __mock: true },
  auth: { currentUser: { uid: 'mgr_1', email: 'mgr@store.test' } },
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
  processPartialRefundTransaction: vi.fn(),
}));

const mockedProcessRefund = vi.mocked(processPartialRefundTransaction);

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
  seededStarterCatalog: true,
};

const activeShift: Shift = {
  id: 'shift_2',
  cashierUid: 'mgr_1',
  cashierName: 'Jordan',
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

const sampleOrder: Order = {
  id: 'ord_1',
  receiptNumber: 'CL-261207-1001',
  shiftId: 'shift_1',
  cashierUid: 'cashier_1',
  cashierName: 'Alex',
  status: 'completed',
  items: [
    {
      productId: 'p1',
      sku: 'SKU-1',
      name: 'Linen Tote',
      unitPriceCents: 3000,
      qty: 2,
      lineTotalCents: 6000,
      selectedModifiers: [],
      note: '',
    },
    {
      productId: 'p2',
      sku: 'SKU-2',
      name: 'Brass Candle',
      unitPriceCents: 2000,
      qty: 1,
      lineTotalCents: 2000,
      selectedModifiers: [],
      note: '',
    },
  ],
  subtotalCents: 8000,
  discountType: 'fixed',
  discountValue: 800,
  discountCents: 800,
  taxRatePercent: 10,
  taxCents: 720,
  tipCents: 400,
  totalCents: 8320,
  paymentMethod: 'split',
  cashTenderedCents: 3000,
  cardPaidCents: 5320,
  changeDueCents: 0,
  orderNote: '',
  customerId: 'cust_1',
  customerName: 'Maya Lin',
  loyaltyPointsEarned: 72,
};

describe('PartialRefundModal UI Integration', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('prorates partial return amounts, tender split, and loyalty clawback and submits restock flag', async () => {
    const user = userEvent.setup();
    const onCompleted = vi.fn();
    const onClose = vi.fn();
    mockedProcessRefund.mockResolvedValueOnce();

    render(
      <PartialRefundModal
        store={sampleStore}
        order={sampleOrder}
        activeShift={activeShift}
        staffUid="mgr_1"
        staffName="Jordan"
        onClose={onClose}
        onCompleted={onCompleted}
      />,
    );

    const submitBtn = screen.getByRole('button', { name: /Refund Selected/i });
    expect(submitBtn).toBeDisabled();

    // Return 1x Linen Tote ($30 gross, -$3 discount, +$2.70 tax = $29.70, 27 pts clawback)
    await user.click(screen.getByRole('button', { name: 'Increase return quantity for Linen Tote' }));

    expect(screen.getByText('Prorated Discount Adjustment')).toBeInTheDocument();
    expect(screen.getByText('-$3.00')).toBeInTheDocument();
    expect(screen.getByText('$2.70')).toBeInTheDocument();
    expect(screen.getByText('$29.70')).toBeInTheDocument();
    expect(screen.getByText('Loyalty Clawback: -27 pts')).toBeInTheDocument();
    expect(screen.getByText(/\$29\.70 Card/)).toBeInTheDocument();

    // Tip checkbox should NOT appear until all remaining items are selected
    expect(screen.queryByLabelText(/Include tip/i)).not.toBeInTheDocument();

    const reasonInput = screen.getByPlaceholderText('Wrong size, damaged, customer return...');
    await user.clear(reasonInput);
    await user.type(reasonInput, 'Size exchange');

    await user.click(screen.getByRole('button', { name: 'Refund Selected ($29.70)' }));

    expect(mockedProcessRefund).toHaveBeenCalledWith('store_1', 'ord_1', 'shift_2', {
      staffUid: 'mgr_1',
      staffName: 'Jordan',
      returnQtyByIndex: { 0: 1 },
      reason: 'Size exchange',
      restockInventory: true,
      includeTip: false,
    });
    expect(onCompleted).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('supports Select All Remaining with tip inclusion and restock disabled', async () => {
    const user = userEvent.setup();
    mockedProcessRefund.mockResolvedValueOnce();

    render(
      <PartialRefundModal
        store={sampleStore}
        order={sampleOrder}
        activeShift={activeShift}
        staffUid="mgr_1"
        staffName="Jordan"
        onClose={vi.fn()}
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Select All Remaining' }));
    const tipCheckbox = screen.getByLabelText(/Include tip/i);
    await user.click(tipCheckbox);

    const restockCheckbox = screen.getByLabelText('Restock returned items to inventory');
    await user.click(restockCheckbox);

    expect(screen.getByRole('button', { name: 'Refund $83.20' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Refund $83.20' }));

    expect(mockedProcessRefund).toHaveBeenCalledWith('store_1', 'ord_1', 'shift_2', {
      staffUid: 'mgr_1',
      staffName: 'Jordan',
      returnQtyByIndex: { 0: 2, 1: 1 },
      reason: 'Customer return',
      restockInventory: false,
      includeTip: true,
    });
  });

  it('renders already-returned states and surfaces transaction errors inline', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    mockedProcessRefund.mockRejectedValueOnce(new Error('Insufficient permissions to issue refund.'));

    const partiallyReturnedOrder: Order = {
      ...sampleOrder,
      status: 'partially_refunded',
      items: [
        { ...sampleOrder.items[0], returnedQty: 2 },
        { ...sampleOrder.items[1], returnedQty: 0 },
      ],
      refundedCents: 5940,
      refundEvents: [
        {
          id: 'ref_1',
          createdAtMs: 1700000000000,
          staffUid: 'mgr_1',
          staffName: 'Jordan',
          reason: 'Gift return',
          restocked: true,
          refundedCents: 5940,
          refundedCashCents: 620,
          refundedCardCents: 5320,
          pointsClawedBack: 54,
          items: [{ productId: 'p1', sku: 'SKU-1', name: 'Linen Tote', qty: 2, refundLineCents: 5940 }],
        },
      ],
    };

    render(
      <PartialRefundModal
        store={sampleStore}
        order={partiallyReturnedOrder}
        activeShift={activeShift}
        staffUid="mgr_1"
        staffName="Jordan"
        onClose={onClose}
      />,
    );

    expect(screen.getByText('Fully Returned')).toBeInTheDocument();
    expect(screen.getByText('Prior Return Events')).toBeInTheDocument();
    expect(screen.getByText(/2× Linen Tote \(Gift return\)/)).toBeInTheDocument();

    await user.click(
      screen.getByRole('button', { name: 'Increase return quantity for Brass Candle' }),
    );
    await user.click(screen.getByRole('button', { name: /Refund \$19\.80/i }));

    expect(await screen.findByText('Insufficient permissions to issue refund.')).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });
});
