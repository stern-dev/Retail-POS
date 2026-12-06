import React, { useState } from 'react';
import { signOut } from 'firebase/auth';
import { LogOut, X } from 'lucide-react';
import { auth } from '../lib/firebase';
import { Store } from '../types/pos';
import { updateStoreSettings } from '../services/posService';

interface StoreSettingsModalProps {
  store: Store;
  userEmail: string;
  onViewLandingPage: () => void;
  onClose: () => void;
}

export function StoreSettingsModal({
  store,
  userEmail,
  onViewLandingPage,
  onClose,
}: StoreSettingsModalProps) {
  const [name, setName] = useState(store.name);
  const [address, setAddress] = useState(store.address);
  const [phone, setPhone] = useState(store.phone);
  const [currencySymbol, setCurrencySymbol] = useState(store.currencySymbol);
  const [taxRate, setTaxRate] = useState(String(store.taxRatePercent));
  const [lowStockDefault, setLowStockDefault] = useState(String(store.lowStockDefault));
  const [receiptFooter, setReceiptFooter] = useState(store.receiptFooter);
  const [saving, setSaving] = useState(false);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await updateStoreSettings(store.id, {
        name,
        address,
        phone,
        currencySymbol,
        taxRatePercent: Number.parseFloat(taxRate) || 0,
        lowStockDefault: Number.parseInt(lowStockDefault, 10) || 4,
        receiptFooter,
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
      <form
        onSubmit={handleSave}
        className="w-full max-w-lg bg-[#11141A] border border-[#242936] rounded-xl overflow-hidden"
      >
        <div className="px-6 py-4 border-b border-[#242936] flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold text-[#F1F5F9]">Store Settings</h2>
            <p className="text-xs text-[#64748B]">{userEmail}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">Shop Name</label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={80}
              required
              className="w-full px-3.5 py-2 rounded-lg bg-[#090B0E] border border-[#242936] text-sm text-[#F1F5F9] focus:outline-none focus:border-amber-500"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">Address</label>
            <input
              type="text"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              maxLength={160}
              className="w-full px-3.5 py-2 rounded-lg bg-[#090B0E] border border-[#242936] text-sm text-[#F1F5F9] focus:outline-none focus:border-amber-500"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">Phone</label>
            <input
              type="text"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              maxLength={40}
              className="w-full px-3.5 py-2 rounded-lg bg-[#090B0E] border border-[#242936] text-sm text-[#F1F5F9] focus:outline-none focus:border-amber-500"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">Currency</label>
            <select
              value={currencySymbol}
              onChange={(e) => setCurrencySymbol(e.target.value)}
              className="w-full px-3.5 py-2 rounded-lg bg-[#090B0E] border border-[#242936] text-sm text-[#F1F5F9] focus:outline-none focus:border-amber-500"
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
                className="w-full px-3 py-2 rounded-lg bg-[#090B0E] border border-[#242936] text-sm font-mono tabular-nums text-[#F1F5F9] focus:outline-none focus:border-amber-500"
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
                className="w-full px-3 py-2 rounded-lg bg-[#090B0E] border border-[#242936] text-sm font-mono tabular-nums text-[#F1F5F9] focus:outline-none focus:border-amber-500"
              />
            </div>
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">Receipt Footer</label>
            <input
              type="text"
              value={receiptFooter}
              onChange={(e) => setReceiptFooter(e.target.value)}
              maxLength={200}
              className="w-full px-3.5 py-2 rounded-lg bg-[#090B0E] border border-[#242936] text-sm text-[#F1F5F9] focus:outline-none focus:border-amber-500"
            />
          </div>
        </div>

        <div className="px-6 py-4 border-t border-[#242936] bg-[#0D1015] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => signOut(auth)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#242936] text-xs text-[#94A3B8] hover:text-red-400 cursor-pointer whitespace-nowrap"
            >
              <LogOut className="w-3.5 h-3.5" />
              Sign Out
            </button>
            <button
              type="button"
              onClick={onViewLandingPage}
              className="px-3 py-2 rounded-lg border border-[#242936] text-xs text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer whitespace-nowrap"
            >
              Landing Page
            </button>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg border border-[#242936] text-xs font-medium text-[#94A3B8] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs cursor-pointer whitespace-nowrap"
            >
              {saving ? 'Saving...' : 'Save Settings'}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
