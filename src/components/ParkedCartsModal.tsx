import { useState } from 'react';
import { Clock, Play, Trash2, Users, X } from 'lucide-react';
import { ParkedCart, Store } from '../types/pos';
import { computeTicketTotals, formatCents, formatTimestamp } from '../lib/format';

interface ParkedCartsModalProps {
  store: Store;
  parkedCarts: ParkedCart[];
  isOnline: boolean;
  onResume: (cart: ParkedCart) => Promise<void>;
  onDiscard: (cartId: string) => Promise<void>;
  onClose: () => void;
}

export function ParkedCartsModal({
  store,
  parkedCarts,
  isOnline,
  onResume,
  onDiscard,
  onClose,
}: ParkedCartsModalProps) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleResume = async (cart: ParkedCart) => {
    setBusyId(cart.id);
    setError(null);
    try {
      await onResume(cart);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to resume held ticket.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDiscard = async (cartId: string) => {
    setBusyId(cartId);
    setError(null);
    try {
      await onDiscard(cartId);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to discard held ticket.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 glass-backdrop flex items-center justify-center p-4 overflow-y-auto">
      <div className="w-full max-w-lg glass-modal border rounded-xl overflow-hidden my-auto">
        <div className="px-6 py-4 border-b border-white/10 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Clock className="w-4 h-4 text-amber-400" />
            <div>
              <h2 className="text-base font-semibold text-[#F1F5F9]">Parked Open Tickets</h2>
              <p className="text-xs text-[#94A3B8]">
                Resume a held sale or clear tickets that are no longer needed.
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

          {!isOnline && (
            <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/30 text-xs text-amber-300">
              Offline mode: parked tickets will finish syncing across registers once reconnected.
            </div>
          )}

          <div className="max-h-80 overflow-y-auto space-y-2.5">
            {parkedCarts.length === 0 ? (
              <div className="py-10 px-4 rounded-xl glass-inset border text-center space-y-1">
                <p className="text-xs font-medium text-[#94A3B8]">No parked tickets</p>
                <p className="text-[11px] text-[#64748B]">
                  Use the Park button on an active Register ticket to put a customer&apos;s order on hold.
                </p>
              </div>
            ) : (
              parkedCarts.map((cart) => {
                const unitCount = cart.items.reduce((s, i) => s + i.qty, 0);
                const estTotals = computeTicketTotals({
                  items: cart.items,
                  discountType: cart.discountType,
                  discountValue: cart.discountValue,
                  taxRatePercent: store.taxRatePercent,
                  taxExempt: cart.taxExempt,
                  tipCents: 0,
                });
                const isBusy = busyId === cart.id;

                return (
                  <div
                    key={cart.id}
                    className="p-4 rounded-xl glass-inset border flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-sm font-semibold text-[#F1F5F9] truncate">
                          {cart.label}
                        </p>
                        {cart.customerName && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-medium text-sage-400">
                            <Users className="w-3 h-3" />
                            {cart.customerName}
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-[#94A3B8] truncate">
                        {cart.items.map((i) => `${i.qty}× ${i.name}`).join(', ')}
                      </p>
                      <p className="text-[11px] text-[#64748B]">
                        {unitCount} {unitCount === 1 ? 'item' : 'items'} · {cart.cashierName} ·{' '}
                        {formatTimestamp(cart.createdAt)}
                      </p>
                    </div>

                    <div className="flex sm:flex-col items-center sm:items-end justify-between gap-2 shrink-0">
                      <span className="text-sm font-mono font-semibold tabular-nums text-amber-400">
                        {formatCents(estTotals.totalCents, store.currencySymbol)}
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleDiscard(cart.id)}
                          className="p-1.5 rounded-lg glass-surface border text-[#94A3B8] hover:text-red-400 hover:border-red-500/40 disabled:opacity-40 cursor-pointer"
                          title="Discard parked ticket"
                          aria-label="Discard parked ticket"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleResume(cart)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-slate-950 font-semibold text-xs cursor-pointer whitespace-nowrap"
                        >
                          <Play className="w-3 h-3" />
                          {isBusy ? 'Loading...' : 'Resume'}
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>

        <div className="px-6 py-3.5 border-t border-white/10 glass-inset flex justify-end">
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
