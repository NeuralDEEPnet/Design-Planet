import type { Asset, Brand, Brief } from '@/types';
import type { AiProvider } from './ai';
import { runLaunchPipeline, type PipelineCallbacks } from './launchKit';
import { uid } from '@/lib/id';

/**
 * Campaign mode: launches a full kit for many briefs, then generates extra on-brand visuals for each.
 * Pure orchestration so it can be tested with a fake provider; the UI owns projects and downloads.
 */

export interface ExtraVisual {
  label: string;
  aspectRatio: '1:1' | '16:9' | '4:3';
  kind: Asset['kind'];
  prompt: (brief: Brief, brand: Brand) => string;
}

const palette = (b: Brand) => `Colour palette ${b.palette.primary}, ${b.palette.secondary}, ${b.palette.accent} on ${b.palette.background}`;

export const EXTRA_VISUALS: ExtraVisual[] = [
  {
    label: 'Hero alternate',
    aspectRatio: '16:9',
    kind: 'concept',
    prompt: (_, b) => `${b.heroPrompt}. Alternate composition from a different camera angle, dramatic cinematic lighting. ${palette(b)}. No text.`,
  },
  {
    label: 'Social square',
    aspectRatio: '1:1',
    kind: 'illustration',
    prompt: (brief, b) => `Scroll-stopping square social media key visual for ${brief.name}: ${brief.description}. Bold central subject, clean negative space for a caption. ${palette(b)}. No text.`,
  },
  {
    label: 'In use',
    aspectRatio: '4:3',
    kind: 'illustration',
    prompt: (brief, b) => `Editorial lifestyle scene: ${brief.audience} using ${brief.name} in a believable real-world setting. Natural light, authentic moment. ${palette(b)}. No text, no logos.`,
  },
  {
    label: 'App icon',
    aspectRatio: '1:1',
    kind: 'logo',
    prompt: (brief, b) => `Premium app icon for ${brief.name}, simple bold symbol on a rounded square, subtle depth and soft glow, readable at 32 pixels. ${palette(b)}. No text or letters.`,
  },
  {
    label: 'Feature detail',
    aspectRatio: '4:3',
    kind: 'concept',
    prompt: (brief, b) => `Macro detail shot that explains the core feature of ${brief.name}: ${brief.qualities}. Studio product photography, shallow depth of field. ${palette(b)}. No text.`,
  },
  {
    label: 'Poster',
    aspectRatio: '4:3',
    kind: 'illustration',
    prompt: (brief, b) => `Bauhaus inspired poster artwork for ${brief.name}: geometric composition, strong grid, one gold accent, a touch of cyberpunk glow. ${palette(b)}. No text or letters.`,
  },
];

export type CampaignItemStatus = 'queued' | 'running' | 'visuals' | 'done' | 'failed' | 'stopped';

export interface CampaignItemUpdate {
  index: number;
  status: CampaignItemStatus;
  detail?: string;
}

export interface CampaignHooks {
  /** Creates the project for a brief and returns its id. */
  createProject: (brief: Brief) => string;
  /** Pipeline callbacks bound to one project. */
  callbacksFor: (projectId: string) => PipelineCallbacks;
  onItem: (update: CampaignItemUpdate) => void;
  /** Called once a project has its kit and extra visuals; the UI may zip and download it. */
  onProjectDone?: (projectId: string) => void | Promise<void>;
  /** Images are the expensive part; each successful call is reported for the spend meter. */
  onCall?: (kind: 'text' | 'image') => void;
}

export interface CampaignOptions {
  extraVisuals: number;
  concurrency: number;
  signal?: AbortSignal;
}

export async function runCampaign(briefs: Brief[], ai: AiProvider, hooks: CampaignHooks, options: CampaignOptions): Promise<{ done: number; failed: number }> {
  const extras = EXTRA_VISUALS.slice(0, Math.max(0, Math.min(options.extraVisuals, EXTRA_VISUALS.length)));
  const concurrency = Math.max(1, Math.min(options.concurrency, 4));
  let next = 0;
  let done = 0;
  let failed = 0;

  briefs.forEach((_, index) => hooks.onItem({ index, status: 'queued' }));

  const worker = async () => {
    while (next < briefs.length) {
      const index = next++;
      const brief = briefs[index];
      if (options.signal?.aborted) {
        hooks.onItem({ index, status: 'stopped' });
        continue;
      }
      const projectId = hooks.createProject(brief);
      hooks.onItem({ index, status: 'running', detail: 'Brand, copy, SEO, logo, hero' });
      try {
        const base = hooks.callbacksFor(projectId);
        const result = await runLaunchPipeline(brief, ai, base);
        hooks.onCall?.('text');
        hooks.onCall?.('text');
        hooks.onCall?.('text');
        result.assets.forEach(() => hooks.onCall?.('image'));

        if (extras.length && !options.signal?.aborted) {
          hooks.onItem({ index, status: 'visuals', detail: `0 / ${extras.length} extra visuals` });
          let made = 0;
          for (const extra of extras) {
            if (options.signal?.aborted) break;
            try {
              const prompt = extra.prompt(brief, result.brand);
              const url = await ai.generateImage({ prompt, aspectRatio: extra.aspectRatio });
              base.onAsset?.({ id: uid(), url, prompt: `${extra.label}: ${prompt}`, kind: extra.kind, createdAt: Date.now(), saved: true });
              hooks.onCall?.('image');
              made++;
              hooks.onItem({ index, status: 'visuals', detail: `${made} / ${extras.length} extra visuals` });
            } catch {
              /* one failed image never stops the campaign */
            }
          }
        }
        await hooks.onProjectDone?.(projectId);
        done++;
        hooks.onItem({ index, status: options.signal?.aborted ? 'stopped' : 'done', detail: `${result.brand.tagline}` });
      } catch (error) {
        failed++;
        hooks.onItem({ index, status: 'failed', detail: error instanceof Error ? error.message : String(error) });
      }
    }
  };

  await Promise.all(Array.from({ length: concurrency }, worker));
  return { done, failed };
}

/** Rough call count so people see what a run will do before they press start. */
export const estimateCalls = (count: number, extraVisuals: number) => ({ text: count * 3, images: count * (2 + Math.min(extraVisuals, EXTRA_VISUALS.length)) });
