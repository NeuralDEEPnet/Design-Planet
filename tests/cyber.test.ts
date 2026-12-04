import { describe, it, expect, vi } from 'vitest';
import { withCyberDial, cyberImagePrompt, cyberSystem } from '@/services/cyber';
import { withCrewLog, crewLog, agentFor } from '@/services/crewLog';
import type { AiProvider } from '@/services/ai';

const base = (): AiProvider => ({
  generateJson: vi.fn(async () => ({ ok: true })) as AiProvider['generateJson'],
  chat: vi.fn(async () => ({ text: 'hi', toolCalls: [] })),
  generateImage: vi.fn(async () => 'data:image/png;base64,AAA'),
  editImage: vi.fn(async () => ({ imageDataUrl: null, text: 'nope' })),
});

describe('Cyber Dial', () => {
  it('level 0 is a no-op', () => {
    const ai = base();
    expect(withCyberDial(ai, 0)).toBe(ai);
    expect(cyberImagePrompt('x', 0)).toBe('x');
  });

  it('adds stronger cyberpunk direction as the level rises', async () => {
    expect(cyberImagePrompt('logo', 3)).toMatch(/holographic chrome/);
    expect(cyberSystem('sys', 2)).toMatch(/Cyber Dial 2/);
    const ai = base();
    const dialed = withCyberDial(ai, 2);
    await dialed.generateImage({ prompt: 'hero', aspectRatio: '16:9' });
    await dialed.generateJson({ system: 'You are the Creative Director', prompt: 'p', schema: {} });
    expect((ai.generateImage as ReturnType<typeof vi.fn>).mock.calls[0][0].prompt).toMatch(/^hero .*neon/);
    expect((ai.generateJson as ReturnType<typeof vi.fn>).mock.calls[0][0].system).toMatch(/cyberpunk edge/);
  });
});

describe('crew log', () => {
  it('logs start, success and failure per agent', async () => {
    crewLog.clear();
    const ai = base();
    ai.generateImage = vi.fn(async () => { throw new Error('quota gone'); });
    const logged = withCrewLog(ai, 'google/gemini-4-neon');
    await logged.generateJson({ system: 'You are the Creative Director', prompt: 'p', schema: {} });
    await expect(logged.generateImage({ prompt: 'x', aspectRatio: '1:1' })).rejects.toThrow('quota gone');
    const lines = crewLog.snapshot();
    expect(lines.map((l) => `${l.agent}:${l.level}`)).toEqual(['DESIGN_PLANET:info', 'DESIGN_PLANET:ok', 'LOGO_LABYRINTH:info', 'LOGO_LABYRINTH:err']);
    expect(lines[0].text).toContain('google/gemini-4-neon');
  });

  it('maps systems to agents and caps the buffer', () => {
    expect(agentFor('You are an SEO strategist')).toBe('CRUISE_CONTROL');
    crewLog.clear();
    for (let i = 0; i < 450; i++) crewLog.push('X', String(i));
    expect(crewLog.snapshot()).toHaveLength(400);
    expect(crewLog.snapshot().at(-1)?.text).toBe('449');
  });
});
