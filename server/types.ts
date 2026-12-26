export type ChatRole = 'user' | 'assistant';

export interface ChatHistoryMessage {
  role: ChatRole;
  content: string;
}

export interface RetrievedSource {
  id: string;
  title?: string;
  snippet?: string;
  score?: number;
}

export interface ChatResponsePayload {
  reply: string;
  conversationId?: string;
  sources?: RetrievedSource[];
}
