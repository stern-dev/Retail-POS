import React, { useState } from 'react';
import { Store } from '../types/pos';
import { createStore } from '../services/posService';
import { Check, LogOut, ScanBarcode, Store as StoreIcon } from 'lucide-react';

interface StoreOnboardingProps {
  uid: string;
  userEmail?: string | null;
  pendingPairCode?: string;
  onSwitchAccount?: () => Promise<void> | void;
  onStoreCreated: (store: Store) => void;
}

export function StoreOnboarding({
  uid,
  userEmail,
  pendingPairCode,
  onSwitchAccount,
  onStoreCreated,
}: StoreOnboardingProps) {
  const [name, setName] = useState('Atelier & Co.');
  const [address, setAddress] = useState('214 Mercer Street, Suite 2B');
  const [phone, setPhone] = useState('(555) 234-8910');
  const [currencySymbol, setCurrencySymbol] = useState('$');
  const [taxRate, setTaxRate] = useState('8.25');
  const [lowStockDefault, setLowStockDefault] = useState('4');
  const [receiptFooter, setReceiptFooter] = useState('Thank you for shopping with us. Returns accepted within 14 days with receipt.');
  const [seedCatalog, setSeedCatalog] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError('Store name is required.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const store = await createStore(uid, {
        name,
        address,
        phone,
        currencySymbol,
        taxRatePercent: Number.parseFloat(taxRate) || 0,
        lowStockDefault: Number.parseInt(lowStockDefault, 10) || 4,
        receiptFooter,
        seedCatalog,
      });
      onStoreCreated(store);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create store.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="relative min-h-screen bg-[#090B0E] text-[#F1F5F9] flex items-center justify-center p-6">
      <div className="glass-ambient-canvas" aria-hidden="true" />
      <form
        onSubmit={handleSubmit}
        className="relative z-10 w-full max-w-xl glass-panel border rounded-xl p-8 space-y-6"
      >
        {pendingPairCode && (
          <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/35 space-y-3">
            <div className="flex items-start gap-2.5">
              <ScanBarcode className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              <div className="min-w-0 space-y-1">
                <p className="text-xs font-semibold text-[#F1F5F9]">
                  Pairing Phone Camera · <span className="font-mono text-amber-400">{pendingPairCode}</span>
                </p>
                <p className="text-xs text-[#CBD5E1] leading-relaxed">
                  {userEmail ? (
                    <>
                      <strong>{userEmail}</strong> doesn&apos;t belong to an existing store yet. To pair with your workstation, switch to the store owner&apos;s Google account or ask the owner to invite <strong>{userEmail}</strong> in Store Settings → Staff.
                    </>
                  ) : (
                    <>
                      This Google account doesn&apos;t belong to an existing store yet. Switch to the store owner&apos;s Google account or ask the owner to send a staff invitation.
                    </>
                  )}
                </p>
              </div>
            </div>
            {onSwitchAccount && (
              <button
                type="button"
                onClick={() => void onSwitchAccount()}
                className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-4 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Switch Google Account</span>
              </button>
            )}
          </div>
        )}

        <div className="flex items-start gap-3">
          <div className="p-2.5 rounded-lg glass-surface border text-amber-400">
            <StoreIcon className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-xl font-semibold text-[#F1F5F9]">Configure your retail shop</h1>
            <p className="text-sm text-[#94A3B8] mt-1">
              Set your store details, tax rate, and receipt footer. You can edit these anytime.
            </p>
          </div>
        </div>

        {error && (
          <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-xs text-red-300">
            {error}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">Shop Name</label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={80}
              required
              className="w-full px-3.5 py-2.5 rounded-lg glass-inset border text-sm text-[#F1F5F9] focus:outline-none focus:border-amber-500"
              placeholder="e.g. Mercer Goods Boutique"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">Store Address</label>
            <input
              type="text"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              maxLength={160}
              className="w-full px-3.5 py-2.5 rounded-lg glass-inset border text-sm text-[#F1F5F9] focus:outline-none focus:border-amber-500"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">Phone Number</label>
            <input
              type="text"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              maxLength={40}
              className="w-full px-3.5 py-2.5 rounded-lg glass-inset border text-sm text-[#F1F5F9] focus:outline-none focus:border-amber-500"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">Currency</label>
            <select
              value={currencySymbol}
              onChange={(e) => setCurrencySymbol(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-lg glass-inset border text-sm text-[#F1F5F9] focus:outline-none focus:border-amber-500"
            >
              <option value="$">$ (USD / CAD / AUD)</option>
              <option value="£">£ (GBP)</option>
              <option value="€">€ (EUR)</option>
              <option value="¥">¥ (JPY)</option>
            </select>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">Tax Rate (%)</label>
              <input
                type="number"
                step="0.01"
                min="0"
                max="50"
                value={taxRate}
                onChange={(e) => setTaxRate(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-lg glass-inset border text-sm font-mono tabular-nums text-[#F1F5F9] focus:outline-none focus:border-amber-500"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">Low-Stock Alert</label>
              <input
                type="number"
                min="0"
                max="1000"
                value={lowStockDefault}
                onChange={(e) => setLowStockDefault(e.target.value)}
                className="w-full px-3.5 py-2.5 rounded-lg glass-inset border text-sm font-mono tabular-nums text-[#F1F5F9] focus:outline-none focus:border-amber-500"
              />
            </div>
          </div>

          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">Receipt Footer Message</label>
            <input
              type="text"
              value={receiptFooter}
              onChange={(e) => setReceiptFooter(e.target.value)}
              maxLength={200}
              className="w-full px-3.5 py-2.5 rounded-lg glass-inset border text-sm text-[#F1F5F9] focus:outline-none focus:border-amber-500"
            />
          </div>
        </div>

        <button
          type="button"
          onClick={() => setSeedCatalog((v) => !v)}
          className="w-full flex items-center justify-between p-3.5 rounded-lg glass-surface border text-left hover:border-white/20 transition-colors cursor-pointer"
        >
          <div>
            <p className="text-sm font-medium text-[#F1F5F9]">Load curated boutique starter catalog</p>
            <p className="text-xs text-[#94A3B8] mt-0.5">
              Adds 8 sample retail items with SKUs, studio photography, and modifiers
            </p>
          </div>
          <div
            className={`w-5 h-5 rounded flex items-center justify-center border shrink-0 ${
              seedCatalog
                ? 'bg-amber-500 border-amber-500 text-slate-950'
                : 'border-white/20 bg-black/30'
            }`}
          >
            {seedCatalog && <Check className="w-3.5 h-3.5 stroke-[2.5]" />}
          </div>
        </button>

        <button
          type="submit"
          disabled={submitting}
          className="w-full py-3 px-4 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-60 text-slate-950 font-semibold text-sm transition-colors cursor-pointer whitespace-nowrap"
        >
          {submitting ? 'Creating Store...' : 'Launch POS Terminal'}
        </button>
      </form>
    </div>
  );
}
