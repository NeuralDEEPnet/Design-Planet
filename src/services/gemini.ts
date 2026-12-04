import { GoogleGenAI, Modality, type Content, type Schema } from '@google/genai';
import type { ImagePart } from '@/types';
import { AiError, type AiProvider, type JsonSchema } from './ai';

/**
 * Gemini models, December 2026: Gemini 4 Neon for the crew and Nano Banana 2.1 for images.
 * Each call falls back down its chain if a model is missing or does not support this API,
 * so a key without Gemini 4 access still works on the newest model it can reach.
 */
export const MODEL_CHAINS = {
  /** Gemini 4 Neon: fast multimodal reasoning with tool calling and structured output. Argon is the flagship backup. */
  text: ['gemini-4-neon', 'gemini-4-argon', 'gemini-3.8-flash', 'gemini-3.6-flash'],
  /** Nano Banana 2.1 is GA (Oct 2026) and succeeds the deprecated gemini-3.1-flash-image. */
  image: ['gemini-nano-banana-2.1', 'gemini-3.1-flash-image', 'gemini-3.1-flash-lite-image'],
} as const;

export const MODELS = {
  text: MODEL_CHAINS.text[0],
  image: MODEL_CHAINS.image[0],
  edit: MODEL_CHAINS.image[0],
} as const;

/** True when Google says the model id does not exist or is not available to this key. */
export function isModelMissing(error: unknown): boolean {
  const m = (error instanceof Error ? error.message : String(error)).toLowerCase();
  return (
    m.includes('404') ||
    m.includes('not_found') ||
    m.includes('is not found') ||
    m.includes('not supported for generatecontent') ||
    m.includes('interactions api') ||
    m.includes('no longer available') ||
    m.includes('does not have access to model') ||
    m.includes('model is not available')
  );
}

/** Runs fn with each model in turn, moving on only when the model itself is missing. Remembers the one that worked. */
export async function withModelFallback<T>(chain: readonly string[], fn: (model: string) => Promise<T>, memo: { model?: string } = {}): Promise<T> {
  const order = memo.model ? [memo.model, ...chain.filter((m) => m !== memo.model)] : [...chain];
  let last: unknown;
  for (const model of order) {
    try {
      const result = await fn(model);
      memo.model = model;
      return result;
    } catch (error) {
      last = error;
      if (!isModelMissing(error)) throw error;
    }
  }
  throw last;
}

/** Gemini wants schema `type` values in upper case; the app writes plain JSON Schema. */
export function toGeminiSchema(schema: JsonSchema): Schema {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(schema)) {
    if (key === 'type' && typeof value === 'string') out.type = value.toUpperCase();
    else if (key === 'properties' && value && typeof value === 'object')
      out.properties = Object.fromEntries(Object.entries(value as Record<string, JsonSchema>).map(([k, v]) => [k, toGeminiSchema(v)]));
    else if (key === 'items' && value && typeof value === 'object') out.items = toGeminiSchema(value as JsonSchema);
    else out[key] = value;
  }
  return out as Schema;
}

function classify(error: unknown): AiError {
  const message = error instanceof Error ? error.message : String(error);
  const m = message.toLowerCase();
  if (m.includes('api key') || m.includes('api_key') || m.includes('401') || m.includes('403') || m.includes('permission_denied') || m.includes('unauthenticated'))
    return new AiError(message, 'auth');
  if (m.includes('429') || m.includes('resource_exhausted') || m.includes('quota')) return new AiError(message, 'rate');
  if (m.includes('500') || m.includes('503') || m.includes('unavailable') || m.includes('internal')) return new AiError(message, 'server');
  if (m.includes('safety') || m.includes('blocked')) return new AiError(message, 'safety');
  return new AiError(message, 'unknown');
}

function extractJson(text: string): unknown {
  const trimmed = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
  try {
    return JSON.parse(trimmed);
  } catch {
    const start = trimmed.indexOf('{');
    const end = trimmed.lastIndexOf('}');
    if (start >= 0 && end > start) return JSON.parse(trimmed.slice(start, end + 1));
    throw new AiError('The model did not return valid JSON.', 'unknown');
  }
}

export function createGeminiProvider(apiKey: string): AiProvider {
  if (!apiKey) throw new AiError('No Gemini API key configured.', 'auth');
  const client = new GoogleGenAI({ apiKey });
  const textMemo: { model?: string } = {};
  const imageMemo: { model?: string } = {};

  return {
    async generateJson<T>({ system, prompt, schema, image }: { system: string; prompt: string; schema: JsonSchema; image?: ImagePart | null }): Promise<T> {
      try {
        const parts: ({ text: string } | ImagePart)[] = [{ text: prompt }];
        if (image) parts.unshift(image);
        const response = await withModelFallback(MODEL_CHAINS.text, (model) => client.models.generateContent({
          model,
          contents: [{ role: 'user', parts }],
          config: { systemInstruction: system, responseMimeType: 'application/json', responseSchema: toGeminiSchema(schema), temperature: 0.8 },
        }), textMemo);
        const text = response.text ?? '';
        if (!text) throw new AiError('The model returned an empty response.', 'safety');
        return extractJson(text) as T;
      } catch (error) {
        throw error instanceof AiError ? error : classify(error);
      }
    },

    async chat({ system, history, prompt, tools, image }) {
      try {
        const contents: Content[] = history.map((h) => ({ role: h.role, parts: [{ text: h.text }] }));
        const parts: ({ text: string } | ImagePart)[] = [{ text: prompt }];
        if (image) parts.unshift(image);
        contents.push({ role: 'user', parts });
        const response = await withModelFallback(MODEL_CHAINS.text, (model) => client.models.generateContent({
          model,
          contents,
          config: {
            systemInstruction: system,
            tools: tools.length ? [{ functionDeclarations: tools.map((t) => ({ name: t.name, description: t.description, parameters: toGeminiSchema(t.parameters) })) }] : undefined,
          },
        }), textMemo);
        const toolCalls = (response.functionCalls ?? []).filter((c) => c.name).map((c) => ({ name: c.name as string, args: (c.args ?? {}) as Record<string, unknown> }));
        return { text: response.text ?? '', toolCalls };
      } catch (error) {
        throw classify(error);
      }
    },

    async generateImage({ prompt, aspectRatio }) {
      try {
        const response = await withModelFallback(MODEL_CHAINS.image, (model) => client.models.generateContent({
          model,
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          config: { responseModalities: [Modality.IMAGE], imageConfig: { aspectRatio } },
        }), imageMemo);
        for (const part of response.candidates?.[0]?.content?.parts ?? []) {
          if (part.inlineData?.data) return `data:${part.inlineData.mimeType ?? 'image/png'};base64,${part.inlineData.data}`;
        }
        throw new AiError('No image was generated. The prompt may have been filtered.', 'safety');
      } catch (error) {
        throw error instanceof AiError ? error : classify(error);
      }
    },

    async editImage({ prompt, image }) {
      try {
        const response = await withModelFallback(MODEL_CHAINS.image, (model) => client.models.generateContent({
          model,
          contents: [{ role: 'user', parts: [image, { text: prompt }] }],
          config: { responseModalities: [Modality.IMAGE, Modality.TEXT] },
        }), imageMemo);
        let imageDataUrl: string | null = null;
        let text: string | null = null;
        for (const part of response.candidates?.[0]?.content?.parts ?? []) {
          if (part.text) text = part.text;
          else if (part.inlineData?.data) imageDataUrl = `data:${part.inlineData.mimeType ?? 'image/png'};base64,${part.inlineData.data}`;
        }
        return { imageDataUrl, text };
      } catch (error) {
        throw classify(error);
      }
    },
  };
}
