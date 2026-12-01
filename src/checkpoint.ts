import { fields, initial, validSnapshot, type Conflict, type Field, type Remote, type Snapshot } from './model.ts';

const locationFields = ['step', 'selected', 'filter'] as const;
type LocationField = typeof locationFields[number];
type ContentField = Exclude<Field, LocationField>;
const contentFields = fields.filter((field): field is ContentField =>
  !locationFields.some(location => location === field));

export type Checkpoint = {
  version: 1;
  workspaceId: string;
  revision: number;
  position: Pick<Snapshot, LocationField>;
  changes: Array<[ContentField, string, string]>;
};

export const maxCheckpointBytes = 32 * 1024;
export const maxQrBytes = 850;
export const byteCount = (text: string) => new TextEncoder().encode(text).byteLength;

export function createCheckpoint(workspaceId: string, base: Remote, draft: Snapshot): Checkpoint {
  const changes: Checkpoint['changes'] = [];
  for (const key of contentFields) {
    if (base.snapshot[key] !== draft[key]) changes.push([key, base.snapshot[key], draft[key]]);
  }
  return {
    version: 1, workspaceId, revision: base.revision,
    position: { step: draft.step, selected: draft.selected, filter: draft.filter }, changes,
  };
}

export function parseCheckpoint(text: string, workspaceId: string): Checkpoint {
  if (byteCount(text) > maxCheckpointBytes) throw new Error('This checkpoint is too large.');
  let data: Checkpoint;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('Choose a ResumePoint checkpoint file or QR code.');
  }
  if (!data || data.version !== 1 || !Number.isSafeInteger(data.revision) || data.revision < 1
    || !Array.isArray(data.changes) || data.changes.length > contentFields.length
    || !data.position || !validSnapshot({ ...initial, ...data.position })
    || Object.keys(data.position).length !== locationFields.length
    || !locationFields.every(field => Object.hasOwn(data.position, field))) {
    throw new Error('This checkpoint has an unsupported format.');
  }
  if (data.workspaceId !== workspaceId) throw new Error('Open the matching workspace before importing this checkpoint.');
  const seen = new Set<ContentField>();
  for (const change of data.changes) {
    if (!Array.isArray(change) || change.length !== 3) throw new Error('The checkpoint contains an invalid change.');
    const [key, before, after] = change;
    if (!contentFields.includes(key) || seen.has(key) || before === after
      || !validSnapshot({ ...initial, [key]: before }) || !validSnapshot({ ...initial, [key]: after })) {
      throw new Error('The checkpoint contains an invalid change.');
    }
    seen.add(key);
  }
  return data;
}

export function applyCheckpoint(draft: Snapshot, checkpoint: Checkpoint) {
  const snapshot = { ...draft, ...checkpoint.position };
  const conflicts: Conflict[] = [];
  for (const [key, before, after] of checkpoint.changes) {
    if (draft[key] === before) Object.assign(snapshot, { [key]: after });
    else if (draft[key] !== after) conflicts.push({ field: key, local: draft[key], remote: after, source: 'handoff' });
  }
  return { snapshot, conflicts };
}
