import React, { useMemo, useRef, useState } from 'react';
import { signOut } from 'firebase/auth';
import { Eye, EyeOff, Image as ImageIcon, LogOut, Trash2, Upload, X } from 'lucide-react';
import { auth } from '../lib/firebase';
import { Order, SCHEMA_LIMITS, Store, StoreRole } from '../types/pos';
import { updateStoreSettings } from '../services/posService';
import { formatCents, formatPlainTextReceipt, parseCurrencyInputToCents } from '../lib/format';
import { resolveLoyaltyConfig } from '../lib/posMath';
import { isValidExternalLogoUrl, processReceiptLogoFile } from '../lib/receiptLogo';
import { PWAInstallButton } from './PWAInstallButton';
import { ThermalReceipt } from './ThermalReceipt';
import { StaffManagementTab } from './StaffManagementTab';
import { StoreActivityAuditTab } from './StoreActivityAuditTab';
import {
  MAX_ORDERS_PER_STAFF,
  MIN_ORDERS_PER_STAFF,
  resolveStoreStaffingConfig,
  sanitizeOrdersPerStaff,
  WEEKDAY_STAFFING_DAYS,
} from '../lib/revenueProjections';

interface StoreSettingsModalProps {
  store: Store;
  userEmail: string;
  userUid: string;
  userRole: StoreRole;
  onViewLandingPage: () => void;
  onClose: () => void;
}

type SettingsTab = 'general' | 'loyalty' | 'staffing' | 'receipt' | 'staff' | 'audit';
type PreviewMode = 'thermal' | 'digital';

function VisibilityToggle({
  visible,
  label,
  onToggle,
}: {
  visible: boolean;
  label: string;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={visible}
      aria-label={`${visible ? 'Hide' : 'Show'} ${label} on receipt`}
      className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
        visible
          ? 'bg-amber-500/10 border-amber-500/40 text-amber-300 hover:bg-amber-500/20'
          : 'glass-inset text-[#64748B] hover:text-[#94A3B8]'
      }`}
    >
      {visible ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
      <span>{visible ? 'Shown' : 'Hidden'}</span>
    </button>
  );
}

export function StoreSettingsModal({
  store,
  userEmail,
  userUid,
  userRole,
  onViewLandingPage,
  onClose,
}: StoreSettingsModalProps) {
  const [activeTab, setActiveTab] = useState<SettingsTab>('general');
  const [previewMode, setPreviewMode] = useState<PreviewMode>('thermal');

  // General store settings
  const [name, setName] = useState(store.name);
  const [address, setAddress] = useState(store.address);
  const [phone, setPhone] = useState(store.phone);
  const [currencySymbol, setCurrencySymbol] = useState(store.currencySymbol);
  const [taxRate, setTaxRate] = useState(String(store.taxRatePercent));
  const [lowStockDefault, setLowStockDefault] = useState(String(store.lowStockDefault));

  // Receipt header, logo, contact, visibility & footer customization
  const [receiptBusinessName, setReceiptBusinessName] = useState(store.receiptBusinessName ?? '');
  const [receiptTagline, setReceiptTagline] = useState(store.receiptTagline ?? '');
  const [receiptLogoUrl, setReceiptLogoUrl] = useState(store.receiptLogoUrl ?? '');
  const [receiptEmail, setReceiptEmail] = useState(store.receiptEmail ?? '');
  const [receiptWebsite, setReceiptWebsite] = useState(store.receiptWebsite ?? '');
  const [receiptFooter, setReceiptFooter] = useState(store.receiptFooter);
  const [receiptFooterSecondary, setReceiptFooterSecondary] = useState(
    store.receiptFooterSecondary ?? '',
  );
  const [receiptShowLogo, setReceiptShowLogo] = useState(
    store.receiptShowLogo ?? Boolean((store.receiptLogoUrl || '').trim()),
  );
  const [receiptShowAddress, setReceiptShowAddress] = useState(store.receiptShowAddress ?? true);
  const [receiptShowPhone, setReceiptShowPhone] = useState(store.receiptShowPhone ?? true);
  const [receiptShowEmail, setReceiptShowEmail] = useState(store.receiptShowEmail ?? true);
  const [receiptShowWebsite, setReceiptShowWebsite] = useState(store.receiptShowWebsite ?? true);

  const initialLoyalty = useMemo(() => resolveLoyaltyConfig(store), [store]);
  const [loyaltyEnabled, setLoyaltyEnabled] = useState(initialLoyalty.enabled);
  const [loyaltyPointsPerUnit, setLoyaltyPointsPerUnit] = useState(
    String(initialLoyalty.pointsPerUnit),
  );
  const [loyaltyRedeemPointsBlock, setLoyaltyRedeemPointsBlock] = useState(
    String(initialLoyalty.redeemPointsBlock),
  );
  const [loyaltyRedeemValueInput, setLoyaltyRedeemValueInput] = useState(
    (initialLoyalty.redeemValueCents / 100).toFixed(2),
  );

  const initialStaffing = useMemo(() => resolveStoreStaffingConfig(store), [store]);
  const [staffingDefaultInput, setStaffingDefaultInput] = useState(
    String(initialStaffing.defaultOrdersPerStaff),
  );
  const [staffingOverrideInputs, setStaffingOverrideInputs] = useState<Record<string, string>>(() => {
    const out: Record<string, string> = {};
    for (const [key, val] of Object.entries(initialStaffing.weekdayOverrides)) {
      out[key] = String(val);
    }
    return out;
  });

  const [logoStatus, setLogoStatus] = useState<string>('');
  const [logoError, setLogoError] = useState<string>('');
  const [saveError, setSaveError] = useState<string>('');
  const [saving, setSaving] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const isDataLogo = receiptLogoUrl.trim().startsWith('data:image/');

  const previewStore: Store = useMemo(
    () => ({
      ...store,
      name: name.trim() || store.name,
      address,
      phone,
      currencySymbol,
      taxRatePercent: Number.parseFloat(taxRate) || 0,
      lowStockDefault: Number.parseInt(lowStockDefault, 10) || 4,
      receiptBusinessName,
      receiptTagline,
      receiptLogoUrl: isValidExternalLogoUrl(receiptLogoUrl) ? receiptLogoUrl : '',
      receiptEmail,
      receiptWebsite,
      receiptFooter,
      receiptFooterSecondary,
      receiptShowLogo,
      receiptShowAddress,
      receiptShowPhone,
      receiptShowEmail,
      receiptShowWebsite,
    }),
    [
      store,
      name,
      address,
      phone,
      currencySymbol,
      taxRate,
      lowStockDefault,
      receiptBusinessName,
      receiptTagline,
      receiptLogoUrl,
      receiptEmail,
      receiptWebsite,
      receiptFooter,
      receiptFooterSecondary,
      receiptShowLogo,
      receiptShowAddress,
      receiptShowPhone,
      receiptShowEmail,
      receiptShowWebsite,
    ],
  );

  const sampleOrder: Order = useMemo(() => {
    const rate = Math.min(50, Math.max(0, Number.parseFloat(taxRate) || 0));
    const subtotalCents = 2450;
    const taxCents = Math.round((subtotalCents * rate) / 100);
    const tipCents = 300;
    const totalCents = subtotalCents + taxCents + tipCents;
    return {
      id: 'preview',
      receiptNumber: 'CL-261206-1042',
      shiftId: 'preview-shift',
      cashierUid: store.ownerId,
      cashierName: 'Alex M.',
      status: 'completed',
      items: [
        {
          productId: 'sample-1',
          sku: 'COF-001',
          name: 'Single Origin Pour Over',
          qty: 2,
          unitPriceCents: 650,
          selectedModifiers: [{ groupName: 'Size', optionLabel: '12 oz', priceDeltaCents: 0 }],
          note: '',
          lineTotalCents: 1300,
        },
        {
          productId: 'sample-2',
          sku: 'CER-014',
          name: 'Stoneware Espresso Cup',
          qty: 1,
          unitPriceCents: 1150,
          selectedModifiers: [],
          note: 'Gift wrap',
          lineTotalCents: 1150,
        },
      ],
      subtotalCents,
      discountType: 'none',
      discountValue: 0,
      discountCents: 0,
      taxRatePercent: rate,
      taxCents,
      tipCents,
      totalCents,
      paymentMethod: 'card',
      cashTenderedCents: 0,
      cardPaidCents: totalCents,
      changeDueCents: 0,
      orderNote: '',
    };
  }, [store.ownerId, taxRate]);

  const digitalPreviewText = useMemo(
    () => formatPlainTextReceipt(sampleOrder, previewStore),
    [sampleOrder, previewStore],
  );

  const handleLogoFileSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setLogoError('');
    setLogoStatus('Optimizing logo for thermal receipt...');
    try {
      const processed = await processReceiptLogoFile(file);
      setReceiptLogoUrl(processed.dataUrl);
      setReceiptShowLogo(true);
      setLogoStatus(`Ready · ${processed.width}x${processed.height} px`);
    } catch (err) {
      setLogoStatus('');
      setLogoError(err instanceof Error ? err.message : 'Unable to process logo file.');
    }
  };

  const handleClearLogo = () => {
    setReceiptLogoUrl('');
    setReceiptShowLogo(false);
    setLogoStatus('');
    setLogoError('');
  };

  const handleLogoUrlChange = (value: string) => {
    setLogoError('');
    setLogoStatus('');
    setReceiptLogoUrl(value);
    if (value.trim() && !receiptShowLogo) {
      setReceiptShowLogo(true);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaveError('');

    if (!name.trim()) {
      setActiveTab('general');
      setSaveError('Shop Name is required.');
      return;
    }

    if (receiptLogoUrl.trim() && !isValidExternalLogoUrl(receiptLogoUrl)) {
      setActiveTab('receipt');
      setLogoError('Logo URL must start with https:// or http:// (max 300 characters).');
      return;
    }

    setSaving(true);
    try {
      const cleanedWeekdayOverrides: Record<string, number> = {};
      for (const day of WEEKDAY_STAFFING_DAYS) {
        const raw = staffingOverrideInputs[day.key];
        if (raw !== undefined) {
          const parsed = Number.parseInt(raw, 10);
          cleanedWeekdayOverrides[day.key] = sanitizeOrdersPerStaff(
            Number.isFinite(parsed) ? parsed : Number.parseInt(staffingDefaultInput, 10),
          );
        }
      }

      const parsedDefaultStaffRatio = Number.parseInt(staffingDefaultInput, 10);

      await updateStoreSettings(
        store.id,
        {
          name,
          address,
          phone,
          currencySymbol,
          taxRatePercent: Number.parseFloat(taxRate) || 0,
          lowStockDefault: Number.parseInt(lowStockDefault, 10) || 4,
          receiptFooter,
          receiptBusinessName,
          receiptTagline,
          receiptLogoUrl,
          receiptEmail,
          receiptWebsite,
          receiptFooterSecondary,
          receiptShowLogo,
          receiptShowAddress,
          receiptShowPhone,
          receiptShowEmail,
          receiptShowWebsite,
          loyaltyEnabled,
          loyaltyPointsPerUnit: Math.max(0, Number.parseInt(loyaltyPointsPerUnit, 10) || 0),
          loyaltyRedeemPointsBlock: Math.max(
            1,
            Number.parseInt(loyaltyRedeemPointsBlock, 10) || 100,
          ),
          loyaltyRedeemValueCents: parseCurrencyInputToCents(loyaltyRedeemValueInput),
          staffingDefaultOrdersPerStaff: sanitizeOrdersPerStaff(parsedDefaultStaffRatio),
          staffingWeekdayOverrides: cleanedWeekdayOverrides,
        },
        {
          previousStore: store,
          actor: {
            uid: userUid,
            email: userEmail,
            role: userRole === 'owner' ? 'owner' : 'manager',
          },
        },
      );
      onClose();
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Could not save store settings.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 glass-backdrop flex items-center justify-center p-4 overflow-y-auto">
      <form
        onSubmit={handleSave}
        className={`w-full ${
          activeTab === 'receipt'
            ? 'max-w-4xl'
            : activeTab === 'audit'
              ? 'max-w-3xl'
              : activeTab === 'staff' || activeTab === 'staffing'
                ? 'max-w-2xl'
                : 'max-w-lg'
        } glass-modal border rounded-xl overflow-hidden my-auto transition-[max-width] duration-200`}
      >
        <div className="px-6 py-4 border-b border-white/10 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-[#F1F5F9]">Store Settings</h2>
            <p className="text-xs text-[#64748B]">{userEmail}</p>
          </div>

          <div className="flex items-center gap-3">
            <div
              role="tablist"
              aria-label="Store Settings Sections"
              className="flex flex-wrap items-center gap-1 p-1 glass-inset border rounded-lg"
            >
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'general'}
                onClick={() => setActiveTab('general')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  activeTab === 'general'
                    ? 'bg-amber-500 text-slate-950 font-semibold'
                    : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                }`}
              >
                General
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'loyalty'}
                onClick={() => setActiveTab('loyalty')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  activeTab === 'loyalty'
                    ? 'bg-sage-500 text-slate-950 font-semibold'
                    : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                }`}
              >
                Loyalty
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'staffing'}
                onClick={() => setActiveTab('staffing')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  activeTab === 'staffing'
                    ? 'bg-amber-500 text-slate-950 font-semibold'
                    : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                }`}
              >
                Staffing
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeTab === 'receipt'}
                onClick={() => setActiveTab('receipt')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  activeTab === 'receipt'
                    ? 'bg-terracotta-500 text-slate-950 font-semibold'
                    : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                }`}
              >
                Receipt Branding
              </button>
              {userRole === 'owner' && (
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'staff'}
                  onClick={() => setActiveTab('staff')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    activeTab === 'staff'
                      ? 'bg-sage-500 text-slate-950 font-semibold'
                      : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                  }`}
                >
                  Staff Management
                </button>
              )}
              {(userRole === 'owner' || userRole === 'manager') && (
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'audit'}
                  onClick={() => setActiveTab('audit')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    activeTab === 'audit'
                      ? 'bg-amber-500 text-slate-950 font-semibold'
                      : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                  }`}
                >
                  Activity Audit
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-lg text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer"
              aria-label="Close Store Settings"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {saveError && (
          <div className="mx-6 mt-4 px-3.5 py-2.5 rounded-lg bg-red-500/10 border border-red-500/30 text-xs text-red-300">
            {saveError}
          </div>
        )}

        {activeTab === 'staff' && userRole === 'owner' ? (
          <StaffManagementTab store={store} ownerUid={userUid} ownerEmail={userEmail} />
        ) : activeTab === 'audit' && (userRole === 'owner' || userRole === 'manager') ? (
          <StoreActivityAuditTab storeId={store.id} />
        ) : activeTab === 'general' ? (
          <div className="p-6 grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">Shop Name</label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                maxLength={SCHEMA_LIMITS.STORE_NAME_MAX}
                required
                className="w-full px-3.5 py-2 rounded-lg glass-inset border text-sm text-[#F1F5F9] focus:outline-none focus:border-amber-500"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">Address</label>
              <input
                type="text"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                maxLength={SCHEMA_LIMITS.STORE_ADDRESS_MAX}
                className="w-full px-3.5 py-2 rounded-lg glass-inset border text-sm text-[#F1F5F9] focus:outline-none focus:border-amber-500"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">Phone</label>
              <input
                type="text"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                maxLength={SCHEMA_LIMITS.STORE_PHONE_MAX}
                className="w-full px-3.5 py-2 rounded-lg glass-inset border text-sm text-[#F1F5F9] focus:outline-none focus:border-amber-500"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">Currency</label>
              <select
                value={currencySymbol}
                onChange={(e) => setCurrencySymbol(e.target.value)}
                className="w-full px-3.5 py-2 rounded-lg glass-inset border text-sm text-[#F1F5F9] focus:outline-none focus:border-amber-500"
              >
                <option value="$">$ (USD / CAD / AUD)</option>
                <option value="£">£ (GBP)</option>
                <option value="€">€ (EUR)</option>
                <option value="¥">¥ (JPY)</option>
              </select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">Tax %</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  max="50"
                  value={taxRate}
                  onChange={(e) => setTaxRate(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-lg glass-inset border text-sm font-mono tabular-nums text-[#F1F5F9] focus:outline-none focus:border-amber-500"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">Low Alert</label>
                <input
                  type="number"
                  min="0"
                  max="1000"
                  value={lowStockDefault}
                  onChange={(e) => setLowStockDefault(e.target.value)}
                  className="w-full px-3.5 py-2 rounded-lg glass-inset border text-sm font-mono tabular-nums text-[#F1F5F9] focus:outline-none focus:border-amber-500"
                />
              </div>
            </div>
            <div className="sm:col-span-2">
              <div className="flex items-center justify-between mb-1.5">
                <label className="block text-xs font-medium text-[#94A3B8]">
                  Primary Receipt Footer
                </label>
                <button
                  type="button"
                  onClick={() => setActiveTab('receipt')}
                  className="text-xs text-amber-400 hover:text-amber-300 cursor-pointer whitespace-nowrap shrink-0"
                >
                  Customize logo, header & preview
                </button>
              </div>
              <input
                type="text"
                value={receiptFooter}
                onChange={(e) => setReceiptFooter(e.target.value)}
                maxLength={SCHEMA_LIMITS.RECEIPT_FOOTER_MAX}
                className="w-full px-3.5 py-2 rounded-lg glass-inset border text-sm text-[#F1F5F9] focus:outline-none focus:border-amber-500"
              />
            </div>
          </div>
        ) : activeTab === 'loyalty' ? (
          <div className="p-6 space-y-5">
            <div className="flex items-center justify-between gap-4 p-4 rounded-xl glass-inset border">
              <div>
                <h3 className="text-sm font-semibold text-[#F1F5F9]">Customer Loyalty Program</h3>
                <p className="text-xs text-[#94A3B8] mt-0.5">
                  Automatically award points on customer checkouts and let shoppers redeem rewards at the counter.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setLoyaltyEnabled((v) => !v)}
                className={`px-3.5 py-2 rounded-lg border text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
                  loyaltyEnabled
                    ? 'bg-sage-500 text-slate-950 border-sage-400'
                    : 'glass-surface text-[#94A3B8]'
                }`}
              >
                {loyaltyEnabled ? 'Enabled' : 'Paused'}
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">
                  Points Earned per {currencySymbol}1 Spent
                </label>
                <input
                  type="number"
                  min="0"
                  max="100"
                  value={loyaltyPointsPerUnit}
                  onChange={(e) => setLoyaltyPointsPerUnit(e.target.value)}
                  disabled={!loyaltyEnabled}
                  className="w-full px-3.5 py-2 rounded-lg glass-inset border text-sm font-mono tabular-nums text-[#F1F5F9] disabled:opacity-50 focus:outline-none focus:border-sage-500"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">
                  Points per Reward Block
                </label>
                <input
                  type="number"
                  min="1"
                  max="100000"
                  value={loyaltyRedeemPointsBlock}
                  onChange={(e) => setLoyaltyRedeemPointsBlock(e.target.value)}
                  disabled={!loyaltyEnabled}
                  className="w-full px-3.5 py-2 rounded-lg glass-inset border text-sm font-mono tabular-nums text-[#F1F5F9] disabled:opacity-50 focus:outline-none focus:border-sage-500"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">
                  Reward Value ({currencySymbol})
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={loyaltyRedeemValueInput}
                  onChange={(e) => setLoyaltyRedeemValueInput(e.target.value)}
                  disabled={!loyaltyEnabled}
                  className="w-full px-3.5 py-2 rounded-lg glass-inset border text-sm font-mono tabular-nums text-[#F1F5F9] disabled:opacity-50 focus:outline-none focus:border-sage-500"
                />
              </div>
            </div>

            <div className="p-4 rounded-xl glass-surface border text-xs text-[#CBD5E1] space-y-1">
              <p className="font-medium text-[#F1F5F9]">Program Summary</p>
              <p className="text-[#94A3B8]">
                {loyaltyEnabled
                  ? `Customers earn ${Math.max(0, Number.parseInt(loyaltyPointsPerUnit, 10) || 0)} pt(s) per ${currencySymbol}1 of post-discount spend and can redeem ${Math.max(1, Number.parseInt(loyaltyRedeemPointsBlock, 10) || 100)} pts for ${formatCents(parseCurrencyInputToCents(loyaltyRedeemValueInput), currencySymbol)} off their ticket.`
                  : 'Loyalty earning and redemption are paused. Existing customer point balances remain preserved.'}
              </p>
            </div>
          </div>
        ) : activeTab === 'staffing' ? (
          <div className="p-6 space-y-5 max-h-[70vh] overflow-y-auto">
            <div className="p-4 rounded-xl glass-inset border flex flex-wrap items-center justify-between gap-4">
              <div className="max-w-md">
                <h3 className="text-sm font-semibold text-[#F1F5F9]">
                  Default Orders per Staff Shift
                </h3>
                <p className="text-xs text-[#94A3B8] mt-0.5">
                  Baseline transactions one associate handles per day ({MIN_ORDERS_PER_STAFF}–
                  {MAX_ORDERS_PER_STAFF}). Applies to every weekday unless customized below.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <input
                  id="settings-staffing-default"
                  data-testid="settings-staffing-default-input"
                  type="number"
                  min={MIN_ORDERS_PER_STAFF}
                  max={MAX_ORDERS_PER_STAFF}
                  value={staffingDefaultInput}
                  onChange={(e) => setStaffingDefaultInput(e.target.value)}
                  onBlur={() => {
                    const parsed = Number.parseInt(staffingDefaultInput, 10);
                    setStaffingDefaultInput(String(sanitizeOrdersPerStaff(parsed)));
                  }}
                  aria-label="Default orders per staff shift"
                  className="w-20 px-3 py-2 rounded-lg glass-surface border text-sm font-mono tabular-nums text-right text-[#F1F5F9] focus:outline-none focus:border-amber-500"
                />
                <span className="text-xs text-[#94A3B8] whitespace-nowrap">orders / shift</span>
              </div>
            </div>

            <div className="rounded-xl glass-inset border overflow-hidden">
              <div className="px-4 py-3 border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="text-xs font-semibold text-[#F1F5F9]">
                    Day-of-Week Capacity Overrides
                  </h4>
                  <p className="text-[11px] text-[#94A3B8] mt-0.5">
                    Tailor specific weekdays (e.g., lower capacity on high-basket weekends).
                  </p>
                </div>
                <span className="text-[11px] font-mono tabular-nums text-[#64748B]">
                  {Object.keys(staffingOverrideInputs).length} custom day
                  {Object.keys(staffingOverrideInputs).length === 1 ? '' : 's'}
                </span>
              </div>

              <div className="divide-y divide-white/[0.06]">
                {WEEKDAY_STAFFING_DAYS.map((day) => {
                  const overrideVal = staffingOverrideInputs[day.key];
                  const isCustom = overrideVal !== undefined;
                  const resolvedDefault = sanitizeOrdersPerStaff(
                    Number.parseInt(staffingDefaultInput, 10),
                  );

                  return (
                    <div
                      key={day.key}
                      data-testid={`settings-staffing-row-${day.key}`}
                      className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs"
                    >
                      <div className="flex items-center gap-3 min-w-[160px]">
                        <span className="font-medium text-[#F1F5F9] w-24">{day.long}</span>
                        {isCustom ? (
                          <span className="text-[11px] font-medium text-amber-300">
                            Custom target
                          </span>
                        ) : (
                          <span className="text-[11px] font-mono tabular-nums text-[#64748B]">
                            Default ({resolvedDefault}/shift)
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-2.5">
                        {isCustom ? (
                          <>
                            <input
                              type="number"
                              min={MIN_ORDERS_PER_STAFF}
                              max={MAX_ORDERS_PER_STAFF}
                              value={overrideVal}
                              onChange={(e) =>
                                setStaffingOverrideInputs((prev) => ({
                                  ...prev,
                                  [day.key]: e.target.value,
                                }))
                              }
                              onBlur={() => {
                                const parsed = Number.parseInt(overrideVal, 10);
                                setStaffingOverrideInputs((prev) => ({
                                  ...prev,
                                  [day.key]: String(
                                    sanitizeOrdersPerStaff(
                                      Number.isFinite(parsed) ? parsed : resolvedDefault,
                                    ),
                                  ),
                                }));
                              }}
                              aria-label={`${day.long} orders per staff override`}
                              data-testid={`settings-staffing-override-${day.key}`}
                              className="w-18 px-2.5 py-1.5 rounded-lg glass-surface border border-amber-500/40 text-xs font-mono tabular-nums text-right text-[#F1F5F9] focus:outline-none focus:border-amber-400"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                setStaffingOverrideInputs((prev) => {
                                  const next = { ...prev };
                                  delete next[day.key];
                                  return next;
                                })
                              }
                              className="px-2.5 py-1.5 rounded-lg glass-surface border text-[11px] text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer whitespace-nowrap shrink-0"
                            >
                              Use Default
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={() =>
                              setStaffingOverrideInputs((prev) => ({
                                ...prev,
                                [day.key]: String(resolvedDefault),
                              }))
                            }
                            aria-label={`Customize ${day.long} orders per staff`}
                            className="px-3 py-1.5 rounded-lg glass-surface border text-[11px] font-medium text-[#CBD5E1] hover:text-amber-300 hover:border-amber-500/40 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
                          >
                            Customize
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 max-h-[72vh] overflow-y-auto">
            {/* Left Column: Receipt Branding & Visibility Controls */}
            <div className="lg:col-span-7 p-6 space-y-6 border-b lg:border-b-0 lg:border-r border-white/10">
              {/* Header & Logo Section */}
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-[#F1F5F9]">Header & Logo</h3>
                    <p className="text-xs text-[#64748B]">
                      Appears at the top of printed and digital receipts
                    </p>
                  </div>
                  <VisibilityToggle
                    visible={receiptShowLogo}
                    label="Logo"
                    onToggle={() => setReceiptShowLogo((prev) => !prev)}
                  />
                </div>

                <div className="p-3.5 rounded-lg glass-inset border space-y-3">
                  <div className="flex flex-wrap items-center gap-3">
                    <div className="w-16 h-12 rounded-md bg-white border border-[#242936] flex items-center justify-center overflow-hidden shrink-0">
                      {receiptLogoUrl && isValidExternalLogoUrl(receiptLogoUrl) ? (
                        <img
                          src={receiptLogoUrl}
                          alt="Receipt logo preview"
                          referrerPolicy="no-referrer"
                          className="max-h-10 max-w-14 object-contain"
                        />
                      ) : (
                        <ImageIcon className="w-4 h-4 text-slate-400" />
                      )}
                    </div>

                    <div className="flex-1 min-w-[180px] space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <input
                          ref={fileInputRef}
                          type="file"
                          accept="image/png,image/jpeg,image/webp,image/svg+xml"
                          onChange={handleLogoFileSelect}
                          className="hidden"
                        />
                        <button
                          type="button"
                          onClick={() => fileInputRef.current?.click()}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg glass-surface border hover:border-amber-500/60 text-xs font-medium text-[#F1F5F9] cursor-pointer whitespace-nowrap shrink-0"
                        >
                          <Upload className="w-3.5 h-3.5" />
                          Upload Logo
                        </button>
                        {receiptLogoUrl && (
                          <button
                            type="button"
                            onClick={handleClearLogo}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg glass-surface border text-xs text-[#94A3B8] hover:text-red-400 cursor-pointer whitespace-nowrap shrink-0"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            Remove
                          </button>
                        )}
                      </div>
                      <p className="text-[11px] text-[#64748B]">
                        {logoStatus || 'Auto-resized to thermal proportions (max 280x112 px).'}
                      </p>
                    </div>
                  </div>

                  {!isDataLogo ? (
                    <div>
                      <label className="block text-[11px] font-medium text-[#94A3B8] mb-1">
                        Or paste logo image URL
                      </label>
                      <input
                        type="url"
                        value={receiptLogoUrl}
                        onChange={(e) => handleLogoUrlChange(e.target.value)}
                        maxLength={300}
                        placeholder="https://yourstore.com/logo.png"
                        className="w-full px-3 py-1.5 rounded-lg glass-surface border text-xs text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-amber-500"
                      />
                    </div>
                  ) : (
                    <div className="flex items-center justify-between text-[11px] text-[#94A3B8] pt-1 border-t border-white/10">
                      <span>Embedded uploaded logo saved locally for offline printing</span>
                      <button
                        type="button"
                        onClick={handleClearLogo}
                        className="text-amber-400 hover:text-amber-300 cursor-pointer whitespace-nowrap shrink-0"
                      >
                        Switch to URL
                      </button>
                    </div>
                  )}

                  {logoError && <p className="text-xs text-red-400">{logoError}</p>}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-medium text-[#94A3B8] mb-1">
                      Receipt Business Name
                    </label>
                    <input
                      type="text"
                      value={receiptBusinessName}
                      onChange={(e) => setReceiptBusinessName(e.target.value)}
                      maxLength={SCHEMA_LIMITS.RECEIPT_BUSINESS_NAME_MAX}
                      placeholder={name || 'Defaults to Shop Name'}
                      className="w-full px-3 py-2 rounded-lg glass-inset border text-sm text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-amber-500"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#94A3B8] mb-1">
                      Header Tagline
                    </label>
                    <input
                      type="text"
                      value={receiptTagline}
                      onChange={(e) => setReceiptTagline(e.target.value)}
                      maxLength={SCHEMA_LIMITS.RECEIPT_TAGLINE_MAX}
                      placeholder="Specialty Goods · Est. 2024"
                      className="w-full px-3 py-2 rounded-lg glass-inset border text-sm text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-amber-500"
                    />
                  </div>
                </div>
              </div>

              {/* Contact Info & Per-Field Toggles */}
              <div className="space-y-3 pt-4 border-t border-white/10">
                <div>
                  <h3 className="text-sm font-semibold text-[#F1F5F9]">Contact Details</h3>
                  <p className="text-xs text-[#64748B]">
                    Toggle individual contact lines on or off for receipts
                  </p>
                </div>

                <div className="space-y-2.5">
                  <div className="flex items-center gap-2">
                    <div className="flex-1">
                      <label className="sr-only">Street Address</label>
                      <input
                        type="text"
                        value={address}
                        onChange={(e) => setAddress(e.target.value)}
                        maxLength={SCHEMA_LIMITS.STORE_ADDRESS_MAX}
                        placeholder="Street Address"
                        className="w-full px-3 py-2 rounded-lg glass-inset border text-sm text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-amber-500"
                      />
                    </div>
                    <VisibilityToggle
                      visible={receiptShowAddress}
                      label="Address"
                      onToggle={() => setReceiptShowAddress((prev) => !prev)}
                    />
                  </div>

                  <div className="flex items-center gap-2">
                    <div className="flex-1">
                      <label className="sr-only">Phone Number</label>
                      <input
                        type="text"
                        value={phone}
                        onChange={(e) => setPhone(e.target.value)}
                        maxLength={SCHEMA_LIMITS.STORE_PHONE_MAX}
                        placeholder="Phone Number"
                        className="w-full px-3 py-2 rounded-lg glass-inset border text-sm text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-amber-500"
                      />
                    </div>
                    <VisibilityToggle
                      visible={receiptShowPhone}
                      label="Phone"
                      onToggle={() => setReceiptShowPhone((prev) => !prev)}
                    />
                  </div>

                  <div className="flex items-center gap-2">
                    <div className="flex-1">
                      <label className="sr-only">Support Email</label>
                      <input
                        type="email"
                        value={receiptEmail}
                        onChange={(e) => setReceiptEmail(e.target.value)}
                        maxLength={SCHEMA_LIMITS.RECEIPT_EMAIL_MAX}
                        placeholder="hello@yourstore.com"
                        className="w-full px-3 py-2 rounded-lg glass-inset border text-sm text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-amber-500"
                      />
                    </div>
                    <VisibilityToggle
                      visible={receiptShowEmail}
                      label="Email"
                      onToggle={() => setReceiptShowEmail((prev) => !prev)}
                    />
                  </div>

                  <div className="flex items-center gap-2">
                    <div className="flex-1">
                      <label className="sr-only">Website</label>
                      <input
                        type="text"
                        value={receiptWebsite}
                        onChange={(e) => setReceiptWebsite(e.target.value)}
                        maxLength={SCHEMA_LIMITS.RECEIPT_WEBSITE_MAX}
                        placeholder="yourstore.com"
                        className="w-full px-3 py-2 rounded-lg glass-inset border text-sm text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-amber-500"
                      />
                    </div>
                    <VisibilityToggle
                      visible={receiptShowWebsite}
                      label="Website"
                      onToggle={() => setReceiptShowWebsite((prev) => !prev)}
                    />
                  </div>
                </div>
              </div>

              {/* Custom Footer Messages */}
              <div className="space-y-3 pt-4 border-t border-white/10">
                <div>
                  <h3 className="text-sm font-semibold text-[#F1F5F9]">Custom Footer Messages</h3>
                  <p className="text-xs text-[#64748B]">
                    Return policies, thank-you notes, store hours, or promo codes
                  </p>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs font-medium text-[#94A3B8]">
                      Primary Policy / Thank-You Message
                    </label>
                    <span className="text-[11px] font-mono tabular-nums text-[#64748B]">
                      {receiptFooter.length}/{SCHEMA_LIMITS.RECEIPT_FOOTER_MAX}
                    </span>
                  </div>
                  <textarea
                    rows={2}
                    value={receiptFooter}
                    onChange={(e) => setReceiptFooter(e.target.value)}
                    maxLength={SCHEMA_LIMITS.RECEIPT_FOOTER_MAX}
                    placeholder="Thank you for shopping with us. Returns accepted within 14 days with receipt."
                    className="w-full px-3 py-2 rounded-lg glass-inset border text-sm text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-amber-500 resize-none"
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-xs font-medium text-[#94A3B8]">
                      Secondary Footer Note (Optional)
                    </label>
                    <span className="text-[11px] font-mono tabular-nums text-[#64748B]">
                      {receiptFooterSecondary.length}/{SCHEMA_LIMITS.RECEIPT_FOOTER_SECONDARY_MAX}
                    </span>
                  </div>
                  <textarea
                    rows={2}
                    value={receiptFooterSecondary}
                    onChange={(e) => setReceiptFooterSecondary(e.target.value)}
                    maxLength={SCHEMA_LIMITS.RECEIPT_FOOTER_SECONDARY_MAX}
                    placeholder="Open daily 8am–6pm · Tag @counterlinegoods"
                    className="w-full px-3 py-2 rounded-lg glass-inset border text-sm text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-amber-500 resize-none"
                  />
                </div>
              </div>
            </div>

            {/* Right Column: Live Thermal & Digital Preview */}
            <div className="lg:col-span-5 p-6 glass-inset flex flex-col items-center gap-4">
              <div className="w-full flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-[#94A3B8]">Live Preview</span>
                <div className="flex items-center gap-1 p-0.5 glass-surface border rounded-lg">
                  <button
                    type="button"
                    onClick={() => setPreviewMode('thermal')}
                    className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                      previewMode === 'thermal'
                        ? 'bg-white/15 text-[#F1F5F9]'
                        : 'text-[#64748B] hover:text-[#94A3B8]'
                    }`}
                  >
                    Thermal Paper
                  </button>
                  <button
                    type="button"
                    onClick={() => setPreviewMode('digital')}
                    className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                      previewMode === 'digital'
                        ? 'bg-white/15 text-[#F1F5F9]'
                        : 'text-[#64748B] hover:text-[#94A3B8]'
                    }`}
                  >
                    Digital Text
                  </button>
                </div>
              </div>

              {previewMode === 'thermal' ? (
                <ThermalReceipt
                  order={sampleOrder}
                  store={previewStore}
                  dateOverrideLabel="Dec 6, 10:15 AM"
                />
              ) : (
                <pre className="w-full max-w-[320px] glass-surface border rounded-lg p-4 font-mono text-[11px] leading-relaxed text-[#E2E8F0] whitespace-pre-wrap break-words">
                  {digitalPreviewText}
                </pre>
              )}
            </div>
          </div>
        )}

        <div className="px-6 py-4 border-t border-white/10 glass-inset flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => signOut(auth)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg glass-surface border text-xs text-[#94A3B8] hover:text-red-400 cursor-pointer whitespace-nowrap shrink-0"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign Out
            </button>
            <button
              type="button"
              onClick={onViewLandingPage}
              className="px-3 py-2 rounded-lg glass-surface border text-xs text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer whitespace-nowrap shrink-0"
            >
              Landing Page
            </button>
            <PWAInstallButton variant="subtle" />
          </div>
          <div className="flex items-center gap-2">
            {activeTab === 'staff' || activeTab === 'audit' ? (
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs cursor-pointer whitespace-nowrap shrink-0"
              >
                Done
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 rounded-lg glass-surface border text-xs font-medium text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer whitespace-nowrap shrink-0"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs cursor-pointer whitespace-nowrap shrink-0"
                >
                  {saving ? 'Saving...' : 'Save Settings'}
                </button>
              </>
            )}
          </div>
        </div>
      </form>
    </div>
  );
}
