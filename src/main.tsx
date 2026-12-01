import { useEffect, useState, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import {
  checks, decisions, fieldLabels, filters, maxText, sameSnapshot, statuses, steps,
  type Conflict, type Field, type Snapshot,
} from './model.ts';
import { createWorkspaceController, handoffLink, recentReviews } from './workspace.ts';
import { createCheckpoint } from './checkpoint.ts';
import { HandoffPanel } from './HandoffPanel.tsx';
import { HistoryPanel } from './HistoryPanel.tsx';
import './styles.css';

const controller = createWorkspaceController();

function Brand() {
  return <a className="brand" href="/" aria-label="DraftLatch home">
    <span className="brand-mark" aria-hidden="true">↗</span>
    DraftLatch
  </a>;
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
    <header className="landing-header"><Brand /><span>Release review workspace</span></header>
    <main className="landing-content">
      <div className="hero-copy">
        <h1>Review anywhere.<br /><span>Resume instantly.</span></h1>
        <p className="intro">Run a release check, keep working offline, and pick up the same draft on another device.</p>
        <button className="primary" disabled={loading} onClick={() => void controller.create()}>
          {loading ? 'Opening workspace…' : 'Create demo workspace'}
        </button>
        {error && <p className="error" role="alert">{error}</p>}
        {reviews.length > 0 && <section className="device-reviews">
          <h2>Reviews on this device</h2>
          <ul>{reviews.map(review => <li key={review.id}>
            <a href={`/review/${review.id}`}><strong>{review.title || 'Untitled release'}</strong><span>{review.step}</span></a>
          </li>)}</ul>
        </section>}
      </div>
      <aside className="landing-preview" aria-label="Example release review">
        <div className="preview-top"><span>Example review</span><span className="pill passed"><span className="status-dot" /> Synced</span></div>
        <h2>Storefront release</h2><div className="preview-progress" aria-hidden="true"><span /></div>
        <div className="preview-row"><span>Login and session</span><span className="pill passed">Passed</span></div>
        <div className="preview-row"><span>Checkout and payment</span><span className="pill failed">Failed</span></div>
        <div className="preview-row"><span>Mobile layout</span><span className="pill">Pending</span></div>
        <div className="preview-foot"><strong>Continue here</strong><span className="typed">Checkout and payment</span></div>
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
        {[{ label: 'This device', value: conflict.local },
          { label: conflict.source === 'handoff' ? 'Incoming checkpoint' : 'Synced version', value: conflict.remote }].map(option =>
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
  const [tool, setTool] = useState<'handoff' | 'history'>();
  const [announcement, setAnnouncement] = useState('');
  const workspace = view.workspace;
  if (!workspace) return <Landing error={view.error} loading={view.loading} />;
  const { draft, base, conflicts } = workspace;
  const inSync = !workspace.pending && sameSnapshot(draft, base.snapshot);
  const status = view.readOnly ? 'Read-only in this tab'
    : conflicts.length ? 'Conflict needs review'
    : !view.saved ? 'Saving on this device…'
    : view.syncing ? 'Syncing…'
    : !view.online || !inSync || view.error ? 'Saved on this device'
    : 'Synced across devices';
  const complete = checks.filter(check => draft[`${check.id}Status`] !== 'Pending').length;
  const blocksEditing = view.readOnly || Boolean(conflicts.length);
  const showHandoff = tool === 'handoff';
  const showHistory = tool === 'history';
  return <div className="app-shell">
    <header className="app-header">
      <Brand />
      <div className="action-row">
        <span className={`pill sync-status ${!view.readOnly && view.online && inSync && !view.error ? 'passed' : 'waiting'}`} role="status">
          <span className="status-dot" />{status}
        </span>
        <button className="secondary" disabled={!view.online || view.syncing || blocksEditing}
          onClick={() => void controller.sync()}>Sync now</button>
        <button className="secondary" aria-expanded={showHistory}
          onClick={() => setTool(showHistory ? undefined : 'history')}>History</button>
        <button className="primary" aria-expanded={showHandoff}
          onClick={() => setTool(showHandoff ? undefined : 'handoff')}>Handoff</button>
      </div>
    </header>
    <main className="app-content">
      {view.error && <p className="error" role="alert">{view.error}</p>}
      {announcement && <p className="notice" aria-live="polite">{announcement}</p>}
      {view.readOnly && <div className="notice tab-notice">
        <span>This review is open in another tab. Close the other tab to edit here.</span>
        <button className="secondary" onClick={() => void controller.editInThisTab()}>Edit in this tab</button>
      </div>}
      <div className="review-header">
        <div><p className="eyebrow">Release review</p><h1>{draft.title || 'Untitled release'}</h1></div>
        <div className="progress-group">
          <span>{complete} of {checks.length} checks completed</span>
          <progress aria-label="Checks completed" max={checks.length} value={complete} />
        </div>
      </div>
      {showHandoff && <HandoffPanel link={handoffLink(workspace)} revision={base.revision}
        checkpoint={createCheckpoint(workspace.id, base, draft)} canImport={!blocksEditing && !view.syncing}
        onImport={async checkpoint => {
          await controller.importCheckpoint(checkpoint);
          setTool(undefined);
          setAnnouncement('Checkpoint opened on this device.');
        }} />}
      {showHistory && <HistoryPanel workspace={workspace} enabled={!blocksEditing && !view.syncing} onRestore={snapshot => {
        controller.edit(snapshot);
        setTool(undefined);
        setAnnouncement('Checkpoint restored to the draft. It will sync as a new revision.');
      }} />}
      <div className="workspace-layout">
        <nav className="step-nav" aria-label="Release review steps">
          <p className="nav-caption">Review steps</p>
          {steps.map(step => <button key={step} type="button" aria-current={draft.step === step ? 'step' : undefined}
            disabled={blocksEditing} onClick={() => controller.edit({ step })}>{step}</button>)}
        </nav>
        <fieldset className="editor-content" disabled={view.readOnly} aria-label="Review editor">
          {conflicts.length ? <ConflictPanel conflicts={conflicts} />
            : draft.step === 'Scope' ? <Scope draft={draft} />
            : draft.step === 'Checklist' ? <Checklist draft={draft} />
            : <Signoff draft={draft} />}
        </fieldset>
      </div>
      <footer className="app-footer">
        <span>{view.online ? 'Online' : 'Offline'} · Last synced revision {base.revision}</span>
        <span>StateSync Web · SNH-WD-01</span>
      </footer>
    </main>
  </div>;
}

createRoot(document.getElementById('root')!).render(<App />);
void controller.initialize();

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  void navigator.serviceWorker.register('/sw.js').catch(error => console.warn('Offline app cache could not start.', error));
}
