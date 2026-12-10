import { Timestamp } from 'firebase/firestore';
import {
  SCHEMA_LIMITS,
  Store,
  StoreActivityAuditAction,
  StoreActivityAuditDiff,
  StoreActivityAuditEntry,
  StoreActivityAuditSection,
} from '../types/pos';
import { formatTimestamp } from './format';
import { resolveLoyaltyConfig } from './posMath';
import {
  resolveStoreStaffingConfig,
  sanitizeOrdersPerStaff,
  WEEKDAY_STAFFING_DAYS,
} from './revenueProjections';

export interface StoreSettingsUpdatePayload {
  name: string;
  address: string;
  phone: string;
  currencySymbol: string;
  taxRatePercent: number;
  lowStockDefault: number;
  receiptFooter: string;
  receiptBusinessName?: string;
  receiptTagline?: string;
  receiptLogoUrl?: string;
  receiptEmail?: string;
  receiptWebsite?: string;
  receiptFooterSecondary?: string;
  receiptShowLogo?: boolean;
  receiptShowAddress?: boolean;
  receiptShowPhone?: boolean;
  receiptShowEmail?: boolean;
  receiptShowWebsite?: boolean;
  loyaltyEnabled?: boolean;
  loyaltyPointsPerUnit?: number;
  loyaltyRedeemPointsBlock?: number;
  loyaltyRedeemValueCents?: number;
  staffingDefaultOrdersPerStaff?: number;
  staffingWeekdayOverrides?: Record<string, number>;
}

export interface StoreActivityAuditDraft {
  section: StoreActivityAuditSection;
  action: StoreActivityAuditAction;
  summary: string;
  changes: StoreActivityAuditDiff[];
}

export interface AuditActorContext {
  uid: string;
  email: string;
  role: 'owner' | 'manager';
}

export const AUDIT_SECTION_LABELS: Record<StoreActivityAuditSection, string> = {
  general: 'General',
  loyalty: 'Loyalty',
  staffing: 'Staffing',
  receipt: 'Receipt Branding',
  staff: 'Staff Management',
};

export const AUDIT_ACTION_LABELS: Record<StoreActivityAuditAction, string> = {
  settings_updated: 'Settings Updated',
  staff_invited: 'Staff Invited',
  staff_role_changed: 'Role Changed',
  staff_invite_resent: 'Invite Resent',
  staff_removed: 'Staff Removed',
};

export function clampAuditText(value: string, max: number): string {
  const clean = value.trim();
  if (clean.length <= max) return clean;
  if (max <= 3) return clean.slice(0, max);
  return `${clean.slice(0, max - 3)}...`;
}

function clampText(value: string | undefined | null, max: number): string {
  return (value ?? '').trim().slice(0, max);
}

function sanitizeReceiptLogo(raw?: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('data:image/')) {
    return trimmed.length <= SCHEMA_LIMITS.RECEIPT_LOGO_URL_MAX ? trimmed : '';
  }
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed.slice(0, 300);
  }
  return '';
}

function formatAuditValue(value: string | undefined | null, emptyLabel = 'None'): string {
  const clean = (value ?? '').trim();
  if (!clean) return emptyLabel;
  return clampAuditText(clean, SCHEMA_LIMITS.AUDIT_VALUE_MAX);
}

function formatLogoPair(prevLogo: string, nextLogo: string): { before: string; after: string } | null {
  if (prevLogo === nextLogo) return null;
  const prevIsData = prevLogo.startsWith('data:image/');
  const nextIsData = nextLogo.startsWith('data:image/');

  if (prevIsData && nextIsData) {
    return { before: 'Previous uploaded logo', after: 'New uploaded logo' };
  }

  return {
    before: !prevLogo
      ? 'None'
      : prevIsData
        ? 'Uploaded thermal logo'
        : clampAuditText(prevLogo, SCHEMA_LIMITS.AUDIT_VALUE_MAX),
    after: !nextLogo
      ? 'None'
      : nextIsData
        ? 'Uploaded thermal logo'
        : clampAuditText(nextLogo, SCHEMA_LIMITS.AUDIT_VALUE_MAX),
  };
}

function buildSectionSummary(
  section: StoreActivityAuditSection,
  changes: StoreActivityAuditDiff[],
): string {
  if (changes.length === 1) {
    return clampAuditText(`Updated ${changes[0].field}`, SCHEMA_LIMITS.AUDIT_SUMMARY_MAX);
  }
  const previewFields = changes
    .slice(0, 2)
    .map((c) => c.field)
    .join(', ');
  const suffix = changes.length > 2 ? `, +${changes.length - 2} more` : '';
  return clampAuditText(
    `Updated ${changes.length} ${AUDIT_SECTION_LABELS[section]} settings (${previewFields}${suffix})`,
    SCHEMA_LIMITS.AUDIT_SUMMARY_MAX,
  );
}

export function computeStoreSettingsAuditDrafts(params: {
  previousStore: Store;
  nextInput: StoreSettingsUpdatePayload;
}): StoreActivityAuditDraft[] {
  const { previousStore, nextInput } = params;
  const drafts: StoreActivityAuditDraft[] = [];

  // 1. General Store Settings
  const generalChanges: StoreActivityAuditDiff[] = [];
  const prevName = clampText(previousStore.name, SCHEMA_LIMITS.STORE_NAME_MAX) || 'My Boutique';
  const nextName = clampText(nextInput.name, SCHEMA_LIMITS.STORE_NAME_MAX) || 'My Boutique';
  if (prevName !== nextName) {
    generalChanges.push({
      field: 'Shop Name',
      before: formatAuditValue(prevName),
      after: formatAuditValue(nextName),
    });
  }

  const prevAddress = clampText(previousStore.address, SCHEMA_LIMITS.STORE_ADDRESS_MAX);
  const nextAddress = clampText(nextInput.address, SCHEMA_LIMITS.STORE_ADDRESS_MAX);
  if (prevAddress !== nextAddress) {
    generalChanges.push({
      field: 'Address',
      before: formatAuditValue(prevAddress),
      after: formatAuditValue(nextAddress),
    });
  }

  const prevPhone = clampText(previousStore.phone, SCHEMA_LIMITS.STORE_PHONE_MAX);
  const nextPhone = clampText(nextInput.phone, SCHEMA_LIMITS.STORE_PHONE_MAX);
  if (prevPhone !== nextPhone) {
    generalChanges.push({
      field: 'Phone',
      before: formatAuditValue(prevPhone),
      after: formatAuditValue(nextPhone),
    });
  }

  const prevCurrency = clampText(previousStore.currencySymbol, SCHEMA_LIMITS.CURRENCY_MAX) || '$';
  const nextCurrency = clampText(nextInput.currencySymbol, SCHEMA_LIMITS.CURRENCY_MAX) || '$';
  if (prevCurrency !== nextCurrency) {
    generalChanges.push({
      field: 'Currency',
      before: formatAuditValue(prevCurrency),
      after: formatAuditValue(nextCurrency),
    });
  }

  const prevTax = Math.min(50, Math.max(0, Number(previousStore.taxRatePercent) || 0));
  const nextTax = Math.min(50, Math.max(0, Number(nextInput.taxRatePercent) || 0));
  if (prevTax !== nextTax) {
    generalChanges.push({
      field: 'Tax %',
      before: `${prevTax}%`,
      after: `${nextTax}%`,
    });
  }

  const prevLowStock = Math.min(
    10000,
    Math.max(0, Math.round(previousStore.lowStockDefault) || 5),
  );
  const nextLowStock = Math.min(
    10000,
    Math.max(0, Math.round(nextInput.lowStockDefault) || 5),
  );
  if (prevLowStock !== nextLowStock) {
    generalChanges.push({
      field: 'Low Alert Default',
      before: `${prevLowStock} units`,
      after: `${nextLowStock} units`,
    });
  }

  const prevFooter = clampText(previousStore.receiptFooter, SCHEMA_LIMITS.RECEIPT_FOOTER_MAX);
  const nextFooter = clampText(nextInput.receiptFooter, SCHEMA_LIMITS.RECEIPT_FOOTER_MAX);
  if (prevFooter !== nextFooter) {
    generalChanges.push({
      field: 'Primary Receipt Footer',
      before: formatAuditValue(prevFooter),
      after: formatAuditValue(nextFooter),
    });
  }

  if (generalChanges.length > 0) {
    drafts.push({
      section: 'general',
      action: 'settings_updated',
      summary: buildSectionSummary('general', generalChanges),
      changes: generalChanges.slice(0, 30),
    });
  }

  // 2. Loyalty Settings
  const prevLoyalty = resolveLoyaltyConfig(previousStore);
  const nextLoyaltyEnabled = nextInput.loyaltyEnabled ?? true;
  const nextPointsPerUnit = Math.min(
    100,
    Math.max(0, Math.round(nextInput.loyaltyPointsPerUnit ?? 1)),
  );
  const nextRedeemPointsBlock = Math.min(
    100000,
    Math.max(1, Math.round(nextInput.loyaltyRedeemPointsBlock ?? 100)),
  );
  const nextRedeemValueCents = Math.min(
    1000000,
    Math.max(0, Math.round(nextInput.loyaltyRedeemValueCents ?? 500)),
  );

  const loyaltyChanges: StoreActivityAuditDiff[] = [];
  if (prevLoyalty.enabled !== nextLoyaltyEnabled) {
    loyaltyChanges.push({
      field: 'Loyalty Program',
      before: prevLoyalty.enabled ? 'Enabled' : 'Paused',
      after: nextLoyaltyEnabled ? 'Enabled' : 'Paused',
    });
  }
  if (prevLoyalty.pointsPerUnit !== nextPointsPerUnit) {
    loyaltyChanges.push({
      field: 'Points per Unit Spent',
      before: `${prevLoyalty.pointsPerUnit} pt(s)`,
      after: `${nextPointsPerUnit} pt(s)`,
    });
  }
  if (prevLoyalty.redeemPointsBlock !== nextRedeemPointsBlock) {
    loyaltyChanges.push({
      field: 'Points per Reward Block',
      before: `${prevLoyalty.redeemPointsBlock} pts`,
      after: `${nextRedeemPointsBlock} pts`,
    });
  }
  if (prevLoyalty.redeemValueCents !== nextRedeemValueCents) {
    loyaltyChanges.push({
      field: 'Reward Value',
      before: `${prevCurrency}${(prevLoyalty.redeemValueCents / 100).toFixed(2)}`,
      after: `${nextCurrency}${(nextRedeemValueCents / 100).toFixed(2)}`,
    });
  }

  if (loyaltyChanges.length > 0) {
    drafts.push({
      section: 'loyalty',
      action: 'settings_updated',
      summary: buildSectionSummary('loyalty', loyaltyChanges),
      changes: loyaltyChanges.slice(0, 30),
    });
  }

  // 3. Staffing Ratio Configuration (Default + Day-of-Week Overrides)
  const prevStaffing = resolveStoreStaffingConfig(previousStore);
  const nextDefaultRatio =
    nextInput.staffingDefaultOrdersPerStaff !== undefined
      ? sanitizeOrdersPerStaff(Number(nextInput.staffingDefaultOrdersPerStaff))
      : prevStaffing.defaultOrdersPerStaff;

  const nextOverrides: Record<string, number> = {};
  if (nextInput.staffingWeekdayOverrides !== undefined) {
    for (const day of WEEKDAY_STAFFING_DAYS) {
      const raw = nextInput.staffingWeekdayOverrides[day.key];
      if (raw !== undefined && Number.isFinite(Number(raw))) {
        nextOverrides[day.key] = sanitizeOrdersPerStaff(Number(raw));
      }
    }
  } else {
    Object.assign(nextOverrides, prevStaffing.weekdayOverrides);
  }

  const staffingChanges: StoreActivityAuditDiff[] = [];
  const defaultChanged = prevStaffing.defaultOrdersPerStaff !== nextDefaultRatio;
  if (defaultChanged) {
    staffingChanges.push({
      field: 'Default Orders / Staff',
      before: `${prevStaffing.defaultOrdersPerStaff} orders/shift`,
      after: `${nextDefaultRatio} orders/shift`,
    });
  }

  const weekdayChanges: StoreActivityAuditDiff[] = [];
  for (const day of WEEKDAY_STAFFING_DAYS) {
    const prevVal = prevStaffing.weekdayOverrides[day.key];
    const nextVal = nextOverrides[day.key];
    if (prevVal !== nextVal) {
      weekdayChanges.push({
        field: `${day.long} Orders / Staff`,
        before:
          prevVal !== undefined
            ? `${prevVal} orders/shift (Custom)`
            : `Default (${prevStaffing.defaultOrdersPerStaff}/shift)`,
        after:
          nextVal !== undefined
            ? `${nextVal} orders/shift (Custom)`
            : `Default (${nextDefaultRatio}/shift)`,
      });
    }
  }
  staffingChanges.push(...weekdayChanges);

  if (staffingChanges.length > 0) {
    let staffingSummary: string;
    if (defaultChanged && weekdayChanges.length > 0) {
      staffingSummary = `Updated default ratio (${prevStaffing.defaultOrdersPerStaff} -> ${nextDefaultRatio}) and ${weekdayChanges.length} weekday override${weekdayChanges.length === 1 ? '' : 's'}`;
    } else if (defaultChanged) {
      staffingSummary = `Updated default orders-per-staff ratio (${prevStaffing.defaultOrdersPerStaff} -> ${nextDefaultRatio}/shift)`;
    } else if (weekdayChanges.length === 1) {
      staffingSummary = `Updated ${weekdayChanges[0].field}`;
    } else {
      staffingSummary = `Updated ${weekdayChanges.length} weekday orders-per-staff ratios`;
    }

    drafts.push({
      section: 'staffing',
      action: 'settings_updated',
      summary: clampAuditText(staffingSummary, SCHEMA_LIMITS.AUDIT_SUMMARY_MAX),
      changes: staffingChanges.slice(0, 30),
    });
  }

  // 4. Receipt Branding & Visibility Toggles
  const receiptChanges: StoreActivityAuditDiff[] = [];

  const prevBusinessName = clampText(
    previousStore.receiptBusinessName,
    SCHEMA_LIMITS.RECEIPT_BUSINESS_NAME_MAX,
  );
  const nextBusinessName = clampText(
    nextInput.receiptBusinessName,
    SCHEMA_LIMITS.RECEIPT_BUSINESS_NAME_MAX,
  );
  if (prevBusinessName !== nextBusinessName) {
    receiptChanges.push({
      field: 'Receipt Business Name',
      before: formatAuditValue(prevBusinessName, 'Defaults to Shop Name'),
      after: formatAuditValue(nextBusinessName, 'Defaults to Shop Name'),
    });
  }

  const prevTagline = clampText(previousStore.receiptTagline, SCHEMA_LIMITS.RECEIPT_TAGLINE_MAX);
  const nextTagline = clampText(nextInput.receiptTagline, SCHEMA_LIMITS.RECEIPT_TAGLINE_MAX);
  if (prevTagline !== nextTagline) {
    receiptChanges.push({
      field: 'Header Tagline',
      before: formatAuditValue(prevTagline),
      after: formatAuditValue(nextTagline),
    });
  }

  const prevLogo = sanitizeReceiptLogo(previousStore.receiptLogoUrl);
  const nextLogo = sanitizeReceiptLogo(nextInput.receiptLogoUrl);
  const logoDiff = formatLogoPair(prevLogo, nextLogo);
  if (logoDiff) {
    receiptChanges.push({
      field: 'Receipt Logo',
      before: logoDiff.before,
      after: logoDiff.after,
    });
  }

  const prevEmail = clampText(previousStore.receiptEmail, SCHEMA_LIMITS.RECEIPT_EMAIL_MAX);
  const nextEmail = clampText(nextInput.receiptEmail, SCHEMA_LIMITS.RECEIPT_EMAIL_MAX);
  if (prevEmail !== nextEmail) {
    receiptChanges.push({
      field: 'Receipt Email',
      before: formatAuditValue(prevEmail),
      after: formatAuditValue(nextEmail),
    });
  }

  const prevWebsite = clampText(previousStore.receiptWebsite, SCHEMA_LIMITS.RECEIPT_WEBSITE_MAX);
  const nextWebsite = clampText(nextInput.receiptWebsite, SCHEMA_LIMITS.RECEIPT_WEBSITE_MAX);
  if (prevWebsite !== nextWebsite) {
    receiptChanges.push({
      field: 'Receipt Website',
      before: formatAuditValue(prevWebsite),
      after: formatAuditValue(nextWebsite),
    });
  }

  const prevSecondaryFooter = clampText(
    previousStore.receiptFooterSecondary,
    SCHEMA_LIMITS.RECEIPT_FOOTER_SECONDARY_MAX,
  );
  const nextSecondaryFooter = clampText(
    nextInput.receiptFooterSecondary,
    SCHEMA_LIMITS.RECEIPT_FOOTER_SECONDARY_MAX,
  );
  if (prevSecondaryFooter !== nextSecondaryFooter) {
    receiptChanges.push({
      field: 'Secondary Receipt Footer',
      before: formatAuditValue(prevSecondaryFooter),
      after: formatAuditValue(nextSecondaryFooter),
    });
  }

  const prevShowLogo = previousStore.receiptShowLogo ?? Boolean(prevLogo);
  const nextShowLogo = nextInput.receiptShowLogo ?? Boolean(nextLogo);
  if (prevShowLogo !== nextShowLogo) {
    receiptChanges.push({
      field: 'Show Logo on Receipt',
      before: prevShowLogo ? 'Shown' : 'Hidden',
      after: nextShowLogo ? 'Shown' : 'Hidden',
    });
  }

  const prevShowAddress = previousStore.receiptShowAddress ?? true;
  const nextShowAddress = nextInput.receiptShowAddress ?? true;
  if (prevShowAddress !== nextShowAddress) {
    receiptChanges.push({
      field: 'Show Address on Receipt',
      before: prevShowAddress ? 'Shown' : 'Hidden',
      after: nextShowAddress ? 'Shown' : 'Hidden',
    });
  }

  const prevShowPhone = previousStore.receiptShowPhone ?? true;
  const nextShowPhone = nextInput.receiptShowPhone ?? true;
  if (prevShowPhone !== nextShowPhone) {
    receiptChanges.push({
      field: 'Show Phone on Receipt',
      before: prevShowPhone ? 'Shown' : 'Hidden',
      after: nextShowPhone ? 'Shown' : 'Hidden',
    });
  }

  const prevShowEmail = previousStore.receiptShowEmail ?? true;
  const nextShowEmail = nextInput.receiptShowEmail ?? true;
  if (prevShowEmail !== nextShowEmail) {
    receiptChanges.push({
      field: 'Show Email on Receipt',
      before: prevShowEmail ? 'Shown' : 'Hidden',
      after: nextShowEmail ? 'Shown' : 'Hidden',
    });
  }

  const prevShowWebsite = previousStore.receiptShowWebsite ?? true;
  const nextShowWebsite = nextInput.receiptShowWebsite ?? true;
  if (prevShowWebsite !== nextShowWebsite) {
    receiptChanges.push({
      field: 'Show Website on Receipt',
      before: prevShowWebsite ? 'Shown' : 'Hidden',
      after: nextShowWebsite ? 'Shown' : 'Hidden',
    });
  }

  if (receiptChanges.length > 0) {
    drafts.push({
      section: 'receipt',
      action: 'settings_updated',
      summary: buildSectionSummary('receipt', receiptChanges),
      changes: receiptChanges.slice(0, 30),
    });
  }

  return drafts;
}

export function sanitizeAuditChanges(changes: StoreActivityAuditDiff[]): StoreActivityAuditDiff[] {
  return changes.slice(0, 30).map((diff) => ({
    field: clampAuditText(diff.field || 'Setting', 80) || 'Setting',
    before: clampAuditText(diff.before || 'None', SCHEMA_LIMITS.AUDIT_VALUE_MAX),
    after: clampAuditText(diff.after || 'None', SCHEMA_LIMITS.AUDIT_VALUE_MAX),
  }));
}

export function filterStoreActivityAuditEntries(
  entries: StoreActivityAuditEntry[],
  filters: {
    section?: 'all' | StoreActivityAuditSection;
    search?: string;
  },
): StoreActivityAuditEntry[] {
  const section = filters.section ?? 'all';
  const queryText = (filters.search ?? '').trim().toLowerCase();

  return entries.filter((entry) => {
    if (section !== 'all' && entry.section !== section) return false;
    if (!queryText) return true;

    const haystacks = [
      entry.summary,
      entry.actorEmail,
      entry.actorRole,
      AUDIT_SECTION_LABELS[entry.section] ?? entry.section,
      AUDIT_ACTION_LABELS[entry.action] ?? entry.action,
      ...entry.changes.flatMap((c) => [c.field, c.before, c.after]),
    ];

    return haystacks.some((item) => item.toLowerCase().includes(queryText));
  });
}

export function formatAuditTimestamp(ts?: Timestamp | null): string {
  return formatTimestamp(ts);
}
