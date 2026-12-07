import { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, ClipboardCheck, Edit2, FileSpreadsheet, Plus, Search, Trash2, X } from 'lucide-react';
import { Product, Store } from '../types/pos';
import { formatCents } from '../lib/format';
import { adjustProductStock, deleteProduct } from '../services/posService';
import { getCategoryAccentStyle } from '../lib/themeAccents';
import { ProductEditorModal } from './ProductEditorModal';
import { BulkImportModal } from './BulkImportModal';
import { QuickStocktakeSheet } from './QuickStocktakeSheet';

interface InventoryViewProps {
  store: Store;
  products: Product[];
  isOnline?: boolean;
}

type StockFilter = 'all' | 'low' | 'out' | 'inactive';

export function InventoryView({ store, products, isOnline = true }: InventoryViewProps) {
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState<StockFilter>('all');
  const [editingProduct, setEditingProduct] = useState<Product | null | undefined>(undefined);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [showBulkImport, setShowBulkImport] = useState(false);
  const [stocktakeOpen, setStocktakeOpen] = useState(false);
  const [bannerNotice, setBannerNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!bannerNotice) return;
    const timer = setTimeout(() => setBannerNotice(null), 6000);
    return () => clearTimeout(timer);
  }, [bannerNotice]);

  const stats = useMemo(() => {
    let totalUnits = 0;
    let lowCount = 0;
    let outCount = 0;
    for (const p of products) {
      if (!p.trackInventory) continue;
      totalUnits += p.stockQty;
      if (p.stockQty === 0) outCount += 1;
      else if (p.stockQty <= p.lowStockThreshold) lowCount += 1;
    }
    return { totalSkus: products.length, totalUnits, lowCount, outCount };
  }, [products]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      if (filter === 'low' && (!p.trackInventory || p.stockQty === 0 || p.stockQty > p.lowStockThreshold)) {
        return false;
      }
      if (filter === 'out' && (!p.trackInventory || p.stockQty > 0)) {
        return false;
      }
      if (filter === 'inactive' && p.active) {
        return false;
      }
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        (p.barcode && p.barcode.toLowerCase().includes(q)) ||
        p.category.toLowerCase().includes(q)
      );
    });
  }, [products, filter, search]);

  const handleAdjust = async (product: Product, delta: number) => {
    const next = Math.max(0, product.stockQty + delta);
    await adjustProductStock(store.id, product.id, next);
  };

  const handleDelete = async (productId: string) => {
    await deleteProduct(store.id, productId);
    setDeletingId(null);
  };

  if (stocktakeOpen) {
    return (
      <QuickStocktakeSheet
        storeId={store.id}
        products={products}
        isOnline={isOnline}
        onApplied={(updatedCount) => {
          setBannerNotice(`Stocktake saved: updated ${updatedCount} SKU${updatedCount === 1 ? '' : 's'}.`);
        }}
        onClose={() => setStocktakeOpen(false)}
      />
    );
  }

  return (
    <div className="flex-1 overflow-y-auto p-6 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-[#F1F5F9]">Inventory & Catalog</h1>
          <p className="text-xs text-[#94A3B8] mt-0.5">
            Track on-hand quantities, restock low-inventory SKUs, and manage item modifiers.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setBannerNotice(null);
              setStocktakeOpen(true);
            }}
            className="inline-flex items-center gap-2 px-3.5 py-2.5 rounded-lg glass-surface border text-xs font-medium text-[#F1F5F9] hover:border-sage-500/60 cursor-pointer whitespace-nowrap"
          >
            <ClipboardCheck className="w-4 h-4 text-sage-400" />
            Stocktake Sheet
          </button>
          <button
            type="button"
            onClick={() => {
              setBannerNotice(null);
              setShowBulkImport(true);
            }}
            className="inline-flex items-center gap-2 px-3.5 py-2.5 rounded-lg glass-surface border text-xs font-medium text-[#F1F5F9] hover:border-amber-500/60 cursor-pointer whitespace-nowrap"
          >
            <FileSpreadsheet className="w-4 h-4 text-amber-400" />
            Bulk Import
          </button>
          <button
            type="button"
            onClick={() => setEditingProduct(null)}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs cursor-pointer whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            Add Product
          </button>
        </div>
      </div>

      {bannerNotice && (
        <div
          role="status"
          aria-live="polite"
          className="px-4 py-3 rounded-xl bg-sage-500/12 border border-sage-500/35 text-xs text-sage-200 flex items-center justify-between gap-3"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <CheckCircle2 className="w-4 h-4 text-sage-400 shrink-0" />
            <span className="font-medium text-[#F1F5F9]">{bannerNotice}</span>
          </div>
          <button
            type="button"
            onClick={() => setBannerNotice(null)}
            className="inline-flex items-center gap-1 text-sage-300 hover:text-[#F1F5F9] font-medium cursor-pointer whitespace-nowrap"
          >
            <X className="w-3.5 h-3.5" />
            Dismiss
          </button>
        </div>
      )}

      {/* 4-column KPI strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-4 rounded-xl glass-panel border">
          <p className="text-xs text-[#94A3B8]">Total SKUs</p>
          <p className="text-2xl font-mono font-semibold tabular-nums text-[#F1F5F9] mt-1">
            {stats.totalSkus}
          </p>
        </div>
        <div className="p-4 rounded-xl glass-panel border">
          <p className="text-xs text-[#94A3B8]">Tracked Units On Hand</p>
          <p className="text-2xl font-mono font-semibold tabular-nums text-sage-400 mt-1">
            {stats.totalUnits}
          </p>
        </div>
        <div className="p-4 rounded-xl glass-panel border">
          <p className="text-xs text-[#94A3B8]">Low Stock Alerts</p>
          <p className="text-2xl font-mono font-semibold tabular-nums text-amber-400 mt-1">
            {stats.lowCount}
          </p>
        </div>
        <div className="p-4 rounded-xl glass-panel border">
          <p className="text-xs text-[#94A3B8]">Out of Stock</p>
          <p className="text-2xl font-mono font-semibold tabular-nums text-red-400 mt-1">
            {stats.outCount}
          </p>
        </div>
      </div>

      {/* Filter & Search Bar */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-[#64748B] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter by SKU, barcode, name, or category..."
            className="w-full pl-10 pr-4 py-2 rounded-lg glass-panel border text-sm text-[#F1F5F9] focus:outline-none focus:border-sage-500"
          />
        </div>

        <div className="flex items-center gap-1 p-1 rounded-lg glass-panel border overflow-x-auto">
          {(
            [
              { id: 'all', label: 'All Items' },
              { id: 'low', label: `Low Stock (${stats.lowCount})` },
              { id: 'out', label: `Out of Stock (${stats.outCount})` },
              { id: 'inactive', label: 'Hidden' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                filter === tab.id
                  ? 'bg-[#242936] text-sage-300'
                  : 'text-[#94A3B8] hover:text-[#F1F5F9]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Inventory Table */}
      <div className="glass-panel border rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-white/[0.08] text-xs font-medium text-[#94A3B8] glass-inset">
                <th className="py-3 px-4">SKU</th>
                <th className="py-3 px-4">Product</th>
                <th className="py-3 px-4">Category</th>
                <th className="py-3 px-4 text-right">Price</th>
                <th className="py-3 px-4 text-right">Stock</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#242936] text-sm">
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-10 text-center text-xs text-[#64748B]">
                    No inventory items match your filter.
                  </td>
                </tr>
              ) : (
                filtered.map((product) => {
                  const isOut = product.trackInventory && product.stockQty === 0;
                  const isLow =
                    product.trackInventory &&
                    product.stockQty > 0 &&
                    product.stockQty <= product.lowStockThreshold;
                  const catAccent = getCategoryAccentStyle(product.category);

                  return (
                    <tr key={product.id} className="hover:bg-[#171B23]/60 transition-colors">
                      <td className="py-3 px-4 font-mono text-xs text-[#94A3B8] whitespace-nowrap">
                        <div>{product.sku}</div>
                        {product.barcode && (
                          <div className="text-[11px] text-[#64748B]">{product.barcode}</div>
                        )}
                      </td>
                      <td className="py-3 px-4">
                        <p className="font-medium text-[#F1F5F9]">{product.name}</p>
                        {product.modifierGroups.length > 0 && (
                          <p className="text-[11px] text-[#64748B]">
                            {product.modifierGroups.map((g) => g.name).join(' · ')}
                          </p>
                        )}
                      </td>
                      <td className={`py-3 px-4 text-xs font-medium whitespace-nowrap ${catAccent.text}`}>
                        {product.category}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-[#F1F5F9] whitespace-nowrap">
                        {formatCents(product.priceCents, store.currencySymbol)}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums whitespace-nowrap">
                        {product.trackInventory ? (
                          <span className="text-[#F1F5F9]">{product.stockQty}</span>
                        ) : (
                          <span className="text-[#64748B]">Untracked</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-xs whitespace-nowrap">
                        {!product.active ? (
                          <span className="text-[#64748B]">Hidden</span>
                        ) : !product.trackInventory ? (
                          <span className="text-sage-400">Available</span>
                        ) : isOut ? (
                          <span className="text-red-400 font-medium">Out of Stock</span>
                        ) : isLow ? (
                          <span className="text-amber-400 font-medium">Low Stock</span>
                        ) : (
                          <span className="text-sage-400">In Stock</span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          {product.trackInventory && (
                            <>
                              <button
                                type="button"
                                onClick={() => handleAdjust(product, -1)}
                                className="px-2 py-1 rounded bg-[#090B0E] border border-[#242936] text-xs font-mono text-[#CBD5E1] hover:border-[#363E52] cursor-pointer"
                                title="Subtract 1"
                              >
                                -1
                              </button>
                              <button
                                type="button"
                                onClick={() => handleAdjust(product, 1)}
                                className="px-2 py-1 rounded bg-[#090B0E] border border-[#242936] text-xs font-mono text-[#CBD5E1] hover:border-[#363E52] cursor-pointer"
                                title="Add 1"
                              >
                                +1
                              </button>
                              <button
                                type="button"
                                onClick={() => handleAdjust(product, 10)}
                                className="px-2 py-1 rounded bg-[#090B0E] border border-[#242936] text-xs font-mono text-sage-300 hover:border-sage-500/60 cursor-pointer"
                                title="Restock +10"
                              >
                                +10
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            onClick={() => setEditingProduct(product)}
                            className="p-1.5 rounded text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-[#090B0E] cursor-pointer"
                            aria-label="Edit product"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                          </button>
                          {deletingId === product.id ? (
                            <button
                              type="button"
                              onClick={() => handleDelete(product.id)}
                              className="px-2 py-1 rounded bg-red-500/20 text-red-300 text-xs font-medium cursor-pointer"
                            >
                              Confirm
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setDeletingId(product.id)}
                              className="p-1.5 rounded text-[#64748B] hover:text-red-400 cursor-pointer"
                              aria-label="Delete product"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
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
      </div>

      {editingProduct !== undefined && (
        <ProductEditorModal
          storeId={store.id}
          currencySymbol={store.currencySymbol}
          defaultLowStock={store.lowStockDefault}
          product={editingProduct}
          onClose={() => setEditingProduct(undefined)}
        />
      )}

      {showBulkImport && (
        <BulkImportModal
          storeId={store.id}
          currencySymbol={store.currencySymbol}
          defaultLowStock={store.lowStockDefault}
          existingProducts={products}
          isOnline={isOnline}
          onCompleted={(result) => {
            const failedCount = result.failedRows?.length ?? 0;
            if (failedCount > 0) {
              setBannerNotice(
                `Bulk import partial: ${result.createdCount} created, ${result.updatedCount} updated, ${result.skippedCount} skipped, ${failedCount} failed.`,
              );
            } else {
              setBannerNotice(
                `Bulk import complete: ${result.createdCount} created, ${result.updatedCount} updated, ${result.skippedCount} skipped.`,
              );
            }
          }}
          onClose={() => setShowBulkImport(false)}
        />
      )}
    </div>
  );
}
