import crypto from 'node:crypto';
import { MongoClient, type Collection, type Db } from 'mongodb';
import type { ChatHistoryMessage, ChatRole, RetrievedSource } from '../types.ts';

const DEFAULT_DB_NAME = 'my_ai_chatbot';
const MAX_CONVERSATION_LIST = 100;
const ID_PATTERN = /^[a-zA-Z0-9_-]{1,128}$/;

export interface ConversationDocument {
  _id: string;
  title: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface MessageDocument {
  _id: string;
  conversationId: string;
  role: ChatRole;
  content: string;
  sources?: RetrievedSource[];
  createdAt: Date;
}

export interface ConversationSummary {
  id: string;
  title: string;
  messageCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface StoredMessageDTO {
  id: string;
  role: ChatRole;
  content: string;
  sources?: RetrievedSource[];
  timestamp: string;
}

let cachedClient: MongoClient | null = null;
let cachedUri: string | null = null;
let cachedDb: Db | null = null;
let connectPromise: Promise<Db> | null = null;

function getConfiguredUri(): string | null {
  const uri = process.env.MONGODB_URI?.trim() || process.env.MONGODB_URL?.trim();
  if (!uri || uri === 'YOUR_MONGODB_URI' || uri === 'YOUR_MONGODB_URL') {
    return null;
  }
  return uri;
}

export function getMongoDbName(): string {
  const dbName = process.env.MONGODB_DB_NAME?.trim();
  if (!dbName || !/^[a-zA-Z0-9_-]{1,64}$/.test(dbName)) {
    return DEFAULT_DB_NAME;
  }
  return dbName;
}

export function isMongoConfigured(): boolean {
  return Boolean(getConfiguredUri());
}

export function isValidConversationId(value: unknown): value is string {
  return typeof value === 'string' && ID_PATTERN.test(value.trim());
}

export class MongoServiceError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function resetConnectionCache(): void {
  cachedDb = null;
  connectPromise = null;
}

async function getDatabase(): Promise<Db> {
  const uri = getConfiguredUri();
  if (!uri) {
    throw new MongoServiceError(
      503,
      'MongoDB is not configured yet. Add MONGODB_URI in Settings > Secrets.',
    );
  }

  if (cachedDb && cachedUri === uri) {
    return cachedDb;
  }

  if (connectPromise && cachedUri === uri) {
    return connectPromise;
  }

  if (cachedClient && cachedUri !== uri) {
    try {
      await cachedClient.close();
    } catch {
      // Ignore close errors when rotating connection string
    }
    cachedClient = null;
    resetConnectionCache();
  }

  cachedUri = uri;
  connectPromise = (async () => {
    const client = new MongoClient(uri, {
      serverSelectionTimeoutMS: 5000,
      connectTimeoutMS: 5000,
      maxPoolSize: 10,
    });

    try {
      await client.connect();
      const db = client.db(getMongoDbName());
      const conversations = db.collection<ConversationDocument>('conversations');
      const messages = db.collection<MessageDocument>('messages');

      await Promise.all([
        conversations.createIndex({ updatedAt: -1 }),
        messages.createIndex({ conversationId: 1, createdAt: 1 }),
      ]);

      cachedClient = client;
      cachedDb = db;
      return db;
    } catch (error) {
      resetConnectionCache();
      try {
        await client.close();
      } catch {
        // Ignore cleanup failure
      }
      throw error;
    }
  })();

  return connectPromise;
}

async function getCollections(): Promise<{
  conversations: Collection<ConversationDocument>;
  messages: Collection<MessageDocument>;
}> {
  const db = await getDatabase();
  return {
    conversations: db.collection<ConversationDocument>('conversations'),
    messages: db.collection<MessageDocument>('messages'),
  };
}

export function deriveConversationTitle(text: string): string {
  const singleLine = text.replace(/\s+/g, ' ').trim();
  if (singleLine.length <= 44) {
    return singleLine || 'New Chat';
  }
  return `${singleLine.slice(0, 44).trimEnd()}...`;
}

export async function pingMongo(): Promise<boolean> {
  if (!isMongoConfigured()) {
    return false;
  }
  const db = await getDatabase();
  await db.command({ ping: 1 });
  return true;
}

export async function listConversations(): Promise<ConversationSummary[]> {
  const { conversations, messages } = await getCollections();

  const docs = await conversations
    .find({})
    .sort({ updatedAt: -1 })
    .limit(MAX_CONVERSATION_LIST)
    .toArray();

  if (docs.length === 0) {
    return [];
  }

  const ids = docs.map((doc) => doc._id);
  const counts = await messages
    .aggregate<{ _id: string; count: number }>([
      { $match: { conversationId: { $in: ids } } },
      { $group: { _id: '$conversationId', count: { $sum: 1 } } },
    ])
    .toArray();

  const countMap = new Map<string, number>(counts.map((row) => [row._id, row.count]));

  return docs.map((doc) => ({
    id: doc._id,
    title: doc.title,
    messageCount: countMap.get(doc._id) ?? 0,
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
  }));
}

export async function getConversationWithMessages(conversationId: string): Promise<{
  conversation: ConversationSummary;
  messages: StoredMessageDTO[];
} | null> {
  if (!isValidConversationId(conversationId)) {
    throw new MongoServiceError(400, 'Invalid conversation ID.');
  }

  const { conversations, messages } = await getCollections();
  const doc = await conversations.findOne({ _id: conversationId });
  if (!doc) {
    return null;
  }

  const messageDocs = await messages
    .find({ conversationId })
    .sort({ createdAt: 1 })
    .toArray();

  return {
    conversation: {
      id: doc._id,
      title: doc.title,
      messageCount: messageDocs.length,
      createdAt: doc.createdAt.toISOString(),
      updatedAt: doc.updatedAt.toISOString(),
    },
    messages: messageDocs.map((msg) => ({
      id: msg._id,
      role: msg.role,
      content: msg.content,
      sources: msg.sources && msg.sources.length > 0 ? msg.sources : undefined,
      timestamp: msg.createdAt.toISOString(),
    })),
  };
}

export async function getRecentHistoryFromMongo(
  conversationId: string,
  limit = 40,
): Promise<ChatHistoryMessage[]> {
  if (!isValidConversationId(conversationId)) {
    return [];
  }

  const { messages } = await getCollections();
  const recentDocs = await messages
    .find({ conversationId })
    .sort({ createdAt: -1 })
    .limit(Math.max(1, Math.min(limit, 80)))
    .toArray();

  return recentDocs.reverse().map((doc) => ({
    role: doc.role,
    content: doc.content,
  }));
}

export async function persistChatTurn(params: {
  conversationId: string;
  userMessage: string;
  assistantReply: string;
  sources?: RetrievedSource[];
}): Promise<void> {
  if (!isValidConversationId(params.conversationId)) {
    return;
  }

  const { conversations, messages } = await getCollections();
  const userTimestamp = new Date();
  const assistantTimestamp = new Date(userTimestamp.getTime() + 1);

  await conversations.updateOne(
    { _id: params.conversationId },
    {
      $setOnInsert: {
        title: deriveConversationTitle(params.userMessage),
        createdAt: userTimestamp,
      },
      $set: {
        updatedAt: assistantTimestamp,
      },
    },
    { upsert: true },
  );

  const userDoc: MessageDocument = {
    _id: crypto.randomUUID(),
    conversationId: params.conversationId,
    role: 'user',
    content: params.userMessage,
    createdAt: userTimestamp,
  };

  const assistantDoc: MessageDocument = {
    _id: crypto.randomUUID(),
    conversationId: params.conversationId,
    role: 'assistant',
    content: params.assistantReply,
    ...(params.sources && params.sources.length > 0 ? { sources: params.sources } : {}),
    createdAt: assistantTimestamp,
  };

  await messages.insertMany([userDoc, assistantDoc]);
}

export async function deleteConversationById(conversationId: string): Promise<boolean> {
  if (!isValidConversationId(conversationId)) {
    throw new MongoServiceError(400, 'Invalid conversation ID.');
  }

  const { conversations, messages } = await getCollections();
  const [deleteResult] = await Promise.all([
    conversations.deleteOne({ _id: conversationId }),
    messages.deleteMany({ conversationId }),
  ]);

  return deleteResult.deletedCount > 0;
}
