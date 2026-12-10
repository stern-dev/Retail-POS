import React, { useEffect, useMemo, useState } from 'react';
import {
  Award,
  Loader2,
  Receipt,
  Search,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { Customer, Order, SCHEMA_LIMITS, Store } from '../types/pos';
import { formatCents, formatDateShort, formatTimestamp } from '../lib/format';
import { resolveLoyaltyConfig } from '../lib/posMath';
import {
  createCustomer,
  deleteCustomer,
  fetchCustomerOrders,
  updateCustomerProfile,
} from '../services/posService';
import { ReceiptModal } from './ReceiptModal';
import { CustomerLoyaltyPanel } from './CustomerLoyaltyPanel';

interface CustomersViewProps {
  store: Store;
  customers: Customer[];
  orders?: Order[];
  canManageCustomers: boolean;
  isOnline: boolean;
}

type SortKey = 'recent' | 'spend' | 'points' | 'name';
type CustomersSubTab = 'directory' | 'loyalty';

export function CustomersView({
  store,
  customers,
  orders = [],
  canManageCustomers,
  isOnline,
}: CustomersViewProps) {
  const loyaltyConfig = useMemo(() => resolveLoyaltyConfig(store), [store]);
  const [subTab, setSubTab] = useState<CustomersSubTab>('directory');

  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState<SortKey>('recent');
  const [showCreateModal, setShowCreateModal] = useState(false);

  const [selectedCustomerId, setSelectedCustomerId] = useState<string | null>(null);
  const selectedCustomer = useMemo(
    () => customers.find((c) => c.id === selectedCustomerId) || null,
    [customers, selectedCustomerId],
  );

  // Create modal state
  const [newName, setNewName] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newNotes, setNewNotes] = useState('');
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  // Detail modal / edit state
  const [historyOrders, setHistoryOrders] = useState<Order[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [receiptOrder, setReceiptOrder] = useState<Order | null>(null);

  const [editMode, setEditMode] = useState(false);
  const [editName, setEditName] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editNotes, setEditNotes] = useState('');
  const [editPoints, setEditPoints] = useState('0');
  const [savingEdit, setSavingEdit] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (!selectedCustomer) {
      setHistoryOrders([]);
      setEditMode(false);
      setConfirmDelete(false);
      return;
    }

    setEditName(selectedCustomer.name);
    setEditPhone(selectedCustomer.phone);
    setEditEmail(selectedCustomer.email);
    setEditNotes(selectedCustomer.notes);
    setEditPoints(String(selectedCustomer.pointsBalance));
    setDetailError(null);
    setConfirmDelete(false);

    let cancelled = false;
    setHistoryLoading(true);
    void fetchCustomerOrders(store.id, selectedCustomer.id, 50)
      .then((list) => {
        if (!cancelled) setHistoryOrders(list);
      })
      .catch(() => {
        if (!cancelled) setHistoryOrders([]);
      })
      .finally(() => {
        if (!cancelled) setHistoryLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [store.id, selectedCustomer]);

  const kpis = useMemo(() => {
    let totalPoints = 0;
    let totalSpendCents = 0;
    let repeatCount = 0;
    for (const c of customers) {
      totalPoints += c.pointsBalance;
      totalSpendCents += c.lifetimeSpendCents;
      if (c.visitCount > 1) repeatCount += 1;
    }
    return {
      totalCustomers: customers.length,
      totalPoints,
      totalSpendCents,
      repeatCount,
    };
  }, [customers]);

  const filteredAndSorted = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filtered = q
      ? customers.filter(
          (c) =>
            c.name.toLowerCase().includes(q) ||
            c.phone.toLowerCase().includes(q) ||
            c.email.toLowerCase().includes(q) ||
            c.notes.toLowerCase().includes(q),
        )
      : [...customers];

    filtered.sort((a, b) => {
      if (sortBy === 'spend') return b.lifetimeSpendCents - a.lifetimeSpendCents;
      if (sortBy === 'points') return b.pointsBalance - a.pointsBalance;
      if (sortBy === 'name') return a.name.localeCompare(b.name);
      const aMs = a.lastOrderAt?.toDate().getTime() ?? a.createdAt?.toDate().getTime() ?? 0;
      const bMs = b.lastOrderAt?.toDate().getTime() ?? b.createdAt?.toDate().getTime() ?? 0;
      return bMs - aMs;
    });
    return filtered;
  }, [customers, search, sortBy]);

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim() || !isOnline) return;
    setCreating(true);
    setCreateError(null);
    try {
      const created = await createCustomer(store.id, {
        name: newName,
        phone: newPhone,
        email: newEmail,
        notes: newNotes,
      });
      setShowCreateModal(false);
      setNewName('');
      setNewPhone('');
      setNewEmail('');
      setNewNotes('');
      setSelectedCustomerId(created.id);
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : 'Unable to create customer.');
    } finally {
      setCreating(false);
    }
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCustomer || !canManageCustomers) return;
    setSavingEdit(true);
    setDetailError(null);
    try {
      await updateCustomerProfile(store.id, selectedCustomer.id, {
        name: editName,
        phone: editPhone,
        email: editEmail,
        notes: editNotes,
        pointsBalance: Number.parseInt(editPoints, 10) || 0,
      });
      setEditMode(false);
    } catch (err) {
      setDetailError(err instanceof Error ? err.message : 'Unable to save customer changes.');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDelete = async () => {
    if (!selectedCustomer || !canManageCustomers) return;
    setSavingEdit(true);
    setDetailError(null);
    try {
      await deleteCustomer(store.id, selectedCustomer.id);
      setSelectedCustomerId(null);
    } catch (err) {
      setDetailError(err instanceof Error ? err.message : 'Unable to delete customer.');
    } finally {
      setSavingEdit(false);
    }
  };

  return (
    <div className="flex-1 overflow-y-auto p-6 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-2">
          <div>
            <h1 className="text-xl font-semibold text-[#F1F5F9]">Customers &amp; Loyalty</h1>
            <p className="text-xs text-[#94A3B8] mt-0.5">
              {loyaltyConfig.enabled
                ? `Active reward rule: ${loyaltyConfig.pointsPerUnit} pt per ${store.currencySymbol}1 · ${loyaltyConfig.redeemPointsBlock} pts = ${formatCents(loyaltyConfig.redeemValueCents, store.currencySymbol)} off`
                : 'Loyalty accrual is currently paused in Store Settings.'}
            </p>
          </div>

          <div
            role="tablist"
            aria-label="Customer sections"
            className="inline-flex items-center gap-1 p-1 rounded-lg glass-panel border"
          >
            <button
              type="button"
              role="tab"
              aria-selected={subTab === 'directory'}
              onClick={() => setSubTab('directory')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                subTab === 'directory'
                  ? 'bg-[#242936] text-sage-300'
                  : 'text-[#94A3B8] hover:text-[#F1F5F9]'
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              Directory
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={subTab === 'loyalty'}
              onClick={() => setSubTab('loyalty')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                subTab === 'loyalty'
                  ? 'bg-[#242936] text-amber-300'
                  : 'text-[#94A3B8] hover:text-[#F1F5F9]'
              }`}
            >
              <Award className="w-3.5 h-3.5" />
              Loyalty
            </button>
          </div>
        </div>

        <button
          type="button"
          disabled={!isOnline}
          onClick={() => {
            setCreateError(null);
            setShowCreateModal(true);
          }}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-sage-500 hover:bg-sage-400 disabled:opacity-40 text-slate-950 font-semibold text-xs cursor-pointer whitespace-nowrap"
        >
          <UserPlus className="w-3.5 h-3.5" />
          Add Customer
        </button>
      </div>

      {subTab === 'loyalty' ? (
        <CustomerLoyaltyPanel
          store={store}
          customers={customers}
          orders={orders}
          isOnline={isOnline}
          onSelectCustomer={(customerId) => setSelectedCustomerId(customerId)}
        />
      ) : (
        <>
          {/* 4 KPI Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="p-4 rounded-xl glass-panel border">
              <p className="text-xs text-[#94A3B8]">Customer Profiles</p>
              <p className="text-2xl font-mono font-semibold tabular-nums text-[#F1F5F9] mt-1">
                {kpis.totalCustomers}
              </p>
            </div>
            <div className="p-4 rounded-xl glass-panel border">
              <p className="text-xs text-[#94A3B8]">Outstanding Points</p>
              <p className="text-2xl font-mono font-semibold tabular-nums text-sage-400 mt-1">
                {kpis.totalPoints.toLocaleString()}
              </p>
            </div>
            <div className="p-4 rounded-xl glass-panel border">
              <p className="text-xs text-[#94A3B8]">Tracked Spend</p>
              <p className="text-2xl font-mono font-semibold tabular-nums text-amber-400 mt-1">
                {formatCents(kpis.totalSpendCents, store.currencySymbol)}
              </p>
            </div>
            <div className="p-4 rounded-xl glass-panel border">
              <p className="text-xs text-[#94A3B8]">Repeat Customers</p>
              <p className="text-2xl font-mono font-semibold tabular-nums text-terracotta-300 mt-1">
                {kpis.repeatCount}
              </p>
            </div>
          </div>

      {/* Search + Sort Bar */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search customers by name, phone, email, or notes..."
            className="w-full pl-10 pr-4 py-2 rounded-lg glass-panel border text-sm text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-sage-500"
          />
        </div>

        <div className="flex items-center gap-1 p-1 rounded-lg glass-panel border overflow-x-auto">
          {(
            [
              { id: 'recent', label: 'Recent' },
              { id: 'spend', label: 'Top Spend' },
              { id: 'points', label: 'Points' },
              { id: 'name', label: 'A–Z' },
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setSortBy(opt.id)}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                sortBy === opt.id
                  ? 'bg-[#242936] text-sage-300'
                  : 'text-[#94A3B8] hover:text-[#F1F5F9]'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* Directory Table */}
      <div className="glass-panel border rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-white/[0.08] text-xs font-medium text-[#94A3B8] glass-inset">
                <th className="py-3 px-4">Customer</th>
                <th className="py-3 px-4">Contact</th>
                <th className="py-3 px-4 text-right">Visits</th>
                <th className="py-3 px-4 text-right">Points</th>
                <th className="py-3 px-4 text-right">Lifetime Spend</th>
                <th className="py-3 px-4 text-right">Last Visit</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#242936] text-sm">
              {filteredAndSorted.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-12 text-center text-xs text-[#64748B]">
                    {customers.length === 0
                      ? 'No customers yet. Add customers here or attach them right at the Register.'
                      : 'No customers match your search.'}
                  </td>
                </tr>
              ) : (
                filteredAndSorted.map((customer) => (
                  <tr
                    key={customer.id}
                    onClick={() => setSelectedCustomerId(customer.id)}
                    className="hover:bg-[#171B23]/70 transition-colors cursor-pointer"
                  >
                    <td className="py-3 px-4">
                      <p className="font-medium text-[#F1F5F9]">{customer.name}</p>
                      {customer.notes && (
                        <p className="text-[11px] text-[#64748B] truncate max-w-[240px]">
                          {customer.notes}
                        </p>
                      )}
                    </td>
                    <td className="py-3 px-4 text-xs text-[#94A3B8]">
                      {[customer.phone, customer.email].filter(Boolean).join(' · ') || '—'}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-[#CBD5E1]">
                      {customer.visitCount}
                    </td>
                    <td className="py-3 px-4 text-right font-mono font-semibold tabular-nums text-sage-400">
                      {customer.pointsBalance.toLocaleString()}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-[#F1F5F9]">
                      {formatCents(customer.lifetimeSpendCents, store.currencySymbol)}
                    </td>
                    <td className="py-3 px-4 text-right text-xs text-[#94A3B8] whitespace-nowrap">
                      {customer.lastOrderAt
                        ? formatDateShort(customer.lastOrderAt)
                        : customer.createdAt
                          ? `Joined ${formatDateShort(customer.createdAt)}`
                          : 'Just now'}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
        </>
      )}

      {/* Add Customer Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 glass-backdrop flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateSubmit}
            className="w-full max-w-md glass-modal border rounded-xl overflow-hidden"
          >
            <div className="px-6 py-4 border-b border-white/10 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Users className="w-4 h-4 text-sage-400" />
                <h2 className="text-base font-semibold text-[#F1F5F9]">Add Customer</h2>
              </div>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="p-2 rounded-lg text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 space-y-4">
              {createError && (
                <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-xs text-red-300">
                  {createError}
                </div>
              )}

              <div>
                <label className="block text-xs font-medium text-[#94A3B8] mb-1">Full Name *</label>
                <input
                  type="text"
                  required
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  maxLength={SCHEMA_LIMITS.CUSTOMER_NAME_MAX}
                  placeholder="Jordan Rivera"
                  autoFocus
                  className="w-full px-3.5 py-2 rounded-lg glass-inset border text-sm text-[#F1F5F9] focus:outline-none focus:border-sage-500"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#94A3B8] mb-1">Phone</label>
                  <input
                    type="text"
                    value={newPhone}
                    onChange={(e) => setNewPhone(e.target.value)}
                    maxLength={SCHEMA_LIMITS.CUSTOMER_PHONE_MAX}
                    placeholder="(555) 987-6543"
                    className="w-full px-3.5 py-2 rounded-lg glass-inset border text-sm text-[#F1F5F9] focus:outline-none focus:border-sage-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#94A3B8] mb-1">Email</label>
                  <input
                    type="email"
                    value={newEmail}
                    onChange={(e) => setNewEmail(e.target.value)}
                    maxLength={SCHEMA_LIMITS.CUSTOMER_EMAIL_MAX}
                    placeholder="jordan@example.com"
                    className="w-full px-3.5 py-2 rounded-lg glass-inset border text-sm text-[#F1F5F9] focus:outline-none focus:border-sage-500"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-medium text-[#94A3B8] mb-1">Notes</label>
                <input
                  type="text"
                  value={newNotes}
                  onChange={(e) => setNewNotes(e.target.value)}
                  maxLength={SCHEMA_LIMITS.CUSTOMER_NOTES_MAX}
                  placeholder="Sizes, preferences, or VIP details..."
                  className="w-full px-3.5 py-2 rounded-lg glass-inset border text-sm text-[#F1F5F9] focus:outline-none focus:border-sage-500"
                />
              </div>
            </div>

            <div className="px-6 py-4 border-t border-white/10 glass-inset flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="px-4 py-2 rounded-lg glass-surface border text-xs font-medium text-[#94A3B8] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={creating || !newName.trim()}
                className="px-4 py-2 rounded-lg bg-sage-500 hover:bg-sage-400 disabled:opacity-40 text-slate-950 font-semibold text-xs cursor-pointer"
              >
                {creating ? 'Saving...' : 'Create Customer'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Customer Detail & Purchase History Modal */}
      {selectedCustomer && (
        <div className="fixed inset-0 z-50 glass-backdrop flex items-center justify-center p-4 overflow-y-auto">
          <div className="w-full max-w-2xl glass-modal border rounded-xl overflow-hidden my-auto">
            <div className="px-6 py-4 border-b border-white/10 flex items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-semibold text-[#F1F5F9]">{selectedCustomer.name}</h2>
                <p className="text-xs text-[#94A3B8]">
                  {[selectedCustomer.phone, selectedCustomer.email].filter(Boolean).join(' · ') ||
                    'No contact details on file'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedCustomerId(null)}
                className="p-2 rounded-lg text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 space-y-5 max-h-[75vh] overflow-y-auto">
              {detailError && (
                <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-xs text-red-300">
                  {detailError}
                </div>
              )}

              {/* Summary Metrics */}
              <div className="grid grid-cols-3 gap-3">
                <div className="p-3.5 rounded-lg glass-inset border">
                  <div className="flex items-center gap-1.5 text-xs text-[#94A3B8]">
                    <Award className="w-3.5 h-3.5 text-sage-400" />
                    <span>Points Balance</span>
                  </div>
                  <p className="text-lg font-mono font-semibold tabular-nums text-sage-400 mt-1">
                    {selectedCustomer.pointsBalance.toLocaleString()} pts
                  </p>
                </div>
                <div className="p-3.5 rounded-lg glass-inset border">
                  <p className="text-xs text-[#94A3B8]">Lifetime Spend</p>
                  <p className="text-lg font-mono font-semibold tabular-nums text-[#F1F5F9] mt-1">
                    {formatCents(selectedCustomer.lifetimeSpendCents, store.currencySymbol)}
                  </p>
                </div>
                <div className="p-3.5 rounded-lg glass-inset border">
                  <p className="text-xs text-[#94A3B8]">Visits</p>
                  <p className="text-lg font-mono font-semibold tabular-nums text-amber-400 mt-1">
                    {selectedCustomer.visitCount}
                  </p>
                </div>
              </div>

              {selectedCustomer.notes && !editMode && (
                <div className="p-3 rounded-lg glass-surface border text-xs text-[#CBD5E1]">
                  <span className="text-[#94A3B8] font-medium">Notes:</span> {selectedCustomer.notes}
                </div>
              )}

              {editMode && canManageCustomers ? (
                <form onSubmit={handleSaveEdit} className="p-4 rounded-xl glass-inset border space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-medium text-[#94A3B8] mb-1">Name</label>
                      <input
                        type="text"
                        required
                        value={editName}
                        onChange={(e) => setEditName(e.target.value)}
                        maxLength={SCHEMA_LIMITS.CUSTOMER_NAME_MAX}
                        className="w-full px-3 py-1.5 rounded-lg bg-[#090B0E]/80 border border-white/10 text-sm text-[#F1F5F9] focus:outline-none focus:border-sage-500"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#94A3B8] mb-1">
                        Loyalty Points
                      </label>
                      <input
                        type="number"
                        min="0"
                        value={editPoints}
                        onChange={(e) => setEditPoints(e.target.value)}
                        className="w-full px-3 py-1.5 rounded-lg bg-[#090B0E]/80 border border-white/10 text-sm font-mono tabular-nums text-[#F1F5F9] focus:outline-none focus:border-sage-500"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#94A3B8] mb-1">Phone</label>
                      <input
                        type="text"
                        value={editPhone}
                        onChange={(e) => setEditPhone(e.target.value)}
                        maxLength={SCHEMA_LIMITS.CUSTOMER_PHONE_MAX}
                        className="w-full px-3 py-1.5 rounded-lg bg-[#090B0E]/80 border border-white/10 text-sm text-[#F1F5F9] focus:outline-none focus:border-sage-500"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#94A3B8] mb-1">Email</label>
                      <input
                        type="email"
                        value={editEmail}
                        onChange={(e) => setEditEmail(e.target.value)}
                        maxLength={SCHEMA_LIMITS.CUSTOMER_EMAIL_MAX}
                        className="w-full px-3 py-1.5 rounded-lg bg-[#090B0E]/80 border border-white/10 text-sm text-[#F1F5F9] focus:outline-none focus:border-sage-500"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#94A3B8] mb-1">Notes</label>
                    <input
                      type="text"
                      value={editNotes}
                      onChange={(e) => setEditNotes(e.target.value)}
                      maxLength={SCHEMA_LIMITS.CUSTOMER_NOTES_MAX}
                      className="w-full px-3 py-1.5 rounded-lg bg-[#090B0E]/80 border border-white/10 text-sm text-[#F1F5F9] focus:outline-none focus:border-sage-500"
                    />
                  </div>
                  <div className="flex items-center justify-end gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => setEditMode(false)}
                      className="px-3 py-1.5 rounded-lg glass-surface border text-xs text-[#94A3B8] cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={savingEdit}
                      className="px-4 py-1.5 rounded-lg bg-sage-500 hover:bg-sage-400 text-slate-950 font-semibold text-xs cursor-pointer"
                    >
                      {savingEdit ? 'Saving...' : 'Save Changes'}
                    </button>
                  </div>
                </form>
              ) : null}

              {/* Purchase History */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-[#94A3B8]">
                    Purchase History
                  </h3>
                  {historyLoading && (
                    <span className="inline-flex items-center gap-1.5 text-xs text-[#94A3B8]">
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      Loading...
                    </span>
                  )}
                </div>

                <div className="rounded-lg glass-inset border divide-y divide-white/[0.08]">
                  {historyOrders.length === 0 ? (
                    <p className="py-8 text-center text-xs text-[#64748B]">
                      {historyLoading ? 'Fetching orders...' : 'No orders attached to this customer yet.'}
                    </p>
                  ) : (
                    historyOrders.map((ord) => (
                      <div
                        key={ord.id}
                        className="px-4 py-3 flex items-center justify-between gap-3 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-[#F1F5F9]">{ord.receiptNumber}</span>
                            <span
                              className={
                                ord.status === 'refunded'
                                  ? 'text-red-400'
                                  : ord.status === 'partially_refunded'
                                    ? 'text-terracotta-300'
                                    : 'text-sage-400'
                              }
                            >
                              {ord.status === 'partially_refunded'
                                ? 'Partial Return'
                                : ord.status === 'refunded'
                                  ? 'Refunded'
                                  : 'Completed'}
                            </span>
                          </div>
                          <p className="text-[#94A3B8] truncate mt-0.5">
                            {formatTimestamp(ord.createdAt)} ·{' '}
                            {ord.items.map((i) => `${i.qty}x ${i.name}`).join(', ')}
                          </p>
                        </div>
                        <div className="flex items-center gap-3 shrink-0">
                          <div className="text-right">
                            <p className="font-mono tabular-nums text-[#F1F5F9]">
                              {formatCents(ord.totalCents, store.currencySymbol)}
                            </p>
                            {((ord.loyaltyPointsEarned ?? 0) > 0 ||
                              (ord.loyaltyPointsRedeemed ?? 0) > 0) && (
                              <p className="text-[11px] font-mono text-sage-400">
                                {(ord.loyaltyPointsEarned ?? 0) > 0 &&
                                  `+${ord.loyaltyPointsEarned} pts `}
                                {(ord.loyaltyPointsRedeemed ?? 0) > 0 &&
                                  `-${ord.loyaltyPointsRedeemed} pts`}
                              </p>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => setReceiptOrder(ord)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg glass-surface border text-[#F1F5F9] hover:border-terracotta-500/60 cursor-pointer"
                          >
                            <Receipt className="w-3.5 h-3.5 text-terracotta-400" />
                            View
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>

            <div className="px-6 py-4 border-t border-white/10 glass-inset flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                {canManageCustomers && !editMode && (
                  <button
                    type="button"
                    onClick={() => setEditMode(true)}
                    className="px-3.5 py-2 rounded-lg glass-surface border text-xs font-medium text-[#F1F5F9] hover:border-sage-500/60 cursor-pointer"
                  >
                    Edit Profile / Points
                  </button>
                )}
                {canManageCustomers &&
                  (confirmDelete ? (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={savingEdit}
                        onClick={() => void handleDelete()}
                        className="px-3 py-2 rounded-lg bg-red-500/20 border border-red-500/40 text-xs font-medium text-red-300 cursor-pointer"
                      >
                        Confirm Delete
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDelete(false)}
                        className="px-2 py-2 text-xs text-[#94A3B8] cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(true)}
                      className="inline-flex items-center gap-1 px-3 py-2 rounded-lg glass-surface border text-xs text-[#94A3B8] hover:text-red-400 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Delete
                    </button>
                  ))}
              </div>
              <button
                type="button"
                onClick={() => setSelectedCustomerId(null)}
                className="px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs cursor-pointer"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {receiptOrder && (
        <ReceiptModal
          order={receiptOrder}
          store={store}
          onClose={() => setReceiptOrder(null)}
        />
      )}
    </div>
  );
}
