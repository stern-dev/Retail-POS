import React, { useEffect, useState } from 'react';
import { collection, limit, onSnapshot, query, where } from 'firebase/firestore';
import { Check, Copy, MailPlus, RefreshCw, Shield, Trash2, UserCheck } from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { formatTimestamp } from '../lib/format';
import { StaffInvite, StaffRole, Store } from '../types/pos';
import {
  inviteStaffMember,
  removeStaffInvite,
  resendDeclinedInvite,
  updateStaffRole,
} from '../services/staffService';

interface StaffManagementTabProps {
  store: Store;
  ownerUid: string;
  ownerEmail: string;
}

export function StaffManagementTab({
  store,
  ownerUid,
  ownerEmail,
}: StaffManagementTabProps) {
  const [invites, setInvites] = useState<StaffInvite[]>([]);
  const [loading, setLoading] = useState(true);

  const [emailInput, setEmailInput] = useState('');
  const [roleInput, setRoleInput] = useState<StaffRole>('cashier');
  const [inviting, setInviting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);

  useEffect(() => {
    const path = 'staffInvites';
    const q = query(
      collection(db, path),
      where('ownerId', '==', ownerUid),
      where('storeId', '==', store.id),
      limit(50),
    );
    const unsubscribe = onSnapshot(
      q,
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<StaffInvite, 'id'>) }));
        list.sort((a, b) => {
          const aMs = a.createdAt ? a.createdAt.toDate().getTime() : 0;
          const bMs = b.createdAt ? b.createdAt.toDate().getTime() : 0;
          return bMs - aMs;
        });
        setInvites(list);
        setLoading(false);
      },
      (err) => {
        handleFirestoreError(err, OperationType.LIST, path);
      },
    );
    return unsubscribe;
  }, [ownerUid, store.id]);

  const actor = {
    uid: ownerUid,
    email: ownerEmail,
    role: 'owner' as const,
  };

  const handleSendInvite = async () => {
    setError(null);
    setNotice(null);
    setInviting(true);
    try {
      const created = await inviteStaffMember({
        store,
        ownerUid,
        invitedByEmail: ownerEmail,
        email: emailInput,
        role: roleInput,
        actor,
      });
      setEmailInput('');
      setNotice(
        `Invited ${created.email} as ${created.role === 'manager' ? 'Manager' : 'Cashier'}. Have them sign in with Google using this email to accept.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send staff invitation.');
    } finally {
      setInviting(false);
    }
  };

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      if (!inviting && emailInput.trim()) {
        void handleSendInvite();
      }
    }
  };

  const handleRoleChange = async (invite: StaffInvite, nextRole: StaffRole) => {
    setError(null);
    setNotice(null);
    setBusyId(invite.id);
    try {
      await updateStaffRole(invite, nextRole, actor);
      setNotice(`Updated ${invite.email} to ${nextRole === 'manager' ? 'Manager' : 'Cashier'}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update staff role.');
    } finally {
      setBusyId(null);
    }
  };

  const handleResend = async (invite: StaffInvite) => {
    setError(null);
    setNotice(null);
    setBusyId(invite.id);
    try {
      await resendDeclinedInvite(invite, store.name, actor);
      setNotice(`Re-opened invitation for ${invite.email}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to resend invitation.');
    } finally {
      setBusyId(null);
    }
  };

  const handleRemove = async (invite: StaffInvite) => {
    setError(null);
    setNotice(null);
    setBusyId(invite.id);
    try {
      await removeStaffInvite(invite, actor);
      setConfirmRemoveId(null);
      setNotice(`Removed access for ${invite.email}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to remove staff member.');
    } finally {
      setBusyId(null);
    }
  };

  const handleCopyInviteLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.origin);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      // ignore clipboard errors in restricted frames
    }
  };

  return (
    <div className="p-6 space-y-6 max-h-[72vh] overflow-y-auto">
      {/* Invite New Employee */}
      <div className="p-4 rounded-xl glass-inset border space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-[#F1F5F9]">Invite Employee by Google Email</h3>
            <p className="text-xs text-[#64748B]">
              Employees sign in with their invited Google email and accept the prompt to join.
            </p>
          </div>
          <button
            type="button"
            onClick={handleCopyInviteLink}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg glass-surface border text-xs text-[#CBD5E1] hover:border-amber-500/60 cursor-pointer whitespace-nowrap shrink-0"
          >
            {copiedLink ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copiedLink ? 'Link Copied' : 'Copy Sign-In Link'}</span>
          </button>
        </div>

        <div className="flex flex-col sm:flex-row gap-2.5">
          <input
            type="email"
            value={emailInput}
            onChange={(e) => setEmailInput(e.target.value)}
            onKeyDown={handleInputKeyDown}
            maxLength={120}
            placeholder="employee@company.com"
            aria-label="Employee email address"
            className="flex-1 px-3.5 py-2 rounded-lg glass-surface border text-sm text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-amber-500"
          />
          <select
            value={roleInput}
            onChange={(e) => setRoleInput(e.target.value as StaffRole)}
            aria-label="Assigned staff role"
            className="px-3.5 py-2 rounded-lg glass-surface border text-sm text-[#F1F5F9] focus:outline-none focus:border-amber-500"
          >
            <option value="cashier">Cashier (Limited)</option>
            <option value="manager">Manager (Full Access)</option>
          </select>
          <button
            type="button"
            disabled={inviting || !emailInput.trim()}
            onClick={() => void handleSendInvite()}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-45 disabled:pointer-events-none text-slate-950 font-semibold text-xs cursor-pointer whitespace-nowrap shrink-0"
          >
            <MailPlus className="w-3.5 h-3.5" />
            <span>{inviting ? 'Sending...' : 'Send Invite'}</span>
          </button>
        </div>

        <p className="text-[11px] text-[#64748B]">
          Cashier: Register, Shifts, &amp; Orders view only · Manager: Full catalog, refunds, analytics, &amp; store settings
        </p>

        {error && <p className="text-xs text-red-400">{error}</p>}
        {notice && <p className="text-xs text-emerald-400">{notice}</p>}
      </div>

      {/* Team Roster */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-[#F1F5F9]">Team &amp; Invitations</h3>
          <span className="text-xs font-mono tabular-nums text-[#64748B]">
            {1 + invites.length} {invites.length === 0 ? 'member' : 'members'}
          </span>
        </div>

        <div className="glass-inset border rounded-xl divide-y divide-white/10">
          {/* Owner Row */}
          <div className="px-4 py-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <Shield className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                <span className="text-sm font-medium text-[#F1F5F9] truncate">{ownerEmail}</span>
              </div>
              <p className="text-xs text-[#64748B] mt-0.5">
                Store Owner · Full POS &amp; Staff Administration
              </p>
            </div>
            <span className="text-xs font-medium text-amber-400 whitespace-nowrap shrink-0">
              Owner
            </span>
          </div>

          {loading ? (
            <div className="px-4 py-6 text-center text-xs text-[#64748B]">Loading staff roster...</div>
          ) : invites.length === 0 ? (
            <div className="px-4 py-6 text-center text-xs text-[#64748B]">
              No staff invited yet. Send an invitation above to add a Cashier or Manager.
            </div>
          ) : (
            invites.map((invite) => {
              const isBusy = busyId === invite.id;
              const statusLabel =
                invite.status === 'accepted'
                  ? 'Active'
                  : invite.status === 'declined'
                    ? 'Declined'
                    : 'Pending Invite';
              const statusClass =
                invite.status === 'accepted'
                  ? 'text-emerald-400'
                  : invite.status === 'declined'
                    ? 'text-red-400'
                    : 'text-amber-300';

              return (
                <div
                  key={invite.id}
                  className="px-4 py-3.5 flex flex-wrap items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      {invite.status === 'accepted' && (
                        <UserCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      )}
                      <span className="text-sm font-medium text-[#F1F5F9] truncate">
                        {invite.staffName ? `${invite.staffName} (${invite.email})` : invite.email}
                      </span>
                    </div>
                    <p className="text-xs text-[#64748B] mt-0.5 flex flex-wrap items-center gap-1.5">
                      <span className={statusClass}>{statusLabel}</span>
                      <span aria-hidden="true">·</span>
                      <span>Sent {formatTimestamp(invite.createdAt)}</span>
                    </p>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <select
                      value={invite.role}
                      disabled={isBusy}
                      onChange={(e) => void handleRoleChange(invite, e.target.value as StaffRole)}
                      aria-label={`Role for ${invite.email}`}
                      className="px-2.5 py-1.5 rounded-lg glass-surface border text-xs text-[#F1F5F9] focus:outline-none focus:border-amber-500 disabled:opacity-50"
                    >
                      <option value="cashier">Cashier</option>
                      <option value="manager">Manager</option>
                    </select>

                    {invite.status === 'declined' && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleResend(invite)}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg glass-surface border text-xs text-[#CBD5E1] hover:border-amber-500/60 cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
                      >
                        <RefreshCw className="w-3 h-3" />
                        <span>Resend</span>
                      </button>
                    )}

                    {confirmRemoveId === invite.id ? (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleRemove(invite)}
                          className="px-2.5 py-1.5 rounded-lg bg-red-500/20 border border-red-500/40 text-xs font-medium text-red-300 hover:bg-red-500/30 cursor-pointer whitespace-nowrap shrink-0"
                        >
                          {isBusy ? 'Removing...' : 'Confirm'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmRemoveId(null)}
                          className="px-2 py-1.5 text-xs text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer whitespace-nowrap shrink-0"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => setConfirmRemoveId(invite.id)}
                        aria-label={`Remove ${invite.email}`}
                        className="p-1.5 rounded-lg glass-surface border text-[#94A3B8] hover:text-red-400 hover:border-red-500/40 cursor-pointer disabled:opacity-50"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
