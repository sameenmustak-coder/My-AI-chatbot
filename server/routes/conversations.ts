import { Router, type Request, type Response } from 'express';
import {
  deleteConversationById,
  getConversationWithMessages,
  getMongoDbName,
  isMongoConfigured,
  isValidConversationId,
  listConversations,
  MongoServiceError,
  pingMongo,
} from '../services/mongodb.ts';

export const conversationsRouter = Router();

conversationsRouter.get('/status', async (_req: Request, res: Response) => {
  const configured = isMongoConfigured();
  let connected = false;
  let errorMessage: string | undefined;

  if (configured) {
    try {
      connected = await pingMongo();
    } catch (error) {
      connected = false;
      const raw = error instanceof Error ? error.message : '';
      const lower = raw.toLowerCase();
      if (lower.includes('auth') || lower.includes('bad auth')) {
        errorMessage =
          'MongoDB authentication failed. Check the username, password, and make sure < and > angle brackets are removed.';
      } else if (lower.includes('enotfound') || lower.includes('querysrv')) {
        errorMessage = 'Could not resolve the MongoDB cluster hostname. Check the URI format.';
      } else if (lower.includes('ssl') || lower.includes('tls') || lower.includes('timed out') || lower.includes('selection')) {
        errorMessage =
          'Could not reach MongoDB Atlas. Confirm 0.0.0.0/0 is added in Network Access and the cluster is active.';
      } else {
        errorMessage = 'Could not connect to MongoDB. Check your connection string in Settings > Secrets.';
      }
    }
  }

  res.status(200).json({
    configured,
    connected,
    dbName: getMongoDbName(),
    ...(errorMessage ? { error: errorMessage } : {}),
  });
});

conversationsRouter.get('/', async (_req: Request, res: Response) => {
  if (!isMongoConfigured()) {
    res.status(200).json({
      configured: false,
      conversations: [],
    });
    return;
  }

  try {
    const conversations = await listConversations();
    res.status(200).json({
      configured: true,
      conversations,
    });
  } catch (error) {
    if (error instanceof MongoServiceError) {
      res.status(error.status).json({ error: error.message });
      return;
    }
    console.info('[server/conversations] Failed to list conversations.');
    res.status(502).json({ error: 'Could not load conversations from MongoDB.' });
  }
});

conversationsRouter.get('/:id', async (req: Request, res: Response) => {
  if (!isMongoConfigured()) {
    res.status(503).json({
      error: 'MongoDB is not configured yet. Add MONGODB_URI in Settings > Secrets.',
    });
    return;
  }

  const conversationId = typeof req.params.id === 'string' ? req.params.id.trim() : '';
  if (!isValidConversationId(conversationId)) {
    res.status(400).json({ error: 'Invalid conversation ID.' });
    return;
  }

  try {
    const result = await getConversationWithMessages(conversationId);
    if (!result) {
      res.status(404).json({ error: 'Conversation not found.' });
      return;
    }
    res.status(200).json(result);
  } catch (error) {
    if (error instanceof MongoServiceError) {
      res.status(error.status).json({ error: error.message });
      return;
    }
    console.info('[server/conversations] Failed to load conversation.');
    res.status(502).json({ error: 'Could not load conversation from MongoDB.' });
  }
});

conversationsRouter.delete('/:id', async (req: Request, res: Response) => {
  if (!isMongoConfigured()) {
    res.status(503).json({
      error: 'MongoDB is not configured yet. Add MONGODB_URI in Settings > Secrets.',
    });
    return;
  }

  const conversationId = typeof req.params.id === 'string' ? req.params.id.trim() : '';
  if (!isValidConversationId(conversationId)) {
    res.status(400).json({ error: 'Invalid conversation ID.' });
    return;
  }

  try {
    const deleted = await deleteConversationById(conversationId);
    if (!deleted) {
      res.status(404).json({ error: 'Conversation not found.' });
      return;
    }
    res.status(200).json({ deleted: true, id: conversationId });
  } catch (error) {
    if (error instanceof MongoServiceError) {
      res.status(error.status).json({ error: error.message });
      return;
    }
    console.info('[server/conversations] Failed to delete conversation.');
    res.status(502).json({ error: 'Could not delete conversation from MongoDB.' });
  }
});
