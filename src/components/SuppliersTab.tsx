import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  Building2,
  Edit2,
  PackagePlus,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
} from 'lucide-react';
import { deleteSupplier, setSupplierActive } from '../services/posService';
import { Product, Supplier } from '../types/pos';
import { SupplierModal } from './SupplierModal';

interface SuppliersTabProps {
  storeId: string;
  suppliers: Supplier[];
  loading: boolean;
  offlineFallback: boolean;
  products: Product[];
  isOnline: boolean;
  canManageCatalog: boolean;
  staffUid: string;
  onRefresh: () => void;
  onSupplierSaved: (supplier: Supplier) => void;
  onSupplierActiveChanged: (supplierId: string, active: boolean) => void;
  onSupplierDeleted: (supplierId: string) => void;
  onCreatePoForSupplier: (supplier: Supplier) => void;
}

type SupplierStatusFilter = 'active' | 'archived' | 'all';

export function SuppliersTab({
  storeId,
  suppliers,
  loading,
  offlineFallback,
  products,
  isOnline,
  canManageCatalog,
  staffUid,
  onRefresh,
  onSupplierSaved,
  onSupplierActiveChanged,
  onSupplierDeleted,
  onCreatePoForSupplier,
}: SuppliersTabProps) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<SupplierStatusFilter>('active');
  const [editingSupplier, setEditingSupplier] = useState<Supplier | null | undefined>(undefined);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const skuCountBySupplierId = useMemo(() => {
    const map = new Map<string, number>();
    for (const p of products) {
      if (p.defaultSupplierId) {
        map.set(p.defaultSupplierId, (map.get(p.defaultSupplierId) || 0) + 1);
      }
    }
    return map;
  }, [products]);

  const summaryStats = useMemo(() => {
    const activeSuppliers = suppliers.filter((s) => s.active);
    const linkedSkus = products.filter((p) => Boolean(p.defaultSupplierId)).length;
    const avgLeadDays =
      activeSuppliers.length > 0
        ? Math.round(
            (activeSuppliers.reduce((sum, s) => sum + Math.max(0, s.leadTimeDays), 0) /
              activeSuppliers.length) *
              10,
          ) / 10
        : 0;
    return {
      activeCount: activeSuppliers.length,
      linkedSkus,
      avgLeadDays,
    };
  }, [suppliers, products]);

  const filteredSuppliers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return suppliers.filter((s) => {
      if (statusFilter === 'active' && !s.active) return false;
      if (statusFilter === 'archived' && s.active) return false;
      if (!q) return true;
      return (
        s.name.toLowerCase().includes(q) ||
        s.contactName.toLowerCase().includes(q) ||
        s.email.toLowerCase().includes(q) ||
        s.phone.toLowerCase().includes(q) ||
        s.paymentTerms.toLowerCase().includes(q)
      );
    });
  }, [suppliers, statusFilter, search]);

  const handleToggleActive = async (supplier: Supplier) => {
    if (!isOnline || busyId) return;
    setBusyId(supplier.id);
    setActionError(null);
    const nextActive = !supplier.active;
    try {
      await setSupplierActive(storeId, supplier.id, nextActive);
      onSupplierActiveChanged(supplier.id, nextActive);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to update supplier status.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (supplierId: string) => {
    if (!isOnline || busyId) return;
    setBusyId(supplierId);
    setActionError(null);
    try {
      await deleteSupplier(storeId, supplierId);
      setConfirmDeleteId(null);
      onSupplierDeleted(supplierId);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to delete supplier.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-4">
      {/* 3-Column KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div className="p-4 rounded-xl glass-panel border">
          <p className="text-xs text-[#94A3B8]">Active Suppliers</p>
          <p className="text-2xl font-mono font-semibold tabular-nums text-[#F1F5F9] mt-1">
            {summaryStats.activeCount}
          </p>
        </div>
        <div className="p-4 rounded-xl glass-panel border">
          <p className="text-xs text-[#94A3B8]">Supplier-Linked SKUs</p>
          <p className="text-2xl font-mono font-semibold tabular-nums text-emerald-400 mt-1">
            {summaryStats.linkedSkus}
          </p>
        </div>
        <div className="p-4 rounded-xl glass-panel border">
          <p className="text-xs text-[#94A3B8]">Avg Lead Time</p>
          <p className="text-2xl font-mono font-semibold tabular-nums text-amber-400 mt-1">
            {summaryStats.avgLeadDays}d
          </p>
        </div>
      </div>

      {/* Toolbar */}
      <div className="flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3">
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 flex-1">
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search supplier, contact, email, or terms..."
              aria-label="Search suppliers"
              className="w-full pl-10 pr-4 py-2 rounded-lg glass-panel border text-sm text-[#F1F5F9] focus:outline-none focus:border-amber-500"
            />
          </div>

          <div className="flex items-center gap-1 p-1 rounded-lg glass-panel border">
            {(
              [
                { id: 'active', label: 'Active' },
                { id: 'archived', label: 'Archived' },
                { id: 'all', label: 'All' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setStatusFilter(tab.id)}
                className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  statusFilter === tab.id
                    ? 'bg-[#242936] text-amber-300'
                    : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 justify-end">
          <button
            type="button"
            onClick={onRefresh}
            disabled={loading || !isOnline}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg glass-surface border text-xs font-medium text-[#CBD5E1] hover:text-[#F1F5F9] disabled:opacity-40 cursor-pointer whitespace-nowrap"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>

          {canManageCatalog && (
            <button
              type="button"
              onClick={() => setEditingSupplier(null)}
              disabled={!isOnline}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-slate-950 font-semibold text-xs cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              Add Supplier
            </button>
          )}
        </div>
      </div>

      {(!isOnline || offlineFallback) && (
        <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/30 text-xs text-amber-300 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>Offline mode active. Reconnect to add or update supplier records.</span>
        </div>
      )}

      {actionError && (
        <div
          role="alert"
          className="p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-xs text-red-300"
        >
          {actionError}
        </div>
      )}

      {/* Directory List / Table */}
      {loading ? (
        <div className="glass-panel border rounded-xl p-6 space-y-3 animate-pulse">
          <div className="h-4 w-48 rounded bg-white/10" />
          <div className="h-4 w-full rounded bg-white/10" />
          <div className="h-4 w-3/4 rounded bg-white/10" />
        </div>
      ) : filteredSuppliers.length === 0 ? (
        <div className="glass-panel border rounded-xl py-12 px-4 text-center">
          <Building2 className="w-7 h-7 text-[#64748B] mx-auto mb-2" />
          <p className="text-sm font-medium text-[#CBD5E1]">
            {suppliers.length === 0
              ? 'No suppliers added yet'
              : 'No suppliers match your current filter'}
          </p>
          <p className="text-xs text-[#64748B] mt-1 max-w-md mx-auto">
            Save wholesale vendor contacts, lead times, and payment terms to prefill Purchase Orders and track vendor spend.
          </p>
          {canManageCatalog && suppliers.length === 0 && (
            <button
              type="button"
              onClick={() => setEditingSupplier(null)}
              disabled={!isOnline}
              className="mt-4 inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-slate-950 font-semibold text-xs cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Add First Supplier
            </button>
          )}
        </div>
      ) : (
        <div className="glass-panel border rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-white/[0.08] text-xs font-medium text-[#94A3B8] glass-inset">
                  <th className="py-3 px-4">Supplier</th>
                  <th className="py-3 px-4">Contact</th>
                  <th className="py-3 px-4">Terms &amp; Lead Time</th>
                  <th className="py-3 px-4 text-right">Linked SKUs</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#242936] text-xs">
                {filteredSuppliers.map((supplier) => {
                  const skuCount = skuCountBySupplierId.get(supplier.id) ?? 0;
                  const isBusy = busyId === supplier.id;
                  return (
                    <tr
                      key={supplier.id}
                      data-testid={`supplier-row-${supplier.id}`}
                      className="hover:bg-[#171B23]/60 transition-colors"
                    >
                      <td className="py-3 px-4">
                        <p className="font-semibold text-[#F1F5F9] text-sm">{supplier.name}</p>
                        {supplier.notes && (
                          <p className="text-[11px] text-[#64748B] truncate max-w-xs mt-0.5">
                            {supplier.notes}
                          </p>
                        )}
                      </td>
                      <td className="py-3 px-4 text-[#CBD5E1]">
                        <p>{supplier.contactName || '—'}</p>
                        {(supplier.email || supplier.phone) && (
                          <p className="text-[11px] text-[#64748B] mt-0.5">
                            {[supplier.email, supplier.phone].filter(Boolean).join(' · ')}
                          </p>
                        )}
                      </td>
                      <td className="py-3 px-4 text-[#CBD5E1] whitespace-nowrap">
                        <span>{supplier.paymentTerms || 'Standard'}</span>
                        <span className="mx-1.5 text-[#475569]" aria-hidden="true">
                          ·
                        </span>
                        <span className="font-mono tabular-nums text-amber-300">
                          {supplier.leadTimeDays}d lead
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-[#F1F5F9] whitespace-nowrap">
                        {skuCount}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <span
                          className={
                            supplier.active ? 'text-emerald-400 font-medium' : 'text-[#64748B]'
                          }
                        >
                          {supplier.active ? 'Active' : 'Archived'}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          {supplier.active && (
                            <button
                              type="button"
                              onClick={() => onCreatePoForSupplier(supplier)}
                              disabled={!isOnline}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg glass-surface border text-xs font-medium text-amber-300 hover:border-amber-500/60 disabled:opacity-40 cursor-pointer whitespace-nowrap"
                            >
                              <PackagePlus className="w-3.5 h-3.5" />
                              New PO
                            </button>
                          )}

                          {canManageCatalog && (
                            <>
                              <button
                                type="button"
                                onClick={() => setEditingSupplier(supplier)}
                                disabled={!isOnline || isBusy}
                                aria-label={`Edit supplier ${supplier.name}`}
                                className="p-1.5 rounded text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-[#090B0E] disabled:opacity-40 cursor-pointer"
                              >
                                <Edit2 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleToggleActive(supplier)}
                                disabled={!isOnline || isBusy}
                                aria-label={
                                  supplier.active
                                    ? `Archive supplier ${supplier.name}`
                                    : `Restore supplier ${supplier.name}`
                                }
                                title={supplier.active ? 'Archive supplier' : 'Restore supplier'}
                                className="p-1.5 rounded text-[#94A3B8] hover:text-amber-300 hover:bg-[#090B0E] disabled:opacity-40 cursor-pointer"
                              >
                                {supplier.active ? (
                                  <Archive className="w-3.5 h-3.5" />
                                ) : (
                                  <RotateCcw className="w-3.5 h-3.5" />
                                )}
                              </button>
                              {confirmDeleteId === supplier.id ? (
                                <button
                                  type="button"
                                  onClick={() => void handleDelete(supplier.id)}
                                  disabled={isBusy}
                                  className="px-2 py-1 rounded bg-red-500/20 text-red-300 text-xs font-medium cursor-pointer"
                                >
                                  Confirm
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(supplier.id)}
                                  disabled={!isOnline || isBusy}
                                  aria-label={`Delete supplier ${supplier.name}`}
                                  className="p-1.5 rounded text-[#64748B] hover:text-red-400 disabled:opacity-40 cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {canManageCatalog && editingSupplier !== undefined && (
        <SupplierModal
          storeId={storeId}
          staffUid={staffUid}
          supplier={editingSupplier}
          onSaved={onSupplierSaved}
          onClose={() => setEditingSupplier(undefined)}
        />
      )}
    </div>
  );
}
