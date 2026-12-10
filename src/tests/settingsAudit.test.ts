import { describe, expect, it } from 'vitest';
import {
  computeStoreSettingsAuditDrafts,
  filterStoreActivityAuditEntries,
  StoreSettingsUpdatePayload,
} from '../lib/settingsAudit';
import { Store, StoreActivityAuditEntry } from '../types/pos';

const baseStore: Store = {
  id: 'store_1',
  ownerId: 'owner_1',
  name: 'Counterline Atelier',
  address: '100 Main St',
  phone: '555-0100',
  currencySymbol: '$',
  taxRatePercent: 8.5,
  lowStockDefault: 5,
  receiptFooter: 'Thank you for shopping!',
  receiptBusinessName: '',
  receiptTagline: '',
  receiptLogoUrl: '',
  receiptEmail: '',
  receiptWebsite: '',
  receiptFooterSecondary: '',
  receiptShowLogo: false,
  receiptShowAddress: true,
  receiptShowPhone: true,
  receiptShowEmail: true,
  receiptShowWebsite: true,
  loyaltyEnabled: true,
  loyaltyPointsPerUnit: 1,
  loyaltyRedeemPointsBlock: 100,
  loyaltyRedeemValueCents: 500,
  staffingDefaultOrdersPerStaff: 25,
  staffingWeekdayOverrides: {
    '5': 20,
  },
  seededStarterCatalog: true,
};

function makeMatchingPayload(store: Store): StoreSettingsUpdatePayload {
  return {
    name: store.name,
    address: store.address,
    phone: store.phone,
    currencySymbol: store.currencySymbol,
    taxRatePercent: store.taxRatePercent,
    lowStockDefault: store.lowStockDefault,
    receiptFooter: store.receiptFooter,
    receiptBusinessName: store.receiptBusinessName ?? '',
    receiptTagline: store.receiptTagline ?? '',
    receiptLogoUrl: store.receiptLogoUrl ?? '',
    receiptEmail: store.receiptEmail ?? '',
    receiptWebsite: store.receiptWebsite ?? '',
    receiptFooterSecondary: store.receiptFooterSecondary ?? '',
    receiptShowLogo: store.receiptShowLogo ?? false,
    receiptShowAddress: store.receiptShowAddress ?? true,
    receiptShowPhone: store.receiptShowPhone ?? true,
    receiptShowEmail: store.receiptShowEmail ?? true,
    receiptShowWebsite: store.receiptShowWebsite ?? true,
    loyaltyEnabled: store.loyaltyEnabled ?? true,
    loyaltyPointsPerUnit: store.loyaltyPointsPerUnit ?? 1,
    loyaltyRedeemPointsBlock: store.loyaltyRedeemPointsBlock ?? 100,
    loyaltyRedeemValueCents: store.loyaltyRedeemValueCents ?? 500,
    staffingDefaultOrdersPerStaff: store.staffingDefaultOrdersPerStaff ?? 25,
    staffingWeekdayOverrides: { ...(store.staffingWeekdayOverrides ?? {}) },
  };
}

describe('settingsAudit diff engine', () => {
  it('returns no audit drafts on a no-op settings save', () => {
    const drafts = computeStoreSettingsAuditDrafts({
      previousStore: baseStore,
      nextInput: makeMatchingPayload(baseStore),
    });

    expect(drafts).toEqual([]);
  });

  it('tracks default orders-per-staff and weekday override additions/removals', () => {
    const nextInput = makeMatchingPayload(baseStore);
    nextInput.staffingDefaultOrdersPerStaff = 30;
    nextInput.staffingWeekdayOverrides = {
      '6': 15, // Saturday customized, Friday ('5') cleared back to default
    };

    const drafts = computeStoreSettingsAuditDrafts({
      previousStore: baseStore,
      nextInput,
    });

    expect(drafts).toHaveLength(1);
    expect(drafts[0].section).toBe('staffing');
    expect(drafts[0].action).toBe('settings_updated');
    expect(drafts[0].summary).toContain('25 -> 30');
    expect(drafts[0].changes).toEqual([
      {
        field: 'Default Orders / Staff',
        before: '25 orders/shift',
        after: '30 orders/shift',
      },
      {
        field: 'Friday Orders / Staff',
        before: '20 orders/shift (Custom)',
        after: 'Default (30/shift)',
      },
      {
        field: 'Saturday Orders / Staff',
        before: 'Default (25/shift)',
        after: '15 orders/shift (Custom)',
      },
    ]);
  });

  it('emits separate section drafts when multiple sections change and summarizes uploaded logos safely', () => {
    const nextInput = makeMatchingPayload(baseStore);
    nextInput.taxRatePercent = 9.25;
    nextInput.loyaltyEnabled = false;
    nextInput.receiptLogoUrl = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwC';
    nextInput.receiptShowLogo = true;

    const drafts = computeStoreSettingsAuditDrafts({
      previousStore: baseStore,
      nextInput,
    });

    expect(drafts.map((d) => d.section)).toEqual(['general', 'loyalty', 'receipt']);

    const receiptDraft = drafts.find((d) => d.section === 'receipt');
    expect(receiptDraft?.changes).toContainEqual({
      field: 'Receipt Logo',
      before: 'None',
      after: 'Uploaded thermal logo',
    });
    expect(JSON.stringify(receiptDraft)).not.toContain('data:image/');
  });

  it('filters audit entries by section and search query across actor and diff values', () => {
    const entries: StoreActivityAuditEntry[] = [
      {
        id: 'a1',
        section: 'staffing',
        action: 'settings_updated',
        summary: 'Updated Saturday Orders / Staff',
        actorUid: 'mgr_1',
        actorEmail: 'alex.manager@store.test',
        actorRole: 'manager',
        changes: [
          {
            field: 'Saturday Orders / Staff',
            before: 'Default (25/shift)',
            after: '15 orders/shift (Custom)',
          },
        ],
      },
      {
        id: 'a2',
        section: 'staff',
        action: 'staff_invited',
        summary: 'Invited jamie@store.test as Cashier',
        actorUid: 'owner_1',
        actorEmail: 'owner@store.test',
        actorRole: 'owner',
        changes: [
          {
            field: 'Team Invitation',
            before: 'None',
            after: 'jamie@store.test (Cashier)',
          },
        ],
      },
    ];

    expect(filterStoreActivityAuditEntries(entries, { section: 'staffing' })).toHaveLength(1);
    expect(filterStoreActivityAuditEntries(entries, { search: 'alex.manager' })).toHaveLength(1);
    expect(filterStoreActivityAuditEntries(entries, { search: '15 orders/shift' })).toHaveLength(1);
    expect(
      filterStoreActivityAuditEntries(entries, { section: 'general', search: '' }),
    ).toHaveLength(0);
  });
});
