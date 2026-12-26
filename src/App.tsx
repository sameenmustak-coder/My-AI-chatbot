import { FileUp, Loader2, Menu, PanelLeftOpen, Plus } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { BrandMark } from './components/BrandMark';
import { ChatMessageItem } from './components/ChatMessageItem';
import { KnowledgeUploadModal } from './components/KnowledgeUploadModal';
import { MessageComposer } from './components/MessageComposer';
import { Sidebar } from './components/Sidebar';
import type { ChatMessage, ChatSource, Conversation } from './types/chat';

function createId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function deriveTitle(messageText: string): string {
  const singleLine = messageText.replace(/\s+/g, ' ').trim();
  if (singleLine.length <= 44) {
    return singleLine;
  }
  return `${singleLine.slice(0, 44).trimEnd()}...`;
}

interface StoredConversationSummary {
  id: string;
  title: string;
  messageCount: number;
  createdAt: string;
  updatedAt: string;
}

interface StoredMessagePayload {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: string;
  sources?: ChatSource[];
}

export default function App() {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [isMongoEnabled, setIsMongoEnabled] = useState(false);
  const [loadingConversationId, setLoadingConversationId] = useState<string | null>(null);
  const [pendingByConversation, setPendingByConversation] = useState<Record<string, boolean>>({});
  const [isSidebarOpenMobile, setIsSidebarOpenMobile] = useState(false);
  const [isSidebarCollapsedDesktop, setIsSidebarCollapsedDesktop] = useState(false);
  const [isUploadModalOpen, setIsUploadModalOpen] = useState(false);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const abortControllersRef = useRef<Map<string, AbortController>>(new Map());
  const inFlightRef = useRef<Set<string>>(new Set());

  const activeConversation = useMemo(
    () => conversations.find((conversation) => conversation.id === activeConversationId) ?? null,
    [conversations, activeConversationId],
  );

  const messages = activeConversation?.messages ?? [];
  const isActivePending = activeConversationId
    ? Boolean(pendingByConversation[activeConversationId])
    : false;
  const isActiveLoadingMessages =
    activeConversationId !== null && loadingConversationId === activeConversationId;

  useEffect(() => {
    let cancelled = false;

    const loadPersistedConversations = async () => {
      try {
        const response = await fetch('/api/conversations');
        if (!response.ok) return;
        const data = (await response.json()) as {
          configured?: boolean;
          conversations?: StoredConversationSummary[];
        };
        if (cancelled) return;

        if (!data.configured) {
          setIsMongoEnabled(false);
          return;
        }

        setIsMongoEnabled(true);
        if (Array.isArray(data.conversations) && data.conversations.length > 0) {
          setConversations(
            data.conversations.map((item) => ({
              id: item.id,
              title: item.title,
              messages: [],
              messageCount: item.messageCount,
              messagesLoaded: false,
              createdAt: new Date(item.createdAt),
              updatedAt: new Date(item.updatedAt),
            })),
          );
        }
      } catch {
        // Keep session-only mode silently if backend is unavailable
      }
    };

    void loadPersistedConversations();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (messages.length > 0 || isActivePending) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }
  }, [messages.length, isActivePending, activeConversationId]);

  useEffect(() => {
    const controllers = abortControllersRef.current;
    return () => {
      for (const controller of controllers.values()) {
        controller.abort();
      }
      controllers.clear();
    };
  }, []);

  const appendMessageToConversation = (conversationId: string, message: ChatMessage) => {
    setConversations((prev) => {
      const exists = prev.some((item) => item.id === conversationId);
      if (!exists) {
        return prev;
      }
      return prev.map((conversation) =>
        conversation.id === conversationId
          ? {
              ...conversation,
              messages: [...conversation.messages, message],
              messageCount: conversation.messages.length + 1,
              messagesLoaded: true,
              updatedAt: message.timestamp,
            }
          : conversation,
      );
    });
  };

  const handleSendMessage = async () => {
    const trimmed = draft.trim();
    if (!trimmed) return;

    if (activeConversationId && inFlightRef.current.has(activeConversationId)) {
      return;
    }

    const now = new Date();
    const userMessage: ChatMessage = {
      id: createId(),
      role: 'user',
      content: trimmed,
      timestamp: now,
    };

    let targetConversationId: string;
    let historyForRequest: Array<{ role: 'user' | 'assistant'; content: string }>;

    if (activeConversationId === null) {
      targetConversationId = createId();
      historyForRequest = [];
      const newConversation: Conversation = {
        id: targetConversationId,
        title: deriveTitle(trimmed),
        messages: [userMessage],
        messageCount: 1,
        messagesLoaded: true,
        createdAt: now,
        updatedAt: now,
      };
      setConversations((prev) => [newConversation, ...prev]);
      setActiveConversationId(targetConversationId);
    } else {
      targetConversationId = activeConversationId;
      const existing = conversations.find((item) => item.id === activeConversationId);
      historyForRequest = (existing?.messages ?? [])
        .filter((item) => !item.isError)
        .map((item) => ({
          role: item.role,
          content: item.content,
        }));

      setConversations((prev) => {
        const updated = prev.map((conversation) =>
          conversation.id === targetConversationId
            ? {
                ...conversation,
                messages: [...conversation.messages, userMessage],
                messageCount: conversation.messages.length + 1,
                messagesLoaded: true,
                updatedAt: now,
              }
            : conversation,
        );
        const current = updated.find((item) => item.id === targetConversationId);
        const rest = updated.filter((item) => item.id !== targetConversationId);
        return current ? [current, ...rest] : updated;
      });
    }

    setDraft('');
    inFlightRef.current.add(targetConversationId);
    setPendingByConversation((prev) => ({ ...prev, [targetConversationId]: true }));

    const controller = new AbortController();
    abortControllersRef.current.set(targetConversationId, controller);

    try {
      const response = await fetch('/api/chat', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          conversationId: targetConversationId,
          message: trimmed,
          history: historyForRequest,
        }),
        signal: controller.signal,
      });

      let payload: { reply?: unknown; error?: unknown; sources?: unknown } | null = null;
      try {
        payload = (await response.json()) as {
          reply?: unknown;
          error?: unknown;
          sources?: unknown;
        };
      } catch {
        payload = null;
      }

      if (!response.ok) {
        const errorMessage =
          payload && typeof payload.error === 'string' && payload.error.trim()
            ? payload.error.trim()
            : 'Unable to get a response from the server. Please try again.';

        appendMessageToConversation(targetConversationId, {
          id: createId(),
          role: 'assistant',
          content: errorMessage,
          timestamp: new Date(),
          isError: true,
        });
        return;
      }

      const replyText =
        payload && typeof payload.reply === 'string' ? payload.reply.trim() : '';

      if (!replyText) {
        appendMessageToConversation(targetConversationId, {
          id: createId(),
          role: 'assistant',
          content: 'Received an empty response from the assistant. Please try again.',
          timestamp: new Date(),
          isError: true,
        });
        return;
      }

      const sources = Array.isArray(payload?.sources)
        ? payload.sources.filter(
            (item): item is ChatSource =>
              Boolean(item && typeof item === 'object' && typeof item.id === 'string'),
          )
        : undefined;

      appendMessageToConversation(targetConversationId, {
        id: createId(),
        role: 'assistant',
        content: replyText,
        timestamp: new Date(),
        sources: sources && sources.length > 0 ? sources : undefined,
      });
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        return;
      }

      appendMessageToConversation(targetConversationId, {
        id: createId(),
        role: 'assistant',
        content: 'Network error. Please check your connection and try again.',
        timestamp: new Date(),
        isError: true,
      });
    } finally {
      abortControllersRef.current.delete(targetConversationId);
      inFlightRef.current.delete(targetConversationId);
      setPendingByConversation((prev) => {
        if (!(targetConversationId in prev)) {
          return prev;
        }
        const next = { ...prev };
        delete next[targetConversationId];
        return next;
      });
    }
  };

  const handleNewChat = () => {
    setActiveConversationId(null);
    setDraft('');
  };

  const handleSelectConversation = async (id: string) => {
    setActiveConversationId(id);
    setDraft('');

    const selected = conversations.find((item) => item.id === id);
    if (!isMongoEnabled || !selected || selected.messagesLoaded !== false) {
      return;
    }

    setLoadingConversationId(id);
    try {
      const response = await fetch(`/api/conversations/${encodeURIComponent(id)}`);
      if (!response.ok) return;
      const data = (await response.json()) as {
        messages?: StoredMessagePayload[];
      };

      const loadedMessages: ChatMessage[] = Array.isArray(data.messages)
        ? data.messages.map((msg) => ({
            id: msg.id,
            role: msg.role,
            content: msg.content,
            timestamp: new Date(msg.timestamp),
            sources: msg.sources && msg.sources.length > 0 ? msg.sources : undefined,
          }))
        : [];

      setConversations((prev) =>
        prev.map((item) =>
          item.id === id
            ? {
                ...item,
                messages: loadedMessages,
                messageCount: loadedMessages.length,
                messagesLoaded: true,
              }
            : item,
        ),
      );
    } catch {
      // Leave current state safely if load fails
    } finally {
      setLoadingConversationId((current) => (current === id ? null : current));
    }
  };

  const handleDeleteConversation = (id: string) => {
    const controller = abortControllersRef.current.get(id);
    if (controller) {
      controller.abort();
      abortControllersRef.current.delete(id);
    }
    inFlightRef.current.delete(id);
    setPendingByConversation((prev) => {
      if (!(id in prev)) {
        return prev;
      }
      const next = { ...prev };
      delete next[id];
      return next;
    });
    setConversations((prev) => prev.filter((conversation) => conversation.id !== id));
    if (activeConversationId === id) {
      setActiveConversationId(null);
    }

    if (isMongoEnabled) {
      void fetch(`/api/conversations/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      }).catch(() => {
        // Ignore network errors during background delete
      });
    }
  };

  return (
    <div className="flex h-dvh w-full overflow-hidden bg-white text-slate-900">
      <Sidebar
        conversations={conversations}
        activeConversationId={activeConversationId}
        isOpenMobile={isSidebarOpenMobile}
        isCollapsedDesktop={isSidebarCollapsedDesktop}
        onNewChat={handleNewChat}
        onSelectConversation={(id) => {
          void handleSelectConversation(id);
        }}
        onDeleteConversation={handleDeleteConversation}
        onCloseMobile={() => setIsSidebarOpenMobile(false)}
        onCollapseDesktop={() => setIsSidebarCollapsedDesktop(true)}
      />

      <main className="flex-1 flex flex-col min-w-0 h-full bg-white">
        {/* Top bar */}
        <header className="flex items-center justify-between gap-4 px-4 sm:px-6 h-16 shrink-0 border-b border-slate-200/70 bg-white">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setIsSidebarOpenMobile(true)}
              aria-label="Open chat history"
              className="lg:hidden inline-flex items-center justify-center w-10 h-10 -ml-1 rounded-xl text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 shrink-0"
            >
              <Menu className="w-5 h-5" />
            </button>

            {isSidebarCollapsedDesktop && (
              <button
                type="button"
                onClick={() => setIsSidebarCollapsedDesktop(false)}
                aria-label="Expand sidebar"
                title="Expand sidebar"
                className="hidden lg:inline-flex items-center justify-center w-9 h-9 -ml-1 rounded-xl text-slate-600 hover:text-slate-900 hover:bg-slate-100 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 shrink-0"
              >
                <PanelLeftOpen className="w-5 h-5" />
              </button>
            )}

            <p className="font-display text-[15px] font-semibold tracking-tight text-slate-900 truncate whitespace-nowrap">
              {activeConversation ? activeConversation.title : 'My AI Chatbot'}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setIsUploadModalOpen(true)}
              aria-label="Upload document"
              title="Upload document to Pinecone"
              className="inline-flex items-center gap-1.5 h-9 px-3 sm:px-3.5 rounded-lg text-sm font-medium text-slate-700 hover:text-slate-900 hover:bg-slate-100 border border-slate-200/80 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
            >
              <FileUp className="w-4 h-4 shrink-0 text-teal-700" />
              <span className="hidden sm:inline">Upload Document</span>
            </button>

            <button
              type="button"
              onClick={handleNewChat}
              className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg text-sm font-medium text-slate-700 hover:text-slate-900 hover:bg-slate-100 border border-slate-200/80 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 lg:hidden"
            >
              <Plus className="w-4 h-4 shrink-0" />
              <span>New Chat</span>
            </button>

            {isSidebarCollapsedDesktop && (
              <button
                type="button"
                onClick={handleNewChat}
                className="hidden lg:inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg text-sm font-medium text-slate-700 hover:text-slate-900 hover:bg-slate-100 border border-slate-200/80 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
              >
                <Plus className="w-4 h-4 shrink-0" />
                <span>New Chat</span>
              </button>
            )}
          </div>
        </header>

        {/* Conversation viewport */}
        <section
          aria-label="Conversation"
          className="flex-1 overflow-y-auto chat-scroll px-4 sm:px-6 lg:px-8"
        >
          {isActiveLoadingMessages ? (
            <div className="min-h-full flex flex-col items-center justify-center py-12 text-center">
              <div className="inline-flex items-center gap-2.5 text-sm text-slate-500">
                <Loader2 className="w-4 h-4 animate-spin text-teal-700" />
                <span>Loading conversation...</span>
              </div>
            </div>
          ) : messages.length === 0 ? (
            <div className="min-h-full flex flex-col items-center justify-center py-12 text-center">
              <div className="max-w-lg mx-auto flex flex-col items-center">
                <BrandMark className="w-12 h-12 mb-6 shadow-sm" />
                <h2 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900 leading-tight text-balance">
                  Hello! How can I help you today?
                </h2>
                <p className="mt-3 text-[15px] text-slate-500 leading-relaxed max-w-md">
                  Type a message below to start your conversation.
                </p>
              </div>
            </div>
          ) : (
            <div className="max-w-3xl mx-auto py-8 sm:py-10 space-y-6">
              {messages.map((message) => (
                <ChatMessageItem key={message.id} message={message} />
              ))}

              {isActivePending && (
                <div
                  role="status"
                  aria-live="polite"
                  className="flex items-start gap-3 animate-message-enter"
                >
                  <BrandMark className="w-8 h-8 mt-0.5 shrink-0" />
                  <div className="inline-flex items-center gap-2.5 px-4 py-3 rounded-2xl rounded-bl-sm bg-slate-50 border border-slate-200/80 text-slate-500 text-sm">
                    <Loader2 className="w-4 h-4 animate-spin text-teal-700" />
                    <span>Thinking...</span>
                  </div>
                </div>
              )}

              <div ref={messagesEndRef} className="h-2" aria-hidden="true" />
            </div>
          )}
        </section>

        {/* Bottom message input */}
        <MessageComposer
          value={draft}
          onChange={setDraft}
          onSend={handleSendMessage}
          isLoading={isActivePending}
        />
      </main>

      <KnowledgeUploadModal
        isOpen={isUploadModalOpen}
        onClose={() => setIsUploadModalOpen(false)}
      />
    </div>
  );
}
