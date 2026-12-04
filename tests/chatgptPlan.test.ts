import { describe, it, expect, vi } from 'vitest';
import { createChatGptPlanProvider, detectConnect } from '@/services/chatgptPlan';
import { AiError } from '@/services/ai';
// @ts-expect-error plain ESM helper without types
import { createSseCollector, sanitizeResponsesBody, isTrustedRequest, hasPlanScope, planErrorStatus } from '../connect/lib.mjs';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

describe('ChatGPT plan provider', () => {
  it('asks for JSON through instructions and parses it', async () => {
    const fetchImpl = vi.fn(async () => json({ text: '```json\n{"name":"Neon"}\n```' })) as unknown as typeof fetch;
    const ai = createChatGptPlanProvider({ fetchImpl, model: 'gpt-6.2-sol' });
    expect(await ai.generateJson({ system: 'S', prompt: 'P', schema: { type: 'object' } })).toEqual({ name: 'Neon' });
    const body = JSON.parse((fetchImpl as unknown as ReturnType<typeof vi.fn>).mock.calls[0][1].body);
    expect(body.instructions).toContain('JSON Schema');
    expect(body.model).toBe('gpt-6.2-sol');
  });

  it('turns JSON tool replies into tool calls and drops unknown tools', async () => {
    const fetchImpl = vi.fn(async () => json({ text: '{"text":"Done","toolCalls":[{"name":"update_brand","args":{"tagline":"x"}},{"name":"rm_rf","args":{}}]}' })) as unknown as typeof fetch;
    const ai = createChatGptPlanProvider({ fetchImpl });
    const out = await ai.chat({ system: 's', history: [{ role: 'model', text: 'hi' }], prompt: 'go', tools: [{ name: 'update_brand', description: 'd', parameters: { type: 'object' } }] });
    expect(out).toEqual({ text: 'Done', toolCalls: [{ name: 'update_brand', args: { tagline: 'x' } }] });
  });

  it('delegates images, or explains that plan usage has none', async () => {
    const imageProvider = { generateImage: vi.fn(async () => 'data:image/png;base64,A') } as never;
    expect(await createChatGptPlanProvider({ imageProvider }).generateImage({ prompt: 'p', aspectRatio: '1:1' })).toBe('data:image/png;base64,A');
    await expect(createChatGptPlanProvider().generateImage({ prompt: 'p', aspectRatio: '1:1' })).rejects.toThrow(/cannot generate images/);
  });

  it('maps Connect errors to friendly kinds', async () => {
    const fetchImpl = vi.fn(async () => json({ error: { kind: 'quota', message: 'ChatGPT plan usage limit reached.' } }, 429)) as unknown as typeof fetch;
    const err = (await createChatGptPlanProvider({ fetchImpl }).generateJson({ system: "s", prompt: "p", schema: {} }).catch((e: unknown) => e)) as AiError;
    expect(err).toBeInstanceOf(AiError);
    expect(err.kind).toBe('quota');
  });

  it('detects Connect only when it answers with JSON', async () => {
    expect(await detectConnect((async () => new Response('<html>', { headers: { 'Content-Type': 'text/html' } })) as unknown as typeof fetch)).toBeNull();
    expect(await detectConnect((async () => json({ connect: true, signedIn: false })) as unknown as typeof fetch)).toMatchObject({ connect: true });
  });
});

describe('Connect helpers', () => {
  it('folds SSE, including split chunks, and surfaces plan errors', () => {
    const c = createSseCollector();
    c.push('data: {"type":"response.output_text.delta","delta":"He"}\n\ndata: {"type":"response.output_text.de');
    c.push('lta","delta":"llo"}\n\ndata: {"type":"response.completed","response":{}}\n\n');
    expect(c.finish().text).toBe('Hello');
    const f = createSseCollector();
    f.push('data: {"type":"response.failed","response":{"error":{"code":"subscription_sharing_usage_limit_exceeded","message":"limit"}}}\n\n');
    expect(() => f.finish()).toThrow('limit');
    const cut = createSseCollector();
    cut.push('data: {"type":"response.output_text.delta","delta":"x"}\n\n');
    expect(() => cut.finish()).toThrow(/response.completed/);
    expect(planErrorStatus('subscription_sharing_usage_limit_exceeded').kind).toBe('quota');
  });

  it('sanitizes bodies and checks trust and scope', () => {
    const b = sanitizeResponsesBody({ temperature: 1, text: { format: { type: 'json_schema' } }, input: [] }, 'm');
    expect(b).toEqual({ input: [], model: 'm', store: false, stream: true });
    expect(isTrustedRequest({ host: '127.0.0.1:4317' }, 'http://127.0.0.1:4317')).toBe(true);
    expect(isTrustedRequest({ host: 'evil.com' }, 'http://127.0.0.1:4317')).toBe(false);
    expect(isTrustedRequest({ host: '127.0.0.1:4317', 'sec-fetch-site': 'cross-site' }, 'http://127.0.0.1:4317')).toBe(false);
    expect(hasPlanScope('openid chatgpt.tokens.use.direct')).toBe(true);
    expect(hasPlanScope('openid email')).toBe(false);
  });
});
