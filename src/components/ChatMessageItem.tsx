import { AlertCircle, Check, Copy } from 'lucide-react';
import { useState } from 'react';
import type { ChatMessage } from '../types/chat';
import { BrandMark } from './BrandMark';

interface ChatMessageItemProps {
  message: ChatMessage;
}

function formatMessageTime(date: Date): string {
  return date.toLocaleTimeString([], {
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function ChatMessageItem({ message }: ChatMessageItemProps) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(message.content);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Ignore clipboard failures in restricted contexts
    }
  };

  if (message.role === 'user') {
    return (
      <div className="group flex flex-col items-end animate-message-enter">
        <div className="flex items-end gap-2 max-w-[88%] sm:max-w-[78%] md:max-w-[72%]">
          <button
            type="button"
            onClick={handleCopy}
            aria-label={copied ? 'Copied message' : 'Copy message'}
            title={copied ? 'Copied' : 'Copy message'}
            className="mb-1 inline-flex items-center justify-center w-8 h-8 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-all shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
          >
            {copied ? (
              <Check className="w-3.5 h-3.5 text-teal-700" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
          </button>

          <div className="px-4 py-3 rounded-2xl rounded-br-sm bg-teal-700 text-white text-[15px] leading-relaxed whitespace-pre-wrap break-words shadow-[0_1px_2px_rgba(15,23,42,0.08)]">
            {message.content}
          </div>
        </div>

        <span className="mt-1.5 px-1 text-xs text-slate-400 tabular-nums">
          {formatMessageTime(message.timestamp)}
        </span>
      </div>
    );
  }

  return (
    <div className="group flex items-start gap-3 animate-message-enter">
      <BrandMark className="w-8 h-8 mt-0.5 shrink-0" />

      <div className="flex flex-col items-start min-w-0 max-w-[88%] sm:max-w-[80%] md:max-w-[76%]">
        <div className="flex items-end gap-2 max-w-full">
          {message.isError ? (
            <div
              role="alert"
              className="flex items-start gap-2.5 px-4 py-3 rounded-2xl rounded-bl-sm bg-rose-50 border border-rose-200/80 text-rose-800 text-[15px] leading-relaxed whitespace-pre-wrap break-words"
            >
              <AlertCircle className="w-4 h-4 mt-1 shrink-0 text-rose-600" />
              <span>{message.content}</span>
            </div>
          ) : (
            <div className="px-4 py-3 rounded-2xl rounded-bl-sm bg-slate-50 border border-slate-200/80 text-slate-900 text-[15px] leading-relaxed whitespace-pre-wrap break-words shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
              {message.content}
            </div>
          )}

          {!message.isError && (
            <button
              type="button"
              onClick={handleCopy}
              aria-label={copied ? 'Copied response' : 'Copy response'}
              title={copied ? 'Copied' : 'Copy response'}
              className="mb-1 inline-flex items-center justify-center w-8 h-8 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 transition-all shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
            >
              {copied ? (
                <Check className="w-3.5 h-3.5 text-teal-700" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
            </button>
          )}
        </div>

        <div className="mt-1.5 px-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-400">
          <span className="tabular-nums">{formatMessageTime(message.timestamp)}</span>
          {!message.isError && message.sources && message.sources.length > 0 && (
            <>
              <span aria-hidden="true">·</span>
              <span className="text-slate-500">
                Sources:{' '}
                {Array.from(
                  new Set(
                    message.sources
                      .map((source) => source.title?.trim())
                      .filter((title): title is string => Boolean(title)),
                  ),
                ).join(', ') || `${message.sources.length} matched`}
              </span>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
