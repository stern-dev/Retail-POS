import React, { useState } from 'react';
import { Building2, X } from 'lucide-react';
import { SCHEMA_LIMITS, Supplier } from '../types/pos';
import { saveSupplier } from '../services/posService';

interface SupplierModalProps {
  storeId: string;
  staffUid: string;
  supplier: Supplier | null;
  onSaved: (supplier: Supplier) => void;
  onClose: () => void;
}

export function SupplierModal({
  storeId,
  staffUid,
  supplier,
  onSaved,
  onClose,
}: SupplierModalProps) {
  const [name, setName] = useState(supplier?.name || '');
  const [contactName, setContactName] = useState(supplier?.contactName || '');
  const [email, setEmail] = useState(supplier?.email || '');
  const [phone, setPhone] = useState(supplier?.phone || '');
  const [leadTimeInput, setLeadTimeInput] = useState(
    supplier ? String(supplier.leadTimeDays) : '5',
  );
  const [paymentTerms, setPaymentTerms] = useState(supplier?.paymentTerms || 'Net 30');
  const [notes, setNotes] = useState(supplier?.notes || '');
  const [active, setActive] = useState(supplier?.active ?? true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError('Supplier name is required.');
      return;
    }

    const parsedLead = Number.parseInt(leadTimeInput, 10);
    const leadTimeDays = Number.isFinite(parsedLead) ? Math.min(365, Math.max(0, parsedLead)) : 0;

    setSaving(true);
    setError(null);
    try {
      const saved = await saveSupplier(
        storeId,
        supplier?.id || null,
        {
          name,
          contactName,
          email,
          phone,
          leadTimeDays,
          paymentTerms,
          notes,
          active,
        },
        staffUid,
      );
      onSaved(saved);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save supplier.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={supplier ? 'Edit Supplier' : 'New Supplier'}
      className="fixed inset-0 z-50 glass-backdrop flex items-center justify-center p-4"
    >
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-lg glass-modal border rounded-xl overflow-hidden flex flex-col max-h-[90vh]"
      >
        <div className="px-6 py-4 border-b border-white/10 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Building2 className="w-5 h-5 text-amber-400" />
            <div>
              <h2 className="text-base font-semibold text-[#F1F5F9]">
                {supplier ? 'Edit Supplier' : 'Add Supplier'}
              </h2>
              <p className="text-xs text-[#94A3B8]">
                Store vendor contacts, payment terms, and expected lead times.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close supplier modal"
            className="p-2 rounded-lg text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-white/10 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-4 overflow-y-auto">
          {error && (
            <div
              role="alert"
              className="p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-xs text-red-300"
            >
              {error}
            </div>
          )}

          <div>
            <label
              htmlFor="supplier-name-input"
              className="block text-xs font-medium text-[#94A3B8] mb-1.5"
            >
              Supplier Name
            </label>
            <input
              id="supplier-name-input"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={SCHEMA_LIMITS.SUPPLIER_NAME_MAX}
              required
              placeholder="e.g. Pacific Roasters Wholesale"
              className="w-full px-3.5 py-2 rounded-lg glass-inset border text-sm text-[#F1F5F9] focus:outline-none focus:border-amber-500"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="supplier-contact-input"
                className="block text-xs font-medium text-[#94A3B8] mb-1.5"
              >
                Account Contact (Optional)
              </label>
              <input
                id="supplier-contact-input"
                type="text"
                value={contactName}
                onChange={(e) => setContactName(e.target.value)}
                maxLength={SCHEMA_LIMITS.SUPPLIER_CONTACT_MAX}
                placeholder="e.g. Maya Chen"
                className="w-full px-3.5 py-2 rounded-lg glass-inset border text-sm text-[#F1F5F9] focus:outline-none focus:border-amber-500"
              />
            </div>

            <div>
              <label
                htmlFor="supplier-phone-input"
                className="block text-xs font-medium text-[#94A3B8] mb-1.5"
              >
                Phone (Optional)
              </label>
              <input
                id="supplier-phone-input"
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                maxLength={SCHEMA_LIMITS.SUPPLIER_PHONE_MAX}
                placeholder="e.g. (503) 555-0148"
                className="w-full px-3.5 py-2 rounded-lg glass-inset border text-sm font-mono text-[#F1F5F9] focus:outline-none focus:border-amber-500"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="supplier-email-input"
              className="block text-xs font-medium text-[#94A3B8] mb-1.5"
            >
              Order Email (Optional)
            </label>
            <input
              id="supplier-email-input"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              maxLength={SCHEMA_LIMITS.SUPPLIER_EMAIL_MAX}
              placeholder="orders@vendor.example"
              className="w-full px-3.5 py-2 rounded-lg glass-inset border text-sm text-[#F1F5F9] focus:outline-none focus:border-amber-500"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label
                htmlFor="supplier-leadtime-input"
                className="block text-xs font-medium text-[#94A3B8] mb-1.5"
              >
                Lead Time (Days)
              </label>
              <input
                id="supplier-leadtime-input"
                type="number"
                min={0}
                max={365}
                value={leadTimeInput}
                onChange={(e) => setLeadTimeInput(e.target.value)}
                className="w-full px-3.5 py-2 rounded-lg glass-inset border text-sm font-mono tabular-nums text-[#F1F5F9] focus:outline-none focus:border-amber-500"
              />
            </div>

            <div>
              <label
                htmlFor="supplier-terms-input"
                className="block text-xs font-medium text-[#94A3B8] mb-1.5"
              >
                Payment Terms
              </label>
              <input
                id="supplier-terms-input"
                type="text"
                value={paymentTerms}
                onChange={(e) => setPaymentTerms(e.target.value)}
                maxLength={SCHEMA_LIMITS.SUPPLIER_TERMS_MAX}
                placeholder="e.g. Net 30, COD, Prepaid"
                className="w-full px-3.5 py-2 rounded-lg glass-inset border text-sm text-[#F1F5F9] focus:outline-none focus:border-amber-500"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="supplier-notes-input"
              className="block text-xs font-medium text-[#94A3B8] mb-1.5"
            >
              Notes (Optional)
            </label>
            <textarea
              id="supplier-notes-input"
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              maxLength={SCHEMA_LIMITS.SUPPLIER_NOTES_MAX}
              placeholder="Minimum order thresholds, delivery days, warehouse instructions..."
              className="w-full px-3.5 py-2 rounded-lg glass-inset border text-sm text-[#F1F5F9] focus:outline-none focus:border-amber-500 resize-none"
            />
          </div>

          {supplier && (
            <label className="flex items-center gap-2 text-xs text-[#CBD5E1] cursor-pointer pt-1">
              <input
                type="checkbox"
                checked={active}
                onChange={(e) => setActive(e.target.checked)}
                className="accent-amber-500"
              />
              Active supplier (shown in PO and catalog selectors)
            </label>
          )}
        </div>

        <div className="px-6 py-4 border-t border-white/10 glass-inset flex justify-end gap-3">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg glass-surface border text-xs font-medium text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer whitespace-nowrap"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="px-5 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-semibold text-xs cursor-pointer whitespace-nowrap"
          >
            {saving ? 'Saving...' : supplier ? 'Save Supplier' : 'Create Supplier'}
          </button>
        </div>
      </form>
    </div>
  );
}
