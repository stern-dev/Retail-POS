import { useState } from 'react';
import { Check, Copy, Download, Printer, X } from 'lucide-react';
import { Order, Store } from '../types/pos';
import { formatCents, formatPlainTextReceipt, formatTimestamp } from '../lib/format';

interface ReceiptModalProps {
  order: Order;
  store: Store;
  onClose: () => void;
}

export function ReceiptModal({ order, store, onClose }: ReceiptModalProps) {
  const [copied, setCopied] = useState(false);

  const handleCopyDigital = async () => {
    const text = formatPlainTextReceipt(
      order,
      store.name,
      store.address,
      store.phone,
      store.currencySymbol,
      store.receiptFooter,
    );
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore clipboard errors in restricted frames
    }
  };

  const handleDownloadTxt = () => {
    const text = formatPlainTextReceipt(
      order,
      store.name,
      store.address,
      store.phone,
      store.currencySymbol,
      store.receiptFooter,
    );
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = `${order.receiptNumber}.txt`;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4 overflow-y-auto">
      <div className="w-full max-w-md bg-[#11141A] border border-[#242936] rounded-xl overflow-hidden my-auto">
        <div className="no-print px-6 py-4 border-b border-[#242936] flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold text-[#F1F5F9]">Receipt {order.receiptNumber}</h2>
            <p className="text-xs text-[#94A3B8]">
              {order.status === 'refunded' ? 'Refunded Order' : 'Payment Confirmed'}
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

        {/* Thermal Paper Preview (also serves as printable area via .print-only-receipt) */}
        <div className="p-6 bg-[#090B0E] flex justify-center">
          <div className="print-only-receipt w-full max-w-[320px] bg-white text-slate-900 p-5 rounded-lg font-mono text-xs space-y-3 border border-slate-200">
            <div className="text-center space-y-0.5">
              <p className="text-sm font-bold tracking-tight uppercase">{store.name}</p>
              {store.address && <p className="text-[11px] text-slate-600">{store.address}</p>}
              {store.phone && <p className="text-[11px] text-slate-600">{store.phone}</p>}
            </div>

            <div className="border-t border-dashed border-slate-300 pt-2 space-y-0.5 text-[11px]">
              <div className="flex justify-between">
                <span>Receipt</span>
                <span>{order.receiptNumber}</span>
              </div>
              <div className="flex justify-between">
                <span>Date</span>
                <span>{formatTimestamp(order.createdAt)}</span>
              </div>
              <div className="flex justify-between">
                <span>Cashier</span>
                <span>{order.cashierName}</span>
              </div>
              {order.status === 'refunded' && (
                <div className="flex justify-between font-bold text-red-700 pt-1">
                  <span>STATUS</span>
                  <span>REFUNDED</span>
                </div>
              )}
            </div>

            <div className="border-t border-dashed border-slate-300 pt-2 space-y-2">
              {order.items.map((item, idx) => (
                <div key={`${item.productId}-${idx}`} className="space-y-0.5">
                  <div className="flex justify-between gap-2 font-medium">
                    <span>
                      {item.qty}x {item.name}
                    </span>
                    <span className="tabular-nums shrink-0">
                      {formatCents(item.lineTotalCents, store.currencySymbol)}
                    </span>
                  </div>
                  {item.selectedModifiers.map((mod, mIdx) => (
                    <div key={mIdx} className="flex justify-between text-[10px] text-slate-600 pl-3">
                      <span>
                        {mod.groupName}: {mod.optionLabel}
                      </span>
                      {mod.priceDeltaCents > 0 && (
                        <span>+{formatCents(mod.priceDeltaCents, store.currencySymbol)}</span>
                      )}
                    </div>
                  ))}
                  {item.note && <p className="text-[10px] text-slate-600 pl-3">Note: {item.note}</p>}
                </div>
              ))}
            </div>

            <div className="border-t border-dashed border-slate-300 pt-2 space-y-1 text-[11px]">
              <div className="flex justify-between">
                <span>Subtotal</span>
                <span className="tabular-nums">
                  {formatCents(order.subtotalCents, store.currencySymbol)}
                </span>
              </div>
              {order.discountCents > 0 && (
                <div className="flex justify-between">
                  <span>Discount</span>
                  <span className="tabular-nums">
                    -{formatCents(order.discountCents, store.currencySymbol)}
                  </span>
                </div>
              )}
              <div className="flex justify-between">
                <span>Tax ({order.taxRatePercent}%)</span>
                <span className="tabular-nums">
                  {formatCents(order.taxCents, store.currencySymbol)}
                </span>
              </div>
              {order.tipCents > 0 && (
                <div className="flex justify-between">
                  <span>Tip</span>
                  <span className="tabular-nums">
                    {formatCents(order.tipCents, store.currencySymbol)}
                  </span>
                </div>
              )}
              <div className="flex justify-between text-sm font-bold border-t border-slate-300 pt-1.5 mt-1">
                <span>TOTAL</span>
                <span className="tabular-nums">
                  {formatCents(order.totalCents, store.currencySymbol)}
                </span>
              </div>
            </div>

            <div className="border-t border-dashed border-slate-300 pt-2 space-y-0.5 text-[11px]">
              <div className="flex justify-between uppercase">
                <span>Method</span>
                <span>{order.paymentMethod}</span>
              </div>
              {order.cardPaidCents > 0 && (
                <div className="flex justify-between">
                  <span>Card Paid</span>
                  <span className="tabular-nums">
                    {formatCents(order.cardPaidCents, store.currencySymbol)}
                  </span>
                </div>
              )}
              {order.cashTenderedCents > 0 && (
                <div className="flex justify-between">
                  <span>Cash Tendered</span>
                  <span className="tabular-nums">
                    {formatCents(order.cashTenderedCents, store.currencySymbol)}
                  </span>
                </div>
              )}
              {order.changeDueCents > 0 && (
                <div className="flex justify-between font-bold">
                  <span>Change Due</span>
                  <span className="tabular-nums">
                    {formatCents(order.changeDueCents, store.currencySymbol)}
                  </span>
                </div>
              )}
            </div>

            {order.orderNote && (
              <div className="border-t border-dashed border-slate-300 pt-2 text-[10px] text-slate-600">
                Order Note: {order.orderNote}
              </div>
            )}

            {store.receiptFooter && (
              <div className="border-t border-dashed border-slate-300 pt-2 text-center text-[10px] text-slate-600 leading-relaxed">
                {store.receiptFooter}
              </div>
            )}
          </div>
        </div>

        <div className="no-print px-6 py-4 border-t border-[#242936] bg-[#0D1015] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#171B23] border border-[#242936] text-xs font-medium text-[#F1F5F9] hover:border-amber-500/60 cursor-pointer whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5" />
              Print
            </button>
            <button
              type="button"
              onClick={handleCopyDigital}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#171B23] border border-[#242936] text-xs font-medium text-[#F1F5F9] hover:border-amber-500/60 cursor-pointer whitespace-nowrap"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? 'Copied' : 'Copy Digital'}
            </button>
            <button
              type="button"
              onClick={handleDownloadTxt}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-[#171B23] border border-[#242936] text-xs font-medium text-[#F1F5F9] hover:border-amber-500/60 cursor-pointer whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              Save .txt
            </button>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs cursor-pointer whitespace-nowrap"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
