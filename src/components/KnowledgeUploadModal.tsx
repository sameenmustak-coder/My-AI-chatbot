import { AlertCircle, CheckCircle2, Database, FileText, FileUp, Loader2, X } from 'lucide-react';
import { type ChangeEvent, type FormEvent, useCallback, useEffect, useRef, useState } from 'react';

interface KnowledgeUploadModalProps {
  isOpen: boolean;
  onClose: () => void;
}

interface UploadResult {
  docId: string;
  chunksIndexed: number;
  namespace: string;
}

interface StoredDocSummary {
  id: string;
  title?: string;
  preview?: string;
}

const MAX_TITLE_LENGTH = 200;
const MAX_TEXT_LENGTH = 50000;
const MAX_FILE_BYTES = 200 * 1024;

export function KnowledgeUploadModal({ isOpen, onClose }: KnowledgeUploadModalProps) {
  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  const [fileName, setFileName] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [result, setResult] = useState<UploadResult | null>(null);
  const [storedDocs, setStoredDocs] = useState<StoredDocSummary[]>([]);
  const [isLoadingDocs, setIsLoadingDocs] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const titleInputRef = useRef<HTMLInputElement>(null);

  const fetchStoredDocs = useCallback(async () => {
    setIsLoadingDocs(true);
    try {
      const response = await fetch('/api/knowledge/documents');
      if (!response.ok) return;
      const data = (await response.json()) as {
        documents?: StoredDocSummary[];
      };
      if (Array.isArray(data.documents)) {
        setStoredDocs(data.documents);
      }
    } catch {
      // Ignore background list errors
    } finally {
      setIsLoadingDocs(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;

    void fetchStoredDocs();

    const timer = window.setTimeout(() => {
      titleInputRef.current?.focus();
    }, 50);

    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape' && !isSubmitting) {
        onClose();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, isSubmitting, onClose, fetchStoredDocs]);

  if (!isOpen) {
    return null;
  }

  const resetForm = () => {
    setTitle('');
    setText('');
    setFileName(null);
    setErrorMessage(null);
    setResult(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleClose = () => {
    if (isSubmitting) return;
    setErrorMessage(null);
    onClose();
  };

  const handleFileSelect = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;

    setErrorMessage(null);
    setResult(null);

    if (file.size > MAX_FILE_BYTES) {
      setErrorMessage('File is too large. Please select a text file under 200 KB.');
      event.target.value = '';
      return;
    }

    try {
      const content = await file.text();
      if (!content.trim()) {
        setErrorMessage('Selected file is empty.');
        event.target.value = '';
        return;
      }

      if (content.length > MAX_TEXT_LENGTH) {
        setErrorMessage(
          `File content exceeds ${MAX_TEXT_LENGTH.toLocaleString()} characters.`,
        );
        event.target.value = '';
        return;
      }

      setFileName(file.name);
      setText(content);
      if (!title.trim()) {
        const cleanName = file.name.replace(/\.[^/.]+$/, '').slice(0, MAX_TITLE_LENGTH);
        setTitle(cleanName || file.name.slice(0, MAX_TITLE_LENGTH));
      }
    } catch {
      setErrorMessage('Could not read the selected file.');
    }
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (isSubmitting) return;

    const trimmedTitle = title.trim();
    const trimmedText = text.trim();

    if (!trimmedTitle || !trimmedText) {
      setErrorMessage('Please enter both a document title and text content.');
      return;
    }

    setIsSubmitting(true);
    setErrorMessage(null);
    setResult(null);

    try {
      const response = await fetch('/api/knowledge', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          title: trimmedTitle,
          text: trimmedText,
          source: fileName ? `file:${fileName}` : 'ui-text-upload',
        }),
      });

      let payload: {
        docId?: unknown;
        chunksIndexed?: unknown;
        namespace?: unknown;
        error?: unknown;
      } | null = null;

      try {
        payload = (await response.json()) as {
          docId?: unknown;
          chunksIndexed?: unknown;
          namespace?: unknown;
          error?: unknown;
        };
      } catch {
        payload = null;
      }

      if (!response.ok) {
        const message =
          payload && typeof payload.error === 'string' && payload.error.trim()
            ? payload.error.trim()
            : 'Failed to index document into Pinecone.';
        setErrorMessage(message);
        return;
      }

      setResult({
        docId: typeof payload?.docId === 'string' ? payload.docId : '',
        chunksIndexed: typeof payload?.chunksIndexed === 'number' ? payload.chunksIndexed : 1,
        namespace: typeof payload?.namespace === 'string' ? payload.namespace : 'default',
      });
      void fetchStoredDocs();
    } catch {
      setErrorMessage('Network error while uploading document. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const canSubmit =
    title.trim().length > 0 &&
    text.trim().length > 0 &&
    title.length <= MAX_TITLE_LENGTH &&
    text.length <= MAX_TEXT_LENGTH &&
    !isSubmitting;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/40 backdrop-blur-[1px]"
      onClick={handleClose}
      role="dialog"
      aria-modal="true"
      aria-labelledby="upload-doc-heading"
    >
      <div
        className="w-full max-w-lg max-h-[90dvh] flex flex-col bg-white rounded-2xl border border-slate-200 shadow-xl overflow-hidden animate-message-enter"
        onClick={(event) => event.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-4 px-6 py-4 shrink-0 border-b border-slate-200/80">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-teal-50 text-teal-700 flex items-center justify-center shrink-0">
              <FileUp className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2
                id="upload-doc-heading"
                className="font-display text-base font-semibold text-slate-900 truncate"
              >
                Upload Knowledge Document
              </h2>
              <p className="text-xs text-slate-500 truncate">
                Index text into Pinecone for RAG answers
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleClose}
            disabled={isSubmitting}
            aria-label="Close upload dialog"
            className="inline-flex items-center justify-center w-9 h-9 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Form body */}
        <form onSubmit={handleSubmit} className="p-6 space-y-4 overflow-y-auto chat-scroll">
          {/* File picker */}
          <div>
            <input
              ref={fileInputRef}
              type="file"
              accept=".txt,.md,.csv,.json,text/plain,text/markdown"
              onChange={(event) => {
                void handleFileSelect(event);
              }}
              className="hidden"
              id="knowledge-file-input"
            />
            <label
              htmlFor="knowledge-file-input"
              className="flex items-center justify-between gap-3 px-4 py-3 rounded-xl border border-dashed border-slate-300 bg-slate-50/70 hover:bg-slate-100/80 hover:border-teal-600/60 cursor-pointer transition-colors"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <FileText className="w-4 h-4 text-teal-700 shrink-0" />
                <span className="text-sm text-slate-700 truncate">
                  {fileName ? fileName : 'Choose a .txt, .md, or .json file'}
                </span>
              </div>
              <span className="text-xs font-medium text-teal-700 whitespace-nowrap shrink-0">
                Browse file
              </span>
            </label>
          </div>

          {/* Document title */}
          <div>
            <label
              htmlFor="knowledge-doc-title"
              className="block text-xs font-semibold text-slate-700 mb-1.5"
            >
              Document Title
            </label>
            <input
              ref={titleInputRef}
              id="knowledge-doc-title"
              type="text"
              value={title}
              onChange={(event) => {
                setTitle(event.target.value);
                setResult(null);
              }}
              maxLength={MAX_TITLE_LENGTH}
              placeholder="e.g. Company Policy, Product FAQ"
              disabled={isSubmitting}
              className="w-full h-10 px-3.5 rounded-xl bg-slate-50 border border-slate-200 text-sm text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15 transition-all"
            />
          </div>

          {/* Document text */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label
                htmlFor="knowledge-doc-text"
                className="text-xs font-semibold text-slate-700"
              >
                Document Text
              </label>
              <span className="text-xs text-slate-400 tabular-nums">
                {text.length.toLocaleString()} / {MAX_TEXT_LENGTH.toLocaleString()}
              </span>
            </div>
            <textarea
              id="knowledge-doc-text"
              rows={5}
              value={text}
              onChange={(event) => {
                setText(event.target.value);
                setResult(null);
              }}
              maxLength={MAX_TEXT_LENGTH}
              placeholder="Paste or type text here, or choose a file above..."
              disabled={isSubmitting}
              className="w-full px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-sm leading-relaxed text-slate-900 placeholder:text-slate-400 resize-y min-h-[120px] max-h-[220px] focus:bg-white focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15 transition-all chat-scroll"
            />
          </div>

          {errorMessage && (
            <div
              role="alert"
              className="flex items-start gap-2.5 px-3.5 py-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs leading-relaxed"
            >
              <AlertCircle className="w-4 h-4 mt-0.5 shrink-0 text-rose-600" />
              <span>{errorMessage}</span>
            </div>
          )}

          {result && (
            <div
              role="status"
              className="flex items-start gap-2.5 px-3.5 py-2.5 rounded-xl bg-teal-50 border border-teal-200 text-teal-900 text-xs leading-relaxed"
            >
              <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0 text-teal-700" />
              <div>
                <p className="font-medium">
                  Stored in Pinecone ({result.chunksIndexed}{' '}
                  {result.chunksIndexed === 1 ? 'chunk' : 'chunks'} in {result.namespace})
                </p>
                <p className="mt-0.5 text-teal-700">
                  Close this dialog and ask a question about this document in chat.
                </p>
              </div>
            </div>
          )}

          {/* Actions */}
          <div className="flex items-center justify-end gap-2.5 pt-1">
            {result ? (
              <>
                <button
                  type="button"
                  onClick={resetForm}
                  className="h-10 px-4 rounded-xl text-sm font-medium text-slate-700 hover:text-slate-900 hover:bg-slate-100 border border-slate-200 transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
                >
                  Upload Another
                </button>
                <button
                  type="button"
                  onClick={handleClose}
                  className="h-10 px-4 rounded-xl text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
                >
                  Done
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={handleClose}
                  disabled={isSubmitting}
                  className="h-10 px-4 rounded-xl text-sm font-medium text-slate-700 hover:text-slate-900 hover:bg-slate-100 border border-slate-200 transition-colors disabled:opacity-50 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={!canSubmit}
                  className="inline-flex items-center justify-center gap-2 h-10 px-4 rounded-xl text-sm font-medium text-white bg-teal-700 hover:bg-teal-800 disabled:bg-slate-200 disabled:text-slate-400 disabled:cursor-not-allowed transition-colors whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
                >
                  {isSubmitting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Uploading...</span>
                    </>
                  ) : (
                    <>
                      <FileUp className="w-4 h-4" />
                      <span>Upload to Pinecone</span>
                    </>
                  )}
                </button>
              </>
            )}
          </div>

          {/* Stored in Pinecone summary */}
          <div className="pt-3 border-t border-slate-200/80">
            <div className="flex items-center justify-between mb-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-600">
                <Database className="w-3.5 h-3.5 text-teal-700" />
                <span>Stored in Pinecone</span>
              </div>
              <span className="text-xs text-slate-400 tabular-nums">
                {isLoadingDocs ? 'Checking...' : `${storedDocs.length} chunks`}
              </span>
            </div>

            {!isLoadingDocs && storedDocs.length === 0 ? (
              <p className="text-xs text-slate-400">
                No documents stored in Pinecone yet.
              </p>
            ) : (
              <div className="max-h-28 overflow-y-auto chat-scroll space-y-1.5 pr-1">
                {storedDocs.map((doc) => (
                  <div
                    key={doc.id}
                    className="px-3 py-2 rounded-lg bg-slate-50 border border-slate-200/70 text-xs"
                  >
                    <p className="font-medium text-slate-800 truncate">
                      {doc.title || doc.id}
                    </p>
                    {doc.preview && (
                      <p className="mt-0.5 text-slate-500 truncate">{doc.preview}</p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </form>
      </div>
    </div>
  );
}
