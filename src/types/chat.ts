export interface ChatSource {
  id: string;
  title?: string;
  snippet?: string;
  score?: number;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: Date;
  isError?: boolean;
  sources?: ChatSource[];
}

export interface Conversation {
  id: string;
  title: string;
  messages: ChatMessage[];
  messageCount?: number;
  messagesLoaded?: boolean;
  createdAt: Date;
  updatedAt: Date;
}
