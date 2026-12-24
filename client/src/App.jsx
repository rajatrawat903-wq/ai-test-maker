import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api.js';
import { SUBJECT_CHAPTERS, SUBJECT_TYPES } from './chapters.js';

const NAV = [
  { id: 'home', label: 'Home', icon: '⌂' },
  { id: 'new', label: 'New Test', icon: '+' },
  { id: 'attempt', label: 'Attempt', icon: '✎' },
  { id: 'upload', label: 'Upload Answers', icon: '⬆' },
  { id: 'result', label: 'Result', icon: '✓' },
  { id: 'analyser', label: 'Analyser', icon: '▦' },
  { id: 'settings', label: 'Settings', icon: '⚙' },
];
const PHASE_OF = {};

function Badge({ ok, children }) {
  return <span className={`badge ${ok ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'}`}>{children}</span>;
}

export default function App() {
  const [screen, setScreen] = useState('home');
  const [status, setStatus] = useState(null);
  const [error, setError] = useState('');
  const [activeAttemptId, setActiveAttemptId] = useState(null);
  const [resultAttemptId, setResultAttemptId] = useState(null);
  const [uploadAttemptId, setUploadAttemptId] = useState(null);
  const [practiceSpec, setPracticeSpec] = useState(null);
  const glowRef = useRef(null);

  // cursor halo that trails the mouse (desktop only)
  useEffect(() => {
    if (window.matchMedia?.('(pointer: coarse)').matches) return undefined;
    let raf = null;
    const move = (e) => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        const el = glowRef.current;
        if (el) el.style.transform = `translate(${e.clientX - 190}px, ${e.clientY - 190}px)`;
        raf = null;
      });
    };
    window.addEventListener('pointermove', move, { passive: true });
    return () => { window.removeEventListener('pointermove', move); if (raf) cancelAnimationFrame(raf); };
  }, []);

  const startTest = useCallback(async (testId) => {
    try {
      const r = await api.startAttempt(testId);
      setActiveAttemptId(r.attempt.id);
      setScreen('attempt');
    } catch (e) { setError(e.message); }
  }, []);

  const load = useCallback(async () => {
    try { setStatus(await api.status()); setError(''); }
    catch (e) { setError(`Backend unreachable: ${e.message}. Is the server running on port 8787?`); }
  }, []);

  useEffect(() => { load(); }, [load]);
  useEffect(() => { window.scrollTo({ top: 0, behavior: 'smooth' }); }, [screen]);

  const agent = status?.agent;
  const agentOk = !!agent?.reachable;

  return (
    <div className="min-h-dvh flex flex-col">
      <div ref={glowRef} className="cursor-glow" aria-hidden="true" />
      <header className="app-header text-white sticky top-0 z-20">
        <div className="max-w-5xl mx-auto px-4 pt-3.5 pb-2 flex items-center gap-3">
          <div className="logo-mark" aria-hidden>🎓</div>
          <div className="flex-1 min-w-0">
            <div className="font-extrabold tracking-tight leading-tight truncate text-[17px]">AI Test Maker <span className="text-indigo-300">&amp;</span> Analyser</div>
            <div className="text-[11px] font-medium text-indigo-200/90 tracking-wide">CLASS 12 PCMECS · {status?.settings?.board || 'CBSE'}</div>
          </div>
          <span className={`badge shrink-0 backdrop-blur ${agentOk ? 'bg-emerald-400/20 text-emerald-200 ring-1 ring-emerald-300/40' : 'bg-amber-400/20 text-amber-200 ring-1 ring-amber-300/40'}`}>
            <span className={`w-1.5 h-1.5 rounded-full mr-1.5 ${agentOk ? 'bg-emerald-300' : 'bg-amber-300'}`} aria-hidden />
            {agent ? (agentOk ? 'Agent connected' : 'Agent offline') : '…'}
          </span>
        </div>
        <nav className="nav-scroll max-w-5xl mx-auto px-3 pb-3 flex gap-1.5 overflow-x-auto" aria-label="Screens">
          {NAV.map((n) => (
            <button key={n.id} onClick={() => setScreen(n.id)} aria-current={screen === n.id ? 'page' : undefined}
              className={`whitespace-nowrap inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-[13px] font-semibold transition active:scale-95 ${
                screen === n.id
                  ? 'bg-white text-slate-900 shadow-lg shadow-black/25'
                  : 'text-indigo-100/85 hover:bg-white/10 hover:text-white'}`}>
              <span aria-hidden>{n.icon}</span>{n.label}
            </button>
          ))}
        </nav>
        <div className="ticker bg-black/25 border-t border-white/10 py-1.5" aria-hidden="true">
          <div className="ticker-track text-[10px] font-bold tracking-[0.22em] text-indigo-200/75">
            {[0, 1].map((k) => (
              <span key={k} className="pr-2">PHYSICS ✦ CHEMISTRY ✦ MATHEMATICS ✦ ENGLISH ✦ COMPUTER SCIENCE ✦ CBSE PATTERN ✦ PHOTO GRADING ✦ ZERO REPEATS ✦ STEP-WISE MARKS ✦ WEAK-TOPIC FIXER ✦&nbsp;</span>
            ))}
          </div>
        </div>
      </header>

      <main className="flex-1 w-full max-w-5xl mx-auto px-4 py-4 pb-24">
        {error && <div className="card !bg-red-50 border-red-200 text-red-800 text-sm mb-4">{error}</div>}
        {screen === 'home' && <Home status={status} reload={load} go={setScreen} />}
        {screen === 'new' && <NewTest status={status} go={setScreen} onStartTest={startTest} practiceSpec={practiceSpec} />}
        {screen === 'attempt' && (
          <AttemptScreen
            activeAttemptId={activeAttemptId} setActiveAttemptId={setActiveAttemptId}
            onStartTest={startTest}
            onSubmitted={(id) => { setResultAttemptId(id); setScreen('result'); }}
          />
        )}
        {screen === 'result' && (
          <ResultScreen attemptId={resultAttemptId} setAttemptId={setResultAttemptId}
            setActiveAttemptId={setActiveAttemptId} onRetake={startTest} go={setScreen}
            setUploadAttemptId={setUploadAttemptId} />
        )}
        {screen === 'upload' && (
          <UploadScreen attemptId={uploadAttemptId} setAttemptId={setUploadAttemptId}
            go={setScreen} setResultAttemptId={setResultAttemptId} />
        )}
        {screen === 'analyser' && (
          <AnalyserScreen
            onPractice={(spec) => { setPracticeSpec({ ...spec, nonce: Date.now() }); setScreen('new'); }}
            onRetake={startTest}
            onViewResult={(id) => { setResultAttemptId(id); setScreen('result'); }}
          />
        )}
        {screen === 'settings' && <Settings status={status} reload={load} />}
        {PHASE_OF[screen] && <Placeholder title={NAV.find((n) => n.id === screen).label} phase={PHASE_OF[screen]} />}
      </main>

      <footer className="text-center text-xs text-slate-500 py-4">
        Local single-user app · Secrets stay in the backend .env · No question is ever “guaranteed” — frequency is shown with its count.
      </footer>
    </div>
  );
}

function Home({ status, reload, go }) {
  if (!status) return <p className="text-sm text-slate-500">Loading status…</p>;
  const a = status.agent || {};
  const model = a.selectedModel || a.defaultModel;
  return (
    <div className="space-y-4">
      <div className="card hero relative overflow-hidden">
        <span className="floaty hidden sm:block absolute right-3 top-16 text-5xl z-0" style={{ '--tilt': '10deg' }} aria-hidden>🚀</span>
        <span className="floaty hidden sm:block absolute right-24 bottom-6 text-3xl z-0 opacity-80" style={{ '--tilt': '-12deg', animationDelay: '1.2s' }} aria-hidden>⭐</span>
        <span className="sticker badge !py-1.5 !px-3 bg-amber-300 text-amber-900 absolute top-4 right-4 sm:right-6 z-10 hidden sm:inline-flex">100% free 🔥</span>
        <div className="relative z-[1]">
        <span className="badge bg-white/20 text-white ring-1 ring-white/30 mb-2">{status.settings.board} · Class 12 · PCMECS</span>
        <h2 className="font-extrabold text-[30px] leading-tight mb-1">Lock in, <span className="grad-word">scholar</span> ⚡</h2>
        <p className="text-sm text-indigo-100 max-w-xl">
          Cook up board-pattern tests from your own notes or official papers, answer under pressure, snap your written answers for step-wise marking — then watch those weak topics disappear. No repeats, fr.
        </p>
        <div className="flex flex-wrap gap-2 mt-4">
          <button className="inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 font-semibold text-sm bg-white text-indigo-700 shadow-lg shadow-black/20 transition hover:bg-indigo-50 hover:-translate-y-0.5 active:scale-[.96]" onClick={() => go('new')}>✨ Cook a test</button>
          <button className="inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 font-semibold text-sm bg-white/15 text-white ring-1 ring-white/35 backdrop-blur transition hover:bg-white/25 active:scale-[.96]" onClick={reload}>↻ Sync status</button>
        </div>
        <div className="grid grid-cols-3 gap-2.5 mt-4 max-w-md">
          {[
            ['Tests dropped', status.db?.tables?.tests ?? 0],
            ['Questions banked', status.db?.tables?.questions ?? 0],
            ['Attempts taken', status.db?.tables?.attempts ?? 0],
          ].map(([label, n]) => (
            <div key={label} className="hero-stat text-center">
              <div className="text-xl font-extrabold leading-none">{n}</div>
              <div className="text-[10px] font-semibold uppercase tracking-wider text-indigo-100/85 mt-1">{label}</div>
            </div>
          ))}
        </div>
        </div>
      </div>

      <div className="grid sm:grid-cols-3 gap-4">
        <div className="card sm:col-span-2">
          <h3 className="font-bold mb-2">🤖 AI agent — the plug 🔌</h3>
          <dl className="text-sm space-y-1.5">
            <div className="flex justify-between"><dt className="text-slate-500">Provider</dt><dd className="font-medium">{a.provider || '—'}</dd></div>
            <div className="flex justify-between"><dt className="text-slate-500">Status</dt><dd><Badge ok={a.reachable}>{a.reachable ? `Connected · v${a.serverVersion || '?'}` : 'Offline'}</Badge></dd></div>
            <div className="flex justify-between gap-2"><dt className="text-slate-500">Server</dt><dd className="font-mono text-xs truncate">{a.baseUrl || '—'}</dd></div>
            <div className="flex justify-between"><dt className="text-slate-500">Spec read</dt><dd>{a.specFound ? '/openapi.json ✓' : a.apiVersion === 1 ? 'v1 health ✓' : '—'}</dd></div>
            <div className="flex justify-between"><dt className="text-slate-500">Model</dt><dd className="font-medium text-right">{model ? `${model.providerID}/${model.modelID}` : '—'}</dd></div>
            <div className="flex justify-between"><dt className="text-slate-500">Reads images</dt><dd>{model ? <Badge ok={model.vision}>{model.vision ? 'Yes — photo grading OK' : 'No — warning needed'}</Badge> : '—'}</dd></div>
          </dl>
          <div className="flex flex-wrap gap-1.5 mt-3">
            {a.reachable && <span className="badge bg-cyan-400/15 text-cyan-300 ring-1 ring-cyan-300/30">⚡ v{a.serverVersion || '?'} live</span>}
            {model?.vision && <span className="badge bg-fuchsia-400/15 text-fuchsia-300 ring-1 ring-fuchsia-300/30">👁 vision on</span>}
            {model && <span className="badge bg-amber-400/15 text-amber-300 ring-1 ring-amber-300/30">🧠 {model.providerID}/{model.modelID}</span>}
          </div>
          {a.error && <p className="text-xs text-amber-700 bg-amber-50 rounded-lg p-2 mt-3">{a.error}</p>}
          {a.endpoints && <p className="text-[11px] text-slate-500 font-mono mt-3 break-all">{Object.values(a.endpoints).filter(Boolean).join('  ·  ')}</p>}
        </div>

        <div className="card">
          <h3 className="font-bold mb-3">🗄️ Your data vault</h3>
          <div className="space-y-2.5">
            {Object.entries(status.db.tables).map(([t, n]) => {
              const maxN = Math.max(1, ...Object.values(status.db.tables));
              return (
                <div key={t}>
                  <div className="flex justify-between text-xs mb-1">
                    <span className="font-mono text-slate-400">{t}</span>
                    <span className="font-bold">{n} <span className="text-slate-500 font-medium">rows</span></span>
                  </div>
                  <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
                    <div className="h-full rounded-full bg-gradient-to-r from-cyan-400 via-indigo-400 to-fuchsia-400 transition-all duration-700" style={{ width: `${Math.max(3, (n / maxN) * 100)}%` }} />
                  </div>
                </div>
              );
            })}
          </div>
          <p className="text-xs text-slate-500 mt-3">Everything lives on this device. No cloud, no cap.</p>
        </div>

        <RecentTests go={go} />

        <div className="card sm:col-span-2">
        <h3 className="font-bold mb-2">✨ Everything included</h3>
        <ul className="text-sm space-y-1.5 text-slate-700">
          {[
            'Test creation with / without material, saving, no-repeat',
            'Attempt screen with timer, auto-save & MCQ checking by code',
            'Photo upload → transcription → step-wise board-style grading',
            'Analyser charts, weak topics & one-click practice tests',
            'Error handling, mobile polish & full README',
          ].map((x) => <li key={x}><span className="text-emerald-500 font-bold mr-1.5">✓</span>{x}</li>)}
        </ul>
        </div>
      </div>
    </div>
  );
}

function MyKeyCard() {
  const [meta, setMeta] = useState(null);
  const [providers, setProviders] = useState({});
  const [enabled, setEnabled] = useState(null);
  const [provider, setProvider] = useState('openrouter');
  const [model, setModel] = useState('meta/muse-ember-1.1:free');
  const [baseUrl, setBaseUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');

  const load = useCallback(async () => {
    try {
      const r = await api.myKey();
      setEnabled(r.enabled); setProviders(r.providers || {}); setMeta(r.mine || null);
      if (r.mine) { setProvider(r.mine.provider || 'openrouter'); setModel(r.mine.model || ''); setBaseUrl(r.mine.baseUrl || ''); }
    } catch { setEnabled(false); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const p = providers[provider] || { models: [], label: provider };
  function pickProvider(k) {
    setProvider(k);
    const info = providers[k];
    setModel(info?.models?.[0] || '');
    setBaseUrl(info?.baseUrl || '');
  }

  async function act(fn, okMsg) {
    setBusy(true); setMsg('');
    try { await fn(); setMsg(okMsg); await load(); }
    catch (e) { setMsg(`✗ ${e.message}`); }
    setBusy(false);
  }

  return (
    <div className="card space-y-3">
      <h3 className="font-extrabold">🔑 Your AI key — use ANY model</h3>
      <p className="text-xs text-slate-500">
        Paste your own key (OpenRouter, OpenAI, Anthropic, Google, OpenCode Zen, GitHub…).
        It's encrypted server-side, tied to this browser only, never shown back, and used only for your requests.
        {meta ? <> Currently active: <strong className="text-emerald-600">{meta.provider} · {meta.model || 'default model'}{meta.vision ? ' · 👁 vision' : ''}</strong></> : ' No key saved yet — the app uses the server/default provider.'}
      </p>
      {enabled === false && (
        <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-xl p-2.5">
          ⚠ This deployment hasn't enabled BYOK yet (owner: set `BYOK_ENCRYPTION_KEY` in Vercel env). You can still use the built-in provider.
        </p>
      )}
      <div>
        <label className="label" htmlFor="byok-provider">Provider</label>
        <select id="byok-provider" className="input" value={provider} onChange={(e) => pickProvider(e.target.value)}>
          {Object.entries(providers).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          {!Object.keys(providers).length && <option value="openrouter">OpenRouter</option>}
        </select>
      </div>
      <div>
        <label className="label" htmlFor="byok-model">Model</label>
        <input id="byok-model" className="input" list="byok-models" value={model} onChange={(e) => setModel(e.target.value)} placeholder="e.g. meta/muse-ember-1.1:free" />
        <datalist id="byok-models">
          {(p.models || []).map((m) => <option key={m} value={m}>{m}</option>)}
        </datalist>
        <p className="text-[11px] text-slate-400 mt-1">Free pick: OpenRouter → `meta/muse-ember-1.1:free` (Muse Ember 1.1, vision). Type any model id here.</p>
      </div>
      {provider === 'custom' && (
        <div>
          <label className="label" htmlFor="byok-base">Base URL (OpenAI-compatible)</label>
          <input id="byok-base" className="input font-mono text-xs" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder="https://your-endpoint/v1" />
        </div>
      )}
      <div>
        <label className="label" htmlFor="byok-key">API key</label>
        <input id="byok-key" type="password" autoComplete="off" className="input font-mono text-xs" value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder={p.keyHint || 'sk-…'} />
        {p.signup && <p className="text-[11px] mt-1">Get a key: <a className="text-indigo-500 underline" href={p.signup} target="_blank" rel="noreferrer">{p.signup}</a></p>}
      </div>
      <div className="flex flex-wrap gap-2">
        <button className="btn-primary !py-2" disabled={busy || !apiKey.trim()} onClick={() => act(async () => { await api.saveMyKey({ provider, model: model || undefined, baseUrl: baseUrl || undefined, apiKey }); setApiKey(''); }, '✓ Key saved (encrypted). It will be used for all your AI calls now.')}>{busy ? 'Saving…' : 'Save my key 🔒'}</button>
        <button className="btn-ghost !py-2" disabled={busy || !meta} onClick={() => act(async () => { const r = await api.testMyKey(); setMsg(`✓ Your key works! "${r.message}" via ${r.provider}/${r.model || ''} in ${(r.ms / 1000).toFixed(1)}s`); }, '')}>{busy ? 'Testing…' : 'Test my key'}</button>
        {meta && <button className="btn-ghost !py-2 !text-rose-600" disabled={busy} onClick={() => act(async () => { await api.deleteMyKey(); setMsg('Key deleted. Back to the default provider.'); }, '')}>Delete my key</button>}
      </div>
      {msg && <p className="text-sm bg-slate-50 border border-slate-200 rounded-xl p-2.5">{msg}</p>}
    </div>
  );
}

function Settings({ status, reload }) {
  const [board, setBoard] = useState('CBSE');
  const [agentProvider, setAgentProvider] = useState('opencode');
  const [opencodeModel, setOpencodeModel] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!status) return;
    setBoard(status.settings.board); setAgentProvider(status.settings.agentProvider); setOpencodeModel(status.settings.opencodeModel || '');
  }, [status]);

  async function save() {
    setBusy(true); setMsg('');
    try {
      await api.saveSettings({ board, agentProvider, opencodeModel });
      setMsg('Saved.'); await reload();
    } catch (e) { setMsg(`Error: ${e.message}`); }
    setBusy(false);
  }

  async function ping() {
    setBusy(true); setMsg('Sending strict-JSON ping through a real OpenCode session… (can take ~30s)');
    try {
      const r = await api.ping();
      setMsg(`✓ Agent replied "${r.message}" in ${(r.ms / 1000).toFixed(1)}s — sessions + JSON validation work.`);
    } catch (e) { setMsg(`✗ ${e.message}`); }
    setBusy(false);
  }

  const a = status?.agent || {};
  const models = a.models || [];
  return (
    <div className="space-y-4 max-w-xl">
      <div className="card space-y-4">
        <h2 className="font-bold">Settings</h2>
        <div>
          <label className="label" htmlFor="board">Board</label>
          <select id="board" className="input" value={board} onChange={(e) => setBoard(e.target.value)}>
            {(status?.boards || ['CBSE', 'UBSE']).map((b) => <option key={b}>{b}</option>)}
          </select>
        </div>
        <div>
          <label className="label" htmlFor="provider">AI agent provider</label>
          <select id="provider" className="input" value={agentProvider} onChange={(e) => setAgentProvider(e.target.value)}>
            <option value="opencode">OpenCode (local, via backend)</option>
            <option value="mock">Mock (offline demo only)</option>
          </select>
          <p className="text-xs text-slate-500 mt-1">Config-only swap: the AgentProvider interface stays the same.</p>
        </div>
        <div>
          <label className="label" htmlFor="model">OpenCode model (optional, provider/model)</label>
          <input id="model" className="input" list="models" value={opencodeModel}
            onChange={(e) => setOpencodeModel(e.target.value)} placeholder={a.defaultModel ? `${a.defaultModel.providerID}/${a.defaultModel.modelID} (server default)` : 'server default'} />
          <datalist id="models">
            {models.map((m) => <option key={m.id} value={`${m.providerID}/${m.modelID}`}>{m.name}{m.vision ? ' · images' : ''}</option>)}
          </datalist>
          {a.defaultModel && <p className="text-xs mt-1">Selected model {a.selectedModel?.vision ? '✅ can read answer photos' : '⚠️ cannot read images — photo grading will warn'}</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          <button className="btn-primary" onClick={save} disabled={busy}>Save settings</button>
          <button className="btn-ghost" onClick={ping} disabled={busy || !a.reachable}>Test agent connection (ping)</button>
        </div>
        {msg && <p className="text-sm bg-slate-50 border border-slate-200 rounded-xl p-3">{msg}</p>}
      </div>
      <MyKeyCard />

      <div className="card text-sm text-slate-600">
        <h3 className="font-semibold text-slate-900 mb-1">How connection works</h3>
        <p>Browser → this backend → OpenCode. The server password (env / desktop service file) never reaches the browser. On your machine the desktop service was auto-discovered at <span className="font-mono text-xs">{a.baseUrl || '…'}</span>; a standalone <span className="font-mono text-xs">opencode serve --port 4096</span> also works via <span className="font-mono text-xs">OPENCODE_BASE_URL</span> in <span className="font-mono text-xs">.env</span>.</p>
      </div>
    </div>
  );
}

function RecentTests({ go }) {
  const [tests, setTests] = useState([]);
  useEffect(() => { api.tests().then((r) => setTests(r.tests.slice(0, 5))).catch(() => {}); }, []);
  if (!tests.length) return null;
  return (
    <div className="card">
      <h3 className="font-bold mb-2">📚 Recent drops</h3>
      <ul className="text-sm divide-y divide-slate-100">
        {tests.map((t) => (
          <li key={t.id} className="py-2 flex justify-between gap-2">
            <span className="min-w-0"><span className="font-medium block truncate">{t.title}</span>
              <span className="text-xs text-slate-500">{t.subject} · {t.difficulty} · {t.questionCount} questions · {t.totalMarks} marks · {String(t.createdAt).slice(0, 10)}</span></span>
            <button className="btn-ghost !py-1.5 shrink-0" onClick={() => go('new')}>View</button>
          </li>
        ))}
      </ul>
    </div>
  );
}

const SOURCE_BADGE = {
  'From your material': 'bg-sky-100 text-sky-800',
  'Previous year': 'bg-purple-100 text-purple-800',
  'Sample paper': 'bg-pink-100 text-pink-800',
  'AI predicted': 'bg-amber-100 text-amber-800',
};

function QuestionPreview({ q, i }) {
  return (
    <li className="py-3">
      <div className="flex flex-wrap items-center gap-1.5 mb-1">
        <span className="font-bold text-slate-400">Q{i + 1}</span>
        <span className="badge bg-indigo-100 text-indigo-800">{q.type}</span>
        <span className="badge bg-slate-100 text-slate-700">{q.marks} mark{q.marks === 1 ? '' : 's'}</span>
        <span className={`badge ${SOURCE_BADGE[q.sourceLabel] || 'bg-slate-100 text-slate-700'}`}>{q.sourceLabel}</span>
        {q.topicFrequency != null && <span className="badge bg-emerald-100 text-emerald-800">topic seen in {q.topicFrequency} source{q.topicFrequency === 1 ? '' : 's'}</span>}
      </div>
      <p className="text-sm whitespace-pre-wrap">{q.text}</p>
      {q.options?.length > 0 && (
        <ul className="text-sm text-slate-600 mt-1 space-y-0.5">
          {q.options.map((o, j) => <li key={j}>{o.startsWith('A') || o.startsWith('B') || o.startsWith('C') || o.startsWith('D') || /^[A-D][.)]/.test(o) ? o : `${'ABCD'[j]}. ${o}`}</li>)}
        </ul>
      )}
      <p className="text-xs text-slate-500 mt-1">{q.chapter} · {q.topic}{q.sourceDetail ? ` · ${q.sourceDetail}` : ''}</p>
    </li>
  );
}

function NewTest({ status, go, onStartTest, practiceSpec }) {
  const board = status?.settings?.board || 'CBSE';
  const [subject, setSubject] = useState('Physics');
  const [chapters, setChapters] = useState([]);
  const [customChapter, setCustomChapter] = useState('');
  const [difficulty, setDifficulty] = useState('Medium');
  const [count, setCount] = useState(10);
  const [types, setTypes] = useState(['MCQ', 'Assertion-Reason', 'Very Short', 'Short']);
  const [timeLimitMin, setTimeLimitMin] = useState(60);
  // Total-marks targeting: pick a preset total, or blueprint exact counts per type.
  const [totalMarks, setTotalMarks] = useState(30);
  const [blueprintMode, setBlueprintMode] = useState(false);
  const [typeCounts, setTypeCounts] = useState({ MCQ: 10, 'Assertion-Reason': 5, 'Very Short': 5, Short: 5, Long: 2, 'Case-Based': 1, Numerical: 3, Code: 2 });
  const [revisionMode, setRevisionMode] = useState(false);
  const [materials, setMaterials] = useState([]);
  const [selectedMaterials, setSelectedMaterials] = useState([]);
  const [uploading, setUploading] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);       // saved test preview
  const [insufficient, setInsufficient] = useState(null);
  const [savedTests, setSavedTests] = useState([]);
  const [focusTopics, setFocusTopics] = useState([]);
  const appliedPracticeNonce = useRef(null);
  const fileRef = useRef(null);
  const abortRef = useRef(null);
  const jobIdRef = useRef(null);

  const loadMaterials = useCallback(async (subj) => {
    try { const r = await api.materials(subj); setMaterials(r.materials); setSelectedMaterials([]); }
    catch { setMaterials([]); }
  }, []);
  const loadSaved = useCallback(async () => {
    try { setSavedTests((await api.tests()).tests); } catch { /* ignore */ }
  }, []);
  // Prefill from Analyser weak topics (set before navigating here).
  useEffect(() => {
    if (!practiceSpec || appliedPracticeNonce.current === practiceSpec.nonce) return;
    appliedPracticeNonce.current = practiceSpec.nonce;
    if (practiceSpec.subject) { setSubject(practiceSpec.subject); setChapters(practiceSpec.chapters || []); }
    if (practiceSpec.difficulty) setDifficulty(practiceSpec.difficulty);
    if (practiceSpec.count) setCount(practiceSpec.count);
    if (practiceSpec.types?.length) setTypes(practiceSpec.types);
    setFocusTopics(practiceSpec.topics || []);
    setResult(null); setInsufficient(null); setError('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [practiceSpec?.nonce]);

  useEffect(() => { loadMaterials(subject); }, [subject, loadMaterials]);
  useEffect(() => { loadSaved(); }, [loadSaved]);
  useEffect(() => {
    if (!generating) return undefined;
    setElapsed(0);
    const t = setInterval(() => setElapsed((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [generating]);

  function changeSubject(s) {
    setSubject(s); setChapters([]);
    setTypes(['MCQ', 'Assertion-Reason', 'Very Short', 'Short'].filter((t) => SUBJECT_TYPES[s].includes(t)));
    setResult(null); setInsufficient(null);
  }

  // Suggested board blueprint for a total (MCQ/AR/VS=1, Short=2, Numerical=3, Case=4, Code=4, Long=5)
  const MARKS_PER_TYPE = { MCQ: 1, 'Assertion-Reason': 1, 'Very Short': 1, Short: 2, Long: 5, 'Case-Based': 4, Numerical: 3, Code: 4 };
  function suggestedBlueprint(total) {
    const allowed = SUBJECT_TYPES[subject];
    const one = ['MCQ', 'Assertion-Reason', 'Very Short'].filter((t) => allowed.includes(t));
    const out = { MCQ: 0, 'Assertion-Reason': 0, 'Very Short': 0, Short: 0, Long: 0, 'Case-Based': 0, Numerical: 0, Code: 0 };
    let left = total;
    const take = (t, n) => { const c = Math.min(n, Math.floor(left / MARKS_PER_TYPE[t])); out[t] = c; left -= c * MARKS_PER_TYPE[t]; };
    if (allowed.includes('MCQ')) take('MCQ', Math.round(total * 0.4));
    if (allowed.includes('Assertion-Reason')) take('Assertion-Reason', Math.round(total * 0.15));
    if (allowed.includes('Very Short')) take('Very Short', Math.round(total * 0.1));
    if (allowed.includes('Short')) take('Short', Math.round(total * 0.25 / 2));
    if (allowed.includes('Numerical')) take('Numerical', Math.round(total * 0.15 / 3));
    if (allowed.includes('Code')) take('Code', Math.round(total * 0.15 / 4));
    if (allowed.includes('Case-Based')) take('Case-Based', total >= 20 ? 1 : 0);
    if (allowed.includes('Long') && total >= 30) take('Long', 1);
    // spend any remainder on 1-mark types the subject allows
    for (const t of one) { if (left <= 0) break; out[t] += left; left = 0; }
    if (left > 0 && allowed.includes('Short')) { out.Short += Math.floor(left / 2); left -= Math.floor(left / 2) * 2; }
    if (left > 0 && allowed.includes('MCQ')) { out.MCQ += left; left = 0; }
    return out;
  }
  const activeBlueprint = blueprintMode ? typeCounts : suggestedBlueprint(totalMarks);
  const blueprintTotal = Object.entries(activeBlueprint).reduce((a, [t, n]) => a + (Number(n) || 0) * (MARKS_PER_TYPE[t] || 1), 0);
  const blueprintCount = Object.values(activeBlueprint).reduce((a, n) => a + (Number(n) || 0), 0);
  const blueprintTypes = Object.entries(activeBlueprint).filter(([, n]) => Number(n) > 0).map(([t]) => t);
  function setTypeCount(t, n) {
    setTypeCounts((prev) => ({ ...prev, [t]: Math.max(0, Math.min(40, Number(n) || 0)) }));
  }
  function toggle(list, setList, v) { setList(list.includes(v) ? list.filter((x) => x !== v) : [...list, v]); }

  async function onUpload(files) {
    if (!files?.length) return;
    setUploading(true); setError('');
    try { await api.uploadMaterials(subject, files); await loadMaterials(subject); }
    catch (e) { setError(e.message); }
    setUploading(false);
    if (fileRef.current) fileRef.current.value = '';
  }

  async function generate(override = {}) {
    setGenerating(true); setError(''); setResult(null); setInsufficient(null);
    const ctl = new AbortController(); abortRef.current = ctl;
    try {
      const body = {
        subject, board, chapters, difficulty,
        count: override.count ?? (blueprintMode ? blueprintCount : count), types: override.types ?? (blueprintMode ? blueprintTypes : types),
        timeLimitMin, revisionMode,
        materialIds: selectedMaterials,
        allowOutside: !!override.allowOutside,
        focusTopics,
        totalMarks: override.totalMarks ?? (blueprintMode ? blueprintTotal : totalMarks),
        blueprint: blueprintMode ? Object.fromEntries(Object.entries(typeCounts).filter(([, n]) => Number(n) > 0)) : undefined,
      };
      jobIdRef.current = null;
      const r = await api.generateTest(body, ctl.signal, (id) => { jobIdRef.current = id; });
      if (r.insufficient) setInsufficient(r);
      else { setResult(r); await loadSaved(); }
    } catch (e) {
      if (e.name !== 'AbortError') setError(e.message);
    }
    setGenerating(false);
  }

  const fmtElapsed = `${Math.floor(elapsed / 60)}:${String(elapsed % 60).padStart(2, '0')}`;

  return (
    <div className="space-y-4">
      <div className="card space-y-4">
        <h2 className="font-extrabold text-xl">✨ Cook a new test</h2>
        <p className="text-xs text-slate-500 -mt-2">From your notes or official board papers · zero repeats unless revision mode is on · no cap</p>
        {error && <p className="text-sm bg-red-50 border border-red-200 text-red-800 rounded-xl p-3">⚠ {error}</p>}
        {focusTopics.length > 0 && (
          <p className="text-sm bg-indigo-50 border border-indigo-200 text-indigo-900 rounded-xl p-3">
            🎯 Practice test from your weak topics: <strong>{focusTopics.join('; ')}</strong> (Low difficulty). Adjust anything below, then generate.
            <button className="underline ml-2" onClick={() => setFocusTopics([])}>Clear focus</button>
          </p>
        )}

        <div className="grid sm:grid-cols-2 gap-4">
          <div>
            <label className="label" htmlFor="nt-subject">Subject (board: {board})</label>
            <select id="nt-subject" className="input" value={subject} onChange={(e) => changeSubject(e.target.value)}>
              {Object.keys(SUBJECT_CHAPTERS).map((s) => <option key={s}>{s}</option>)}
            </select>
          </div>
          <div>
            <label className="label">Difficulty</label>
            <div className="flex gap-1" role="group" aria-label="Difficulty">
              {['Low', 'Medium', 'Hard'].map((d) => (
                <button key={d} onClick={() => setDifficulty(d)} className={`btn flex-1 ${difficulty === d ? 'bg-indigo-600 text-white' : 'bg-slate-100'}`}>{d}</button>
              ))}
            </div>
          </div>
          <div>
            <label className="label" htmlFor="nt-count">Number of questions: {count}</label>
            <input id="nt-count" type="range" min="1" max="50" value={count} onChange={(e) => setCount(Number(e.target.value))} className="w-full accent-fuchsia-500" />
          </div>
          <div className="sm:col-span-2">
            <span className="label">🎯 Total marks for this test: {blueprintMode ? blueprintTotal : totalMarks} marks</span>
            <div className="flex flex-wrap gap-1.5 items-center">
              {[10, 20, 30, 50, 70, 80, 100].map((m) => (
                <button key={m} onClick={() => { setTotalMarks(m); setBlueprintMode(false); }}
                  className={`badge !py-2 !px-3.5 text-sm ${!blueprintMode && totalMarks === m ? 'bg-fuchsia-600 text-white shadow-lg shadow-fuchsia-500/40' : 'bg-white/10 text-slate-200 ring-1 ring-white/15 hover:bg-white/20'}`}
                  aria-pressed={!blueprintMode && totalMarks === m}>{m}</button>
              ))}
              <input type="number" min="1" max="200" aria-label="Custom total marks"
                className="input !w-24 !py-1.5 text-center font-bold"
                value={[10, 20, 30, 50, 70, 80, 100].includes(totalMarks) && !blueprintMode ? '' : (blueprintMode ? blueprintTotal : totalMarks)}
                placeholder="Custom"
                onChange={(e) => { const v = Number(e.target.value); if (v > 0) { setTotalMarks(v); setBlueprintMode(false); } }} />
              <button onClick={() => { setBlueprintMode((v) => !v); if (!blueprintMode) setTypeCounts(suggestedBlueprint(totalMarks)); }}
                className={`badge !py-2 !px-3.5 text-sm ${blueprintMode ? 'bg-cyan-500 text-white shadow-lg shadow-cyan-500/40' : 'bg-indigo-500/25 text-indigo-200 ring-1 ring-indigo-300/40 hover:bg-indigo-500/40'}`}
                aria-pressed={blueprintMode}>🧩 Blueprint per type</button>
            </div>
            <p className="text-[11px] text-slate-500 mt-1">
              {blueprintMode
                ? `Exact split below — the paper must total ${blueprintTotal} marks across ${blueprintCount} questions.`
                : `The agent will set questions averaging ~${count ? Math.max(1, Math.round(totalMarks / count)) : 1} mark(s) each to hit ${totalMarks} total. Board guide: MCQ/AR/VS = 1 · Short = 2 · Numerical = 3 · Case/Code = 4 · Long = 5.`}
            </p>
            {blueprintMode && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-2">
                {SUBJECT_TYPES[subject].map((t) => (
                  <label key={t} className="rounded-xl bg-white/5 ring-1 ring-white/10 px-2.5 py-2">
                    <span className="block text-[11px] font-bold text-slate-300 truncate">{t} <span className="text-slate-500 font-medium">×{MARKS_PER_TYPE[t]}m</span></span>
                    <input type="number" min="0" max="40" aria-label={`${t} count`} className="input !py-1 mt-1 text-center font-bold"
                      value={typeCounts[t] ?? 0} onChange={(e) => setTypeCount(t, e.target.value)} />
                  </label>
                ))}
              </div>
            )}
          </div>
          <div>
            <label className="label" htmlFor="nt-time">Time limit (minutes)</label>
            <input id="nt-time" type="number" min="1" max="600" className="input" value={timeLimitMin} onChange={(e) => setTimeLimitMin(Number(e.target.value))} />
          </div>
        </div>

        <div>
          <span className="label">Chapters / topics (none selected = full syllabus)</span>
          <div className="flex flex-wrap gap-1.5">
            {SUBJECT_CHAPTERS[subject].map((c) => (
              <button key={c} onClick={() => toggle(chapters, setChapters, c)}
                className={`badge !py-2 !px-3 text-xs ${chapters.includes(c) ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-700'}`}>{c}</button>
            ))}
          </div>
          <div className="flex gap-2 mt-2">
            <input className="input" placeholder="Add a custom chapter/topic…" value={customChapter}
              onChange={(e) => setCustomChapter(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && customChapter.trim()) { toggle(chapters, setChapters, customChapter.trim()); setCustomChapter(''); } }} />
            <button className="btn-ghost shrink-0" onClick={() => { if (customChapter.trim()) { toggle(chapters, setChapters, customChapter.trim()); setCustomChapter(''); } }}>Add</button>
          </div>
        </div>

        <div>
          <span className="label">Question types</span>
          <div className="flex flex-wrap gap-1.5">
            {SUBJECT_TYPES[subject].map((t) => (
              <button key={t} onClick={() => toggle(types, setTypes, t)}
                className={`badge !py-2 !px-3 text-xs ${types.includes(t) ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-700'}`}>{t}</button>
            ))}
          </div>
        </div>

        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={revisionMode} onChange={(e) => setRevisionMode(e.target.checked)} className="accent-indigo-600 w-4 h-4" />
          Revision mode (allow questions repeated from my earlier tests)
        </label>

        <div className="border-t border-slate-200 pt-4">
          <span className="label">My material (optional)</span>
          <p className="text-xs text-slate-500 mb-2">Upload PDF, DOCX, TXT or images of your notes/chapters/past papers. If you select material, questions are made <strong>only from it</strong> — if it isn't enough for {count} questions, you'll be asked before anything outside is added. With no material selected, the agent mines official {board} <strong>PYQs 2019–2026 across ALL sets</strong> (plus the current syllabus/sample papers) and sets the paper by measured topic frequency.</p>
          <input ref={fileRef} type="file" multiple accept=".pdf,.docx,.txt,image/*" className="text-sm mb-2 max-w-full"
            aria-label="Upload material files" onChange={(e) => onUpload(e.target.files)} />
          {uploading && <p className="text-xs text-slate-500">Uploading…</p>}
          {materials.length > 0 && (
            <ul className="text-sm space-y-1.5 mt-1">
              {materials.map((m) => (
                <li key={m.id} className="flex items-center gap-2">
                  <input type="checkbox" id={`mat-${m.id}`} checked={selectedMaterials.includes(m.id)}
                    onChange={() => toggle(selectedMaterials, setSelectedMaterials, m.id)} className="accent-indigo-600 w-4 h-4" />
                  <label htmlFor={`mat-${m.id}`} className="flex-1 min-w-0">
                    <span className="block truncate font-medium">{m.title}</span>
                    <span className="text-xs text-slate-500">{m.hasText ? `${m.charCount.toLocaleString()} chars extracted` : 'image — sent to agent as a file'} · {m.sizeBytes ? `${Math.round(m.sizeBytes / 1024)} KB` : ''}</span>
                  </label>
                  <button className="text-red-600 text-xs shrink-0" aria-label={`Delete ${m.title}`}
                    onClick={async () => { await api.deleteMaterial(m.id).catch(() => {}); loadMaterials(subject); }}>Delete</button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {!generating ? (
          <button className="btn-primary w-full sm:w-auto text-base !py-3" disabled={blueprintMode ? blueprintCount === 0 : !types.length}
            onClick={() => generate()}>
            {selectedMaterials.length
              ? `🔥 Cook ${blueprintMode ? blueprintTotal : totalMarks}-mark test from my notes`
              : `🔥 Cook a ${blueprintMode ? blueprintTotal : totalMarks}-mark ${board} test`}
          </button>
        ) : (
          <div className="flex items-center gap-3 flex-wrap">
            <p className="text-sm text-slate-600 flex-1 min-w-[220px]">
              ⏳ {selectedMaterials.length ? 'Making questions only from your material…' : `Mining ${board} PYQs 2019–2026 (all sets) + current syllabus, then setting questions…`}
              {' '}Keep this page open. Elapsed {fmtElapsed} (the full PYQ sweep can take up to ~10 minutes).
            </p>
            <button className="btn-ghost" onClick={() => { abortRef.current?.abort(); if (jobIdRef.current) api.cancelJob(jobIdRef.current); }}>Cancel</button>
          </div>
        )}
      </div>

      {insufficient && (
        <div className="card !border-amber-300 !bg-amber-50">
          <h3 className="font-bold">Your material isn't enough for {insufficient.requested} questions</h3>
          <p className="text-sm mt-1">{insufficient.materialNote} It supports about <strong>{insufficient.available}</strong> question{insufficient.available === 1 ? '' : 's'} of the requested types. Nothing has been saved yet.</p>
          <div className="flex flex-wrap gap-2 mt-3">
            <button className="btn-primary" onClick={() => generate({ count: insufficient.available })}>Generate only {insufficient.available}</button>
            <button className="btn-ghost" onClick={() => generate({ allowOutside: true })}>Add outside questions to reach {count} (labelled “AI predicted”)</button>
          </div>
        </div>
      )}

      {result?.test && (
        <div className="card">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h3 className="font-bold text-lg">✓ Saved: {result.test.title}</h3>
              <p className="text-sm text-slate-600">{result.test.subject} · {result.test.board} · {result.questions?.length ?? result.test.questionCount} questions · {result.test.totalMarks} marks · {result.test.timeLimitMin} min · {result.test.difficulty}</p>
            </div>
            <button className="btn-primary" onClick={() => onStartTest(result.test.id)}>▶ Start test</button>
          </div>
          {(result.warnings || []).map((w, i) => <p key={i} className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-2 mt-2">⚠ {w}</p>)}
          {result.sourcesFound?.length > 0 && (
            <div className="mt-3">
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">PYQ papers &amp; official sources the agent actually opened &amp; verified ({result.sourcesFound.length})</p>
              <ul className="text-sm mt-1 space-y-1 max-h-64 overflow-y-auto pr-1">
                {result.sourcesFound.map((s, i) => (
                  <li key={i}><a className="text-indigo-600 underline break-all" href={s.url} target="_blank" rel="noreferrer">{s.title}</a> <span className="text-slate-500">({s.kind}{s.year ? `, ${s.year}` : ''}{s.setCode ? ` · Set ${s.setCode}` : ''})</span></li>
                ))}
              </ul>
            </div>
          )}
          {result.topicFrequencies?.length > 0 && (
            <p className="text-xs text-slate-600 mt-3">Topic frequency (PYQs 2019–2026, all sets): {result.topicFrequencies.map((f) => `${f.topic} — in ${f.count} of ${f.of_papers || f.of_sources} papers`).join(' · ')}</p>
          )}
          <ul className="divide-y divide-slate-100 mt-3">
            {(result.questions || []).map((q, i) => <QuestionPreview key={q.id || i} q={q} i={i} />)}
          </ul>
          <p className="text-xs text-slate-500 mt-2">Answers and step-wise marking schemes are stored securely and revealed after you submit (Phase 3/4).</p>
        </div>
      )}

      {savedTests.length > 0 && (
        <div className="card">
          <h3 className="font-semibold mb-2">My saved tests</h3>
          <ul className="text-sm divide-y divide-slate-100">
            {savedTests.map((t) => (
              <li key={t.id} className="py-2 flex items-center gap-2">
                <button className="flex-1 text-left min-w-0" onClick={async () => { const r = await api.test(t.id).catch(() => null); if (r) { setResult(r); setInsufficient(null); window.scrollTo({ top: 0, behavior: 'smooth' }); } }}>
                  <span className="font-medium block truncate">{t.title}</span>
                  <span className="text-xs text-slate-500">{t.subject} · {t.difficulty} · {t.questionCount} Q · {t.totalMarks} marks · {String(t.createdAt).slice(0, 10)}</span>
                </button>
                <button className="text-red-600 text-xs shrink-0" aria-label={`Delete ${t.title}`}
                  onClick={async () => { await api.deleteTest(t.id).catch(() => {}); loadSaved(); if (result?.test?.id === t.id) setResult(null); }}>Delete</button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

const fmtClock = (sec) => {
  const s = Math.max(0, Math.floor(sec || 0));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
};
const optionLetter = (o, i) => (/^[A-D][.)]/.test(String(o || '').trim()) ? String(o).trim()[0].toUpperCase() : 'ABCD'[i]);

function AttemptScreen({ activeAttemptId, setActiveAttemptId, onStartTest, onSubmitted }) {
  const [data, setData] = useState(null);
  const [answers, setAnswers] = useState({});
  const [saveState, setSaveState] = useState(''); // '', 'saving', 'saved HH:MM:SS'
  const [error, setError] = useState('');
  const [tests, setTests] = useState([]);
  const [history, setHistory] = useState([]);
  const [nowTick, setNowTick] = useState(Date.now());
  const timers = useRef({});
  const submittedRef = useRef(false);

  const loadLists = useCallback(async () => {
    try { setTests((await api.tests()).tests); } catch { /* ignore */ }
    try { setHistory((await api.attempts()).attempts.slice(0, 8)); } catch { /* ignore */ }
  }, []);

  const loadAttempt = useCallback(async (id) => {
    try {
      const r = await api.attempt(id);
      if (r.attempt.status !== 'in_progress') { onSubmitted(id); return; }
      setData(r); submittedRef.current = false;
      const init = {};
      for (const q of r.questions) init[q.id] = q.givenAnswer ?? '';
      setAnswers(init); setError('');
    } catch (e) { setError(e.message); }
  }, [onSubmitted]);

  useEffect(() => { loadLists(); }, [loadLists]);
  useEffect(() => { if (activeAttemptId) loadAttempt(activeAttemptId); }, [activeAttemptId, loadAttempt]);
  useEffect(() => {
    if (!data) return undefined;
    const t = setInterval(() => setNowTick(Date.now()), 500);
    return () => clearInterval(t);
  }, [data]);

  // warn before leaving with unsaved/in-progress attempt
  useEffect(() => {
    if (!data) return undefined;
    const handler = (e) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [data]);

  const startedMs = data ? Date.parse(`${String(data.attempt.startedAt).replace(' ', 'T')}Z`) : 0;
  const elapsedSec = data ? Math.max(0, Math.floor((nowTick - startedMs) / 1000)) : 0;
  const limitSec = (data?.test?.timeLimitMin || 0) * 60;
  const remaining = limitSec ? limitSec - elapsedSec : null;

  const saveOne = useCallback(async (qid, value) => {
    if (!data) return;
    setSaveState('saving');
    try {
      await api.saveAnswer(data.attempt.id, qid, value === '' ? null : value);
      setSaveState(`saved ${new Date().toLocaleTimeString()}`);
    } catch (e) { setSaveState('save failed — tap Submit to retry'); }
  }, [data]);

  function changeAnswer(qid, value) {
    setAnswers((a) => ({ ...a, [qid]: value }));
    clearTimeout(timers.current[qid]);
    timers.current[qid] = setTimeout(() => saveOne(qid, value), 600);
  }

  const submit = useCallback(async (auto = false) => {
    if (!data || submittedRef.current) return;
    submittedRef.current = true;
    const unansweredObjective = data.questions.filter((q) => q.objective && !String(answers[q.id] || '').trim()).length;
    if (!auto && unansweredObjective > 0 && !window.confirm(`${unansweredObjective} objective question(s) unanswered. Submit anyway?`)) {
      submittedRef.current = false; return;
    }
    try {
      // flush pending auto-saves first
      for (const q of data.questions) {
        clearTimeout(timers.current[q.id]);
        await api.saveAnswer(data.attempt.id, q.id, answers[q.id] ? answers[q.id] : null).catch(() => {});
      }
      const used = Math.min(elapsedSec, limitSec || elapsedSec);
      await api.submitAttempt(data.attempt.id, used);
      setActiveAttemptId(null);
      onSubmitted(data.attempt.id);
    } catch (e) { submittedRef.current = false; setError(e.message); }
  }, [data, answers, elapsedSec, limitSec, onSubmitted, setActiveAttemptId]);

  useEffect(() => {
    if (data && remaining != null && remaining <= 0 && !submittedRef.current) submit(true);
  }, [data, remaining, submit]);

  if (!data) {
    return (
      <div className="space-y-4">
        {error && <p className="card !bg-red-50 text-red-800 text-sm">{error}</p>}
        <div className="card">
          <h2 className="font-extrabold text-xl mb-1">🎯 Lock in — pick your test</h2>
          <p className="text-sm text-slate-600 mb-3">Pick a saved test. Timer and auto-save start immediately; you can leave and resume an in-progress attempt. Written questions: write on paper during the attempt — you'll photograph them in <strong>Upload Answers</strong> (Phase 4).</p>
          {tests.length === 0 && <p className="text-sm text-slate-500">No saved tests yet — create one in New Test.</p>}
          <ul className="divide-y divide-slate-100">
            {tests.map((t) => (
              <li key={t.id} className="py-2.5 flex items-center gap-2">
                <div className="flex-1 min-w-0">
                  <span className="font-medium block truncate">{t.title}</span>
                  <span className="text-xs text-slate-500">{t.subject} · {t.questionCount} questions · {t.totalMarks} marks · {t.timeLimitMin} min</span>
                </div>
                <button className="btn-primary !py-2 shrink-0" onClick={() => onStartTest(t.id)}>▶ Start</button>
              </li>
            ))}
          </ul>
        </div>
        {history.length > 0 && (
          <div className="card">
            <h3 className="font-semibold mb-2">Your attempts</h3>
            <ul className="text-sm divide-y divide-slate-100">
              {history.map((a) => (
                <li key={a.id} className="py-2 flex items-center gap-2">
                  <span className="flex-1 min-w-0">
                    <span className="block truncate">{a.testTitle}</span>
                    <span className="text-xs text-slate-500">
                      {a.status === 'submitted' ? `Score ${a.score}/${a.maxScore} objective · ${fmtClock(a.timeUsedSec)} used` : 'In progress — unfinished'}
                    </span>
                  </span>
                  {a.status === 'in_progress'
                    ? <button className="btn-ghost !py-1.5 shrink-0" onClick={() => setActiveAttemptId(a.id)}>Resume</button>
                    : <button className="btn-ghost !py-1.5 shrink-0" onClick={() => onSubmitted(a.id)}>Result</button>}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    );
  }

  const answeredCount = data.questions.filter((q) => String(answers[q.id] || '').trim()).length;
  return (
    <div className="space-y-4">
      <div className="card sticky top-[140px] z-[5] !py-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex-1 min-w-[180px]">
            <h2 className="font-bold leading-tight truncate">{data.test.title}</h2>
            <p className="text-xs text-slate-500">{answeredCount}/{data.questions.length} answered · {saveState || 'auto-save on'}</p>
          </div>
          <div className={`text-2xl font-mono font-black rounded-full px-3 py-1 ring-1 ${remaining != null && remaining < 60 ? 'text-rose-300 animate-pulse ring-rose-400/50 bg-rose-500/15' : 'text-cyan-300 ring-cyan-300/30 bg-cyan-400/10'}`} aria-label="Time remaining">
            {remaining != null ? fmtClock(remaining) : fmtClock(elapsedSec)}
          </div>
          <button className="btn-primary" onClick={() => submit(false)}>Submit &amp; check ✓</button>
        </div>
        <div className="h-2 bg-slate-100 rounded-full mt-2 overflow-hidden">
          <div className="h-full bg-indigo-500 transition-all" style={{ width: `${(answeredCount / data.questions.length) * 100}%` }} />
        </div>
      </div>
      {error && <p className="card !bg-red-50 text-red-800 text-sm">{error}</p>}

      {data.questions.map((q, i) => (
        <section key={q.id} className="card" aria-label={`Question ${i + 1}`}>
          <div className="flex flex-wrap items-center gap-1.5 mb-2">
            <span className="font-bold">Q{i + 1}.</span>
            <span className="badge bg-indigo-100 text-indigo-800">{q.type}</span>
            <span className="badge bg-slate-100 text-slate-700">{q.marks} mark{q.marks === 1 ? '' : 's'}</span>
            <span className="badge bg-slate-100 text-slate-600">{q.chapter}</span>
          </div>
          <p className="whitespace-pre-wrap mb-3">{q.text}</p>
          {q.objective ? (
            <div className="space-y-2" role="radiogroup" aria-label={`Answer for question ${i + 1}`}>
              {(q.options || []).map((o, j) => {
                const letter = optionLetter(o, j);
                const label = /^[A-D][.)]/.test(String(o).trim()) ? o : `${letter}. ${o}`;
                return (
                  <label key={j} className={`flex items-start gap-2 rounded-xl border px-3 py-2.5 cursor-pointer text-sm ${answers[q.id] === letter ? 'border-indigo-500 bg-indigo-50 font-medium' : 'border-slate-200'}`}>
                    <input type="radio" name={`q-${q.id}`} className="mt-0.5 accent-indigo-600" checked={answers[q.id] === letter}
                      onChange={() => changeAnswer(q.id, letter)} />
                    <span>{label}</span>
                  </label>
                );
              })}
            </div>
          ) : (
            <>
              <p className="text-sm bg-amber-50 border border-amber-200 text-amber-900 rounded-xl p-3 mb-2">
                ✍ Write this answer on paper now. After submitting, photograph it page by page in <strong>Upload Answers</strong> (Phase 4) for step-wise marking.
              </p>
              <label className="label" htmlFor={`notes-${q.id}`}>Rough notes (optional — not graded)</label>
              <textarea id={`notes-${q.id}`} rows="3" className="input" placeholder="Optional rough work / keywords…"
                value={answers[q.id] || ''} onChange={(e) => changeAnswer(q.id, e.target.value)} />
            </>
          )}
        </section>
      ))}
      <button className="btn-primary w-full !py-3 text-base" onClick={() => submit(false)}>Submit &amp; check ✓</button>
    </div>
  );
}

function ScoreRing({ pct }) {
  const R = 64; const C = 2 * Math.PI * R;
  const clamped = Math.max(0, Math.min(100, Number(pct) || 0));
  return (
    <div className="relative w-[168px] h-[168px] mx-auto my-3" role="img" aria-label={`Score ${clamped} percent`}>
      <svg viewBox="0 0 168 168" className="w-full h-full -rotate-90 score-ring-glow">
        <defs>
          <linearGradient id="scoreGrad" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#22d3ee" />
            <stop offset="45%" stopColor="#818cf8" />
            <stop offset="75%" stopColor="#e879f9" />
            <stop offset="100%" stopColor="#fbbf24" />
          </linearGradient>
        </defs>
        <circle cx="84" cy="84" r={R} fill="none" stroke="rgba(255,255,255,0.09)" strokeWidth="11" />
        <circle cx="84" cy="84" r={R} fill="none" stroke="url(#scoreGrad)" strokeWidth="11" strokeLinecap="round"
          strokeDasharray={C} strokeDashoffset={C * (1 - clamped / 100)} style={{ transition: 'stroke-dashoffset 0.12s linear' }} />
      </svg>
      <div className="absolute inset-0 grid place-items-center text-center">
        <div>
          <div className="text-4xl font-black leading-none" style={{ fontFamily: "'Space Grotesk', sans-serif" }}>{clamped}%</div>
          <div className="text-[10px] font-bold tracking-[0.25em] text-slate-400 mt-1">OVERALL</div>
        </div>
      </div>
    </div>
  );
}

function ResultScreen({ attemptId, setAttemptId, setActiveAttemptId, onRetake, go, setUploadAttemptId }) {
  const [data, setData] = useState(null);
  const [attempts, setAttempts] = useState([]);
  const [error, setError] = useState('');
  const [displayPct, setDisplayPct] = useState(0);

  // count-up animation for the big score
  useEffect(() => {
    const target = Number(data?.attempt?.percentage || 0);
    if (!target) { setDisplayPct(0); return undefined; }
    let raf; const t0 = performance.now();
    const tick = (t) => {
      const p = Math.min(1, (t - t0) / 900);
      setDisplayPct(Math.round(target * (1 - Math.pow(1 - p, 3)) * 10) / 10);
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [data?.attempt?.percentage]);

  useEffect(() => {
    api.attempts().then((r) => setAttempts(r.attempts)).catch(() => {});
  }, []);
  useEffect(() => {
    if (!attemptId) { if (!attempts.length) return; }
    if (!attemptId) return;
    api.attemptResult(attemptId).then(setData).catch((e) => setError(e.message));
  }, [attemptId, attempts.length]);

  if (!attemptId) {
    return (
      <div className="card">
        <h2 className="font-bold text-lg mb-2">Result</h2>
        <p className="text-sm text-slate-600 mb-3">Choose a submitted attempt to see its report.</p>
        {attempts.filter((a) => a.status === 'submitted').length === 0 && <p className="text-sm text-slate-500">No submitted attempts yet — attempt a test first.</p>}
        <ul className="divide-y divide-slate-100 text-sm">
          {attempts.filter((a) => a.status === 'submitted').map((a) => (
            <li key={a.id}><button className="w-full text-left py-2.5" onClick={() => setAttemptId(a.id)}>
              <span className="font-medium block truncate">{a.testTitle}</span>
              <span className="text-xs text-slate-500">Objective {a.score}/{a.maxScore} ({a.percentage}%) · {fmtClock(a.timeUsedSec)} · {String(a.submittedAt || '').slice(0, 10)}</span>
            </button></li>
          ))}
        </ul>
      </div>
    );
  }
  if (error) return <p className="card !bg-red-50 text-red-800 text-sm">{error}</p>;
  if (!data) return <p className="text-sm text-slate-500">Loading report…</p>;

  const { summary, test, questions } = data;
  return (
    <div className="space-y-4">
      <div className="card text-center">
        <h2 className="font-bold text-lg">{test.title}</h2>
        <ScoreRing pct={summary.gradedMax ? displayPct : 0} />
        <p className="text-xs font-bold tracking-widest text-slate-400 uppercase">{displayPct >= 90 ? '✨ aura +1000' : displayPct >= 60 ? '💪 solid effort' : '📈 comeback arc loading…'}</p>
        <p className="text-sm text-slate-600">
          Total so far: <strong>{summary.totalObtained} / {summary.gradedMax}</strong> marks graded
          (objective {summary.objectiveObtained}/{summary.objectiveMax} by code{summary.writtenObtained ? `, written ${summary.writtenObtained}/${summary.gradedWrittenMax}` : ''}) ·
          Time used {fmtClock(data.attempt.timeUsedSec)} · Answered {summary.answeredCount}/{summary.totalQuestions}
        </p>
        {summary.pendingMarks > 0 && (
          <p className="text-sm bg-amber-50 border border-amber-200 text-amber-900 rounded-xl p-3 mt-3">
            ⏳ <strong>{summary.pendingMarks} marks</strong> of written answers are not marked yet.
            Photograph them in Upload Answers for step-wise board-style marking.
            <button className="btn-ghost !py-1.5 ml-2" onClick={() => { setUploadAttemptId?.(data.attempt.id); go('upload'); }}>Go to Upload Answers</button>
          </p>
        )}
        <div className="flex flex-wrap justify-center gap-2 mt-3">
          <button className="btn-primary" onClick={() => onRetake(test.id)}>↻ Retake this test</button>
          <button className="btn-ghost" onClick={() => { setAttemptId(null); setData(null); }}>Other attempts</button>
        </div>
      </div>

      {questions.map((q, i) => (
        <section key={q.id} className="card">
          <div className="flex flex-wrap items-center gap-1.5 mb-2">
            <span className="font-bold">Q{i + 1}.</span>
            <span className="badge bg-indigo-100 text-indigo-800">{q.type}</span>
            <span className="badge bg-slate-100 text-slate-700">{q.marks} mark{q.marks === 1 ? '' : 's'}</span>
            {q.pendingWritten
              ? <span className="badge bg-amber-100 text-amber-800">Written — pending photo marking</span>
              : q.evaluation
                ? <span className="badge bg-indigo-100 text-indigo-800">Written · {q.marksObtained}/{q.maxMarks}{q.evaluation.manualMarks != null ? ` (your override; agent gave ${q.evaluation.marksGiven})` : ''}</span>
                : q.isCorrect
                  ? <span className="badge bg-emerald-100 text-emerald-800">✓ Correct · {q.marksObtained}/{q.maxMarks}</span>
                  : q.givenAnswer
                    ? <span className="badge bg-red-100 text-red-800">✗ Wrong · 0/{q.maxMarks} · {q.mistakeType || 'concept'}</span>
                    : <span className="badge bg-red-100 text-red-800">Not attempted · 0/{q.maxMarks}</span>}
            {q.evaluation?.needsReview && <span className="badge bg-rose-100 text-rose-800">Please review — low grading confidence</span>}
          </div>
          <p className="whitespace-pre-wrap text-sm">{q.text}</p>
          {!q.pendingWritten && (
            <div className="text-sm mt-2 space-y-0.5">
              <p>Your answer: <strong>{q.givenAnswer || '— (skipped)'}</strong></p>
              <p>Correct answer: <strong className="text-emerald-700">{q.answer}</strong></p>
              {q.markingScheme?.length > 0 && (
                <details className="mt-1">
                  <summary className="text-indigo-600 cursor-pointer text-xs font-medium">Marking scheme</summary>
                  <ul className="list-disc list-inside text-xs text-slate-600 mt-1 space-y-0.5">
                    {q.markingScheme.map((s, j) => <li key={j}><strong>{s.step}</strong> ({s.marks}m) — {s.description}</li>)}
                  </ul>
                </details>
              )}
            </div>
          )}
          {q.pendingWritten && (
            <div className="mt-2">
              <p className="text-xs text-slate-500">Model answer and step-wise marks will appear here after your photos are checked.{q.givenAnswer && !q.images?.length ? ` Rough notes saved: “${String(q.givenAnswer).slice(0, 120)}”` : ''}</p>
              <button className="btn-ghost !py-1.5 mt-2" onClick={() => { setUploadAttemptId?.(data.attempt.id); go('upload'); }}>⬆ Upload answer photos</button>
            </div>
          )}
          {q.evaluation && (
            <div className="mt-3 space-y-2 text-sm">
              <ul className="space-y-1">
                {(q.evaluation.stepMarks || []).map((s, j) => (
                  <li key={j} className="flex justify-between gap-2 bg-slate-50 rounded-lg px-3 py-1.5">
                    <span><strong>{s.step}</strong>{s.comment ? ` — ${s.comment}` : ''}</span>
                    <span className="font-mono shrink-0">{s.marks_awarded}/{s.marks_max}</span>
                  </li>
                ))}
              </ul>
              {!!q.evaluation.correctPoints?.length && (
                <div><p className="text-xs font-semibold text-emerald-700">WHAT'S CORRECT</p>
                  <ul className="list-disc list-inside text-emerald-900/80 text-xs mt-0.5">{q.evaluation.correctPoints.map((c, j) => <li key={j}>{c}</li>)}</ul></div>
              )}
              {!!q.evaluation.missingPoints?.length && (
                <div><p className="text-xs font-semibold text-rose-700">WHAT'S MISSING</p>
                  <ul className="list-disc list-inside text-rose-900/80 text-xs mt-0.5">{q.evaluation.missingPoints.map((c, j) => <li key={j}>{c}</li>)}</ul></div>
              )}
              {q.evaluation.mistakeType && <p className="text-xs">Mistake type: <span className="badge bg-rose-100 text-rose-800">{q.evaluation.mistakeType}</span></p>}
              <details>
                <summary className="text-indigo-600 cursor-pointer text-xs font-medium">Model answer &amp; tip</summary>
                <p className="whitespace-pre-wrap bg-emerald-50 border border-emerald-100 rounded-xl p-3 mt-1.5 text-xs">{q.evaluation.modelAnswer}</p>
                {q.evaluation.tip && <p className="text-xs mt-1.5">💡 <strong>Tip:</strong> {q.evaluation.tip}</p>}
              </details>
              {q.transcription && (
                <details>
                  <summary className="text-indigo-600 cursor-pointer text-xs font-medium">Your transcribed answer (confidence {q.evaluation.confidence != null ? Math.round(q.evaluation.confidence * 100) : '?'}%)</summary>
                  <pre className="whitespace-pre-wrap bg-slate-50 border border-slate-200 rounded-xl p-3 mt-1.5 text-xs">{q.transcription}</pre>
                </details>
              )}
              {q.images?.length > 0 && (
                <div className="flex gap-2 flex-wrap">
                  {q.images.map((im) => <img key={im.id} src={im.url} alt={`Answer page ${im.position + 1}`} className="w-20 h-20 object-cover rounded-lg border border-slate-200" />)}
                </div>
              )}
              <button className="btn-ghost !py-1.5" onClick={() => { setUploadAttemptId?.(data.attempt.id); go('upload'); }}>View / re-check photos</button>
            </div>
          )}
        </section>
      ))}
    </div>
  );
}

/** Rotate + crop an image blob on a canvas. crop = {x,y,w,h} in % of the rotated image. */
async function processImage(blob, rotation = 0, crop = { x: 0, y: 0, w: 100, h: 100 }) {
  const url = URL.createObjectURL(blob);
  const img = await new Promise((resolve, reject) => {
    const im = new Image();
    im.onload = () => resolve(im); im.onerror = reject; im.src = url;
  });
  const rad = ((rotation % 360) + 360) % 360 * Math.PI / 180;
  const swap = Math.abs(Math.round(Math.cos(rad))) === 0;
  const rw = swap ? img.naturalHeight : img.naturalWidth;
  const rh = swap ? img.naturalWidth : img.naturalHeight;
  const rotCanvas = document.createElement('canvas');
  rotCanvas.width = rw; rotCanvas.height = rh;
  const rctx = rotCanvas.getContext('2d');
  rctx.translate(rw / 2, rh / 2); rctx.rotate(rad); rctx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);
  URL.revokeObjectURL(url);
  const sx = Math.round(rw * (crop.x || 0) / 100), sy = Math.round(rh * (crop.y || 0) / 100);
  const sw = Math.max(1, Math.round(rw * (crop.w || 100) / 100)), sh = Math.max(1, Math.round(rh * (crop.h || 100) / 100));
  const out = document.createElement('canvas'); out.width = sw; out.height = sh;
  out.getContext('2d').drawImage(rotCanvas, sx, sy, sw, sh, 0, 0, sw, sh);
  return new Promise((resolve) => out.toBlob(resolve, 'image/jpeg', 0.92));
}

function CropControls({ label, rotation, setRotation, crop, setCrop }) {
  const slider = (key, val, min, max) => (
    <label className="block text-xs text-slate-600">{label}{key} {val}%
      <input type="range" min={min} max={max} value={val} className="w-full accent-indigo-600"
        onChange={(e) => {
          const v = Number(e.target.value); const next = { ...crop, [key]: v };
          if (next.x + next.w > 100) next.w = Math.max(5, 100 - next.x);
          if (next.y + next.h > 100) next.h = Math.max(5, 100 - next.y);
          setCrop(next);
        }} />
    </label>
  );
  return (
    <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 space-y-2">
      <div className="flex items-center gap-1 flex-wrap">
        <span className="text-xs font-medium text-slate-600 mr-1">Rotate:</span>
        {[0, 90, 180, 270].map((r) => (
          <button key={r} onClick={() => setRotation(r)} className={`badge !py-1 ${rotation === r ? 'bg-indigo-600 text-white' : 'bg-white border border-slate-300 text-slate-700'}`}>{r}°</button>
        ))}
      </div>
      {slider('x', crop.x, 0, 95)}{slider('y', crop.y, 0, 95)}{slider('w', crop.w, 5, 100)}{slider('h', crop.h, 5, 100)}
      <p className="text-[11px] text-slate-500">Crop is applied to the rotated photo when you upload/replace it.</p>
    </div>
  );
}

function UploadScreen({ attemptId, setAttemptId, go, setResultAttemptId }) {
  const [attempts, setAttempts] = useState([]);
  const [data, setData] = useState(null);
  const [busyQ, setBusyQ] = useState('');
  const [msgByQ, setMsgByQ] = useState({});
  const [draftsByQ, setDraftsByQ] = useState({});       // qid -> [{key,file,url,rotation,crop}]
  const [editByQ, setEditByQ] = useState({});           // qid -> {key,file,rotation,crop}
  const [transcriptDraft, setTranscriptDraft] = useState({});
  const [manualByQ, setManualByQ] = useState({});
  const [globalError, setGlobalError] = useState('');

  useEffect(() => {
    api.attempts().then((r) => {
      const submitted = r.attempts.filter((a) => a.status === 'submitted');
      setAttempts(submitted);
      if (!attemptId && submitted.length) setAttemptId(submitted[0].id);
    }).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const load = useCallback(async (id) => {
    if (!id) return;
    try {
      const r = await api.uploadPayload(id);
      setData(r);
      const td = {};
      for (const q of r.questions) td[q.id] = q.transcription || '';
      setTranscriptDraft((prev) => ({ ...td, ...Object.fromEntries(Object.entries(prev).filter(([k]) => !(k in td))) }));
      setGlobalError('');
    } catch (e) { setGlobalError(e.message); }
  }, []);

  useEffect(() => { if (attemptId) load(attemptId); }, [attemptId, load]);

  const say = (qid, text) => setMsgByQ((m) => ({ ...m, [qid]: text }));
  const run = async (qid, label, fn) => {
    setBusyQ(`${qid}:${label}`);
    try { await fn(); await load(attemptId); }
    catch (e) { say(qid, `⚠ ${e.message}`); }
    setBusyQ('');
  };

  function addFiles(qid, fileList) {
    const news = [...fileList].map((file, i) => ({
      key: `${Date.now()}-${i}-${Math.random().toString(36).slice(2)}`,
      file, url: URL.createObjectURL(file), rotation: 0, crop: { x: 0, y: 0, w: 100, h: 100 },
    }));
    if (news.length) setDraftsByQ((d) => ({ ...d, [qid]: [...(d[qid] || []), ...news] }));
  }

  async function uploadDrafts(q) {
    const drafts = draftsByQ[q.id] || [];
    if (!drafts.length) return;
    await run(q.id, 'upload', async () => {
      const blobs = [];
      for (const d of drafts) blobs.push(await processImage(d.file, d.rotation, d.crop));
      await api.uploadAnswerImages(attemptId, q.id, blobs);
      setDraftsByQ((d) => ({ ...d, [q.id]: [] }));
      say(q.id, `✓ ${blobs.length} photo(s) uploaded. Now transcribe to check the handwriting reading.`);
    });
  }

  async function startEditExisting(q, im) {
    try {
      const blob = await (await fetch(im.url)).blob();
      const file = new File([blob], 'existing.jpg', { type: blob.type || 'image/jpeg' });
      setEditByQ((e) => ({ ...e, [q.id]: { imageId: im.id, file, url: im.url, rotation: im.rotation || 0, crop: { x: 0, y: 0, w: 100, h: 100 } } }));
    } catch { say(q.id, '⚠ Could not load that photo for editing.'); }
  }

  if (!attempts.length && !data) {
    return <div className="card"><h2 className="font-bold text-lg mb-1">Upload Answers</h2>
      <p className="text-sm text-slate-600">{globalError || 'No submitted attempts yet. Attempt a test first (written answers are written on paper during the attempt), submit it, then photograph the pages here.'}</p></div>;
  }

  return (
    <div className="space-y-4">
      <div className="card">
        <h2 className="font-extrabold text-xl">📸 Upload written answers</h2>
        <p className="text-xs text-slate-500 mt-0.5">Per question: add one photo per page (camera or gallery), rotate/crop/reorder if needed, transcribe — <strong>check the transcription and fix any misread</strong> — then grade. Blurred pages are flagged and you'll be asked for a new photo; nothing is guessed.</p>
        <label className="label mt-3" htmlFor="up-attempt">Submitted attempt</label>
        <select id="up-attempt" className="input" value={attemptId || ''} onChange={(e) => setAttemptId(Number(e.target.value))}>
          {attempts.map((a) => <option key={a.id} value={a.id}>{a.testTitle} — {a.subject} · {String(a.submittedAt || '').slice(0, 10)}</option>)}
        </select>
        {data && (
          <div className="flex flex-wrap items-center gap-2 mt-2">
            <p className="text-sm text-slate-600 flex-1">{data.test.title} · {data.questions.length} written question(s)</p>
            <button className="btn-ghost !py-1.5" onClick={() => { setResultAttemptId(attemptId); go('result'); }}>View result</button>
          </div>
        )}
      </div>
      {globalError && <p className="card !bg-red-50 text-red-800 text-sm">⚠ {globalError}</p>}
      {!data && <p className="text-sm text-slate-500">Loading…</p>}

      {(data?.questions || []).map((q, qi) => {
        const drafts = draftsByQ[q.id] || [];
        const edit = editByQ[q.id];
        const savedTranscription = q.transcription || '';
        const draftText = transcriptDraft[q.id] ?? savedTranscription;
        const transcriptDirty = draftText !== savedTranscription;
        const ev = q.evaluation;
        const busy = (label) => busyQ === `${q.id}:${label}`;
        return (
          <section key={q.id} className="card space-y-3" aria-label={`Written question ${qi + 1}`}>
            <div>
              <div className="flex flex-wrap items-center gap-1.5 mb-1">
                <span className="font-bold">Q{qi + 1}.</span>
                <span className="badge bg-indigo-100 text-indigo-800">{q.type}</span>
                <span className="badge bg-slate-100 text-slate-700">{q.marks} marks</span>
                <span className="badge bg-slate-100 text-slate-600">{q.chapter} · {q.topic}</span>
                {ev && <span className="badge bg-emerald-100 text-emerald-800">{ev.effectiveMarks}/{q.marks}{ev.manualMarks != null ? ' (your override)' : ''}</span>}
                {ev?.needsReview && <span className="badge bg-rose-100 text-rose-800">Please review</span>}
              </div>
              <p className="whitespace-pre-wrap text-sm">{q.text}</p>
              {q.roughNotes && <p className="text-xs text-slate-500 mt-1">Rough notes from attempt: “{q.roughNotes.slice(0, 150)}”</p>}
            </div>
            {msgByQ[q.id] && <p className="text-sm bg-slate-50 border border-slate-200 rounded-xl p-2.5">{msgByQ[q.id]}</p>}

            {/* existing photos */}
            {q.images.length > 0 && (
              <div>
                <p className="label">Uploaded pages (in order)</p>
                <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
                  {q.images.map((im, idx) => (
                    <figure key={im.id} className="relative">
                      <img src={im.url} alt={`Answer page ${idx + 1} for question ${qi + 1}`} className={`w-full aspect-square object-cover rounded-xl border ${im.unreadable ? 'border-red-400' : 'border-slate-200'}`} />
                      <figcaption className="text-[11px] text-center text-slate-500 mt-0.5">
                        Page {idx + 1}{im.unreadable ? ' · ⚠ unreadable' : ''}
                      </figcaption>
                      <div className="flex justify-center gap-1 mt-0.5">
                        <button aria-label={`Move page ${idx + 1} earlier`} disabled={idx === 0} className="btn-ghost !px-2 !py-1 text-xs disabled:opacity-40"
                          onClick={() => run(q.id, 'order', async () => {
                            const order = q.images.map((x) => x.id); [order[idx - 1], order[idx]] = [order[idx], order[idx - 1]];
                            await api.orderAnswerImages(attemptId, q.id, order);
                          })}>↑</button>
                        <button aria-label={`Move page ${idx + 1} later`} disabled={idx === q.images.length - 1} className="btn-ghost !px-2 !py-1 text-xs disabled:opacity-40"
                          onClick={() => run(q.id, 'order', async () => {
                            const order = q.images.map((x) => x.id); [order[idx + 1], order[idx]] = [order[idx], order[idx + 1]];
                            await api.orderAnswerImages(attemptId, q.id, order);
                          })}>↓</button>
                        <button className="btn-ghost !px-2 !py-1 text-xs" onClick={() => startEditExisting(q, im)}>Rotate/crop</button>
                        <button aria-label={`Delete page ${idx + 1}`} className="btn-ghost !px-2 !py-1 text-xs !text-red-600"
                          onClick={() => run(q.id, 'delete', async () => { await api.deleteAnswerImage(attemptId, im.id); say(q.id, 'Photo deleted. Re-transcribe if pages changed.'); })}>✕</button>
                      </div>
                    </figure>
                  ))}
                </div>
                {edit && (
                  <div className="mt-2 space-y-2">
                    <img src={edit.url} alt="Photo being edited" className="max-h-56 w-auto rounded-xl border border-slate-200 mx-auto block" />
                    <CropControls label="Crop " rotation={edit.rotation} setRotation={(r) => setEditByQ((e) => ({ ...e, [q.id]: { ...e[q.id], rotation: r } }))}
                      crop={edit.crop} setCrop={(c) => setEditByQ((e) => ({ ...e, [q.id]: { ...e[q.id], crop: c } }))} />
                    <div className="flex gap-2">
                      <button className="btn-primary !py-2" disabled={busy('replace')} onClick={() => run(q.id, 'replace', async () => {
                        const blob = await processImage(edit.file, edit.rotation, edit.crop);
                        await api.replaceAnswerImage(attemptId, edit.imageId, blob, edit.rotation);
                        setEditByQ((e) => ({ ...e, [q.id]: null }));
                        say(q.id, '✓ Photo replaced. Please transcribe again.');
                      })}>{busy('replace') ? 'Replacing…' : 'Replace photo'}</button>
                      <button className="btn-ghost !py-2" onClick={() => setEditByQ((e) => ({ ...e, [q.id]: null }))}>Cancel edit</button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* add photos */}
            <div>
              <label className="label" htmlFor={`up-files-${q.id}`}>Add photos of this answer (one per page)</label>
              <input id={`up-files-${q.id}`} type="file" multiple accept="image/*" className="text-sm max-w-full"
                onChange={(e) => { addFiles(q.id, e.target.files); e.target.value = ''; }} />
              {drafts.length > 0 && (
                <div className="mt-2 space-y-2">
                  <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
                    {drafts.map((d, idx) => (
                      <figure key={d.key}>
                        <img src={d.url} alt={`New photo ${idx + 1}`} className="w-full aspect-square object-cover rounded-xl border border-slate-200" style={{ transform: `rotate(${d.rotation}deg)` }} />
                        <figcaption className="flex justify-center gap-1 mt-0.5">
                          <button className="btn-ghost !px-2 !py-1 text-xs" aria-label={`Adjust photo ${idx + 1}`}
                            onClick={() => setDraftsByQ((s) => ({ ...s, [q.id]: s[q.id].map((x) => ({ ...x, selected: x.key === d.key ? !x.selected : false })) }))}>Rotate/crop</button>
                          <button className="btn-ghost !px-2 !py-1 text-xs !text-red-600" aria-label={`Remove photo ${idx + 1}`}
                            onClick={() => setDraftsByQ((s) => ({ ...s, [q.id]: s[q.id].filter((x) => x.key !== d.key) }))}>✕</button>
                        </figcaption>
                        {d.selected && (
                          <div className="col-span-full">
                            <CropControls label="Crop " rotation={d.rotation}
                              setRotation={(r) => setDraftsByQ((s) => ({ ...s, [q.id]: s[q.id].map((x) => x.key === d.key ? { ...x, rotation: r } : x) }))}
                              crop={d.crop}
                              setCrop={(c) => setDraftsByQ((s) => ({ ...s, [q.id]: s[q.id].map((x) => x.key === d.key ? { ...x, crop: c } : x) }))} />
                          </div>
                        )}
                      </figure>
                    ))}
                  </div>
                  <button className="btn-primary !py-2" disabled={busy('upload')} onClick={() => uploadDrafts(q)}>
                    {busy('upload') ? 'Uploading…' : `⬆ Upload ${drafts.length} photo(s)`}
                  </button>
                </div>
              )}
            </div>

            {/* transcribe */}
            <div className="border-t border-slate-100 pt-3 space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <h4 className="font-semibold text-sm flex-1">1 · Transcribe handwriting</h4>
                <button className="btn-ghost !py-2" disabled={!q.images.length || busy('transcribe')}
                  onClick={() => run(q.id, 'transcribe', async () => {
                    const r = await api.transcribe(attemptId, q.id);
                    if (r.unreadable) say(q.id, `⚠ ${r.reason || 'A photo is blurred, cut off or unreadable — please upload a clearer photo. Nothing was guessed.'}`);
                    else say(q.id, `✓ Transcribed (confidence ${Math.round((r.confidence || 0) * 100)}%). Check the text below and fix any misread, then save it.`);
                  })}>{busy('transcribe') ? 'Reading…' : 'Read my handwriting ✨'}</button>
              </div>
              {(savedTranscription || draftText) && (
                <>
                  <label className="label" htmlFor={`tr-${q.id}`}>Transcription {q.transcriptionConfidence != null ? `(confidence ${Math.round(q.transcriptionConfidence * 100)}%)` : ''} — edit if misread</label>
                  <textarea id={`tr-${q.id}`} rows="5" className="input font-mono text-xs" value={draftText}
                    onChange={(e) => setTranscriptDraft((t) => ({ ...t, [q.id]: e.target.value }))} />
                  <div className="flex flex-wrap items-center gap-2">
                    <button className="btn-ghost !py-2" disabled={!transcriptDirty || busy('savetr')}
                      onClick={() => run(q.id, 'savetr', async () => {
                        await api.saveTranscription(attemptId, q.id, draftText);
                        say(q.id, '✓ Transcription confirmed and saved. Any previous grading was cleared — grade again below.');
                      })}>{busy('savetr') ? 'Saving…' : transcriptDirty ? 'Confirm corrected transcription' : 'Transcription confirmed ✓'}</button>
                    {transcriptDirty && <span className="text-xs text-amber-700">Unsaved edits — confirm before grading.</span>}
                  </div>
                </>
              )}
            </div>

            {/* grade */}
            <div className="border-t border-slate-100 pt-3 space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <h4 className="font-semibold text-sm flex-1">2 · Grade step-wise</h4>
                <button className="btn-primary !py-2" disabled={!savedTranscription || transcriptDirty || q.images.some((i) => i.unreadable) || busy('grade')}
                  onClick={() => run(q.id, 'grade', async () => {
                    const r = await api.grade(attemptId, q.id);
                    say(q.id, r.evaluation.needsReview ? '⚠ Graded with low confidence — please review below (and use your override if you disagree).' : '✓ Graded. See step marks, model answer and tip below / in Result.');
                  })}>{busy('grade') ? 'Grading…' : ev ? '↻ Re-check' : 'Grade it 🔥'}</button>
              </div>
              {!q.images.length && <p className="text-xs text-slate-500">Upload photos first.</p>}
              {q.images.length > 0 && !savedTranscription && <p className="text-xs text-slate-500">Transcribe and confirm above before grading.</p>}
              {ev && (
                <div className="space-y-2 text-sm bg-slate-50 border border-slate-200 rounded-xl p-3">
                  <p>
                    <strong>{ev.effectiveMarks} / {ev.marksMax}</strong>
                    {ev.manualMarks != null && <span> — your override <strong>{ev.manualMarks}</strong> (agent gave {ev.marksGiven}; both kept)</span>}
                    {' '}· confidence {ev.confidence != null ? Math.round(ev.confidence * 100) : '?'}%
                    {ev.needsReview && <span className="badge bg-rose-100 text-rose-800 ml-1">Please review</span>}
                    {ev.mistakeType && <span className="badge bg-rose-100 text-rose-800 ml-1">{ev.mistakeType}</span>}
                  </p>
                  <ul className="space-y-1">
                    {(ev.stepMarks || []).map((s, j) => (
                      <li key={j} className="flex justify-between gap-2 bg-white rounded-lg px-3 py-1.5 border border-slate-100">
                        <span><strong>{s.step}</strong>{s.comment ? ` — ${s.comment}` : ''}</span><span className="font-mono shrink-0">{s.marks_awarded}/{s.marks_max}</span>
                      </li>
                    ))}
                  </ul>
                  {!!ev.correctPoints?.length && <div><p className="text-xs font-semibold text-emerald-700">CORRECT</p><ul className="list-disc list-inside text-xs">{ev.correctPoints.map((c, j) => <li key={j}>{c}</li>)}</ul></div>}
                  {!!ev.missingPoints?.length && <div><p className="text-xs font-semibold text-rose-700">MISSING</p><ul className="list-disc list-inside text-xs">{ev.missingPoints.map((c, j) => <li key={j}>{c}</li>)}</ul></div>}
                  <p className="whitespace-pre-wrap text-xs bg-emerald-50 border border-emerald-100 rounded-lg p-2.5"><strong>Model answer:</strong> {ev.modelAnswer}</p>
                  {ev.tip && <p className="text-xs">💡 <strong>Tip:</strong> {ev.tip}</p>}
                  <div className="flex flex-wrap items-end gap-2 pt-1">
                    <div>
                      <label className="label" htmlFor={`manual-${q.id}`}>Your marks (override)</label>
                      <input id={`manual-${q.id}`} type="number" min="0" max={q.marks} step="0.5" className="input !w-24"
                        value={manualByQ[q.id] ?? ''} placeholder={String(ev.effectiveMarks)}
                        onChange={(e) => setManualByQ((m) => ({ ...m, [q.id]: e.target.value }))} />
                    </div>
                    <button className="btn-ghost !py-2" disabled={manualByQ[q.id] === undefined || manualByQ[q.id] === '' || busy('manual')}
                      onClick={() => run(q.id, 'manual', async () => {
                        await api.manualOverride(attemptId, q.id, Number(manualByQ[q.id]), `Manual override (agent gave ${ev.marksGiven}/${ev.marksMax})`);
                        say(q.id, '✓ Your override saved. The agent score is kept alongside it.');
                      })}>Save my marks</button>
                  </div>
                </div>
              )}
            </div>
          </section>
        );
      })}
    </div>
  );
}

function ProgressChart({ points }) {
  const usable = points.filter((p) => p.percentage != null);
  if (!usable.length) return <p className="text-sm text-slate-500">No graded attempts yet — percentages appear here after you submit a test.</p>;
  const W = 640, H = 220, P = { l: 38, r: 12, t: 14, b: 26 };
  const x = (i) => P.l + (usable.length === 1 ? (W - P.l - P.r) / 2 : (i / (usable.length - 1)) * (W - P.l - P.r));
  const y = (v) => P.t + (1 - v / 100) * (H - P.t - P.b);
  const line = usable.map((p, i) => `${x(i)},${y(p.percentage)}`).join(' ');
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label="Progress chart of percentage over time">
      {[0, 50, 100].map((g) => (
        <g key={g}>
          <line x1={P.l} x2={W - P.r} y1={y(g)} y2={y(g)} stroke="#e2e8f0" />
          <text x={P.l - 6} y={y(g) + 4} textAnchor="end" fontSize="11" fill="#64748b">{g}%</text>
        </g>
      ))}
      {usable.length > 1 && <polyline className="chart-line" pathLength={100} points={line} fill="none" stroke="#7c3aed" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />}
      {usable.map((p, i) => (
        <g key={p.attemptId}>
          <circle className="chart-dot" style={{ animationDelay: `${0.45 + i * 0.18}s` }} cx={x(i)} cy={y(p.percentage)} r="6" fill="#d946ef" stroke="white" strokeWidth="2.5">
            <title>{p.subject} · {p.difficulty} · {p.percentage}% ({p.obtained}/{p.gradedMax}) · {String(p.date || '').slice(0, 10)}</title>
          </circle>
          <text x={x(i)} y={p.percentage >= 95 ? y(p.percentage) + 18 : y(p.percentage) - 10} textAnchor="middle" fontSize="11" fontWeight="600" fill="#3730a3">{p.percentage}%</text>
          <text x={x(i)} y={H - 8} textAnchor="middle" fontSize="10" fill="#64748b">{String(p.date || '').slice(5, 10)}</text>
        </g>
      ))}
    </svg>
  );
}

function BarList({ title, rows, labelFn, valueFn, detailFn }) {
  if (!rows?.length) return null;
  const maxV = Math.max(...rows.map(valueFn), 0.0001);
  return (
    <div className="card">
      <h3 className="font-semibold mb-3">{title}</h3>
      <ul className="space-y-2">
        {rows.map((r, i) => (
          <li key={i} className="text-sm">
            <div className="flex justify-between gap-2">
              <span className="truncate font-medium">{labelFn(r)}</span>
              <span className="text-slate-500 shrink-0 text-xs">{detailFn ? detailFn(r) : ''}</span>
            </div>
            <div className="h-2.5 bg-slate-100 rounded-full overflow-hidden mt-0.5">
              <div className="h-full bg-gradient-to-r from-rose-400 to-fuchsia-500 rounded-full transition-all duration-700 ease-out" style={{ width: `${Math.max(2, (valueFn(r) / maxV) * 100)}%` }} />
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

function AnalyserScreen({ onPractice, onRetake, onViewResult }) {
  const [subject, setSubject] = useState('All');
  const [difficulty, setDifficulty] = useState('All');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [narrative, setNarrative] = useState(null);
  const [narrativeBusy, setNarrativeBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    api.analyser({ subject, difficulty, from, to })
      .then((r) => { if (alive) { setData(r); setError(''); } })
      .catch((e) => { if (alive) setError(e.message); });
    setNarrative(null);
    return () => { alive = false; };
  }, [subject, difficulty, from, to]);

  async function askNarrative() {
    setNarrativeBusy(true); setError('');
    try { const r = await api.analyserNarrative({ subject, difficulty, from, to }); setNarrative(r.analysis); }
    catch (e) { setError(e.message); }
    setNarrativeBusy(false);
  }

  function practiceFromWeak(g) {
    const base = ['MCQ', 'Very Short', 'Short'];
    const extra = g.subject === 'Computer Science' ? ['Code'] : ['Numerical', 'Case-Based'];
    const types = [...base, ...extra].filter((t) => SUBJECT_TYPES[g.subject]?.includes(t));
    onPractice({
      subject: g.subject, chapters: g.chapters, difficulty: 'Low', count: 10,
      types, topics: g.topics.map((t) => t.topic),
    });
  }

  const s = data?.summary;
  return (
    <div className="space-y-4">
      <div className="card">
        <h2 className="font-extrabold text-xl mb-3">📊 Test Analyser</h2>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <div>
            <label className="label" htmlFor="an-subject">Subject</label>
            <select id="an-subject" className="input" value={subject} onChange={(e) => setSubject(e.target.value)}>
              <option>All</option>
              {Object.keys(SUBJECT_CHAPTERS).map((x) => <option key={x}>{x}</option>)}
            </select>
          </div>
          <div>
            <label className="label" htmlFor="an-diff">Difficulty</label>
            <select id="an-diff" className="input" value={difficulty} onChange={(e) => setDifficulty(e.target.value)}>
              <option>All</option><option>Low</option><option>Medium</option><option>Hard</option>
            </select>
          </div>
          <div>
            <label className="label" htmlFor="an-from">From</label>
            <input id="an-from" type="date" className="input" value={from} onChange={(e) => setFrom(e.target.value)} />
          </div>
          <div>
            <label className="label" htmlFor="an-to">To</label>
            <input id="an-to" type="date" className="input" value={to} onChange={(e) => setTo(e.target.value)} />
          </div>
        </div>
        {(from || to || subject !== 'All' || difficulty !== 'All') && (
          <button className="btn-ghost !py-1.5 mt-3" onClick={() => { setSubject('All'); setDifficulty('All'); setFrom(''); setTo(''); }}>Clear filters</button>
        )}
      </div>
      {error && <p className="card !bg-red-50 text-red-800 text-sm">⚠ {error}</p>}
      {!data && !error && <p className="text-sm text-slate-500">Loading analyser…</p>}

      {data && !s.testsTaken && (
        <div className="card text-center py-8">
          <div className="text-3xl mb-2">📊</div>
          <p className="font-medium">No submitted tests match these filters.</p>
          <p className="text-sm text-slate-500 mt-1">Attempt a test (and grade any written answers) and your progress, weak topics and mistake patterns will appear here.</p>
        </div>
      )}

      {data && s.testsTaken > 0 && (
        <>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            {[
              ['Tests taken', s.testsTaken],
              ['Overall (graded)', s.overallPercentage != null ? `${s.overallPercentage}%` : '—'],
              ['Marks', `${s.marksObtained}/${s.gradedMax}`],
              ['Avg time', s.avgTimeUsedSec != null ? fmtClock(s.avgTimeUsedSec) : '—'],
              ['Weak topics', s.weakTopicCount],
            ].map(([k, v]) => (
              <div key={k} className="card stat-tile !p-3 pt-4 text-center">
                <div className="text-xl font-bold">{v}</div>
                <div className="text-[11px] uppercase tracking-wide text-slate-500">{k}</div>
              </div>
            ))}
          </div>

          <div className="px-1">
            <div className="flex justify-between items-baseline mb-1.5">
              <span className="text-xs font-black tracking-widest uppercase text-slate-400">✨ Aura meter</span>
              <span className="text-sm font-extrabold">{s.overallPercentage ?? '—'}% <span className="text-slate-500 font-medium text-xs">overall accuracy</span></span>
            </div>
            <div className="aura-track" role="progressbar" aria-valuenow={s.overallPercentage ?? 0} aria-valuemin="0" aria-valuemax="100" aria-label="Overall accuracy">
              <div className="aura-fill" style={{ width: `${s.overallPercentage || 0}%` }} />
            </div>
          </div>

          <div className="card">
            <h3 className="font-bold mb-2">📈 Progress across tests</h3>
            <ProgressChart points={data.progress} />
            <p className="text-xs text-slate-500 mt-1">Percentage of graded marks per submitted test, in date order. {data.history.some((h) => h.pendingMarks > 0) ? 'Tests with pending written marking use graded marks only.' : ''}</p>
          </div>

          {data.weakBySubject?.length > 0 && (
            <div className="card !border-rose-200">
              <h3 className="font-semibold mb-2">🎯 Weak topics — where marks are being lost</h3>
              <div className="flex flex-wrap gap-2 mb-3">
                {data.weakBySubject.map((g) => (
                  <button key={g.subject} className="btn-primary" onClick={() => practiceFromWeak(g)}>
                    ✨ Fix my weak topics · {g.subject}
                  </button>
                ))}
              </div>
              <ul className="divide-y divide-slate-100 text-sm">
                {data.weakTopics.map((w, i) => (
                  <li key={i} className="py-2 flex items-center gap-2 flex-wrap">
                    <span className={`badge ${w.accuracy < 50 ? 'bg-red-100 text-red-800' : 'bg-amber-100 text-amber-800'}`}>{w.accuracy}%</span>
                    <span className="flex-1 min-w-[180px]">
                      <span className="font-medium">{w.topic}</span>
                      <span className="block text-xs text-slate-500">{w.subject} · {w.chapter} · {w.obtained}/{w.max} marks · {w.questionCount} question(s) graded</span>
                    </span>
                    <span className="text-xs text-rose-600 font-medium">lost {w.lost}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="grid sm:grid-cols-2 gap-4">
            <BarList title="Marks lost by subject" rows={data.lostBy.subject}
              labelFn={(r) => r.subject} valueFn={(r) => r.lost}
              detailFn={(r) => `${r.obtained}/${r.max} · ${r.accuracy}%`} />
            <BarList title="Marks lost by question type" rows={data.lostBy.type}
              labelFn={(r) => r.type} valueFn={(r) => r.lost}
              detailFn={(r) => `${r.obtained}/${r.max} · ${r.accuracy}%`} />
            <BarList title="Mistake types (marks lost)" rows={data.mistakes}
              labelFn={(r) => r.type} valueFn={(r) => r.marksLost}
              detailFn={(r) => `${r.count} question(s)`} />
            <BarList title="Marks lost by chapter (top)" rows={data.lostBy.chapter.slice(0, 8)}
              labelFn={(r) => `${r.subject} — ${r.chapter}`} valueFn={(r) => r.lost}
              detailFn={(r) => `${r.obtained}/${r.max} · ${r.accuracy}%`} />
          </div>

          <div className="card">
            <div className="flex flex-wrap items-center gap-2 mb-2">
              <h3 className="font-semibold flex-1">AI summary of my performance</h3>
              <button className="btn-ghost !py-2" disabled={narrativeBusy} onClick={askNarrative}>
                {narrativeBusy ? 'Analysing…' : '✨ Generate AI summary'}
              </button>
            </div>
            {narrative ? (
              <div className="text-sm space-y-2">
                <p>{narrative.summary}</p>
                {!!narrative.strengths?.length && <div><p className="text-xs font-semibold text-emerald-700">STRENGTHS</p><ul className="list-disc list-inside">{narrative.strengths.map((x, i) => <li key={i}>{x}</li>)}</ul></div>}
                {!!narrative.risks?.length && <div><p className="text-xs font-semibold text-rose-700">RISKS</p><ul className="list-disc list-inside">{narrative.risks.map((x, i) => <li key={i}>{x}</li>)}</ul></div>}
                {!!narrative.next_steps?.length && <div><p className="text-xs font-semibold text-indigo-700">NEXT STEPS</p><ul className="list-disc list-inside">{narrative.next_steps.map((x, i) => <li key={i}>{x}</li>)}</ul></div>}
              </div>
            ) : <p className="text-xs text-slate-500">Optional: the agent reads only the computed statistics above (never raw answer photos here) and comments on them.</p>}
          </div>

          <div className="card">
            <h3 className="font-semibold mb-2">History</h3>
            <ul className="divide-y divide-slate-100 text-sm">
              {data.history.map((h) => (
                <li key={h.attemptId} className="py-2.5 flex items-center gap-2 flex-wrap">
                  <span className="flex-1 min-w-[200px]">
                    <span className="font-medium block truncate">{h.testTitle}</span>
                    <span className="text-xs text-slate-500">
                      {h.subject} · {h.difficulty} · {String(h.submittedAt || '').slice(0, 10)} · {fmtClock(h.timeUsedSec)} used of {h.timeLimitMin} min
                      {h.pendingMarks > 0 ? ` · ${h.pendingMarks} marks pending photo marking` : ''}
                    </span>
                  </span>
                  <span className={`badge ${h.percentage >= 75 ? 'bg-emerald-100 text-emerald-800' : h.percentage >= 40 ? 'bg-amber-100 text-amber-800' : 'bg-red-100 text-red-800'}`}>
                    {h.percentage != null ? `${h.percentage}% (${h.obtained}/${h.gradedMax})` : '—'}
                  </span>
                  <button className="btn-ghost !py-1.5" onClick={() => onViewResult(h.attemptId)}>Result</button>
                  <button className="btn-primary !py-1.5" onClick={() => onRetake(h.testId)}>↻ Retake</button>
                </li>
              ))}
            </ul>
          </div>
        </>
      )}
    </div>
  );
}

function Placeholder({ title, phase }) {
  return (
    <div className="card text-center py-10">
      <div className="text-3xl mb-2">🚧</div>
      <h2 className="font-bold">{title}</h2>
      <p className="text-sm text-slate-600 mt-1">Arrives in Phase {phase}. Test creation (Phase 2) is live in New Test — check Home &amp; Settings too.</p>
    </div>
  );
}
