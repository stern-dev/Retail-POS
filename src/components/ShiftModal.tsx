import React, { useEffect, useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, Wallet, X } from 'lucide-react';
import { collection, limit, onSnapshot, orderBy, query } from 'firebase/firestore';
import { db } from '../lib/firebase';
import { CashEventType, SCHEMA_LIMITS, Shift, ShiftCashEvent, Store } from '../types/pos';
import { formatCents, formatTimestamp, parseCurrencyInputToCents } from '../lib/format';
import { closeShift, openShift, recordShiftCashEvent } from '../services/posService';

interface ShiftModalProps {
  store: Store;
  activeShift: Shift | null;
  cashierUid: string;
  cashierName: string;
  isOnline: boolean;
  onClose: () => void;
}

export function ShiftModal({
  store,
  activeShift,
  cashierUid,
  cashierName,
  isOnline,
  onClose,
}: ShiftModalProps) {
  const [openingInput, setOpeningInput] = useState('200.00');
  const [countedInput, setCountedInput] = useState(
    activeShift ? (activeShift.expectedCashCents / 100).toFixed(2) : '0.00',
  );
  const [notes, setNotes] = useState(activeShift?.notes || '');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [cashEvents, setCashEvents] = useState<ShiftCashEvent[]>([]);
  const [showCashDropForm, setShowCashDropForm] = useState(false);
  const [dropType, setDropType] = useState<CashEventType>('paid_out');
  const [dropAmountRaw, setDropAmountRaw] = useState('');
  const [dropReason, setDropReason] = useState('');
  const [dropSubmitting, setDropSubmitting] = useState(false);
  const [dropError, setDropError] = useState<string | null>(null);

  useEffect(() => {
    if (!activeShift) {
      setCashEvents([]);
      return;
    }

    const q = query(
      collection(db, 'stores', store.id, 'shifts', activeShift.id, 'cashEvents'),
      orderBy('createdAt', 'desc'),
      limit(50),
    );
    const unsub = onSnapshot(
      q,
      (snap) => {
        setCashEvents(
          snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ShiftCashEvent, 'id'>) })),
        );
      },
      () => {
        setCashEvents([]);
      },
    );
    return unsub;
  }, [store.id, activeShift?.id]);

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

  const handleRecordCashEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeShift) return;
    const amountCents = parseCurrencyInputToCents(dropAmountRaw);
    if (amountCents <= 0) {
      setDropError('Enter an amount greater than 0.00.');
      return;
    }
    setDropSubmitting(true);
    setDropError(null);
    try {
      await recordShiftCashEvent(store.id, activeShift.id, {
        type: dropType,
        amountCents,
        reason: dropReason,
        staffUid: cashierUid,
        staffName: cashierName,
      });
      const expectedAfter =
        dropType === 'paid_in'
          ? activeShift.expectedCashCents + amountCents
          : Math.max(0, activeShift.expectedCashCents - amountCents);
      setCountedInput((expectedAfter / 100).toFixed(2));
      setDropAmountRaw('');
      setDropReason('');
      setShowCashDropForm(false);
    } catch (err) {
      setDropError(err instanceof Error ? err.message : 'Unable to log drawer adjustment.');
    } finally {
      setDropSubmitting(false);
    }
  };

  const paidInCents = activeShift?.paidInCents ?? 0;
  const paidOutCents = activeShift?.paidOutCents ?? 0;
  const cashRefundedCents = activeShift?.cashRefundedCents ?? 0;

  return (
    <div className="fixed inset-0 z-50 glass-backdrop flex items-center justify-center p-4 overflow-y-auto">
      {!activeShift ? (
        <form
          onSubmit={handleOpenShift}
          className="w-full max-w-md glass-modal border rounded-xl overflow-hidden my-auto"
        >
          <div className="px-6 py-4 border-b border-white/10 flex items-center justify-between">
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
                className="w-full px-3.5 py-2.5 rounded-lg glass-inset border text-base font-mono tabular-nums text-[#F1F5F9] focus:outline-none focus:border-amber-500"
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
                maxLength={SCHEMA_LIMITS.SHIFT_NOTES_MAX}
                placeholder="Morning counter, Register 1..."
                className="w-full px-3.5 py-2 rounded-lg glass-inset border text-sm text-[#F1F5F9] focus:outline-none focus:border-amber-500"
              />
            </div>
          </div>

          <div className="px-6 py-4 border-t border-white/10 glass-inset flex justify-end gap-3">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg glass-surface border text-xs font-medium text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer"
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
        <div className="w-full max-w-lg glass-modal border rounded-xl overflow-hidden my-auto">
          <div className="px-6 py-4 border-b border-white/10 flex items-center justify-between">
            <div>
              <h2 className="text-base font-semibold text-[#F1F5F9]">Shift Drawer &amp; Closeout</h2>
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

          <div className="p-6 space-y-4 max-h-[75vh] overflow-y-auto">
            {error && (
              <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-xs text-red-300">
                {error}
              </div>
            )}

            {/* Cash Summary */}
            <div className="p-4 rounded-lg glass-inset border space-y-2 text-xs">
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
              {paidInCents > 0 && (
                <div className="flex justify-between text-sage-400">
                  <span>Paid In (Float Added)</span>
                  <span className="font-mono tabular-nums">
                    +{formatCents(paidInCents, store.currencySymbol)}
                  </span>
                </div>
              )}
              {paidOutCents > 0 && (
                <div className="flex justify-between text-terracotta-300">
                  <span>Paid Out / Safe Drops</span>
                  <span className="font-mono tabular-nums">
                    -{formatCents(paidOutCents, store.currencySymbol)}
                  </span>
                </div>
              )}
              {(activeShift.refundedCents > 0 || cashRefundedCents > 0) && (
                <div className="flex justify-between text-red-400">
                  <span>
                    Refunds {cashRefundedCents > 0 ? '(Cash from Drawer)' : '(Total)'}
                  </span>
                  <span className="font-mono tabular-nums">
                    -{formatCents(cashRefundedCents > 0 ? cashRefundedCents : activeShift.refundedCents, store.currencySymbol)}
                  </span>
                </div>
              )}
              <div className="flex justify-between pt-2 border-t border-white/10 font-semibold text-[#F1F5F9]">
                <span>Expected Drawer Cash</span>
                <span className="font-mono tabular-nums">
                  {formatCents(activeShift.expectedCashCents, store.currencySymbol)}
                </span>
              </div>
            </div>

            {/* Mid-Shift Paid-In / Paid-Out Section */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#CBD5E1]">
                  <Wallet className="w-3.5 h-3.5 text-amber-400" />
                  Mid-Shift Cash Drops &amp; Paid-In
                </span>
                <button
                  type="button"
                  disabled={!isOnline}
                  onClick={() => {
                    setDropError(null);
                    setShowCashDropForm((v) => !v);
                  }}
                  className="px-3 py-1.5 rounded-lg glass-surface border text-xs font-medium text-amber-300 hover:border-amber-500/50 disabled:opacity-40 cursor-pointer"
                >
                  {showCashDropForm ? 'Hide Form' : '+ Log Paid-In / Drop'}
                </button>
              </div>

              {showCashDropForm && (
                <form
                  onSubmit={handleRecordCashEvent}
                  className="p-3.5 rounded-xl glass-inset border space-y-3"
                >
                  {dropError && (
                    <div className="p-2.5 rounded-lg bg-red-500/10 border border-red-500/30 text-xs text-red-300">
                      {dropError}
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setDropType('paid_out')}
                      className={`py-2 px-3 rounded-lg border text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                        dropType === 'paid_out'
                          ? 'bg-terracotta-500/15 border-terracotta-500 text-terracotta-300'
                          : 'bg-[#090B0E]/70 border-white/10 text-[#94A3B8]'
                      }`}
                    >
                      <ArrowUpRight className="w-3.5 h-3.5" />
                      Paid Out / Drop
                    </button>
                    <button
                      type="button"
                      onClick={() => setDropType('paid_in')}
                      className={`py-2 px-3 rounded-lg border text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                        dropType === 'paid_in'
                          ? 'bg-sage-500/15 border-sage-500 text-sage-300'
                          : 'bg-[#090B0E]/70 border-white/10 text-[#94A3B8]'
                      }`}
                    >
                      <ArrowDownLeft className="w-3.5 h-3.5" />
                      Paid In / Float
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <div>
                      <label className="block text-[11px] text-[#94A3B8] mb-1">
                        Amount ({store.currencySymbol})
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        min="0.01"
                        required
                        value={dropAmountRaw}
                        onChange={(e) => setDropAmountRaw(e.target.value)}
                        placeholder="50.00"
                        className="w-full px-3 py-1.5 rounded-lg bg-[#090B0E]/80 border border-white/10 text-xs font-mono tabular-nums text-[#F1F5F9] focus:outline-none focus:border-amber-500"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-[11px] text-[#94A3B8] mb-1">
                        Reason / Memo *
                      </label>
                      <input
                        type="text"
                        required
                        value={dropReason}
                        onChange={(e) => setDropReason(e.target.value)}
                        maxLength={SCHEMA_LIMITS.CASH_EVENT_REASON_MAX}
                        placeholder={
                          dropType === 'paid_out'
                            ? 'Safe drop, courier COD, petty cash...'
                            : 'Added change bills to drawer...'
                        }
                        className="w-full px-3 py-1.5 rounded-lg bg-[#090B0E]/80 border border-white/10 text-xs text-[#F1F5F9] focus:outline-none focus:border-amber-500"
                      />
                    </div>
                  </div>

                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={dropSubmitting || !dropReason.trim()}
                      className="px-4 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-slate-950 font-semibold text-xs cursor-pointer"
                    >
                      {dropSubmitting
                        ? 'Recording...'
                        : dropType === 'paid_out'
                          ? 'Record Paid-Out'
                          : 'Record Paid-In'}
                    </button>
                  </div>
                </form>
              )}

              {cashEvents.length > 0 && (
                <div className="rounded-lg glass-inset border divide-y divide-white/[0.08] max-h-36 overflow-y-auto">
                  {cashEvents.map((evt) => (
                    <div
                      key={evt.id}
                      className="px-3.5 py-2 flex items-center justify-between gap-2 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="text-[#F1F5F9] truncate">{evt.reason}</p>
                        <p className="text-[11px] text-[#64748B]">
                          {evt.staffName} · {formatTimestamp(evt.createdAt)}
                        </p>
                      </div>
                      <span
                        className={`font-mono font-medium tabular-nums shrink-0 ${
                          evt.type === 'paid_in' ? 'text-sage-400' : 'text-terracotta-300'
                        }`}
                      >
                        {evt.type === 'paid_in' ? '+' : '-'}
                        {formatCents(evt.amountCents, store.currencySymbol)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Closeout Form */}
            <form id="close-shift-form" onSubmit={handleCloseShift} className="space-y-3 pt-2 border-t border-white/10">
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs font-medium text-[#94A3B8]">
                    Counted Drawer Cash ({store.currencySymbol})
                  </label>
                  <button
                    type="button"
                    onClick={() => setCountedInput((activeShift.expectedCashCents / 100).toFixed(2))}
                    className="text-[11px] text-amber-400 hover:text-amber-300 cursor-pointer"
                  >
                    Match Expected
                  </button>
                </div>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={countedInput}
                  onChange={(e) => setCountedInput(e.target.value)}
                  required
                  className="w-full px-3.5 py-2.5 rounded-lg glass-inset border text-base font-mono tabular-nums text-[#F1F5F9] focus:outline-none focus:border-amber-500"
                />
              </div>

              <div className="flex items-center justify-between p-3 rounded-lg glass-surface border text-xs">
                <span className="text-[#94A3B8]">Drawer Variance</span>
                <span
                  className={`font-mono font-semibold tabular-nums ${
                    varianceCents === 0
                      ? 'text-sage-400'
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
                  maxLength={SCHEMA_LIMITS.SHIFT_NOTES_MAX}
                  placeholder="Safe drop or drawer notes..."
                  className="w-full px-3.5 py-2 rounded-lg glass-inset border text-sm text-[#F1F5F9] focus:outline-none focus:border-amber-500"
                />
              </div>
            </form>
          </div>

          <div className="px-6 py-4 border-t border-white/10 glass-inset flex justify-end gap-3">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 rounded-lg glass-surface border text-xs font-medium text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer"
            >
              Keep Open
            </button>
            <button
              type="submit"
              form="close-shift-form"
              disabled={submitting}
              className="px-5 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs cursor-pointer whitespace-nowrap"
            >
              {submitting ? 'Closing...' : 'Close Shift'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
