import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import {
  checks, decisions, fieldLabels, filters, maxText, parseEditingPoint, sameSnapshot,
  type Conflict, type Field, type Snapshot, type TextField,
} from './model.ts';
import { createWorkspaceController, handoffLink, recentReviews, viewerLink, workspacePath } from './workspace.ts';
import { createCheckpoint } from './checkpoint.ts';
import { HandoffPanel } from './HandoffPanel.tsx';
import { HistoryPanel } from './HistoryPanel.tsx';
import { RecoveryPanel, remainingEstimate } from './RecoveryPanel.tsx';
import './styles.css';

const controller = createWorkspaceController();
const stepNames = { Scope: 'Review details', Checklist: 'Website checks', 'Sign-off': 'Finish review' };
const resultNames = { Pending: 'To do', Passed: 'Works', Failed: 'Needs fixing' };
const decisionNames = { Undecided: 'Still deciding', 'Ready to release': 'Yes, ready', 'Needs fixes': 'Fix issues first' };

function Brand() {
  return <a className="brand" href="/" aria-label="DraftLatch home">
    <span className="brand-mark" aria-hidden="true">✓</span>
    DraftLatch
  </a>;
}

function Contributor() {
  return <span className="contributor">Contributor · <a href="https://github.com/CodeeSAI" rel="noreferrer">R SAI GANESH</a></span>;
}

function ThemeToggle() {
  const preference = '(prefers-color-scheme: dark)';
  const isDark = () => {
    const saved = document.documentElement.dataset.theme;
    return saved ? saved === 'dark' : window.matchMedia(preference).matches;
  };
  const [dark, setDark] = useState(isDark);
  useEffect(() => {
    const system = window.matchMedia(preference);
    const followSystem = () => setDark(isDark());
    system.addEventListener('change', followSystem);
    return () => system.removeEventListener('change', followSystem);
  }, []);
  useEffect(() => {
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? '#131914' : '#eff0ed');
  }, [dark]);
  return <button type="button" className="theme-toggle" aria-label="Dark mode" aria-pressed={dark} onClick={() => {
    const mode = dark ? 'light' : 'dark';
    document.documentElement.dataset.theme = mode;
    try { localStorage.setItem('draftlatch-theme', mode); } catch {}
    setDark(!dark);
  }}>
    <span aria-hidden="true">{dark ? '☀' : '☾'}</span> Dark mode
  </button>;
}

function Landing({ error, loading }: { error: string; loading: boolean }) {
  const [reviews, setReviews] = useState<Awaited<ReturnType<typeof recentReviews>>>([]);
  useEffect(() => {
    let active = true;
    void recentReviews().then(items => {
      if (active) setReviews(items);
    }, () => {});
    return () => { active = false; };
  }, []);
  return <div className="landing">
    <header className="landing-header"><div className="brand-controls"><Brand /><ThemeToggle /></div><Contributor /></header>
    <main className="landing-content">
      <div className="hero-copy">
        <h1>Is your website<br className="hero-break" /> ready to share?</h1>
        <p className="intro">Check a few things, note what needs fixing, and pick up where you left off. Your work saves as you go.</p>
        <button className="primary" disabled={loading} onClick={() => void controller.create()}>
          {loading ? 'Opening review…' : 'Start a sample review'}
        </button>
        <p className="sample-note">Try it with an example online shop.</p>
        <a className="judge-guide" href="https://github.com/CodeeSAI/SNH-StateSync#try-the-judge-flow" rel="noreferrer">Judge walkthrough</a>
        {error && <p className="error" role="alert">{error}</p>}
        {reviews.length > 0 && <section className="device-reviews">
          <h2>Reviews on this device</h2>
          <ul>{reviews.map(review => <li key={workspacePath(review.id, review.role)}>
            <a href={workspacePath(review.id, review.role)}><strong>{review.title || 'Untitled review'}</strong><span>{review.role === 'viewer' ? 'View only' : stepNames[review.step]}</span></a>
          </li>)}</ul>
        </section>}
      </div>
      <aside className="landing-preview" aria-label="Example release review">
        <div className="preview-top"><span>Sample checklist</span><span className="pill passed">2 of 4 checked</span></div>
        <h2>Online shop</h2><div className="preview-progress" aria-hidden="true"><span /></div>
        <div className="preview-row"><span>Sign in</span><span className="pill passed">Works</span></div>
        <div className="preview-row"><span>Place a test order</span><span className="pill failed">Needs fixing</span></div>
        <div className="preview-row"><span>Use the site on a phone</span><span className="pill">To do</span></div>
        <div className="preview-foot"><strong>Pick up here</strong><span>Use the site on a phone</span></div>
        <div className="device-trail"><span>Made on laptop</span><span aria-hidden="true">→</span><span>Ready to resume on phone</span></div>
      </aside>
    </main>
  </div>;
}

function ConflictPanel({ conflicts }: { conflicts: Conflict[] }) {
  const [choices, setChoices] = useState<Partial<Record<Field, string>>>({});
  return <section className="conflict-panel" aria-labelledby="conflict-title">
    <h2 id="conflict-title">Which edit should we keep?</h2>
    <p>The same item changed in two places. Choose the one you want to keep. Your other changes are already together.</p>
    {conflicts.map(conflict => <fieldset key={conflict.field}>
      <legend>{fieldLabels[conflict.field]}</legend>
      <div className="conflict-options">
        {[{ label: 'This device', value: conflict.local },
          { label: conflict.source === 'handoff' ? 'From the transfer' : 'Saved online', value: conflict.remote }].map(option =>
          <label key={option.label} className="conflict-option">
            <input type="radio" name={conflict.field} checked={choices[conflict.field] === option.value}
              onChange={() => setChoices(previous => ({ ...previous, [conflict.field]: option.value }))} />
            <span><strong>{option.label}</strong><span>{option.value || 'Empty'}</span></span>
          </label>,
        )}
      </div>
    </fieldset>)}
    <button className="primary" disabled={conflicts.some(item => choices[item.field] === undefined)}
      onClick={() => controller.resolve(choices)}>Save my choices</button>
  </section>;
}

function DraftText({ draft, field, rows = 3, placeholder }: {
  draft: Snapshot; field: TextField; rows?: number; placeholder?: string;
}) {
  const editor = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const point = parseEditingPoint(draft.editingPoint);
    const element = editor.current;
    if (element && point?.field === field && document.activeElement !== element) {
      element.setSelectionRange(point.start, point.end);
    }
  }, [draft.editingPoint, draft[field], field]);
  const position = (element: HTMLTextAreaElement) =>
    `${field}:${element.selectionStart}:${element.selectionEnd}`;
  return <textarea ref={editor} rows={rows} value={draft[field]} maxLength={maxText} placeholder={placeholder}
    data-edit-field={field}
    onSelect={event => controller.edit({ editingPoint: position(event.currentTarget) })}
    onChange={event => controller.edit({
      [field]: event.currentTarget.value, editingPoint: position(event.currentTarget),
      ...(field === 'signoff' ? { decisionState: 'Draft' as const } : {}),
    })} />;
}

function Scope({ draft }: { draft: Snapshot }) {
  return <section className="content-panel">
    <h2>Review details</h2>
    <label>Review name<input value={draft.title} maxLength={maxText} onChange={event => controller.edit({ title: event.target.value })} /></label>
    <label>What are you checking? <small>Optional</small><DraftText draft={draft} field="scope" rows={4} /></label>
    <button className="primary" onClick={() => controller.edit({ step: 'Checklist' })}>Back to checks</button>
  </section>;
}

function Checklist({ draft }: { draft: Snapshot }) {
  const visible = checks.filter(check => draft.filter === 'All' || draft[`${check.id}Status`] === draft.filter);
  const active = checks.find(check => check.id === draft.selected)!;
  const statusField = `${active.id}Status` as const;
  const noteField = `${active.id}Note` as const;
  const next = checks[checks.findIndex(check => check.id === active.id) + 1];
  const heading = useRef<HTMLHeadingElement>(null);
  const focusNext = useRef(false);
  useEffect(() => {
    if (focusNext.current) {
      focusNext.current = false;
      heading.current?.focus();
    }
  }, [active.id]);
  function select(check: typeof checks[number]) {
    if (check.id !== active.id) {
      focusNext.current = true;
      controller.edit({ selected: check.id });
    }
  }
  return <div className="checklist-grid">
    <section className="content-panel check-detail" aria-labelledby="check-title">
      <p className="check-position">Check {checks.findIndex(check => check.id === active.id) + 1} of {checks.length}</p>
      <h2 id="check-title" tabIndex={-1} ref={heading}>{active.name}</h2>
      <p>{active.detail}</p>
      <fieldset className="result-options">
        <legend>How did it go?</legend>
        {(['Passed', 'Failed', 'Pending'] as const).map(status => <label key={status} className={status.toLowerCase()}>
          <input type="radio" name="check-result" checked={draft[statusField] === status}
            onChange={() => controller.edit({ [statusField]: status })} />
          <span>{resultNames[status]}</span>
        </label>)}
      </fieldset>
      <label>What did you notice? <small>Optional</small><DraftText draft={draft} field={noteField}
        placeholder="For example, the button didn’t work on my phone." /></label>
      <button className="primary" onClick={() => next ? select(next) : controller.edit({ step: 'Sign-off' })}>
        {next ? 'Next check' : 'See review summary'}
      </button>
    </section>
    <section className="content-panel">
      <div className="panel-heading"><h2>All checks</h2>
        <select aria-label="Filter checks" value={draft.filter} onChange={event =>
          controller.edit({ filter: event.target.value as Snapshot['filter'] })}>
          {filters.map(filter => <option key={filter} value={filter}>{filter === 'All' ? 'Show all' : resultNames[filter]}</option>)}
        </select>
      </div>
      <div className="check-list">
        {visible.length === 0 && <p>No checks match this filter.</p>}
        {visible.map(check => <button key={check.id} type="button" aria-pressed={draft.selected === check.id}
          onClick={() => select(check)}>
          <span>{check.name}</span>
          <span className={`pill ${draft[`${check.id}Status`].toLowerCase()}`}>{resultNames[draft[`${check.id}Status`]]}</span>
        </button>)}
      </div>
    </section>
  </div>;
}

function Signoff({ draft }: { draft: Snapshot }) {
  const open = checks.filter(check => draft[`${check.id}Status`] !== 'Passed');
  const estimate = remainingEstimate(draft);
  return <section className="content-panel">
    <h2>Is the website ready to share?</h2>
    <p>{open.length ? `${open.length} of ${checks.length} checks are still to do or need fixing.` : 'Everything on the checklist works.'}</p>
    {open.length > 0 && <ul className="open-checks">{open.map(check => <li key={check.id}>
      <button className="text-button" onClick={() => controller.edit({ step: 'Checklist', selected: check.id, filter: 'All' })}>
        {check.name}
      </button><span className={`pill ${draft[`${check.id}Status`].toLowerCase()}`}>{resultNames[draft[`${check.id}Status`]]}</span>
    </li>)}</ul>}
    <div className="estimate-card">
      <label>Minutes per remaining check<input type="number" inputMode="numeric" min="0" max="999" step="1"
        value={draft.minutesPerCheck} onChange={event => {
          if (/^\d{0,3}$/.test(event.currentTarget.value)) controller.edit({ minutesPerCheck: event.currentTarget.value });
        }} /></label>
      <p>{estimate === undefined ? 'Enter an estimate to see the total.' : `Estimated time left: ${estimate} min`}</p>
    </div>
    <fieldset className="result-options">
      <legend>Your decision</legend>
      {decisions.map(decision => <label key={decision}>
        <input type="radio" name="review-decision" checked={draft.decision === decision}
          onChange={() => controller.edit({ decision, decisionState: 'Draft' })} /><span>{decisionNames[decision]}</span>
      </label>)}
    </fieldset>
    <label>Final note <small>Optional</small><DraftText draft={draft} field="signoff" /></label>
    {draft.decision !== 'Undecided' && <div className="decision-actions">
      <span className={`pill ${draft.decisionState === 'Recorded' ? 'passed' : 'waiting'}`}>
        {draft.decisionState === 'Recorded' ? 'Decision recorded' : 'Decision still in draft'}
      </span>
      {draft.decisionState !== 'Recorded' && <button className="primary"
        onClick={() => controller.edit({ decisionState: 'Recorded' })}>Record decision</button>}
    </div>}
  </section>;
}

function App() {
  const view = useSyncExternalStore(controller.subscribe, controller.get);
  const [tool, setTool] = useState<'handoff' | 'history' | 'proof'>();
  const [announcement, setAnnouncement] = useState('');
  const workspace = view.workspace;
  if (!workspace) return <Landing error={view.error} loading={view.loading} />;
  const { draft, base, conflicts } = workspace;
  const canEdit = workspace.role !== 'viewer';
  const inSync = !workspace.pending && sameSnapshot(draft, base.snapshot);
  const status = !canEdit ? 'View only' : view.readOnly ? 'Viewing only in this tab'
    : conflicts.length ? 'Choose an edit to keep'
    : !view.saved ? 'Saving on this device…'
    : view.syncing ? 'Saving online…'
    : !view.online || !inSync || view.error ? 'Saved on this device'
    : 'Saved online';
  const complete = checks.filter(check => draft[`${check.id}Status`] !== 'Pending').length;
  const blocksEditing = !canEdit || view.readOnly || Boolean(conflicts.length);
  const showHandoff = tool === 'handoff';
  const showHistory = tool === 'history';
  const showProof = tool === 'proof';

  function jumpToEdit() {
    const point = parseEditingPoint(draft.editingPoint);
    if (!point || blocksEditing) return;
    const item = checks.find(check => `${check.id}Note` === point.field);
    controller.edit(item ? { step: 'Checklist', selected: item.id }
      : { step: point.field === 'scope' ? 'Scope' : 'Sign-off' });
    requestAnimationFrame(() => {
      const field = document.querySelector<HTMLTextAreaElement>(`[data-edit-field="${point.field}"]`);
      field?.focus();
      field?.setSelectionRange(point.start, point.end);
    });
  }
  return <div className="app-shell">
    <header className="app-header">
      <div className="brand-controls"><Brand /><ThemeToggle /></div>
      <div className="action-row">
        <span className={`pill sync-status ${!view.readOnly && view.online && inSync && !view.error ? 'passed' : 'waiting'}`} role="status">
          <span className="status-dot" />{status}
        </span>
        <button className="primary" aria-expanded={showHandoff}
          onClick={() => setTool(showHandoff ? undefined : 'handoff')}>Use another device</button>
        <button className="secondary" aria-expanded={showProof}
          onClick={() => setTool(showProof ? undefined : 'proof')}>Recovery proof</button>
        <details className="more-actions">
          <summary>More</summary>
          <div>
            <button disabled={blocksEditing} onClick={event => {
              event.currentTarget.closest('details')?.removeAttribute('open');
              setTool(undefined);
              controller.edit({ step: 'Scope' });
            }}>Review details</button>
            <button aria-expanded={showHistory} onClick={event => {
              event.currentTarget.closest('details')?.removeAttribute('open');
              setTool(showHistory ? undefined : 'history');
            }}>Past saves</button>
            <button disabled={!view.online || view.syncing || view.readOnly || Boolean(conflicts.length)} onClick={event => {
              event.currentTarget.closest('details')?.removeAttribute('open');
              void controller.sync();
            }}>Check for updates</button>
          </div>
        </details>
      </div>
    </header>
    <main className="app-content">
      {view.error && <p className="error" role="alert">{view.error}</p>}
      {announcement && <p className="notice" aria-live="polite">{announcement}</p>}
      {!canEdit && <p className="notice">This link lets you see the saved review. Ask the person who shared it for an edit link to make changes.</p>}
      {view.readOnly && <div className="notice tab-notice">
        <span>This review is open in another tab. Close the other tab to edit here.</span>
        <button className="secondary" onClick={() => void controller.editInThisTab()}>Edit in this tab</button>
      </div>}
      <div className="review-header">
        <div><h1>{draft.title || 'Untitled review'}</h1></div>
        <div className="progress-group">
          <span>{complete} of {checks.length} checked</span>
          <progress aria-label="Checks completed" max={checks.length} value={complete} />
        </div>
      </div>
      {showHandoff && <HandoffPanel link={handoffLink(workspace)}
        editKey={canEdit ? workspace.token : undefined}
        makeViewLink={canEdit ? replace => viewerLink(workspace, replace) : undefined}
        checkpoint={createCheckpoint(workspace.id, base, draft)} canImport={!blocksEditing && !view.syncing}
        onImport={async checkpoint => {
          await controller.importCheckpoint(checkpoint);
          setTool(undefined);
          setAnnouncement('Review opened on this device.');
        }} />}
      {showHistory && <HistoryPanel workspace={workspace} enabled={!blocksEditing && !view.syncing} onRestore={snapshot => {
        controller.edit(snapshot);
        setTool(undefined);
        setAnnouncement('Earlier save opened. Your review will save automatically.');
      }} />}
      {showProof && <RecoveryPanel draft={draft} base={base} saved={view.saved} online={view.online}
        role={workspace.role} source={view.recovery} onJump={jumpToEdit} canJump={!blocksEditing} conflictCount={conflicts.length} />}
      <div className="workspace-layout">
        <nav className="step-nav" aria-label="Review steps">
          {(['Checklist', 'Sign-off'] as const).map(step => <button key={step} type="button"
            aria-current={draft.step === step ? 'step' : undefined}
            disabled={blocksEditing} onClick={() => controller.edit({ step })}>{stepNames[step]}</button>)}
        </nav>
        <fieldset className="editor-content" disabled={view.readOnly || !canEdit} aria-label="Review editor">
          {conflicts.length ? <ConflictPanel conflicts={conflicts} />
            : draft.step === 'Scope' ? <Scope draft={draft} />
            : draft.step === 'Checklist' ? <Checklist draft={draft} />
            : <Signoff draft={draft} />}
        </fieldset>
      </div>
      <footer className="app-footer">
        <span>{view.online ? 'Changes save automatically.' : 'You’re offline. Keep working on this device.'}</span>
        <Contributor />
      </footer>
    </main>
  </div>;
}

createRoot(document.getElementById('root')!).render(<App />);
void controller.initialize();

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  void navigator.serviceWorker.register('/sw.js').catch(error => console.warn('Offline app cache could not start.', error));
}
