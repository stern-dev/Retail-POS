import React, { useMemo, useState } from 'react';
import { Minus, Plus, RotateCcw, X } from 'lucide-react';
import { Order, SCHEMA_LIMITS, Shift, Store } from '../types/pos';
import { formatCents, formatTimestamp } from '../lib/format';
import { computePartialRefundBreakdown } from '../lib/posMath';
import { processPartialRefundTransaction } from '../services/posService';

interface PartialRefundModalProps {
  store: Store;
  order: Order;
  activeShift: Shift | null;
  staffUid: string;
  staffName: string;
  onClose: () => void;
  onCompleted?: () => void;
}

export function PartialRefundModal({
  store,
  order,
  activeShift,
  staffUid,
  staffName,
  onClose,
  onCompleted,
}: PartialRefundModalProps) {
  const [returnQtyByIndex, setReturnQtyByIndex] = useState<Record<number, number>>({});
  const [reason, setReason] = useState('Customer return');
  const [restockInventory, setRestockInventory] = useState(true);
  const [includeTip, setIncludeTip] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const breakdown = useMemo(
    () =>
      computePartialRefundBreakdown({
        order,
        returnQtyByIndex,
        includeTip,
      }),
    [order, returnQtyByIndex, includeTip],
  );

  const handleSelectAllRemaining = () => {
    const next: Record<number, number> = {};
    order.items.forEach((item, idx) => {
      const remaining = Math.max(0, item.qty - (item.returnedQty ?? 0));
      if (remaining > 0) next[idx] = remaining;
    });
    setReturnQtyByIndex(next);
  };

  const handleClearSelection = () => {
    setReturnQtyByIndex({});
    setIncludeTip(false);
  };

  const adjustItemQty = (idx: number, delta: number, maxQty: number) => {
    setReturnQtyByIndex((prev) => {
      const current = prev[idx] ?? 0;
      const nextVal = Math.min(maxQty, Math.max(0, current + delta));
      return { ...prev, [idx]: nextVal };
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (breakdown.selectedCount === 0) return;
    setSubmitting(true);
    setError(null);
    try {
      await processPartialRefundTransaction(store.id, order.id, activeShift?.id || null, {
        staffUid,
        staffName,
        returnQtyByIndex,
        reason,
        restockInventory,
        includeTip,
      });
      onCompleted?.();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to process return.');
    } finally {
      setSubmitting(false);
    }
  };

  const priorEvents = order.refundEvents ?? [];

  return (
    <div className="fixed inset-0 z-50 glass-backdrop flex items-center justify-center p-4 overflow-y-auto">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-xl glass-modal border rounded-xl overflow-hidden my-auto"
      >
        <div className="px-6 py-4 border-b border-white/10 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <RotateCcw className="w-4 h-4 text-terracotta-400" />
            <div>
              <h2 className="text-base font-semibold text-[#F1F5F9]">
                Return / Refund · {order.receiptNumber}
              </h2>
              <p className="text-xs text-[#94A3B8]">
                {formatTimestamp(order.createdAt)} · Paid via {order.paymentMethod.toUpperCase()}
                {order.customerName ? ` · ${order.customerName}` : ''}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer"
            aria-label="Close"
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

          {/* Item Selection */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-[#94A3B8]">
                Select Items &amp; Quantities to Return
              </span>
              <div className="flex items-center gap-2 text-xs">
                <button
                  type="button"
                  onClick={handleSelectAllRemaining}
                  className="text-amber-400 hover:text-amber-300 font-medium cursor-pointer"
                >
                  Select All Remaining
                </button>
                {breakdown.selectedCount > 0 && (
                  <button
                    type="button"
                    onClick={handleClearSelection}
                    className="text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer"
                  >
                    Clear
                  </button>
                )}
              </div>
            </div>

            <div className="rounded-xl glass-inset border divide-y divide-white/[0.08]">
              {order.items.map((item, idx) => {
                const alreadyReturned = Math.max(0, item.returnedQty ?? 0);
                const remaining = Math.max(0, item.qty - alreadyReturned);
                const selectedQty = returnQtyByIndex[idx] ?? 0;

                return (
                  <div
                    key={`${item.productId}_${idx}`}
                    className="p-3.5 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-[#F1F5F9] truncate">{item.name}</p>
                      <p className="text-xs text-[#94A3B8] font-mono tabular-nums">
                        {formatCents(item.unitPriceCents, store.currencySymbol)} each · Sold {item.qty}
                        {alreadyReturned > 0 && (
                          <span className="text-terracotta-300">
                            {' '}
                            ({alreadyReturned} already returned)
                          </span>
                        )}
                      </p>
                    </div>

                    {remaining === 0 ? (
                      <span className="text-xs text-[#64748B] font-medium shrink-0">
                        Fully Returned
                      </span>
                    ) : (
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => adjustItemQty(idx, -1, remaining)}
                          disabled={selectedQty === 0}
                          className="w-7 h-7 rounded bg-[#171B23] border border-[#242936] disabled:opacity-35 flex items-center justify-center text-[#CBD5E1] cursor-pointer"
                          aria-label={`Decrease return quantity for ${item.name}`}
                        >
                          <Minus className="w-3 h-3" />
                        </button>
                        <span className="w-10 text-center text-xs font-mono tabular-nums text-[#F1F5F9]">
                          {selectedQty} / {remaining}
                        </span>
                        <button
                          type="button"
                          onClick={() => adjustItemQty(idx, 1, remaining)}
                          disabled={selectedQty >= remaining}
                          className="w-7 h-7 rounded bg-[#171B23] border border-[#242936] disabled:opacity-35 flex items-center justify-center text-[#CBD5E1] cursor-pointer"
                          aria-label={`Increase return quantity for ${item.name}`}
                        >
                          <Plus className="w-3 h-3" />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Options */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-[#94A3B8] mb-1">
                Return Reason
              </label>
              <input
                type="text"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                maxLength={SCHEMA_LIMITS.REFUND_REASON_MAX}
                placeholder="Wrong size, damaged, customer return..."
                className="w-full px-3 py-2 rounded-lg glass-inset border text-xs text-[#F1F5F9] focus:outline-none focus:border-terracotta-500"
              />
            </div>

            <div className="flex flex-col justify-end gap-2 pb-1">
              <label className="inline-flex items-center gap-2 text-xs text-[#CBD5E1] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={restockInventory}
                  onChange={(e) => setRestockInventory(e.target.checked)}
                  className="accent-sage-500 w-4 h-4 rounded"
                />
                Restock returned items to inventory
              </label>
              {breakdown.isFullRemainingReturn && order.tipCents > 0 && (
                <label className="inline-flex items-center gap-2 text-xs text-[#CBD5E1] cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={includeTip}
                    onChange={(e) => setIncludeTip(e.target.checked)}
                    className="accent-amber-500 w-4 h-4 rounded"
                  />
                  Include tip ({formatCents(order.tipCents, store.currencySymbol)})
                </label>
              )}
            </div>
          </div>

          {/* Live Breakdown */}
          <div className="p-4 rounded-xl glass-inset border space-y-2 text-xs">
            <div className="flex justify-between text-[#94A3B8]">
              <span>Returned Items Subtotal</span>
              <span className="font-mono tabular-nums text-[#F1F5F9]">
                {formatCents(breakdown.grossItemsCents, store.currencySymbol)}
              </span>
            </div>
            {breakdown.discountShareCents > 0 && (
              <div className="flex justify-between text-sage-400">
                <span>Prorated Discount Adjustment</span>
                <span className="font-mono tabular-nums">
                  -{formatCents(breakdown.discountShareCents, store.currencySymbol)}
                </span>
              </div>
            )}
            {breakdown.taxRefundCents > 0 && (
              <div className="flex justify-between text-[#94A3B8]">
                <span>Prorated Tax Refund</span>
                <span className="font-mono tabular-nums text-[#F1F5F9]">
                  {formatCents(breakdown.taxRefundCents, store.currencySymbol)}
                </span>
              </div>
            )}
            {breakdown.tipRefundCents > 0 && (
              <div className="flex justify-between text-[#94A3B8]">
                <span>Tip Refund</span>
                <span className="font-mono tabular-nums text-[#F1F5F9]">
                  {formatCents(breakdown.tipRefundCents, store.currencySymbol)}
                </span>
              </div>
            )}
            <div className="flex justify-between pt-2 border-t border-white/10 text-sm font-semibold text-[#F1F5F9]">
              <span>Total Refund</span>
              <span className="font-mono tabular-nums text-terracotta-300">
                {formatCents(breakdown.totalRefundCents, store.currencySymbol)}
              </span>
            </div>
            {breakdown.totalRefundCents > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] text-[#94A3B8]">
                <span>
                  Tender Split:{' '}
                  {breakdown.refundCardCents > 0 &&
                    `${formatCents(breakdown.refundCardCents, store.currencySymbol)} Card`}
                  {breakdown.refundCardCents > 0 && breakdown.refundCashCents > 0 && ' · '}
                  {breakdown.refundCashCents > 0 &&
                    `${formatCents(breakdown.refundCashCents, store.currencySymbol)} Cash Drawer`}
                </span>
                {breakdown.pointsClawedBack > 0 && (
                  <span className="text-amber-400 font-mono">
                    Loyalty Clawback: -{breakdown.pointsClawedBack} pts
                  </span>
                )}
              </div>
            )}
          </div>

          {priorEvents.length > 0 && (
            <div className="p-3 rounded-lg glass-surface border space-y-1.5 text-[11px] text-[#94A3B8]">
              <p className="font-semibold text-[#CBD5E1]">Prior Return Events</p>
              {priorEvents.map((evt) => (
                <div key={evt.id} className="flex items-center justify-between gap-2">
                  <span className="truncate">
                    {evt.items.map((i) => `${i.qty}× ${i.name}`).join(', ')} ({evt.reason})
                  </span>
                  <span className="font-mono text-terracotta-300 shrink-0">
                    -{formatCents(evt.refundedCents, store.currencySymbol)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="px-6 py-4 border-t border-white/10 glass-inset flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg glass-surface border text-xs font-medium text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting || breakdown.selectedCount === 0}
            className="px-5 py-2 rounded-lg bg-terracotta-500 hover:bg-terracotta-400 disabled:opacity-40 text-slate-950 font-semibold text-xs cursor-pointer whitespace-nowrap"
          >
            {submitting
              ? 'Processing...'
              : breakdown.isFullRemainingReturn
                ? `Refund ${formatCents(breakdown.totalRefundCents, store.currencySymbol)}`
                : `Refund Selected (${formatCents(breakdown.totalRefundCents, store.currencySymbol)})`}
          </button>
        </div>
      </form>
    </div>
  );
}
