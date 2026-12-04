import { useState } from 'react';
import { Modal, Button, Field, Input } from './ui';
import type { AiSettings, ProviderId } from '@/services/storage';
import { OPENAI_MODELS } from '@/services/openai';
import { MODELS as GEMINI_MODELS } from '@/services/gemini';
import type { ConnectStatus } from '@/services/chatgptPlan';

const PROVIDERS: { id: ProviderId; name: string; blurb: string }[] = [
  { id: 'chatgpt', name: 'ChatGPT plan', blurb: 'Sign in with ChatGPT · no API key' },
  { id: 'openai', name: 'OpenAI API', blurb: `${OPENAI_MODELS.text} · ${OPENAI_MODELS.image}` },
  { id: 'gemini', name: 'Google Gemini', blurb: `${GEMINI_MODELS.text} · ${GEMINI_MODELS.image}` },
];

const ChatGptPlanPanel: React.FC<{ connect: ConnectStatus | null; onSignOut: () => void }> = ({ connect, onSignOut }) => {
  if (!connect) {
    return (
      <div className="hud rounded-xl border border-line bg-surface2 p-4 text-sm space-y-2">
        <p className="font-semibold text-fg">Runs through AIrave Connect on your computer</p>
        <p className="text-muted text-xs">
          OpenAI lets open-source, locally hosted apps use a ChatGPT Go, Plus or Pro plan. Start AIrave Studio with the local helper and this option lights up:
        </p>
        <pre className="terminal rounded-lg p-2 text-[11px] text-cyan-200 overflow-x-auto">git clone -b airave-studio-v2 https://github.com/NeuralDEEPnet/design-planet{'\n'}cd design-planet && npm ci && npm run connect</pre>
        <p className="text-[11px] text-muted">Your ChatGPT tokens stay in a private file on your machine, never in the browser.</p>
      </div>
    );
  }
  return (
    <div className="hud rounded-xl border border-cyan-400/30 bg-surface2 p-4 text-sm space-y-3">
      <p className="hud-tag">airave connect · local</p>
      {connect.signedIn ? (
        <>
          <p className="text-fg">
            Signed in{connect.email ? <> as <span className="font-semibold">{connect.email}</span></> : null}.{' '}
            {connect.plan ? <span className="text-emerald-300">Plan usage on.</span> : <span className="text-amber-300">Plan usage not granted.</span>}
          </p>
          {connect.defaultModel && <p className="text-xs text-muted font-mono">model: {connect.defaultModel}{connect.models ? ` · ${connect.models.length} available` : ''}</p>}
          <div className="flex gap-2">
            {!connect.plan && <a className="text-xs underline text-cyan-300" href="/connect/login">Sign in again and allow plan usage</a>}
            <Button variant="ghost" size="sm" onClick={onSignOut}>Sign out</Button>
          </div>
        </>
      ) : (
        <a href="/connect/login" className="flex items-center justify-center gap-2 w-full rounded-lg bg-white text-black font-semibold py-2.5 hover:bg-white/90">
          <svg viewBox="0 0 24 24" className="w-4 h-4" aria-hidden="true"><circle cx="12" cy="12" r="10" fill="currentColor" /></svg>
          Continue with ChatGPT
        </a>
      )}
      <p className="text-[11px] text-muted">Text runs on your ChatGPT plan. Plan usage has no image generation, so logos and visuals use your Gemini or OpenAI key below if you add one.</p>
    </div>
  );
};

const KeyInput: React.FC<{ value: string; onChange: (v: string) => void; placeholder: string }> = ({ value, onChange, placeholder }) => {
  const [show, setShow] = useState(false);
  return (
    <div className="flex gap-2">
      <Input type={show ? 'text' : 'password'} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} autoComplete="off" spellCheck={false} />
      <Button variant="secondary" onClick={() => setShow((s) => !s)}>{show ? 'Hide' : 'Show'}</Button>
    </div>
  );
};

export const SettingsModal: React.FC<{ settings: AiSettings; onSave: (s: AiSettings) => void; onClose: () => void; connect: ConnectStatus | null; onConnectSignOut: () => void }> = ({ settings, onSave, onClose, connect, onConnectSignOut }) => {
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
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2" role="radiogroup" aria-label="AI provider">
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

        {draft.provider === 'chatgpt' && <ChatGptPlanPanel connect={connect} onSignOut={onConnectSignOut} />}

        {draft.provider === 'chatgpt' ? (
          <Field label="Gemini API key for images (optional)" hint="ChatGPT plan usage cannot make images. With a Gemini key, logos, heroes and extra visuals use Nano Banana.">
            <KeyInput value={draft.geminiKey} onChange={(v) => set('geminiKey', v)} placeholder="AIza..." />
          </Field>
        ) : draft.provider === 'openai' ? (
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
