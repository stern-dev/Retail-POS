import React, { useMemo, useState } from 'react';
import { Banknote, CreditCard, Split, X } from 'lucide-react';
import { PaymentMethod } from '../types/pos';
import { formatCents, parseCurrencyInputToCents } from '../lib/format';

interface CheckoutModalProps {
  totalCents: number;
  currencySymbol: string;
  submitting: boolean;
  error: string | null;
  onClose: () => void;
  onConfirmPayment: (params: {
    paymentMethod: PaymentMethod;
    cashTenderedCents: number;
    cardPaidCents: number;
    changeDueCents: number;
  }) => void;
}

export function CheckoutModal({
  totalCents,
  currencySymbol,
  submitting,
  error,
  onClose,
  onConfirmPayment,
}: CheckoutModalProps) {
  const [method, setMethod] = useState<PaymentMethod>('card');
  const [cashInput, setCashInput] = useState<string>((totalCents / 100).toFixed(2));
  const [splitCashInput, setSplitCashInput] = useState<string>(
    Math.floor(totalCents / 200).toFixed(2),
  );

  const cashTenderedCents = useMemo(() => parseCurrencyInputToCents(cashInput), [cashInput]);
  const splitCashCents = useMemo(() => parseCurrencyInputToCents(splitCashInput), [splitCashInput]);

  const changeDueCents = useMemo(() => {
    if (method !== 'cash') return 0;
    return Math.max(0, cashTenderedCents - totalCents);
  }, [method, cashTenderedCents, totalCents]);

  const splitCardCents = useMemo(() => {
    return Math.max(0, totalCents - splitCashCents);
  }, [totalCents, splitCashCents]);

  const isValid = useMemo(() => {
    if (method === 'card') return true;
    if (method === 'cash') return cashTenderedCents >= totalCents;
    return splitCashCents > 0 && splitCashCents < totalCents;
  }, [method, cashTenderedCents, totalCents, splitCashCents]);

  const quickBillAmounts = useMemo(() => {
    const bills = [1000, 2000, 5000, 10000, 20000];
    const candidates = bills.filter((b) => b >= totalCents);
    return candidates.slice(0, 3);
  }, [totalCents]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isValid || submitting) return;

    if (method === 'card') {
      onConfirmPayment({
        paymentMethod: 'card',
        cashTenderedCents: 0,
        cardPaidCents: totalCents,
        changeDueCents: 0,
      });
    } else if (method === 'cash') {
      onConfirmPayment({
        paymentMethod: 'cash',
        cashTenderedCents,
        cardPaidCents: 0,
        changeDueCents,
      });
    } else {
      onConfirmPayment({
        paymentMethod: 'split',
        cashTenderedCents: splitCashCents,
        cardPaidCents: splitCardCents,
        changeDueCents: 0,
      });
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-md bg-[#11141A] border border-[#242936] rounded-xl overflow-hidden"
      >
        <div className="px-6 py-4 border-b border-[#242936] flex items-center justify-between">
          <div>
            <p className="text-xs text-[#94A3B8]">Amount Due</p>
            <p className="text-2xl font-mono font-semibold tabular-nums text-[#F1F5F9]">
              {formatCents(totalCents, currencySymbol)}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-[#171B23] cursor-pointer"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-5">
          {error && (
            <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-xs text-red-300">
              {error}
            </div>
          )}

          {/* Tender Method Selector */}
          <div className="grid grid-cols-3 gap-2 p-1 rounded-lg bg-[#090B0E] border border-[#242936]">
            <button
              type="button"
              onClick={() => setMethod('card')}
              className={`flex items-center justify-center gap-1.5 py-2.5 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                method === 'card'
                  ? 'bg-amber-500 text-slate-950 font-semibold'
                  : 'text-[#94A3B8] hover:text-[#F1F5F9]'
              }`}
            >
              <CreditCard className="w-3.5 h-3.5" />
              Card
            </button>
            <button
              type="button"
              onClick={() => setMethod('cash')}
              className={`flex items-center justify-center gap-1.5 py-2.5 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                method === 'cash'
                  ? 'bg-amber-500 text-slate-950 font-semibold'
                  : 'text-[#94A3B8] hover:text-[#F1F5F9]'
              }`}
            >
              <Banknote className="w-3.5 h-3.5" />
              Cash
            </button>
            <button
              type="button"
              onClick={() => setMethod('split')}
              className={`flex items-center justify-center gap-1.5 py-2.5 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                method === 'split'
                  ? 'bg-amber-500 text-slate-950 font-semibold'
                  : 'text-[#94A3B8] hover:text-[#F1F5F9]'
              }`}
            >
              <Split className="w-3.5 h-3.5" />
              Split
            </button>
          </div>

          {method === 'card' && (
            <div className="p-4 rounded-lg bg-[#171B23] border border-[#242936] space-y-1">
              <p className="text-sm font-medium text-[#F1F5F9]">Card Terminal Payment</p>
              <p className="text-xs text-[#94A3B8]">
                Present or tap customer card for{' '}
                <span className="font-mono tabular-nums text-[#F1F5F9]">
                  {formatCents(totalCents, currencySymbol)}
                </span>
                , then confirm sale below.
              </p>
            </div>
          )}

          {method === 'cash' && (
            <div className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">
                  Cash Tendered ({currencySymbol})
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={cashInput}
                  onChange={(e) => setCashInput(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-lg bg-[#090B0E] border border-[#242936] text-base font-mono tabular-nums text-[#F1F5F9] focus:outline-none focus:border-amber-500"
                />
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setCashInput((totalCents / 100).toFixed(2))}
                  className="px-3 py-1.5 rounded-lg bg-[#171B23] border border-[#242936] text-xs font-mono hover:border-amber-500/60 cursor-pointer"
                >
                  Exact
                </button>
                {quickBillAmounts.map((amt) => (
                  <button
                    key={amt}
                    type="button"
                    onClick={() => setCashInput((amt / 100).toFixed(2))}
                    className="px-3 py-1.5 rounded-lg bg-[#171B23] border border-[#242936] text-xs font-mono tabular-nums hover:border-amber-500/60 cursor-pointer"
                  >
                    {formatCents(amt, currencySymbol)}
                  </button>
                ))}
              </div>

              <div className="flex items-center justify-between p-3.5 rounded-lg bg-[#171B23] border border-[#242936]">
                <span className="text-xs font-medium text-[#94A3B8]">Change Due</span>
                <span
                  className={`text-lg font-mono font-semibold tabular-nums ${
                    cashTenderedCents >= totalCents ? 'text-emerald-400' : 'text-red-400'
                  }`}
                >
                  {cashTenderedCents >= totalCents
                    ? formatCents(changeDueCents, currencySymbol)
                    : `Short ${formatCents(totalCents - cashTenderedCents, currencySymbol)}`}
                </span>
              </div>
            </div>
          )}

          {method === 'split' && (
            <div className="space-y-4">
              <div>
                <label className="block text-xs font-medium text-[#94A3B8] mb-1.5">
                  Cash Portion ({currencySymbol})
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  value={splitCashInput}
                  onChange={(e) => setSplitCashInput(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-lg bg-[#090B0E] border border-[#242936] text-base font-mono tabular-nums text-[#F1F5F9] focus:outline-none focus:border-amber-500"
                />
              </div>
              <div className="flex items-center justify-between p-3.5 rounded-lg bg-[#171B23] border border-[#242936]">
                <span className="text-xs font-medium text-[#94A3B8]">Remaining Card Charge</span>
                <span className="text-base font-mono font-semibold tabular-nums text-[#F1F5F9]">
                  {formatCents(splitCardCents, currencySymbol)}
                </span>
              </div>
              {!isValid && (
                <p className="text-xs text-red-400">
                  Cash portion must be greater than zero and less than total due.
                </p>
              )}
            </div>
          )}
        </div>

        <div className="px-6 py-4 border-t border-[#242936] bg-[#0D1015] flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2.5 rounded-lg border border-[#242936] text-xs font-medium text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer whitespace-nowrap"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={!isValid || submitting}
            className="px-5 py-2.5 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-semibold text-sm transition-colors cursor-pointer whitespace-nowrap"
          >
            {submitting ? 'Completing Sale...' : 'Complete Sale'}
          </button>
        </div>
      </form>
    </div>
  );
}
