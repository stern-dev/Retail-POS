import { Shift, Store, WorkspaceTab } from '../types/pos';
import { Settings } from 'lucide-react';

interface TopBarProps {
  store: Store;
  activeTab: WorkspaceTab;
  onSelectTab: (tab: WorkspaceTab) => void;
  activeShift: Shift | null;
  lowStockCount: number;
  onOpenShiftModal: () => void;
  onOpenSettingsModal: () => void;
}

export function TopBar({
  store,
  activeTab,
  onSelectTab,
  activeShift,
  lowStockCount,
  onOpenShiftModal,
  onOpenSettingsModal,
}: TopBarProps) {
  const navItems: Array<{ id: WorkspaceTab; label: string }> = [
    { id: 'register', label: 'Register' },
    { id: 'inventory', label: lowStockCount > 0 ? `Inventory (${lowStockCount})` : 'Inventory' },
    { id: 'orders', label: 'Orders' },
    { id: 'analytics', label: 'Analytics' },
  ];

  return (
    <header className="no-print h-14 px-6 bg-[#11141A] border-b border-[#242936] flex items-center justify-between gap-8 shrink-0">
      {/* Zone 1: Single-line Store Wordmark */}
      <button
        type="button"
        onClick={onOpenSettingsModal}
        className="flex items-center gap-2 text-left text-base font-semibold tracking-tight text-[#F1F5F9] hover:text-amber-400 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        title="Store settings"
      >
        <span className="truncate max-w-[200px]">{store.name}</span>
        <Settings className="w-3.5 h-3.5 text-[#64748B]" />
      </button>

      {/* Zone 2: 4 single-line workspace navigation links */}
      <nav className="flex items-center gap-6 overflow-x-auto">
        {navItems.map((item) => {
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectTab(item.id)}
              className={`relative py-4 text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                active
                  ? 'text-amber-400'
                  : 'text-[#94A3B8] hover:text-[#F1F5F9]'
              }`}
            >
              {item.label}
              {active && (
                <span className="absolute inset-x-0 bottom-0 h-0.5 bg-amber-400" />
              )}
            </button>
          );
        })}
      </nav>

      {/* Zone 3: Primary Shift Action */}
      <div className="flex items-center gap-3 shrink-0">
        <button
          type="button"
          onClick={onOpenShiftModal}
          className={`px-4 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            activeShift
              ? 'bg-[#171B23] border border-[#242936] text-[#F1F5F9] hover:border-amber-500/60'
              : 'bg-amber-500 text-slate-950 hover:bg-amber-400'
          }`}
        >
          {activeShift ? 'Close Shift' : 'Open Shift'}
        </button>
      </div>
    </header>
  );
}
