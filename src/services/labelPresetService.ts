import {
  collection,
  deleteDoc,
  doc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
} from 'firebase/firestore';
import { auth, db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  LabelFieldOptions,
  LabelPrintLayout,
  ThermalSizeId,
  normalizeLabelPresetFields,
  sanitizeLabelPresetName,
  sanitizeSkuOverridesList,
} from '../lib/thermalLabels';
import { LabelPreset, LabelPresetSkuOverride, SCHEMA_LIMITS } from '../types/pos';
import { isOfflineNetworkError } from './posService';

export interface SaveLabelPresetPayload {
  name: string;
  layout: LabelPrintLayout;
  thermalSize: ThermalSizeId;
  fields: LabelFieldOptions;
  skuOverrides: LabelPresetSkuOverride[];
}

export async function fetchLabelPresets(
  storeId: string,
  maxItems: number = SCHEMA_LIMITS.LABEL_PRESET_FETCH_LIMIT,
): Promise<{ presets: LabelPreset[]; fromOfflineFallback: boolean }> {
  const path = `stores/${storeId}/labelPresets`;
  const uid = auth.currentUser?.uid;
  if (!uid || (typeof navigator !== 'undefined' && navigator.onLine === false)) {
    return { presets: [], fromOfflineFallback: !uid ? false : true };
  }
  try {
    const q = query(
      collection(db, path),
      orderBy('name'),
      limit(Math.min(SCHEMA_LIMITS.LABEL_PRESET_FETCH_LIMIT, Math.max(1, maxItems))),
    );
    const snap = await getDocs(q);
    return {
      presets: snap.docs.map((d) => {
        const data = d.data() as Omit<LabelPreset, 'id'>;
        return {
          id: d.id,
          name: sanitizeLabelPresetName(data.name || '') || 'Untitled Preset',
          layout: data.layout === 'thermal' ? 'thermal' : 'grid',
          thermalSize:
            data.thermalSize === '2x1' ||
            data.thermalSize === '2.25x1.25' ||
            data.thermalSize === '3x2' ||
            data.thermalSize === '58mm'
              ? data.thermalSize
              : '2.25x1.25',
          fields: normalizeLabelPresetFields(data.fields),
          skuOverrides: sanitizeSkuOverridesList(
            Array.isArray(data.skuOverrides) ? data.skuOverrides : [],
          ),
          createdByUid: data.createdByUid || '',
          updatedByUid: data.updatedByUid || '',
          createdAt: data.createdAt ?? null,
          updatedAt: data.updatedAt ?? null,
        };
      }),
      fromOfflineFallback: false,
    };
  } catch (error) {
    if (isOfflineNetworkError(error)) {
      return { presets: [], fromOfflineFallback: true };
    }
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function createLabelPreset(
  storeId: string,
  payload: SaveLabelPresetPayload,
): Promise<LabelPreset> {
  const uid = auth.currentUser?.uid;
  if (!uid) {
    throw new Error('Sign in with a verified manager account to save store presets.');
  }

  const cleanName = sanitizeLabelPresetName(payload.name);
  if (!cleanName) {
    throw new Error('Preset name is required.');
  }

  const sanitizedFields = normalizeLabelPresetFields(payload.fields);
  const sanitizedOverrides = sanitizeSkuOverridesList(payload.skuOverrides);

  const ref = doc(collection(db, 'stores', storeId, 'labelPresets'));
  const path = `stores/${storeId}/labelPresets/${ref.id}`;

  try {
    await setDoc(ref, {
      name: cleanName,
      layout: payload.layout,
      thermalSize: payload.thermalSize,
      fields: sanitizedFields,
      skuOverrides: sanitizedOverrides,
      createdByUid: uid,
      updatedByUid: uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    const now = Timestamp.now();
    return {
      id: ref.id,
      name: cleanName,
      layout: payload.layout,
      thermalSize: payload.thermalSize,
      fields: sanitizedFields,
      skuOverrides: sanitizedOverrides,
      createdByUid: uid,
      updatedByUid: uid,
      createdAt: now,
      updatedAt: now,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function overwriteLabelPreset(
  storeId: string,
  presetId: string,
  payload: Omit<SaveLabelPresetPayload, 'name'>,
): Promise<{
  layout: LabelPrintLayout;
  thermalSize: ThermalSizeId;
  fields: LabelFieldOptions;
  skuOverrides: LabelPresetSkuOverride[];
  updatedByUid: string;
  updatedAt: Timestamp;
}> {
  const uid = auth.currentUser?.uid;
  if (!uid) {
    throw new Error('Sign in with a verified manager account to update store presets.');
  }

  const sanitizedFields = normalizeLabelPresetFields(payload.fields);
  const sanitizedOverrides = sanitizeSkuOverridesList(payload.skuOverrides);
  const path = `stores/${storeId}/labelPresets/${presetId}`;

  try {
    await updateDoc(doc(db, path), {
      layout: payload.layout,
      thermalSize: payload.thermalSize,
      fields: sanitizedFields,
      skuOverrides: sanitizedOverrides,
      updatedByUid: uid,
      updatedAt: serverTimestamp(),
    });

    return {
      layout: payload.layout,
      thermalSize: payload.thermalSize,
      fields: sanitizedFields,
      skuOverrides: sanitizedOverrides,
      updatedByUid: uid,
      updatedAt: Timestamp.now(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function renameLabelPreset(
  storeId: string,
  presetId: string,
  nextName: string,
): Promise<{ name: string; updatedByUid: string; updatedAt: Timestamp }> {
  const uid = auth.currentUser?.uid;
  if (!uid) {
    throw new Error('Sign in with a verified manager account to rename store presets.');
  }

  const cleanName = sanitizeLabelPresetName(nextName);
  if (!cleanName) {
    throw new Error('Preset name is required.');
  }

  const path = `stores/${storeId}/labelPresets/${presetId}`;

  try {
    await updateDoc(doc(db, path), {
      name: cleanName,
      updatedByUid: uid,
      updatedAt: serverTimestamp(),
    });

    return {
      name: cleanName,
      updatedByUid: uid,
      updatedAt: Timestamp.now(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function deleteLabelPreset(storeId: string, presetId: string): Promise<void> {
  const path = `stores/${storeId}/labelPresets/${presetId}`;
  try {
    await deleteDoc(doc(db, path));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
