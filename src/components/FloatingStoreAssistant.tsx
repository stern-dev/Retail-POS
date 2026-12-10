import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Loader2,
  MessageSquare,
  Send,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import {
  ASSISTANT_ROLES,
  AssistantRoleId,
  CHAT_MODEL_CHOICES,
  ChatResponseSpeed,
  MAX_CHAT_MESSAGE_CHARS,
  StoreChatMessage,
  getStarterPromptsForUser,
  loadStoredChatMessages,
  saveStoredChatMessages,
} from '../lib/storeChat';
import { sendStoreChatTurn } from '../services/storeChatService';
import { Store, StoreRole } from '../types/pos';

interface FloatingStoreAssistantProps {
  store: Store;
  userUid: string;
  userRole: StoreRole;
  isOnline: boolean;
}

export function FloatingStoreAssistant({
  store,
  userUid,
  userRole,
  isOnline,
}: FloatingStoreAssistantProps) {
  const [open, setOpen] = useState(false);
  const [assistantRole, setAssistantRole] = useState<AssistantRoleId>('operations_coach');
  const [speed, setSpeed] = useState<ChatResponseSpeed>('standard');
  const [messages, setMessages] = useState<StoreChatMessage[]>(() =>
    loadStoredChatMessages(store.id, userUid),
  );
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [failedPrompt, setFailedPrompt] = useState<string | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    setMessages(loadStoredChatMessages(store.id, userUid));
    setError(null);
    setFailedPrompt(null);
  }, [store.id, userUid]);

  useEffect(() => {
    if (!open) return;
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = scrollContainerRef.current.scrollHeight;
    }
  }, [messages, open, sending]);

  useEffect(() => {
    if (open) {
      inputRef.current?.focus();
    }
  }, [open]);

  const activeRoleMeta = useMemo(
    () => ASSISTANT_ROLES.find((r) => r.id === assistantRole) ?? ASSISTANT_ROLES[0],
    [assistantRole],
  );

  const starterPrompts = useMemo(
    () => getStarterPromptsForUser(assistantRole, userRole),
    [assistantRole, userRole],
  );

  const isElevated = userRole === 'owner' || userRole === 'manager';
  const authoritySummary = isElevated
    ? `${userRole === 'owner' ? 'Owner' : 'Manager'} access · Full store insights`
    : 'Cashier access · Register & stock availability';

  const handleClear = () => {
    setMessages([]);
    saveStoredChatMessages(store.id, userUid, []);
    setError(null);
    setFailedPrompt(null);
  };

  const handleSend = async (rawText: string) => {
    const clean = rawText.trim();
    if (!clean || !isOnline || sending) return;

    const userMsg: StoreChatMessage = {
      id: `u_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      role: 'user',
      text: clean,
      assistantRole,
      createdAtIso: new Date().toISOString(),
    };

    const historyBeforeTurn = messages;
    const optimistic = [...messages, userMsg];
    setMessages(optimistic);
    saveStoredChatMessages(store.id, userUid, optimistic);
    setDraft('');
    setSending(true);
    setError(null);
    setFailedPrompt(null);

    try {
      const res = await sendStoreChatTurn({
        storeId: store.id,
        assistantRole,
        speed,
        message: clean,
        history: historyBeforeTurn,
      });

      const assistantMsg: StoreChatMessage = {
        id: `a_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        role: 'assistant',
        text: res.reply,
        assistantRole: res.assistantRole,
        modelLabel: res.modelLabel,
        speed: res.speed,
        usedFallback: Boolean(res.usedFallback),
        createdAtIso: new Date().toISOString(),
      };

      const updated = [...optimistic, assistantMsg];
      setMessages(updated);
      saveStoredChatMessages(store.id, userUid, updated);
    } catch (err) {
      setMessages(historyBeforeTurn);
      saveStoredChatMessages(store.id, userUid, historyBeforeTurn);
      setFailedPrompt(clean);
      setDraft((prev) => (prev.trim() ? prev : clean));
      setError(err instanceof Error ? err.message : 'Unable to reach Store Assistant right now.');
    } finally {
      setSending(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void handleSend(draft);
    }
  };

  const roleLabelById = (id: AssistantRoleId): string =>
    ASSISTANT_ROLES.find((r) => r.id === id)?.label ?? 'Assistant';

  return (
    <div className="no-print fixed bottom-5 right-5 z-40 flex flex-col items-end gap-3">
      {open && (
        <section
          role="dialog"
          aria-label="Store Assistant Chat"
          data-testid="floating-assistant-drawer"
          className="w-[min(420px,calc(100vw-2rem))] h-[min(620px,calc(100vh-5.5rem))] glass-modal border rounded-2xl flex flex-col overflow-hidden"
        >
          {/* Header */}
          <div className="px-4 py-3.5 border-b border-white/[0.08] flex items-start justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-[#F1F5F9]">Store Assistant</h2>
              <p
                data-testid="assistant-authority-scope"
                className="text-[11px] text-[#94A3B8] mt-0.5 truncate"
              >
                {authoritySummary}
              </p>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {messages.length > 0 && (
                <button
                  type="button"
                  onClick={handleClear}
                  disabled={sending}
                  aria-label="Clear chat history"
                  title="Clear conversation"
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg glass-surface border text-[11px] font-medium text-[#94A3B8] hover:text-red-300 disabled:opacity-40 cursor-pointer whitespace-nowrap"
                >
                  <Trash2 className="w-3 h-3" aria-hidden="true" />
                  Clear
                </button>
              )}
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Close Store Assistant"
                className="p-1.5 rounded-lg glass-surface border text-[#94A3B8] hover:text-[#F1F5F9] cursor-pointer"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
          </div>

          {/* Role & Speed Switchers */}
          <div className="px-4 py-2.5 border-b border-white/[0.08] bg-[#090B0E]/45 space-y-2">
            <div
              role="group"
              aria-label="Assistant role"
              className="flex items-center gap-1 overflow-x-auto pb-0.5"
            >
              {ASSISTANT_ROLES.map((roleOpt) => {
                const active = assistantRole === roleOpt.id;
                return (
                  <button
                    key={roleOpt.id}
                    type="button"
                    onClick={() => setAssistantRole(roleOpt.id)}
                    aria-pressed={active}
                    className={`px-2.5 py-1.5 rounded-lg text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                      active
                        ? 'bg-[#242936] text-amber-300 border border-amber-500/40'
                        : 'text-[#94A3B8] hover:text-[#F1F5F9] hover:bg-white/[0.04]'
                    }`}
                  >
                    {roleOpt.label}
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[11px] text-[#64748B] truncate flex-1">{activeRoleMeta.shortDesc}</p>

              <div
                role="group"
                aria-label="Response speed mode"
                className="inline-flex items-center gap-1 p-0.5 rounded-lg bg-[#090B0E]/80 border border-white/[0.08] shrink-0"
              >
                <button
                  type="button"
                  onClick={() => setSpeed('standard')}
                  aria-pressed={speed === 'standard'}
                  className={`px-2 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    speed === 'standard'
                      ? 'bg-white/[0.12] text-[#F1F5F9]'
                      : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                  }`}
                >
                  Standard
                </button>
                <button
                  type="button"
                  onClick={() => setSpeed('fast')}
                  aria-pressed={speed === 'fast'}
                  className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    speed === 'fast'
                      ? 'bg-sage-500/20 text-sage-300'
                      : 'text-[#94A3B8] hover:text-[#F1F5F9]'
                  }`}
                >
                  <Zap className="w-3 h-3" aria-hidden="true" />
                  Fast
                </button>
              </div>
            </div>

            {!isElevated && (
              <p className="text-[11px] text-[#94A3B8]">
                Restricted: wholesale costs, profit margins, and supplier terms require Manager or
                Owner access.
              </p>
            )}
          </div>

          {/* Scrollable Message Thread */}
          <div
            ref={scrollContainerRef}
            data-testid="assistant-message-thread"
            className="flex-1 overflow-y-auto px-4 py-3 space-y-3"
          >
            {messages.length === 0 ? (
              <div className="py-3 space-y-3">
                <p className="text-xs text-[#CBD5E1] leading-relaxed">
                  Ask {activeRoleMeta.label} about {store.name} using{' '}
                  <span className="font-medium text-[#F1F5F9]">
                    {CHAT_MODEL_CHOICES[speed].label}
                  </span>
                  .
                </p>
                <div className="space-y-2">
                  <p className="text-[11px] text-[#64748B]">Suggested questions</p>
                  {starterPrompts.map((prompt) => (
                    <button
                      key={prompt}
                      type="button"
                      onClick={() => void handleSend(prompt)}
                      disabled={!isOnline || sending}
                      className="w-full text-left px-3 py-2 rounded-lg glass-inset border text-xs text-[#CBD5E1] hover:text-[#F1F5F9] hover:border-amber-500/40 disabled:opacity-40 cursor-pointer transition-colors"
                    >
                      {prompt}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              messages.map((msg) => {
                const isUser = msg.role === 'user';
                return (
                  <div
                    key={msg.id}
                    className={`p-3 rounded-xl border text-xs leading-relaxed ${
                      isUser
                        ? 'ml-6 bg-amber-500/12 border-amber-500/30 text-[#F1F5F9]'
                        : 'mr-4 glass-inset border text-[#CBD5E1]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 mb-1 text-[11px] text-[#94A3B8]">
                      <span className="font-medium text-[#CBD5E1]">
                        {isUser ? 'You' : roleLabelById(msg.assistantRole)}
                      </span>
                      {!isUser && msg.modelLabel && (
                        <span className="text-[#64748B]">
                          {msg.modelLabel}
                          {msg.usedFallback ? ' · fallback' : ''}
                        </span>
                      )}
                    </div>
                    <p className="whitespace-pre-line">{msg.text}</p>
                  </div>
                );
              })
            )}

            {sending && (
              <div
                data-testid="assistant-sending-indicator"
                className="mr-4 p-3 rounded-xl glass-inset border text-xs text-[#94A3B8] inline-flex items-center gap-2"
              >
                <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-400" aria-hidden="true" />
                Thinking with {CHAT_MODEL_CHOICES[speed].label}...
              </div>
            )}
          </div>

          {error && (
            <div
              role="alert"
              data-testid="assistant-error-banner"
              className="mx-4 mb-2 px-3 py-2 rounded-lg bg-red-500/10 border border-red-500/30 text-[11px] text-red-300 flex items-start justify-between gap-2"
            >
              <div className="flex items-start gap-2 min-w-0">
                <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" aria-hidden="true" />
                <span>{error}</span>
              </div>
              {failedPrompt && isOnline && !sending && (
                <button
                  type="button"
                  onClick={() => void handleSend(failedPrompt)}
                  className="px-2 py-1 rounded bg-red-500/20 hover:bg-red-500/30 text-red-200 font-medium cursor-pointer whitespace-nowrap shrink-0"
                >
                  Retry
                </button>
              )}
            </div>
          )}

          {/* Composer */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleSend(draft);
            }}
            className="p-3 border-t border-white/[0.08] bg-[#090B0E]/60 space-y-2"
          >
            {!isOnline && (
              <p className="text-[11px] text-amber-300">
                Offline · Reconnect to ask the Store Assistant
              </p>
            )}
            <div className="flex items-end gap-2">
              <textarea
                ref={inputRef}
                rows={2}
                value={draft}
                maxLength={MAX_CHAT_MESSAGE_CHARS}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={handleKeyDown}
                disabled={!isOnline || sending}
                placeholder={`Ask ${activeRoleMeta.label}...`}
                aria-label="Message Store Assistant"
                className="flex-1 resize-none px-3 py-2 rounded-lg glass-surface border text-xs text-[#F1F5F9] placeholder-[#64748B] focus:outline-none focus:border-amber-500 disabled:opacity-50"
              />
              <button
                type="submit"
                data-testid="assistant-send-btn"
                disabled={!draft.trim() || !isOnline || sending}
                aria-label="Send message"
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-lg bg-amber-500 hover:bg-amber-400 disabled:opacity-40 text-slate-950 font-semibold text-xs cursor-pointer whitespace-nowrap shrink-0"
              >
                <Send className="w-3.5 h-3.5" aria-hidden="true" />
                Send
              </button>
            </div>
          </form>
        </section>
      )}

      {/* Floating Trigger Button */}
      <button
        type="button"
        data-testid="floating-assistant-trigger"
        aria-expanded={open}
        aria-label={open ? 'Minimize Store Assistant' : 'Open Store Assistant'}
        onClick={() => setOpen((prev) => !prev)}
        className="inline-flex items-center gap-2 px-4 py-2.5 rounded-full bg-amber-500 hover:bg-amber-400 text-slate-950 font-semibold text-xs shadow-lg shadow-black/50 cursor-pointer whitespace-nowrap shrink-0 transition-transform active:scale-95"
      >
        <MessageSquare className="w-4 h-4" aria-hidden="true" />
        <span>{open ? 'Hide Assistant' : 'Store Assistant'}</span>
      </button>
    </div>
  );
}
