import React, { useState } from 'react';
import { Mic, MicOff, Volume2, VolumeX, X } from 'lucide-react';
import { SpeechListeningStatus } from '../hooks/useSpeechRecognition';

export interface VoiceFeedbackState {
  kind: 'success' | 'error' | 'info';
  message: string;
  transcript: string;
}

interface VoiceCommandBarProps {
  status: SpeechListeningStatus;
  isSpeaking: boolean;
  errorMessage: string | null;
  interimTranscript: string;
  feedback: VoiceFeedbackState | null;
  readbackMuted: boolean;
  onToggleReadbackMute: () => void;
  onRunTextCommand: (command: string) => void;
  onClose: () => void;
}

export function VoiceCommandBar({
  status,
  isSpeaking,
  errorMessage,
  interimTranscript,
  feedback,
  readbackMuted,
  onToggleReadbackMute,
  onRunTextCommand,
  onClose,
}: VoiceCommandBarProps) {
  const [manualInput, setManualInput] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = manualInput.trim();
    if (!trimmed) return;
    onRunTextCommand(trimmed);
    setManualInput('');
  };

  const statusLabel = isSpeaking
    ? 'Speaking'
    : status === 'listening'
      ? 'Listening'
      : status === 'paused'
        ? 'Paused'
        : status === 'unsupported'
          ? 'Speech API Unsupported'
          : status === 'error'
            ? 'Mic Unavailable'
            : 'Standby';

  const isListeningActive = status === 'listening' && !isSpeaking;

  return (
    <div
      className={`px-4 py-3 rounded-xl glass-panel border space-y-2.5 ${
        isListeningActive
          ? 'border-sage-500/60'
          : status === 'error' || status === 'unsupported'
            ? 'border-red-500/40'
            : ''
      }`}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          {isListeningActive ? (
            <Mic className="w-4 h-4 text-sage-400 shrink-0" />
          ) : (
            <MicOff className="w-4 h-4 text-[#64748B] shrink-0" />
          )}

          <div className="min-w-0 flex-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
            <span
              className={`font-semibold whitespace-nowrap ${
                isListeningActive
                  ? 'text-sage-300'
                  : status === 'error' || status === 'unsupported'
                    ? 'text-red-300'
                    : 'text-[#CBD5E1]'
              }`}
            >
              {statusLabel}
            </span>

            <span className="text-[#64748B]" aria-hidden="true">
              ·
            </span>

            {interimTranscript ? (
              <span className="text-[#CBD5E1] italic truncate">“{interimTranscript}”</span>
            ) : feedback ? (
              <span
                className={`truncate ${
                  feedback.kind === 'success'
                    ? 'text-sage-400'
                    : feedback.kind === 'error'
                      ? 'text-terracotta-300'
                      : 'text-[#CBD5E1]'
                }`}
              >
                {feedback.message}
              </span>
            ) : (
              <span className="text-[#94A3B8] truncate">
                Try “Add two candles”, “Void last item”, “15% discount”, or “Open checkout”
              </span>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={onToggleReadbackMute}
            className={`px-2.5 py-1.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              readbackMuted
                ? 'bg-[#090B0E] border-[#242936] text-[#94A3B8] hover:text-[#F1F5F9]'
                : 'bg-[#171B23] border-sage-500/40 text-sage-300 hover:border-sage-400/70'
            }`}
            title={readbackMuted ? 'Unmute spoken confirmation' : 'Mute spoken confirmation'}
          >
            {readbackMuted ? (
              <VolumeX className="w-3.5 h-3.5 shrink-0" />
            ) : (
              <Volume2 className="w-3.5 h-3.5 shrink-0" />
            )}
            <span>{readbackMuted ? 'Voice Muted' : 'Readback On'}</span>
          </button>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-[#171B23] cursor-pointer"
            aria-label="Turn off voice command mode"
            title="Turn off Voice Command mode"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {(errorMessage || status === 'unsupported') && (
        <p className="text-xs text-amber-300/90">
          {errorMessage ||
            'SpeechRecognition is not supported in this browser. Use the command bar below to run hands-free syntax directly.'}
        </p>
      )}

      <form onSubmit={handleSubmit} className="flex items-center gap-2">
        <input
          type="text"
          value={manualInput}
          onChange={(e) => setManualInput(e.target.value)}
          placeholder='Say or test a command (e.g. "Add 2 vases", "Void last item", "10% discount")...'
          maxLength={120}
          className="flex-1 min-w-0 px-3 py-1.5 rounded-lg bg-[#090B0E] border border-[#242936] text-xs text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-sage-500"
        />
        <button
          type="submit"
          disabled={!manualInput.trim()}
          className="px-3 py-1.5 rounded-lg glass-surface border hover:border-sage-500/60 disabled:opacity-40 text-xs font-medium text-[#F1F5F9] transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          Run Command
        </button>
      </form>
    </div>
  );
}
