import type { ImagePart } from '@/types';
import { AiError, type AiProvider, type JsonSchema } from './ai';

/**
 * OpenAI models, current as of December 2026.
 * Tool calling on the GPT-6.x line requires the Responses API, so all text work goes through /v1/responses.
 */
export const OPENAI_MODELS = {
  text: 'gpt-6.2-sol',
  image: 'gpt-image-2.6-sunburst',
} as const;

const API = 'https://api.openai.com/v1';

type Fetch = typeof fetch;

const SIZES: Record<'1:1' | '16:9' | '4:3', string> = {
  '1:1': '1024x1024',
  '16:9': '1536x1024',
  '4:3': '1536x1024',
};

const toDataUrl = (image: ImagePart) => `data:${image.inlineData.mimeType};base64,${image.inlineData.data}`;

function base64ToBlob(b64: string, mimeType: string): Blob {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mimeType });
}

export async function classifyOpenAiResponse(res: Response): Promise<AiError> {
  let message = `OpenAI request failed (${res.status}).`;
  let code = '';
  try {
    const body = await res.json();
    message = body?.error?.message ?? message;
    code = String(body?.error?.code ?? body?.error?.type ?? '');
  } catch {
    /* body was not JSON */
  }
  if (res.status === 401 || res.status === 403) return new AiError(message, 'auth');
  if (res.status === 429) return new AiError(message, code === 'insufficient_quota' ? 'quota' : 'rate');
  if (res.status >= 500) return new AiError(message, 'server');
  if (code.includes('moderation') || code.includes('safety') || /safety|content policy/i.test(message)) return new AiError(message, 'safety');
  return new AiError(message, 'unknown');
}

/** Shape of the parts of a Responses API reply this app reads. */
interface ResponsesReply {
  output?: Array<
    | { type: 'message'; content?: Array<{ type: string; text?: string }> }
    | { type: 'function_call'; name: string; arguments: string }
    | { type: string; [k: string]: unknown }
  >;
}

export function readResponses(reply: ResponsesReply): { text: string; toolCalls: { name: string; args: Record<string, unknown> }[] } {
  let text = '';
  const toolCalls: { name: string; args: Record<string, unknown> }[] = [];
  for (const item of reply.output ?? []) {
    if (item.type === 'message') {
      for (const part of (item as { content?: Array<{ type: string; text?: string }> }).content ?? []) {
        if (part.type === 'output_text' && part.text) text += part.text;
      }
    } else if (item.type === 'function_call') {
      const call = item as { name: string; arguments: string };
      let args: Record<string, unknown> = {};
      try {
        args = call.arguments ? JSON.parse(call.arguments) : {};
      } catch {
        args = {};
      }
      toolCalls.push({ name: call.name, args });
    }
  }
  return { text, toolCalls };
}

export function parseJson(text: string): unknown {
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

export function createOpenAiProvider(apiKey: string, fetchImpl: Fetch = (...a) => fetch(...a)): AiProvider {
  if (!apiKey) throw new AiError('No OpenAI API key configured.', 'auth');
  const headers = { Authorization: `Bearer ${apiKey}` };

  async function call<T>(path: string, init: RequestInit): Promise<T> {
    let res: Response;
    try {
      res = await fetchImpl(`${API}${path}`, { ...init, headers: { ...headers, ...(init.headers ?? {}) } });
    } catch (error) {
      throw new AiError(error instanceof Error ? error.message : 'Network error while calling OpenAI.', 'server');
    }
    if (!res.ok) throw await classifyOpenAiResponse(res);
    return (await res.json()) as T;
  }

  const userContent = (prompt: string, image?: ImagePart | null) => [
    ...(image ? [{ type: 'input_image', image_url: toDataUrl(image) }] : []),
    { type: 'input_text', text: prompt },
  ];

  return {
    async generateJson<T>({ system, prompt, schema, image }: { system: string; prompt: string; schema: JsonSchema; image?: ImagePart | null }): Promise<T> {
      const reply = await call<ResponsesReply>('/responses', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: OPENAI_MODELS.text,
          instructions: system,
          input: [{ role: 'user', content: userContent(prompt, image) }],
          text: { format: { type: 'json_schema', name: 'result', schema, strict: false } },
        }),
      });
      const { text } = readResponses(reply);
      if (!text) throw new AiError('The model returned an empty response.', 'safety');
      return parseJson(text) as T;
    },

    async chat({ system, history, prompt, tools, image }) {
      const input = [
        ...history.map((h) => ({ role: h.role === 'model' ? 'assistant' : 'user', content: h.text })),
        { role: 'user', content: userContent(prompt, image) },
      ];
      const reply = await call<ResponsesReply>('/responses', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: OPENAI_MODELS.text,
          instructions: system,
          input,
          tools: tools.length ? tools.map((t) => ({ type: 'function', name: t.name, description: t.description, parameters: t.parameters, strict: false })) : undefined,
        }),
      });
      return readResponses(reply);
    },

    async generateImage({ prompt, aspectRatio }) {
      const reply = await call<{ data?: Array<{ b64_json?: string }> }>('/images/generations', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: OPENAI_MODELS.image, prompt, size: SIZES[aspectRatio], n: 1 }),
      });
      const b64 = reply.data?.[0]?.b64_json;
      if (!b64) throw new AiError('No image was generated. The prompt may have been filtered.', 'safety');
      return `data:image/png;base64,${b64}`;
    },

    async editImage({ prompt, image }) {
      const form = new FormData();
      form.append('model', OPENAI_MODELS.image);
      form.append('prompt', prompt);
      const ext = image.inlineData.mimeType.split('/')[1] ?? 'png';
      form.append('image', base64ToBlob(image.inlineData.data, image.inlineData.mimeType), `asset.${ext}`);
      const reply = await call<{ data?: Array<{ b64_json?: string }> }>('/images/edits', { method: 'POST', body: form });
      const b64 = reply.data?.[0]?.b64_json;
      return { imageDataUrl: b64 ? `data:image/png;base64,${b64}` : null, text: b64 ? null : 'The edit returned no image.' };
    },
  };
}
