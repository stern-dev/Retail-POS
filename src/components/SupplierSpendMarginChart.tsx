import { useEffect, useMemo, useState } from 'react';
import { formatCents } from '../lib/format';
import {
  sortSupplierComparisonRows,
  SupplierComparisonSortMode,
  SupplierSpendMarginComparison,
} from '../lib/poCostAnalytics';

interface SupplierSpendMarginChartProps {
  comparison: SupplierSpendMarginComparison;
  currencySymbol: string;
  dateScopeLabel: string;
}

const SORT_OPTIONS: Array<{ id: SupplierComparisonSortMode; label: string }> = [
  { id: 'spend_desc', label: 'Highest spend' },
  { id: 'margin_desc', label: 'Highest margin' },
  { id: 'margin_asc', label: 'Lowest margin' },
];

export function SupplierSpendMarginChart({
  comparison,
  currencySymbol,
  dateScopeLabel,
}: SupplierSpendMarginChartProps) {
  const [sortMode, setSortMode] = useState<SupplierComparisonSortMode>('spend_desc');
  const [selectedKey, setSelectedKey] = useState<string | null>(null);

  const sortedRows = useMemo(
    () => sortSupplierComparisonRows(comparison.rows, sortMode),
    [comparison.rows, sortMode],
  );

  useEffect(() => {
    if (sortedRows.length === 0) {
      setSelectedKey(null);
      return;
    }
    if (!selectedKey || !sortedRows.some((r) => r.key === selectedKey)) {
      setSelectedKey(sortedRows[0].key);
    }
  }, [sortedRows, selectedKey]);

  const activeRow = useMemo(() => {
    if (sortedRows.length === 0) return null;
    return sortedRows.find((r) => r.key === selectedKey) ?? sortedRows[0];
  }, [sortedRows, selectedKey]);

  const maxSpend = Math.max(1, comparison.maxSpendExposureCents);
  const maxMarginScale = Math.max(100, comparison.maxAbsMarginPercent);

  return (
    <div
      data-testid="supplier-spend-margin-chart"
      className="glass-inset border rounded-xl overflow-hidden"
    >
      {/* Chart Header, Legend & Sort Controls */}
      <div className="px-4 py-3 border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-xs font-semibold text-[#F1F5F9]">
            Vendor Spend vs. Average Margin
          </h3>
          <p className="text-[11px] text-[#94A3B8] mt-0.5">
            {dateScopeLabel} · Received spend + open commitment against realized margin across{' '}
            <span className="font-mono tabular-nums text-[#CBD5E1]">
              {sortedRows.length}
            </span>{' '}
            supplier{sortedRows.length === 1 ? '' : 's'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="flex flex-wrap items-center gap-3 text-[11px] text-[#94A3B8]">
            <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
              <span className="w-2.5 h-2.5 rounded-xs bg-amber-500" aria-hidden="true" />
              Received spend
            </span>
            <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
              <span
                className="w-2.5 h-2.5 rounded-xs bg-amber-300/35 border border-amber-400/60"
                aria-hidden="true"
              />
              Open commitment
            </span>
            <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
              <span className="w-2.5 h-2.5 rounded-xs bg-sage-500" aria-hidden="true" />
              Realized margin
            </span>
          </div>

          {sortedRows.length > 1 && (
            <div
              role="group"
              aria-label="Sort supplier comparison chart"
              className="inline-flex items-center gap-1 p-0.5 rounded-lg bg-[#090B0E]/80 border border-white/[0.08]"
            >
              {SORT_OPTIONS.map((opt) => {
                const isActive = sortMode === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setSortMode(opt.id)}
                    aria-pressed={isActive}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                      isActive
                        ? 'bg-white/[0.12] text-[#F1F5F9]'
                        : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {sortedRows.length === 0 ? (
        <div className="py-8 px-4 text-center">
          <p className="text-xs font-medium text-[#CBD5E1]">
            No supplier spend or assigned SKUs to compare yet
          </p>
          <p className="text-[11px] text-[#64748B] mt-1 max-w-md mx-auto">
            Assign default suppliers to catalog items or record purchase orders to compare vendor
            spend exposure alongside realized margins.
          </p>
        </div>
      ) : (
        <div>
          {/* Desktop Column Headers */}
          <div
            aria-hidden="true"
            className="hidden md:grid md:grid-cols-12 gap-4 px-4 py-2 border-b border-white/[0.08] text-[11px] font-medium text-[#94A3B8]"
          >
            <div className="md:col-span-4">Supplier</div>
            <div className="md:col-span-4">Spend Exposure (Received + Open)</div>
            <div className="md:col-span-4">Realized Period Margin</div>
          </div>

          {/* Interactive Dual Horizontal Comparison Rows */}
          <div
            role="region"
            aria-label="Supplier spend and realized margin breakdown"
            className="divide-y divide-white/[0.06]"
          >
            {sortedRows.map((row) => {
              const isSelected = activeRow?.key === row.key;
              const receivedPct =
                comparison.maxSpendExposureCents > 0 && row.receivedSpendCents > 0
                  ? Math.max(3, Math.round((row.receivedSpendCents / maxSpend) * 100))
                  : 0;
              const openPct =
                comparison.maxSpendExposureCents > 0 && row.openCommitmentCents > 0
                  ? Math.max(
                      3,
                      Math.min(
                        100 - receivedPct,
                        Math.round((row.openCommitmentCents / maxSpend) * 100),
                      ),
                    )
                  : 0;

              const hasMargin = row.avgMarginPercent !== null;
              const isNegativeMargin = hasMargin && (row.avgMarginPercent as number) < 0;
              const marginBarPct = hasMargin
                ? Math.max(
                    4,
                    Math.min(
                      100,
                      Math.round((Math.abs(row.avgMarginPercent as number) / maxMarginScale) * 100),
                    ),
                  )
                : 0;

              const marginAriaText = hasMargin
                ? `${(row.avgMarginPercent as number).toFixed(1)}% realized margin`
                : row.marginStatus === 'missing_cost'
                  ? 'margin unavailable due to missing SKU cost'
                  : 'no costed sales in selected range';

              return (
                <button
                  key={row.key}
                  type="button"
                  data-testid={`supplier-chart-row-${row.key}`}
                  onMouseEnter={() => setSelectedKey(row.key)}
                  onFocus={() => setSelectedKey(row.key)}
                  onClick={() => setSelectedKey(row.key)}
                  aria-pressed={isSelected}
                  aria-label={`${row.vendorName}: total spend ${formatCents(row.totalSpendExposureCents, currencySymbol)}, ${marginAriaText}`}
                  className={`w-full text-left px-4 py-3 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-amber-400/60 ${
                    isSelected ? 'bg-white/[0.06]' : 'hover:bg-white/[0.03]'
                  }`}
                >
                  <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 md:gap-4 items-center">
                    {/* Supplier Label & Quiet Metadata */}
                    <div className="md:col-span-4 min-w-0">
                      <p className="text-xs font-medium text-[#F1F5F9] truncate">
                        {row.vendorName}
                      </p>
                      <p className="text-[11px] font-mono tabular-nums text-[#94A3B8] mt-0.5 truncate">
                        {row.assignedSkuCount} SKU{row.assignedSkuCount === 1 ? '' : 's'}
                        <span className="mx-1.5 text-[#475569]" aria-hidden="true">
                          ·
                        </span>
                        {row.poCount} PO{row.poCount === 1 ? '' : 's'}
                        {row.openPoCount > 0 && ` (${row.openPoCount} open)`}
                        {row.leadTimeDays !== null && (
                          <>
                            <span className="mx-1.5 text-[#475569]" aria-hidden="true">
                              ·
                            </span>
                            {row.leadTimeDays}d lead
                          </>
                        )}
                      </p>
                    </div>

                    {/* Stacked Spend Bar */}
                    <div className="md:col-span-4 flex items-center gap-3">
                      <span className="md:hidden text-[11px] text-[#94A3B8] w-14 shrink-0">
                        Spend
                      </span>
                      <div
                        className="flex-1 h-2.5 rounded-full bg-white/[0.06] overflow-hidden flex"
                        aria-hidden="true"
                      >
                        {receivedPct > 0 && (
                          <div
                            style={{ width: `${receivedPct}%` }}
                            className="h-full bg-amber-500 transition-opacity"
                          />
                        )}
                        {openPct > 0 && (
                          <div
                            style={{ width: `${openPct}%` }}
                            className="h-full bg-amber-300/35 border-r border-amber-300/60 transition-opacity"
                          />
                        )}
                      </div>
                      <span
                        className={`w-20 text-right font-mono text-xs tabular-nums shrink-0 ${
                          row.totalSpendExposureCents > 0
                            ? 'text-amber-300 font-medium'
                            : 'text-[#64748B]'
                        }`}
                      >
                        {formatCents(row.totalSpendExposureCents, currencySymbol)}
                      </span>
                    </div>

                    {/* Realized Average Margin Bar */}
                    <div className="md:col-span-4 flex items-center gap-3">
                      <span className="md:hidden text-[11px] text-[#94A3B8] w-14 shrink-0">
                        Margin
                      </span>
                      {hasMargin ? (
                        <div
                          className="flex-1 h-2.5 rounded-full bg-white/[0.06] overflow-hidden flex"
                          aria-hidden="true"
                        >
                          <div
                            style={{ width: `${marginBarPct}%` }}
                            className={`h-full rounded-full transition-opacity ${
                              isNegativeMargin ? 'bg-red-500/80' : 'bg-sage-500'
                            }`}
                          />
                        </div>
                      ) : (
                        <div className="flex-1 text-[11px] text-[#64748B] truncate">
                          {row.marginStatus === 'missing_cost'
                            ? 'Missing SKU cost'
                            : 'No sales in range'}
                        </div>
                      )}
                      <span
                        className={`w-16 text-right font-mono text-xs font-semibold tabular-nums shrink-0 ${
                          !hasMargin
                            ? 'text-[#64748B]'
                            : isNegativeMargin
                              ? 'text-red-400'
                              : 'text-sage-300'
                        }`}
                      >
                        {hasMargin ? `${(row.avgMarginPercent as number).toFixed(1)}%` : '—'}
                      </span>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          {/* Interactive Detail Readout */}
          {activeRow && (
            <div
              data-testid="supplier-comparison-readout"
              className="px-4 py-3 border-t border-white/[0.08] bg-white/[0.02] flex flex-wrap items-center justify-between gap-2 text-xs"
            >
              <div className="flex flex-wrap items-center gap-2 text-[#CBD5E1]">
                <span className="font-semibold text-[#F1F5F9]">{activeRow.vendorName}</span>
                <span className="text-[#475569]" aria-hidden="true">
                  ·
                </span>
                <span className="text-[11px] font-mono tabular-nums text-[#94A3B8]">
                  {activeRow.assignedSkuCount} assigned SKU
                  {activeRow.assignedSkuCount === 1 ? '' : 's'}
                </span>
                {activeRow.leadTimeDays !== null && (
                  <>
                    <span className="text-[#475569]" aria-hidden="true">
                      ·
                    </span>
                    <span className="text-[11px] font-mono tabular-nums text-[#94A3B8]">
                      {activeRow.leadTimeDays}d lead
                    </span>
                  </>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono tabular-nums">
                <span className="text-amber-300">
                  Spend {formatCents(activeRow.totalSpendExposureCents, currencySymbol)}{' '}
                  <span className="text-[#94A3B8]">
                    ({formatCents(activeRow.receivedSpendCents, currencySymbol)} rcvd +{' '}
                    {formatCents(activeRow.openCommitmentCents, currencySymbol)} open)
                  </span>
                </span>
                <span className="text-[#475569]" aria-hidden="true">
                  ·
                </span>
                <span className="text-[#CBD5E1]">
                  Sales {formatCents(activeRow.coveredSalesCents, currencySymbol)} / COGS{' '}
                  {formatCents(activeRow.estimatedCogsCents, currencySymbol)}
                </span>
                <span className="text-[#475569]" aria-hidden="true">
                  ·
                </span>
                <span
                  className={
                    activeRow.avgMarginPercent === null
                      ? 'text-[#94A3B8]'
                      : activeRow.avgMarginPercent < 0
                        ? 'text-red-400 font-semibold'
                        : 'text-sage-300 font-semibold'
                  }
                >
                  {activeRow.avgMarginPercent !== null
                    ? `Profit ${formatCents(activeRow.grossProfitCents, currencySymbol)} (${activeRow.avgMarginPercent.toFixed(1)}%, ${activeRow.costedSoldUnits} unit${activeRow.costedSoldUnits === 1 ? '' : 's'})`
                    : activeRow.marginStatus === 'missing_cost'
                      ? `${activeRow.uncostedSoldUnits} sold unit${activeRow.uncostedSoldUnits === 1 ? '' : 's'} missing SKU cost`
                      : 'No costed sales in range'}
                </span>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
