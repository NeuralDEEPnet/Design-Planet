import { describe, it, expect, vi } from 'vitest';
import { runCampaign, estimateCalls, EXTRA_VISUALS } from '@/services/campaign';
import { ndnPortfolio } from '@/sample/ndnPortfolio';
import type { AiProvider } from '@/services/ai';
import type { Asset } from '@/types';

function fakeAi(failFor?: string): AiProvider {
  return {
    generateJson: vi.fn(async ({ system, prompt }: { system: string; prompt: string }) => {
      if (failFor && prompt.includes(failFor)) throw new Error('boom');
      if (system.includes('Creative Director')) return { tagline: 'T', positioning: 'p', voice: ['v'], palette: { primary: '#111111', secondary: '#222222', accent: '#333333', background: '#000000', surface: '#111111', text: '#ffffff' }, fonts: { heading: 'Inter', body: 'Inter' }, logoPrompt: 'mark', heroPrompt: 'scene' };
      if (system.includes('UX writer')) return { sections: [{ type: 'hero', heading: 'H' }, { type: 'cta', heading: 'C' }] };
      return { primaryKeyword: 'k', title: 't', metaDescription: 'm', slug: 's', h1: 'h' };
    }) as AiProvider['generateJson'],
    chat: vi.fn(),
    generateImage: vi.fn(async () => 'data:image/png;base64,AAA'),
    editImage: vi.fn(),
  };
}

describe('runCampaign', () => {
  it('launches every brief, adds the extra visuals and reports each project as done', async () => {
    const ai = fakeAi();
    const assets: Record<string, Asset[]> = {};
    const done: string[] = [];
    const briefs = ndnPortfolio.slice(0, 3);
    let n = 0;
    const result = await runCampaign(
      briefs,
      ai,
      {
        createProject: () => `p${n++}`,
        callbacksFor: (id) => ({ onAsset: (a) => (assets[id] = [...(assets[id] ?? []), a]) }),
        onItem: () => {},
        onProjectDone: (id) => void done.push(id),
      },
      { extraVisuals: 3, concurrency: 2 },
    );
    expect(result).toEqual({ done: 3, failed: 0 });
    expect(done.sort()).toEqual(['p0', 'p1', 'p2']);
    for (const id of done) expect(assets[id]).toHaveLength(2 + 3);
    expect(ai.generateImage).toHaveBeenCalledTimes(3 * 5);
  });

  it('keeps going when one product fails', async () => {
    const statuses: string[] = [];
    let n = 0;
    const result = await runCampaign(
      ndnPortfolio.slice(0, 2),
      fakeAi(ndnPortfolio[0].name),
      { createProject: () => `p${n++}`, callbacksFor: () => ({}), onItem: (u) => statuses.push(`${u.index}:${u.status}`) },
      { extraVisuals: 0, concurrency: 1 },
    );
    expect(result).toEqual({ done: 1, failed: 1 });
    expect(statuses).toContain('0:failed');
    expect(statuses).toContain('1:done');
  });

  it('stops queued products when aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    const statuses: string[] = [];
    const result = await runCampaign(ndnPortfolio, fakeAi(), { createProject: () => 'x', callbacksFor: () => ({}), onItem: (u) => statuses.push(u.status) }, { extraVisuals: 2, concurrency: 2, signal: controller.signal });
    expect(result.done).toBe(0);
    expect(statuses.filter((s) => s === 'stopped')).toHaveLength(ndnPortfolio.length);
  });

  it('estimates calls and never exceeds the visual list', () => {
    expect(estimateCalls(8, 99)).toEqual({ text: 24, images: 8 * (2 + EXTRA_VISUALS.length) });
  });

  it('portfolio briefs never mention the pending grant', () => {
    expect(JSON.stringify(ndnPortfolio).toLowerCase()).not.toContain('xjenza');
  });
});
