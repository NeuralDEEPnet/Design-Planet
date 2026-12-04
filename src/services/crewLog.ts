import type { AiProvider } from './ai';

/**
 * Crew log: a tiny in-memory event stream that powers the live agent terminal.
 * withCrewLog decorates a provider so every model call is logged with its agent, duration and outcome.
 */
export type LogLevel = 'info' | 'ok' | 'warn' | 'err';
export interface LogLine {
  id: number;
  at: number;
  agent: string;
  text: string;
  level: LogLevel;
}

const MAX = 400;
let lines: LogLine[] = [];
let seq = 0;
const listeners = new Set<() => void>();

export const crewLog = {
  push(agent: string, text: string, level: LogLevel = 'info') {
    lines = [...lines.slice(-(MAX - 1)), { id: ++seq, at: Date.now(), agent, text, level }];
    listeners.forEach((l) => l());
  },
  clear() {
    lines = [];
    listeners.forEach((l) => l());
  },
  subscribe(l: () => void) {
    listeners.add(l);
    return () => listeners.delete(l);
  },
  snapshot: () => lines,
};

/** Guesses which crew member is speaking from the system prompt, so the log reads like a team. */
export function agentFor(system: string): string {
  const s = system.toLowerCase();
  if (s.includes('creative director')) return 'DESIGN_PLANET';
  if (s.includes('ux writer')) return 'UIUX_UNIVERSE';
  if (s.includes('seo')) return 'CRUISE_CONTROL';
  return 'CREW';
}

const short = (t: string, n = 64) => (t.length > n ? `${t.slice(0, n - 1)}…` : t);

export function withCrewLog(ai: AiProvider, engine: string): AiProvider {
  const time = async <T>(agent: string, label: string, run: () => Promise<T>, done: (r: T) => string): Promise<T> => {
    const t0 = performance.now();
    crewLog.push(agent, `${label} → ${engine}`, 'info');
    try {
      const r = await run();
      crewLog.push(agent, `${done(r)} (${((performance.now() - t0) / 1000).toFixed(1)}s)`, 'ok');
      return r;
    } catch (error) {
      crewLog.push(agent, `FAILED: ${short(error instanceof Error ? error.message : String(error), 120)}`, 'err');
      throw error;
    }
  };
  return {
    generateJson: (args) => time(agentFor(args.system), 'compiling structured output', () => ai.generateJson(args), () => 'payload received'),
    chat: (args) => time('CREW', `chat: "${short(args.prompt, 40)}"`, () => ai.chat(args), (r) => `${r.toolCalls.length} tool call(s)`),
    generateImage: (args) => time(args.aspectRatio === '1:1' ? 'LOGO_LABYRINTH' : 'ILLUSTRATION_NEBULA', `render ${args.aspectRatio}: "${short(args.prompt, 40)}"`, () => ai.generateImage(args), () => 'image rendered'),
    editImage: (args) => time('SEGMENTATION_STATION', `edit: "${short(args.prompt, 40)}"`, () => ai.editImage(args), (r) => (r.imageDataUrl ? 'edit applied' : 'no image returned')),
  };
}
