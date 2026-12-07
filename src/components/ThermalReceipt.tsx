import { useEffect, useState } from 'react';
import { Order, Store } from '../types/pos';
import { formatCents, formatTimestamp, resolveReceiptBranding } from '../lib/format';

interface ThermalReceiptProps {
  order: Order;
  store: Store;
  printable?: boolean;
  dateOverrideLabel?: string;
}

export function ThermalReceipt({
  order,
  store,
  printable = false,
  dateOverrideLabel,
}: ThermalReceiptProps) {
  const branding = resolveReceiptBranding(store);
  const currencySymbol = store.currencySymbol || '$';
  const [logoLoadFailed, setLogoLoadFailed] = useState(false);

  useEffect(() => {
    setLogoLoadFailed(false);
  }, [branding.logoUrl]);

  const showLogoImage = Boolean(branding.logoUrl) && !logoLoadFailed;

  return (
    <div
      className={`${
        printable ? 'print-only-receipt ' : ''
      }w-full max-w-[320px] bg-white text-slate-900 p-5 rounded-lg font-mono text-xs space-y-3 border border-slate-200`}
    >
      <div className="text-center space-y-1">
        {showLogoImage && (
          <div className="pb-1.5 flex justify-center">
            <img
              src={branding.logoUrl}
              alt={`${branding.businessName} logo`}
              referrerPolicy="no-referrer"
              onError={() => setLogoLoadFailed(true)}
              className="max-h-14 max-w-[200px] w-auto h-auto object-contain print:grayscale print:contrast-125"
            />
          </div>
        )}
        <p className="text-sm font-bold tracking-tight uppercase">{branding.businessName}</p>
        {branding.tagline && (
          <p className="text-[11px] text-slate-700 font-medium">{branding.tagline}</p>
        )}
        {branding.address && <p className="text-[11px] text-slate-600">{branding.address}</p>}
        {branding.phone && <p className="text-[11px] text-slate-600">{branding.phone}</p>}
        {branding.email && <p className="text-[11px] text-slate-600 break-all">{branding.email}</p>}
        {branding.website && <p className="text-[11px] text-slate-600 break-all">{branding.website}</p>}
      </div>

      <div className="border-t border-dashed border-slate-300 pt-2 space-y-0.5 text-[11px]">
        <div className="flex justify-between">
          <span>Receipt</span>
          <span className="tabular-nums">{order.receiptNumber}</span>
        </div>
        <div className="flex justify-between">
          <span>Date</span>
          <span>{dateOverrideLabel ?? formatTimestamp(order.createdAt)}</span>
        </div>
        <div className="flex justify-between">
          <span>Cashier</span>
          <span>{order.cashierName}</span>
        </div>
        {order.customerName && (
          <div className="flex justify-between">
            <span>Customer</span>
            <span>{order.customerName}</span>
          </div>
        )}
        {(order.status === 'refunded' || order.status === 'partially_refunded') && (
          <div className="flex justify-between font-bold text-red-700 pt-1">
            <span>STATUS</span>
            <span>{order.status === 'refunded' ? 'REFUNDED' : 'PARTIAL RETURN'}</span>
          </div>
        )}
      </div>

      <div className="border-t border-dashed border-slate-300 pt-2 space-y-2">
        {order.items.map((item, idx) => (
          <div key={`${item.productId}-${idx}`} className="space-y-0.5">
            <div className="flex justify-between gap-2 font-medium">
              <span>
                {item.qty}x {item.name}
                {item.returnedQty && item.returnedQty > 0 ? (
                  <span className="text-[10px] text-red-700 font-normal ml-1">
                    ({item.returnedQty} ret.)
                  </span>
                ) : null}
              </span>
              <span className="tabular-nums shrink-0">
                {formatCents(item.lineTotalCents, currencySymbol)}
              </span>
            </div>
            {item.selectedModifiers.map((mod, mIdx) => (
              <div key={mIdx} className="flex justify-between text-[10px] text-slate-600 pl-3">
                <span>
                  {mod.groupName}: {mod.optionLabel}
                </span>
                {mod.priceDeltaCents > 0 && (
                  <span className="tabular-nums">+{formatCents(mod.priceDeltaCents, currencySymbol)}</span>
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
          <span className="tabular-nums">{formatCents(order.subtotalCents, currencySymbol)}</span>
        </div>
        {order.discountCents > 0 && (
          <div className="flex justify-between">
            <span>Discount</span>
            <span className="tabular-nums">-{formatCents(order.discountCents, currencySymbol)}</span>
          </div>
        )}
        {(order.loyaltyDiscountCents ?? 0) > 0 && (
          <div className="flex justify-between text-[10px] text-slate-600 pl-2">
            <span>Incl. Loyalty Reward</span>
            <span className="tabular-nums">
              -{formatCents(order.loyaltyDiscountCents ?? 0, currencySymbol)}
            </span>
          </div>
        )}
        <div className="flex justify-between">
          <span>Tax ({order.taxRatePercent}%)</span>
          <span className="tabular-nums">{formatCents(order.taxCents, currencySymbol)}</span>
        </div>
        {order.tipCents > 0 && (
          <div className="flex justify-between">
            <span>Tip</span>
            <span className="tabular-nums">{formatCents(order.tipCents, currencySymbol)}</span>
          </div>
        )}
        <div className="flex justify-between text-sm font-bold border-t border-slate-300 pt-1.5 mt-1">
          <span>TOTAL</span>
          <span className="tabular-nums">{formatCents(order.totalCents, currencySymbol)}</span>
        </div>
        {(order.refundedCents ?? 0) > 0 && (
          <>
            <div className="flex justify-between text-red-700 font-semibold">
              <span>Refunded</span>
              <span className="tabular-nums">
                -{formatCents(order.refundedCents ?? 0, currencySymbol)}
              </span>
            </div>
            <div className="flex justify-between font-bold">
              <span>NET PAID</span>
              <span className="tabular-nums">
                {formatCents(
                  Math.max(0, order.totalCents - (order.refundedCents ?? 0)),
                  currencySymbol,
                )}
              </span>
            </div>
          </>
        )}
      </div>

      <div className="border-t border-dashed border-slate-300 pt-2 space-y-0.5 text-[11px]">
        <div className="flex justify-between uppercase">
          <span>Method</span>
          <span>{order.paymentMethod}</span>
        </div>
        {order.cardPaidCents > 0 && (
          <div className="flex justify-between">
            <span>Card Paid</span>
            <span className="tabular-nums">{formatCents(order.cardPaidCents, currencySymbol)}</span>
          </div>
        )}
        {order.cashTenderedCents > 0 && (
          <div className="flex justify-between">
            <span>Cash Tendered</span>
            <span className="tabular-nums">{formatCents(order.cashTenderedCents, currencySymbol)}</span>
          </div>
        )}
        {order.changeDueCents > 0 && (
          <div className="flex justify-between font-bold">
            <span>Change Due</span>
            <span className="tabular-nums">{formatCents(order.changeDueCents, currencySymbol)}</span>
          </div>
        )}
      </div>

      {((order.loyaltyPointsEarned ?? 0) > 0 || (order.loyaltyPointsRedeemed ?? 0) > 0) && (
        <div className="border-t border-dashed border-slate-300 pt-2 space-y-0.5 text-[10px] text-slate-700">
          {(order.loyaltyPointsRedeemed ?? 0) > 0 && (
            <div className="flex justify-between">
              <span>Loyalty Redeemed</span>
              <span className="tabular-nums">-{order.loyaltyPointsRedeemed} pts</span>
            </div>
          )}
          {(order.loyaltyPointsEarned ?? 0) > 0 && (
            <div className="flex justify-between font-semibold">
              <span>Loyalty Earned</span>
              <span className="tabular-nums">+{order.loyaltyPointsEarned} pts</span>
            </div>
          )}
        </div>
      )}

      {order.orderNote && (
        <div className="border-t border-dashed border-slate-300 pt-2 text-[10px] text-slate-600">
          Order Note: {order.orderNote}
        </div>
      )}

      {(branding.footerPrimary || branding.footerSecondary) && (
        <div className="border-t border-dashed border-slate-300 pt-2 text-center text-[10px] text-slate-600 leading-relaxed space-y-1">
          {branding.footerPrimary && <p className="whitespace-pre-line">{branding.footerPrimary}</p>}
          {branding.footerSecondary && (
            <p className="text-[10px] text-slate-500 whitespace-pre-line">{branding.footerSecondary}</p>
          )}
        </div>
      )}
    </div>
  );
}
