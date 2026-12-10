// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StoreSettingsModal } from '../components/StoreSettingsModal';
import { Store } from '../types/pos';
import { updateStoreSettings } from '../services/posService';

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
  updateStoreSettings: vi.fn().mockResolvedValue(undefined),
  fetchStoreActivityAuditPage: vi.fn().mockResolvedValue({
    entries: [],
    lastDoc: null,
    hasMore: false,
    fromOfflineFallback: false,
  }),
}));

vi.mock('../hooks/usePWAInstall', () => ({
  usePWAInstall: () => ({
    canPrompt: false,
    isInstalled: false,
    promptInstall: vi.fn(),
  }),
}));

const mockedUpdateStoreSettings = vi.mocked(updateStoreSettings);

const sampleStore: Store = {
  id: 'store_1',
  ownerId: 'owner_1',
  name: 'Counterline Atelier',
  address: '100 Main St',
  phone: '555-0100',
  currencySymbol: '$',
  taxRatePercent: 8.5,
  lowStockDefault: 4,
  receiptFooter: 'Thanks!',
  staffingDefaultOrdersPerStaff: 25,
  staffingWeekdayOverrides: {
    '5': 20,
  },
  seededStarterCatalog: true,
};

describe('StoreSettingsModal Staffing Configuration UI', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('allows managers to configure default and weekday orders-per-staff overrides and saves to Firestore', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();

    render(
      <StoreSettingsModal
        store={sampleStore}
        userEmail="mgr@store.test"
        userUid="mgr_1"
        userRole="manager"
        onViewLandingPage={vi.fn()}
        onClose={onClose}
      />,
    );

    // Manager sees Staffing tab (and does not see Owner-only Staff Management tab)
    const staffingTab = screen.getByRole('tab', { name: 'Staffing' });
    expect(staffingTab).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'Staff Management' })).not.toBeInTheDocument();

    await user.click(staffingTab);

    // Default input shows 25; change to 30
    const defaultInput = screen.getByTestId('settings-staffing-default-input');
    expect(defaultInput).toHaveValue(25);
    await user.clear(defaultInput);
    await user.type(defaultInput, '30');

    // Friday ('5') was initially customized to 20; reset it back to default
    const fridayRow = screen.getByTestId('settings-staffing-row-5');
    expect(screen.getByTestId('settings-staffing-override-5')).toHaveValue(20);
    const useDefaultBtn = fridayRow.querySelector('button');
    expect(useDefaultBtn).toHaveTextContent('Use Default');
    if (useDefaultBtn) {
      await user.click(useDefaultBtn);
    }
    expect(screen.queryByTestId('settings-staffing-override-5')).not.toBeInTheDocument();

    // Customize Saturday ('6') to 15
    await user.click(screen.getByRole('button', { name: 'Customize Saturday orders per staff' }));
    const satInput = screen.getByTestId('settings-staffing-override-6');
    await user.clear(satInput);
    await user.type(satInput, '15');

    // Save Settings
    await user.click(screen.getByRole('button', { name: 'Save Settings' }));

    await waitFor(() => {
      expect(mockedUpdateStoreSettings).toHaveBeenCalledTimes(1);
    });

    expect(mockedUpdateStoreSettings).toHaveBeenCalledWith(
      'store_1',
      expect.objectContaining({
        staffingDefaultOrdersPerStaff: 30,
        staffingWeekdayOverrides: {
          '6': 15,
        },
      }),
      expect.objectContaining({
        previousStore: sampleStore,
        actor: {
          uid: 'mgr_1',
          email: 'mgr@store.test',
          role: 'manager',
        },
      }),
    );
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
