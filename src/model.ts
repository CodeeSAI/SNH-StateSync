export const steps = ['Scope', 'Checklist', 'Sign-off'] as const;
export const statuses = ['Pending', 'Passed', 'Failed'] as const;
export const checks = [
  { id: 'login', name: 'Sign in', detail: 'Try signing in with a test account. Refresh the page and check that you’re still signed in.' },
  { id: 'checkout', name: 'Place a test order', detail: 'Add an item to the cart and try checkout using a test payment. Look for an order confirmation.' },
  { id: 'mobile', name: 'Use the site on a phone', detail: 'Open the site on a phone. Check that you can read the page, open the menu, and tap the main buttons.' },
  { id: 'accessibility', name: 'Use the site with a keyboard', detail: 'Press Tab to move between links and buttons. Check that you can always see which one is selected.' },
] as const;

type CheckId = typeof checks[number]['id'];
type Status = typeof statuses[number];
export const decisions = ['Undecided', 'Ready to release', 'Needs fixes'] as const;
export const filters = ['All', ...statuses] as const;

export type Snapshot = {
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
} & Record<`${CheckId}Status`, Status> & Record<`${CheckId}Note`, string>;

export const initial: Snapshot = {
  title: 'Storefront release', scope: '', step: 'Checklist', selected: 'login', filter: 'All',
  decision: 'Undecided', signoff: '',
  editingPoint: '', minutesPerCheck: '5', decisionState: 'Draft',
  loginStatus: 'Pending', loginNote: '', checkoutStatus: 'Pending', checkoutNote: '',
  mobileStatus: 'Pending', mobileNote: '', accessibilityStatus: 'Pending', accessibilityNote: '',
};

export type Field = keyof Snapshot;
export type Role = 'editor' | 'viewer';
export type Remote = { revision: number; snapshot: Snapshot; role?: Role };
export type Conflict = { field: Field; local: string; remote: string; source?: 'handoff' };
export const fields = Object.keys(initial) as Field[];
export const maxText = 1000;
const addedFields = ['editingPoint', 'minutesPerCheck', 'decisionState'] as const;
const requiredFields = fields.filter(field => !addedFields.some(added => added === field));
export const textFields = ['scope', 'signoff', 'loginNote', 'checkoutNote', 'mobileNote', 'accessibilityNote'] as const;
export type TextField = typeof textFields[number];

export const fieldLabels: Record<Field, string> = {
  title: 'Release title', scope: 'Review scope', step: 'Review step', selected: 'Selected check',
  filter: 'Checklist filter', decision: 'Release decision', signoff: 'Sign-off note',
  loginStatus: 'Login status', loginNote: 'Login note', checkoutStatus: 'Checkout status',
  checkoutNote: 'Checkout note', mobileStatus: 'Mobile status', mobileNote: 'Mobile note',
  accessibilityStatus: 'Keyboard navigation status', accessibilityNote: 'Keyboard navigation note',
  editingPoint: 'Editing position', minutesPerCheck: 'Minutes per check', decisionState: 'Decision status',
};

export function parseEditingPoint(value: string) {
  const parts = /^([a-zA-Z]+):(\d{1,4}):(\d{1,4})$/.exec(value);
  const field = textFields.find(item => item === parts?.[1]);
  if (!parts || !field) return undefined;
  const start = Number(parts[2]);
  const end = Number(parts[3]);
  return start <= end && end <= maxText ? { field, start, end } : undefined;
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
    && checks.every(check => statuses.includes(snapshot[`${check.id}Status`]));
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

export function mergeSnapshots(base: Snapshot, local: Snapshot, remote: Snapshot) {
  const snapshot = { ...remote };
  const conflicts: Conflict[] = [];
  for (const field of fields) {
    if (local[field] === base[field] || local[field] === remote[field]) continue;
    if (field !== 'editingPoint' && remote[field] !== base[field]) {
      conflicts.push({ field, local: local[field], remote: remote[field] });
    }
    Object.assign(snapshot, { [field]: local[field] });
  }
  return { snapshot, conflicts };
}
