import { Router, type Request, type Response } from 'express';
import { getEmbeddingDimension, getEmbeddingModel } from '../services/embeddings.ts';
import { GeminiServiceError } from '../services/gemini.ts';
import {
  getPineconeIndexInfo,
  getPineconeNamespace,
  isPineconeConfigured,
  listStoredDocuments,
  PineconeServiceError,
  searchKnowledge,
  upsertKnowledgeDocument,
} from '../services/pinecone.ts';

const MAX_TITLE_LENGTH = 200;
const MAX_SOURCE_LENGTH = 300;
const MAX_DOCUMENT_LENGTH = 50000;
const MAX_QUERY_LENGTH = 2000;

export const knowledgeRouter = Router();

knowledgeRouter.get('/status', async (_req: Request, res: Response) => {
  const configured = isPineconeConfigured();
  let mode: 'document' | 'vector' | 'unknown' = 'unknown';
  let fields: string[] = [];
  let searchType: 'embed' | 'text' | null = null;
  let vectorDimension: number | null = null;

  if (configured) {
    try {
      const info = await getPineconeIndexInfo();
      if (info) {
        mode = info.mode;
        fields = info.fieldNames;
        searchType = info.primarySearchType;
        vectorDimension = info.vectorDimension;
      }
    } catch {
      mode = 'unknown';
    }
  }

  res.status(200).json({
    configured,
    mode,
    searchType,
    fields,
    namespace: getPineconeNamespace(),
    embeddingModel: getEmbeddingModel(),
    embeddingDimension: vectorDimension ?? getEmbeddingDimension(),
  });
});

knowledgeRouter.get('/documents', async (_req: Request, res: Response) => {
  if (!isPineconeConfigured()) {
    res.status(200).json({
      configured: false,
      documents: [],
    });
    return;
  }

  try {
    const result = await listStoredDocuments(50);
    res.status(200).json({
      configured: true,
      ...result,
    });
  } catch (error) {
    if (error instanceof PineconeServiceError) {
      res.status(error.status).json({ error: error.message });
      return;
    }
    const mapped = describeKnowledgeError(error);
    console.info(`[server/knowledge] List documents failed (status ${mapped.status}).`);
    res.status(mapped.status).json({ error: mapped.message });
  }
});

knowledgeRouter.post('/', async (req: Request, res: Response) => {
  const body = req.body as
    | { id?: unknown; title?: unknown; text?: unknown; source?: unknown }
    | undefined;

  if (!body || typeof body.title !== 'string' || typeof body.text !== 'string') {
    res.status(400).json({ error: 'Both title and text fields are required.' });
    return;
  }

  const title = body.title.trim();
  const text = body.text.trim();
  const source = typeof body.source === 'string' ? body.source.trim() : undefined;
  const id = typeof body.id === 'string' ? body.id.trim() : undefined;

  if (!title || !text) {
    res.status(400).json({ error: 'Title and text cannot be empty.' });
    return;
  }
  if (title.length > MAX_TITLE_LENGTH) {
    res.status(400).json({ error: `Title must be under ${MAX_TITLE_LENGTH} characters.` });
    return;
  }
  if (source && source.length > MAX_SOURCE_LENGTH) {
    res.status(400).json({ error: `Source must be under ${MAX_SOURCE_LENGTH} characters.` });
    return;
  }
  if (text.length > MAX_DOCUMENT_LENGTH) {
    res.status(400).json({
      error: `Document text must be under ${MAX_DOCUMENT_LENGTH.toLocaleString()} characters.`,
    });
    return;
  }

  try {
    const result = await upsertKnowledgeDocument({ id, title, text, source });
    res.status(201).json(result);
  } catch (error) {
    if (error instanceof PineconeServiceError || error instanceof GeminiServiceError) {
      res.status(error.status).json({ error: error.message });
      return;
    }
    const mapped = describeKnowledgeError(error);
    console.info(`[server/knowledge] Indexing failed (status ${mapped.status}).`);
    res.status(mapped.status).json({ error: mapped.message });
  }
});

function describeKnowledgeError(error: unknown): { status: number; message: string } {
  const raw = error instanceof Error ? error.message : '';
  const lower = raw.toLowerCase();

  if (lower.includes('dimension')) {
    const match = raw.match(/dimension[^.\n]*/i);
    return {
      status: 400,
      message: match
        ? `Pinecone dimension mismatch: ${match[0].trim()}. Set PINECONE_DIMENSION to match your index dimension.`
        : 'Vector dimension does not match your Pinecone index. Check PINECONE_DIMENSION in Settings > Secrets.',
    };
  }
  if (lower.includes('401') || lower.includes('unauthorized') || lower.includes('api key')) {
    return {
      status: 502,
      message: 'Pinecone authentication failed. Please check PINECONE_API_KEY in Settings > Secrets.',
    };
  }
  if (lower.includes('404') || lower.includes('not found') || lower.includes('does not exist')) {
    return {
      status: 502,
      message: 'Pinecone index not found. Please check that PINECONE_INDEX matches the exact index name.',
    };
  }
  if (lower.includes('model') || lower.includes('embed')) {
    return {
      status: 502,
      message: `Embedding error: ${raw.slice(0, 180)}`,
    };
  }

  const safeSnippet = raw.replace(/[A-Za-z0-9_-]{32,}/g, '[redacted]').slice(0, 200);
  return {
    status: 502,
    message: safeSnippet
      ? `Pinecone request failed: ${safeSnippet}`
      : 'Could not search Pinecone right now.',
  };
}

knowledgeRouter.post('/search', async (req: Request, res: Response) => {
  const body = req.body as { query?: unknown; topK?: unknown } | undefined;

  if (!body || typeof body.query !== 'string') {
    res.status(400).json({ error: 'Please provide a search query string.' });
    return;
  }

  const query = body.query.trim();
  if (!query) {
    res.status(400).json({ error: 'Search query cannot be empty.' });
    return;
  }
  if (query.length > MAX_QUERY_LENGTH) {
    res.status(400).json({ error: `Query must be under ${MAX_QUERY_LENGTH} characters.` });
    return;
  }

  const topK = typeof body.topK === 'number' && Number.isFinite(body.topK) ? body.topK : 5;

  try {
    const matches = await searchKnowledge(query, topK);
    res.status(200).json({ matches });
  } catch (error) {
    if (error instanceof PineconeServiceError || error instanceof GeminiServiceError) {
      res.status(error.status).json({ error: error.message });
      return;
    }
    const mapped = describeKnowledgeError(error);
    console.info(`[server/knowledge] Search failed (status ${mapped.status}).`);
    res.status(mapped.status).json({ error: mapped.message });
  }
});
