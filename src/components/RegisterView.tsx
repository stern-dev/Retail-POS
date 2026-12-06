import React, { useMemo, useState } from 'react';
import {
  Minus,
  Plus,
  Search,
  ShoppingBag,
  StickyNote,
  Tag,
  Trash2,
} from 'lucide-react';
import {
  CartItem,
  DiscountType,
  Order,
  PaymentMethod,
  Product,
  SelectedModifier,
  Shift,
  Store,
} from '../types/pos';
import {
  computeCartUnitPriceCents,
  computeTicketTotals,
  formatCents,
  parseCurrencyInputToCents,
} from '../lib/format';
import { completeCheckoutTransaction, seedStarterCatalog } from '../services/posService';
import { ProductVisual } from './ProductVisual';
import { ModifierModal } from './ModifierModal';
import { CheckoutModal } from './CheckoutModal';
import { ReceiptModal } from './ReceiptModal';

interface RegisterViewProps {
  store: Store;
  products: Product[];
  activeShift: Shift | null;
  cashierUid: string;
  cashierName: string;
  onOpenShiftModal: () => void;
}

export function RegisterView({
  store,
  products,
  activeShift,
  cashierUid,
  cashierName,
  onOpenShiftModal,
}: RegisterViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState('All');
  const [cart, setCart] = useState<CartItem[]>([]);
  const [discountType, setDiscountType] = useState<DiscountType>('none');
  const [discountRaw, setDiscountRaw] = useState('');
  const [showDiscountEditor, setShowDiscountEditor] = useState(false);
  const [taxExempt, setTaxExempt] = useState(false);
  const [tipPercentPreset, setTipPercentPreset] = useState<number | 'custom'>(0);
  const [customTipRaw, setCustomTipRaw] = useState('');
  const [orderNote, setOrderNote] = useState('');
  const [showOrderNote, setShowOrderNote] = useState(false);

  const [modifierProduct, setModifierProduct] = useState<Product | null>(null);
  const [showCheckout, setShowCheckout] = useState(false);
  const [checkoutSubmitting, setCheckoutSubmitting] = useState(false);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [completedOrder, setCompletedOrder] = useState<Order | null>(null);
  const [seeding, setSeeding] = useState(false);

  const activeProducts = useMemo(() => products.filter((p) => p.active), [products]);

  const categories = useMemo(() => {
    const set = new Set<string>(['All']);
    for (const p of activeProducts) {
      if (p.category) set.add(p.category);
    }
    return Array.from(set);
  }, [activeProducts]);

  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return activeProducts.filter((p) => {
      if (selectedCategory !== 'All' && p.category !== selectedCategory) return false;
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q)
      );
    });
  }, [activeProducts, selectedCategory, searchQuery]);

  const cartQtyByProduct = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of cart) {
      map.set(item.productId, (map.get(item.productId) || 0) + item.qty);
    }
    return map;
  }, [cart]);

  const discountValue = useMemo(() => {
    if (discountType === 'none') return 0;
    if (discountType === 'percent') {
      return Math.min(100, Math.max(0, Number.parseFloat(discountRaw) || 0));
    }
    return parseCurrencyInputToCents(discountRaw);
  }, [discountType, discountRaw]);

  const preTipTotals = useMemo(
    () =>
      computeTicketTotals({
        items: cart,
        discountType,
        discountValue,
        taxRatePercent: store.taxRatePercent,
        taxExempt,
        tipCents: 0,
      }),
    [cart, discountType, discountValue, store.taxRatePercent, taxExempt],
  );

  const tipCents = useMemo(() => {
    if (cart.length === 0) return 0;
    if (tipPercentPreset === 'custom') {
      return parseCurrencyInputToCents(customTipRaw);
    }
    return Math.round((preTipTotals.taxableBase * tipPercentPreset) / 100);
  }, [cart.length, tipPercentPreset, customTipRaw, preTipTotals.taxableBase]);

  const totals = useMemo(
    () =>
      computeTicketTotals({
        items: cart,
        discountType,
        discountValue,
        taxRatePercent: store.taxRatePercent,
        taxExempt,
        tipCents,
      }),
    [cart, discountType, discountValue, store.taxRatePercent, taxExempt, tipCents],
  );

  const addItemToCart = (
    product: Product,
    selectedModifiers: SelectedModifier[],
    note: string,
    qtyToAdd: number,
  ) => {
    const currentInCart = cartQtyByProduct.get(product.id) || 0;
    if (product.trackInventory && currentInCart + qtyToAdd > product.stockQty) {
      return;
    }

    const modSignature = selectedModifiers
      .map((m) => `${m.groupName}:${m.optionLabel}`)
      .sort()
      .join('|');
    const cartKey = `${product.id}__${modSignature}__${note}`;

    setCart((prev) => {
      const idx = prev.findIndex((item) => item.cartKey === cartKey);
      if (idx >= 0) {
        const updated = [...prev];
        updated[idx] = { ...updated[idx], qty: updated[idx].qty + qtyToAdd };
        return updated;
      }
      return [
        ...prev,
        {
          cartKey,
          productId: product.id,
          sku: product.sku,
          name: product.name,
          basePriceCents: product.priceCents,
          selectedModifiers,
          note,
          qty: qtyToAdd,
          trackInventory: product.trackInventory,
          maxStockQty: product.stockQty,
        },
      ];
    });
  };

  const handleProductClick = (product: Product) => {
    const inCart = cartQtyByProduct.get(product.id) || 0;
    if (product.trackInventory && inCart >= product.stockQty) {
      return;
    }
    if (product.modifierGroups.length > 0) {
      setModifierProduct(product);
    } else {
      addItemToCart(product, [], '', 1);
    }
  };

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase();
      const exactSku = activeProducts.find((p) => p.sku.toLowerCase() === q);
      if (exactSku) {
        e.preventDefault();
        handleProductClick(exactSku);
        setSearchQuery('');
      }
    }
  };

  const updateCartQty = (cartKey: string, delta: number) => {
    setCart((prev) => {
      const target = prev.find((i) => i.cartKey === cartKey);
      if (!target) return prev;
      const totalForProduct = prev
        .filter((i) => i.productId === target.productId)
        .reduce((s, i) => s + i.qty, 0);
      if (delta > 0 && target.trackInventory && totalForProduct >= target.maxStockQty) {
        return prev;
      }
      return prev
        .map((item) =>
          item.cartKey === cartKey ? { ...item, qty: item.qty + delta } : item,
        )
        .filter((item) => item.qty > 0);
    });
  };

  const clearTicket = () => {
    setCart([]);
    setDiscountType('none');
    setDiscountRaw('');
    setShowDiscountEditor(false);
    setTaxExempt(false);
    setTipPercentPreset(0);
    setCustomTipRaw('');
    setOrderNote('');
    setShowOrderNote(false);
  };

  const handleChargeClick = () => {
    if (cart.length === 0) return;
    if (!activeShift) {
      onOpenShiftModal();
      return;
    }
    setCheckoutError(null);
    setShowCheckout(true);
  };

  const handleConfirmPayment = async (payment: {
    paymentMethod: PaymentMethod;
    cashTenderedCents: number;
    cardPaidCents: number;
    changeDueCents: number;
  }) => {
    if (!activeShift) return;
    setCheckoutSubmitting(true);
    setCheckoutError(null);
    try {
      const order = await completeCheckoutTransaction(
        store.id,
        activeShift.id,
        cashierUid,
        cashierName,
        {
          items: cart,
          subtotalCents: totals.subtotalCents,
          discountType,
          discountValue,
          discountCents: totals.discountCents,
          taxRatePercent: totals.effectiveTaxRate,
          taxCents: totals.taxCents,
          tipCents: totals.tipCents,
          totalCents: totals.totalCents,
          paymentMethod: payment.paymentMethod,
          cashTenderedCents: payment.cashTenderedCents,
          cardPaidCents: payment.cardPaidCents,
          changeDueCents: payment.changeDueCents,
          orderNote,
        },
      );
      setShowCheckout(false);
      clearTicket();
      setCompletedOrder(order);
    } catch (err) {
      setCheckoutError(err instanceof Error ? err.message : 'Checkout failed.');
    } finally {
      setCheckoutSubmitting(false);
    }
  };

  const handleSeedStarter = async () => {
    setSeeding(true);
    try {
      await seedStarterCatalog(store.id);
    } finally {
      setSeeding(false);
    }
  };

  return (
    <div className="flex-1 flex flex-col lg:flex-row min-h-0 overflow-hidden">
      {/* Left/Center Product Catalog */}
      <section className="flex-1 flex flex-col min-w-0 min-h-0 p-6 gap-5 overflow-y-auto">
        {!activeShift && (
          <div className="px-4 py-3 rounded-xl bg-[#11141A] border border-amber-500/40 flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-[#CBD5E1]">
              Register drawer is closed. Open a shift with your starting float to ring up sales.
            </p>
            <button
              type="button"
              onClick={onOpenShiftModal}
              className="px-3.5 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs transition-colors cursor-pointer whitespace-nowrap"
            >
              Open Register Shift
            </button>
          </div>
        )}

        {/* Search + Category Filter Row */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="w-4 h-4 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={handleSearchKeyDown}
              placeholder="Search item name or scan SKU (press Enter)..."
              className="w-full pl-10 pr-4 py-2.5 rounded-lg bg-[#11141A] border border-[#242936] text-sm text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-amber-500"
            />
          </div>

          <div className="flex items-center gap-1 p-1 rounded-lg bg-[#11141A] border border-[#242936] overflow-x-auto">
            {categories.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setSelectedCategory(cat)}
                className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  selectedCategory === cat
                    ? 'bg-[#242936] text-amber-400'
                    : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
        </div>

        {/* Empty Catalog State */}
        {activeProducts.length === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center border border-dashed border-[#242936] rounded-xl p-10 text-center space-y-4">
            <ShoppingBag className="w-8 h-8 text-[#64748B]" />
            <div className="space-y-1 max-w-sm">
              <h3 className="text-base font-semibold text-[#F1F5F9]">No products in your catalog</h3>
              <p className="text-xs text-[#94A3B8]">
                Load our curated 8-item boutique starter catalog or add products in the Inventory tab.
              </p>
            </div>
            {!store.seededStarterCatalog && (
              <button
                type="button"
                onClick={handleSeedStarter}
                disabled={seeding}
                className="px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-semibold cursor-pointer whitespace-nowrap"
              >
                {seeding ? 'Loading Catalog...' : 'Load Boutique Starter Catalog'}
              </button>
            )}
          </div>
        ) : filteredProducts.length === 0 ? (
          <div className="flex-1 flex flex-col items-center justify-center border border-[#242936] rounded-xl p-10 text-center space-y-2">
            <p className="text-sm font-medium text-[#F1F5F9]">No matching products</p>
            <p className="text-xs text-[#94A3B8]">Try clearing your search or switching category.</p>
          </div>
        ) : (
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-4 pb-4">
            {filteredProducts.map((product) => {
              const inCart = cartQtyByProduct.get(product.id) || 0;
              const remaining = product.trackInventory
                ? Math.max(0, product.stockQty - inCart)
                : 999;
              const outOfStock = product.trackInventory && remaining === 0;
              const lowStock =
                product.trackInventory &&
                remaining > 0 &&
                product.stockQty <= product.lowStockThreshold;

              return (
                <button
                  key={product.id}
                  type="button"
                  onClick={() => handleProductClick(product)}
                  disabled={outOfStock}
                  className={`group text-left rounded-xl bg-[#11141A] border border-[#242936] overflow-hidden transition-colors flex flex-col ${
                    outOfStock
                      ? 'opacity-50 cursor-not-allowed'
                      : 'hover:border-amber-500/60 cursor-pointer'
                  }`}
                >
                  <div className="aspect-[4/3] w-full relative">
                    <ProductVisual
                      imageUrl={product.imageUrl}
                      name={product.name}
                      category={product.category}
                      sku={product.sku}
                      className="w-full h-full"
                    />
                    {inCart > 0 && (
                      <span className="absolute top-2.5 right-2.5 px-2 py-0.5 rounded bg-amber-500 text-slate-950 font-mono text-xs font-semibold tabular-nums">
                        {inCart}
                      </span>
                    )}
                  </div>

                  <div className="p-3.5 space-y-1.5 flex-1 flex flex-col justify-between">
                    <div className="space-y-1">
                      <div className="flex items-center gap-1.5 text-[11px] text-[#64748B] truncate">
                        <span className="font-mono">{product.sku}</span>
                        <span aria-hidden="true">·</span>
                        {!product.trackInventory ? (
                          <span>Service</span>
                        ) : outOfStock ? (
                          <span className="text-red-400 font-medium">Out of stock</span>
                        ) : lowStock ? (
                          <span className="text-amber-400 font-medium tabular-nums">
                            Low · {remaining} left
                          </span>
                        ) : (
                          <span className="tabular-nums">{remaining} in stock</span>
                        )}
                      </div>
                      <h3 className="text-sm font-medium text-[#F1F5F9] line-clamp-2 leading-snug">
                        {product.name}
                      </h3>
                    </div>

                    <div className="flex items-center justify-between pt-1">
                      <span className="text-sm font-mono font-semibold tabular-nums text-[#F1F5F9]">
                        {formatCents(product.priceCents, store.currencySymbol)}
                      </span>
                      {product.modifierGroups.length > 0 && (
                        <span className="text-[11px] text-[#64748B]">Options</span>
                      )}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>

      {/* Right Ticket & Payment Panel */}
      <aside className="w-full lg:w-[390px] xl:w-[420px] shrink-0 bg-[#11141A] border-t lg:border-t-0 lg:border-l border-[#242936] flex flex-col min-h-0">
        {/* Ticket Header */}
        <div className="px-5 py-3.5 border-b border-[#242936] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-semibold text-[#F1F5F9]">Current Ticket</h2>
            <span className="text-xs font-mono tabular-nums text-[#64748B]">
              ({cart.reduce((s, i) => s + i.qty, 0)} items)
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setShowOrderNote((v) => !v)}
              className={`p-1.5 rounded-lg border text-xs transition-colors cursor-pointer ${
                showOrderNote || orderNote
                  ? 'border-amber-500/60 text-amber-400 bg-amber-500/10'
                  : 'border-[#242936] text-[#94A3B8] hover:text-[#F1F5F9]'
              }`}
              title="Order note"
            >
              <StickyNote className="w-3.5 h-3.5" />
            </button>
            {cart.length > 0 && (
              <button
                type="button"
                onClick={clearTicket}
                className="text-xs text-[#94A3B8] hover:text-red-400 transition-colors cursor-pointer whitespace-nowrap"
              >
                Clear
              </button>
            )}
          </div>
        </div>

        {/* Optional Order Note */}
        {showOrderNote && (
          <div className="px-5 py-3 border-b border-[#242936] bg-[#0D1015]">
            <input
              type="text"
              value={orderNote}
              onChange={(e) => setOrderNote(e.target.value)}
              maxLength={300}
              placeholder="Customer name, receipt note, or gift note..."
              className="w-full px-3 py-2 rounded-lg bg-[#090B0E] border border-[#242936] text-xs text-[#F1F5F9] focus:outline-none focus:border-amber-500"
            />
          </div>
        )}

        {/* Line Items */}
        <div className="flex-1 overflow-y-auto px-5 py-3 divide-y divide-[#242936]/70">
          {cart.length === 0 ? (
            <div className="h-full min-h-[180px] flex flex-col items-center justify-center text-center py-8 space-y-1.5">
              <p className="text-sm font-medium text-[#94A3B8]">Ticket is empty</p>
              <p className="text-xs text-[#64748B]">
                Select items from the catalog or scan a SKU to start a sale.
              </p>
            </div>
          ) : (
            cart.map((item) => {
              const unitPrice = computeCartUnitPriceCents(item);
              const lineTotal = unitPrice * item.qty;
              return (
                <div key={item.cartKey} className="py-3 space-y-2">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-[#F1F5F9] leading-snug">
                        {item.name}
                      </p>
                      {item.selectedModifiers.length > 0 && (
                        <p className="text-xs text-[#94A3B8] mt-0.5">
                          {item.selectedModifiers.map((m) => m.optionLabel).join(' · ')}
                        </p>
                      )}
                      {item.note && (
                        <p className="text-xs text-amber-400/90 mt-0.5">Note: {item.note}</p>
                      )}
                    </div>
                    <span className="text-sm font-mono font-medium tabular-nums text-[#F1F5F9] shrink-0">
                      {formatCents(lineTotal, store.currencySymbol)}
                    </span>
                  </div>

                  <div className="flex items-center justify-between">
                    <span className="text-xs font-mono tabular-nums text-[#64748B]">
                      {formatCents(unitPrice, store.currencySymbol)} each
                    </span>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => updateCartQty(item.cartKey, -1)}
                        className="w-7 h-7 rounded bg-[#171B23] border border-[#242936] flex items-center justify-center text-[#CBD5E1] hover:border-[#363E52] cursor-pointer"
                        aria-label="Decrease quantity"
                      >
                        <Minus className="w-3 h-3" />
                      </button>
                      <span className="w-7 text-center text-xs font-mono tabular-nums text-[#F1F5F9]">
                        {item.qty}
                      </span>
                      <button
                        type="button"
                        onClick={() => updateCartQty(item.cartKey, 1)}
                        className="w-7 h-7 rounded bg-[#171B23] border border-[#242936] flex items-center justify-center text-[#CBD5E1] hover:border-[#363E52] cursor-pointer"
                        aria-label="Increase quantity"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setCart((prev) => prev.filter((c) => c.cartKey !== item.cartKey))
                        }
                        className="ml-1 w-7 h-7 rounded text-[#64748B] hover:text-red-400 flex items-center justify-center cursor-pointer"
                        aria-label="Remove item"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Adjustments & Totals Footer */}
        <div className="border-t border-[#242936] bg-[#0D1015] p-5 space-y-4">
          {/* Discount & Tax Controls */}
          <div className="flex items-center justify-between gap-2 text-xs">
            <button
              type="button"
              onClick={() => setShowDiscountEditor((v) => !v)}
              className="inline-flex items-center gap-1.5 text-[#94A3B8] hover:text-amber-400 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Tag className="w-3.5 h-3.5" />
              {totals.discountCents > 0
                ? `Discount (-${formatCents(totals.discountCents, store.currencySymbol)})`
                : 'Add Discount'}
            </button>

            <button
              type="button"
              onClick={() => setTaxExempt((v) => !v)}
              className={`transition-colors cursor-pointer whitespace-nowrap ${
                taxExempt ? 'text-amber-400 font-medium' : 'text-[#94A3B8] hover:text-[#F1F5F9]'
              }`}
            >
              {taxExempt ? 'Tax-Exempt Applied' : `Tax (${store.taxRatePercent}%)`}
            </button>
          </div>

          {showDiscountEditor && (
            <div className="p-3 rounded-lg bg-[#11141A] border border-[#242936] space-y-2.5">
              <div className="grid grid-cols-3 gap-1.5">
                {(['none', 'percent', 'fixed'] as DiscountType[]).map((dt) => (
                  <button
                    key={dt}
                    type="button"
                    onClick={() => {
                      setDiscountType(dt);
                      if (dt === 'none') setDiscountRaw('');
                    }}
                    className={`py-1.5 rounded text-xs font-medium capitalize cursor-pointer ${
                      discountType === dt
                        ? 'bg-amber-500 text-slate-950 font-semibold'
                        : 'bg-[#090B0E] text-[#94A3B8] border border-[#242936]'
                    }`}
                  >
                    {dt === 'none' ? 'None' : dt === 'percent' ? '% Off' : `${store.currencySymbol} Off`}
                  </button>
                ))}
              </div>
              {discountType !== 'none' && (
                <div className="flex items-center gap-2">
                  <input
                    type="number"
                    step={discountType === 'percent' ? '1' : '0.01'}
                    min="0"
                    value={discountRaw}
                    onChange={(e) => setDiscountRaw(e.target.value)}
                    placeholder={discountType === 'percent' ? 'e.g. 15' : 'e.g. 10.00'}
                    className="flex-1 px-3 py-1.5 rounded bg-[#090B0E] border border-[#242936] text-xs font-mono tabular-nums text-[#F1F5F9] focus:outline-none focus:border-amber-500"
                  />
                  {discountType === 'percent' && (
                    <div className="flex gap-1">
                      {[10, 15, 20].map((pct) => (
                        <button
                          key={pct}
                          type="button"
                          onClick={() => setDiscountRaw(String(pct))}
                          className="px-2 py-1.5 rounded bg-[#171B23] border border-[#242936] text-[11px] font-mono text-[#CBD5E1] hover:border-amber-500/60 cursor-pointer"
                        >
                          {pct}%
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Tip Presets */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs text-[#94A3B8]">
              <span>Tip</span>
              <span className="font-mono tabular-nums text-[#F1F5F9]">
                {formatCents(totals.tipCents, store.currencySymbol)}
              </span>
            </div>
            <div className="grid grid-cols-5 gap-1.5">
              {([0, 10, 15, 20, 'custom'] as const).map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setTipPercentPreset(preset)}
                  className={`py-1.5 rounded text-xs font-mono transition-colors cursor-pointer whitespace-nowrap ${
                    tipPercentPreset === preset
                      ? 'bg-[#242936] text-amber-400 border border-amber-500/50'
                      : 'bg-[#11141A] border border-[#242936] text-[#94A3B8] hover:text-[#F1F5F9]'
                  }`}
                >
                  {preset === 'custom' ? 'Custom' : `${preset}%`}
                </button>
              ))}
            </div>
            {tipPercentPreset === 'custom' && (
              <input
                type="number"
                step="0.01"
                min="0"
                value={customTipRaw}
                onChange={(e) => setCustomTipRaw(e.target.value)}
                placeholder={`Custom tip (${store.currencySymbol})`}
                className="w-full px-3 py-1.5 rounded bg-[#090B0E] border border-[#242936] text-xs font-mono tabular-nums text-[#F1F5F9] focus:outline-none focus:border-amber-500"
              />
            )}
          </div>

          {/* Numeric Summary */}
          <div className="space-y-1 text-xs pt-2 border-t border-[#242936]">
            <div className="flex justify-between text-[#94A3B8]">
              <span>Subtotal</span>
              <span className="font-mono tabular-nums">
                {formatCents(totals.subtotalCents, store.currencySymbol)}
              </span>
            </div>
            {totals.discountCents > 0 && (
              <div className="flex justify-between text-emerald-400">
                <span>Discount</span>
                <span className="font-mono tabular-nums">
                  -{formatCents(totals.discountCents, store.currencySymbol)}
                </span>
              </div>
            )}
            <div className="flex justify-between text-[#94A3B8]">
              <span>Tax ({totals.effectiveTaxRate}%)</span>
              <span className="font-mono tabular-nums">
                {formatCents(totals.taxCents, store.currencySymbol)}
              </span>
            </div>
            <div className="flex justify-between items-baseline pt-2 text-base font-semibold text-[#F1F5F9]">
              <span>Total</span>
              <span className="text-xl font-mono tabular-nums">
                {formatCents(totals.totalCents, store.currencySymbol)}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={handleChargeClick}
            disabled={cart.length === 0}
            className="w-full py-3.5 px-4 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-40 disabled:cursor-not-allowed text-slate-950 font-semibold text-sm transition-colors cursor-pointer whitespace-nowrap"
          >
            {cart.length === 0
              ? 'Select Items to Charge'
              : `Charge ${formatCents(totals.totalCents, store.currencySymbol)}`}
          </button>
        </div>
      </aside>

      {modifierProduct && (
        <ModifierModal
          product={modifierProduct}
          currencySymbol={store.currencySymbol}
          onClose={() => setModifierProduct(null)}
          onConfirm={(mods, note, qty) => {
            addItemToCart(modifierProduct, mods, note, qty);
            setModifierProduct(null);
          }}
        />
      )}

      {showCheckout && (
        <CheckoutModal
          totalCents={totals.totalCents}
          currencySymbol={store.currencySymbol}
          submitting={checkoutSubmitting}
          error={checkoutError}
          onClose={() => setShowCheckout(false)}
          onConfirmPayment={handleConfirmPayment}
        />
      )}

      {completedOrder && (
        <ReceiptModal
          order={completedOrder}
          store={store}
          onClose={() => setCompletedOrder(null)}
        />
      )}
    </div>
  );
}
