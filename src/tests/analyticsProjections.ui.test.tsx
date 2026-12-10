// @vitest-environment jsdom
import { Timestamp } from 'firebase/firestore';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AnalyticsShiftsView } from '../components/AnalyticsShiftsView';
import { Order, Product, Store } from '../types/pos';
import { fetchAnalyticsReportRange, fetchOrdersInRange } from '../services/posService';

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
  fetchAnalyticsReportRange: vi.fn().mockResolvedValue({
    orders: [],
    shifts: [],
    ordersTruncated: false,
    shiftsTruncated: false,
    fromOfflineFallback: false,
  }),
  fetchOrdersInRange: vi.fn().mockResolvedValue({
    orders: [],
    truncated: false,
    fromOfflineFallback: false,
  }),
  fetchPurchaseOrders: vi.fn().mockResolvedValue({
    purchaseOrders: [],
    fromOfflineFallback: false,
  }),
  fetchSuppliers: vi.fn().mockResolvedValue({
    suppliers: [],
    fromOfflineFallback: false,
  }),
}));

const mockedFetchOrdersInRange = vi.mocked(fetchOrdersInRange);
const mockedFetchAnalyticsReportRange = vi.mocked(fetchAnalyticsReportRange);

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
  seededStarterCatalog: true,
};

const sampleProducts: Product[] = [
  {
    id: 'p_croissant',
    sku: 'CRO-01',
    name: 'Butter Croissant',
    category: 'Bakery',
    priceCents: 450,
    stockQty: 3,
    lowStockThreshold: 6,
    trackInventory: true,
    imageUrl: '',
    modifierGroups: [],
    active: true,
  },
  {
    id: 'p_mug',
    sku: 'MUG-01',
    name: 'Stoneware Mug',
    category: 'Goods',
    priceCents: 2200,
    stockQty: 40,
    lowStockThreshold: 4,
    trackInventory: true,
    imageUrl: '',
    modifierGroups: [],
    active: true,
  },
];

function makeOrderOnDaysAgo(
  id: string,
  daysAgo: number,
  hour: number,
  totalCents: number,
  qty = 2,
): Order {
  const now = new Date();
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysAgo, hour, 15, 0);
  return {
    id,
    receiptNumber: `CL-${id}`,
    shiftId: 'shift_1',
    cashierUid: 'cashier_1',
    cashierName: 'Alex',
    status: 'completed',
    items: [
      {
        productId: 'p_croissant',
        sku: 'CRO-01',
        name: 'Butter Croissant',
        qty,
        unitPriceCents: 450,
        selectedModifiers: [],
        note: '',
        lineTotalCents: qty * 450,
      },
    ],
    subtotalCents: totalCents,
    discountType: 'none',
    discountValue: 0,
    discountCents: 0,
    taxRatePercent: 0,
    taxCents: 0,
    tipCents: 0,
    totalCents,
    paymentMethod: 'card',
    cashTenderedCents: 0,
    cardPaidCents: totalCents,
    changeDueCents: 0,
    orderNote: '',
    createdAt: Timestamp.fromDate(d),
  };
}

describe('AnalyticsShiftsView Revenue Projections UI', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    Object.defineProperty(window.navigator, 'onLine', {
      configurable: true,
      value: true,
    });
  });

  it('renders the full-width Revenue Projections widget with forecast KPIs, restock alert, and interactive day selection', async () => {
    const user = userEvent.setup();
    const baselineOrders: Order[] = [
      // Yesterday: $120
      makeOrderOnDaysAgo('o1', 1, 10, 12000, 6),
      // 3 days ago: $360 across 3 orders in 10:00–12:59
      makeOrderOnDaysAgo('o2', 3, 10, 12000, 4),
      makeOrderOnDaysAgo('o3', 3, 11, 14000, 4),
      makeOrderOnDaysAgo('o4', 3, 12, 10000, 4),
      // 6 days ago: $180
      makeOrderOnDaysAgo('o5', 6, 11, 18000, 6),
    ];

    mockedFetchOrdersInRange.mockResolvedValue({
      orders: baselineOrders,
      truncated: false,
      fromOfflineFallback: false,
    });

    render(
      <AnalyticsShiftsView
        store={sampleStore}
        products={sampleProducts}
        orders={[]}
        shifts={[]}
        activeShift={null}
        onOpenShiftModal={vi.fn()}
      />,
    );

    expect(await screen.findByRole('heading', { name: 'Revenue Projections' })).toBeInTheDocument();

    await waitFor(() => {
      expect(mockedFetchOrdersInRange).toHaveBeenCalledTimes(1);
    });

    // Projection KPIs & restock alert render once baseline loads
    await waitFor(() => {
      expect(screen.getByTestId('projected-week-revenue')).not.toHaveTextContent('$0.00');
    });
    expect(screen.getByTestId('projected-week-orders')).toHaveTextContent(/orders/i);
    expect(screen.getByTestId('projected-peak-window')).toHaveTextContent(/\(/);

    // Butter Croissant has only 3 on hand vs 7d projected demand => shows Shortfall restock alert
    expect(screen.getByText('Butter Croissant')).toBeInTheDocument();
    expect(screen.getByText('Shortfall')).toBeInTheDocument();

    // Clicking an unselected forecast bar switches selection and updates the readout strip
    const unselectedBars = screen.getAllByRole('button', {
      name: /projected .* approximately/i,
      pressed: false,
    });
    expect(unselectedBars.length).toBeGreaterThan(0);
    await user.click(unselectedBars[0]);
    expect(unselectedBars[0]).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('projection-day-readout')).toBeInTheDocument();

    // Switching top date scope to Last 7 Days keeps Revenue Projections baseline visible
    await user.click(screen.getByRole('button', { name: 'Last 7 Days' }));
    expect(screen.getByRole('heading', { name: 'Revenue Projections' })).toBeInTheDocument();
    expect(mockedFetchAnalyticsReportRange).not.toHaveBeenCalled();

    // Staffing Requirements 7-day table renders with adjustable Orders / Staff ratio
    const staffingSection = screen.getByTestId('staffing-requirements-section');
    expect(staffingSection).toBeInTheDocument();
    expect(
      screen.getByRole('table', { name: '7-day staffing requirements breakdown' }),
    ).toBeInTheDocument();

    const ratioInput = screen.getByTestId('orders-per-staff-input') as HTMLInputElement;
    expect(ratioInput.value).toBe('25');
    expect(screen.getByTestId('staffing-mode-indicator')).toHaveTextContent(/Store Settings/i);

    // Decrease ratio via -5 stepper twice (25 -> 15) enters temporary what-if override mode
    const decBtn = screen.getByRole('button', { name: 'Decrease orders per staff' });
    await user.click(decBtn);
    await user.click(decBtn);
    expect(ratioInput.value).toBe('15');
    expect(screen.getByTestId('staffing-mode-indicator')).toHaveTextContent(
      /Temporary what-if override/i,
    );

    // Reset to Store Settings restores baseline ratio
    await user.click(screen.getByRole('button', { name: /Reset to Store Settings/i }));
    expect(ratioInput.value).toBe('25');
    expect(screen.getByTestId('staffing-mode-indicator')).toHaveTextContent(/Store Settings/i);

    // Selecting a staffing row highlights it and syncs with the forecast bar selection
    const staffingRows = staffingSection.querySelectorAll('tbody tr');
    expect(staffingRows).toHaveLength(7);
    const secondDayButton = staffingRows[1].querySelector('button');
    expect(secondDayButton).toBeTruthy();
    if (secondDayButton) {
      await user.click(secondDayButton);
      expect(secondDayButton).toHaveAttribute('aria-pressed', 'true');
    }
  });

  it('applies store-configured default and weekday overrides inside Staffing Requirements', async () => {
    const orders = [makeOrderOnDaysAgo('o1', 1, 10, 12000, 6)];
    mockedFetchOrdersInRange.mockResolvedValue({
      orders,
      truncated: false,
      fromOfflineFallback: false,
    });

    const tomorrowDow = String((new Date().getDay() + 1) % 7);
    const customStore: Store = {
      ...sampleStore,
      staffingDefaultOrdersPerStaff: 35,
      staffingWeekdayOverrides: {
        [tomorrowDow]: 12,
      },
    };

    render(
      <AnalyticsShiftsView
        store={customStore}
        products={sampleProducts}
        orders={[]}
        shifts={[]}
        activeShift={null}
        onOpenShiftModal={vi.fn()}
      />,
    );

    expect(await screen.findByTestId('staffing-mode-indicator')).toHaveTextContent(
      /weekday overrides active/i,
    );
    const ratioInput = screen.getByTestId('orders-per-staff-input') as HTMLInputElement;
    expect(ratioInput.value).toBe('35');
    expect(screen.getByText('12/shift')).toBeInTheDocument();
    expect(screen.getByText('custom')).toBeInTheDocument();
  });

  it('displays offline fallback estimate from workspace orders when offline', async () => {
    mockedFetchOrdersInRange.mockResolvedValue({
      orders: [],
      truncated: false,
      fromOfflineFallback: true,
    });

    const localOrders = [makeOrderOnDaysAgo('local_1', 0, 11, 7500, 3)];

    render(
      <AnalyticsShiftsView
        store={sampleStore}
        products={sampleProducts}
        orders={localOrders}
        shifts={[]}
        activeShift={null}
        onOpenShiftModal={vi.fn()}
      />,
    );

    expect(await screen.findByText(/Offline estimate · using cached recent orders/i)).toBeInTheDocument();
    // 7 * $75.00 = $525.00
    expect(screen.getByTestId('projected-week-revenue')).toHaveTextContent('$525.00');
  });
});
