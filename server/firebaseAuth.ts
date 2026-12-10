import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export interface FirebaseAppPublicConfig {
  projectId: string;
  firestoreDatabaseId: string;
}

export interface VerifiedFirebaseUser {
  uid: string;
  email: string;
  name: string;
}

export class HttpAuthError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.name = 'HttpAuthError';
    this.status = status;
  }
}

const GOOGLE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

let cachedConfig: FirebaseAppPublicConfig | null = null;
let cachedCerts: Record<string, string> = {};
let cachedCertsExpiresAtMs = 0;

export function getFirebasePublicConfig(): FirebaseAppPublicConfig {
  if (cachedConfig) return cachedConfig;

  const envProjectId = process.env.FIREBASE_PROJECT_ID?.trim();
  const envDatabaseId = process.env.FIRESTORE_DATABASE_ID?.trim();
  if (envProjectId) {
    cachedConfig = {
      projectId: envProjectId,
      firestoreDatabaseId: envDatabaseId || '(default)',
    };
    return cachedConfig;
  }

  const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
  if (!fs.existsSync(configPath)) {
    throw new HttpAuthError(
      500,
      'Firebase configuration is unavailable on the server to verify permissions.',
    );
  }

  const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8')) as {
    projectId?: string;
    firestoreDatabaseId?: string;
  };
  if (!parsed.projectId) {
    throw new HttpAuthError(500, 'Invalid Firebase project configuration on the server.');
  }

  cachedConfig = {
    projectId: parsed.projectId,
    firestoreDatabaseId: parsed.firestoreDatabaseId || '(default)',
  };
  return cachedConfig;
}

function decodeBase64UrlJson<T>(segment: string): T {
  const padded = segment.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  const json = Buffer.from(padded + '='.repeat(padLen), 'base64').toString('utf8');
  return JSON.parse(json) as T;
}

const AUTH_FETCH_TIMEOUT_MS = 8000;

async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = AUTH_FETCH_TIMEOUT_MS,
): Promise<globalThis.Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new HttpAuthError(504, 'Timed out verifying store permissions. Please try again.');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchGoogleSecureTokenCerts(): Promise<Record<string, string>> {
  const now = Date.now();
  if (now < cachedCertsExpiresAtMs && Object.keys(cachedCerts).length > 0) {
    return cachedCerts;
  }

  const res = await fetchWithTimeout(GOOGLE_CERTS_URL);
  if (!res.ok) {
    throw new HttpAuthError(503, 'Unable to fetch Firebase authentication certificates.');
  }

  const cacheControl = res.headers.get('cache-control') || '';
  const maxAgeMatch = /max-age=(\d+)/i.exec(cacheControl);
  const maxAgeSec = maxAgeMatch ? Number.parseInt(maxAgeMatch[1], 10) : 300;
  cachedCerts = (await res.json()) as Record<string, string>;
  cachedCertsExpiresAtMs = now + Math.max(60, maxAgeSec) * 1000;
  return cachedCerts;
}

export async function verifyFirebaseIdToken(idToken: string): Promise<VerifiedFirebaseUser> {
  const parts = idToken.split('.');
  if (parts.length !== 3) {
    throw new HttpAuthError(401, 'Invalid sign-in token.');
  }

  let header: { alg?: string; kid?: string };
  let payload: {
    aud?: string;
    iss?: string;
    sub?: string;
    exp?: number;
    iat?: number;
    auth_time?: number;
    email?: string;
    name?: string;
  };
  try {
    header = decodeBase64UrlJson(parts[0]);
    payload = decodeBase64UrlJson(parts[1]);
  } catch {
    throw new HttpAuthError(401, 'Malformed sign-in token.');
  }

  if (header.alg !== 'RS256' || !header.kid) {
    throw new HttpAuthError(401, 'Unsupported authentication token signature.');
  }

  const { projectId } = getFirebasePublicConfig();
  const nowSec = Math.floor(Date.now() / 1000);
  const expectedIssuer = `https://securetoken.google.com/${projectId}`;

  if (payload.aud !== projectId || payload.iss !== expectedIssuer) {
    throw new HttpAuthError(401, 'Sign-in token does not match this project.');
  }
  if (!payload.sub || typeof payload.sub !== 'string' || payload.sub.length > 128) {
    throw new HttpAuthError(401, 'Sign-in token is missing a valid user ID.');
  }
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) {
    throw new HttpAuthError(401, 'Your session expired. Please refresh or sign in again.');
  }
  if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) {
    throw new HttpAuthError(401, 'Invalid token issue timestamp.');
  }

  let certs = await fetchGoogleSecureTokenCerts();
  let certPem = certs[header.kid];
  if (!certPem) {
    cachedCertsExpiresAtMs = 0;
    certs = await fetchGoogleSecureTokenCerts();
    certPem = certs[header.kid];
  }
  if (!certPem) {
    throw new HttpAuthError(401, 'Unable to verify token signing certificate.');
  }

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${parts[0]}.${parts[1]}`);
  verifier.end();

  const sigBuffer = Buffer.from(parts[2].replace(/-/g, '+').replace(/_/g, '/'), 'base64');
  if (!verifier.verify(certPem, sigBuffer)) {
    throw new HttpAuthError(401, 'Sign-in token signature verification failed.');
  }

  return {
    uid: payload.sub,
    email: typeof payload.email === 'string' ? payload.email : '',
    name: typeof payload.name === 'string' ? payload.name : '',
  };
}

export interface FirestoreRawValue {
  stringValue?: string;
  integerValue?: string;
  doubleValue?: number;
  booleanValue?: boolean;
  nullValue?: null;
  timestampValue?: string;
  arrayValue?: { values?: FirestoreRawValue[] };
  mapValue?: { fields?: Record<string, FirestoreRawValue> };
}

export interface FirestoreRawDocument {
  name?: string;
  fields?: Record<string, FirestoreRawValue>;
}

export function decodeFirestoreValue(raw: FirestoreRawValue | undefined): unknown {
  if (!raw || typeof raw !== 'object') return undefined;
  if ('stringValue' in raw) return raw.stringValue ?? '';
  if ('integerValue' in raw) {
    const parsed = Number.parseInt(String(raw.integerValue ?? '0'), 10);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  if ('doubleValue' in raw) return typeof raw.doubleValue === 'number' ? raw.doubleValue : 0;
  if ('booleanValue' in raw) return Boolean(raw.booleanValue);
  if ('nullValue' in raw) return null;
  if ('timestampValue' in raw && typeof raw.timestampValue === 'string') {
    const ms = Date.parse(raw.timestampValue);
    return Number.isFinite(ms) ? ms : null;
  }
  if ('arrayValue' in raw) {
    return (raw.arrayValue?.values ?? []).map((item) => decodeFirestoreValue(item));
  }
  if ('mapValue' in raw) {
    return decodeFirestoreFields(raw.mapValue?.fields);
  }
  return undefined;
}

export function decodeFirestoreFields(
  fields?: Record<string, FirestoreRawValue>,
): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  if (!fields) return result;
  for (const [key, val] of Object.entries(fields)) {
    result[key] = decodeFirestoreValue(val);
  }
  return result;
}

export async function fetchFirestoreCollectionDocs(params: {
  collectionPath: string;
  idToken: string;
  pageSize?: number;
}): Promise<Array<{ id: string; data: Record<string, unknown> }>> {
  const { projectId, firestoreDatabaseId } = getFirebasePublicConfig();
  const baseUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/${encodeURIComponent(firestoreDatabaseId)}/documents`;
  const pageSize = Math.min(300, Math.max(1, params.pageSize ?? 100));
  let res: globalThis.Response;
  try {
    res = await fetchWithTimeout(`${baseUrl}/${params.collectionPath}?pageSize=${pageSize}`, {
      headers: { Authorization: `Bearer ${params.idToken}` },
    });
  } catch {
    return [];
  }
  if (!res.ok) {
    return [];
  }
  const body = (await res.json()) as { documents?: FirestoreRawDocument[] };
  return (body.documents ?? []).map((docItem) => {
    const fullName = docItem.name ?? '';
    const lastSlash = fullName.lastIndexOf('/');
    const id = lastSlash >= 0 ? fullName.slice(lastSlash + 1) : '';
    return {
      id,
      data: decodeFirestoreFields(docItem.fields),
    };
  });
}

export async function resolveStoreMemberRole(params: {
  storeId: string;
  uid: string;
  idToken: string;
}): Promise<{ role: 'owner' | 'manager' | 'cashier'; storeData: Record<string, unknown> }> {
  const storeId = params.storeId.trim();
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(storeId)) {
    throw new HttpAuthError(400, 'Invalid store identifier.');
  }

  const { projectId, firestoreDatabaseId } = getFirebasePublicConfig();
  const baseUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/${encodeURIComponent(firestoreDatabaseId)}/documents`;

  const storeRes = await fetchWithTimeout(`${baseUrl}/stores/${encodeURIComponent(storeId)}`, {
    headers: { Authorization: `Bearer ${params.idToken}` },
  });

  if (storeRes.status === 401 || storeRes.status === 403) {
    throw new HttpAuthError(403, 'You do not have access to this store.');
  }
  if (storeRes.status === 404) {
    throw new HttpAuthError(404, 'Store not found.');
  }
  if (!storeRes.ok) {
    throw new HttpAuthError(503, 'Unable to verify store permissions right now.');
  }

  const storeDoc = (await storeRes.json()) as FirestoreRawDocument;
  const storeData = decodeFirestoreFields(storeDoc.fields);
  if (storeData.ownerId === params.uid) {
    return { role: 'owner', storeData };
  }

  const staffRes = await fetchWithTimeout(
    `${baseUrl}/stores/${encodeURIComponent(storeId)}/staff/${encodeURIComponent(params.uid)}`,
    { headers: { Authorization: `Bearer ${params.idToken}` } },
  );

  if (staffRes.status === 401 || staffRes.status === 403 || staffRes.status === 404) {
    throw new HttpAuthError(403, 'You are not an authorized member of this store.');
  }
  if (!staffRes.ok) {
    throw new HttpAuthError(503, 'Unable to verify staff membership right now.');
  }

  const staffDoc = (await staffRes.json()) as FirestoreRawDocument;
  const staffData = decodeFirestoreFields(staffDoc.fields);
  const role = staffData.role === 'manager' ? 'manager' : 'cashier';
  return { role, storeData };
}

export async function assertStoreOwnerOrManager(params: {
  storeId: string;
  uid: string;
  idToken: string;
}): Promise<'owner' | 'manager'> {
  const resolved = await resolveStoreMemberRole(params);
  if (resolved.role === 'owner' || resolved.role === 'manager') {
    return resolved.role;
  }
  throw new HttpAuthError(403, 'Only store owners and managers can analyze uploaded documents.');
}
