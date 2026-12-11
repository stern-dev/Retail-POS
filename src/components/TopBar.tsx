import { signOut } from 'firebase/auth';
import { LogOut, ScanBarcode, Settings } from 'lucide-react';
import { auth } from '../lib/firebase';
import { Shift, Store, StoreRole, WorkspaceTab } from '../types/pos';

interface TopBarProps {
  store: Store;
  userRole: StoreRole;
  activeTab: WorkspaceTab;
  onSelectTab: (tab: WorkspaceTab) => void;
  activeShift: Shift | null;
  lowStockCount: number;
  externalScannerActive?: boolean;
  onOpenScannerHub?: () => void;
  onOpenShiftModal: () => void;
  onOpenSettingsModal: () => void;
}

export function TopBar({
  store,
  userRole,
  activeTab,
  onSelectTab,
  activeShift,
  lowStockCount,
  externalScannerActive = false,
  onOpenScannerHub,
  onOpenShiftModal,
  onOpenSettingsModal,
}: TopBarProps) {
  const isCashier = userRole === 'cashier';

  const navItems: Array<{ id: WorkspaceTab; label: string }> = isCashier
    ? [
        { id: 'register', label: 'Register' },
        { id: 'inventory', label: lowStockCount > 0 ? `Inventory (${lowStockCount})` : 'Inventory' },
        { id: 'customers', label: 'Customers' },
        { id: 'orders', label: 'Orders' },
      ]
    : [
        { id: 'register', label: 'Register' },
        { id: 'inventory', label: lowStockCount > 0 ? `Inventory (${lowStockCount})` : 'Inventory' },
        { id: 'customers', label: 'Customers' },
        { id: 'orders', label: 'Orders' },
        { id: 'analytics', label: 'Analytics' },
      ];

  return (
    <header className="no-print relative z-20 h-14 px-6 glass-header border-b flex items-center justify-between gap-8 shrink-0">
      {/* Zone 1: Single-line Store Wordmark */}
      {isCashier ? (
        <div className="flex items-center text-base font-semibold tracking-tight text-[#F1F5F9] whitespace-nowrap shrink-0">
          <span className="truncate max-w-[200px]">{store.name}</span>
        </div>
      ) : (
        <button
          type="button"
          onClick={onOpenSettingsModal}
          className="flex items-center gap-2 text-left text-base font-semibold tracking-tight text-[#F1F5F9] hover:text-amber-400 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          title="Store settings"
        >
          <span className="truncate max-w-[200px]">{store.name}</span>
          <Settings className="w-3.5 h-3.5 text-[#64748B]" />
        </button>
      )}

      {/* Zone 2: Single-line workspace navigation links */}
      <nav className="flex items-center gap-6 overflow-x-auto">
        {navItems.map((item) => {
          const active = activeTab === item.id;
          const activeTextClass =
            item.id === 'inventory' || item.id === 'customers'
              ? 'text-sage-300'
              : item.id === 'orders'
                ? 'text-terracotta-300'
                : 'text-amber-400';
          const activeBarClass =
            item.id === 'inventory' || item.id === 'customers'
              ? 'bg-sage-400'
              : item.id === 'orders'
                ? 'bg-terracotta-400'
                : 'bg-amber-400';

          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectTab(item.id)}
              className={`relative py-4 text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                active ? activeTextClass : 'text-[#94A3B8] hover:text-[#F1F5F9]'
              }`}
            >
              {item.label}
              {active && (
                <span className={`absolute inset-x-0 bottom-0 h-0.5 ${activeBarClass}`} />
              )}
            </button>
          );
        })}
      </nav>

      {/* Zone 3: Scanners + Primary Shift Action (+ Sign Out for Cashier) */}
      <div className="flex items-center gap-2.5 shrink-0">
        {onOpenScannerHub && (
          <button
            type="button"
            data-testid="topbar-scanners-btn"
            onClick={onOpenScannerHub}
            title="Pair phone camera, USB/Bluetooth gun, or serial barcode scanner"
            className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              externalScannerActive
                ? 'glass-surface border-emerald-500/45 text-emerald-300 hover:border-emerald-400'
                : 'glass-surface border-[#242936] text-[#CBD5E1] hover:border-amber-500/60 hover:text-[#F1F5F9]'
            }`}
          >
            <ScanBarcode className="w-3.5 h-3.5 text-amber-400 shrink-0" />
            <span>Scanners</span>
            {externalScannerActive && (
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" aria-hidden="true" />
            )}
          </button>
        )}
        {isCashier && (
          <button
            type="button"
            onClick={() => signOut(auth)}
            title="Sign Out"
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#242936] text-xs text-[#94A3B8] hover:text-red-400 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Sign Out</span>
          </button>
        )}
        <button
          type="button"
          onClick={onOpenShiftModal}
          className={`px-4 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            activeShift
              ? 'glass-surface border border-sage-500/50 text-sage-300 hover:border-sage-400'
              : 'bg-amber-500 text-slate-950 hover:bg-amber-400'
          }`}
        >
          {activeShift ? 'Close Shift' : 'Open Shift'}
        </button>
      </div>
    </header>
  );
}
