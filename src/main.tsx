import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createRoot } from 'react-dom/client';
import project from '../config/project.json' with { type: 'json' };
import {
  decisions, fieldLabels, filters, initial, initialTemplateId, maxCheckDetail, maxCheckName, maxText,
  parseEditingPoint, reviewChecks, reviewTemplates, sameSnapshot, startingReview,
  type Conflict, type Field, type Snapshot, type TextField,
} from './model.ts';
import { createWorkspaceController, handoffLink, recentReviews, viewerLink, workspacePath } from './workspace.ts';
import { createCheckpoint } from './checkpoint.ts';
import { HandoffPanel } from './HandoffPanel.tsx';
import { HistoryPanel } from './HistoryPanel.tsx';
import { RecoveryPanel, remainingEstimate } from './RecoveryPanel.tsx';
import { ReviewBoard, resultNames } from './ReviewBoard.tsx';
import { restoreViewport, ViewportRecovery } from './ViewportRecovery.tsx';
import '@fontsource-variable/inter';
import '@fontsource-variable/manrope';
import './styles.css';

const controller = createWorkspaceController();
const stepNames = { Scope: 'Review details', Checklist: 'Checklist', 'Sign-off': 'Finish review' };
const reviewDate = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const decisionNames = { Undecided: 'Still deciding', 'Ready to release': 'Yes, ready', 'Needs fixes': 'Fix issues first' };

function Brand() {
  return <a className="brand" href="/" aria-label={`${project.name} home`}>
    <span className="brand-mark" aria-hidden="true" />
    {project.name}
  </a>;
}

function Contributor() {
  return <span className="contributor">Contributor · <a href={project.contributor.url} rel="noreferrer">{project.contributor.name}</a></span>;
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
    const color = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    const value = dark ? color?.dataset.dark : color?.dataset.light;
    if (color && value) color.content = value;
  }, [dark]);
  return <button type="button" className="theme-toggle" aria-label="Dark mode" aria-pressed={dark} onClick={() => {
    const mode = dark ? 'light' : 'dark';
    document.documentElement.dataset.theme = mode;
    try { localStorage.setItem('draftlatch-theme', mode); } catch {}
    setDark(!dark);
  }}>
    <span aria-hidden="true">{dark ? '☀' : '☾'}</span>Dark mode
  </button>;
}

function Landing({ error, loading }: { error: string; loading: boolean }) {
  const [templateId, setTemplateId] = useState(initialTemplateId);
  const template = startingReview(templateId) ?? initial;
  const sampleChecks = reviewChecks(template);
  const selectedCheck = sampleChecks.find(check => check.id === template.selected)!;
  const templateName = reviewTemplates.find(option => option.id === templateId)?.name;
  const [reviews, setReviews] = useState<Awaited<ReturnType<typeof recentReviews>>>([]);
  const [reviewSearch, setReviewSearch] = useState('');
  const [latest, ...earlier] = reviews;
  const matchedReviews = earlier.filter(review => (review.title || 'Untitled review').toLocaleLowerCase()
    .includes(reviewSearch.trim().toLocaleLowerCase()));
  useEffect(() => {
    let active = true;
    void recentReviews().then(items => {
      if (active) setReviews(items);
    }, () => {});
    return () => { active = false; };
  }, []);
  return <div className="landing">
    <header className="landing-header">
      <Brand />
      <nav className="landing-nav" aria-label="Site navigation">
        <a href="#how-it-works">How it works</a>
        <ThemeToggle />
      </nav>
    </header>
    <main className="landing-content">
      <section className="landing-hero" aria-labelledby="landing-title">
        <div className="hero-copy">
          <p className="landing-eyebrow">Offline-first release reviews</p>
          <h1 id="landing-title">Pick up where <em>you left off.</em></h1>
          <p className="intro">Start a release review on your laptop and finish on your phone. DraftLatch remembers the exact check, your notes, and where you were editing.</p>
          {error && <p className="error" role="alert">{error}</p>}
          {latest && <div className="resume-review">
            <a className="primary" href={workspacePath(latest.id, latest.role)}>{latest.role === 'viewer' ? 'Open saved review' : 'Resume review'} <span aria-hidden="true">↗</span></a>
            <p><strong>{latest.title || 'Untitled review'}</strong><span>{latest.role === 'viewer' ? 'View only' : stepNames[latest.step]}</span></p>
          </div>}
          <div className="starter-actions">
            <button className={latest ? 'secondary' : 'primary'} disabled={loading} onClick={() => void controller.create(templateId)}>
              {loading ? 'Opening review…' : 'Start a sample review'}
            </button>
            <details className="template-option">
              <summary>{templateId === initialTemplateId ? 'Choose a template' : templateName}</summary>
              <label className="starter-label">Choose a review template<select value={templateId}
                onChange={event => setTemplateId(event.currentTarget.value)}>
                {reviewTemplates.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select></label>
            </details>
          </div>
          {earlier.length > 0 && <details className="device-reviews">
            <summary>Earlier reviews <span>{earlier.length}</span></summary>
            {earlier.length > 5 && <label>Find a saved review<input type="search" value={reviewSearch}
              onChange={event => setReviewSearch(event.currentTarget.value)} /></label>}
            <ul>{matchedReviews.map(review => <li key={workspacePath(review.id, review.role)}>
              <a href={workspacePath(review.id, review.role)}><strong>{review.title || 'Untitled review'}</strong>
                <span>{review.role === 'viewer' ? 'View only' : stepNames[review.step]}
                  {review.updatedAt && <> · <time dateTime={new Date(review.updatedAt).toISOString()}>{reviewDate.format(review.updatedAt)}</time></>}
                </span>
              </a>
            </li>)}</ul>
            {matchedReviews.length === 0 && <p>No saved reviews match that search.</p>}
          </details>}
        </div>
        <figure className="landing-preview" aria-label="Example review moving between devices">
          <div className="preview-topline"><span className="status-dot" aria-hidden="true" /> Handoff preview</div>
          <div className="preview-canvas">
            <div className="preview-device">
              <div className="preview-device-bar"><span className="device-icon laptop-icon" aria-hidden="true" /> Laptop</div>
              <div className="preview-document">
                <h2>{template.title}</h2>
                <ul className="preview-tasks">
                  {sampleChecks.map(check => <li className={check.id === selectedCheck.id ? 'preview-check current' : 'preview-check'} key={check.id}>
                    <span aria-hidden="true" />{check.name}
                  </li>)}
                </ul>
              </div>
            </div>
            <div className="preview-transfer" aria-hidden="true"><span>⇄</span></div>
            <div className="preview-device preview-phone">
              <div className="preview-device-bar"><span className="device-icon phone-icon" aria-hidden="true" /> Phone</div>
              <div className="preview-document"><p>Resume at</p><div className="preview-check current"><span aria-hidden="true" />{selectedCheck.name}</div></div>
            </div>
          </div>
          <figcaption>Open the private link to continue from the last online save.</figcaption>
        </figure>
      </section>
      <section className="landing-workflow" id="how-it-works" aria-labelledby="workflow-title">
        <h2 id="workflow-title">How it works</h2>
        <div className="landing-flow">
          <article><div className="workflow-art" aria-hidden="true"><span>✓</span></div><h3>Review a release</h3><p>Check what works and write down what needs fixing.</p></article>
          <article><div className="workflow-art" aria-hidden="true"><span>⌁</span></div><h3>Keep working offline</h3><p>Your draft stays on this device and syncs when you reconnect.</p></article>
          <article><div className="workflow-art" aria-hidden="true"><span>⇄</span></div><h3>Switch devices</h3><p>Use a private link online, or transfer a draft by QR or file.</p></article>
        </div>
      </section>
    </main>
    <footer className="landing-footer">
      <Contributor />
      <a href={`${project.repository}#${project.judgeGuideSection}`} rel="noreferrer">Judge walkthrough</a>
    </footer>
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
    <details className="check-settings">
      <summary>Edit checklist names and instructions</summary>
      {reviewChecks(draft).map((check, index) => <fieldset key={check.id}>
        <legend>Check {index + 1}</legend>
        <label>Check name<input value={draft[`${check.id}Name`]} maxLength={maxCheckName}
          onChange={event => controller.edit({ [`${check.id}Name`]: event.currentTarget.value })} /></label>
        <label>Instructions<textarea rows={2} value={draft[`${check.id}Detail`]} maxLength={maxCheckDetail}
          onChange={event => controller.edit({ [`${check.id}Detail`]: event.currentTarget.value })} /></label>
      </fieldset>)}
    </details>
    <button className="primary" onClick={() => controller.edit({ step: 'Checklist' })}>Back to checks</button>
  </section>;
}

function Checklist({ draft }: { draft: Snapshot }) {
  const checks = reviewChecks(draft);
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
  const checks = reviewChecks(draft);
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
    <details className="estimate-details">
      <summary>{estimate === undefined ? 'Estimate time left' : `Estimated time left: ${estimate} min`}</summary>
      <label>Minutes per remaining check<input type="number" inputMode="numeric" min="0" max="999" step="1"
        value={draft.minutesPerCheck} onChange={event => {
          if (/^\d{0,3}$/.test(event.currentTarget.value)) controller.edit({ minutesPerCheck: event.currentTarget.value });
        }} /></label>
    </details>
  </section>;
}

function App() {
  const view = useSyncExternalStore(controller.subscribe, controller.get);
  const [tool, setTool] = useState<'handoff' | 'history' | 'proof'>();
  const [announcement, setAnnouncement] = useState('');
  const [restoreCount, setRestoreCount] = useState(0);
  const more = useRef<HTMLDetailsElement>(null);
  const workspace = view.workspace;
  if (!workspace) return <Landing error={view.error} loading={view.loading} />;
  const { draft, base, conflicts } = workspace;
  const checks = reviewChecks(draft);
  const canEdit = workspace.role !== 'viewer';
  const inSync = !workspace.pending && sameSnapshot(draft, base.snapshot);
  const status = !canEdit ? 'View only' : view.readOnly ? 'Viewing only in this tab'
    : conflicts.length ? 'Choose an edit to keep'
    : !view.saved ? 'Saving on this device…'
    : workspace.syncPaused ? 'Sync paused'
    : view.syncing ? 'Saving online…'
    : !view.online || !inSync || view.error ? 'Saved on this device'
    : 'Saved online';
  const complete = checks.filter(check => draft[`${check.id}Status`] !== 'Pending').length;
  const blocksEditing = !canEdit || view.readOnly || Boolean(conflicts.length);
  const showHandoff = tool === 'handoff';
  const showHistory = tool === 'history';
  const showProof = tool === 'proof';

  function closeMore() {
    more.current?.querySelector('summary')?.focus();
    more.current?.removeAttribute('open');
  }

  function jumpToEdit() {
    const point = parseEditingPoint(draft.editingPoint);
    if (!point || blocksEditing) return;
    const item = checks.find(check => `${check.id}Note` === point.field);
    controller.edit(item ? { step: 'Checklist', selected: item.id, layout: 'Guided' }
      : { step: point.field === 'scope' ? 'Scope' : 'Sign-off' });
    requestAnimationFrame(() => {
      const field = document.querySelector<HTMLTextAreaElement>(`[data-edit-field="${point.field}"]`);
      field?.focus();
      field?.setSelectionRange(point.start, point.end);
    });
  }
  return <div className="app-shell">
    <ViewportRecovery key={`${workspace.id}:${view.recovery}:${view.restoredRevision}:${restoreCount}`} position={draft.viewport} enabled={!blocksEditing}
      onPosition={viewport => controller.edit({ viewport })} />
    <header className="app-header">
      <div className="brand-controls"><Brand /><ThemeToggle /></div>
      <div className="action-row">
        <button className="secondary handoff-trigger" aria-expanded={showHandoff}
          onClick={() => setTool(showHandoff ? undefined : 'handoff')}>Use another device</button>
        <details className="more-actions" ref={more}
          onBlur={event => {
            if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
          }}
          onKeyDown={event => {
            if (event.key === 'Escape' && event.currentTarget.open) {
              event.preventDefault();
              closeMore();
            }
          }}>
          <summary>More</summary>
          <div>
            <button disabled={blocksEditing} onClick={() => {
              closeMore();
              setTool(undefined);
              controller.edit({ step: 'Scope' });
            }}>Review details</button>
            <button disabled={blocksEditing || (draft.step === 'Checklist' && draft.layout === 'Board')} onClick={() => {
              closeMore();
              setTool(undefined);
              controller.edit({ step: 'Checklist', layout: 'Board', viewport: '0' });
            }}>Review board</button>
            <button aria-expanded={showHistory} onClick={() => {
              closeMore();
              setTool(showHistory ? undefined : 'history');
            }}>Past saves</button>
            <hr />
            <button aria-expanded={showProof} onClick={() => {
              closeMore();
              setTool(showProof ? undefined : 'proof');
            }}>Recovery proof</button>
            <button disabled={!view.online || workspace.syncPaused || view.syncing || view.readOnly || Boolean(conflicts.length)} onClick={() => {
              closeMore();
              void controller.sync();
            }}>Check for updates</button>
            {canEdit && !workspace.syncPaused && <button disabled={view.readOnly || view.syncing} onClick={() => {
              closeMore();
              void controller.toggleSyncPause();
            }}>Pause sync</button>}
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
        <div><h1>{draft.title || 'Untitled review'}</h1>
          <div className="save-line">
            <span className={`sync-status ${status === 'Saved online' ? 'saved' : status === 'View only' ? '' : 'local'}`} role="status">
              <span className="status-dot" />{status}
            </span>
            {canEdit && workspace.syncPaused && <button className="text-button" disabled={view.readOnly || view.syncing}
              onClick={() => void controller.toggleSyncPause()}>Resume sync</button>}
          </div>
        </div>
        <div className="progress-group">
          <span>{complete} of {checks.length} checked</span>
          <progress aria-label="Checks completed" max={checks.length} value={complete} />
        </div>
      </div>
      {showHandoff && <HandoffPanel link={handoffLink(workspace)}
        editKey={canEdit ? workspace.token : undefined}
        makeViewLink={canEdit ? replace => viewerLink(workspace, replace) : undefined}
        checkpoint={createCheckpoint(workspace.id, base, draft)} canImport={!blocksEditing && !view.syncing}
        checks={checks}
        onImport={async (checkpoint, verified) => {
          await controller.importCheckpoint(checkpoint, verified);
          setTool(undefined);
          setRestoreCount(count => count + 1);
          setAnnouncement('Review opened on this device.');
        }} />}
      {showHistory && <HistoryPanel workspace={workspace} enabled={!blocksEditing && !view.syncing} onRestore={snapshot => {
        controller.edit(snapshot);
        setTool(undefined);
        setRestoreCount(count => count + 1);
        setAnnouncement('Earlier save opened. Your review will save automatically.');
      }} />}
      {showProof && <RecoveryPanel draft={draft} base={base} saved={view.saved} online={view.online}
        role={workspace.role} source={view.recovery} onJump={jumpToEdit} canJump={!blocksEditing}
        conflictCount={conflicts.length} onRestoreViewport={() => restoreViewport(draft.viewport)} />}
      <div className="workspace-layout">
        <nav className="step-nav" aria-label="Review steps">
          <button type="button" aria-current={draft.step === 'Checklist' && draft.layout === 'Guided' ? 'step' : undefined}
            disabled={blocksEditing} onClick={() => controller.edit({ step: 'Checklist', layout: 'Guided', viewport: '0' })}>Checklist</button>
          {draft.step === 'Checklist' && draft.layout === 'Board' && <span aria-current="step">Board</span>}
          <button type="button" aria-current={draft.step === 'Sign-off' ? 'step' : undefined}
            disabled={blocksEditing} onClick={() => controller.edit({ step: 'Sign-off', viewport: '0' })}>Finish review</button>
        </nav>
        <fieldset key={`${draft.step}:${draft.layout}`} className="editor-content" disabled={view.readOnly || !canEdit} aria-label="Review editor">
          {conflicts.length ? <ConflictPanel conflicts={conflicts} />
            : draft.step === 'Scope' ? <Scope draft={draft} />
            : draft.step === 'Checklist' ? draft.layout === 'Board' ? <ReviewBoard draft={draft} onEdit={controller.edit} /> : <Checklist draft={draft} />
            : <Signoff draft={draft} />}
        </fieldset>
      </div>
      <footer className="app-footer">
        <Contributor />
      </footer>
    </main>
  </div>;
}

document.title = `${project.name} · Release review`;
createRoot(document.getElementById('root')!).render(<App />);
void controller.initialize();

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  void navigator.serviceWorker.register('/sw.js').catch(error => console.warn('Offline app cache could not start.', error));
}
