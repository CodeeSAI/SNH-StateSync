import { fields, initial, mergeSnapshots, reconcileDecision, validSnapshot, type Conflict, type Field, type Remote, type Snapshot } from './model.ts';
import { equalKeys } from './access.ts';

const coreLocationFields = ['step', 'selected', 'filter'] as const;
const locationFields = [...coreLocationFields, 'editingPoint', 'layout', 'viewport'] as const;
type LocationField = typeof locationFields[number];
type ContentField = Exclude<Field, LocationField>;
const contentFields = fields.filter((field): field is ContentField =>
  !locationFields.some(location => location === field));

export type Checkpoint = {
  version: 1;
  workspaceId: string;
  revision: number;
  base?: Snapshot;
  position: Pick<Snapshot, LocationField>;
  changes: Array<[ContentField, string, string]>;
};

export const maxCheckpointBytes = 128 * 1024;
export const maxQrBytes = 850;
export const byteCount = (text: string) => new TextEncoder().encode(text).byteLength;
const compressedPrefix = 'DL4.';
const packedPrefix = 'DL3.';
const olderPrefix = 'DL2.';

export async function packCheckpointQr(text: string) {
  const { checkpoint, tag }: { checkpoint: Checkpoint; tag: string } = JSON.parse(text);
  // The file keeps the complete base. The QR reconstructs common defaults before signature verification.
  const sourceBase = checkpoint.base;
  const base = sourceBase && fields.filter(field => sourceBase[field] !== initial[field])
    .map(field => [field, sourceBase[field]]);
  const compact = JSON.stringify({ checkpoint: { ...checkpoint, base }, tag });
  const stream = new Blob([compact]).stream().pipeThrough(new CompressionStream('gzip'));
  const compressed = new Uint8Array(await new Response(stream).arrayBuffer());
  if (compressed.length > Math.floor((maxQrBytes - compressedPrefix.length) / 4) * 3) return '';
  return compressedPrefix + btoa(String.fromCharCode(...compressed));
}

async function expandCheckpointQr(text: string) {
  if (text.startsWith(compressedPrefix)) {
    if (byteCount(text) > maxQrBytes) throw new Error('Invalid compact checkpoint.');
    const compressed = Uint8Array.from(atob(text.slice(compressedPrefix.length)), byte => byte.charCodeAt(0));
    const reader = new Blob([compressed]).stream().pipeThrough(new DecompressionStream('gzip')).getReader();
    const decoder = new TextDecoder();
    let length = 0;
    let contents = '';
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) {
          const packed = JSON.parse(contents + decoder.decode());
          if (packed.checkpoint?.base === undefined) return JSON.stringify(packed);
          const pairs: unknown = packed.checkpoint.base;
          if (!Array.isArray(pairs) || pairs.length > fields.length || !pairs.every(pair => Array.isArray(pair)
            && pair.length === 2 && fields.includes(pair[0]) && typeof pair[1] === 'string')) {
            throw new Error('Invalid compact checkpoint.');
          }
          const base = { ...initial, ...Object.fromEntries(pairs) };
          return JSON.stringify({ ...packed, checkpoint: { ...packed.checkpoint, base } });
        }
        length += value.byteLength;
        if (length > maxCheckpointBytes) {
          await reader.cancel();
          throw new Error('This checkpoint is too large.');
        }
        contents += decoder.decode(value, { stream: true });
      }
    } finally {
      reader.releaseLock();
    }
  }
  const previous = text.startsWith(olderPrefix);
  if (!previous && !text.startsWith(packedPrefix)) return text;
  const data: unknown = JSON.parse(text.slice(packedPrefix.length));
  if (byteCount(text) > maxQrBytes || !Array.isArray(data) || data.length !== (previous ? 8 : 10)) {
    throw new Error('Invalid compact checkpoint.');
  }
  const [workspaceId, revision, step, selected, filter, editingPoint] = data;
  const position = { step, selected, filter, editingPoint, ...(previous ? {} : { layout: data[6], viewport: data[7] }) };
  const [changes, tag] = data.slice(-2);
  return JSON.stringify({
    checkpoint: { version: 1, workspaceId, revision, position, changes },
    tag,
  });
}

async function checkpointTag(checkpoint: unknown, editKey: string) {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', encoder.encode(editKey), {
    name: 'HMAC', hash: 'SHA-256',
  }, false, ['sign']);
  const message = encoder.encode(`draftlatch:checkpoint:v2:${JSON.stringify(checkpoint)}`);
  const digest = await crypto.subtle.sign('HMAC', key, message);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

export async function sealCheckpoint(checkpoint: Checkpoint, editKey: string) {
  return JSON.stringify({ checkpoint, tag: await checkpointTag(checkpoint, editKey) });
}

export async function verifyCheckpoint(text: string, workspaceId: string, editKey: string) {
  if (byteCount(text) > maxCheckpointBytes) throw new Error('This checkpoint is too large.');
  try { text = await expandCheckpointQr(text); }
  catch { throw new Error('This checkpoint QR code could not be read. Ask for the checkpoint file.'); }
  let value: unknown;
  try { value = JSON.parse(text); }
  catch { throw new Error('Choose a DraftLatch checkpoint file or QR code.'); }
  if (value && typeof value === 'object' && ('checkpoint' in value || 'tag' in value)) {
    if (!('checkpoint' in value) || !('tag' in value) || typeof value.tag !== 'string'
      || !/^[a-f0-9]{64}$/.test(value.tag) || !equalKeys(value.tag, await checkpointTag(value.checkpoint, editKey))) {
      throw new Error('This checkpoint was changed or made with a different edit link.');
    }
    return { checkpoint: parseCheckpoint(JSON.stringify(value.checkpoint), workspaceId), verified: true };
  }
  return { checkpoint: parseCheckpoint(text, workspaceId), verified: false };
}

export function createCheckpoint(workspaceId: string, base: Remote, draft: Snapshot): Checkpoint {
  const changes: Checkpoint['changes'] = [];
  for (const key of contentFields) {
    if (base.snapshot[key] !== draft[key]) changes.push([key, base.snapshot[key], draft[key]]);
  }
  return {
    version: 1, workspaceId, revision: base.revision, base: { ...initial, ...base.snapshot },
    position: { step: draft.step, selected: draft.selected, filter: draft.filter, editingPoint: draft.editingPoint,
      layout: draft.layout, viewport: draft.viewport }, changes,
  };
}

export function parseCheckpoint(text: string, workspaceId: string): Checkpoint {
  if (byteCount(text) > maxCheckpointBytes) throw new Error('This checkpoint is too large.');
  let data: Checkpoint;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error('Choose a DraftLatch checkpoint file or QR code.');
  }
  if (!data || data.version !== 1 || !Number.isSafeInteger(data.revision) || data.revision < 1
    || !Array.isArray(data.changes) || data.changes.length > contentFields.length
    || (data.base !== undefined && !validSnapshot(data.base))
    || !data.position || !validSnapshot({ ...initial, ...data.position })
    || !coreLocationFields.every(field => Object.hasOwn(data.position, field))
    || !Object.keys(data.position).every(field => locationFields.some(location => location === field))) {
    throw new Error('This checkpoint has an unsupported format.');
  }
  if (data.workspaceId !== workspaceId) throw new Error('Open the matching workspace before importing this checkpoint.');
  const seen = new Set<ContentField>();
  for (const change of data.changes) {
    if (!Array.isArray(change) || change.length !== 3) throw new Error('The checkpoint contains an invalid change.');
    const [key, before, after] = change;
    if (!contentFields.includes(key) || seen.has(key) || before === after
      || (data.base && data.base[key] !== before)
      || !validSnapshot({ ...initial, [key]: before }) || !validSnapshot({ ...initial, [key]: after })) {
      throw new Error('The checkpoint contains an invalid change.');
    }
    seen.add(key);
  }
  return { ...data, position: {
    ...data.position, editingPoint: data.position.editingPoint ?? initial.editingPoint,
    layout: data.position.layout ?? initial.layout, viewport: data.position.viewport ?? initial.viewport,
  } };
}

export function applyCheckpoint(draft: Snapshot, checkpoint: Checkpoint, receiverBase?: Remote): {
  snapshot: Snapshot; conflicts: Conflict[]; base?: Remote;
} {
  if (checkpoint.base && receiverBase && receiverBase.revision < checkpoint.revision) {
    const source = { ...checkpoint.base, ...checkpoint.position };
    for (const [key, , value] of checkpoint.changes) Object.assign(source, { [key]: value });
    const { snapshot, conflicts } = mergeSnapshots(receiverBase.snapshot, draft, source);
    return {
      snapshot: { ...snapshot, ...checkpoint.position },
      conflicts: conflicts.filter(({ field }) => !locationFields.some(location => location === field))
        .map(conflict => ({ ...conflict, source: 'handoff' })),
      base: { revision: checkpoint.revision, snapshot: checkpoint.base },
    };
  }
  const snapshot = { ...draft, ...checkpoint.position };
  const conflicts: Conflict[] = [];
  const source = checkpoint.base && { ...checkpoint.base };
  for (const [key, before, after] of checkpoint.changes) {
    if (source) Object.assign(source, { [key]: after });
    if (draft[key] === before) Object.assign(snapshot, { [key]: after });
    else if (draft[key] !== after) conflicts.push({ field: key, local: draft[key], remote: after, source: 'handoff' });
  }
  reconcileDecision(snapshot, ...(source ? [draft, source] : [draft]));
  return { snapshot, conflicts };
}
