import { useEffect, useMemo, useRef, useState } from 'react';

export interface Command {
  id: string;
  label: string;
  hint?: string;
  group: string;
  run: () => void;
}

/** Ctrl/Cmd+K palette: fuzzy-ish search over every action in the studio. */
export const CommandPalette: React.FC<{ open: boolean; onClose: () => void; commands: Command[] }> = ({ open, onClose, commands }) => {
  const [q, setQ] = useState('');
  const [i, setI] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const list = useMemo(() => {
    const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
    return commands.filter((c) => terms.every((t) => `${c.label} ${c.group} ${c.hint ?? ''}`.toLowerCase().includes(t)));
  }, [q, commands]);
  useEffect(() => {
    if (open) {
      setQ('');
      setI(0);
      setTimeout(() => input.current?.focus(), 0);
    }
  }, [open]);
  useEffect(() => setI(0), [q]);
  if (!open) return null;
  const run = (c?: Command) => {
    if (!c) return;
    onClose();
    c.run();
  };
  return (
    <div className="fixed inset-0 z-[70] flex items-start justify-center pt-[12vh] bg-black/60 backdrop-blur-sm p-4" onClick={onClose} role="presentation">
      <div className="hud w-full max-w-xl glass border border-cyan-400/30 rounded-2xl overflow-hidden cyber-boot" role="dialog" aria-modal="true" aria-label="Command palette" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-2 px-4 border-b border-line">
          <span className="font-mono text-cyan-300">&gt;</span>
          <input
            ref={input}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') { e.preventDefault(); setI((n) => Math.min(n + 1, list.length - 1)); }
              else if (e.key === 'ArrowUp') { e.preventDefault(); setI((n) => Math.max(n - 1, 0)); }
              else if (e.key === 'Enter') { e.preventDefault(); run(list[i]); }
              else if (e.key === 'Escape') onClose();
            }}
            placeholder="Jack in: type a command…"
            className="flex-1 bg-transparent py-3.5 text-sm font-mono text-fg outline-none placeholder:text-muted"
            role="combobox"
            aria-expanded="true"
            aria-controls="cmdk-list"
          />
          <kbd className="hud-tag">esc</kbd>
        </div>
        <ul id="cmdk-list" role="listbox" className="max-h-[50vh] overflow-y-auto py-1">
          {list.length === 0 && <li className="px-4 py-3 text-sm text-muted font-mono">no match in the grid</li>}
          {list.map((c, n) => (
            <li
              key={c.id}
              role="option"
              aria-selected={n === i}
              onMouseEnter={() => setI(n)}
              onClick={() => run(c)}
              className="cmdk-item px-4 py-2 flex items-center gap-3 cursor-pointer text-sm text-muted"
            >
              <span className="hud-tag w-20 shrink-0 truncate">{c.group}</span>
              <span className="flex-1 truncate">{c.label}</span>
              {c.hint && <span className="text-[11px] font-mono text-muted">{c.hint}</span>}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
};
