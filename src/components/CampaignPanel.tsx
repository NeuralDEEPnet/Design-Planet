import { useState } from 'react';
import type { Brief } from '@/types';
import { Button, Badge } from './ui';
import { SparkIcon, CheckIcon, AlertIcon, Spinner } from './icons';
import { EXTRA_VISUALS, estimateCalls, type CampaignItemStatus } from '@/services/campaign';
import { AgentTerminal } from './AgentTerminal';

export interface CampaignItemView {
  status: CampaignItemStatus;
  detail?: string;
  projectId?: string;
}

interface Props {
  briefs: Brief[];
  items: Record<number, CampaignItemView>;
  running: boolean;
  hasKey: boolean;
  calls: { text: number; image: number };
  onStart: (selected: number[], opts: { extraVisuals: number; autoDownload: boolean; concurrency: number }) => void;
  onStop: () => void;
  onOpen: (projectId: string) => void;
  onNeedKey: () => void;
}

const tone: Record<CampaignItemStatus, 'neutral' | 'accent' | 'good' | 'warn'> = {
  queued: 'neutral',
  running: 'accent',
  visuals: 'accent',
  done: 'good',
  failed: 'warn',
  stopped: 'warn',
};

export const CampaignPanel: React.FC<Props> = ({ briefs, items, running, hasKey, calls, onStart, onStop, onOpen, onNeedKey }) => {
  const [selected, setSelected] = useState<Set<number>>(() => new Set(briefs.map((_, i) => i)));
  const [extraVisuals, setExtraVisuals] = useState(EXTRA_VISUALS.length);
  const [autoDownload, setAutoDownload] = useState(true);
  const [concurrency, setConcurrency] = useState(2);
  const est = estimateCalls(selected.size, extraVisuals);
  const toggle = (i: number) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(i)) next.delete(i);
      else next.add(i);
      return next;
    });

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <section className="text-center pt-4">
        <span className="inline-flex items-center gap-2 rounded-full border border-line glass px-3 py-1 text-[11px] uppercase tracking-[0.2em] text-muted">
          <span className={`w-1.5 h-1.5 rounded-full ${running ? 'bg-emerald-400 rave-pulse' : 'bg-amber-400'}`} aria-hidden="true" />
          Portfolio campaign
        </span>
        <h2 className="mt-3 text-3xl md:text-5xl font-display font-black uppercase tracking-tight text-fg">
          <span className="glitch" data-text="Every product.">Every product.</span> <span className="rave-gradient-text">One button.</span>
        </h2>
        <p className="text-sm md:text-base text-muted mt-3 max-w-2xl mx-auto">
          The crew builds a full launch kit for each Neural Deep Net product: brand, landing page, SEO plan, logo, hero, plus extra on-brand visuals. Each finished kit downloads as a .zip so nothing is lost to browser storage limits.
        </p>
      </section>

      <div className="grid md:grid-cols-[1fr_300px] gap-4">
        <ul className="space-y-2" aria-label="Products">
          {briefs.map((b, i) => {
            const item = items[i];
            const on = selected.has(i);
            return (
              <li key={b.name} className={`hud glass border rounded-xl p-3 flex items-start gap-3 transition ${on ? 'border-accent/50' : 'border-line opacity-70'}`}>
                <input type="checkbox" checked={on} disabled={running} onChange={() => toggle(i)} className="mt-1 accent-sky-400 w-4 h-4" aria-label={`Include ${b.name}`} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-semibold text-fg">{b.name}</span>
                    <Badge>{b.scope}</Badge>
                    {item && (
                      <Badge tone={tone[item.status]}>
                        {item.status === 'running' || item.status === 'visuals' ? <Spinner /> : item.status === 'done' ? <CheckIcon className="w-3 h-3" /> : item.status === 'failed' ? <AlertIcon className="w-3 h-3" /> : null}
                        {item.status}
                      </Badge>
                    )}
                  </div>
                  <p className="text-xs text-muted mt-1 line-clamp-2">{item?.detail ?? b.description}</p>
                </div>
                {item?.projectId && (item.status === 'done' || item.status === 'visuals') && (
                  <Button size="sm" variant="ghost" onClick={() => onOpen(item.projectId!)}>Open</Button>
                )}
              </li>
            );
          })}
        </ul>

        <aside className="glass rave-border rounded-2xl p-4 space-y-4 h-fit md:sticky md:top-4">
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-muted mb-1.5" htmlFor="extras">Extra visuals per product</label>
            <input id="extras" type="range" min={0} max={EXTRA_VISUALS.length} value={extraVisuals} disabled={running} onChange={(e) => setExtraVisuals(Number(e.target.value))} className="w-full accent-violet-400" />
            <p className="text-[11px] text-muted mt-1">{extraVisuals === 0 ? 'Logo and hero only' : EXTRA_VISUALS.slice(0, extraVisuals).map((v) => v.label).join(' · ')}</p>
          </div>
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-muted mb-1.5" htmlFor="conc">Products in parallel</label>
            <select id="conc" value={concurrency} disabled={running} onChange={(e) => setConcurrency(Number(e.target.value))} className="w-full bg-surface2 border border-line rounded-lg px-3 py-2 text-sm text-fg">
              {[1, 2, 3, 4].map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </div>
          <label className="flex items-center gap-2 text-sm text-fg">
            <input type="checkbox" checked={autoDownload} disabled={running} onChange={(e) => setAutoDownload(e.target.checked)} className="accent-sky-400 w-4 h-4" />
            Download each kit when ready
          </label>
          <div className="rounded-lg bg-surface2 border border-line p-3 text-xs text-muted space-y-1">
            <p><span className="text-fg font-semibold">{selected.size}</span> products · about <span className="text-fg font-semibold">{est.text}</span> text and <span className="text-fg font-semibold">{est.images}</span> image calls</p>
            <p>Done so far: {calls.text} text · {calls.image} images</p>
          </div>
          {running ? (
            <Button variant="danger" size="lg" className="w-full" onClick={onStop}>Stop after current step</Button>
          ) : hasKey ? (
            <Button variant="primary" size="lg" className="w-full" disabled={!selected.size} onClick={() => onStart([...selected].sort((a, b) => a - b), { extraVisuals, autoDownload, concurrency })}>
              <SparkIcon className="w-4 h-4" /> Launch {selected.size} kits
            </Button>
          ) : (
            <Button variant="primary" size="lg" className="w-full" onClick={onNeedKey}>Add an AI key to launch</Button>
          )}
        </aside>
      </div>
      <AgentTerminal title="crew://campaign" height="h-72" />
    </div>
  );
};
