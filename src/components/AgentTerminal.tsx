import { useEffect, useRef, useSyncExternalStore } from 'react';
import { crewLog, type LogLevel } from '@/services/crewLog';

const color: Record<LogLevel, string> = { info: 'text-sky-300/80', ok: 'text-emerald-300', warn: 'text-amber-300', err: 'text-rose-400' };
const agentColor = (agent: string) => {
  let h = 0;
  for (const c of agent) h = (h * 31 + c.charCodeAt(0)) % 360;
  return `hsl(${h} 95% 65%)`;
};

/** Live crew log: every model call streams here with agent, duration and outcome. */
export const AgentTerminal: React.FC<{ className?: string; title?: string; height?: string }> = ({ className = '', title = 'crew://live', height = 'h-64' }) => {
  const lines = useSyncExternalStore(crewLog.subscribe, crewLog.snapshot, crewLog.snapshot);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => end.current?.scrollIntoView({ block: 'nearest' }), [lines.length]);
  return (
    <section className={`terminal rounded-xl overflow-hidden ${className}`} aria-label="Agent terminal" aria-live="polite">
      <header className="flex items-center gap-2 px-3 py-1.5 border-b border-cyan-400/20 text-[11px]">
        <span className="w-2 h-2 rounded-full bg-rose-500" aria-hidden="true" />
        <span className="w-2 h-2 rounded-full bg-amber-400" aria-hidden="true" />
        <span className="w-2 h-2 rounded-full bg-emerald-400" aria-hidden="true" />
        <span className="ml-2 text-cyan-300/90 tracking-widest uppercase">{title}</span>
        <span className="ml-auto text-muted">{lines.length} events</span>
        <button className="text-muted hover:text-fg" onClick={() => crewLog.clear()}>clear</button>
      </header>
      <div className={`${height} overflow-y-auto px-3 py-2 text-[11.5px] leading-relaxed`}>
        {lines.length === 0 && <p className="text-muted cursor">awaiting crew signal</p>}
        {lines.map((l) => (
          <p key={l.id} className="whitespace-pre-wrap break-words">
            <span className="text-muted">{new Date(l.at).toLocaleTimeString([], { hour12: false })}</span>{' '}
            <span style={{ color: agentColor(l.agent) }}>[{l.agent}]</span> <span className={color[l.level]}>{l.text}</span>
          </p>
        ))}
        {lines.length > 0 && <p className="cursor" />}
        <div ref={end} />
      </div>
    </section>
  );
};
