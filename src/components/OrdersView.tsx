import { useMemo, useState } from 'react';
import { Receipt, RotateCcw, Search } from 'lucide-react';
import { Order, OrderStatus, Shift, Store } from '../types/pos';
import { formatCents, formatTimestamp } from '../lib/format';
import { refundOrderTransaction } from '../services/posService';
import { ReceiptModal } from './ReceiptModal';

interface OrdersViewProps {
  store: Store;
  orders: Order[];
  activeShift: Shift | null;
  canRefund?: boolean;
}

export function OrdersView({ store, orders, activeShift, canRefund = true }: OrdersViewProps) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | OrderStatus>('all');
  const [selectedOrder, setSelectedOrder] = useState<Order | null>(null);
  const [confirmRefundId, setConfirmRefundId] = useState<string | null>(null);
  const [refundingId, setRefundingId] = useState<string | null>(null);
  const [refundError, setRefundError] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return orders.filter((order) => {
      if (statusFilter !== 'all' && order.status !== statusFilter) return false;
      if (!q) return true;
      return (
        order.receiptNumber.toLowerCase().includes(q) ||
        order.orderNote.toLowerCase().includes(q) ||
        order.cashierName.toLowerCase().includes(q) ||
        order.items.some((i) => i.name.toLowerCase().includes(q))
      );
    });
  }, [orders, statusFilter, search]);

  const handleRefund = async (order: Order) => {
    setRefundingId(order.id);
    setRefundError(null);
    try {
      await refundOrderTransaction(store.id, order, activeShift?.id || null);
      setConfirmRefundId(null);
    } catch (err) {
      setRefundError(err instanceof Error ? err.message : 'Unable to process refund.');
    } finally {
      setRefundingId(null);
    }
  };

  return (
    <div className="flex-1 overflow-y-auto p-6 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-[#F1F5F9]">Orders & Receipts</h1>
          <p className="text-xs text-[#94A3B8] mt-0.5">
            {canRefund
              ? 'Inspect completed sales, reprint or copy digital receipts, and issue refunds with automatic stock restoration.'
              : 'Inspect completed sales and reprint or copy digital receipts.'}
          </p>
        </div>
      </div>

      {refundError && (
        <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-xs text-red-300">
          {refundError}
        </div>
      )}

      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search receipt #, item, or order note..."
            className="w-full pl-10 pr-4 py-2 rounded-lg glass-panel border text-sm text-[#F1F5F9] focus:outline-none focus:border-terracotta-500"
          />
        </div>

        <div className="flex items-center gap-1 p-1 rounded-lg glass-panel border">
          {(['all', 'completed', 'refunded'] as const).map((status) => (
            <button
              key={status}
              type="button"
              onClick={() => setStatusFilter(status)}
              className={`px-3 py-1.5 rounded-md text-xs font-medium capitalize transition-colors cursor-pointer whitespace-nowrap ${
                statusFilter === status
                  ? 'bg-[#242936] text-terracotta-300'
                  : 'text-[#94A3B8] hover:text-[#F1F5F9]'
              }`}
            >
              {status}
            </button>
          ))}
        </div>
      </div>

      <div className="glass-panel border rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-white/[0.08] text-xs font-medium text-[#94A3B8] glass-inset">
                <th className="py-3 px-4">Receipt</th>
                <th className="py-3 px-4">Date & Time</th>
                <th className="py-3 px-4">Items</th>
                <th className="py-3 px-4">Tender</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Total</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#242936] text-sm">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-12 text-center text-xs text-[#64748B]">
                    No orders found. Completed sales from the Register will appear here.
                  </td>
                </tr>
              ) : (
                filtered.map((order) => {
                  const totalItems = order.items.reduce((s, i) => s + i.qty, 0);
                  return (
                    <tr key={order.id} className="hover:bg-[#171B23]/60 transition-colors">
                      <td className="py-3 px-4 font-mono text-xs text-[#F1F5F9] whitespace-nowrap">
                        {order.receiptNumber}
                      </td>
                      <td className="py-3 px-4 text-xs text-[#94A3B8] whitespace-nowrap">
                        {formatTimestamp(order.createdAt)}
                      </td>
                      <td className="py-3 px-4">
                        <p className="text-xs text-[#F1F5F9] truncate max-w-[240px]">
                          {order.items.map((i) => `${i.qty}x ${i.name}`).join(', ')}
                        </p>
                        <p className="text-[11px] text-[#64748B]">
                          {totalItems} {totalItems === 1 ? 'unit' : 'units'}
                          {order.orderNote ? ` · ${order.orderNote}` : ''}
                        </p>
                      </td>
                      <td className="py-3 px-4 text-xs text-[#94A3B8] capitalize whitespace-nowrap">
                        {order.paymentMethod}
                      </td>
                      <td className="py-3 px-4 text-xs whitespace-nowrap">
                        {order.id.startsWith('offline_') ? (
                          <span className="text-amber-400 font-medium">Pending Sync</span>
                        ) : order.status === 'completed' ? (
                          <span className="text-sage-400">Completed</span>
                        ) : (
                          <span className="text-red-400">Refunded</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-[#F1F5F9] whitespace-nowrap">
                        {formatCents(order.totalCents, store.currencySymbol)}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setSelectedOrder(order)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#090B0E] border border-[#242936] text-xs text-[#F1F5F9] hover:border-terracotta-500/60 cursor-pointer"
                          >
                            <Receipt className="w-3.5 h-3.5 text-terracotta-400" />
                            Receipt
                          </button>

                          {canRefund &&
                            !order.id.startsWith('offline_') &&
                            order.status === 'completed' &&
                            (confirmRefundId === order.id ? (
                              <div className="inline-flex items-center gap-1">
                                <button
                                  type="button"
                                  disabled={refundingId === order.id}
                                  onClick={() => handleRefund(order)}
                                  className="px-2.5 py-1.5 rounded-lg bg-red-500/20 border border-red-500/40 text-xs font-medium text-red-300 cursor-pointer"
                                >
                                  {refundingId === order.id ? 'Refunding...' : 'Confirm Refund'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmRefundId(null)}
                                  className="px-2 py-1.5 text-xs text-[#94A3B8] cursor-pointer"
                                >
                                  Cancel
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmRefundId(order.id)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#242936] text-xs text-[#94A3B8] hover:text-red-400 hover:border-red-500/40 cursor-pointer"
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
                                Refund
                              </button>
                            ))}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {selectedOrder && (
        <ReceiptModal
          order={selectedOrder}
          store={store}
          onClose={() => setSelectedOrder(null)}
        />
      )}
    </div>
  );
}
