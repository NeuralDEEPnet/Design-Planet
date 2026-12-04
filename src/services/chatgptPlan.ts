import type { ImagePart } from '@/types';
import { AiError, type AiProvider, type JsonSchema, type ToolSpec } from './ai';
import { parseJson } from './openai';

/**
 * ChatGPT plan provider: talks to AIrave Connect (the local helper) at /connect, which signs in with ChatGPT
 * and forwards Responses API calls billed to the user's plan. Plan usage has no json_schema output, no
 * temperature and no image generation, so structured output and tool calls are requested through
 * instructions, and images are delegated to another provider (normally Gemini) when one is configured.
 */

export interface ConnectStatus {
  connect: true;
  signedIn: boolean;
  plan: boolean;
  email: string | null;
  name: string | null;
  models: { slug: string; name: string }[] | null;
  defaultModel: string | null;
}

type Fetch = typeof fetch;

/** Returns Connect's status when the app is served by AIrave Connect, otherwise null (e.g. on Vercel). */
export async function detectConnect(fetchImpl: Fetch = (...a) => fetch(...a)): Promise<ConnectStatus | null> {
  try {
    const res = await fetchImpl('/connect/status?models=1', { headers: { Accept: 'application/json' } });
    if (!res.ok || !(res.headers.get('content-type') ?? '').includes('application/json')) return null;
    const body = (await res.json()) as Partial<ConnectStatus>;
    return body?.connect ? (body as ConnectStatus) : null;
  } catch {
    return null;
  }
}

export async function connectSignOut(fetchImpl: Fetch = (...a) => fetch(...a)): Promise<void> {
  await fetchImpl('/connect/logout', { method: 'POST' });
}

const kinds = new Set(['auth', 'rate', 'quota', 'server', 'safety', 'unknown']);

export function createChatGptPlanProvider(opts: { imageProvider?: AiProvider | null; model?: string | null; fetchImpl?: Fetch } = {}): AiProvider {
  const fetchImpl = opts.fetchImpl ?? ((...a) => fetch(...a));

  async function respond(instructions: string, input: unknown[]): Promise<string> {
    let res: Response;
    try {
      res = await fetchImpl('/connect/responses', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...(opts.model ? { model: opts.model } : {}), instructions, input }),
      });
    } catch (error) {
      throw new AiError(`AIrave Connect is not reachable. Is it still running? (${error instanceof Error ? error.message : error})`, 'server');
    }
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      const kind = kinds.has(body?.error?.kind) ? body.error.kind : res.status === 401 || res.status === 403 ? 'auth' : res.status === 429 ? 'quota' : res.status >= 500 ? 'server' : 'unknown';
      throw new AiError(body?.error?.message || `AIrave Connect error ${res.status}`, kind);
    }
    return String(body.text ?? '');
  }

  const userContent = (prompt: string, image?: ImagePart | null) => [
    ...(image ? [{ type: 'input_image', image_url: `data:${image.inlineData.mimeType};base64,${image.inlineData.data}` }] : []),
    { type: 'input_text', text: prompt },
  ];

  const noImages = async (): Promise<never> => {
    throw new AiError('ChatGPT plan usage cannot generate images. Add a Gemini or OpenAI API key in Settings for logos and visuals.', 'unknown');
  };

  return {
    async generateJson<T>({ system, prompt, schema, image }: { system: string; prompt: string; schema: JsonSchema; image?: ImagePart | null }): Promise<T> {
      const instructions = `${system}\n\nOutput rules: reply with exactly one JSON object and nothing else (no prose, no code fences). It must match this JSON Schema:\n${JSON.stringify(schema)}`;
      const text = await respond(instructions, [{ role: 'user', content: userContent(prompt, image) }]);
      if (!text.trim()) throw new AiError('The model returned an empty response.', 'safety');
      return parseJson(text) as T;
    },

    async chat({ system, history, prompt, tools, image }) {
      const names = new Set(tools.map((t) => t.name));
      const toolBlock = tools.length
        ? `\n\nTools: you may act by calling tools. Reply with exactly one JSON object and nothing else:\n{"text": "<what you say to the user>", "toolCalls": [{"name": "<tool name>", "args": { ... }}]}\nUse an empty toolCalls array when no tool is needed. Available tools:\n${JSON.stringify(tools.map((t: ToolSpec) => ({ name: t.name, description: t.description, parameters: t.parameters })))}`
        : '';
      const input = [
        ...history.map((h) => ({ role: h.role === 'model' ? 'assistant' : 'user', content: h.text })),
        { role: 'user', content: userContent(prompt, image) },
      ];
      const raw = await respond(`${system}${toolBlock}`, input);
      if (!tools.length) return { text: raw, toolCalls: [] };
      try {
        const parsed = parseJson(raw) as { text?: string; toolCalls?: { name: string; args?: Record<string, unknown> }[] };
        return {
          text: String(parsed.text ?? ''),
          toolCalls: (parsed.toolCalls ?? []).filter((c) => c && names.has(c.name)).map((c) => ({ name: c.name, args: c.args ?? {} })),
        };
      } catch {
        return { text: raw, toolCalls: [] };
      }
    },

    generateImage: (args) => (opts.imageProvider ? opts.imageProvider.generateImage(args) : noImages()),
    editImage: (args) => (opts.imageProvider ? opts.imageProvider.editImage(args) : noImages()),
  };
}
