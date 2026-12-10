// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Timestamp } from 'firebase/firestore';
import { StoreSettingsModal } from '../components/StoreSettingsModal';
import { Store, StoreActivityAuditEntry } from '../types/pos';
import { fetchStoreActivityAuditPage, updateStoreSettings } from '../services/posService';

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
  fetchStoreActivityAuditPage: vi.fn(),
}));

vi.mock('../hooks/usePWAInstall', () => ({
  usePWAInstall: () => ({
    canPrompt: false,
    isInstalled: false,
    promptInstall: vi.fn(),
  }),
}));

vi.mock('../hooks/useOnlineStatus', () => ({
  useOnlineStatus: () => true,
}));

const mockedFetchAuditPage = vi.mocked(fetchStoreActivityAuditPage);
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
  staffingWeekdayOverrides: { '6': 18 },
  seededStarterCatalog: true,
};

const sampleEntries: StoreActivityAuditEntry[] = [
  {
    id: 'audit_1',
    section: 'staffing',
    action: 'settings_updated',
    summary: 'Updated Saturday Orders / Staff',
    actorUid: 'mgr_1',
    actorEmail: 'mgr@store.test',
    actorRole: 'manager',
    changes: [
      {
        field: 'Saturday Orders / Staff',
        before: 'Default (25/shift)',
        after: '18 orders/shift (Custom)',
      },
    ],
    createdAt: Timestamp.fromDate(new Date('2026-12-08T10:30:00Z')),
  },
  {
    id: 'audit_2',
    section: 'staff',
    action: 'staff_invited',
    summary: 'Invited casey@store.test as Cashier',
    actorUid: 'owner_1',
    actorEmail: 'owner@store.test',
    actorRole: 'owner',
    changes: [
      {
        field: 'Team Invitation',
        before: 'None',
        after: 'casey@store.test (Cashier)',
      },
    ],
    createdAt: Timestamp.fromDate(new Date('2026-12-07T09:15:00Z')),
  },
];

describe('StoreSettingsModal Activity Audit Tab UI', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockedFetchAuditPage.mockResolvedValue({
      entries: sampleEntries,
      lastDoc: null,
      hasMore: false,
      fromOfflineFallback: false,
    });
  });

  it('displays actor, timestamp, section summary, and before/after diffs for managers and supports filtering', async () => {
    const user = userEvent.setup();

    render(
      <StoreSettingsModal
        store={sampleStore}
        userEmail="mgr@store.test"
        userUid="mgr_1"
        userRole="manager"
        onViewLandingPage={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    const auditTab = screen.getByRole('tab', { name: 'Activity Audit' });
    expect(auditTab).toBeInTheDocument();
    await user.click(auditTab);

    await waitFor(() => {
      expect(mockedFetchAuditPage).toHaveBeenCalledWith('store_1', null, 50);
    });

    const entry1 = screen.getByTestId('activity-audit-entry-audit_1');
    expect(entry1).toBeInTheDocument();
    expect(screen.getByTestId('activity-audit-entry-audit_2')).toBeInTheDocument();
    expect(within(entry1).getByText('Updated Saturday Orders / Staff')).toBeInTheDocument();
    expect(within(entry1).getByText('mgr@store.test')).toBeInTheDocument();
    expect(within(entry1).getByText('Default (25/shift)')).toBeInTheDocument();
    expect(within(entry1).getByText('18 orders/shift (Custom)')).toBeInTheDocument();

    // Filter to Staffing only
    await user.click(screen.getByTestId('activity-audit-filter-staffing'));
    expect(screen.getByTestId('activity-audit-entry-audit_1')).toBeInTheDocument();
    expect(screen.queryByTestId('activity-audit-entry-audit_2')).not.toBeInTheDocument();

    // Switch back to All and search by invited email
    await user.click(screen.getByTestId('activity-audit-filter-all'));
    const searchInput = screen.getByTestId('activity-audit-search');
    await user.type(searchInput, 'casey@store.test');
    expect(screen.queryByTestId('activity-audit-entry-audit_1')).not.toBeInTheDocument();
    expect(screen.getByTestId('activity-audit-entry-audit_2')).toBeInTheDocument();
  });

  it('is also accessible to store owners and forwards actor audit context on settings save', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();

    render(
      <StoreSettingsModal
        store={sampleStore}
        userEmail="owner@store.test"
        userUid="owner_1"
        userRole="owner"
        onViewLandingPage={vi.fn()}
        onClose={onClose}
      />,
    );

    expect(screen.getByRole('tab', { name: 'Activity Audit' })).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: 'Staffing' }));
    const defaultInput = screen.getByTestId('settings-staffing-default-input');
    await user.clear(defaultInput);
    await user.type(defaultInput, '28');

    await user.click(screen.getByRole('button', { name: 'Save Settings' }));

    await waitFor(() => {
      expect(mockedUpdateStoreSettings).toHaveBeenCalledWith(
        'store_1',
        expect.objectContaining({
          staffingDefaultOrdersPerStaff: 28,
        }),
        expect.objectContaining({
          previousStore: sampleStore,
          actor: {
            uid: 'owner_1',
            email: 'owner@store.test',
            role: 'owner',
          },
        }),
      );
    });
  });
});
