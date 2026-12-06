import { useEffect, useRef, useState } from 'react';

interface SpeechRecognitionAlternativeLike {
  transcript: string;
  confidence: number;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike extends Event {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike;
  };
}

interface SpeechRecognitionErrorEventLike extends Event {
  error: string;
  message?: string;
}

interface SpeechRecognitionInstanceLike extends EventTarget {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  maxAlternatives: number;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onstart: ((ev: Event) => void) | null;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: ((ev: SpeechRecognitionErrorEventLike) => void) | null;
  onend: ((ev: Event) => void) | null;
}

type SpeechRecognitionConstructorLike = new () => SpeechRecognitionInstanceLike;

function getSpeechRecognitionConstructor(): SpeechRecognitionConstructorLike | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    SpeechRecognition?: SpeechRecognitionConstructorLike;
    webkitSpeechRecognition?: SpeechRecognitionConstructorLike;
  };
  return win.SpeechRecognition || win.webkitSpeechRecognition || null;
}

export type SpeechListeningStatus = 'idle' | 'listening' | 'paused' | 'unsupported' | 'error';

interface UseSpeechRecognitionOptions {
  enabled: boolean;
  paused?: boolean;
  lang?: string;
  onCommand: (transcript: string) => void;
}

export function useSpeechRecognition({
  enabled,
  paused = false,
  lang = 'en-US',
  onCommand,
}: UseSpeechRecognitionOptions) {
  const SpeechCtor = getSpeechRecognitionConstructor();
  const supported = Boolean(SpeechCtor);

  const [status, setStatus] = useState<SpeechListeningStatus>(() =>
    supported ? 'idle' : 'unsupported',
  );
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [interimTranscript, setInterimTranscript] = useState('');

  const onCommandRef = useRef(onCommand);
  onCommandRef.current = onCommand;

  useEffect(() => {
    if (!supported || !SpeechCtor) {
      setStatus('unsupported');
      return;
    }

    if (!enabled) {
      setStatus('idle');
      setInterimTranscript('');
      setErrorMessage(null);
      return;
    }

    if (paused) {
      setStatus('paused');
      setInterimTranscript('');
      return;
    }

    let disposed = false;
    let fatalError = false;
    let restartTimer: number | null = null;
    let recognition: SpeechRecognitionInstanceLike | null = null;

    const startInstance = () => {
      if (disposed || fatalError) return;
      try {
        const instance = new SpeechCtor();
        instance.continuous = true;
        instance.interimResults = true;
        instance.maxAlternatives = 1;
        instance.lang = lang;

        instance.onstart = () => {
          if (disposed) return;
          setStatus('listening');
          setErrorMessage(null);
        };

        instance.onresult = (event) => {
          if (disposed) return;
          let interim = '';
          for (let i = event.resultIndex; i < event.results.length; i += 1) {
            const res = event.results[i];
            const phrase = res[0]?.transcript?.trim() || '';
            if (!phrase) continue;
            if (res.isFinal) {
              setInterimTranscript('');
              onCommandRef.current(phrase);
            } else {
              interim = phrase;
            }
          }
          if (interim) {
            setInterimTranscript(interim);
          }
        };

        instance.onerror = (event) => {
          if (disposed) return;
          const code = event.error;
          if (code === 'no-speech' || code === 'aborted') {
            return;
          }
          if (code === 'not-allowed' || code === 'service-not-allowed') {
            fatalError = true;
            setStatus('error');
            setErrorMessage(
              'Microphone permission was denied. Allow mic access or type a command below.',
            );
            return;
          }
          if (code === 'audio-capture') {
            fatalError = true;
            setStatus('error');
            setErrorMessage('No microphone detected. Connect a mic or type a command below.');
            return;
          }
          if (code === 'network') {
            fatalError = true;
            setStatus('error');
            setErrorMessage(
              'Browser speech service is unreachable offline. Type a command below.',
            );
            return;
          }
          setStatus('error');
          setErrorMessage(`Voice error (${code}). You can type a command below.`);
        };

        instance.onend = () => {
          if (disposed || fatalError) return;
          setInterimTranscript('');
          restartTimer = window.setTimeout(() => {
            startInstance();
          }, 260);
        };

        recognition = instance;
        instance.start();
      } catch {
        setStatus('error');
        setErrorMessage('Unable to start microphone listener. Type a command below.');
      }
    };

    startInstance();

    return () => {
      disposed = true;
      if (restartTimer !== null) {
        window.clearTimeout(restartTimer);
      }
      if (recognition) {
        recognition.onstart = null;
        recognition.onresult = null;
        recognition.onerror = null;
        recognition.onend = null;
        try {
          recognition.stop();
        } catch {
          // ignore stop errors on already-ended instances
        }
      }
    };
  }, [supported, SpeechCtor, enabled, paused, lang]);

  return {
    supported,
    status,
    errorMessage,
    interimTranscript,
  };
}
