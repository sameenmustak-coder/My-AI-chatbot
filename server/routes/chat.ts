import { Router, type Request, type Response } from 'express';
import { GeminiServiceError, generateChatReply } from '../services/gemini.ts';
import {
  getRecentHistoryFromMongo,
  isMongoConfigured,
  isValidConversationId,
  persistChatTurn,
} from '../services/mongodb.ts';
import { retrieveRelevantContext } from '../services/pinecone.ts';
import type { ChatHistoryMessage, ChatResponsePayload, RetrievedSource } from '../types.ts';

const MAX_MESSAGE_LENGTH = 8000;
const MAX_HISTORY_MESSAGES = 40;
const MAX_HISTORY_TOTAL_CHARS = 32000;

const RATE_LIMIT_WINDOW_MS = 60 * 1000;
const RATE_LIMIT_MAX_REQUESTS = 30;
const rateLimitStore = new Map<string, number[]>();

function getClientKey(req: Request): string {
  return req.ip || req.socket.remoteAddress || 'unknown';
}

function isRateLimited(clientKey: string): boolean {
  const now = Date.now();
  const windowStart = now - RATE_LIMIT_WINDOW_MS;
  const existing = rateLimitStore.get(clientKey) ?? [];
  const recent = existing.filter((timestamp) => timestamp > windowStart);

  if (recent.length >= RATE_LIMIT_MAX_REQUESTS) {
    rateLimitStore.set(clientKey, recent);
    return true;
  }

  recent.push(now);
  rateLimitStore.set(clientKey, recent);

  if (rateLimitStore.size > 1000) {
    for (const [key, timestamps] of rateLimitStore.entries()) {
      const valid = timestamps.filter((timestamp) => timestamp > windowStart);
      if (valid.length === 0) {
        rateLimitStore.delete(key);
      } else {
        rateLimitStore.set(key, valid);
      }
    }
  }

  return false;
}

function sanitizeHistory(rawHistory: unknown): ChatHistoryMessage[] {
  if (!Array.isArray(rawHistory)) {
    return [];
  }

  const validItems: ChatHistoryMessage[] = [];
  for (const item of rawHistory) {
    if (!item || typeof item !== 'object') {
      continue;
    }

    const candidate = item as { role?: unknown; content?: unknown };
    if (candidate.role !== 'user' && candidate.role !== 'assistant') {
      continue;
    }
    if (typeof candidate.content !== 'string') {
      continue;
    }

    const content = candidate.content.trim();
    if (!content) {
      continue;
    }

    validItems.push({
      role: candidate.role,
      content: content.slice(0, MAX_MESSAGE_LENGTH),
    });
  }

  const recentItems = validItems.slice(-MAX_HISTORY_MESSAGES);
  const bounded: ChatHistoryMessage[] = [];
  let totalChars = 0;

  for (let index = recentItems.length - 1; index >= 0; index -= 1) {
    const entry = recentItems[index];
    if (totalChars + entry.content.length > MAX_HISTORY_TOTAL_CHARS) {
      break;
    }
    totalChars += entry.content.length;
    bounded.unshift(entry);
  }

  return bounded;
}

export const chatRouter = Router();

chatRouter.post('/', async (req: Request, res: Response) => {
  const clientKey = getClientKey(req);
  if (isRateLimited(clientKey)) {
    res.status(429).json({
      error: 'Too many requests. Please wait a moment before sending another message.',
    });
    return;
  }

  const body = req.body as
    | { message?: unknown; history?: unknown; conversationId?: unknown }
    | undefined;

  if (!body || typeof body.message !== 'string') {
    res.status(400).json({ error: 'Please enter a valid message.' });
    return;
  }

  const message = body.message.trim();
  if (!message) {
    res.status(400).json({ error: 'Message cannot be empty.' });
    return;
  }

  if (message.length > MAX_MESSAGE_LENGTH) {
    res.status(400).json({
      error: `Message is too long. Please keep it under ${MAX_MESSAGE_LENGTH.toLocaleString()} characters.`,
    });
    return;
  }

  const clientHistory = sanitizeHistory(body.history);
  const conversationId = isValidConversationId(body.conversationId)
    ? body.conversationId.trim()
    : undefined;

  let history = clientHistory;
  if (conversationId && isMongoConfigured()) {
    try {
      const dbHistory = await getRecentHistoryFromMongo(conversationId, MAX_HISTORY_MESSAGES);
      if (dbHistory.length > 0) {
        history = dbHistory;
      }
    } catch {
      console.info('[server/chat] MongoDB history lookup skipped after upstream error.');
    }
  }

  let sources: RetrievedSource[] = [];
  try {
    sources = await retrieveRelevantContext(message);
  } catch {
    console.info('[server/chat] Pinecone retrieval skipped after upstream error.');
    sources = [];
  }

  try {
    const reply = await generateChatReply({
      message,
      history,
      sources,
    });

    if (conversationId && isMongoConfigured()) {
      try {
        await persistChatTurn({
          conversationId,
          userMessage: message,
          assistantReply: reply,
          sources,
        });
      } catch {
        console.info('[server/chat] MongoDB turn save skipped after upstream error.');
      }
    }

    const payload: ChatResponsePayload = {
      reply,
      ...(conversationId ? { conversationId } : {}),
      ...(sources.length > 0 ? { sources } : {}),
    };
    res.status(200).json(payload);
  } catch (error) {
    if (error instanceof GeminiServiceError) {
      res.status(error.status).json({ error: error.message });
      return;
    }
    res.status(500).json({
      error: 'Unable to generate a response right now. Please try again.',
    });
  }
});
