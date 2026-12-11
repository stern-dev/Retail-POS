import {
  addDoc,
  collection,
  doc,
  getDoc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  generatePairingCode,
  isValidPairingCode,
  normalizePairingCode,
} from '../lib/externalScanner';
import {
  SCHEMA_LIMITS,
  ScannerAckStatus,
  ScannerPhoneSource,
  ScannerScanEvent,
  ScannerSession,
  ScannerTargetContext,
} from '../types/pos';

function sessionDocRef(storeId: string, pairingCode: string) {
  return doc(db, 'stores', storeId, 'scannerSessions', normalizePairingCode(pairingCode));
}

function scansCollectionRef(storeId: string, pairingCode: string) {
  return collection(db, 'stores', storeId, 'scannerSessions', normalizePairingCode(pairingCode), 'scans');
}

export async function createScannerSession(params: {
  storeId: string;
  hostUid: string;
  hostName: string;
  targetContext?: ScannerTargetContext;
  pairingCode?: string;
}): Promise<ScannerSession> {
  const code = params.pairingCode
    ? normalizePairingCode(params.pairingCode)
    : generatePairingCode();

  if (!isValidPairingCode(code)) {
    throw new Error('Invalid pairing code format.');
  }

  const path = `stores/${params.storeId}/scannerSessions/${code}`;
  const hostName = (params.hostName || 'Workstation').trim().slice(0, SCHEMA_LIMITS.CASHIER_NAME_MAX) || 'Workstation';
  const targetContext: ScannerTargetContext = params.targetContext ?? 'auto';

  try {
    await setDoc(sessionDocRef(params.storeId, code), {
      pairingCode: code,
      hostUid: params.hostUid,
      hostName,
      status: 'waiting',
      targetContext,
      phoneUid: null,
      phoneLabel: '',
      lastAckSeq: 0,
      lastAckCode: '',
      lastAckStatus: 'none',
      lastAckMessage: '',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }

  return {
    id: code,
    pairingCode: code,
    hostUid: params.hostUid,
    hostName,
    status: 'waiting',
    targetContext,
    phoneUid: null,
    phoneLabel: '',
    lastAckSeq: 0,
    lastAckCode: '',
    lastAckStatus: 'none',
    lastAckMessage: '',
  };
}

export async function fetchScannerSession(
  storeId: string,
  pairingCode: string,
): Promise<ScannerSession | null> {
  const code = normalizePairingCode(pairingCode);
  if (!isValidPairingCode(code)) return null;
  const path = `stores/${storeId}/scannerSessions/${code}`;
  try {
    const snap = await getDoc(sessionDocRef(storeId, code));
    if (!snap.exists()) return null;
    return {
      id: snap.id,
      ...(snap.data() as Omit<ScannerSession, 'id'>),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export function subscribeScannerSession(
  storeId: string,
  pairingCode: string,
  onSession: (session: ScannerSession | null) => void,
  onError?: (error: unknown) => void,
): () => void {
  const code = normalizePairingCode(pairingCode);
  const path = `stores/${storeId}/scannerSessions/${code}`;
  return onSnapshot(
    sessionDocRef(storeId, code),
    (snap) => {
      if (!snap.exists()) {
        onSession(null);
        return;
      }
      onSession({
        id: snap.id,
        ...(snap.data() as Omit<ScannerSession, 'id'>),
      });
    },
    (error) => {
      if (onError) {
        onError(error);
      } else {
        handleFirestoreError(error, OperationType.GET, path);
      }
    },
  );
}

export function subscribeScannerScans(
  storeId: string,
  pairingCode: string,
  onScans: (scans: ScannerScanEvent[]) => void,
  onError?: (error: unknown) => void,
): () => void {
  const code = normalizePairingCode(pairingCode);
  const path = `stores/${storeId}/scannerSessions/${code}/scans`;
  const q = query(scansCollectionRef(storeId, code), orderBy('seq', 'desc'), limit(25));
  return onSnapshot(
    q,
    (snap) => {
      const list: ScannerScanEvent[] = snap.docs.map((d) => ({
        id: d.id,
        ...(d.data() as Omit<ScannerScanEvent, 'id'>),
      }));
      onScans(list);
    },
    (error) => {
      if (onError) {
        onError(error);
      } else {
        handleFirestoreError(error, OperationType.LIST, path);
      }
    },
  );
}

export async function connectPhoneToScannerSession(params: {
  storeId: string;
  pairingCode: string;
  phoneUid: string;
  phoneLabel: string;
}): Promise<ScannerSession> {
  const code = normalizePairingCode(params.pairingCode);
  if (!isValidPairingCode(code)) {
    throw new Error('Enter a valid 6-character pairing code.');
  }

  const existing = await fetchScannerSession(params.storeId, code);
  if (!existing) {
    throw new Error(`No active scanner session found for code ${code}.`);
  }
  if (existing.status === 'closed') {
    throw new Error('This workstation pairing session was closed. Generate a new code on the PC.');
  }

  const cleanLabel =
    (params.phoneLabel || 'Phone Scanner')
      .trim()
      .slice(0, SCHEMA_LIMITS.SCANNER_DEVICE_LABEL_MAX) || 'Phone Scanner';
  const path = `stores/${params.storeId}/scannerSessions/${code}`;

  try {
    await updateDoc(sessionDocRef(params.storeId, code), {
      status: 'connected',
      phoneUid: params.phoneUid,
      phoneLabel: cleanLabel,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }

  return {
    ...existing,
    status: 'connected',
    phoneUid: params.phoneUid,
    phoneLabel: cleanLabel,
  };
}

export async function disconnectPhoneFromScannerSession(params: {
  storeId: string;
  pairingCode: string;
}): Promise<void> {
  const code = normalizePairingCode(params.pairingCode);
  if (!isValidPairingCode(code)) return;
  const path = `stores/${params.storeId}/scannerSessions/${code}`;
  try {
    const snap = await getDoc(sessionDocRef(params.storeId, code));
    if (!snap.exists()) return;
    const data = snap.data() as ScannerSession;
    if (data.status === 'closed') return;
    await updateDoc(sessionDocRef(params.storeId, code), {
      status: 'waiting',
      phoneUid: null,
      phoneLabel: '',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function sendPhoneScanEvent(params: {
  storeId: string;
  pairingCode: string;
  seq: number;
  code: string;
  source: ScannerPhoneSource;
  senderUid: string;
}): Promise<void> {
  const pairingCode = normalizePairingCode(params.pairingCode);
  const cleanBarcode = params.code.trim().slice(0, SCHEMA_LIMITS.PRODUCT_BARCODE_MAX);
  if (!isValidPairingCode(pairingCode) || !cleanBarcode) return;

  const path = `stores/${params.storeId}/scannerSessions/${pairingCode}/scans`;
  const seq = Math.min(1000000, Math.max(1, Math.round(params.seq)));
  try {
    await addDoc(scansCollectionRef(params.storeId, pairingCode), {
      seq,
      code: cleanBarcode,
      source: params.source,
      senderUid: params.senderUid,
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function acknowledgePhoneScan(params: {
  storeId: string;
  pairingCode: string;
  seq: number;
  code: string;
  status: ScannerAckStatus;
  message: string;
}): Promise<void> {
  const pairingCode = normalizePairingCode(params.pairingCode);
  if (!isValidPairingCode(pairingCode)) return;
  const path = `stores/${params.storeId}/scannerSessions/${pairingCode}`;
  try {
    await updateDoc(sessionDocRef(params.storeId, pairingCode), {
      lastAckSeq: Math.min(1000000, Math.max(0, Math.round(params.seq))),
      lastAckCode: params.code.trim().slice(0, SCHEMA_LIMITS.PRODUCT_BARCODE_MAX),
      lastAckStatus: params.status,
      lastAckMessage: params.message.trim().slice(0, SCHEMA_LIMITS.SCANNER_ACK_MESSAGE_MAX),
      updatedAt: serverTimestamp(),
    });
  } catch {
    // Ack update failure should not interrupt scanning if session was simultaneously closed
  }
}

export async function updateScannerSessionTarget(params: {
  storeId: string;
  pairingCode: string;
  targetContext: ScannerTargetContext;
}): Promise<void> {
  const pairingCode = normalizePairingCode(params.pairingCode);
  if (!isValidPairingCode(pairingCode)) return;
  const path = `stores/${params.storeId}/scannerSessions/${pairingCode}`;
  try {
    await updateDoc(sessionDocRef(params.storeId, pairingCode), {
      targetContext: params.targetContext,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function closeScannerSession(params: {
  storeId: string;
  pairingCode: string;
}): Promise<void> {
  const pairingCode = normalizePairingCode(params.pairingCode);
  if (!isValidPairingCode(pairingCode)) return;
  const path = `stores/${params.storeId}/scannerSessions/${pairingCode}`;
  try {
    const snap = await getDoc(sessionDocRef(params.storeId, pairingCode));
    if (!snap.exists()) return;
    const data = snap.data() as ScannerSession;
    if (data.status === 'closed') return;
    await updateDoc(sessionDocRef(params.storeId, pairingCode), {
      status: 'closed',
      phoneUid: null,
      phoneLabel: '',
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}
