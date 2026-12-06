import React, { useState } from 'react';
import { X } from 'lucide-react';
import { Shift, Store } from '../types/pos';
import { formatCents, formatTimestamp, parseCurrencyInputToCents } from '../lib/format';
import { closeShift, openShift } from '../services/posService';

interface ShiftModalProps {
  store: Store;
  activeShift: Shift | null;
  cashierUid: string;
  cashierName: string;
  onClose: () => void;
}

export function ShiftModal({
  store,
  activeShift,
  cashierUid,
  cashierName,
  onClose,
}: ShiftModalProps) {
  const [openingInput, setOpeningInput] = useState('200.00');
  const [countedInput, setCountedInput] = useState(
    activeShift ? (activeShift.expectedCashCents / 100).toFixed(2) : '0.00',
  );
  const [notes, setNotes] = useState(activeShift?.notes || '');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const countedCents = parseCurrencyInputToCents(countedInput);
  const varianceCents = activeShift ? countedCents - activeShift.expectedCashCents : 0;

  const handleOpenShift = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      await openShift(
        store.id,
        cashierUid,
        cashierName,
        parseCurrencyInputToCents(openingInput),
        notes,
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to open shift.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCloseShift = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeShift) return;
    setSubmitting(true);
    setError(null);
    try {
      await closeShift(
        store.id,
        activeShift.id,
        countedCents,
        activeShift.expectedCashCents,
        notes,
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to close shift.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
      {!activeShift ? (
        <form
          onSubmit={handleOpenShift}
          className="w-full max-w-md bg-[#11141A] border border-[#242936] rounded-xl overflow-hidden"
        >
          <div className="px-6 py-4 border-b border-[#242936] flex items-center justify-between">
            <h2 className="text-base font-semibold text-[#F1F5F9]">Open Register Shift</h2>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-lg text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer"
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

            <div>
              <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">
                Opening Drawer Float ({store.currencySymbol})
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                value={openingInput}
                onChange={(e) => setOpeningInput(e.target.value)}
                required
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#090B0E] border border-[#242936] text-base font-mono tabular-nums text-[#F1F5F9] focus:outline-none focus:border-amber-500"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">
                Shift Notes (Optional)
              </label>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                maxLength={300}
                placeholder="Morning counter, Register 1..."
                className="w-full px-3.5 py-2 rounded-lg bg-[#090B0E] border border-[#242936] text-sm text-[#F1F5F9] focus:outline-none focus:border-amber-500"
              />
            </div>
          </div>

          <div className="px-6 py-4 border-t border-[#242936] bg-[#0D1015] flex justify-end gap-3">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg border border-[#242936] text-xs font-medium text-[#94A3B8] cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-5 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs cursor-pointer whitespace-nowrap"
            >
              {submitting ? 'Opening...' : 'Open Shift'}
            </button>
          </div>
        </form>
      ) : (
        <form
          onSubmit={handleCloseShift}
          className="w-full max-w-md bg-[#11141A] border border-[#242936] rounded-xl overflow-hidden"
        >
          <div className="px-6 py-4 border-b border-[#242936] flex items-center justify-between">
            <div>
              <h2 className="text-base font-semibold text-[#F1F5F9]">Close & Reconcile Shift</h2>
              <p className="text-xs text-[#94A3B8]">
                Opened {formatTimestamp(activeShift.openedAt)} · {activeShift.cashierName}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-lg text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer"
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

            <div className="p-4 rounded-lg bg-[#0D1015] border border-[#242936] space-y-2 text-xs">
              <div className="flex justify-between text-[#94A3B8]">
                <span>Opening Float</span>
                <span className="font-mono tabular-nums text-[#F1F5F9]">
                  {formatCents(activeShift.openingCashCents, store.currencySymbol)}
                </span>
              </div>
              <div className="flex justify-between text-[#94A3B8]">
                <span>Cash Sales</span>
                <span className="font-mono tabular-nums text-[#F1F5F9]">
                  {formatCents(activeShift.cashSalesCents, store.currencySymbol)}
                </span>
              </div>
              <div className="flex justify-between text-[#94A3B8]">
                <span>Card Sales</span>
                <span className="font-mono tabular-nums text-[#F1F5F9]">
                  {formatCents(activeShift.cardSalesCents, store.currencySymbol)}
                </span>
              </div>
              {activeShift.refundedCents > 0 && (
                <div className="flex justify-between text-red-400">
                  <span>Refunds</span>
                  <span className="font-mono tabular-nums">
                    -{formatCents(activeShift.refundedCents, store.currencySymbol)}
                  </span>
                </div>
              )}
              <div className="flex justify-between pt-2 border-t border-[#242936] font-semibold text-[#F1F5F9]">
                <span>Expected Drawer Cash</span>
                <span className="font-mono tabular-nums">
                  {formatCents(activeShift.expectedCashCents, store.currencySymbol)}
                </span>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">
                Counted Drawer Cash ({store.currencySymbol})
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                value={countedInput}
                onChange={(e) => setCountedInput(e.target.value)}
                required
                className="w-full px-3.5 py-2.5 rounded-lg bg-[#090B0E] border border-[#242936] text-base font-mono tabular-nums text-[#F1F5F9] focus:outline-none focus:border-amber-500"
              />
            </div>

            <div className="flex items-center justify-between p-3 rounded-lg bg-[#171B23] border border-[#242936] text-xs">
              <span className="text-[#94A3B8]">Drawer Variance</span>
              <span
                className={`font-mono font-semibold tabular-nums ${
                  varianceCents === 0
                    ? 'text-emerald-400'
                    : varianceCents > 0
                      ? 'text-amber-400'
                      : 'text-red-400'
                }`}
              >
                {varianceCents === 0
                  ? 'Balanced (0.00)'
                  : `${varianceCents > 0 ? 'Over ' : 'Short '}${formatCents(Math.abs(varianceCents), store.currencySymbol)}`}
              </span>
            </div>

            <div>
              <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">
                Closing Notes
              </label>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                maxLength={300}
                placeholder="Safe drop or drawer notes..."
                className="w-full px-3.5 py-2 rounded-lg bg-[#090B0E] border border-[#242936] text-sm text-[#F1F5F9] focus:outline-none focus:border-amber-500"
              />
            </div>
          </div>

          <div className="px-6 py-4 border-t border-[#242936] bg-[#0D1015] flex justify-end gap-3">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg border border-[#242936] text-xs font-medium text-[#94A3B8] cursor-pointer"
            >
              Keep Open
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-5 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs cursor-pointer whitespace-nowrap"
            >
              {submitting ? 'Closing...' : 'Close Shift'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
