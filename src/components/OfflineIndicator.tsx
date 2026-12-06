import { AlertTriangle, RefreshCw, WifiOff, X } from 'lucide-react';
import { StockReconciliationNotice } from '../lib/offlineQueue';

interface OfflineIndicatorProps {
  isOnline: boolean;
  pendingCount: number;
  syncing: boolean;
  syncError: string | null;
  reconciliations: StockReconciliationNotice[];
  onSyncNow: () => void;
  onDismissReconciliations: () => void;
}

export function OfflineIndicator({
  isOnline,
  pendingCount,
  syncing,
  syncError,
  reconciliations,
  onSyncNow,
  onDismissReconciliations,
}: OfflineIndicatorProps) {
  if (isOnline && pendingCount === 0 && reconciliations.length === 0 && !syncError) {
    return null;
  }

  return (
    <div className="no-print fixed bottom-4 left-4 z-40 flex flex-col gap-2 max-w-sm">
      {!isOnline && (
        <div className="flex items-center gap-2.5 px-3.5 py-2.5 rounded-lg glass-modal border border-amber-500/60 text-xs text-[#F1F5F9]">
          <WifiOff className="w-4 h-4 text-amber-400 shrink-0" />
          <span>
            Offline Mode — Cached catalog active
            {pendingCount > 0 ? ` · ${pendingCount} queued` : ''}
          </span>
        </div>
      )}

      {isOnline && pendingCount > 0 && (
        <div className="flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-lg glass-modal border border-amber-500/60 text-xs text-[#F1F5F9]">
          <div className="flex items-center gap-2 min-w-0">
            <RefreshCw className={`w-3.5 h-3.5 text-amber-400 shrink-0 ${syncing ? 'animate-spin' : ''}`} />
            <span className="truncate">
              {syncing
                ? `Syncing ${pendingCount} offline ${pendingCount === 1 ? 'sale' : 'sales'}...`
                : `${pendingCount} offline ${pendingCount === 1 ? 'sale' : 'sales'} pending sync`}
            </span>
          </div>
          {!syncing && (
            <button
              type="button"
              onClick={onSyncNow}
              className="px-2.5 py-1 rounded bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-[11px] shrink-0 cursor-pointer whitespace-nowrap"
            >
              Sync Now
            </button>
          )}
        </div>
      )}

      {syncError && isOnline && pendingCount > 0 && (
        <div className="px-3.5 py-2 rounded-lg bg-red-500/15 backdrop-blur-md border border-red-500/40 text-xs text-red-200 shadow-lg">
          {syncError}
        </div>
      )}

      {reconciliations.length > 0 && (
        <div className="p-3 rounded-lg glass-modal border border-amber-500/50 text-xs text-[#CBD5E1] space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 font-medium text-amber-400">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              <span>Offline Stock Reconciliation</span>
            </div>
            <button
              type="button"
              onClick={onDismissReconciliations}
              className="text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer"
              aria-label="Dismiss reconciliation alert"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <p className="text-[11px] text-[#94A3B8]">
            {reconciliations.length === 1
              ? `${reconciliations[0].name} (${reconciliations[0].sku}) sold offline above server stock and was clamped to 0.`
              : `${reconciliations.length} offline line items sold above server stock and were clamped to 0. Verify shelf counts in Inventory.`}
          </p>
        </div>
      )}
    </div>
  );
}
