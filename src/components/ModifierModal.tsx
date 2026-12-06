import React, { useMemo, useState } from 'react';
import { X } from 'lucide-react';
import { Product, SelectedModifier } from '../types/pos';
import { formatCents } from '../lib/format';

interface ModifierModalProps {
  product: Product;
  currencySymbol: string;
  onClose: () => void;
  onConfirm: (selectedModifiers: SelectedModifier[], note: string, qty: number) => void;
}

export function ModifierModal({
  product,
  currencySymbol,
  onClose,
  onConfirm,
}: ModifierModalProps) {
  const [selections, setSelections] = useState<Record<string, string>>(() => {
    const initial: Record<string, string> = {};
    for (const group of product.modifierGroups) {
      if (group.required && group.options.length > 0) {
        initial[group.id] = group.options[0].id;
      }
    }
    return initial;
  });
  const [note, setNote] = useState('');
  const [qty, setQty] = useState(1);

  const selectedModifiers: SelectedModifier[] = useMemo(() => {
    const list: SelectedModifier[] = [];
    for (const group of product.modifierGroups) {
      const chosenId = selections[group.id];
      if (!chosenId) continue;
      const opt = group.options.find((o) => o.id === chosenId);
      if (opt) {
        list.push({
          groupName: group.name,
          optionLabel: opt.label,
          priceDeltaCents: opt.priceDeltaCents,
        });
      }
    }
    return list;
  }, [product.modifierGroups, selections]);

  const unitPriceCents = useMemo(() => {
    const delta = selectedModifiers.reduce((sum, m) => sum + m.priceDeltaCents, 0);
    return product.priceCents + delta;
  }, [product.priceCents, selectedModifiers]);

  const maxQty = product.trackInventory ? Math.max(1, product.stockQty) : 99;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onConfirm(selectedModifiers, note.trim(), qty);
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-lg bg-[#11141A] border border-[#242936] rounded-xl overflow-hidden flex flex-col max-h-[90vh]"
      >
        <div className="px-6 py-4 border-b border-[#242936] flex items-center justify-between gap-4">
          <div>
            <p className="text-xs font-mono text-[#64748B]">{product.sku}</p>
            <h2 className="text-lg font-semibold text-[#F1F5F9]">{product.name}</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-[#171B23] transition-colors cursor-pointer"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 space-y-5 overflow-y-auto">
          {product.modifierGroups.map((group) => {
            const chosenId = selections[group.id] || '';
            return (
              <div key={group.id} className="space-y-2.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-medium text-[#F1F5F9]">{group.name}</span>
                  <span className="text-[#64748B]">
                    {group.required ? 'Required' : 'Optional'}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  {group.options.map((opt) => {
                    const isSelected = chosenId === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() =>
                          setSelections((prev) => ({
                            ...prev,
                            [group.id]: !group.required && isSelected ? '' : opt.id,
                          }))
                        }
                        className={`px-3 py-2.5 rounded-lg border text-left transition-colors cursor-pointer flex items-center justify-between gap-2 ${
                          isSelected
                            ? 'bg-amber-500/15 border-amber-500 text-[#F1F5F9]'
                            : 'bg-[#090B0E] border-[#242936] text-[#94A3B8] hover:border-[#363E52]'
                        }`}
                      >
                        <span className="text-xs font-medium truncate">{opt.label}</span>
                        {opt.priceDeltaCents > 0 && (
                          <span className="text-xs font-mono tabular-nums text-amber-400 shrink-0">
                            +{formatCents(opt.priceDeltaCents, currencySymbol)}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}

          <div className="space-y-2">
            <label className="block text-xs font-medium text-[#94A3B8]">
              Line-Item Note (Tailoring, Gift Message, etc.)
            </label>
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              maxLength={160}
              placeholder="Optional instructions..."
              className="w-full px-3.5 py-2.5 rounded-lg bg-[#090B0E] border border-[#242936] text-sm text-[#F1F5F9] focus:outline-none focus:border-amber-500"
            />
          </div>

          <div className="flex items-center justify-between pt-2 border-t border-[#242936]">
            <span className="text-xs font-medium text-[#94A3B8]">Quantity</span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setQty((q) => Math.max(1, q - 1))}
                className="w-9 h-9 rounded-lg bg-[#171B23] border border-[#242936] text-sm font-medium hover:border-[#363E52] cursor-pointer"
              >
                -
              </button>
              <span className="w-8 text-center font-mono tabular-nums text-sm">{qty}</span>
              <button
                type="button"
                onClick={() => setQty((q) => Math.min(maxQty, q + 1))}
                className="w-9 h-9 rounded-lg bg-[#171B23] border border-[#242936] text-sm font-medium hover:border-[#363E52] cursor-pointer"
              >
                +
              </button>
            </div>
          </div>
        </div>

        <div className="px-6 py-4 border-t border-[#242936] bg-[#0D1015] flex items-center justify-between gap-4">
          <div>
            <p className="text-xs text-[#64748B]">Line Total</p>
            <p className="text-lg font-mono font-semibold tabular-nums text-[#F1F5F9]">
              {formatCents(unitPriceCents * qty, currencySymbol)}
            </p>
          </div>
          <button
            type="submit"
            className="px-5 py-2.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-sm transition-colors cursor-pointer whitespace-nowrap"
          >
            Add to Ticket
          </button>
        </div>
      </form>
    </div>
  );
}
