import { ArrowUp, Loader2 } from 'lucide-react';
import { type KeyboardEvent, useEffect, useRef } from 'react';

interface MessageComposerProps {
  value: string;
  onChange: (value: string) => void;
  onSend: () => void;
  isLoading?: boolean;
}

const MAX_TEXTAREA_HEIGHT = 180;

export function MessageComposer({
  value,
  onChange,
  onSend,
  isLoading = false,
}: MessageComposerProps) {
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const canSend = value.trim().length > 0 && !isLoading;

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, MAX_TEXTAREA_HEIGHT)}px`;
  }, [value]);

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      if (canSend) {
        onSend();
      }
    }
  };

  return (
    <div className="shrink-0 bg-gradient-to-t from-white via-white to-white/90 pt-3 pb-4 sm:pb-6 px-4 sm:px-6 lg:px-8">
      <div className="max-w-3xl mx-auto">
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (canSend) {
              onSend();
            }
          }}
          className="relative flex items-end gap-2 bg-slate-50 border border-slate-200 rounded-2xl p-2 pl-4 shadow-[0_2px_10px_rgba(15,23,42,0.04)] focus-within:bg-white focus-within:border-teal-600/70 focus-within:ring-4 focus-within:ring-teal-600/10 transition-all"
        >
          <textarea
            ref={textareaRef}
            rows={1}
            value={value}
            onChange={(event) => onChange(event.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={isLoading ? 'Waiting for response...' : 'Type a message...'}
            aria-label="Message input"
            className="flex-1 min-h-[28px] max-h-[180px] py-2 bg-transparent text-[15px] leading-6 text-slate-900 placeholder:text-slate-400 resize-none focus:outline-none chat-scroll"
          />

          <button
            type="submit"
            disabled={!canSend}
            aria-label={isLoading ? 'Generating response' : 'Send message'}
            className={[
              'inline-flex items-center justify-center gap-1.5 h-10 px-4 rounded-xl text-sm font-medium transition-all shrink-0 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 focus-visible:ring-offset-2',
              canSend
                ? 'bg-teal-700 hover:bg-teal-800 text-white shadow-xs active:scale-[0.98] cursor-pointer'
                : 'bg-slate-200/80 text-slate-400 cursor-not-allowed',
            ].join(' ')}
          >
            {isLoading ? (
              <>
                <span className="hidden sm:inline">Sending</span>
                <Loader2 className="w-4 h-4 animate-spin" />
              </>
            ) : (
              <>
                <span className="hidden sm:inline">Send</span>
                <ArrowUp className="w-4 h-4 stroke-[2.25]" />
              </>
            )}
          </button>
        </form>

        <p className="mt-2.5 text-center text-xs text-slate-400 hidden sm:block">
          Press Enter to send
          <span aria-hidden="true" className="mx-1.5">
            ·
          </span>
          Shift + Enter for new line
        </p>
      </div>
    </div>
  );
}
