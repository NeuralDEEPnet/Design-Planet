import { describe, it, expect } from 'vitest';
import { createOpenAiProvider, readResponses, OPENAI_MODELS } from '@/services/openai';
import { AiError, friendlyAiError } from '@/services/ai';

type Call = { url: string; init: RequestInit };

function fakeFetch(responses: Array<{ status?: number; body: unknown }>) {
  const calls: Call[] = [];
  const impl = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const next = responses.shift() ?? { body: {} };
    return new Response(JSON.stringify(next.body), { status: next.status ?? 200, headers: { 'Content-Type': 'application/json' } });
  }) as unknown as typeof fetch;
  return { impl, calls };
}

describe('readResponses', () => {
  it('joins output text and parses function calls', () => {
    const out = readResponses({
      output: [
        { type: 'reasoning' },
        { type: 'message', content: [{ type: 'output_text', text: 'Hello ' }, { type: 'output_text', text: 'there' }] },
        { type: 'function_call', name: 'update_brand', arguments: '{"tagline":"Ride the tide"}' },
        { type: 'function_call', name: 'broken', arguments: '{nope' },
      ],
    });
    expect(out.text).toBe('Hello there');
    expect(out.toolCalls).toEqual([
      { name: 'update_brand', args: { tagline: 'Ride the tide' } },
      { name: 'broken', args: {} },
    ]);
  });
});

describe('createOpenAiProvider', () => {
  it('requires a key', () => {
    expect(() => createOpenAiProvider('')).toThrow(AiError);
  });

  it('generateJson sends a json_schema request to the Responses API and parses the result', async () => {
    const { impl, calls } = fakeFetch([{ body: { output: [{ type: 'message', content: [{ type: 'output_text', text: '```json\n{"name":"Tidal"}\n```' }] }] } }]);
    const ai = createOpenAiProvider('sk-test', impl);
    const result = await ai.generateJson<{ name: string }>({ system: 'sys', prompt: 'p', schema: { type: 'object' }, image: { inlineData: { mimeType: 'image/png', data: 'AAA' } } });
    expect(result).toEqual({ name: 'Tidal' });
    expect(calls[0].url).toBe('https://api.openai.com/v1/responses');
    const body = JSON.parse(String(calls[0].init.body));
    expect(body.model).toBe(OPENAI_MODELS.text);
    expect(body.instructions).toBe('sys');
    expect(body.text.format.type).toBe('json_schema');
    expect(body.input[0].content[0]).toEqual({ type: 'input_image', image_url: 'data:image/png;base64,AAA' });
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBe('Bearer sk-test');
  });

  it('chat maps history roles and tools', async () => {
    const { impl, calls } = fakeFetch([{ body: { output: [{ type: 'function_call', name: 'rewrite', arguments: '{"x":1}' }] } }]);
    const ai = createOpenAiProvider('sk-test', impl);
    const out = await ai.chat({
      system: 's',
      history: [{ role: 'user', text: 'hi' }, { role: 'model', text: 'yo' }],
      prompt: 'go',
      tools: [{ name: 'rewrite', description: 'd', parameters: { type: 'object' } }],
    });
    expect(out.toolCalls).toEqual([{ name: 'rewrite', args: { x: 1 } }]);
    const body = JSON.parse(String(calls[0].init.body));
    expect(body.input.map((m: { role: string }) => m.role)).toEqual(['user', 'assistant', 'user']);
    expect(body.tools[0]).toMatchObject({ type: 'function', name: 'rewrite' });
  });

  it('generateImage returns a data URL and maps aspect ratio to size', async () => {
    const { impl, calls } = fakeFetch([{ body: { data: [{ b64_json: 'QUJD' }] } }]);
    const ai = createOpenAiProvider('sk-test', impl);
    expect(await ai.generateImage({ prompt: 'logo', aspectRatio: '16:9' })).toBe('data:image/png;base64,QUJD');
    expect(JSON.parse(String(calls[0].init.body)).size).toBe('1536x1024');
  });

  it('editImage posts multipart form data', async () => {
    const { impl, calls } = fakeFetch([{ body: { data: [{ b64_json: 'WFla' }] } }]);
    const ai = createOpenAiProvider('sk-test', impl);
    const out = await ai.editImage({ prompt: 'make it blue', image: { inlineData: { mimeType: 'image/png', data: 'QUJD' } } });
    expect(out.imageDataUrl).toBe('data:image/png;base64,WFla');
    expect(calls[0].url).toBe('https://api.openai.com/v1/images/edits');
    expect(calls[0].init.body).toBeInstanceOf(FormData);
  });

  it('classifies auth, quota and rate errors into friendly messages', async () => {
    const { impl } = fakeFetch([
      { status: 401, body: { error: { message: 'bad key' } } },
      { status: 429, body: { error: { message: 'out', code: 'insufficient_quota' } } },
      { status: 429, body: { error: { message: 'slow down' } } },
    ]);
    const ai = createOpenAiProvider('sk-test', impl);
    const kinds: string[] = [];
    for (let i = 0; i < 3; i++) {
      try {
        await ai.generateImage({ prompt: 'x', aspectRatio: '1:1' });
      } catch (e) {
        kinds.push((e as AiError).kind);
      }
    }
    expect(kinds).toEqual(['auth', 'quota', 'rate']);
    expect(friendlyAiError(new AiError('x', 'quota'))).toMatch(/credits/);
  });
});
