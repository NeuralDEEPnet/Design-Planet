import { useState } from 'react';
import { Modal, Button, Field, Input } from './ui';
import type { AiSettings, ProviderId } from '@/services/storage';
import { OPENAI_MODELS } from '@/services/openai';
import { MODELS as GEMINI_MODELS } from '@/services/gemini';

const PROVIDERS: { id: ProviderId; name: string; blurb: string }[] = [
  { id: 'openai', name: 'OpenAI', blurb: `${OPENAI_MODELS.text} · ${OPENAI_MODELS.image}` },
  { id: 'gemini', name: 'Google Gemini', blurb: `${GEMINI_MODELS.text} · ${GEMINI_MODELS.image}` },
];

const KeyInput: React.FC<{ value: string; onChange: (v: string) => void; placeholder: string }> = ({ value, onChange, placeholder }) => {
  const [show, setShow] = useState(false);
  return (
    <div className="flex gap-2">
      <Input type={show ? 'text' : 'password'} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} autoComplete="off" spellCheck={false} />
      <Button variant="secondary" onClick={() => setShow((s) => !s)}>{show ? 'Hide' : 'Show'}</Button>
    </div>
  );
};

export const SettingsModal: React.FC<{ settings: AiSettings; onSave: (s: AiSettings) => void; onClose: () => void }> = ({ settings, onSave, onClose }) => {
  const [draft, setDraft] = useState<AiSettings>(settings);
  const set = <K extends keyof AiSettings>(k: K, v: AiSettings[K]) => setDraft((d) => ({ ...d, [k]: v }));
  return (
    <Modal
      title="Settings"
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button variant="primary" onClick={() => { onSave({ ...draft, openaiKey: draft.openaiKey.trim(), geminiKey: draft.geminiKey.trim() }); onClose(); }}>Save</Button>
        </>
      }
    >
      <div className="space-y-5">
        <div>
          <span className="block text-xs font-semibold uppercase tracking-wider text-muted mb-2">AI engine for the crew</span>
          <div className="grid grid-cols-2 gap-2" role="radiogroup" aria-label="AI provider">
            {PROVIDERS.map((p) => {
              const on = draft.provider === p.id;
              return (
                <button
                  key={p.id}
                  role="radio"
                  aria-checked={on}
                  onClick={() => set('provider', p.id)}
                  className={`text-left rounded-xl border p-3 transition ${on ? 'border-accent bg-accent/10 ring-1 ring-accent/40' : 'border-line bg-surface2 hover:border-accent/50'}`}
                >
                  <span className="block text-sm font-semibold text-fg">{p.name}</span>
                  <span className="block text-[11px] text-muted mt-0.5 font-mono">{p.blurb}</span>
                </button>
              );
            })}
          </div>
        </div>

        {draft.provider === 'openai' ? (
          <Field label="OpenAI API key" hint="From platform.openai.com. Stored only in this browser and sent only to OpenAI. Works with ChatGPT subscriber API credits.">
            <KeyInput value={draft.openaiKey} onChange={(v) => set('openaiKey', v)} placeholder="sk-..." />
          </Field>
        ) : (
          <Field label="Gemini API key" hint="From aistudio.google.com. Stored only in this browser and sent only to Google's Gemini API.">
            <KeyInput value={draft.geminiKey} onChange={(v) => set('geminiKey', v)} placeholder="AIza..." />
          </Field>
        )}

        <div className="text-xs text-muted space-y-1 bg-surface2 rounded-lg p-3 border border-line">
          <p className="font-semibold text-fg">Keys stay with you</p>
          <p>Keys are kept in localStorage and only sent to the provider you pick. Switching provider keeps both keys.</p>
          <p>Without a key you can still explore the sample project, edit copy, audit HTML and export kits.</p>
        </div>
      </div>
    </Modal>
  );
};
