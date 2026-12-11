import { useCallback, useEffect, useRef, useState } from 'react';
import {
  extractSerialFrames,
  isWebSerialSupported,
  SerialScannerConfig,
} from '../lib/externalScanner';

export type SerialConnectionStatus =
  | 'unsupported'
  | 'disconnected'
  | 'connecting'
  | 'connected'
  | 'error';

interface WebSerialPortInfo {
  usbVendorId?: number;
  usbProductId?: number;
}

interface WebSerialPort {
  open: (options: { baudRate: number }) => Promise<void>;
  close: () => Promise<void>;
  getInfo?: () => WebSerialPortInfo;
  readable: ReadableStream<Uint8Array> | null;
}

interface WebSerialNavigator {
  serial?: {
    requestPort: () => Promise<WebSerialPort>;
  };
}

interface UseSerialScannerOptions {
  config: SerialScannerConfig;
  onScan: (code: string, rawFrame: string) => void;
}

export interface SerialScannerState {
  supported: boolean;
  status: SerialConnectionStatus;
  portLabel: string;
  errorMessage: string | null;
  lastRawFrame: string | null;
  scanCount: number;
  connect: () => Promise<void>;
  disconnect: () => Promise<void>;
}

function formatPortLabel(port: WebSerialPort): string {
  try {
    const info = port.getInfo?.();
    if (info && typeof info.usbVendorId === 'number' && typeof info.usbProductId === 'number') {
      const vid = info.usbVendorId.toString(16).toUpperCase().padStart(4, '0');
      const pid = info.usbProductId.toString(16).toUpperCase().padStart(4, '0');
      return `Serial Port (${vid}:${pid})`;
    }
  } catch {
    // Ignore port metadata lookup failures
  }
  return 'Wired Serial Scanner';
}

export function useSerialScanner({ config, onScan }: UseSerialScannerOptions): SerialScannerState {
  const supported = isWebSerialSupported();
  const [status, setStatus] = useState<SerialConnectionStatus>(
    supported ? 'disconnected' : 'unsupported',
  );
  const [portLabel, setPortLabel] = useState('');
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [lastRawFrame, setLastRawFrame] = useState<string | null>(null);
  const [scanCount, setScanCount] = useState(0);

  const onScanRef = useRef(onScan);
  onScanRef.current = onScan;

  const configRef = useRef(config);
  configRef.current = config;

  const portRef = useRef<WebSerialPort | null>(null);
  const readerRef = useRef<ReadableStreamDefaultReader<string> | null>(null);
  const pipeDoneRef = useRef<Promise<void> | null>(null);
  const closingRef = useRef(false);

  const cleanupPort = useCallback(async () => {
    closingRef.current = true;
    const reader = readerRef.current;
    readerRef.current = null;
    if (reader) {
      try {
        await reader.cancel();
      } catch {
        // Ignore cancel failures
      }
      try {
        reader.releaseLock();
      } catch {
        // Ignore lock release failures
      }
    }

    if (pipeDoneRef.current) {
      try {
        await pipeDoneRef.current;
      } catch {
        // Pipe exits cleanly after reader.cancel()
      }
      pipeDoneRef.current = null;
    }

    const port = portRef.current;
    portRef.current = null;
    if (port) {
      try {
        await port.close();
      } catch {
        // Ignore close errors if unplugged
      }
    }
  }, []);

  const disconnect = useCallback(async () => {
    await cleanupPort();
    setStatus(supported ? 'disconnected' : 'unsupported');
    setPortLabel('');
    setErrorMessage(null);
  }, [cleanupPort, supported]);

  const connect = useCallback(async () => {
    const nav = typeof navigator !== 'undefined' ? (navigator as unknown as WebSerialNavigator) : null;
    if (!nav?.serial?.requestPort) {
      setStatus('unsupported');
      setErrorMessage(
        'Wired Web Serial requires Chrome, Edge, or Opera on desktop over HTTPS. Use USB HID gun mode or Phone Camera pairing on this browser.',
      );
      return;
    }

    setErrorMessage(null);
    setStatus('connecting');

    try {
      await cleanupPort();
      closingRef.current = false;

      const port = await nav.serial.requestPort();
      await port.open({ baudRate: configRef.current.baudRate });

      if (!port.readable) {
        await port.close().catch(() => {});
        throw new Error('Selected serial port does not provide a readable barcode stream.');
      }

      portRef.current = port;
      setPortLabel(formatPortLabel(port));
      setStatus('connected');

      const decoder = new TextDecoderStream();
      pipeDoneRef.current = port.readable.pipeTo(decoder.writable as unknown as WritableStream<Uint8Array>).catch(() => {});
      const reader = decoder.readable.getReader();
      readerRef.current = reader;

      let buffer = '';
      void (async () => {
        try {
          while (!closingRef.current) {
            const { value, done } = await reader.read();
            if (done) break;
            if (!value) continue;

            const currentCfg = configRef.current;
            const { frames, remainder } = extractSerialFrames(
              buffer,
              value,
              currentCfg.lineEnding,
              {
                stripPrefix: currentCfg.stripPrefix,
                stripSuffix: currentCfg.stripSuffix,
              },
            );
            buffer = remainder;

            for (const frame of frames) {
              setLastRawFrame(frame);
              setScanCount((c) => c + 1);
              onScanRef.current(frame, frame);
            }
          }
        } catch (err) {
          if (!closingRef.current) {
            setStatus('error');
            setErrorMessage(
              err instanceof Error
                ? err.message
                : 'Serial scanner disconnected unexpectedly.',
            );
          }
        } finally {
          if (!closingRef.current && portRef.current === port) {
            await cleanupPort();
            setStatus('disconnected');
            setPortLabel('');
          }
        }
      })();
    } catch (err) {
      await cleanupPort();
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.toLowerCase().includes('no port selected') || msg.toLowerCase().includes('cancelled')) {
        setStatus('disconnected');
        setErrorMessage(null);
        return;
      }
      setStatus('error');
      setErrorMessage(msg || 'Unable to connect to serial scanner.');
    }
  }, [cleanupPort]);

  useEffect(() => {
    return () => {
      void cleanupPort();
    };
  }, [cleanupPort]);

  return {
    supported,
    status,
    portLabel,
    errorMessage,
    lastRawFrame,
    scanCount,
    connect,
    disconnect,
  };
}
