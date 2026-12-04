import { describe, it, expect } from 'vitest';
import { toGeminiSchema } from '@/services/gemini';

describe('toGeminiSchema', () => {
  it('upper-cases type keys recursively and keeps enums, required and descriptions', () => {
    const out = toGeminiSchema({
      type: 'object',
      properties: { a: { type: 'string', enum: ['x'] }, b: { type: 'array', items: { type: 'object', properties: { c: { type: 'number', description: 'd' } } } } },
      required: ['a'],
    }) as Record<string, any>;
    expect(out.type).toBe('OBJECT');
    expect(out.properties.a.type).toBe('STRING');
    expect(out.properties.a.enum).toEqual(['x']);
    expect(out.properties.b.items.type).toBe('OBJECT');
    expect(out.properties.b.items.properties.c.type).toBe('NUMBER');
    expect(out.properties.b.items.properties.c.description).toBe('d');
    expect(out.required).toEqual(['a']);
  });
});

import { withModelFallback, isModelMissing } from '@/services/gemini';

describe('withModelFallback', () => {
  it('moves to the next model only when a model is missing, and remembers the winner', async () => {
    const tried: string[] = [];
    const memo: { model?: string } = {};
    const result = await withModelFallback(['a', 'b', 'c'], async (m) => {
      tried.push(m);
      if (m === 'a') throw new Error('404 NOT_FOUND: models/a is not found');
      return `ok:${m}`;
    }, memo);
    expect(result).toBe('ok:b');
    expect(tried).toEqual(['a', 'b']);
    expect(memo.model).toBe('b');
    tried.length = 0;
    await withModelFallback(['a', 'b', 'c'], async (m) => (tried.push(m), m), memo);
    expect(tried).toEqual(['b']);
  });

  it('does not swallow auth or quota errors', async () => {
    await expect(withModelFallback(['a', 'b'], async () => { throw new Error('403 PERMISSION_DENIED api key'); })).rejects.toThrow('403');
    expect(isModelMissing(new Error('429 RESOURCE_EXHAUSTED'))).toBe(false);
  });
});

describe('Gemini model chains', () => {
  it('leads with Gemini 4 Neon and Nano Banana 2.1', async () => {
    const { MODEL_CHAINS, MODELS } = await import('@/services/gemini');
    expect(MODEL_CHAINS.text[0]).toBe('gemini-4-neon');
    expect(MODEL_CHAINS.text).toContain('gemini-4-argon');
    expect(MODELS.image).toBe('gemini-nano-banana-2.1');
    expect(isModelMissing(new Error('400 This model is only available through the Interactions API'))).toBe(true);
  });
});
