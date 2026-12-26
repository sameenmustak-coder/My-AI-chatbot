import { GeminiServiceError, getGeminiClient } from './gemini.ts';

const DEFAULT_EMBEDDING_MODEL = 'gemini-embedding-2';
const DEFAULT_EMBEDDING_DIMENSION = 768;

export function getEmbeddingDimension(): number {
  const raw = process.env.PINECONE_DIMENSION?.trim();
  if (!raw) {
    return DEFAULT_EMBEDDING_DIMENSION;
  }
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 64 || parsed > 3072) {
    return DEFAULT_EMBEDDING_DIMENSION;
  }
  return parsed;
}

export function getEmbeddingModel(): string {
  const configured = process.env.GEMINI_EMBEDDING_MODEL?.trim();
  if (!configured) {
    return DEFAULT_EMBEDDING_MODEL;
  }
  return /^[a-zA-Z0-9._-]+$/.test(configured) ? configured : DEFAULT_EMBEDDING_MODEL;
}

export async function embedTexts(texts: string[]): Promise<number[][]> {
  if (texts.length === 0) {
    return [];
  }

  const ai = getGeminiClient();
  if (!ai) {
    throw new GeminiServiceError(
      503,
      'GEMINI_API_KEY is not configured. Please check the Settings > Secrets panel.',
    );
  }

  const model = getEmbeddingModel();
  const outputDimensionality = getEmbeddingDimension();

  let response;
  try {
    response = await ai.models.embedContent({
      model,
      contents: texts,
      config: {
        outputDimensionality,
      },
    });
  } catch (error) {
    const raw = error instanceof Error ? error.message : '';
    const lower = raw.toLowerCase();
    if (lower.includes('api key') || lower.includes('401') || lower.includes('403') || lower.includes('permission_denied')) {
      throw new GeminiServiceError(
        502,
        'Gemini embedding authentication failed. Please check GEMINI_API_KEY in Settings > Secrets.',
      );
    }
    if (lower.includes('404') || lower.includes('not found')) {
      throw new GeminiServiceError(
        502,
        `Embedding model "${model}" was not found. Please check GEMINI_EMBEDDING_MODEL.`,
      );
    }
    if (lower.includes('429') || lower.includes('quota') || lower.includes('resource_exhausted')) {
      throw new GeminiServiceError(
        429,
        'Rate limit or quota reached for Gemini embeddings. Please try again shortly.',
      );
    }
    throw new GeminiServiceError(
      502,
      `Gemini embedding request failed: ${raw.slice(0, 160) || 'unknown error'}`,
    );
  }

  const embeddings = response.embeddings ?? [];
  if (embeddings.length !== texts.length) {
    throw new GeminiServiceError(502, 'Gemini returned an unexpected number of embeddings.');
  }

  return embeddings.map((entry) => {
    if (!entry.values || entry.values.length === 0) {
      throw new GeminiServiceError(502, 'Gemini returned an empty embedding vector.');
    }
    return entry.values;
  });
}

export async function embedText(text: string): Promise<number[]> {
  const [vector] = await embedTexts([text]);
  if (!vector) {
    throw new GeminiServiceError(502, 'Failed to generate embedding for text.');
  }
  return vector;
}
