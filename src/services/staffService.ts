import {
  collection,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { SCHEMA_LIMITS, StaffInvite, StaffRole, Store } from '../types/pos';

function clampText(value: string, max: number): string {
  return value.trim().slice(0, max);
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

  try {
    await setDoc(inviteRef, payload);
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

export async function updateStaffRole(invite: StaffInvite, newRole: StaffRole): Promise<void> {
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

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `staffInvites/${invite.id}`);
  }
}

export async function resendDeclinedInvite(invite: StaffInvite, storeName: string): Promise<void> {
  const path = `staffInvites/${invite.id}`;
  try {
    await updateDoc(doc(db, 'staffInvites', invite.id), {
      status: 'pending',
      storeName: clampText(storeName, SCHEMA_LIMITS.STORE_NAME_MAX) || invite.storeName,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function removeStaffInvite(invite: StaffInvite): Promise<void> {
  const batch = writeBatch(db);
  if (invite.staffUid) {
    batch.delete(doc(db, 'stores', invite.storeId, 'staff', invite.staffUid));
  }
  batch.delete(doc(db, 'staffInvites', invite.id));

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
