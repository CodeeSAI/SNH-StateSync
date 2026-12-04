import project from '../config/project.json' with { type: 'json' };

export const steps = ['Scope', 'Checklist', 'Sign-off'] as const;
export const statuses = ['Pending', 'Passed', 'Failed'] as const;
const template = project.reviewTemplate;
type CheckId = keyof typeof template.checks;
const checkIds = Object.keys(template.checks) as CheckId[];
export const checks = checkIds.map(id => ({ id, ...template.checks[id] }));
export const initialTemplateId = 'website';
const templates = { [initialTemplateId]: template, ...project.additionalTemplates };
export const reviewTemplates = Object.entries(templates).map(([id, value]) => ({ id, name: value.name }));
export const layouts = ['Guided', 'Board'] as const;
type Status = typeof statuses[number];
export const decisions = ['Undecided', 'Ready to release', 'Needs fixes'] as const;
export const filters = ['All', ...statuses] as const;

type ReviewState = {
  title: string;
  scope: string;
  step: typeof steps[number];
  selected: CheckId;
  filter: typeof filters[number];
  decision: typeof decisions[number];
  signoff: string;
  editingPoint: string;
  minutesPerCheck: string;
  decisionState: 'Draft' | 'Recorded';
  layout: typeof layouts[number];
  checkOrder: string;
  viewport: string;
} & Record<`${CheckId}Status`, Status> & Record<`${CheckId}Note`, string>;
type CheckCopy = Record<`${CheckId}Name` | `${CheckId}Detail`, string>;
export type Snapshot = ReviewState & CheckCopy;

export const initial: Snapshot = {
  title: template.title, scope: '', step: 'Checklist', selected: checkIds[0], filter: 'All',
  decision: 'Undecided', signoff: '',
  editingPoint: '', minutesPerCheck: template.minutesPerCheck, decisionState: 'Draft',
  layout: 'Guided', checkOrder: checkIds.join(','), viewport: '0',
  ...Object.fromEntries(checks.flatMap(({ id, name, detail }) => [
    [`${id}Status`, 'Pending'], [`${id}Note`, ''], [`${id}Name`, name], [`${id}Detail`, detail],
  ])) as Pick<Snapshot, `${CheckId}Status` | `${CheckId}Note`> & CheckCopy,
};

export function reviewChecks(draft: Snapshot) {
  return (draft.checkOrder.split(',') as CheckId[]).map(id => ({
    id,
    name: draft[`${id}Name`].trim() || template.checks[id].name,
    detail: draft[`${id}Detail`].trim() || template.checks[id].detail,
  }));
}

export function startingReview(templateId: string): Snapshot | undefined {
  if (!Object.hasOwn(templates, templateId)) return undefined;
  const preset = templates[templateId as keyof typeof templates];
  return {
    ...initial, title: preset.title,
    ...Object.fromEntries(checkIds.flatMap(id =>
      [[`${id}Name`, preset.checks[id].name], [`${id}Detail`, preset.checks[id].detail]])),
  };
}

export type Field = keyof Snapshot;
export type Role = 'editor' | 'viewer';
export type Remote = { revision: number; snapshot: Snapshot; role?: Role };
export type Conflict = { field: Field; local: string; remote: string; source?: 'handoff' };
export const fields = Object.keys(initial) as Field[];
export const maxText = 1000;
export const maxCheckName = 100;
export const maxCheckDetail = 500;
const addedFields = ['editingPoint', 'minutesPerCheck', 'decisionState', 'layout', 'checkOrder', 'viewport'] as const;
const requiredFields = fields.filter(field => !addedFields.some(added => added === field) && !/(Name|Detail)$/.test(field));
export const textFields = ['scope', 'signoff', ...checkIds.map(id => `${id}Note` as const)] as const;
export type TextField = typeof textFields[number];

export const fieldLabels: Record<Field, string> = {
  title: 'Release title', scope: 'Review scope', step: 'Review step', selected: 'Selected check',
  filter: 'Checklist filter', decision: 'Release decision', signoff: 'Sign-off note',
  editingPoint: 'Editing position', minutesPerCheck: 'Minutes per check', decisionState: 'Decision status',
  layout: 'Workspace layout', checkOrder: 'Checklist order', viewport: 'Scroll position',
  ...Object.fromEntries(checks.flatMap(({ id, name }) =>
    ['Status', 'Note', 'Name', 'Detail'].map(kind => [`${id}${kind}`, `${name} ${kind.toLowerCase()}`]))) as
    Record<`${CheckId}${'Status' | 'Note' | 'Name' | 'Detail'}`, string>,
};

export function parseEditingPoint(value: string) {
  const parts = /^([a-zA-Z]+):(\d{1,4}):(\d{1,4})$/.exec(value);
  const field = textFields.find(item => item === parts?.[1]);
  if (!parts || !field) return undefined;
  const start = Number(parts[2]);
  const end = Number(parts[3]);
  return start <= end && end <= maxText ? { field, start, end } : undefined;
}

function validOrder(value: string) {
  const ids = value.split(',');
  return ids.length === checkIds.length && new Set(ids).size === checkIds.length
    && checkIds.every(id => ids.includes(id));
}

export function validSnapshot(value: unknown): value is Snapshot {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const snapshot = value as Snapshot;
  return Object.keys(snapshot).length === fields.length
    && fields.every(field => typeof snapshot[field] === 'string' && snapshot[field].length <= maxText)
    && steps.includes(snapshot.step) && checks.some(check => check.id === snapshot.selected)
    && filters.includes(snapshot.filter) && decisions.includes(snapshot.decision)
    && (snapshot.editingPoint === '' || Boolean(parseEditingPoint(snapshot.editingPoint)))
    && /^(?:\d{1,3})?$/.test(snapshot.minutesPerCheck)
    && (snapshot.decisionState === 'Draft' || snapshot.decisionState === 'Recorded')
    && layouts.includes(snapshot.layout) && validOrder(snapshot.checkOrder)
    && /^(?:1000|[0-9]{1,3})$/.test(snapshot.viewport)
    && checks.every(({ id }) => statuses.includes(snapshot[`${id}Status`])
      && snapshot[`${id}Name`].length <= maxCheckName && snapshot[`${id}Detail`].length <= maxCheckDetail);
}

export function readSnapshot(value: unknown, previous?: Snapshot): Snapshot | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  if (!requiredFields.every(field => Object.hasOwn(value, field))
    || !Object.keys(value).every(key => fields.includes(key as Field))) return undefined;
  const legacy = value as Partial<Snapshot>;
  const defaults = previous ?? {
    ...initial,
    decisionState: legacy.decision && legacy.decision !== 'Undecided' ? 'Recorded' : 'Draft',
  };
  const snapshot = { ...defaults, ...legacy };
  return validSnapshot(snapshot) ? snapshot : undefined;
}

export function sameSnapshot(left: Snapshot, right: Snapshot) {
  return fields.every(field => left[field] === right[field]);
}

export function reconcileDecision(snapshot: Snapshot, ...sources: Snapshot[]) {
  if (snapshot.decisionState === 'Recorded' && !sources.some(source => source.decisionState === 'Recorded'
    && source.decision === snapshot.decision && source.signoff === snapshot.signoff)) {
    snapshot.decisionState = 'Draft';
  }
}

export function mergeSnapshots(base: Snapshot, local: Snapshot, remote: Snapshot) {
  const snapshot = { ...remote };
  const conflicts: Conflict[] = [];
  for (const field of fields) {
    if (local[field] === base[field] || local[field] === remote[field]) continue;
    if (field !== 'editingPoint' && field !== 'viewport' && remote[field] !== base[field]) {
      conflicts.push({ field, local: local[field], remote: remote[field] });
    }
    Object.assign(snapshot, { [field]: local[field] });
  }
  reconcileDecision(snapshot, local, remote);
  return { snapshot, conflicts };
}
