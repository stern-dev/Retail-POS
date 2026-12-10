import {
  collection,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { AuditActorContext, clampAuditText, sanitizeAuditChanges } from '../lib/settingsAudit';
import {
  SCHEMA_LIMITS,
  StaffInvite,
  StaffRole,
  Store,
  StoreActivityAuditAction,
  StoreActivityAuditDiff,
} from '../types/pos';

function clampText(value: string, max: number): string {
  return value.trim().slice(0, max);
}

function appendStaffAuditToBatch(params: {
  batch: ReturnType<typeof writeBatch>;
  storeId: string;
  actor?: AuditActorContext;
  action: StoreActivityAuditAction;
  summary: string;
  changes: StoreActivityAuditDiff[];
}): void {
  const { batch, storeId, actor, action, summary, changes } = params;
  if (!actor?.uid) return;
  const auditRef = doc(collection(db, 'stores', storeId, 'activityAudit'));
  batch.set(auditRef, {
    section: 'staff',
    action,
    summary:
      clampAuditText(summary, SCHEMA_LIMITS.AUDIT_SUMMARY_MAX) || 'Updated staff configuration',
    actorUid: actor.uid,
    actorEmail:
      clampText(actor.email || 'owner@store.local', SCHEMA_LIMITS.STAFF_EMAIL_MAX) ||
      'owner@store.local',
    actorRole: actor.role === 'owner' ? 'owner' : 'manager',
    changes: sanitizeAuditChanges(changes),
    createdAt: serverTimestamp(),
  });
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function isValidEmailAddress(email: string): boolean {
  const clean = normalizeEmail(email);
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean) && clean.length <= SCHEMA_LIMITS.STAFF_EMAIL_MAX;
}

export async function inviteStaffMember(params: {
  store: Store;
  ownerUid: string;
  invitedByEmail: string;
  email: string;
  role: StaffRole;
  actor?: AuditActorContext;
}): Promise<StaffInvite> {
  const cleanEmail = normalizeEmail(params.email);
  const ownerEmail = normalizeEmail(params.invitedByEmail);

  if (!isValidEmailAddress(cleanEmail)) {
    throw new Error('Please enter a valid employee email address.');
  }
  if (ownerEmail && cleanEmail === ownerEmail) {
    throw new Error('You are already the store owner.');
  }

  const invitesPath = 'staffInvites';
  try {
    const existingQ = query(
      collection(db, invitesPath),
      where('ownerId', '==', params.ownerUid),
      where('storeId', '==', params.store.id),
      limit(50),
    );
    const existingSnap = await getDocs(existingQ);
    const duplicate = existingSnap.docs.find((d) => {
      const data = d.data() as Omit<StaffInvite, 'id'>;
      return normalizeEmail(data.email) === cleanEmail;
    });
    if (duplicate) {
      throw new Error(`${cleanEmail} is already on your staff invite list.`);
    }
  } catch (error) {
    if (error instanceof Error && error.message.includes('already on your staff')) {
      throw error;
    }
    handleFirestoreError(error, OperationType.LIST, invitesPath);
  }

  const inviteRef = doc(collection(db, invitesPath));
  const payload = {
    storeId: params.store.id,
    storeName: clampText(params.store.name, SCHEMA_LIMITS.STORE_NAME_MAX) || 'Retail Store',
    ownerId: params.ownerUid,
    invitedByEmail: clampText(ownerEmail || 'owner@store.local', SCHEMA_LIMITS.STAFF_EMAIL_MAX),
    email: cleanEmail,
    role: params.role,
    status: 'pending' as const,
    staffUid: null,
    staffName: '',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  const actor: AuditActorContext = params.actor ?? {
    uid: params.ownerUid,
    email: ownerEmail || 'owner@store.local',
    role: 'owner',
  };
  const roleLabel = params.role === 'manager' ? 'Manager' : 'Cashier';

  const batch = writeBatch(db);
  batch.set(inviteRef, payload);
  appendStaffAuditToBatch({
    batch,
    storeId: params.store.id,
    actor,
    action: 'staff_invited',
    summary: `Invited ${cleanEmail} as ${roleLabel}`,
    changes: [
      {
        field: 'Team Invitation',
        before: 'None',
        after: `${cleanEmail} (${roleLabel})`,
      },
    ],
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `${invitesPath}/${inviteRef.id}`);
  }

  return {
    id: inviteRef.id,
    storeId: payload.storeId,
    storeName: payload.storeName,
    ownerId: payload.ownerId,
    invitedByEmail: payload.invitedByEmail,
    email: payload.email,
    role: payload.role,
    status: payload.status,
    staffUid: null,
    staffName: '',
  };
}

export async function updateStaffRole(
  invite: StaffInvite,
  newRole: StaffRole,
  actor?: AuditActorContext,
): Promise<void> {
  if (invite.role === newRole) return;
  const batch = writeBatch(db);
  const inviteRef = doc(db, 'staffInvites', invite.id);
  batch.update(inviteRef, {
    role: newRole,
    updatedAt: serverTimestamp(),
  });

  if (invite.status === 'accepted' && invite.staffUid) {
    const memberRef = doc(db, 'stores', invite.storeId, 'staff', invite.staffUid);
    batch.update(memberRef, {
      role: newRole,
      updatedAt: serverTimestamp(),
    });
  }

  const prevRoleLabel = invite.role === 'manager' ? 'Manager' : 'Cashier';
  const nextRoleLabel = newRole === 'manager' ? 'Manager' : 'Cashier';
  appendStaffAuditToBatch({
    batch,
    storeId: invite.storeId,
    actor: actor ?? {
      uid: invite.ownerId,
      email: invite.invitedByEmail,
      role: 'owner',
    },
    action: 'staff_role_changed',
    summary: `Changed ${invite.email} role (${prevRoleLabel} -> ${nextRoleLabel})`,
    changes: [
      {
        field: `${invite.email} Role`,
        before: prevRoleLabel,
        after: nextRoleLabel,
      },
    ],
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `staffInvites/${invite.id}`);
  }
}

export async function resendDeclinedInvite(
  invite: StaffInvite,
  storeName: string,
  actor?: AuditActorContext,
): Promise<void> {
  const path = `staffInvites/${invite.id}`;
  const batch = writeBatch(db);
  batch.update(doc(db, 'staffInvites', invite.id), {
    status: 'pending',
    storeName: clampText(storeName, SCHEMA_LIMITS.STORE_NAME_MAX) || invite.storeName,
    updatedAt: serverTimestamp(),
  });

  appendStaffAuditToBatch({
    batch,
    storeId: invite.storeId,
    actor: actor ?? {
      uid: invite.ownerId,
      email: invite.invitedByEmail,
      role: 'owner',
    },
    action: 'staff_invite_resent',
    summary: `Re-sent staff invite to ${invite.email}`,
    changes: [
      {
        field: `${invite.email} Invite Status`,
        before: 'Declined',
        after: 'Pending',
      },
    ],
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function removeStaffInvite(
  invite: StaffInvite,
  actor?: AuditActorContext,
): Promise<void> {
  const batch = writeBatch(db);
  if (invite.staffUid) {
    batch.delete(doc(db, 'stores', invite.storeId, 'staff', invite.staffUid));
  }
  batch.delete(doc(db, 'staffInvites', invite.id));

  const roleLabel = invite.role === 'manager' ? 'Manager' : 'Cashier';
  const prevStatus =
    invite.status === 'accepted'
      ? `Active (${roleLabel})`
      : invite.status === 'declined'
        ? `Declined (${roleLabel})`
        : `Pending (${roleLabel})`;

  appendStaffAuditToBatch({
    batch,
    storeId: invite.storeId,
    actor: actor ?? {
      uid: invite.ownerId,
      email: invite.invitedByEmail,
      role: 'owner',
    },
    action: 'staff_removed',
    summary: `Removed staff access for ${invite.email}`,
    changes: [
      {
        field: `${invite.email} Access`,
        before: prevStatus,
        after: 'Removed',
      },
    ],
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `staffInvites/${invite.id}`);
  }
}

export async function acceptStaffInvite(
  invite: StaffInvite,
  user: { uid: string; email: string; displayName: string },
): Promise<void> {
  const cleanEmail = normalizeEmail(user.email);
  const cleanName = clampText(user.displayName || cleanEmail, SCHEMA_LIMITS.STAFF_NAME_MAX) || 'Staff';

  const batch = writeBatch(db);
  const memberRef = doc(db, 'stores', invite.storeId, 'staff', user.uid);
  const inviteRef = doc(db, 'staffInvites', invite.id);

  batch.set(memberRef, {
    uid: user.uid,
    email: cleanEmail,
    displayName: cleanName,
    role: invite.role,
    inviteId: invite.id,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.update(inviteRef, {
    status: 'accepted',
    staffUid: user.uid,
    staffName: cleanName,
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `stores/${invite.storeId}/staff/${user.uid}`);
  }
}

export async function declineStaffInvite(invite: StaffInvite): Promise<void> {
  const path = `staffInvites/${invite.id}`;
  try {
    await updateDoc(doc(db, 'staffInvites', invite.id), {
      status: 'declined',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}
