import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  ExternalScanChannel,
  HidScannerConfig,
  IncomingExternalScan,
  loadActiveHostSessionCode,
  loadHidScannerConfig,
  loadSerialScannerConfig,
  normalizeScannedCode,
  saveActiveHostSessionCode,
  saveHidScannerConfig,
  saveSerialScannerConfig,
  ScanDispatchFeedback,
  SerialScannerConfig,
} from '../lib/externalScanner';
import {
  acknowledgePhoneScan,
  closeScannerSession,
  createScannerSession,
  subscribeScannerScans,
  subscribeScannerSession,
  updateScannerSessionTarget,
} from '../services/scannerSessionService';
import { useBarcodeScanner } from '../hooks/useBarcodeScanner';
import { SerialScannerState, useSerialScanner } from '../hooks/useSerialScanner';
import {
  ScannerScanEvent,
  ScannerSession,
  ScannerTargetContext,
} from '../types/pos';

export type ExternalScanHandler = (
  scan: IncomingExternalScan,
) => ScanDispatchFeedback | Promise<ScanDispatchFeedback | void> | void;

interface ConsumerEntry {
  id: string;
  priority: number;
  handler: ExternalScanHandler;
}

export interface ScannerHubContextValue {
  hidConfig: HidScannerConfig;
  setHidConfig: (next: HidScannerConfig) => void;
  hidTestCaptures: Array<{ id: string; raw: string; clean: string; atMs: number }>;
  setHubModalOpen: (open: boolean) => void;
  hubModalOpen: boolean;

  serialConfig: SerialScannerConfig;
  setSerialConfig: (next: SerialScannerConfig) => void;
  serialState: SerialScannerState;

  phoneSession: ScannerSession | null;
  phoneLoading: boolean;
  phoneError: string | null;
  startPhonePairing: () => Promise<void>;
  regeneratePhonePairing: () => Promise<void>;
  setPhoneTargetContext: (target: ScannerTargetContext) => Promise<void>;
  stopPhonePairing: () => Promise<void>;

  lastScan: IncomingExternalScan | null;
  totalExternalScans: number;
  connectedDeviceSummary: {
    phoneConnected: boolean;
    serialConnected: boolean;
    hidArmed: boolean;
    activeCount: number;
  };

  registerConsumer: (id: string, priority: number, handler: ExternalScanHandler) => void;
  unregisterConsumer: (id: string) => void;
  triggerSyntheticScan: (code: string, channel?: ExternalScanChannel) => void;
}

const ScannerHubContext = createContext<ScannerHubContextValue | null>(null);

interface ScannerHubProviderProps {
  storeId: string | null;
  userUid: string | null;
  userName: string;
  scannerPaused: boolean;
  hubModalOpen: boolean;
  setHubModalOpen: (open: boolean) => void;
  children: React.ReactNode;
}

export function ScannerHubProvider({
  storeId,
  userUid,
  userName,
  scannerPaused,
  hubModalOpen,
  setHubModalOpen,
  children,
}: ScannerHubProviderProps) {
  const [hidConfig, setHidConfigState] = useState<HidScannerConfig>(() => loadHidScannerConfig());
  const [serialConfig, setSerialConfigState] = useState<SerialScannerConfig>(() =>
    loadSerialScannerConfig(),
  );
  const [hidTestCaptures, setHidTestCaptures] = useState<
    Array<{ id: string; raw: string; clean: string; atMs: number }>
  >([]);

  const [phoneSession, setPhoneSession] = useState<ScannerSession | null>(null);
  const [phoneLoading, setPhoneLoading] = useState(false);
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [activePairingCode, setActivePairingCode] = useState<string | null>(() =>
    storeId ? loadActiveHostSessionCode(storeId) : null,
  );

  const [lastScan, setLastScan] = useState<IncomingExternalScan | null>(null);
  const [totalExternalScans, setTotalExternalScans] = useState(0);

  const consumersRef = useRef<Map<string, ConsumerEntry>>(new Map());
  const seenPhoneScanIdsRef = useRef<Set<string>>(new Set());
  const initialPhoneSnapshotHandledRef = useRef(false);
  const activePairingCodeRef = useRef(activePairingCode);
  activePairingCodeRef.current = activePairingCode;
  const storeIdRef = useRef(storeId);
  storeIdRef.current = storeId;
  const phoneLabelRef = useRef('');
  phoneLabelRef.current = phoneSession?.phoneLabel || '';

  const setHidConfig = useCallback((next: HidScannerConfig) => {
    setHidConfigState(next);
    saveHidScannerConfig(next);
  }, []);

  const setSerialConfig = useCallback((next: SerialScannerConfig) => {
    setSerialConfigState(next);
    saveSerialScannerConfig(next);
  }, []);

  const registerConsumer = useCallback(
    (id: string, priority: number, handler: ExternalScanHandler) => {
      consumersRef.current.set(id, { id, priority, handler });
    },
    [],
  );

  const unregisterConsumer = useCallback((id: string) => {
    consumersRef.current.delete(id);
  }, []);

  const dispatchIncomingScan = useCallback(
    async (scan: IncomingExternalScan) => {
      setLastScan(scan);
      setTotalExternalScans((n) => n + 1);

      // Select highest-priority active consumer
      let top: ConsumerEntry | null = null;
      for (const entry of consumersRef.current.values()) {
        if (!top || entry.priority > top.priority) {
          top = entry;
        }
      }

      let feedback: ScanDispatchFeedback | void;
      if (top) {
        try {
          feedback = await top.handler(scan);
        } catch {
          feedback = {
            status: 'info',
            message: `Received ${scan.code}`,
          };
        }
      } else {
        feedback = {
          status: 'info',
          message: `Open Register or Inventory to route ${scan.code}`,
        };
      }

      // Send real-time acknowledgment back to paired phone
      const currentStoreId = storeIdRef.current;
      const currentCode = activePairingCodeRef.current;
      if (scan.channel === 'phone' && currentStoreId && currentCode && typeof scan.seq === 'number') {
        const ack: ScanDispatchFeedback = feedback || {
          status: 'matched',
          message: `Received ${scan.code}`,
        };
        void acknowledgePhoneScan({
          storeId: currentStoreId,
          pairingCode: currentCode,
          seq: scan.seq,
          code: scan.code,
          status: ack.status,
          message: ack.message,
        });
      }
    },
    [],
  );

  // 1. HID Keyboard Wedge Listener (captures globally when enabled, or logs to Hub tester while modal is open)
  useBarcodeScanner({
    enabled: hidConfig.enabled && (!scannerPaused || hubModalOpen),
    minLength: hidConfig.minLength,
    maxInterCharMs: hidConfig.maxInterCharMs,
    terminator: hidConfig.terminator,
    stripPrefix: hidConfig.stripPrefix,
    stripSuffix: hidConfig.stripSuffix,
    onScan: (cleanCode, rawCode) => {
      if (hubModalOpen) {
        setHidTestCaptures((prev) =>
          [
            {
              id: `${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              raw: rawCode,
              clean: cleanCode,
              atMs: Date.now(),
            },
            ...prev,
          ].slice(0, 8),
        );
        return;
      }

      void dispatchIncomingScan({
        id: `hid_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        code: cleanCode,
        rawCode,
        channel: 'hid',
        receivedAtMs: Date.now(),
      });
    },
  });

  // 2. Wired Web Serial Port Scanner
  const serialState = useSerialScanner({
    config: serialConfig,
    onScan: (cleanCode, rawFrame) => {
      void dispatchIncomingScan({
        id: `serial_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        code: cleanCode,
        rawCode: rawFrame,
        channel: 'serial',
        receivedAtMs: Date.now(),
      });
    },
  });

  // Restore saved pairing code if storeId changes
  useEffect(() => {
    if (!storeId) {
      setActivePairingCode(null);
      setPhoneSession(null);
      return;
    }
    const saved = loadActiveHostSessionCode(storeId);
    setActivePairingCode(saved);
  }, [storeId]);

  // 3. Subscribe to Firestore wireless phone pairing session & scan stream
  useEffect(() => {
    if (!storeId || !activePairingCode) {
      setPhoneSession(null);
      seenPhoneScanIdsRef.current.clear();
      initialPhoneSnapshotHandledRef.current = false;
      return;
    }

    seenPhoneScanIdsRef.current.clear();
    initialPhoneSnapshotHandledRef.current = false;

    const unsubSession = subscribeScannerSession(
      storeId,
      activePairingCode,
      (session) => {
        if (!session || session.status === 'closed') {
          setPhoneSession(null);
          saveActiveHostSessionCode(storeId, null);
          setActivePairingCode(null);
          return;
        }
        setPhoneSession(session);
      },
      (err) => {
        setPhoneError(err instanceof Error ? err.message : 'Unable to sync phone scanner session.');
      },
    );

    const unsubScans = subscribeScannerScans(
      storeId,
      activePairingCode,
      (scans: ScannerScanEvent[]) => {
        // On initial snapshot load, mark historical scans as seen so we don't replay stale scans on refresh
        if (!initialPhoneSnapshotHandledRef.current) {
          initialPhoneSnapshotHandledRef.current = true;
          for (const item of scans) {
            seenPhoneScanIdsRef.current.add(item.id);
          }
          return;
        }

        // Dispatch newly arrived scans in chronological sequence order
        const unseen = scans
          .filter((s) => !seenPhoneScanIdsRef.current.has(s.id))
          .sort((a, b) => a.seq - b.seq);

        for (const item of unseen) {
          seenPhoneScanIdsRef.current.add(item.id);
          const normalized = normalizeScannedCode(item.code);
          if (!normalized) continue;
          void dispatchIncomingScan({
            id: item.id,
            code: normalized,
            rawCode: item.code,
            channel: 'phone',
            receivedAtMs: Date.now(),
            seq: item.seq,
            senderLabel: phoneLabelRef.current || 'Phone Camera',
          });
        }
      },
      () => {
        // Session error handler already surfaces subscription failures
      },
    );

    return () => {
      unsubSession();
      unsubScans();
    };
  }, [storeId, activePairingCode, dispatchIncomingScan]);

  const startPhonePairing = useCallback(async () => {
    if (!storeId || !userUid) return;
    setPhoneLoading(true);
    setPhoneError(null);
    try {
      const created = await createScannerSession({
        storeId,
        hostUid: userUid,
        hostName: userName || 'Workstation',
        targetContext: 'auto',
      });
      saveActiveHostSessionCode(storeId, created.pairingCode);
      setActivePairingCode(created.pairingCode);
      setPhoneSession(created);
    } catch (err) {
      setPhoneError(err instanceof Error ? err.message : 'Unable to start phone pairing session.');
    } finally {
      setPhoneLoading(false);
    }
  }, [storeId, userUid, userName]);

  const stopPhonePairing = useCallback(async () => {
    const code = activePairingCodeRef.current;
    if (!storeId || !code) return;
    setPhoneLoading(true);
    try {
      await closeScannerSession({ storeId, pairingCode: code });
      saveActiveHostSessionCode(storeId, null);
      setActivePairingCode(null);
      setPhoneSession(null);
    } catch (err) {
      setPhoneError(err instanceof Error ? err.message : 'Unable to close pairing session.');
    } finally {
      setPhoneLoading(false);
    }
  }, [storeId]);

  const regeneratePhonePairing = useCallback(async () => {
    const prevCode = activePairingCodeRef.current;
    if (storeId && prevCode) {
      await closeScannerSession({ storeId, pairingCode: prevCode }).catch(() => {});
    }
    await startPhonePairing();
  }, [storeId, startPhonePairing]);

  const setPhoneTargetContext = useCallback(
    async (target: ScannerTargetContext) => {
      const code = activePairingCodeRef.current;
      if (!storeId || !code) return;
      await updateScannerSessionTarget({ storeId, pairingCode: code, targetContext: target });
    },
    [storeId],
  );

  const triggerSyntheticScan = useCallback(
    (code: string, channel: ExternalScanChannel = 'hid') => {
      const clean = normalizeScannedCode(code);
      if (!clean) return;
      void dispatchIncomingScan({
        id: `syn_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        code: clean,
        rawCode: code,
        channel,
        receivedAtMs: Date.now(),
      });
    },
    [dispatchIncomingScan],
  );

  const connectedDeviceSummary = useMemo(() => {
    const phoneConnected = phoneSession?.status === 'connected';
    const serialConnected = serialState.status === 'connected';
    const hidArmed = hidConfig.enabled;
    const activeCount =
      (phoneConnected ? 1 : 0) + (serialConnected ? 1 : 0) + (hidArmed ? 1 : 0);
    return {
      phoneConnected,
      serialConnected,
      hidArmed,
      activeCount,
    };
  }, [phoneSession?.status, serialState.status, hidConfig.enabled]);

  const value = useMemo<ScannerHubContextValue>(
    () => ({
      hidConfig,
      setHidConfig,
      hidTestCaptures,
      hubModalOpen,
      setHubModalOpen,
      serialConfig,
      setSerialConfig,
      serialState,
      phoneSession,
      phoneLoading,
      phoneError,
      startPhonePairing,
      regeneratePhonePairing,
      setPhoneTargetContext,
      stopPhonePairing,
      lastScan,
      totalExternalScans,
      connectedDeviceSummary,
      registerConsumer,
      unregisterConsumer,
      triggerSyntheticScan,
    }),
    [
      hidConfig,
      setHidConfig,
      hidTestCaptures,
      hubModalOpen,
      setHubModalOpen,
      serialConfig,
      setSerialConfig,
      serialState,
      phoneSession,
      phoneLoading,
      phoneError,
      startPhonePairing,
      regeneratePhonePairing,
      setPhoneTargetContext,
      stopPhonePairing,
      lastScan,
      totalExternalScans,
      connectedDeviceSummary,
      registerConsumer,
      unregisterConsumer,
      triggerSyntheticScan,
    ],
  );

  return <ScannerHubContext.Provider value={value}>{children}</ScannerHubContext.Provider>;
}

export function useScannerHubOptional(): ScannerHubContextValue | null {
  return useContext(ScannerHubContext);
}

/**
 * Registers the current screen/modal as an active external scan consumer.
 * Highest priority active consumer receives scans from HID gun, Web Serial, and Paired Phone.
 */
export function useExternalScanConsumer(options: {
  id: string;
  enabled: boolean;
  priority: number;
  onScan: ExternalScanHandler;
}): boolean {
  const hub = useScannerHubOptional();
  const onScanRef = useRef(options.onScan);
  onScanRef.current = options.onScan;

  useEffect(() => {
    if (!hub || !options.enabled) return;
    hub.registerConsumer(options.id, options.priority, (scan) => onScanRef.current(scan));
    return () => {
      hub.unregisterConsumer(options.id);
    };
  }, [hub, options.id, options.enabled, options.priority]);

  return Boolean(hub);
}
