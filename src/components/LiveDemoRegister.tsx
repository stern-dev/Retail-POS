import { useMemo, useState } from 'react';
import { Check, Minus, Plus, RotateCcw, Tag, Trash2 } from 'lucide-react';
import { STARTER_CATALOG } from '../lib/starterCatalog';
import { computeCartUnitPriceCents, computeTicketTotals, formatCents } from '../lib/format';
import { CartItem, DiscountType, SelectedModifier } from '../types/pos';
import { getCategoryAccentStyle } from '../lib/themeAccents';
import { ProductVisual } from './ProductVisual';

const DEMO_PRODUCTS = STARTER_CATALOG.slice(0, 4).map((p, idx) => ({
  ...p,
  id: `demo_${idx}`,
}));

export function LiveDemoRegister() {
  const [cart, setCart] = useState<CartItem[]>([
    {
      cartKey: 'demo_0__Size:Medium',
      productId: 'demo_0',
      sku: DEMO_PRODUCTS[0].sku,
      name: DEMO_PRODUCTS[0].name,
      basePriceCents: DEMO_PRODUCTS[0].priceCents,
      selectedModifiers: [
        { groupName: 'Size', optionLabel: 'Medium', priceDeltaCents: 0 },
        { groupName: 'Tailoring & Gift', optionLabel: 'Linen Gift Wrap', priceDeltaCents: 600 },
      ],
      note: '',
      qty: 1,
      trackInventory: true,
      maxStockQty: DEMO_PRODUCTS[0].stockQty,
    },
  ]);

  const [activeProductIdx, setActiveProductIdx] = useState<number | null>(null);
  const [selectedMods, setSelectedMods] = useState<Record<string, string>>({});
  const [discountEnabled, setDiscountEnabled] = useState(false);
  const [tipPercent, setTipPercent] = useState<number>(0);
  const [simulatedReceipt, setSimulatedReceipt] = useState<{
    receiptNumber: string;
    method: 'Card' | 'Cash';
    totalCents: number;
    itemCount: number;
  } | null>(null);

  const discountType: DiscountType = discountEnabled ? 'percent' : 'none';
  const discountValue = discountEnabled ? 10 : 0;

  const preTip = useMemo(
    () =>
      computeTicketTotals({
        items: cart,
        discountType,
        discountValue,
        taxRatePercent: 8.25,
        taxExempt: false,
        tipCents: 0,
      }),
    [cart, discountType, discountValue],
  );

  const tipCents = useMemo(
    () => (cart.length === 0 ? 0 : Math.round((preTip.taxableBase * tipPercent) / 100)),
    [cart.length, preTip.taxableBase, tipPercent],
  );

  const totals = useMemo(
    () =>
      computeTicketTotals({
        items: cart,
        discountType,
        discountValue,
        taxRatePercent: 8.25,
        taxExempt: false,
        tipCents,
      }),
    [cart, discountType, discountValue, tipCents],
  );

  const addDemoProduct = (idx: number, mods: SelectedModifier[]) => {
    const product = DEMO_PRODUCTS[idx];
    const sig = mods.map((m) => `${m.groupName}:${m.optionLabel}`).sort().join('|');
    const key = `${product.id}__${sig}`;
    setSimulatedReceipt(null);

    setCart((prev) => {
      const existingIdx = prev.findIndex((c) => c.cartKey === key);
      if (existingIdx >= 0) {
        const copy = [...prev];
        copy[existingIdx] = { ...copy[existingIdx], qty: copy[existingIdx].qty + 1 };
        return copy;
      }
      return [
        ...prev,
        {
          cartKey: key,
          productId: product.id,
          sku: product.sku,
          name: product.name,
          basePriceCents: product.priceCents,
          selectedModifiers: mods,
          note: '',
          qty: 1,
          trackInventory: product.trackInventory,
          maxStockQty: product.stockQty,
        },
      ];
    });
  };

  const openProductOptions = (idx: number) => {
    const product = DEMO_PRODUCTS[idx];
    if (product.modifierGroups.length === 0) {
      addDemoProduct(idx, []);
      return;
    }
    const defaults: Record<string, string> = {};
    for (const grp of product.modifierGroups) {
      if (grp.required && grp.options.length > 0) {
        defaults[grp.id] = grp.options[0].id;
      }
    }
    setSelectedMods(defaults);
    setActiveProductIdx(idx);
  };

  const confirmDemoModifiers = () => {
    if (activeProductIdx === null) return;
    const product = DEMO_PRODUCTS[activeProductIdx];
    const chosen: SelectedModifier[] = [];
    for (const grp of product.modifierGroups) {
      const optId = selectedMods[grp.id];
      const found = grp.options.find((o) => o.id === optId);
      if (found) {
        chosen.push({
          groupName: grp.name,
          optionLabel: found.label,
          priceDeltaCents: found.priceDeltaCents,
        });
      }
    }
    addDemoProduct(activeProductIdx, chosen);
    setActiveProductIdx(null);
  };

  const updateQty = (cartKey: string, delta: number) => {
    setSimulatedReceipt(null);
    setCart((prev) =>
      prev
        .map((item) => (item.cartKey === cartKey ? { ...item, qty: item.qty + delta } : item))
        .filter((item) => item.qty > 0),
    );
  };

  const handleSimulateSale = (method: 'Card' | 'Cash') => {
    if (cart.length === 0) return;
    const itemCount = cart.reduce((s, i) => s + i.qty, 0);
    setSimulatedReceipt({
      receiptNumber: `CL-DEMO-${Math.floor(1000 + Math.random() * 9000)}`,
      method,
      totalCents: totals.totalCents,
      itemCount,
    });
  };

  const handleResetDemo = () => {
    setSimulatedReceipt(null);
    setDiscountEnabled(false);
    setTipPercent(0);
    setCart([
      {
        cartKey: 'demo_0__Size:Medium',
        productId: 'demo_0',
        sku: DEMO_PRODUCTS[0].sku,
        name: DEMO_PRODUCTS[0].name,
        basePriceCents: DEMO_PRODUCTS[0].priceCents,
        selectedModifiers: [
          { groupName: 'Size', optionLabel: 'Medium', priceDeltaCents: 0 },
          { groupName: 'Tailoring & Gift', optionLabel: 'Linen Gift Wrap', priceDeltaCents: 600 },
        ],
        note: '',
        qty: 1,
        trackInventory: true,
        maxStockQty: DEMO_PRODUCTS[0].stockQty,
      },
    ]);
  };

  return (
    <div className="glass-panel border rounded-xl overflow-hidden grid grid-cols-1 lg:grid-cols-12">
      {/* Left: Interactive Demo Catalog */}
      <div className="lg:col-span-7 p-6 space-y-5 border-b lg:border-b-0 lg:border-r border-white/10">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-sm font-semibold text-[#F1F5F9]">Interactive Counter Sandbox</p>
            <p className="text-xs text-[#94A3B8]">
              Click any item to configure size, monogramming, or gift wrap.
            </p>
          </div>
          <button
            type="button"
            onClick={handleResetDemo}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg glass-surface border text-xs text-[#94A3B8] hover:text-[#F1F5F9] transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset Demo
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          {DEMO_PRODUCTS.map((product, idx) => {
            const catAccent = getCategoryAccentStyle(product.category);
            return (
              <button
                key={product.sku}
                type="button"
                onClick={() => openProductOptions(idx)}
                className={`group text-left rounded-xl glass-surface border ${catAccent.hoverBorder} overflow-hidden transition-colors cursor-pointer flex flex-col`}
              >
                <div className="aspect-[4/3] w-full">
                  <ProductVisual
                    imageUrl={product.imageUrl}
                    name={product.name}
                    category={product.category}
                    sku={product.sku}
                    className="w-full h-full"
                  />
                </div>
                <div className="p-3.5 space-y-1">
                  <div className="flex items-center gap-1.5 text-[11px] text-[#64748B]">
                    <span className="font-mono">{product.sku}</span>
                    <span aria-hidden="true">·</span>
                    <span className={catAccent.text}>{product.category}</span>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-medium text-[#F1F5F9] truncate">{product.name}</span>
                    <span className="text-sm font-mono font-semibold tabular-nums text-amber-400 shrink-0">
                      {formatCents(product.priceCents)}
                    </span>
                  </div>
                </div>
              </button>
            );
          })}
        </div>

        {/* Inline Modifier Picker when an item is selected */}
        {activeProductIdx !== null && (
          <div className="p-4 rounded-xl glass-surface border border-amber-500/50 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <p className="text-sm font-semibold text-[#F1F5F9]">
                Configure {DEMO_PRODUCTS[activeProductIdx].name}
              </p>
              <button
                type="button"
                onClick={() => setActiveProductIdx(null)}
                className="text-xs text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer"
              >
                Cancel
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {DEMO_PRODUCTS[activeProductIdx].modifierGroups.map((grp) => (
                <div key={grp.id} className="space-y-1.5">
                  <p className="text-[11px] text-[#94A3B8]">{grp.name}</p>
                  <div className="flex flex-wrap gap-1.5">
                    {grp.options.map((opt) => {
                      const active = selectedMods[grp.id] === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() =>
                            setSelectedMods((prev) => ({
                              ...prev,
                              [grp.id]: !grp.required && active ? '' : opt.id,
                            }))
                          }
                          className={`px-2.5 py-1.5 rounded text-xs transition-colors cursor-pointer whitespace-nowrap ${
                            active
                              ? 'bg-amber-500 text-slate-950 font-semibold'
                              : 'glass-inset border text-[#CBD5E1] hover:border-white/25'
                          }`}
                        >
                          {opt.label}
                          {opt.priceDeltaCents > 0 ? ` +${formatCents(opt.priceDeltaCents)}` : ''}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
            <div className="flex justify-end pt-1">
              <button
                type="button"
                onClick={confirmDemoModifiers}
                className="px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs transition-colors cursor-pointer whitespace-nowrap"
              >
                Add to Demo Ticket
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Right: Live Demo Ticket & Receipt Preview */}
      <div className="lg:col-span-5 glass-inset flex flex-col justify-between">
        <div className="p-6 space-y-4">
          <div className="flex items-center justify-between border-b border-white/10 pb-3">
            <span className="text-sm font-semibold text-[#F1F5F9]">Live Order Ticket</span>
            <span className="text-xs font-mono tabular-nums text-[#64748B]">
              {cart.reduce((s, i) => s + i.qty, 0)} items
            </span>
          </div>

          {simulatedReceipt ? (
            <div className="bg-white text-slate-900 rounded-lg p-5 font-mono text-xs space-y-2.5">
              <div className="flex items-center justify-between border-b border-dashed border-slate-300 pb-2">
                <span className="font-bold">ATELIER & CO.</span>
                <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
                  <Check className="w-3.5 h-3.5" />
                  Paid ({simulatedReceipt.method})
                </span>
              </div>
              <div className="flex justify-between text-[11px] text-slate-600">
                <span>Receipt {simulatedReceipt.receiptNumber}</span>
                <span>{simulatedReceipt.itemCount} items</span>
              </div>
              <div className="flex justify-between text-sm font-bold border-t border-slate-300 pt-2">
                <span>TOTAL CHARGED</span>
                <span className="tabular-nums">{formatCents(simulatedReceipt.totalCents)}</span>
              </div>
              <p className="text-[11px] text-slate-500 pt-1">
                Stock decremented atomically across synced registers.
              </p>
            </div>
          ) : cart.length === 0 ? (
            <div className="py-12 text-center text-xs text-[#64748B]">
              Demo ticket is empty. Click a product on the left to ring up an item.
            </div>
          ) : (
            <div className="space-y-3 max-h-[260px] overflow-y-auto pr-1 divide-y divide-white/10">
              {cart.map((item) => {
                const unitPrice = computeCartUnitPriceCents(item);
                return (
                  <div key={item.cartKey} className="pt-3 first:pt-0 space-y-1.5">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="text-sm font-medium text-[#F1F5F9]">{item.name}</p>
                        {item.selectedModifiers.length > 0 && (
                          <p className="text-xs text-[#94A3B8]">
                            {item.selectedModifiers.map((m) => m.optionLabel).join(' · ')}
                          </p>
                        )}
                      </div>
                      <span className="text-sm font-mono tabular-nums text-[#F1F5F9] shrink-0">
                        {formatCents(unitPrice * item.qty)}
                      </span>
                    </div>
                    <div className="flex items-center justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => updateQty(item.cartKey, -1)}
                        className="w-7 h-7 rounded glass-surface border flex items-center justify-center text-[#CBD5E1] hover:border-white/25 cursor-pointer"
                        aria-label="Decrease quantity"
                      >
                        <Minus className="w-3 h-3" />
                      </button>
                      <span className="w-6 text-center text-xs font-mono tabular-nums text-[#F1F5F9]">
                        {item.qty}
                      </span>
                      <button
                        type="button"
                        onClick={() => updateQty(item.cartKey, 1)}
                        className="w-7 h-7 rounded glass-surface border flex items-center justify-center text-[#CBD5E1] hover:border-white/25 cursor-pointer"
                        aria-label="Increase quantity"
                      >
                        <Plus className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setCart((prev) => prev.filter((c) => c.cartKey !== item.cartKey))}
                        className="ml-1 w-7 h-7 rounded text-[#64748B] hover:text-red-400 flex items-center justify-center cursor-pointer"
                        aria-label="Remove item"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="p-6 border-t border-white/10 glass-surface space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setDiscountEnabled((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs transition-colors cursor-pointer whitespace-nowrap ${
                discountEnabled
                  ? 'bg-sage-500/15 border-sage-500/50 text-sage-300'
                  : 'glass-inset text-[#94A3B8] hover:text-[#F1F5F9]'
              }`}
            >
              <Tag className="w-3.5 h-3.5" />
              {discountEnabled ? '10% VIP Applied' : 'Apply 10% Discount'}
            </button>

            <div className="flex items-center gap-1 p-1 rounded-lg glass-inset border">
              {[0, 10, 15].map((pct) => (
                <button
                  key={pct}
                  type="button"
                  onClick={() => setTipPercent(pct)}
                  className={`px-2.5 py-1 rounded text-xs font-mono cursor-pointer whitespace-nowrap ${
                    tipPercent === pct
                      ? 'bg-white/15 text-amber-400'
                      : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                  }`}
                >
                  {pct === 0 ? 'No Tip' : `${pct}% Tip`}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1 text-xs border-t border-white/10 pt-3">
            <div className="flex justify-between text-[#94A3B8]">
              <span>Subtotal</span>
              <span className="font-mono tabular-nums">{formatCents(totals.subtotalCents)}</span>
            </div>
            {totals.discountCents > 0 && (
              <div className="flex justify-between text-sage-400">
                <span>Discount (10%)</span>
                <span className="font-mono tabular-nums">-{formatCents(totals.discountCents)}</span>
              </div>
            )}
            <div className="flex justify-between text-[#94A3B8]">
              <span>Tax (8.25%)</span>
              <span className="font-mono tabular-nums">{formatCents(totals.taxCents)}</span>
            </div>
            {totals.tipCents > 0 && (
              <div className="flex justify-between text-[#94A3B8]">
                <span>Tip ({tipPercent}%)</span>
                <span className="font-mono tabular-nums">{formatCents(totals.tipCents)}</span>
              </div>
            )}
            <div className="flex justify-between items-baseline pt-2 text-base font-semibold text-[#F1F5F9]">
              <span>Total</span>
              <span className="text-xl font-mono tabular-nums">{formatCents(totals.totalCents)}</span>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <button
              type="button"
              disabled={cart.length === 0}
              onClick={() => handleSimulateSale('Card')}
              className="py-2.5 px-4 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-slate-950 font-semibold text-xs transition-colors cursor-pointer whitespace-nowrap"
            >
              Simulate Card Sale
            </button>
            <button
              type="button"
              disabled={cart.length === 0}
              onClick={() => handleSimulateSale('Cash')}
              className="py-2.5 px-4 rounded-lg glass-surface border border-sage-500/40 hover:border-sage-400 disabled:opacity-40 text-sage-300 font-semibold text-xs transition-colors cursor-pointer whitespace-nowrap"
            >
              Simulate Cash Sale
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
