import { useState } from 'react';
import { Check, Copy, Download, Printer, X } from 'lucide-react';
import { Order, Store } from '../types/pos';
import { formatPlainTextReceipt } from '../lib/format';
import { ThermalReceipt } from './ThermalReceipt';

interface ReceiptModalProps {
  order: Order;
  store: Store;
  onClose: () => void;
}

export function ReceiptModal({ order, store, onClose }: ReceiptModalProps) {
  const [copied, setCopied] = useState(false);

  const handleCopyDigital = async () => {
    const text = formatPlainTextReceipt(order, store);
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore clipboard errors in restricted frames
    }
  };

  const handleDownloadTxt = () => {
    const text = formatPlainTextReceipt(order, store);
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
    <div className="fixed inset-0 z-50 glass-backdrop flex items-center justify-center p-4 overflow-y-auto">
      <div className="w-full max-w-md glass-modal border rounded-xl overflow-hidden my-auto">
        <div className="no-print px-6 py-4 border-b border-white/10 flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold text-[#F1F5F9]">Receipt {order.receiptNumber}</h2>
            <p className="text-xs text-[#94A3B8]">
              {order.status === 'refunded'
                ? 'Refunded Order'
                : order.status === 'partially_refunded'
                  ? 'Partially Refunded'
                  : 'Payment Confirmed'}
            </p>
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

        {/* Thermal Paper Preview (also serves as printable area via .print-only-receipt) */}
        <div className="p-6 glass-inset flex justify-center">
          <ThermalReceipt order={order} store={store} printable />
        </div>

        <div className="no-print px-6 py-4 border-t border-white/10 glass-inset flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg glass-surface border text-xs font-medium text-[#F1F5F9] hover:border-amber-500/60 cursor-pointer whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5" />
              Print
            </button>
            <button
              type="button"
              onClick={handleCopyDigital}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg glass-surface border text-xs font-medium text-[#F1F5F9] hover:border-amber-500/60 cursor-pointer whitespace-nowrap"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              {copied ? 'Copied' : 'Copy Digital'}
            </button>
            <button
              type="button"
              onClick={handleDownloadTxt}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg glass-surface border text-xs font-medium text-[#F1F5F9] hover:border-amber-500/60 cursor-pointer whitespace-nowrap"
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
