import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Flame,
  Minus,
  Plus,
  RotateCcw,
  Users,
} from 'lucide-react';
import {
  MAX_ORDERS_PER_STAFF,
  MIN_ORDERS_PER_STAFF,
  sanitizeOrdersPerStaff,
  StaffingLoadLevel,
  StaffingRequirementsSummary,
} from '../lib/revenueProjections';

interface StaffingRequirementsSectionProps {
  staffing: StaffingRequirementsSummary;
  hasBaselineOrders: boolean;
  selectedDateKey: string | null;
  onSelectDateKey: (dateKey: string) => void;
  onChangeOrdersPerStaff: (nextRatio: number) => void;
  onResetToStoreSettings: () => void;
}

function renderLoadCell(loadLevel: StaffingLoadLevel) {
  switch (loadLevel) {
    case 'peak':
      return (
        <span className="inline-flex items-center gap-1.5 font-medium text-amber-300">
          <Flame className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          Peak
        </span>
      );
    case 'busy':
      return (
        <span className="inline-flex items-center gap-1.5 font-medium text-terracotta-300">
          <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          Busy
        </span>
      );
    case 'steady':
      return (
        <span className="inline-flex items-center gap-1.5 font-medium text-sage-400">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          Steady
        </span>
      );
    case 'light':
      return <span className="text-[#94A3B8]">Light</span>;
    default:
      return <span className="text-[#64748B]">—</span>;
  }
}

export function StaffingRequirementsSection({
  staffing,
  hasBaselineOrders,
  selectedDateKey,
  onSelectDateKey,
  onChangeOrdersPerStaff,
  onResetToStoreSettings,
}: StaffingRequirementsSectionProps) {
  const [draftRatio, setDraftRatio] = useState<string>(String(staffing.ordersPerStaff));

  useEffect(() => {
    setDraftRatio(String(staffing.ordersPerStaff));
  }, [staffing.ordersPerStaff]);

  const commitRatio = (rawVal: number) => {
    const clean = sanitizeOrdersPerStaff(rawVal);
    setDraftRatio(String(clean));
    onChangeOrdersPerStaff(clean);
  };

  return (
    <div
      data-testid="staffing-requirements-section"
      className="pt-5 border-t border-white/[0.08] space-y-4"
    >
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-semibold text-[#F1F5F9] inline-flex items-center gap-2">
              <Users className="w-4 h-4 text-amber-400 shrink-0" aria-hidden="true" />
              Staffing Requirements
            </h3>
            {staffing.isWhatIfOverride ? (
              <span
                data-testid="staffing-mode-indicator"
                className="text-[11px] font-medium text-amber-300"
              >
                · Temporary what-if override
              </span>
            ) : (
              <span
                data-testid="staffing-mode-indicator"
                className="text-[11px] text-[#64748B]"
              >
                · Store Settings
                {staffing.hasCustomWeekdayOverrides ? ' (weekday overrides active)' : ''}
              </span>
            )}
          </div>
          <p className="text-xs text-[#94A3B8] mt-0.5">
            {hasBaselineOrders ? (
              <span className="font-mono tabular-nums">
                {staffing.totalWeeklyShifts} weekly shifts ({staffing.totalBaseShifts} base +{' '}
                {staffing.totalRushShifts} rush overlap) · avg {staffing.avgOrdersPerStaffShift}{' '}
                ord/shift · 1-staff min
              </span>
            ) : (
              'Recommended daily shift coverage will appear once historical orders are recorded.'
            )}
          </p>
        </div>

        {/* Temporary What-If Orders-Per-Staff Adjuster */}
        <div className="flex flex-wrap items-center gap-2.5">
          <label
            htmlFor="orders-per-staff-input"
            className="text-xs text-[#94A3B8] whitespace-nowrap"
          >
            {staffing.isWhatIfOverride ? 'What-If Orders / Staff' : 'Orders / Staff'}
          </label>
          <div className="inline-flex items-center rounded-lg glass-inset border">
            <button
              type="button"
              onClick={() => commitRatio(staffing.ordersPerStaff - 5)}
              disabled={staffing.ordersPerStaff <= MIN_ORDERS_PER_STAFF}
              aria-label="Decrease orders per staff"
              className="px-2.5 py-1.5 text-[#CBD5E1] hover:text-[#F1F5F9] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors"
            >
              <Minus className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
            <input
              id="orders-per-staff-input"
              data-testid="orders-per-staff-input"
              type="number"
              min={MIN_ORDERS_PER_STAFF}
              max={MAX_ORDERS_PER_STAFF}
              value={draftRatio}
              onChange={(e) => {
                const next = e.target.value;
                setDraftRatio(next);
                const parsed = Number.parseInt(next, 10);
                if (
                  Number.isFinite(parsed) &&
                  parsed >= MIN_ORDERS_PER_STAFF &&
                  parsed <= MAX_ORDERS_PER_STAFF
                ) {
                  onChangeOrdersPerStaff(parsed);
                }
              }}
              onBlur={() => {
                const parsed = Number.parseInt(draftRatio, 10);
                commitRatio(
                  Number.isFinite(parsed) ? parsed : staffing.defaultOrdersPerStaff,
                );
              }}
              className="w-12 py-1 text-center bg-transparent text-xs font-mono tabular-nums text-[#F1F5F9] focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
            />
            <button
              type="button"
              onClick={() => commitRatio(staffing.ordersPerStaff + 5)}
              disabled={staffing.ordersPerStaff >= MAX_ORDERS_PER_STAFF}
              aria-label="Increase orders per staff"
              className="px-2.5 py-1.5 text-[#CBD5E1] hover:text-[#F1F5F9] disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer transition-colors"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>
          {staffing.isWhatIfOverride && (
            <button
              type="button"
              onClick={onResetToStoreSettings}
              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg glass-surface border text-[11px] text-[#CBD5E1] hover:text-amber-300 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
            >
              <RotateCcw className="w-3 h-3" aria-hidden="true" />
              Reset to Store Settings
            </button>
          )}
        </div>
      </div>

      {/* 7-Day Staffing Schedule Table */}
      {!hasBaselineOrders ? (
        <div className="px-4 py-6 rounded-xl glass-inset border text-center text-xs text-[#64748B]">
          No transaction baseline available yet. Complete register orders to generate a 7-day
          staffing roster.
        </div>
      ) : (
        <div className="rounded-xl glass-inset border overflow-x-auto">
          <table
            aria-label="7-day staffing requirements breakdown"
            className="w-full text-left border-collapse text-xs min-w-[700px]"
          >
            <thead>
              <tr className="border-b border-white/[0.08] text-[#94A3B8]">
                <th className="py-2.5 px-4 font-medium">Day</th>
                <th className="py-2.5 px-3 text-right font-medium">Est. Orders</th>
                <th className="py-2.5 px-3 text-right font-medium">Target Ratio</th>
                <th className="py-2.5 px-3 text-right font-medium">Base</th>
                <th className="py-2.5 px-3 text-right font-medium">Rush Overlap</th>
                <th className="py-2.5 px-3 text-right font-medium">Total Shifts</th>
                <th className="py-2.5 px-3 font-medium">Rush Window</th>
                <th className="py-2.5 px-4 font-medium">Load</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06]">
              {staffing.dailyRows.map((row) => {
                const isSelected = selectedDateKey === row.dateKey;
                return (
                  <tr
                    key={row.dateKey}
                    data-testid={`staffing-row-${row.dateKey}`}
                    onClick={() => onSelectDateKey(row.dateKey)}
                    className={`transition-colors cursor-pointer ${
                      isSelected ? 'bg-white/[0.07]' : 'hover:bg-white/[0.03]'
                    }`}
                  >
                    <td className="py-2.5 px-4">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onSelectDateKey(row.dateKey);
                        }}
                        aria-pressed={isSelected}
                        className="text-left focus:outline-none focus-visible:underline cursor-pointer"
                      >
                        <span className="font-medium text-[#F1F5F9]">
                          {row.weekdayLong}, {row.dateLabel}
                        </span>
                        {row.isTomorrow && (
                          <span className="text-[11px] text-[#94A3B8] ml-1.5">· Tomorrow</span>
                        )}
                      </button>
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#CBD5E1]">
                      ~{row.roundedOrders}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                      <span className={row.isCustomRatio ? 'text-amber-300' : 'text-[#94A3B8]'}>
                        {row.targetOrdersPerStaff}/shift
                      </span>
                      {row.isCustomRatio && (
                        <span className="text-[10px] text-amber-300/90 ml-1">custom</span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#F1F5F9]">
                      {row.baseStaff}
                    </td>
                    <td
                      className={`py-2.5 px-3 text-right font-mono tabular-nums ${
                        row.rushStaff > 0 ? 'text-amber-300 font-medium' : 'text-[#64748B]'
                      }`}
                    >
                      {row.rushStaff > 0 ? `+${row.rushStaff}` : '0'}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-[#F1F5F9]">
                      {row.totalStaff}{' '}
                      <span className="font-normal text-[11px] text-[#64748B]">
                        ({row.ordersPerStaffActual}/ea)
                      </span>
                    </td>
                    <td className="py-2.5 px-3 font-mono tabular-nums text-[#94A3B8] whitespace-nowrap">
                      {row.rushWindowLabel ?? '—'}
                    </td>
                    <td className="py-2.5 px-4 whitespace-nowrap">{renderLoadCell(row.loadLevel)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
