import crypto from 'node:crypto';
import { Pinecone, type Index, type RecordMetadata } from '@pinecone-database/pinecone';
import type { RetrievedSource } from '../types.ts';
import { embedText, embedTexts } from './embeddings.ts';

const DEFAULT_NAMESPACE = 'default';
const DEFAULT_TOP_K = 5;
const DEFAULT_MIN_SCORE = 0.15;
const CHUNK_SIZE = 900;
const CHUNK_OVERLAP = 150;

interface KnowledgeMetadata extends RecordMetadata {
  docId: string;
  title: string;
  source: string;
  chunkIndex: number;
  text: string;
}

interface DetectedIndexInfo {
  mode: 'document' | 'vector';
  primaryTextField: string | null;
  primarySearchType: 'embed' | 'text';
  titleField: string | null;
  vectorDimension: number | null;
  fieldNames: string[];
}

let cachedClient: Pinecone | null = null;
let cachedApiKey: string | null = null;
let cachedIndexInfo: { cacheKey: string; info: DetectedIndexInfo } | null = null;

function getConfiguredApiKey(): string | null {
  const apiKey = process.env.PINECONE_API_KEY?.trim();
  if (!apiKey || apiKey === 'YOUR_PINECONE_API_KEY') {
    return null;
  }
  return apiKey;
}

function getConfiguredIndexName(): string | null {
  const indexName = process.env.PINECONE_INDEX?.trim();
  if (!indexName || indexName === 'YOUR_PINECONE_INDEX') {
    return null;
  }
  return indexName;
}

export function getPineconeNamespace(): string {
  const namespace = process.env.PINECONE_NAMESPACE?.trim();
  return namespace || DEFAULT_NAMESPACE;
}

export function isPineconeConfigured(): boolean {
  return Boolean(getConfiguredApiKey() && getConfiguredIndexName());
}

export class PineconeServiceError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function getPineconeClient(): { client: Pinecone; indexName: string; apiKey: string } {
  const apiKey = getConfiguredApiKey();
  const indexName = getConfiguredIndexName();

  if (!apiKey || !indexName) {
    throw new PineconeServiceError(
      503,
      'Pinecone is not configured yet. Add PINECONE_API_KEY and PINECONE_INDEX in Settings > Secrets.',
    );
  }

  if (!cachedClient || cachedApiKey !== apiKey) {
    cachedClient = new Pinecone({ apiKey });
    cachedApiKey = apiKey;
    cachedIndexInfo = null;
  }

  return { client: cachedClient, indexName, apiKey };
}

function getPineconeIndex(): Index<KnowledgeMetadata> {
  const { client, indexName } = getPineconeClient();
  return client.index<KnowledgeMetadata>({
    name: indexName,
    namespace: getPineconeNamespace(),
  });
}

function inspectSchemaFields(schemaObj: unknown): DetectedIndexInfo {
  const rawFields =
    schemaObj && typeof schemaObj === 'object' && 'fields' in schemaObj
      ? (schemaObj as { fields?: Record<string, unknown> }).fields
      : undefined;

  if (!rawFields || typeof rawFields !== 'object') {
    return {
      mode: 'vector',
      primaryTextField: null,
      primarySearchType: 'embed',
      titleField: null,
      vectorDimension: null,
      fieldNames: [],
    };
  }

  const fieldEntries = Object.entries(rawFields);
  const fieldNames = fieldEntries.map(([name]) => name);

  let embeddedField: string | null = null;
  let textField: string | null = null;
  let titleField: string | null = null;

  for (const [name, config] of fieldEntries) {
    const lower = name.toLowerCase();
    const cfg = config && typeof config === 'object' ? (config as Record<string, unknown>) : {};

    if (
      !embeddedField &&
      (cfg.embed ||
        cfg.type === 'integrated_embedding' ||
        cfg.model ||
        (typeof cfg.type === 'string' && cfg.type.includes('embed')))
    ) {
      embeddedField = name;
    }

    if (
      !textField &&
      (lower === 'text' || lower === 'body' || lower === 'content' || lower === 'chunk_text')
    ) {
      textField = name;
    }

    if (!titleField && (lower === 'title' || lower === 'name' || lower === 'heading')) {
      titleField = name;
    }
  }

  if (!textField) {
    const fallbackStringField = fieldEntries.find(([name, config]) => {
      if (name === '_id' || name.toLowerCase() === 'title') {
        return false;
      }
      const cfg = config && typeof config === 'object' ? (config as Record<string, unknown>) : {};
      return cfg.type === 'string' || cfg.type === 'text' || !cfg.type;
    });
    textField = fallbackStringField?.[0] ?? embeddedField ?? fieldNames[0] ?? null;
  }

  return {
    mode: 'document',
    primaryTextField: embeddedField ?? textField,
    primarySearchType: embeddedField ? 'embed' : 'text',
    titleField,
    vectorDimension: null,
    fieldNames,
  };
}

export async function getPineconeIndexInfo(): Promise<DetectedIndexInfo | null> {
  if (!isPineconeConfigured()) {
    return null;
  }

  const { client, indexName, apiKey } = getPineconeClient();
  const cacheKey = `${apiKey.slice(-6)}:${indexName}`;
  if (cachedIndexInfo && cachedIndexInfo.cacheKey === cacheKey) {
    return cachedIndexInfo.info;
  }

  const description = (await client.describeIndex(indexName)) as unknown as Record<string, unknown>;
  const hasSchema = Boolean(description.schema && typeof description.schema === 'object');

  const info: DetectedIndexInfo = hasSchema
    ? inspectSchemaFields(description.schema)
    : {
        mode: 'vector',
        primaryTextField: null,
        primarySearchType: 'embed',
        titleField: null,
        vectorDimension:
          typeof description.dimension === 'number' ? description.dimension : null,
        fieldNames: [],
      };

  cachedIndexInfo = { cacheKey, info };
  return info;
}

function splitIntoChunks(text: string): string[] {
  const normalized = text.replace(/\r\n/g, '\n').trim();
  if (!normalized) {
    return [];
  }
  if (normalized.length <= CHUNK_SIZE) {
    return [normalized];
  }

  const chunks: string[] = [];
  let start = 0;

  while (start < normalized.length) {
    let end = Math.min(start + CHUNK_SIZE, normalized.length);

    if (end < normalized.length) {
      const paragraphBreak = normalized.lastIndexOf('\n\n', end);
      const lineBreak = normalized.lastIndexOf('\n', end);
      const spaceBreak = normalized.lastIndexOf(' ', end);
      const boundary = Math.max(paragraphBreak, lineBreak, spaceBreak);
      if (boundary > start + Math.floor(CHUNK_SIZE * 0.5)) {
        end = boundary;
      }
    }

    const chunk = normalized.slice(start, end).trim();
    if (chunk) {
      chunks.push(chunk);
    }

    if (end >= normalized.length) {
      break;
    }

    start = Math.max(end - CHUNK_OVERLAP, start + 1);
  }

  return chunks;
}

export interface UpsertDocumentInput {
  id?: string;
  title: string;
  text: string;
  source?: string;
}

export interface UpsertDocumentResult {
  docId: string;
  chunksIndexed: number;
  namespace: string;
  mode: 'document' | 'vector';
}

export async function upsertKnowledgeDocument(
  input: UpsertDocumentInput,
): Promise<UpsertDocumentResult> {
  const index = getPineconeIndex();
  const chunks = splitIntoChunks(input.text);

  if (chunks.length === 0) {
    throw new PineconeServiceError(400, 'Document text cannot be empty.');
  }

  const info = await getPineconeIndexInfo();
  const docId = input.id?.trim() || crypto.randomUUID();
  const source = input.source?.trim() || 'manual-upload';

  if (info?.mode === 'document') {
    const textField = info.primaryTextField ?? 'text';
    const documents = chunks.map((chunk, chunkIndex) => {
      const doc: { _id: string } & Record<string, string | number> = {
        _id: `${docId}::${chunkIndex}`,
        [textField]: chunk,
      };
      if (info.titleField && info.titleField !== textField) {
        doc[info.titleField] = input.title;
      }
      if (info.fieldNames.includes('docId')) {
        doc.docId = docId;
      }
      if (info.fieldNames.includes('source')) {
        doc.source = source;
      }
      if (info.fieldNames.includes('chunkIndex')) {
        doc.chunkIndex = chunkIndex;
      }
      return doc;
    });

    const batchSize = 50;
    for (let offset = 0; offset < documents.length; offset += batchSize) {
      const batch = documents.slice(offset, offset + batchSize);
      await index.documents.upsert({ documents: batch });
    }

    return {
      docId,
      chunksIndexed: documents.length,
      namespace: getPineconeNamespace(),
      mode: 'document',
    };
  }

  const vectors = await embedTexts(chunks);
  const records = chunks.map((chunk, chunkIndex) => ({
    id: `${docId}::${chunkIndex}`,
    values: vectors[chunkIndex],
    metadata: {
      docId,
      title: input.title,
      source,
      chunkIndex,
      text: chunk,
    },
  }));

  const batchSize = 50;
  for (let offset = 0; offset < records.length; offset += batchSize) {
    const batch = records.slice(offset, offset + batchSize);
    await index.upsert({ records: batch });
  }

  return {
    docId,
    chunksIndexed: records.length,
    namespace: getPineconeNamespace(),
    mode: 'vector',
  };
}

function getMinScore(): number {
  const minScoreRaw = Number(process.env.PINECONE_MIN_SCORE);
  return Number.isFinite(minScoreRaw) && minScoreRaw >= 0 && minScoreRaw <= 1
    ? minScoreRaw
    : DEFAULT_MIN_SCORE;
}

export async function retrieveRelevantContext(
  query: string,
  topK = DEFAULT_TOP_K,
): Promise<RetrievedSource[]> {
  if (!isPineconeConfigured()) {
    return [];
  }

  const trimmed = query.trim();
  if (!trimmed) {
    return [];
  }

  const boundedTopK = Math.min(Math.max(Math.floor(topK), 1), 15);
  const index = getPineconeIndex();
  const info = await getPineconeIndexInfo();
  const minScore = getMinScore();

  if (info?.mode === 'document') {
    const field = info.primaryTextField;
    if (!field) {
      throw new PineconeServiceError(
        500,
        'Could not detect a searchable text field in your Pinecone document index schema.',
      );
    }

    const scoreClause =
      info.primarySearchType === 'embed'
        ? { type: 'embed' as const, field, query: trimmed }
        : { type: 'text' as const, fields: [field], query: trimmed };

    const result = await index.documents.search({
      scoreBy: [scoreClause],
      topK: boundedTopK,
      includeFields: ['*'],
    });

    const sources: RetrievedSource[] = [];
    for (const match of result.matches ?? []) {
      const score = typeof match._score === 'number' ? match._score : 0;
      if (info.primarySearchType === 'embed' && score < minScore) {
        continue;
      }

      const fields = (match as unknown as Record<string, unknown>);
      const docFields =
        fields.fields && typeof fields.fields === 'object'
          ? (fields.fields as Record<string, unknown>)
          : fields;

      const rawSnippet = docFields[field];
      const snippet = typeof rawSnippet === 'string' ? rawSnippet : '';
      if (!snippet) {
        continue;
      }

      const rawTitle = info.titleField ? docFields[info.titleField] : undefined;
      sources.push({
        id: String(match._id ?? ''),
        title: typeof rawTitle === 'string' ? rawTitle : undefined,
        snippet,
        score: Number(score.toFixed(4)),
      });
    }

    return sources;
  }

  const queryVector = await embedText(trimmed);
  const result = await index.query({
    vector: queryVector,
    topK: boundedTopK,
    includeMetadata: true,
  });

  const sources: RetrievedSource[] = [];
  for (const match of result.matches ?? []) {
    const score = typeof match.score === 'number' ? match.score : 0;
    if (score < minScore) {
      continue;
    }

    const metadata = match.metadata;
    const snippet = typeof metadata?.text === 'string' ? metadata.text : '';
    if (!snippet) {
      continue;
    }

    sources.push({
      id: match.id,
      title: typeof metadata?.title === 'string' ? metadata.title : undefined,
      snippet,
      score: Number(score.toFixed(4)),
    });
  }

  return sources;
}

export async function searchKnowledge(
  query: string,
  topK = DEFAULT_TOP_K,
): Promise<RetrievedSource[]> {
  if (!isPineconeConfigured()) {
    throw new PineconeServiceError(
      503,
      'Pinecone is not configured yet. Add PINECONE_API_KEY and PINECONE_INDEX in Settings > Secrets.',
    );
  }
  return retrieveRelevantContext(query, topK);
}

export interface StoredKnowledgeDocument {
  id: string;
  title?: string;
  preview?: string;
}

export async function listStoredDocuments(limit = 50): Promise<{
  namespace: string;
  mode: 'document' | 'vector';
  documents: StoredKnowledgeDocument[];
}> {
  if (!isPineconeConfigured()) {
    throw new PineconeServiceError(
      503,
      'Pinecone is not configured yet. Add PINECONE_API_KEY and PINECONE_INDEX in Settings > Secrets.',
    );
  }

  const boundedLimit = Math.min(Math.max(Math.floor(limit), 1), 100);
  const index = getPineconeIndex();
  const info = await getPineconeIndexInfo();
  const namespace = getPineconeNamespace();

  if (info?.mode === 'document') {
    const page = await index.documents.list({ limit: boundedLimit });
    const ids = (page.documents ?? [])
      .map((item) => item._id)
      .filter((id): id is string => typeof id === 'string' && id.length > 0);

    if (ids.length === 0) {
      return { namespace, mode: 'document', documents: [] };
    }

    const fetched = await index.documents.fetch({ ids });
    const docsMap = fetched.documents ?? {};
    const textField = info.primaryTextField ?? 'chunk_text';

    const documents: StoredKnowledgeDocument[] = ids.map((id) => {
      const record = docsMap[id] as Record<string, unknown> | undefined;
      const rawTitle = info.titleField && record ? record[info.titleField] : undefined;
      const rawText = record ? record[textField] : undefined;
      return {
        id,
        title: typeof rawTitle === 'string' ? rawTitle : undefined,
        preview: typeof rawText === 'string' ? rawText.slice(0, 140) : undefined,
      };
    });

    return { namespace, mode: 'document', documents };
  }

  const page = await index.listPaginated({ limit: boundedLimit });
  const ids = (page.vectors ?? [])
    .map((item) => item.id)
    .filter((id): id is string => typeof id === 'string' && id.length > 0);

  if (ids.length === 0) {
    return { namespace, mode: 'vector', documents: [] };
  }

  const fetched = await index.fetch({ ids });
  const recordsMap = fetched.records ?? {};
  const documents: StoredKnowledgeDocument[] = ids.map((id) => {
    const metadata = recordsMap[id]?.metadata;
    const rawTitle = metadata?.title;
    const rawText = metadata?.text;
    return {
      id,
      title: typeof rawTitle === 'string' ? rawTitle : undefined,
      preview: typeof rawText === 'string' ? rawText.slice(0, 140) : undefined,
    };
  });

  return { namespace, mode: 'vector', documents };
}
