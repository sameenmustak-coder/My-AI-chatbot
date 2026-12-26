import { GoogleGenAI } from '@google/genai';
import type { ChatHistoryMessage, RetrievedSource } from '../types.ts';

const DEFAULT_GEMINI_MODEL = 'gemini-3.5-flash-lite';
const BASE_SYSTEM_INSTRUCTION =
  'You are a helpful, clear, and concise assistant. Answer questions accurately using the conversation history and any provided context.';

let cachedClient: GoogleGenAI | null = null;
let cachedKey: string | null = null;

function getConfiguredApiKey(): string | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return apiKey;
}

export function getGeminiModel(): string {
  const configured = process.env.GEMINI_MODEL?.trim();
  if (!configured) {
    return DEFAULT_GEMINI_MODEL;
  }
  return /^[a-zA-Z0-9._-]+$/.test(configured) ? configured : DEFAULT_GEMINI_MODEL;
}

export function getGeminiClient(): GoogleGenAI | null {
  const apiKey = getConfiguredApiKey();
  if (!apiKey) {
    return null;
  }
  if (!cachedClient || cachedKey !== apiKey) {
    cachedClient = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
    cachedKey = apiKey;
  }
  return cachedClient;
}

function buildSystemInstruction(sources: RetrievedSource[]): string {
  if (sources.length === 0) {
    return BASE_SYSTEM_INSTRUCTION;
  }

  const contextBlock = sources
    .map((source, index) => {
      const label = source.title ? `${index + 1}. ${source.title}` : `${index + 1}. Source`;
      return `${label}\n${source.snippet ?? ''}`.trim();
    })
    .join('\n\n');

  return `${BASE_SYSTEM_INSTRUCTION}\n\nUse the following reference context when relevant to answer accurately:\n\n${contextBlock}`;
}

export class GeminiServiceError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function extractStatusCode(error: unknown): number | null {
  if (!error || typeof error !== 'object') {
    return null;
  }
  const candidate = error as { status?: unknown; statusCode?: unknown };
  if (typeof candidate.status === 'number') {
    return candidate.status;
  }
  if (typeof candidate.statusCode === 'number') {
    return candidate.statusCode;
  }
  return null;
}

function mapGeminiError(error: unknown): { status: number; message: string } {
  const status = extractStatusCode(error);
  const rawMessage = error instanceof Error ? error.message.toLowerCase() : '';

  if (status === 429 || rawMessage.includes('resource_exhausted') || rawMessage.includes('quota')) {
    return {
      status: 429,
      message:
        'Rate limit or quota reached for the Gemini API. Please wait a moment and try again, or check your key limits in Settings > Secrets.',
    };
  }
  if (
    status === 401 ||
    status === 403 ||
    rawMessage.includes('permission_denied') ||
    rawMessage.includes('api_key_invalid') ||
    rawMessage.includes('invalid api key')
  ) {
    return {
      status: 502,
      message:
        'Could not authenticate with Gemini. Please check your GEMINI_API_KEY in Settings > Secrets.',
    };
  }
  if (status === 404 || rawMessage.includes('not_found')) {
    return {
      status: 502,
      message:
        'The configured Gemini model was not found. Please check GEMINI_MODEL on the server.',
    };
  }
  if (status === 400 || rawMessage.includes('invalid_argument')) {
    return {
      status: 400,
      message: 'The message could not be processed by Gemini.',
    };
  }
  if (status === 503 || status === 504 || rawMessage.includes('timeout')) {
    return {
      status: 503,
      message: 'Gemini is temporarily unavailable. Please try again shortly.',
    };
  }

  return {
    status: 500,
    message: 'Unable to generate a response right now. Please try again.',
  };
}

function isRetryableStatus(status: number | null): boolean {
  return status === 429 || status === 503 || status === 504;
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export interface GenerateReplyOptions {
  message: string;
  history: ChatHistoryMessage[];
  sources?: RetrievedSource[];
}

export async function generateChatReply({
  message,
  history,
  sources = [],
}: GenerateReplyOptions): Promise<string> {
  const ai = getGeminiClient();
  if (!ai) {
    throw new GeminiServiceError(
      503,
      'GEMINI_API_KEY is not configured. Please check the Settings > Secrets panel.',
    );
  }

  const model = getGeminiModel();
  const systemInstruction = buildSystemInstruction(sources);

  const inputSteps = [
    ...history.map((turn) => ({
      type: turn.role === 'user' ? ('user_input' as const) : ('model_output' as const),
      content: [{ type: 'text' as const, text: turn.content }],
    })),
    {
      type: 'user_input' as const,
      content: [{ type: 'text' as const, text: message }],
    },
  ];

  const maxAttempts = 2;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    try {
      const interaction = await Promise.race([
        ai.interactions.create({
          model,
          system_instruction: systemInstruction,
          input: inputSteps,
          store: false,
        }),
        new Promise<never>((_, reject) => {
          timeoutId = setTimeout(
            () => reject(new GeminiServiceError(504, 'Gemini took too long to respond. Please try again.')),
            45_000,
          );
        }),
      ]);

      const reply = interaction.output_text?.trim();
      if (!reply) {
        throw new GeminiServiceError(
          502,
          'Gemini returned an empty response. Please try again.',
        );
      }

      return reply;
    } catch (error) {
      if (error instanceof GeminiServiceError) {
        throw error;
      }

      const status = extractStatusCode(error);
      if (attempt < maxAttempts && isRetryableStatus(status)) {
        await wait(600 * attempt);
        continue;
      }

      const mapped = mapGeminiError(error);
      console.info(`[server/gemini] Request failed (status ${mapped.status}).`);
      throw new GeminiServiceError(mapped.status, mapped.message);
    } finally {
      if (timeoutId !== undefined) {
        clearTimeout(timeoutId);
      }
    }
  }

  throw new GeminiServiceError(500, 'Unable to generate a response right now. Please try again.');
}
