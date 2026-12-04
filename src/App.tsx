import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Brief, Brand, LandingPage, SeoPlan, Message, Asset, PageSection, Theme, Project } from '@/types';
import { useProjects } from '@/hooks/useProjects';
import { loadAiSettings, saveAiSettings, loadTheme, saveTheme, type AiSettings } from '@/services/storage';
import { createGeminiProvider } from '@/services/gemini';
import { createOpenAiProvider } from '@/services/openai';
import type { AiProvider } from '@/services/ai';
import { friendlyAiError } from '@/services/ai';
import { runLaunchPipeline, initialPipeline } from '@/services/launchKit';
import { runStudioTurn } from '@/services/studio';
import { uid } from '@/lib/id';
import { Sidebar } from '@/components/Sidebar';
import { SettingsModal } from '@/components/SettingsModal';
import { BriefForm } from '@/components/BriefForm';
import { PipelinePanel } from '@/components/PipelinePanel';
import { BrandPanel } from '@/components/BrandPanel';
import { PagePanel } from '@/components/PagePanel';
import { SeoPanel } from '@/components/SeoPanel';
import { AssetsPanel } from '@/components/AssetsPanel';
import { StudioChat } from '@/components/StudioChat';
import { CampaignPanel, type CampaignItemView } from '@/components/CampaignPanel';
import { runCampaign } from '@/services/campaign';
import { buildKitZip, downloadBlob, kitFileName } from '@/services/exportKit';
import { ndnPortfolio } from '@/sample/ndnPortfolio';
import { Button, Badge, Modal } from '@/components/ui';
import { MenuIcon, StudioMark, RefreshIcon, SparkIcon } from '@/components/icons';
import { agents } from '@/config/agents';
import { withCyberDial, CYBER_LEVELS, type CyberLevel } from '@/services/cyber';
import { withCrewLog, crewLog } from '@/services/crewLog';
import { AgentTerminal } from '@/components/AgentTerminal';
import { CommandPalette, type Command } from '@/components/CommandPalette';
import { MODELS as GEMINI_MODELS } from '@/services/gemini';
import { OPENAI_MODELS } from '@/services/openai';
import { detectConnect, connectSignOut, createChatGptPlanProvider, type ConnectStatus } from '@/services/chatgptPlan';

const loadCyber = (): CyberLevel => {
  try {
    const raw = localStorage.getItem('airave.cyber');
    const v = raw === null ? NaN : Number(raw);
    return (Number.isInteger(v) && v >= 0 && v <= 3 ? v : 2) as CyberLevel;
  } catch {
    return 2;
  }
};

type Tab = 'brief' | 'brand' | 'page' | 'seo' | 'studio' | 'assets';
const tabs: { id: Tab; label: string }[] = [
  { id: 'brief', label: 'Brief' },
  { id: 'brand', label: 'Brand' },
  { id: 'page', label: 'Page' },
  { id: 'seo', label: 'SEO' },
  { id: 'studio', label: 'Studio' },
  { id: 'assets', label: 'Assets' },
];

const envKeys = {
  geminiKey: (import.meta.env.VITE_GEMINI_API_KEY as string | undefined) ?? '',
  openaiKey: (import.meta.env.VITE_OPENAI_API_KEY as string | undefined) ?? '',
};

export default function App() {
  const { projects, active, activeId, select, update, create, clone, remove, persistence } = useProjects();
  const [aiSettings, setAiSettings] = useState<AiSettings>(() => loadAiSettings(envKeys));
  const [theme, setTheme] = useState<Theme>(loadTheme);
  const [tab, setTab] = useState<Tab>('brief');
  const [view, setView] = useState<'project' | 'new' | 'campaign'>(activeId ? 'project' : 'new');
  const [campaignItems, setCampaignItems] = useState<Record<number, CampaignItemView>>({});
  const [campaignRunning, setCampaignRunning] = useState(false);
  const [campaignCalls, setCampaignCalls] = useState({ text: 0, image: 0 });
  const campaignAbort = useRef<AbortController | null>(null);
  const projectsRef = useRef(projects);
  projectsRef.current = projects;
  const [showSettings, setShowSettings] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [launching, setLaunching] = useState(false);
  const [launchError, setLaunchError] = useState<string | null>(null);
  const [agentId, setAgentId] = useState(agents[0].id);
  const [chatBusy, setChatBusy] = useState(false);
  const [pendingImage, setPendingImage] = useState<string | undefined>();
  const [draft, setDraft] = useState<string | undefined>();
  const [confirmDelete, setConfirmDelete] = useState<Project | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const activeRef = useRef(active);
  activeRef.current = active;

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    saveTheme(theme);
  }, [theme]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    if (persistence !== 'full') setToast(persistence === 'trimmed' ? 'Browser storage is full: unsaved images were dropped from the saved copy. Download your kit to keep everything.' : 'Could not save to browser storage.');
  }, [persistence]);

  const [cyber, setCyber] = useState<CyberLevel>(loadCyber);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [connect, setConnect] = useState<ConnectStatus | null>(null);
  const refreshConnect = useCallback(() => detectConnect().then(setConnect), []);
  useEffect(() => {
    void refreshConnect();
    const params = new URLSearchParams(window.location.search);
    const result = params.get('chatgpt');
    if (result) {
      const messages: Record<string, string> = {
        connected: 'Signed in with ChatGPT. The crew now runs on your ChatGPT plan.',
        no_plan: 'Signed in, but plan usage was not allowed. Sign in again and allow it to use your plan.',
        denied: 'ChatGPT sign-in was cancelled.',
        error: `ChatGPT sign-in failed (${params.get('reason') ?? 'unknown'}). Try again.`,
      };
      setToast(messages[result] ?? messages.error);
      if (result === 'connected') setAiSettings((s) => { const next = { ...s, provider: 'chatgpt' as const }; saveAiSettings(next); return next; });
      window.history.replaceState(null, '', window.location.pathname);
    }
  }, [refreshConnect]);
  const [terminalOpen, setTerminalOpen] = useState(false);
  useEffect(() => {
    try {
      localStorage.setItem('airave.cyber', String(cyber));
    } catch {
      /* ignore */
    }
  }, [cyber]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((o) => !o);
      } else if ((e.ctrlKey || e.metaKey) && e.key === '`') {
        e.preventDefault();
        setTerminalOpen((o) => !o);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const ai: AiProvider | null = useMemo(() => {
    try {
      let engine = aiSettings.provider === 'openai' ? `openai/${OPENAI_MODELS.text}` : `google/${GEMINI_MODELS.text}`;
      let base: AiProvider | null;
      if (aiSettings.provider === 'chatgpt') {
        const imageProvider = aiSettings.geminiKey ? createGeminiProvider(aiSettings.geminiKey) : aiSettings.openaiKey ? createOpenAiProvider(aiSettings.openaiKey) : null;
        base = connect?.plan ? createChatGptPlanProvider({ imageProvider, model: connect.defaultModel }) : null;
        engine = `chatgpt-plan/${connect?.defaultModel ?? 'auto'}`;
      } else {
        base = aiSettings.provider === 'openai' ? (aiSettings.openaiKey ? createOpenAiProvider(aiSettings.openaiKey) : null) : aiSettings.geminiKey ? createGeminiProvider(aiSettings.geminiKey) : null;
      }
      return base ? withCrewLog(withCyberDial(base, cyber), engine) : null;
    } catch {
      return null;
    }
  }, [aiSettings, cyber, connect]);
  const hasKey = Boolean(ai);

  const commands: Command[] = useMemo(
    () => [
      { id: 'new', group: 'studio', label: 'New project', run: () => setView('new') },
      { id: 'campaign', group: 'studio', label: 'Portfolio campaign: launch every NDN product', run: () => setView('campaign') },
      { id: 'settings', group: 'studio', label: 'Settings: AI engine and keys', run: () => setShowSettings(true) },
      { id: 'terminal', group: 'studio', label: 'Toggle agent terminal', hint: 'ctrl+`', run: () => setTerminalOpen((o) => !o) },
      { id: 'clearlog', group: 'studio', label: 'Clear agent terminal', run: () => crewLog.clear() },
      { id: 'theme', group: 'studio', label: 'Toggle light / dark', run: () => setTheme((t) => (t === 'dark' ? 'light' : 'dark')) },
      ...CYBER_LEVELS.map((l) => ({ id: `cyber-${l.level}`, group: 'cyber dial', label: `Set Cyber Dial ${l.level}: ${l.name}`, run: () => setCyber(l.level) })),
      ...projects.map((p) => ({ id: `open-${p.id}`, group: 'project', label: `Open ${p.brief.name}`, hint: `${p.assets.length} assets`, run: () => { select(p.id); setView('project'); setTab(p.brand ? 'brand' : 'brief'); } })),
      ...tabs.map((t) => ({ id: `tab-${t.id}`, group: 'tab', label: `Go to ${t.label}`, run: () => { if (activeRef.current) { setView('project'); setTab(t.id); } } })),
    ],
    [projects, select],
  );

  const patch = useCallback(
    (fn: (p: Project) => Partial<Project>) => {
      const current = activeRef.current;
      if (current) update(current.id, fn);
    },
    [update],
  );

  const setBrand = useCallback((brand: Brand) => patch(() => ({ brand })), [patch]);
  /** Keeps the SEO H1 in sync when the hero heading is edited on the Page tab. */
  const setPage = useCallback(
    (page: LandingPage) =>
      patch((p) => {
        const hero = page.sections.find((s) => s.type === 'hero');
        const seo = p.seo && hero && hero.heading !== p.seo.h1 ? { ...p.seo, h1: hero.heading } : p.seo;
        return { page, seo };
      }),
    [patch],
  );

  /** Keeps the exported H1 and hero heading in sync when the SEO H1 changes. */
  const setSeoSynced = useCallback(
    (seo: SeoPlan) =>
      patch((p) => {
        const page = p.page && p.seo && seo.h1 !== p.seo.h1 ? { sections: p.page.sections.map((s) => (s.type === 'hero' ? { ...s, heading: seo.h1 } : s)) } : p.page;
        return { seo, page };
      }),
    [patch],
  );

  const launch = useCallback(
    async (projectId: string, brief: Brief) => {
      if (!ai) {
        setShowSettings(true);
        return;
      }
      setLaunching(true);
      setLaunchError(null);
      update(projectId, { brief, pipeline: initialPipeline() });
      setTab('brand');
      try {
        await runLaunchPipeline(brief, ai, {
          onStep: (pipeline) => update(projectId, { pipeline }),
          onBrand: (brand) => update(projectId, (p) => ({ brand: { ...brand, logoAssetId: brand.logoAssetId ?? p.brand?.logoAssetId, heroAssetId: brand.heroAssetId ?? p.brand?.heroAssetId } })),
          onPage: (page) => update(projectId, (p) => ({ page: p.seo ? { sections: page.sections.map((s) => (s.type === 'hero' ? { ...s, heading: p.seo!.h1 } : s)) } : page })),
          onSeo: (seo) => update(projectId, (p) => ({ seo, page: p.page ? { sections: p.page.sections.map((s) => (s.type === 'hero' ? { ...s, heading: seo.h1 } : s)) } : p.page })),
          onAsset: (asset) => update(projectId, (p) => ({ assets: [asset, ...p.assets] })),
        });
      } catch (error) {
        setLaunchError(friendlyAiError(error));
      } finally {
        setLaunching(false);
      }
    },
    [ai, update],
  );

  const startCampaign = useCallback(
    async (selected: number[], opts: { extraVisuals: number; autoDownload: boolean; concurrency: number }) => {
      if (!ai) {
        setShowSettings(true);
        return;
      }
      const briefs = selected.map((i) => ndnPortfolio[i]);
      const controller = new AbortController();
      campaignAbort.current = controller;
      setCampaignRunning(true);
      setCampaignItems({});
      const setItem = (index: number, patchItem: Partial<CampaignItemView>) =>
        setCampaignItems((prev) => ({ ...prev, [selected[index]]: { ...(prev[selected[index]] ?? { status: 'queued' }), ...patchItem } }));
      try {
        const { done, failed } = await runCampaign(
          briefs,
          ai,
          {
            createProject: (brief) => {
              const project = create(brief);
              setItem(briefs.indexOf(brief), { projectId: project.id });
              return project.id;
            },
            callbacksFor: (projectId) => ({
              onStep: (pipeline) => update(projectId, { pipeline }),
              onBrand: (brand) => update(projectId, (p) => ({ brand: { ...brand, logoAssetId: brand.logoAssetId ?? p.brand?.logoAssetId, heroAssetId: brand.heroAssetId ?? p.brand?.heroAssetId } })),
              onPage: (page) => update(projectId, (p) => ({ page: p.seo ? { sections: page.sections.map((sec) => (sec.type === 'hero' ? { ...sec, heading: p.seo!.h1 } : sec)) } : page })),
              onSeo: (seo) => update(projectId, (p) => ({ seo, page: p.page ? { sections: p.page.sections.map((sec) => (sec.type === 'hero' ? { ...sec, heading: seo.h1 } : sec)) } : p.page })),
              onAsset: (asset) => update(projectId, (p) => ({ assets: [asset, ...p.assets] })),
            }),
            onItem: ({ index, status, detail }) => setItem(index, { status, detail }),
            onCall: (kind) => setCampaignCalls((c) => (kind === 'text' ? { ...c, text: c.text + 1 } : { ...c, image: c.image + 1 })),
            onProjectDone: async (projectId) => {
              if (!opts.autoDownload) return;
              await new Promise((r) => setTimeout(r, 100));
              const project = projectsRef.current.find((p) => p.id === projectId);
              if (project?.brand && project.page && project.seo) downloadBlob(await buildKitZip(project), kitFileName(project));
            },
          },
          { extraVisuals: opts.extraVisuals, concurrency: opts.concurrency, signal: controller.signal },
        );
        setToast(`Campaign finished: ${done} kits ready${failed ? `, ${failed} failed` : ''}.`);
      } catch (error) {
        setToast(friendlyAiError(error));
      } finally {
        setCampaignRunning(false);
        campaignAbort.current = null;
      }
    },
    [ai, create, update],
  );

  const onNewBrief = (brief: Brief) => {
    const project = create(brief);
    setView('project');
    setTab('brief');
    if (ai) void launch(project.id, brief);
  };

  const askAgent = (id: string, prompt: string) => {
    setAgentId(id);
    setDraft(prompt);
    setTab('studio');
  };

  const addMessage = (projectId: string, id: string, message: Message) =>
    update(projectId, (p) => ({ conversations: { ...p.conversations, [id]: [...(p.conversations[id] ?? []), message] } }));

  const sendChat = async (text: string) => {
    const project = activeRef.current;
    if (!project || !ai) return;
    const agent = agents.find((a) => a.id === agentId) ?? agents[0];
    const image = pendingImage;
    setPendingImage(undefined);
    setDraft(undefined);
    const history = project.conversations[agentId] ?? [];
    addMessage(project.id, agentId, { id: uid(), author: 'user', text, imageUrl: image, createdAt: Date.now() });
    setChatBusy(true);
    try {
      await runStudioTurn({
        ai,
        agent,
        project,
        history,
        prompt: text,
        imageDataUrl: image,
        emit: (m) => addMessage(project.id, agentId, m),
        effects: {
          addAsset: (asset: Asset) => update(project.id, (p) => ({ assets: [asset, ...p.assets] })),
          patchBrand: (b) => update(project.id, (p) => ({ brand: p.brand ? { ...p.brand, ...b } : undefined })),
          patchSection: (type: PageSection['type'], s) =>
            update(project.id, (p) => ({
              page: p.page ? { sections: p.page.sections.map((x) => (x.type === type ? { ...x, ...s } : x)) } : p.page,
              seo: p.seo && type === 'hero' && typeof s.heading === 'string' ? { ...p.seo, h1: s.heading } : p.seo,
            })),
          patchSeo: (s) => update(project.id, (p) => ({ seo: p.seo ? { ...p.seo, ...s } : p.seo })),
        },
      });
    } catch (error) {
      addMessage(project.id, agentId, { id: uid(), author: 'agent', text: friendlyAiError(error), createdAt: Date.now() });
    } finally {
      setChatBusy(false);
    }
  };

  const editAsset = (asset: Asset) => {
    setAgentId('segmentation-station');
    setPendingImage(asset.url);
    setDraft('');
    setTab('studio');
  };

  const kitReady = Boolean(active?.brand && active?.page && active?.seo);
  const pipelineVisible = active && (launching || launchError || active.pipeline.some((s) => s.status === 'running' || s.status === 'failed'));

  return (
    <div className="aurora h-full flex bg-bg text-fg">
      <Sidebar
        projects={projects}
        activeId={view === 'project' ? activeId : null}
        onSelect={(id) => { select(id); setView('project'); setTab(projects.find((p) => p.id === id)?.brand ? 'brand' : 'brief'); setLaunchError(null); }}
        onNew={() => { setView('new'); setSidebarOpen(false); }}
        onCampaign={() => { setView('campaign'); setSidebarOpen(false); }}
        campaignActive={view === 'campaign'}
        onDelete={(id) => setConfirmDelete(projects.find((p) => p.id === id) ?? null)}
        onSettings={() => setShowSettings(true)}
        theme={theme}
        onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
        hasKey={hasKey}
        open={sidebarOpen}
        onClose={() => setSidebarOpen(false)}
      />
      <main className="flex-1 flex flex-col min-w-0">
        <header className="h-14 shrink-0 border-b border-line glass flex items-center gap-3 px-4">
          <button className="md:hidden p-2 -ml-2 text-muted" onClick={() => setSidebarOpen(true)} aria-label="Open projects">
            <MenuIcon className="w-5 h-5" />
          </button>
          {view === 'project' && active ? (
            <>
              <h1 className="font-display text-sm tracking-widest uppercase text-accent truncate">{active.brief.name}</h1>
              {active.isSample && <Badge tone="accent">Sample · edits are not saved</Badge>}
              {kitReady && !active.isSample && <Badge tone="good">Kit ready</Badge>}
              <nav className="ml-auto flex items-center gap-1 overflow-x-auto" aria-label="Project sections">
                {tabs.map((t) => (
                  <button key={t.id} onClick={() => setTab(t.id)} className={`px-3 py-1.5 rounded-lg text-sm whitespace-nowrap ${tab === t.id ? 'bg-accent/15 text-accent font-semibold' : 'text-muted hover:text-fg hover:bg-surface2'}`} aria-current={tab === t.id ? 'page' : undefined}>
                    {t.label}
                  </button>
                ))}
              </nav>
            </>
          ) : (
            <h1 className="font-display text-sm tracking-widest uppercase text-accent">{view === 'campaign' ? 'Portfolio campaign' : 'New project'}</h1>
          )}
          <div className={`${view === 'project' && active ? '' : 'ml-auto'} hidden lg:flex items-center gap-2 shrink-0`}>
            <div className="flex items-center rounded-lg border border-line overflow-hidden" role="radiogroup" aria-label="Cyber Dial">
              <span className="hud-tag px-2">cyber</span>
              {CYBER_LEVELS.map((l) => (
                <button
                  key={l.level}
                  role="radio"
                  aria-checked={cyber === l.level}
                  title={l.name}
                  onClick={() => setCyber(l.level)}
                  className={`w-7 h-7 font-mono text-xs transition ${cyber === l.level ? 'bg-fuchsia-500/20 text-pink-300 shadow-[inset_0_-2px_0_#ff2bd6]' : 'text-muted hover:text-fg'}`}
                >
                  {l.level}
                </button>
              ))}
            </div>
            <button onClick={() => setTerminalOpen((o) => !o)} aria-pressed={terminalOpen} className={`h-7 px-2 rounded-lg border font-mono text-[11px] ${terminalOpen ? 'border-cyan-400/60 text-cyan-300' : 'border-line text-muted hover:text-fg'}`} title="Agent terminal (Ctrl+`)">&gt;_ crew</button>
            <button onClick={() => setPaletteOpen(true)} className="h-7 px-2 rounded-lg border border-line text-muted hover:text-fg font-mono text-[11px]" title="Command palette">⌘K</button>
          </div>
        </header>

        <div className="flex-1 overflow-y-auto p-4 md:p-6">
          {view === 'campaign' ? (
            <CampaignPanel
              briefs={ndnPortfolio}
              items={campaignItems}
              running={campaignRunning}
              hasKey={hasKey}
              calls={campaignCalls}
              onStart={(sel, opts) => void startCampaign(sel, opts)}
              onStop={() => campaignAbort.current?.abort()}
              onOpen={(id) => { select(id); setView('project'); setTab('brand'); }}
              onNeedKey={() => setShowSettings(true)}
            />
          ) : view === 'new' || !active ? (
            <div className="max-w-4xl mx-auto">
              <section className="relative text-center pt-6 md:pt-12 pb-8 overflow-hidden cyber-boot">
                <div className="cyber-floor" aria-hidden="true" />
                <StudioMark className="w-16 h-16 mx-auto float-y drop-shadow-[0_0_30px_rgba(0,240,255,.6)]" />
                <span className="mt-5 inline-flex items-center gap-2 rounded-full border border-line glass px-3 py-1 text-[11px] uppercase tracking-[0.2em] text-muted">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 rave-pulse" aria-hidden="true" />
                  {hasKey ? `Crew online · ${aiSettings.provider === 'chatgpt' ? 'ChatGPT plan' : aiSettings.provider === 'openai' ? 'OpenAI' : 'Gemini'}` : 'Six agents · one brief'}
                </span>
                <h2 className="mt-4 text-4xl md:text-6xl font-display font-black tracking-tight text-fg leading-[1.05] uppercase">
                  <span className="glitch" data-text="Brief in.">Brief in.</span> <span className="rave-gradient-text">Launch kit out.</span>
                </h2>
                <p className="hud-tag mt-3">// crew_v3 · cyber dial {cyber} · {CYBER_LEVELS[cyber].name} · press ctrl+k</p>
                <p className="text-base md:text-lg text-muted mt-4 max-w-2xl mx-auto">
                  Describe the product once. A crew of AI design agents writes the brand, designs the logo and hero, builds the landing page and puts SEO on cruise control. Everything is editable. Everything exports.
                </p>
                {!hasKey && (
                  <p className="text-xs text-amber-400 mt-3">
                    No AI key yet. Explore the sample project in the sidebar, or <button className="underline" onClick={() => setShowSettings(true)}>add an OpenAI or Gemini key</button> to launch your own.
                  </p>
                )}
              </section>

              <ul className="grid grid-cols-2 md:grid-cols-3 gap-3 mb-8" aria-label="The crew">
                {agents.map((a) => {
                  const Icon = a.icon;
                  return (
                    <li key={a.id} className="crew-card hud glass border border-line rounded-xl p-3 flex items-start gap-3 text-left">
                      <span className="shrink-0 w-9 h-9 rounded-lg grid place-items-center bg-accent/10 text-accent"><Icon className="w-5 h-5" /></span>
                      <span className="min-w-0">
                        <span className="block text-sm font-semibold text-fg truncate">{a.name}</span>
                        <span className="block text-[11px] uppercase tracking-wider text-muted">{a.planet}</span>
                      </span>
                    </li>
                  );
                })}
              </ul>

              <div className="rave-border rounded-2xl glass p-3 md:p-5">
              <BriefForm submitLabel="Launch" hasKey={hasKey} onSubmit={onNewBrief} onNeedKey={() => setShowSettings(true)} busy={launching} />
              </div>
              <p className="text-center text-[11px] text-muted mt-8 mb-2">
                Designed by <a href="https://neuraldeep.net" target="_blank" rel="noreferrer" className="font-semibold tracking-wide text-fg hover:text-accent">Neural Deep Net</a> · Malta
              </p>
            </div>
          ) : (
            <div className="space-y-4 h-full flex flex-col">
              {pipelineVisible && <PipelinePanel steps={active.pipeline} error={launchError} onRetry={() => launch(active.id, active.brief)} />}
              <div className="flex-1 min-h-0">
                {tab === 'brief' && (
                  <div className="space-y-4">
                    {active.isSample && (
                      <div className="max-w-3xl mx-auto flex items-center justify-between gap-3 bg-surface border border-line rounded-xl p-4">
                        <p className="text-sm text-muted">This is the built-in sample. Clone it to keep edits and chat with the crew about it.</p>
                        <Button variant="primary" onClick={() => { clone(active); setToast('Cloned the sample into your projects.'); }}>Clone sample</Button>
                      </div>
                    )}
                    <BriefForm
                      key={active.id}
                      initial={active.brief}
                      submitLabel={kitReady ? 'Relaunch kit' : 'Launch'}
                      hasKey={hasKey}
                      busy={launching}
                      onNeedKey={() => setShowSettings(true)}
                      onSubmit={(brief) => {
                        update(active.id, { brief });
                        if (hasKey) void launch(active.id, brief);
                        else setToast('Brief saved.');
                      }}
                    />
                  </div>
                )}
                {tab === 'brand' && <BrandPanel project={active} onChange={setBrand} onAskAgent={askAgent} />}
                {tab === 'page' && <PagePanel project={active} onChange={setPage} onAskAgent={askAgent} />}
                {tab === 'seo' && <SeoPanel project={active} onChange={setSeoSynced} onAskAgent={askAgent} />}
                {tab === 'studio' && (
                  <StudioChat
                    project={active}
                    agentId={agentId}
                    onSelectAgent={(id) => { setAgentId(id); setDraft(undefined); }}
                    messages={active.conversations[agentId] ?? []}
                    busy={chatBusy}
                    hasKey={hasKey}
                    pendingImage={pendingImage}
                    onClearPendingImage={() => setPendingImage(undefined)}
                    onAttachImage={setPendingImage}
                    onSend={sendChat}
                    onNeedKey={() => setShowSettings(true)}
                    draft={draft}
                  />
                )}
                {tab === 'assets' && (
                  <AssetsPanel
                    project={active}
                    onToggleSave={(asset) => update(active.id, (p) => ({ assets: p.assets.map((a) => (a.id === asset.id ? { ...a, saved: !a.saved } : a)) }))}
                    onEdit={editAsset}
                    onUseAs={(asset, role) => update(active.id, (p) => ({ brand: p.brand ? { ...p.brand, [role === 'logo' ? 'logoAssetId' : 'heroAssetId']: asset.id } : p.brand, assets: p.assets.map((a) => (a.id === asset.id ? { ...a, saved: true } : a)) }))}
                    onDelete={(asset) => update(active.id, (p) => ({ assets: p.assets.filter((a) => a.id !== asset.id) }))}
                  />
                )}
              </div>
              {tab !== 'brief' && !active.brand && !launching && (
                <div className="flex justify-center">
                  <Button variant="primary" onClick={() => (hasKey ? launch(active.id, active.brief) : setShowSettings(true))}>
                    <SparkIcon className="w-4 h-4" /> {hasKey ? 'Launch this brief' : 'Add a key to launch'}
                  </Button>
                </div>
              )}
              {tab === 'brand' && kitReady && !launching && !active.isSample && (
                <div className="flex justify-end">
                  <Button size="sm" variant="ghost" onClick={() => launch(active.id, active.brief)}><RefreshIcon className="w-4 h-4" /> Regenerate whole kit</Button>
                </div>
              )}
            </div>
          )}
        </div>
      </main>

      {showSettings && <SettingsModal settings={aiSettings} onSave={(next) => { setAiSettings(next); saveAiSettings(next); }} onClose={() => setShowSettings(false)} connect={connect} onConnectSignOut={() => void connectSignOut().then(refreshConnect)} />}
      {confirmDelete && (
        <Modal
          title="Delete project"
          onClose={() => setConfirmDelete(null)}
          footer={
            <>
              <Button variant="ghost" onClick={() => setConfirmDelete(null)}>Cancel</Button>
              <Button variant="danger" onClick={() => { remove(confirmDelete.id); setConfirmDelete(null); setView('new'); }}>Delete</Button>
            </>
          }
        >
          <p className="text-sm">Delete <strong>{confirmDelete.brief.name}</strong> and its {confirmDelete.assets.length} assets? This cannot be undone. Download the kit first if you want to keep it.</p>
        </Modal>
      )}
      <div className="cyber-scanlines" aria-hidden="true" />
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} commands={commands} />
      {terminalOpen && view !== 'campaign' && (
        <div className="fixed z-50 right-4 bottom-4 w-[min(560px,calc(100vw-2rem))] cyber-boot">
          <AgentTerminal height="h-56" />
        </div>
      )}
      {toast && (
        <div role="status" className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50 bg-surface border border-line rounded-xl px-4 py-2.5 text-sm shadow-xl max-w-md">
          {toast}
        </div>
      )}
    </div>
  );
}
