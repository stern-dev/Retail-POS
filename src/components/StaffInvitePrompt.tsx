import { useState } from 'react';
import { signOut, User } from 'firebase/auth';
import { Check, LogOut, Store as StoreIcon, UserPlus, X } from 'lucide-react';
import { auth } from '../lib/firebase';
import { StaffInvite } from '../types/pos';
import { acceptStaffInvite, declineStaffInvite } from '../services/staffService';

interface StaffInvitePromptProps {
  user: User;
  invites: StaffInvite[];
  onCreateOwnStore: () => void;
}

export function StaffInvitePrompt({
  user,
  invites,
  onCreateOwnStore,
}: StaffInvitePromptProps) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const handleAccept = async (invite: StaffInvite) => {
    if (!user.email) {
      setError('Your Google account does not expose a verified email address.');
      return;
    }
    setError(null);
    setBusyId(invite.id);
    try {
      await acceptStaffInvite(invite, {
        uid: user.uid,
        email: user.email,
        displayName: user.displayName || user.email,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to accept store invitation.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDecline = async (invite: StaffInvite) => {
    setError(null);
    setBusyId(invite.id);
    try {
      await declineStaffInvite(invite);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to decline store invitation.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="relative min-h-screen bg-[#090B0E] text-[#F1F5F9] flex items-center justify-center p-6">
      <div className="glass-ambient-canvas" aria-hidden="true" />
      <div className="relative z-10 w-full max-w-lg glass-panel border rounded-xl p-8 space-y-6">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="p-2.5 rounded-lg glass-surface border text-amber-400 shrink-0">
              <UserPlus className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-xl font-semibold text-[#F1F5F9]">Store Invitation</h1>
              <p className="text-xs text-[#94A3B8] mt-1">
                Signed in as {user.email || user.displayName}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => signOut(auth)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg glass-surface border text-xs text-[#94A3B8] hover:text-red-400 cursor-pointer whitespace-nowrap shrink-0"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Sign Out</span>
          </button>
        </div>

        {error && (
          <div className="p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-xs text-red-300">
            {error}
          </div>
        )}

        <div className="space-y-3">
          {invites.map((invite) => {
            const isBusy = busyId === invite.id;
            const roleLabel = invite.role === 'manager' ? 'Manager' : 'Cashier';
            const roleSummary =
              invite.role === 'manager'
                ? 'Full access to Register, Inventory, Refunds, Analytics, and Store Settings.'
                : 'Access to Register checkout, Shifts, and viewing Orders & receipts.';

            return (
              <div
                key={invite.id}
                className="p-5 rounded-xl glass-inset border space-y-4"
              >
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <h2 className="text-base font-semibold text-[#F1F5F9]">{invite.storeName}</h2>
                    <span className="text-xs font-medium text-amber-400 whitespace-nowrap shrink-0">
                      Role: {roleLabel}
                    </span>
                  </div>
                  <p className="text-xs text-[#64748B]">Invited by {invite.invitedByEmail}</p>
                  <p className="text-xs text-[#94A3B8] pt-1 leading-relaxed">{roleSummary}</p>
                </div>

                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleAccept(invite)}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-semibold text-xs cursor-pointer whitespace-nowrap"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>{isBusy ? 'Joining...' : 'Accept & Join Store'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() => void handleDecline(invite)}
                    className="inline-flex items-center justify-center gap-1 px-3.5 py-2.5 rounded-lg glass-surface border text-xs font-medium text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer whitespace-nowrap shrink-0 disabled:opacity-50"
                  >
                    <X className="w-3.5 h-3.5" />
                    <span>Decline</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        <div className="pt-2 border-t border-white/10 flex items-center justify-between gap-3">
          <span className="text-xs text-[#64748B]">Setting up a different business?</span>
          <button
            type="button"
            onClick={onCreateOwnStore}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-400 hover:text-amber-300 cursor-pointer whitespace-nowrap shrink-0"
          >
            <StoreIcon className="w-3.5 h-3.5" />
            <span>Create my own store instead</span>
          </button>
        </div>
      </div>
    </div>
  );
}
