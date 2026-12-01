import project from '../config/project.json' with { type: 'json' };
import { reviewChecks, fieldLabels, fields, parseEditingPoint, type Remote, type Role, type Snapshot } from './model.ts';

const sources = {
  new: 'New review',
  local: 'Recovered from this device',
  link: 'Recovered from another device’s online save',
  'offline transfer': 'Recovered directly from an offline transfer',
};

export function remainingEstimate(draft: Snapshot) {
  const remaining = reviewChecks(draft).filter(check => draft[`${check.id}Status`] !== 'Passed').length;
  return draft.minutesPerCheck === '' ? undefined : remaining * Number(draft.minutesPerCheck);
}

export function RecoveryPanel({ draft, base, saved, online, role, source, onJump, canJump, conflictCount, onRestoreViewport }: {
  draft: Snapshot;
  base: Remote;
  saved: boolean;
  online: boolean;
  role?: Role;
  source?: keyof typeof sources;
  onJump: () => void;
  canJump: boolean;
  conflictCount: number;
  onRestoreViewport: () => void;
}) {
  const position = parseEditingPoint(draft.editingPoint);
  const waiting = fields.filter(field => draft[field] !== base.snapshot[field]).length;
  const estimate = remainingEstimate(draft);
  const stepName = { Scope: 'Review details', Checklist: 'Website checks', 'Sign-off': 'Finish review' }[draft.step];
  return <section className="recovery-panel" aria-labelledby="recovery-heading">
    <header>
      <div><p className="proof-kicker">{project.challenge.id} · {project.challenge.name}</p><h2 id="recovery-heading">What {project.name} remembers</h2></div>
      <span className={`pill ${online ? 'passed' : 'waiting'}`}><span className="status-dot" />{online ? 'Online' : 'Offline'}</span>
    </header>
    <ol className="proof-route" aria-label="Where this state is saved">
      <li><strong>This device</strong><span>{saved ? 'Draft saved locally' : 'Saving draft locally'}</span></li>
      <li><strong>Online save</strong><span>Revision {base.revision}{waiting ? ` · ${waiting} local changes` : ''}</span></li>
      <li><strong>Recovery source</strong><span>{source ? sources[source] : 'Current workspace'}</span></li>
    </ol>
    {conflictCount > 0 && <p className="proof-alert">{conflictCount} {conflictCount === 1 ? 'field needs' : 'fields need'} a choice before sharing a new online save.</p>}
    <dl className="proof-fields">
      <div><dt>Workflow</dt><dd>{stepName}</dd></div>
      <div><dt>Selected check</dt><dd>{reviewChecks(draft).find(check => check.id === draft.selected)?.name}</dd></div>
      <div><dt>Checklist filter</dt><dd>{draft.filter === 'All' ? 'Show all' : { Pending: 'To do', Passed: 'Works', Failed: 'Needs fixing' }[draft.filter]}</dd></div>
      <div><dt>Workspace view</dt><dd>{draft.layout}</dd></div>
      <div><dt>Scroll position</dt><dd>{Math.round(Number(draft.viewport) / 10)}% down the page</dd></div>
      <div><dt>Editing position</dt><dd>{position ? `${fieldLabels[position.field]} · ${position.start === position.end ? `cursor at ${position.start}` : `selection ${position.start}–${position.end}`}` : 'No text position saved yet'}</dd></div>
      <div><dt>Time estimate</dt><dd>{estimate === undefined ? 'Estimate unfinished' : `${estimate} min · ${draft.minutesPerCheck} per remaining check`}</dd></div>
      <div><dt>Decision</dt><dd>{draft.decision === 'Undecided' ? 'Still deciding' : `${draft.decisionState === 'Recorded' ? 'Recorded' : 'Unfinished'} · ${draft.decision}`}</dd></div>
      <div><dt>Permission</dt><dd>{role === 'viewer' ? 'View only' : 'Can edit'}</dd></div>
    </dl>
    <div className="decision-actions">
      {position && canJump && <button className="primary" onClick={onJump}>Jump to saved edit</button>}
      {Number(draft.viewport) > 0 && <button className="secondary" onClick={onRestoreViewport}>Restore scroll position</button>}
    </div>
  </section>;
}
