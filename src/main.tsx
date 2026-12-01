import { useState, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import {
  checks, decisions, fieldLabels, filters, maxText, sameSnapshot, statuses, steps,
  type Conflict, type Field, type Snapshot,
} from './model.ts';
import { createWorkspaceController, handoffLink } from './workspace.ts';
import './styles.css';

const controller = createWorkspaceController();

function Brand() {
  return <a className="brand" href="/" aria-label="ResumePoint home">
    <span className="brand-mark" aria-hidden="true">↻</span>
    ResumePoint<span className="brand-period">.</span>
  </a>;
}

function Landing({ error, loading }: { error: string; loading: boolean }) {
  return <div className="landing">
    <header className="landing-header"><Brand /><span>SNH’26 · StateSync Web</span></header>
    <main className="landing-content">
      <div>
        <p className="eyebrow">Release readiness workspace</p>
        <h1>Pick up where<br />you left off.</h1>
        <p className="intro">Review a release, save your progress offline, and resume on another device at the exact check you were working on.</p>
        <button className="primary" disabled={loading} onClick={() => void controller.create()}>
          {loading ? 'Opening workspace…' : 'Create demo workspace'}
        </button>
        {error && <p className="error" role="alert">{error}</p>}
      </div>
      <aside className="landing-preview" aria-label="Example release review">
        <div className="preview-top"><span className="status-dot" /> Example review</div>
        <h2>Storefront release</h2>
        <div className="preview-row"><span>Login and session</span><span className="pill passed">Passed</span></div>
        <div className="preview-row"><span>Checkout and payment</span><span className="pill failed">Failed</span></div>
        <div className="preview-row"><span>Mobile layout</span><span className="pill">Pending</span></div>
        <div className="preview-foot">Resume at Checklist · Checkout and payment</div>
      </aside>
    </main>
  </div>;
}

function ConflictPanel({ conflicts }: { conflicts: Conflict[] }) {
  const [choices, setChoices] = useState<Partial<Record<Field, string>>>({});
  return <section className="conflict-panel" aria-labelledby="conflict-title">
    <p className="eyebrow">Sync paused</p>
    <h2 id="conflict-title">Resolve conflicting edits</h2>
    <p>Choose the version to keep for each field. Edits to other fields are already combined.</p>
    {conflicts.map(conflict => <fieldset key={conflict.field}>
      <legend>{fieldLabels[conflict.field]}</legend>
      <div className="conflict-options">
        {[{ label: 'This device', value: conflict.local }, { label: 'Synced version', value: conflict.remote }].map(option =>
          <label key={option.label} className="conflict-option">
            <input type="radio" name={conflict.field} checked={choices[conflict.field] === option.value}
              onChange={() => setChoices(previous => ({ ...previous, [conflict.field]: option.value }))} />
            <span><strong>{option.label}</strong><span>{option.value || 'Empty'}</span></span>
          </label>,
        )}
      </div>
    </fieldset>)}
    <button className="primary" disabled={conflicts.some(item => choices[item.field] === undefined)}
      onClick={() => controller.resolve(choices)}>Save resolution</button>
  </section>;
}

function Scope({ draft }: { draft: Snapshot }) {
  return <section className="content-panel">
    <h2>Release scope</h2>
    <p>Describe what this release changes and where to focus the review.</p>
    <label>Release name<input value={draft.title} maxLength={maxText} onChange={event => controller.edit({ title: event.target.value })} /></label>
    <label>What is changing?<textarea rows={5} value={draft.scope} maxLength={maxText}
      onChange={event => controller.edit({ scope: event.target.value })} /></label>
    <button className="primary" onClick={() => controller.edit({ step: 'Checklist' })}>Open checklist</button>
  </section>;
}

function Checklist({ draft }: { draft: Snapshot }) {
  const visible = checks.filter(check => draft.filter === 'All' || draft[`${check.id}Status`] === draft.filter);
  const active = checks.find(check => check.id === draft.selected)!;
  const statusField = `${active.id}Status` as const;
  const noteField = `${active.id}Note` as const;
  return <div className="checklist-grid">
    <section className="content-panel">
      <div className="panel-heading"><h2>Checks</h2>
        <select aria-label="Filter checks" value={draft.filter} onChange={event =>
          controller.edit({ filter: event.target.value as Snapshot['filter'] })}>
          {filters.map(filter => <option key={filter}>{filter}</option>)}
        </select>
      </div>
      <div className="check-list">
        {visible.length === 0 && <p>No checks match this filter.</p>}
        {visible.map(check => <button key={check.id} type="button" aria-pressed={draft.selected === check.id}
          onClick={() => controller.edit({ selected: check.id })}>
          <span>{check.name}</span>
          <span className={`pill ${draft[`${check.id}Status`].toLowerCase()}`}>{draft[`${check.id}Status`]}</span>
        </button>)}
      </div>
    </section>
    <section className="content-panel check-detail">
      <h2>{active.name}</h2>
      <p>{active.detail}</p>
      <label>Result<select value={draft[statusField]} onChange={event =>
        controller.edit({ [statusField]: event.target.value as Snapshot[typeof statusField] })}>
        {statuses.map(status => <option key={status}>{status}</option>)}
      </select></label>
      <label>Draft note<textarea rows={5} value={draft[noteField]} maxLength={maxText}
        placeholder="Record what you found…"
        onChange={event => controller.edit({ [noteField]: event.target.value })} /></label>
    </section>
  </div>;
}

function Signoff({ draft }: { draft: Snapshot }) {
  const open = checks.filter(check => draft[`${check.id}Status`] !== 'Passed');
  return <section className="content-panel">
    <h2>Release decision</h2>
    <p>{open.length ? `${open.length} check${open.length === 1 ? '' : 's'} still need attention.` : 'All checks passed.'}</p>
    {open.length > 0 && <ul className="open-checks">{open.map(check => <li key={check.id}>
      <button className="text-button" onClick={() => controller.edit({ step: 'Checklist', selected: check.id, filter: 'All' })}>
        {check.name}
      </button><span className={`pill ${draft[`${check.id}Status`].toLowerCase()}`}>{draft[`${check.id}Status`]}</span>
    </li>)}</ul>}
    <label>Decision<select value={draft.decision} onChange={event =>
      controller.edit({ decision: event.target.value as Snapshot['decision'] })}>
      {decisions.map(decision => <option key={decision}>{decision}</option>)}
    </select></label>
    <label>Sign-off note<textarea rows={4} value={draft.signoff} maxLength={maxText}
      onChange={event => controller.edit({ signoff: event.target.value })} /></label>
  </section>;
}

function App() {
  const view = useSyncExternalStore(controller.subscribe, controller.get);
  const [showHandoff, setShowHandoff] = useState(false);
  const [copied, setCopied] = useState(false);
  const workspace = view.workspace;
  if (!workspace) return <Landing error={view.error} loading={view.loading} />;
  const { draft, base, conflicts } = workspace;
  const inSync = !workspace.pending && sameSnapshot(draft, base.snapshot);
  const status = conflicts.length ? 'Conflict needs review'
    : !view.saved ? 'Saving on this device…'
    : view.syncing ? 'Syncing…'
    : !view.online || !inSync || view.error ? 'Saved on this device'
    : 'Synced across devices';
  const complete = checks.filter(check => draft[`${check.id}Status`] !== 'Pending').length;
  return <>
    <header className="app-header">
      <Brand />
      <div className="action-row">
        <span className={`pill sync-status ${view.online && inSync && !view.error ? 'passed' : ''}`} role="status">
          <span className="status-dot" />{status}
        </span>
        <button className="secondary" disabled={!view.online || view.syncing || Boolean(conflicts.length)}
          onClick={() => void controller.sync()}>Sync now</button>
        <button className="primary" aria-expanded={showHandoff} onClick={() => {
          setShowHandoff(showing => !showing);
          setCopied(false);
        }}>Handoff link</button>
      </div>
    </header>
    <main className="app-content">
      {showHandoff && <section className="handoff-panel" aria-label="Private handoff link">
        <div><h2>Continue on another device</h2><p>The link opens synced revision {base.revision}. Anyone with it can edit this demo workspace.</p></div>
        <label>Private link<input readOnly value={handoffLink(workspace)} onFocus={event => event.target.select()} /></label>
        <button className="secondary" onClick={async () => {
          try {
            await navigator.clipboard.writeText(handoffLink(workspace));
            setCopied(true);
          } catch {
            setCopied(false);
          }
        }}>{copied ? 'Copied' : 'Copy link'}</button>
      </section>}
      {view.error && <p className="error" role="alert">{view.error}</p>}
      <div className="review-header">
        <div><p className="eyebrow">Release review</p><h1>{draft.title || 'Untitled release'}</h1></div>
        <div className="progress-group">
          <span>{complete} of {checks.length} checks completed</span>
          <progress aria-label="Checks completed" max={checks.length} value={complete} />
        </div>
      </div>
      <nav className="step-nav" aria-label="Release review steps">
        {steps.map(step => <button key={step} type="button" aria-current={draft.step === step ? 'step' : undefined}
          disabled={Boolean(conflicts.length)} onClick={() => controller.edit({ step })}>{step}</button>)}
      </nav>
      {conflicts.length ? <ConflictPanel conflicts={conflicts} />
        : draft.step === 'Scope' ? <Scope draft={draft} />
        : draft.step === 'Checklist' ? <Checklist draft={draft} />
        : <Signoff draft={draft} />}
      <footer className="app-footer">
        <span>{view.online ? 'Online' : 'Offline'} · Last synced revision {base.revision}</span>
        <span>StateSync Web · SNH-WD-01</span>
      </footer>
    </main>
  </>;
}

createRoot(document.getElementById('root')!).render(<App />);
void controller.initialize();

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  void navigator.serviceWorker.register('/sw.js').catch(error => console.warn('Offline app cache could not start.', error));
}
