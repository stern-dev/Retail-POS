import React, { useMemo, useState } from 'react';
import { Search, UserPlus, Users, X } from 'lucide-react';
import { Customer, SCHEMA_LIMITS } from '../types/pos';
import { formatCents } from '../lib/format';
import { createCustomer } from '../services/posService';

interface CustomerPickerModalProps {
  storeId: string;
  currencySymbol: string;
  customers: Customer[];
  selectedCustomerId: string | null;
  isOnline: boolean;
  onSelect: (customer: Customer) => void;
  onClearSelection: () => void;
  onClose: () => void;
}

export function CustomerPickerModal({
  storeId,
  currencySymbol,
  customers,
  selectedCustomerId,
  isOnline,
  onSelect,
  onClearSelection,
  onClose,
}: CustomerPickerModalProps) {
  const [search, setSearch] = useState('');
  const [showCreate, setShowCreate] = useState(false);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [notes, setNotes] = useState('');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return customers.slice(0, 50);
    return customers
      .filter(
        (c) =>
          c.name.toLowerCase().includes(q) ||
          c.phone.toLowerCase().includes(q) ||
          c.email.toLowerCase().includes(q),
      )
      .slice(0, 50);
  }, [customers, search]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !isOnline) return;
    setCreating(true);
    setError(null);
    try {
      const created = await createCustomer(storeId, { name, phone, email, notes });
      onSelect(created);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create customer profile.');
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 glass-backdrop flex items-center justify-center p-4 overflow-y-auto">
      <div className="w-full max-w-lg glass-modal border rounded-xl overflow-hidden my-auto">
        <div className="px-6 py-4 border-b border-white/10 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Users className="w-4 h-4 text-sage-400" />
            <div>
              <h2 className="text-base font-semibold text-[#F1F5F9]">Attach Customer</h2>
              <p className="text-xs text-[#94A3B8]">
                Earn &amp; redeem loyalty points or track customer purchase history.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-white/10 cursor-pointer"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-4">
          {error && (
            <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-xs text-red-300">
              {error}
            </div>
          )}

          {!showCreate ? (
            <>
              <div className="flex items-center gap-2">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search name, phone, or email..."
                    autoFocus
                    className="w-full pl-10 pr-4 py-2 rounded-lg glass-inset border text-sm text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-sage-500"
                  />
                </div>
                <button
                  type="button"
                  disabled={!isOnline}
                  onClick={() => {
                    setName(search.trim());
                    setShowCreate(true);
                    setError(null);
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-sage-500 hover:bg-sage-400 disabled:opacity-40 text-slate-950 text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  New Customer
                </button>
              </div>

              {!isOnline && (
                <p className="text-[11px] text-amber-400">
                  Offline mode: you can attach cached customers to earn points upon sync, while creating new profiles requires a connection.
                </p>
              )}

              <div className="max-h-72 overflow-y-auto divide-y divide-white/[0.08] rounded-lg glass-inset border">
                {filtered.length === 0 ? (
                  <div className="py-10 px-4 text-center space-y-2">
                    <p className="text-xs font-medium text-[#94A3B8]">
                      {customers.length === 0
                        ? 'No customers added yet.'
                        : 'No matching customer found.'}
                    </p>
                    {isOnline && (
                      <button
                        type="button"
                        onClick={() => {
                          setName(search.trim());
                          setShowCreate(true);
                        }}
                        className="text-xs text-sage-400 hover:text-sage-300 font-medium cursor-pointer"
                      >
                        + Create "{search.trim() || 'New Customer'}"
                      </button>
                    )}
                  </div>
                ) : (
                  filtered.map((customer) => {
                    const isSelected = customer.id === selectedCustomerId;
                    return (
                      <button
                        key={customer.id}
                        type="button"
                        onClick={() => {
                          onSelect(customer);
                          onClose();
                        }}
                        className={`w-full px-4 py-3 text-left flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                          isSelected ? 'bg-sage-500/15' : 'hover:bg-white/[0.05]'
                        }`}
                      >
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-[#F1F5F9] truncate">
                            {customer.name}
                          </p>
                          <p className="text-xs text-[#94A3B8] truncate">
                            {[customer.phone, customer.email].filter(Boolean).join(' · ') ||
                              'No contact info'}
                          </p>
                        </div>
                        <div className="text-right shrink-0">
                          <p className="text-xs font-mono font-semibold tabular-nums text-sage-400">
                            {customer.pointsBalance.toLocaleString()} pts
                          </p>
                          <p className="text-[11px] font-mono tabular-nums text-[#64748B]">
                            {customer.visitCount} visits ·{' '}
                            {formatCents(customer.lifetimeSpendCents, currencySymbol)}
                          </p>
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            </>
          ) : (
            <form onSubmit={handleCreate} className="space-y-3.5">
              <div>
                <label className="block text-xs font-medium text-[#94A3B8] mb-1">
                  Full Name *
                </label>
                <input
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  maxLength={SCHEMA_LIMITS.CUSTOMER_NAME_MAX}
                  placeholder="Maya Lin"
                  autoFocus
                  className="w-full px-3.5 py-2 rounded-lg glass-inset border text-sm text-[#F1F5F9] focus:outline-none focus:border-sage-500"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#94A3B8] mb-1">Phone</label>
                  <input
                    type="text"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    maxLength={SCHEMA_LIMITS.CUSTOMER_PHONE_MAX}
                    placeholder="(555) 234-5678"
                    className="w-full px-3.5 py-2 rounded-lg glass-inset border text-sm text-[#F1F5F9] focus:outline-none focus:border-sage-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#94A3B8] mb-1">Email</label>
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    maxLength={SCHEMA_LIMITS.CUSTOMER_EMAIL_MAX}
                    placeholder="maya@example.com"
                    className="w-full px-3.5 py-2 rounded-lg glass-inset border text-sm text-[#F1F5F9] focus:outline-none focus:border-sage-500"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#94A3B8] mb-1">
                  Preferences / Notes
                </label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  maxLength={SCHEMA_LIMITS.CUSTOMER_NOTES_MAX}
                  placeholder="Prefers linen packaging, VIP regular..."
                  className="w-full px-3.5 py-2 rounded-lg glass-inset border text-sm text-[#F1F5F9] focus:outline-none focus:border-sage-500"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowCreate(false)}
                  className="px-4 py-2 rounded-lg glass-surface border text-xs font-medium text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer"
                >
                  Back to Search
                </button>
                <button
                  type="submit"
                  disabled={creating || !name.trim()}
                  className="px-4 py-2 rounded-lg bg-sage-500 hover:bg-sage-400 disabled:opacity-40 text-slate-950 font-semibold text-xs cursor-pointer whitespace-nowrap"
                >
                  {creating ? 'Creating...' : 'Save & Attach'}
                </button>
              </div>
            </form>
          )}
        </div>

        <div className="px-6 py-3.5 border-t border-white/10 glass-inset flex items-center justify-between gap-3">
          {selectedCustomerId ? (
            <button
              type="button"
              onClick={() => {
                onClearSelection();
                onClose();
              }}
              className="text-xs text-red-400 hover:text-red-300 cursor-pointer"
            >
              Detach Customer
            </button>
          ) : (
            <span className="text-xs text-[#64748B]">
              {customers.length} {customers.length === 1 ? 'profile' : 'profiles'} in directory
            </span>
          )}
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-lg glass-surface border text-xs font-medium text-[#CBD5E1] cursor-pointer"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
