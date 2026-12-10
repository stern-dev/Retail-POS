import { useCallback, useEffect, useMemo, useState } from 'react';
import { DocumentData, QueryDocumentSnapshot } from 'firebase/firestore';
import { AlertTriangle, History, RefreshCw, RotateCcw, Search } from 'lucide-react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import {
  AUDIT_ACTION_LABELS,
  AUDIT_SECTION_LABELS,
  filterStoreActivityAuditEntries,
  formatAuditTimestamp,
} from '../lib/settingsAudit';
import { fetchStoreActivityAuditPage } from '../services/posService';
import { StoreActivityAuditEntry, StoreActivityAuditSection } from '../types/pos';

interface StoreActivityAuditTabProps {
  storeId: string;
}

const SECTION_FILTER_OPTIONS: Array<{
  id: 'all' | StoreActivityAuditSection;
  label: string;
}> = [
  { id: 'all', label: 'All Activity' },
  { id: 'staffing', label: 'Staffing' },
  { id: 'general', label: 'General' },
  { id: 'loyalty', label: 'Loyalty' },
  { id: 'receipt', label: 'Receipt Branding' },
  { id: 'staff', label: 'Staff Management' },
];

function getSectionAccentClass(section: StoreActivityAuditSection): string {
  switch (section) {
    case 'staffing':
      return 'text-amber-300';
    case 'loyalty':
      return 'text-sage-400';
    case 'receipt':
      return 'text-terracotta-300';
    case 'staff':
      return 'text-emerald-400';
    default:
      return 'text-[#CBD5E1]';
  }
}

export function StoreActivityAuditTab({ storeId }: StoreActivityAuditTabProps) {
  const isOnline = useOnlineStatus();
  const [entries, setEntries] = useState<StoreActivityAuditEntry[]>([]);
  const [lastDoc, setLastDoc] = useState<QueryDocumentSnapshot<DocumentData> | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [offlineFallback, setOfflineFallback] = useState(false);

  const [sectionFilter, setSectionFilter] = useState<'all' | StoreActivityAuditSection>('all');
  const [search, setSearch] = useState('');

  const loadInitial = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const page = await fetchStoreActivityAuditPage(storeId, null, 50);
      setEntries(page.entries);
      setLastDoc(page.lastDoc);
      setHasMore(page.hasMore);
      setOfflineFallback(page.fromOfflineFallback);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load activity audit log.');
    } finally {
      setLoading(false);
    }
  }, [storeId]);

  useEffect(() => {
    void loadInitial();
  }, [loadInitial]);

  const handleLoadMore = async () => {
    if (!hasMore || !lastDoc || loadingMore) return;
    setLoadingMore(true);
    setError(null);
    try {
      const page = await fetchStoreActivityAuditPage(storeId, lastDoc, 50);
      setEntries((prev) => [...prev, ...page.entries]);
      setLastDoc(page.lastDoc);
      setHasMore(page.hasMore);
      setOfflineFallback(page.fromOfflineFallback);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load older audit entries.');
    } finally {
      setLoadingMore(false);
    }
  };

  const filtered = useMemo(
    () =>
      filterStoreActivityAuditEntries(entries, {
        section: sectionFilter,
        search,
      }),
    [entries, sectionFilter, search],
  );

  const hasActiveFilters = sectionFilter !== 'all' || search.trim().length > 0;

  const resetFilters = () => {
    setSectionFilter('all');
    setSearch('');
  };

  return (
    <div
      data-testid="activity-audit-tab"
      className="p-6 space-y-4 max-h-[72vh] overflow-y-auto"
    >
      {/* Header & Controls */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-[#F1F5F9]">Staff Activity Audit</h3>
          <p className="text-xs text-[#64748B]">
            Immutable record of Store Settings updates, staffing ratio adjustments, and team changes.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadInitial()}
          disabled={loading || !isOnline}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg glass-surface border text-xs font-medium text-[#CBD5E1] hover:text-[#F1F5F9] disabled:opacity-40 cursor-pointer whitespace-nowrap shrink-0 self-start sm:self-auto"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
      </div>

      {/* Filter Toolbar */}
      <div className="space-y-2.5">
        <div className="flex flex-col sm:flex-row gap-2.5">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-[#64748B] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              data-testid="activity-audit-search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search actor email, setting, or value..."
              aria-label="Search activity audit log"
              className="w-full pl-9 pr-3.5 py-2 rounded-lg glass-inset border text-xs text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-amber-500"
            />
          </div>
        </div>

        <div
          role="group"
          aria-label="Filter audit entries by section"
          className="flex flex-wrap items-center gap-1 p-1 rounded-lg glass-inset border"
        >
          {SECTION_FILTER_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              data-testid={`activity-audit-filter-${opt.id}`}
              onClick={() => setSectionFilter(opt.id)}
              aria-pressed={sectionFilter === opt.id}
              className={`px-2.5 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                sectionFilter === opt.id
                  ? 'bg-amber-500 text-slate-950 font-semibold'
                  : 'text-[#94A3B8] hover:text-[#F1F5F9]'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#94A3B8]">
          <span className="font-mono tabular-nums text-[#CBD5E1]">
            Showing {filtered.length} of {entries.length} loaded
          </span>
          {hasActiveFilters && (
            <>
              <span aria-hidden="true">·</span>
              <button
                type="button"
                onClick={resetFilters}
                className="text-amber-400 hover:text-amber-300 font-medium cursor-pointer"
              >
                Clear filters
              </button>
            </>
          )}
        </div>
      </div>

      {(!isOnline || offlineFallback) && (
        <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/30 text-xs text-amber-300 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>Offline mode active. Reconnect to view the store activity audit trail.</span>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-xs text-red-300 flex items-center justify-between gap-3"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void loadInitial()}
            className="px-2.5 py-1 rounded bg-red-500/20 text-red-200 hover:bg-red-500/30 font-medium cursor-pointer whitespace-nowrap"
          >
            Retry
          </button>
        </div>
      )}

      {/* Audit Entries List */}
      {loading ? (
        <div className="space-y-3">
          {Array.from({ length: 3 }).map((_, idx) => (
            <div key={idx} className="p-4 rounded-xl glass-inset border space-y-2 animate-pulse">
              <div className="flex items-center justify-between gap-3">
                <div className="h-3.5 w-48 rounded bg-white/10" />
                <div className="h-3 w-28 rounded bg-white/10" />
              </div>
              <div className="h-3 w-36 rounded bg-white/10" />
              <div className="h-12 w-full rounded bg-white/5" />
            </div>
          ))}
        </div>
      ) : entries.length === 0 ? (
        <div className="py-12 px-4 rounded-xl glass-inset border text-center">
          <History className="w-6 h-6 text-[#64748B] mx-auto mb-2" />
          <p className="text-sm font-medium text-[#CBD5E1]">No configuration activity recorded yet</p>
          <p className="text-xs text-[#64748B] mt-1 max-w-md mx-auto">
            Saves to General, Loyalty, Staffing Ratios, Receipt Branding, and Staff Management actions will appear here with before/after diffs.
          </p>
        </div>
      ) : filtered.length === 0 ? (
        <div className="py-10 px-4 rounded-xl glass-inset border text-center">
          <p className="text-xs text-[#94A3B8]">
            No activity entries match your current section filter or search query.
          </p>
          <button
            type="button"
            onClick={resetFilters}
            className="mt-3 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg glass-surface border text-xs font-medium text-amber-300 hover:border-amber-500/60 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset Filters</span>
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          {filtered.map((entry) => {
            const sectionLabel = AUDIT_SECTION_LABELS[entry.section] ?? entry.section;
            const actionLabel = AUDIT_ACTION_LABELS[entry.action] ?? entry.action;
            const roleLabel = entry.actorRole === 'owner' ? 'Owner' : 'Manager';

            return (
              <article
                key={entry.id}
                data-testid={`activity-audit-entry-${entry.id}`}
                className="rounded-xl glass-inset border overflow-hidden"
              >
                <div className="px-4 py-3 flex flex-wrap items-start justify-between gap-2 border-b border-white/[0.06]">
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-1.5 text-xs">
                      <span className={`font-semibold ${getSectionAccentClass(entry.section)}`}>
                        {sectionLabel}
                      </span>
                      <span aria-hidden="true" className="text-[#475569]">
                        ·
                      </span>
                      <span className="text-[#94A3B8]">{actionLabel}</span>
                    </div>
                    <p className="text-sm font-medium text-[#F1F5F9] break-words">
                      {entry.summary}
                    </p>
                    <p className="text-[11px] text-[#94A3B8] flex flex-wrap items-center gap-1.5">
                      <span className="text-[#CBD5E1]">{entry.actorEmail}</span>
                      <span aria-hidden="true" className="text-[#475569]">
                        ·
                      </span>
                      <span>{roleLabel}</span>
                    </p>
                  </div>

                  <time className="font-mono tabular-nums text-[11px] text-[#94A3B8] whitespace-nowrap shrink-0">
                    {formatAuditTimestamp(entry.createdAt)}
                  </time>
                </div>

                {/* Before / After Diffs */}
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-white/[0.05] text-[10px] uppercase tracking-wider text-[#64748B] bg-white/[0.015]">
                        <th className="py-1.5 px-4 font-medium w-1/3">Field</th>
                        <th className="py-1.5 px-4 font-medium w-1/3">Previous</th>
                        <th className="py-1.5 px-4 font-medium w-1/3">Updated</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.04]">
                      {entry.changes.map((diff, idx) => (
                        <tr key={`${entry.id}-diff-${idx}`}>
                          <td className="py-2 px-4 font-medium text-[#CBD5E1] align-top">
                            {diff.field}
                          </td>
                          <td className="py-2 px-4 font-mono tabular-nums text-[#94A3B8] break-words align-top">
                            {diff.before}
                          </td>
                          <td className="py-2 px-4 font-mono tabular-nums text-[#F1F5F9] break-words align-top">
                            {diff.after}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {hasMore && (
        <div className="flex justify-center pt-1">
          <button
            type="button"
            onClick={() => void handleLoadMore()}
            disabled={loadingMore || !isOnline}
            className="px-4 py-2 rounded-lg glass-surface border text-xs font-medium text-[#CBD5E1] hover:text-[#F1F5F9] disabled:opacity-40 cursor-pointer"
          >
            {loadingMore ? 'Loading older entries...' : 'Load Older Entries'}
          </button>
        </div>
      )}
    </div>
  );
}
