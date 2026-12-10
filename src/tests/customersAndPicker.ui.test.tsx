// @vitest-environment jsdom
import { Timestamp } from 'firebase/firestore';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { CustomerPickerModal } from '../components/CustomerPickerModal';
import { CustomersView } from '../components/CustomersView';
import { Customer, Order, Store } from '../types/pos';
import {
  createCustomer,
  deleteCustomer,
  fetchCustomerOrders,
  fetchLoyaltyOrdersRange,
  updateCustomerProfile,
} from '../services/posService';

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
  createCustomer: vi.fn(),
  deleteCustomer: vi.fn(),
  fetchCustomerOrders: vi.fn(),
  fetchLoyaltyOrdersRange: vi.fn().mockResolvedValue({
    orders: [],
    truncated: false,
    fromOfflineFallback: false,
  }),
  updateCustomerProfile: vi.fn(),
}));

const mockedCreateCustomer = vi.mocked(createCustomer);
const mockedUpdateCustomer = vi.mocked(updateCustomerProfile);
const mockedDeleteCustomer = vi.mocked(deleteCustomer);
const mockedFetchCustomerOrders = vi.mocked(fetchCustomerOrders);
const mockedFetchLoyaltyOrders = vi.mocked(fetchLoyaltyOrdersRange);

const sampleStore: Store = {
  id: 'store_1',
  ownerId: 'owner_1',
  name: 'Counterline Atelier',
  address: '100 Main St',
  phone: '555-0100',
  currencySymbol: '$',
  taxRatePercent: 8.5,
  lowStockDefault: 3,
  receiptFooter: 'Thanks!',
  loyaltyEnabled: true,
  loyaltyPointsPerUnit: 1,
  loyaltyRedeemPointsBlock: 100,
  loyaltyRedeemValueCents: 500,
  seededStarterCatalog: true,
};

const sampleCustomers: Customer[] = [
  {
    id: 'c1',
    name: 'Maya Lin',
    phone: '555-2345',
    email: 'maya@example.com',
    notes: 'Prefers linen wrap',
    pointsBalance: 240,
    lifetimeSpendCents: 18500,
    visitCount: 4,
    lastOrderAt: null,
  },
  {
    id: 'c2',
    name: 'Sam Patel',
    phone: '555-9988',
    email: 'sam@example.com',
    notes: '',
    pointsBalance: 50,
    lifetimeSpendCents: 4500,
    visitCount: 1,
    lastOrderAt: null,
  },
];

describe('CustomerPickerModal & CustomersView UI Integration', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('filters customers, enforces offline creation guard, and creates/attaches new customer inline', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    const onClearSelection = vi.fn();
    const onClose = vi.fn();

    const { rerender } = render(
      <CustomerPickerModal
        storeId="store_1"
        currencySymbol="$"
        customers={sampleCustomers}
        selectedCustomerId="c1"
        isOnline={false}
        onSelect={onSelect}
        onClearSelection={onClearSelection}
        onClose={onClose}
      />,
    );

    // Offline state disables New Customer creation and shows warning
    expect(screen.getByRole('button', { name: 'New Customer' })).toBeDisabled();
    expect(screen.getByText(/creating new profiles requires a connection/i)).toBeInTheDocument();

    // Detach customer works offline
    await user.click(screen.getByRole('button', { name: 'Detach Customer' }));
    expect(onClearSelection).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);

    // Online state: search & create new profile
    rerender(
      <CustomerPickerModal
        storeId="store_1"
        currencySymbol="$"
        customers={sampleCustomers}
        selectedCustomerId={null}
        isOnline
        onSelect={onSelect}
        onClearSelection={onClearSelection}
        onClose={onClose}
      />,
    );

    const searchInput = screen.getByPlaceholderText('Search name, phone, or email...');
    await user.type(searchInput, 'sam@example');
    expect(screen.getByText('Sam Patel')).toBeInTheDocument();
    expect(screen.queryByText('Maya Lin')).not.toBeInTheDocument();

    await user.clear(searchInput);
    await user.type(searchInput, 'Elena Brooks');
    expect(screen.getByText('No matching customer found.')).toBeInTheDocument();

    const createdCustomer: Customer = {
      id: 'c3',
      name: 'Elena Brooks',
      phone: '555-7700',
      email: 'elena@example.com',
      notes: 'Ceramic club',
      pointsBalance: 0,
      lifetimeSpendCents: 0,
      visitCount: 0,
      lastOrderAt: null,
    };
    mockedCreateCustomer.mockResolvedValueOnce(createdCustomer);

    await user.click(screen.getByRole('button', { name: 'New Customer' }));
    await user.type(screen.getByPlaceholderText('(555) 234-5678'), '555-7700');
    await user.type(screen.getByPlaceholderText('maya@example.com'), 'elena@example.com');
    await user.type(screen.getByPlaceholderText('Prefers linen packaging, VIP regular...'), 'Ceramic club');
    await user.click(screen.getByRole('button', { name: 'Save & Attach' }));

    expect(mockedCreateCustomer).toHaveBeenCalledWith('store_1', {
      name: 'Elena Brooks',
      phone: '555-7700',
      email: 'elena@example.com',
      notes: 'Ceramic club',
    });
    expect(onSelect).toHaveBeenCalledWith(createdCustomer);
  });

  it('renders KPIs, loads purchase history, and gates profile edits & deletes to managers', async () => {
    const user = userEvent.setup();
    const customerOrder: Order = {
      id: 'ord_hist_1',
      receiptNumber: 'CL-261207-4444',
      shiftId: 'shift_1',
      cashierUid: 'cashier_1',
      cashierName: 'Alex',
      status: 'completed',
      items: [
        {
          productId: 'p1',
          sku: 'SKU-1',
          name: 'Linen Throw',
          unitPriceCents: 4500,
          qty: 1,
          lineTotalCents: 4500,
          selectedModifiers: [],
          note: '',
        },
      ],
      subtotalCents: 4500,
      discountType: 'none',
      discountValue: 0,
      discountCents: 0,
      taxRatePercent: 8.5,
      taxCents: 383,
      tipCents: 0,
      totalCents: 4883,
      paymentMethod: 'card',
      cashTenderedCents: 0,
      cardPaidCents: 4883,
      changeDueCents: 0,
      orderNote: '',
      customerId: 'c1',
      customerName: 'Maya Lin',
      loyaltyPointsEarned: 45,
    };
    mockedFetchCustomerOrders.mockResolvedValue([customerOrder]);
    mockedUpdateCustomer.mockResolvedValueOnce();
    mockedDeleteCustomer.mockResolvedValueOnce();

    // Cashier view (canManageCustomers = false)
    const { rerender } = render(
      <CustomersView
        store={sampleStore}
        customers={sampleCustomers}
        canManageCustomers={false}
        isOnline
      />,
    );

    expect(screen.getByText('290')).toBeInTheDocument(); // 240 + 50 pts
    expect(screen.getByText('$230.00')).toBeInTheDocument(); // $185 + $45

    await user.click(screen.getByText('Maya Lin'));
    await waitFor(() => {
      expect(mockedFetchCustomerOrders).toHaveBeenCalledWith('store_1', 'c1', 50);
    });
    expect(await screen.findByText('CL-261207-4444')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Edit Profile / Points' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument();

    // Manager view (canManageCustomers = true)
    rerender(
      <CustomersView
        store={sampleStore}
        customers={sampleCustomers}
        canManageCustomers
        isOnline
      />,
    );

    await user.click(screen.getByRole('button', { name: 'Edit Profile / Points' }));
    const pointsInput = screen.getByDisplayValue('240');
    await user.clear(pointsInput);
    await user.type(pointsInput, '300');
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));

    expect(mockedUpdateCustomer).toHaveBeenCalledWith('store_1', 'c1', {
      name: 'Maya Lin',
      phone: '555-2345',
      email: 'maya@example.com',
      notes: 'Prefers linen wrap',
      pointsBalance: 300,
    });

    await user.click(screen.getByRole('button', { name: 'Delete' }));
    await user.click(screen.getByRole('button', { name: 'Confirm Delete' }));
    expect(mockedDeleteCustomer).toHaveBeenCalledWith('store_1', 'c1');
  });

  it('switches to Loyalty sub-tab, displays redemptions and participation trends, and opens Top Spender detail modal', async () => {
    const user = userEvent.setup();
    const now = new Date();
    const yesterday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 13, 0);

    const thirtyDayOrders: Order[] = [
      {
        id: 'ord_loy_1',
        receiptNumber: 'CL-LOY-101',
        shiftId: 'shift_1',
        cashierUid: 'mgr_1',
        cashierName: 'Alex',
        status: 'completed',
        items: [],
        subtotalCents: 6500,
        discountType: 'none',
        discountValue: 0,
        discountCents: 0,
        taxRatePercent: 0,
        taxCents: 0,
        tipCents: 0,
        totalCents: 6000,
        paymentMethod: 'card',
        cashTenderedCents: 0,
        cardPaidCents: 6000,
        changeDueCents: 0,
        orderNote: '',
        customerId: 'c1',
        customerName: 'Maya Lin',
        loyaltyPointsEarned: 60,
        loyaltyPointsRedeemed: 100,
        loyaltyDiscountCents: 500,
        createdAt: Timestamp.fromDate(yesterday),
      },
      {
        id: 'ord_loy_2',
        receiptNumber: 'CL-LOY-102',
        shiftId: 'shift_1',
        cashierUid: 'mgr_1',
        cashierName: 'Alex',
        status: 'completed',
        items: [],
        subtotalCents: 2000,
        discountType: 'none',
        discountValue: 0,
        discountCents: 0,
        taxRatePercent: 0,
        taxCents: 0,
        tipCents: 0,
        totalCents: 2000,
        paymentMethod: 'cash',
        cashTenderedCents: 2000,
        cardPaidCents: 0,
        changeDueCents: 0,
        orderNote: '',
        customerId: null,
        createdAt: Timestamp.fromDate(now),
      },
    ];

    mockedFetchLoyaltyOrders.mockResolvedValue({
      orders: thirtyDayOrders,
      truncated: false,
      fromOfflineFallback: false,
    });
    mockedFetchCustomerOrders.mockResolvedValue([thirtyDayOrders[0]]);

    render(
      <CustomersView
        store={sampleStore}
        customers={sampleCustomers}
        orders={thirtyDayOrders}
        canManageCustomers
        isOnline
      />,
    );

    await user.click(screen.getByRole('tab', { name: 'Loyalty' }));

    expect((await screen.findAllByText('100 pts')).length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText('60 pts')).toBeInTheDocument();
    expect(screen.getByText('50%')).toBeInTheDocument();
    expect(screen.getByText('1 of 2 orders attached')).toBeInTheDocument();

    // Switch chart metric between Points Activity and Order Attachment
    await user.click(screen.getByRole('button', { name: 'Order Attachment' }));
    expect(screen.getByText('Daily member-attached orders vs. guest checkouts')).toBeInTheDocument();

    // Switch timeframe to Last 7 Days and trigger range query
    await user.click(screen.getByRole('button', { name: 'Last 7 Days' }));
    await waitFor(() => {
      expect(mockedFetchLoyaltyOrders).toHaveBeenCalledTimes(2);
    });

    // Toggle Top Spenders to Lifetime Spend and verify Sam Patel & Maya Lin are clickable
    await user.click(screen.getByRole('button', { name: 'Lifetime Spend' }));
    expect(screen.getByText('Sam Patel')).toBeInTheDocument();

    // Click Maya Lin in Top Spenders Leaderboard -> opens shared Customer Detail modal
    await user.click(screen.getByText('Maya Lin'));
    await waitFor(() => {
      expect(mockedFetchCustomerOrders).toHaveBeenCalledWith('store_1', 'c1', 50);
    });
    expect(await screen.findByText('CL-LOY-101')).toBeInTheDocument();
  });
});
