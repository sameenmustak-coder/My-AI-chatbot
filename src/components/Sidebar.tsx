import { MessageSquare, PanelLeftClose, Plus, Trash2, X } from 'lucide-react';
import { BrandMark } from './BrandMark';
import type { Conversation } from '../types/chat';

interface SidebarProps {
  conversations: Conversation[];
  activeConversationId: string | null;
  isOpenMobile: boolean;
  isCollapsedDesktop: boolean;
  onNewChat: () => void;
  onSelectConversation: (id: string) => void;
  onDeleteConversation: (id: string) => void;
  onCloseMobile: () => void;
  onCollapseDesktop: () => void;
}

function formatHistoryTime(date: Date): string {
  return date.toLocaleTimeString([], {
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function Sidebar({
  conversations,
  activeConversationId,
  isOpenMobile,
  isCollapsedDesktop,
  onNewChat,
  onSelectConversation,
  onDeleteConversation,
  onCloseMobile,
  onCollapseDesktop,
}: SidebarProps) {
  return (
    <>
      {/* Mobile / Tablet backdrop */}
      {isOpenMobile && (
        <div
          className="fixed inset-0 z-30 bg-slate-900/30 backdrop-blur-[1px] lg:hidden transition-opacity"
          onClick={onCloseMobile}
          aria-hidden="true"
        />
      )}

      <aside
        aria-label="Sidebar navigation"
        className={[
          'fixed inset-y-0 left-0 z-40 flex flex-col w-[276px] bg-slate-50 border-r border-slate-200/80 transition-transform duration-200 ease-out',
          'lg:static lg:z-auto lg:shrink-0',
          isOpenMobile ? 'translate-x-0 shadow-xl lg:shadow-none' : '-translate-x-full',
          isCollapsedDesktop ? 'lg:hidden' : 'lg:translate-x-0',
        ].join(' ')}
      >
        {/* Top brand header */}
        <div className="flex items-center justify-between gap-3 px-4 h-16 shrink-0 border-b border-slate-200/60">
          <div className="flex items-center gap-3 min-w-0">
            <BrandMark className="w-8 h-8" />
            <h1 className="font-display text-[15px] font-semibold tracking-tight text-slate-900 truncate whitespace-nowrap">
              My AI Chatbot
            </h1>
          </div>

          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Close sidebar"
            className="lg:hidden inline-flex items-center justify-center w-9 h-9 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
          >
            <X className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={onCollapseDesktop}
            aria-label="Collapse sidebar"
            title="Collapse sidebar"
            className="hidden lg:inline-flex items-center justify-center w-8 h-8 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
          >
            <PanelLeftClose className="w-4 h-4" />
          </button>
        </div>

        {/* New Chat button */}
        <div className="p-4 pb-3 shrink-0">
          <button
            type="button"
            onClick={() => {
              onNewChat();
              onCloseMobile();
            }}
            className="w-full inline-flex items-center justify-center gap-2 h-11 px-4 rounded-xl bg-teal-700 hover:bg-teal-800 active:scale-[0.99] text-white text-sm font-medium transition-all shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-50 whitespace-nowrap"
          >
            <Plus className="w-4 h-4 shrink-0" />
            <span>New Chat</span>
          </button>
        </div>

        {/* Chat History section */}
        <div className="flex-1 flex flex-col min-h-0 px-3 pb-4">
          <div className="flex items-center justify-between px-2 pt-2 pb-2 shrink-0">
            <h2 className="text-xs font-semibold text-slate-500">
              Chat History
            </h2>
            {conversations.length > 0 && (
              <span className="text-xs text-slate-400 tabular-nums">
                {conversations.length}
              </span>
            )}
          </div>

          <div className="flex-1 overflow-y-auto chat-scroll space-y-1 pr-0.5">
            {conversations.length === 0 ? (
              <div className="px-3 py-8 text-center">
                <p className="text-sm text-slate-500 leading-relaxed">
                  Your session conversations will appear here.
                </p>
              </div>
            ) : (
              conversations.map((conversation) => {
                const isActive = conversation.id === activeConversationId;
                const messageCount =
                  conversation.messagesLoaded === false
                    ? (conversation.messageCount ?? conversation.messages.length)
                    : conversation.messages.length;

                return (
                  <div
                    key={conversation.id}
                    className={[
                      'group relative flex items-center gap-2 rounded-xl transition-colors',
                      isActive
                        ? 'bg-white text-slate-900 shadow-[0_1px_2px_rgba(15,23,42,0.06)] ring-1 ring-slate-200/80'
                        : 'text-slate-700 hover:bg-slate-200/55',
                    ].join(' ')}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onSelectConversation(conversation.id);
                        onCloseMobile();
                      }}
                      className="flex-1 min-w-0 flex items-start gap-2.5 px-3 py-2.5 text-left rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
                    >
                      <MessageSquare
                        className={[
                          'w-4 h-4 mt-0.5 shrink-0 transition-colors',
                          isActive ? 'text-teal-700' : 'text-slate-400 group-hover:text-slate-500',
                        ].join(' ')}
                      />
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium truncate leading-snug">
                          {conversation.title}
                        </p>
                        <p className="mt-0.5 text-xs text-slate-500 tabular-nums flex items-center gap-1.5">
                          <span>
                            {messageCount} {messageCount === 1 ? 'message' : 'messages'}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{formatHistoryTime(conversation.updatedAt)}</span>
                        </p>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation();
                        onDeleteConversation(conversation.id);
                      }}
                      aria-label={`Delete conversation ${conversation.title}`}
                      title="Delete conversation"
                      className={[
                        'mr-1.5 inline-flex items-center justify-center w-8 h-8 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-all shrink-0',
                        'opacity-100 lg:opacity-0 lg:group-hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500',
                      ].join(' ')}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </aside>
    </>
  );
}
