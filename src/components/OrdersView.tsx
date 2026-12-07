import { useMemo, useState } from 'react';
import { ChevronDown, Receipt, RotateCcw, Search } from 'lucide-react';
import { Order, OrderStatus, Shift, Store } from '../types/pos';
import { formatCents, formatTimestamp } from '../lib/format';
import { ReceiptModal } from './ReceiptModal';
import { PartialRefundModal } from './PartialRefundModal';

interface OrdersViewProps {
  store: Store;
  orders: Order[];
  activeShift: Shift | null;
  staffUid: string;
  staffName: string;
  canRefund?: boolean;
  hasMoreOrders?: boolean;
  loadingMoreOrders?: boolean;
  onLoadMoreOrders?: () => void;
}

export function OrdersView({
  store,
  orders,
  activeShift,
  staffUid,
  staffName,
  canRefund = true,
  hasMoreOrders = false,
  loadingMoreOrders = false,
  onLoadMoreOrders,
}: OrdersViewProps) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | OrderStatus>('all');
  const [selectedOrder, setSelectedOrder] = useState<Order | null>(null);
  const [refundOrder, setRefundOrder] = useState<Order | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return orders.filter((order) => {
      if (statusFilter !== 'all' && order.status !== statusFilter) return false;
      if (!q) return true;
      return (
        order.receiptNumber.toLowerCase().includes(q) ||
        order.orderNote.toLowerCase().includes(q) ||
        order.cashierName.toLowerCase().includes(q) ||
        (order.customerName && order.customerName.toLowerCase().includes(q)) ||
        order.items.some((i) => i.name.toLowerCase().includes(q))
      );
    });
  }, [orders, statusFilter, search]);

  return (
    <div className="flex-1 overflow-y-auto p-6 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-[#F1F5F9]">Orders &amp; Receipts</h1>
          <p className="text-xs text-[#94A3B8] mt-0.5">
            {canRefund
              ? 'Inspect completed sales, reprint digital receipts, and process itemized partial or full returns.'
              : 'Inspect completed sales and reprint or copy digital receipts.'}
          </p>
        </div>
        <span className="text-xs font-mono tabular-nums text-[#64748B]">
          Showing {filtered.length} of {orders.length} loaded orders
        </span>
      </div>

      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search receipt #, customer, item, or note..."
            className="w-full pl-10 pr-4 py-2 rounded-lg glass-panel border text-sm text-[#F1F5F9] focus:outline-none focus:border-terracotta-500"
          />
        </div>

        <div className="flex items-center gap-1 p-1 rounded-lg glass-panel border overflow-x-auto">
          {(
            [
              { id: 'all', label: 'All' },
              { id: 'completed', label: 'Completed' },
              { id: 'partially_refunded', label: 'Partial' },
              { id: 'refunded', label: 'Refunded' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setStatusFilter(tab.id)}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer whitespace-nowrap ${
                statusFilter === tab.id
                  ? 'bg-[#242936] text-terracotta-300'
                  : 'text-[#94A3B8] hover:text-[#F1F5F9]'
              }`}
            >
              {tab.label}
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
                <th className="py-3 px-4">Date &amp; Time</th>
                <th className="py-3 px-4">Items &amp; Customer</th>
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
                  const refundedCents = order.refundedCents ?? 0;
                  const netPaidCents = Math.max(0, order.totalCents - refundedCents);
                  return (
                    <tr key={order.id} className="hover:bg-[#171B23]/60 transition-colors">
                      <td className="py-3 px-4 font-mono text-xs text-[#F1F5F9] whitespace-nowrap">
                        {order.receiptNumber}
                      </td>
                      <td className="py-3 px-4 text-xs text-[#94A3B8] whitespace-nowrap">
                        {formatTimestamp(order.createdAt)}
                      </td>
                      <td className="py-3 px-4">
                        <p className="text-xs text-[#F1F5F9] truncate max-w-[260px]">
                          {order.items.map((i) => `${i.qty}× ${i.name}`).join(', ')}
                        </p>
                        <p className="text-[11px] text-[#64748B] truncate max-w-[260px]">
                          {totalItems} {totalItems === 1 ? 'unit' : 'units'}
                          {order.customerName ? ` · ${order.customerName}` : ''}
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
                        ) : order.status === 'partially_refunded' ? (
                          <span className="text-terracotta-300 font-medium">Partial Return</span>
                        ) : (
                          <span className="text-red-400">Refunded</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                        <p className="text-[#F1F5F9]">
                          {formatCents(order.totalCents, store.currencySymbol)}
                        </p>
                        {refundedCents > 0 && (
                          <p className="text-[11px] text-terracotta-300">
                            Net {formatCents(netPaidCents, store.currencySymbol)}
                          </p>
                        )}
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
                            order.status !== 'refunded' && (
                              <button
                                type="button"
                                onClick={() => setRefundOrder(order)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#242936] text-xs text-[#94A3B8] hover:text-terracotta-300 hover:border-terracotta-500/40 cursor-pointer"
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
                                Return
                              </button>
                            )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {hasMoreOrders && onLoadMoreOrders && (
          <div className="px-4 py-3 border-t border-white/[0.08] glass-inset flex justify-center">
            <button
              type="button"
              disabled={loadingMoreOrders}
              onClick={onLoadMoreOrders}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg glass-surface border text-xs font-medium text-[#CBD5E1] hover:text-[#F1F5F9] hover:border-terracotta-500/50 disabled:opacity-50 cursor-pointer"
            >
              <ChevronDown className="w-3.5 h-3.5" />
              {loadingMoreOrders ? 'Loading Older Orders...' : 'Load Older Orders'}
            </button>
          </div>
        )}
      </div>

      {selectedOrder && (
        <ReceiptModal
          order={selectedOrder}
          store={store}
          onClose={() => setSelectedOrder(null)}
        />
      )}

      {refundOrder && (
        <PartialRefundModal
          store={store}
          order={refundOrder}
          activeShift={activeShift}
          staffUid={staffUid}
          staffName={staffName}
          onClose={() => setRefundOrder(null)}
        />
      )}
    </div>
  );
}
