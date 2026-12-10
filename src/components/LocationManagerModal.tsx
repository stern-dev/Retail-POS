import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Archive,
  Building2,
  Check,
  Edit2,
  MapPin,
  Plus,
  RotateCcw,
  Store as StoreIcon,
  Trash2,
  Warehouse,
  X,
} from 'lucide-react';
import { SCHEMA_LIMITS, StoreLocation, StoreLocationKind } from '../types/pos';
import { getLocationKindLabel, sanitizeLocationCode } from '../lib/stockTransfers';
import {
  createStoreLocation,
  deleteStoreLocation,
  updateStoreLocation,
} from '../services/stockTransferService';

interface LocationManagerModalProps {
  storeId: string;
  storeName: string;
  locations: StoreLocation[];
  isOnline: boolean;
  onChanged: () => void;
  onClose: () => void;
}

export function LocationManagerModal({
  storeId,
  storeName,
  locations,
  isOnline,
  onChanged,
  onClose,
}: LocationManagerModalProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [kind, setKind] = useState<StoreLocationKind>('warehouse');
  const [address, setAddress] = useState('');
  const [saving, setSaving] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const resetForm = () => {
    setEditingId(null);
    setName('');
    setCode('');
    setKind('warehouse');
    setAddress('');
    setError(null);
  };

  const startEdit = (loc: StoreLocation) => {
    setEditingId(loc.id);
    setName(loc.name);
    setCode(loc.code);
    setKind(loc.kind);
    setAddress(loc.address || '');
    setError(null);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isOnline || saving) return;
    const cleanName = name.trim();
    if (!cleanName) {
      setError('Enter a location or warehouse name.');
      return;
    }

    setSaving(true);
    setError(null);
    try {
      const target = editingId ? locations.find((l) => l.id === editingId) : null;
      if (editingId && target) {
        await updateStoreLocation(storeId, editingId, {
          name: cleanName,
          code: sanitizeLocationCode(code, cleanName),
          kind,
          address: address.trim(),
          active: target.active,
          isPrimary: target.isPrimary,
          storeName,
        });
      } else {
        await createStoreLocation(storeId, {
          name: cleanName,
          code: sanitizeLocationCode(code, cleanName),
          kind,
          address: address.trim(),
        });
      }
      resetForm();
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save location.');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (loc: StoreLocation) => {
    if (!isOnline || saving || loc.isPrimary) return;
    setSaving(true);
    setError(null);
    try {
      await updateStoreLocation(storeId, loc.id, {
        name: loc.name,
        code: loc.code,
        kind: loc.kind,
        address: loc.address,
        active: !loc.active,
        isPrimary: false,
      });
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update location status.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (locationId: string) => {
    if (!isOnline || saving) return;
    setSaving(true);
    setError(null);
    try {
      await deleteStoreLocation(storeId, locationId);
      setConfirmDeleteId(null);
      if (editingId === locationId) resetForm();
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete location.');
    } finally {
      setSaving(false);
    }
  };

  const modalContent = (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Manage Store Locations and Warehouses"
    >
      <div className="w-full max-w-2xl max-h-[88vh] flex flex-col rounded-2xl glass-elevated border overflow-hidden shadow-2xl">
        <div className="px-6 py-4 border-b border-white/[0.08] flex items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Building2 className="w-5 h-5 text-amber-400 shrink-0" aria-hidden="true" />
              <h2 className="text-base font-semibold text-[#F1F5F9]">
                Store Locations & Warehouses
              </h2>
            </div>
            <p className="text-xs text-[#94A3B8] mt-0.5">
              Configure retail storefronts and storage hubs for stock movement tracking.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close location manager"
            className="p-2 rounded-lg text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-white/[0.06] cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-6 space-y-5">
          {error && (
            <div
              role="alert"
              className="px-4 py-3 rounded-lg bg-red-500/10 border border-red-500/30 text-xs text-red-300"
            >
              {error}
            </div>
          )}

          {/* Add / Edit Location Form */}
          <form
            onSubmit={(e) => void handleSave(e)}
            className="p-4 rounded-xl bg-[#0D1015]/90 border border-white/[0.08] space-y-3"
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold text-[#F1F5F9]">
                {editingId ? 'Edit Location' : 'Add Warehouse or Storefront'}
              </h3>
              {editingId && (
                <button
                  type="button"
                  onClick={resetForm}
                  className="text-xs text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer"
                >
                  Cancel Edit
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
              <div className="sm:col-span-5">
                <label className="block text-[11px] text-[#94A3B8] mb-1">Location Name</label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  maxLength={SCHEMA_LIMITS.LOCATION_NAME_MAX}
                  placeholder="e.g. Northside Warehouse"
                  aria-label="Location name"
                  className="w-full px-3 py-2 rounded-lg glass-inset border text-xs text-[#F1F5F9] focus:outline-none focus:border-amber-500"
                />
              </div>

              <div className="sm:col-span-3">
                <label className="block text-[11px] text-[#94A3B8] mb-1">Site Code</label>
                <input
                  type="text"
                  value={code}
                  onChange={(e) => setCode(e.target.value.toUpperCase())}
                  maxLength={SCHEMA_LIMITS.LOCATION_CODE_MAX}
                  placeholder="WH-NORTH"
                  aria-label="Location site code"
                  className="w-full px-3 py-2 rounded-lg glass-inset border text-xs font-mono text-[#F1F5F9] focus:outline-none focus:border-amber-500"
                />
              </div>

              <div className="sm:col-span-4">
                <label className="block text-[11px] text-[#94A3B8] mb-1">Type</label>
                <select
                  value={kind}
                  onChange={(e) => setKind(e.target.value as StoreLocationKind)}
                  aria-label="Location type"
                  className="w-full px-3 py-2 rounded-lg glass-inset border text-xs text-[#F1F5F9] focus:outline-none focus:border-amber-500"
                >
                  <option value="warehouse">Warehouse</option>
                  <option value="storefront">Storefront</option>
                </select>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-end gap-3">
              <div className="flex-1">
                <label className="block text-[11px] text-[#94A3B8] mb-1">
                  Address or Dock Note (Optional)
                </label>
                <input
                  type="text"
                  value={address}
                  onChange={(e) => setAddress(e.target.value)}
                  maxLength={SCHEMA_LIMITS.LOCATION_ADDRESS_MAX}
                  placeholder="e.g. 420 Industrial Way, Bay 3"
                  aria-label="Location address"
                  className="w-full px-3 py-2 rounded-lg glass-inset border text-xs text-[#F1F5F9] focus:outline-none focus:border-amber-500"
                />
              </div>

              <button
                type="submit"
                disabled={!isOnline || saving || !name.trim()}
                data-testid="location-save-btn"
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-slate-950 font-semibold text-xs whitespace-nowrap shrink-0 cursor-pointer"
              >
                {editingId ? <Check className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
                {saving ? 'Saving...' : editingId ? 'Save Changes' : 'Add Location'}
              </button>
            </div>
          </form>

          {/* Saved Locations List */}
          <div className="rounded-xl border border-white/[0.08] bg-[#0D1015]/70 divide-y divide-white/[0.06]">
            {locations.map((loc) => (
              <div
                key={loc.id}
                data-testid={`location-row-${loc.id}`}
                className="px-4 py-3 flex flex-wrap items-center justify-between gap-3"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex items-center gap-2 text-xs">
                    {loc.kind === 'warehouse' ? (
                      <Warehouse className="w-3.5 h-3.5 text-amber-400 shrink-0" aria-hidden="true" />
                    ) : (
                      <StoreIcon className="w-3.5 h-3.5 text-sage-400 shrink-0" aria-hidden="true" />
                    )}
                    <span className="font-medium text-[#F1F5F9]">{loc.name}</span>
                    <span className="font-mono text-[#94A3B8]">{loc.code}</span>
                    <span aria-hidden="true" className="text-[#64748B]">
                      ·
                    </span>
                    <span className="text-[#94A3B8]">{getLocationKindLabel(loc.kind)}</span>
                    {loc.isPrimary && (
                      <>
                        <span aria-hidden="true" className="text-[#64748B]">
                          ·
                        </span>
                        <span className="text-sage-400 font-medium">Primary POS Hub</span>
                      </>
                    )}
                    {!loc.active && (
                      <>
                        <span aria-hidden="true" className="text-[#64748B]">
                          ·
                        </span>
                        <span className="text-[#64748B]">Archived</span>
                      </>
                    )}
                  </div>
                  {loc.address && (
                    <p className="text-[11px] text-[#64748B] flex items-center gap-1 pl-5">
                      <MapPin className="w-3 h-3 shrink-0" aria-hidden="true" />
                      <span>{loc.address}</span>
                    </p>
                  )}
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={!isOnline || saving}
                    onClick={() => startEdit(loc)}
                    className="p-1.5 rounded text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-white/[0.06] cursor-pointer"
                    aria-label={`Edit ${loc.name}`}
                  >
                    <Edit2 className="w-3.5 h-3.5" />
                  </button>
                  {!loc.isPrimary && (
                    <>
                      <button
                        type="button"
                        disabled={!isOnline || saving}
                        onClick={() => void handleToggleActive(loc)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded glass-surface border text-[11px] font-medium text-[#CBD5E1] hover:text-[#F1F5F9] whitespace-nowrap cursor-pointer"
                      >
                        {loc.active ? (
                          <>
                            <Archive className="w-3 h-3" aria-hidden="true" />
                            Archive
                          </>
                        ) : (
                          <>
                            <RotateCcw className="w-3 h-3" aria-hidden="true" />
                            Restore
                          </>
                        )}
                      </button>
                      {confirmDeleteId === loc.id ? (
                        <button
                          type="button"
                          disabled={!isOnline || saving}
                          onClick={() => void handleDelete(loc.id)}
                          className="px-2.5 py-1 rounded bg-red-500/20 text-red-300 text-[11px] font-medium whitespace-nowrap cursor-pointer"
                        >
                          Confirm Delete
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={!isOnline || saving}
                          onClick={() => setConfirmDeleteId(loc.id)}
                          className="p-1.5 rounded text-[#64748B] hover:text-red-400 cursor-pointer"
                          aria-label={`Delete ${loc.name}`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
}
