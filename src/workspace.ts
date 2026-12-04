import {
  initialTemplateId, mergeSnapshots, readSnapshot, reconcileDecision, sameSnapshot, type Conflict, type Field, type Remote, type Role, type Snapshot,
} from './model.ts';
import { applyCheckpoint, type Checkpoint } from './checkpoint.ts';

type Pending = { baseRevision: number; mutationId: string; snapshot: Snapshot };
type Workspace = {
  id: string;
  token: string;
  base: Remote;
  draft: Snapshot;
  pending?: Pending;
  conflicts: Conflict[];
  updatedAt?: number;
  role?: Role;
  syncPaused?: boolean;
};
type View = {
  workspace?: Workspace;
  loading: boolean;
  syncing: boolean;
  saved: boolean;
  error: string;
  online: boolean;
  readOnly: boolean;
  restoredRevision?: number;
  recovery?: 'new' | 'local' | 'link' | 'offline transfer';
};

function openStorage() {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('resumepoint', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('workspaces', { keyPath: 'id' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

let storage: Promise<IDBDatabase> | undefined;
function database() {
  storage ??= openStorage().catch(error => {
    storage = undefined;
    throw error;
  });
  return storage;
}

const storageId = (id: string, role?: Role) => role === 'viewer' ? `${id}:viewer` : id;

async function stored(id: string, role?: Role) {
  const db = await database();
  return new Promise<Workspace | undefined>((resolve, reject) => {
    const request = db.transaction('workspaces').objectStore('workspaces').get(storageId(id, role));
    request.onsuccess = () => {
      const workspace = request.result as Workspace | undefined;
      const draft = readSnapshot(workspace?.draft);
      const base = readSnapshot(workspace?.base?.snapshot);
      if (!workspace || !draft || !base) return resolve(undefined);
      const pendingSnapshot = readSnapshot(workspace.pending?.snapshot);
      resolve({
        ...workspace, id, draft, base: { ...workspace.base, snapshot: base },
        pending: workspace.pending && pendingSnapshot ? { ...workspace.pending, snapshot: pendingSnapshot } : undefined,
      });
    };
    request.onerror = () => reject(request.error);
  });
}

async function persist(workspace: Workspace) {
  const db = await database();
  return new Promise<void>((resolve, reject) => {
    const transaction = db.transaction('workspaces', 'readwrite');
    transaction.objectStore('workspaces').put({ ...workspace, id: storageId(workspace.id, workspace.role) });
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error);
    transaction.onerror = () => reject(transaction.error);
  });
}

async function discardViewerCache(id: string) {
  const db = await database();
  return new Promise<void>((resolve, reject) => {
    const transaction = db.transaction('workspaces', 'readwrite');
    transaction.objectStore('workspaces').delete(storageId(id, 'viewer'));
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error);
    transaction.onerror = () => reject(transaction.error);
  });
}

export const workspacePath = (id: string, role?: Role) => `/${role === 'viewer' ? 'view' : 'review'}/${id}`;
const apiPath = (id?: string) => id ? `/api/workspaces/${id}` : '/api/workspaces';
const credentials = (token: string) => ({ Authorization: `Bearer ${token}` });

async function responseError(response: Response) {
  try {
    const body = await response.json();
    return body && typeof body === 'object' && 'error' in body && typeof body.error === 'string'
      ? body.error : 'Sync is temporarily unavailable.';
  } catch {
    return 'Sync is temporarily unavailable.';
  }
}

export const handoffLink = ({ id, token, role }: Workspace) =>
  `${location.origin}${workspacePath(id, role)}#key=${token}`;

export async function viewerLink({ id, token }: Workspace, replace = false) {
  const response = await fetch(`${apiPath(id)}/view-link`, {
    method: replace ? 'POST' : 'GET', headers: credentials(token), cache: 'no-store',
  });
  if (!response.ok) throw new Error(await responseError(response));
  const { key }: { key: string } = await response.json();
  return `${location.origin}${workspacePath(id, 'viewer')}#key=${key}`;
}

const isViewerDenied = (response: Response) => (response.status === 401 || response.status === 403)
  && response.headers.get('Content-Type')?.startsWith('application/json');

export type HistoryEntry = Pick<Remote, 'revision'> & Pick<Snapshot, 'title' | 'step'>;

type Access = Pick<Workspace, 'id' | 'token'>;

export async function workspaceHistory(workspace: Access, signal: AbortSignal): Promise<HistoryEntry[]> {
  const response = await fetch(`${apiPath(workspace.id)}/history`, { headers: credentials(workspace.token), signal });
  if (!response.ok) throw new Error(await responseError(response));
  return response.json();
}

export async function workspaceRevision(workspace: Access, revision: number, signal: AbortSignal): Promise<Remote> {
  const response = await fetch(`${apiPath(workspace.id)}/history/${revision}`, { headers: credentials(workspace.token), signal });
  if (!response.ok) throw new Error(await responseError(response));
  return response.json();
}

export async function recentReviews() {
  const db = await database();
  return new Promise<{ id: string; title: string; step: Snapshot['step']; role?: Role; updatedAt?: number }[]>((resolve, reject) => {
    const request = db.transaction('workspaces').objectStore('workspaces').getAll();
    request.onsuccess = () => resolve((request.result as Workspace[])
      .sort((left, right) => (right.updatedAt ?? 0) - (left.updatedAt ?? 0))
      .map(({ id, draft, role, updatedAt }) => ({ id: id.split(':')[0], title: draft.title, step: draft.step, role, updatedAt })));
    request.onerror = () => reject(request.error);
  });
}

export function createWorkspaceController() {
  let view: View = {
    loading: true, syncing: false, saved: true, error: '', online: navigator.onLine, readOnly: false,
  };
  let queue = Promise.resolve();
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let releaseTab: (() => void) | undefined;
  let takingTab = false;
  const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('resumepoint-workspaces') : undefined;
  const listeners = new Set<() => void>();
  const update = (changes: Partial<View>) => {
    view = { ...view, ...changes };
    listeners.forEach(listener => listener());
  };

  function save(workspace: Workspace, changes?: Partial<View>) {
    workspace = { ...workspace, updatedAt: Date.now() };
    update({ ...changes, workspace, saved: false });
    const write = queue.then(async () => {
      await persist(workspace);
      channel?.postMessage(workspace.id);
    });
    queue = write.catch(() => undefined);
    void write.then(() => {
      if (view.workspace === workspace) update({ saved: true });
    }, () => {
      if (view.workspace === workspace) update({ error: 'This device could not save your changes. Keep this tab open.' });
    });
    return write;
  }

  async function enableEditing(seed: Workspace, saveNew: boolean) {
    const saved = await stored(seed.id);
    if (!saved && saveNew) await save(seed);
    update({ workspace: saved ?? seed, readOnly: false, error: '' });
  }

  async function takeEditing(seed: Workspace, saveNew = false) {
    if (seed.role === 'viewer') {
      if (saveNew) await save(seed);
      else update({ workspace: seed });
      return;
    }
    if (takingTab || releaseTab) return;
    takingTab = true;
    try {
      if (!navigator.locks) {
        await enableEditing(seed, saveNew);
        return;
      }
      await new Promise<void>((resolve, reject) => {
        void navigator.locks.request(`resumepoint:${seed.id}`, { ifAvailable: true }, async lock => {
          if (!lock) {
            const existing = await stored(seed.id);
            update({ workspace: existing ?? seed, readOnly: true });
            resolve();
            return;
          }
          try {
            await enableEditing(seed, saveNew);
            await new Promise<void>(release => {
              releaseTab = release;
              resolve();
            });
          } catch (error) {
            reject(error);
          }
        }).catch(reject);
      });
    } finally {
      takingTab = false;
    }
  }

  function scheduleSync() {
    clearTimeout(timeout);
    timeout = setTimeout(() => void sync(false), 700);
  }

  function acceptRemote(workspace: Workspace, remote: Remote, base: Snapshot) {
    const { snapshot, conflicts } = mergeSnapshots(base, workspace.draft, remote.snapshot);
    const restore = !workspace.pending && !conflicts.length && sameSnapshot(workspace.draft, workspace.base.snapshot)
      && (['step', 'layout', 'selected', 'viewport'] as const).some(field => snapshot[field] !== workspace.draft[field]);
    return save({ ...workspace, base: remote, draft: snapshot, pending: undefined, conflicts },
      restore ? { restoredRevision: remote.revision } : undefined);
  }

  async function closeRevokedView(id: string) {
    update({ workspace: undefined, error: 'This view-only link no longer works. Ask for a new link.' });
    await queue;
    await discardViewerCache(id).catch(() => {});
  }

  async function sync(pull: boolean) {
    const current = view.workspace;
    if (!current || current.syncPaused || view.readOnly || view.syncing || !view.online || current.conflicts.length) return;
    if (!pull && !current.pending && sameSnapshot(current.draft, current.base.snapshot)) return;
    update({ syncing: true, error: '' });
    try {
      for (let attempt = 0; attempt < 3; attempt++) {
        if (view.readOnly) break;
        let workspace = view.workspace!;
        if (workspace.conflicts.length) break;
        if (!workspace.pending && sameSnapshot(workspace.draft, workspace.base.snapshot)) {
          if (!pull) break;
          const response = await fetch(apiPath(workspace.id), {
            headers: credentials(workspace.token), cache: 'no-store',
          });
          if (workspace.role === 'viewer' && isViewerDenied(response)) {
            await closeRevokedView(workspace.id);
            break;
          }
          if (!response.ok) throw new Error(await responseError(response));
          const remote: Remote = await response.json();
          if (view.readOnly) break;
          workspace = view.workspace!;
          if (remote.revision > workspace.base.revision) await acceptRemote(workspace, remote, workspace.base.snapshot);
          if (sameSnapshot(view.workspace!.draft, view.workspace!.base.snapshot)) break;
          pull = false;
          continue;
        }

        const pending = workspace.pending ?? {
          baseRevision: workspace.base.revision, mutationId: crypto.randomUUID(), snapshot: workspace.draft,
        };
        if (!workspace.pending || !view.saved) await save({ ...workspace, pending });
        const response = await fetch(apiPath(workspace.id), {
          method: 'PUT',
          headers: { ...credentials(workspace.token), 'Content-Type': 'application/json' },
          body: JSON.stringify(pending),
        });
        if (!response.ok && response.status !== 409) throw new Error(await responseError(response));
        const remote: Remote = await response.json();
        if (view.readOnly) break;
        workspace = view.workspace!;
        await acceptRemote(workspace, remote, response.ok ? pending.snapshot : workspace.base.snapshot);
        pull = false;
      }
    } catch (error) {
      update({ error: error instanceof TypeError ? 'Could not reach the server. Your draft is on this device.'
        : error instanceof Error ? error.message : 'Sync is temporarily unavailable.' });
    } finally {
      update({ syncing: false });
      const latest = view.workspace;
      if (latest && !latest.syncPaused && !view.readOnly && !view.error && !latest.conflicts.length
        && !sameSnapshot(latest.draft, latest.base.snapshot)) scheduleSync();
    }
  }

  async function initialize() {
    try {
      const route = location.pathname.match(/^\/(review|view)\/([a-f0-9-]{36})\/?$/);
      if (!route) return;
      const role: Role = route[1] === 'view' ? 'viewer' : 'editor';
      const id = route[2];
      const local = await stored(id, role);
      const key = new URLSearchParams(location.hash.slice(1)).get('key');
      if (local && (!key || key === local.token)) {
        if (role === 'viewer' && view.online) {
          const response = await fetch(apiPath(id), { headers: credentials(local.token), cache: 'no-store' }).catch(() => undefined);
          if (response && isViewerDenied(response)) {
            history.replaceState(null, '', workspacePath(id, role));
            await closeRevokedView(id);
            return;
          }
          if (response?.ok) {
            const base: Remote = await response.json();
            await save({ ...local, base, draft: base.snapshot });
            update({ recovery: 'link' });
            if (key) history.replaceState(null, '', workspacePath(id, role));
            return;
          }
        }
        await takeEditing(local);
        update({ recovery: 'local' });
        if (key) history.replaceState(null, '', workspacePath(id, role));
        void sync(true);
      } else if (key && /^[a-f0-9]{64}$/.test(key)) {
        const response = await fetch(apiPath(id), { headers: credentials(key), cache: 'no-store' });
        if (!response.ok) throw new Error(await responseError(response));
        const base: Remote = await response.json();
        if ((base.role ?? 'editor') !== role) throw new Error('Open the original link to continue this review.');
        await takeEditing({ id, token: key, base, draft: base.snapshot, conflicts: [], role }, true);
        update({ recovery: 'link' });
        history.replaceState(null, '', workspacePath(id, role));
      } else {
        throw new Error('Open your private link to continue this review.');
      }
    } catch (error) {
      update({ error: error instanceof TypeError ? 'Connect to the internet to open this private link for the first time.'
        : error instanceof Error ? error.message : 'This workspace could not be opened.' });
    } finally {
      update({ loading: false });
    }
  }

  async function create(template = initialTemplateId) {
    update({ loading: true, error: '' });
    try {
      const response = await fetch(apiPath(), {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ template }),
      });
      if (!response.ok) throw new Error(await responseError(response));
      const { id, token, remote: base }: { id: string; token: string; remote: Remote } = await response.json();
      history.replaceState(null, '', workspacePath(id));
      await takeEditing({ id, token, base, draft: base.snapshot, conflicts: [] }, true);
      update({ recovery: 'new' });
    } catch (error) {
      update({ error: error instanceof TypeError ? 'Connect to the internet to create a workspace.'
        : error instanceof Error ? error.message : 'The workspace could not be created.' });
    } finally {
      update({ loading: false });
    }
  }

  function edit(changes: Partial<Snapshot>) {
    const workspace = view.workspace;
    if (!workspace || workspace.role === 'viewer' || view.readOnly || workspace.conflicts.length) return;
    const draft = { ...workspace.draft, ...changes };
    if (sameSnapshot(workspace.draft, draft)) return;
    void save({ ...workspace, draft }).catch(() => {});
    if (view.online && !workspace.syncPaused) scheduleSync();
  }

  async function toggleSyncPause() {
    const workspace = view.workspace;
    if (!workspace || workspace.role === 'viewer' || view.readOnly || view.syncing) return;
    const syncPaused = !workspace.syncPaused;
    clearTimeout(timeout);
    try {
      await save({ ...workspace, syncPaused });
      if (!syncPaused) void sync(true);
    } catch {
      // The local save status identifies storage failures.
    }
  }

  function resolve(values: Partial<Record<Field, string>>) {
    const workspace = view.workspace;
    if (!workspace?.conflicts.length || workspace.role === 'viewer' || view.readOnly) return;
    const draft = { ...workspace.draft };
    for (const conflict of workspace.conflicts) {
      const value = values[conflict.field];
      if (value !== conflict.local && value !== conflict.remote) return;
      Object.assign(draft, { [conflict.field]: value });
    }
    reconcileDecision(draft, workspace.draft, workspace.base.snapshot);
    void save({ ...workspace, draft, conflicts: [] }).then(() => sync(true), () => {});
  }

  async function importCheckpoint(checkpoint: Checkpoint, verified: boolean) {
    const workspace = view.workspace;
    if (!workspace || workspace.id !== checkpoint.workspaceId || workspace.role === 'viewer' || view.readOnly) {
      throw new Error('Open the matching workspace with an edit link.');
    }
    if (view.syncing || workspace.conflicts.length) throw new Error('Finish syncing or resolve the current conflicts before importing.');
    const { snapshot, conflicts, base } = applyCheckpoint(workspace.draft, checkpoint, verified ? workspace.base : undefined);
    await save({ ...workspace, ...(base && { base, pending: undefined }), draft: snapshot, conflicts });
    update({ recovery: 'offline transfer' });
    if (!conflicts.length && view.online) scheduleSync();
  }

  if (channel) channel.onmessage = ({ data }) => {
    if (!view.readOnly || view.workspace?.id !== data) return;
    void stored(data).then(workspace => {
      if (workspace && view.readOnly && view.workspace?.id === data) update({ workspace });
    }, () => {});
  };
  window.addEventListener('pagehide', () => {
    if (!releaseTab) return;
    const release = releaseTab;
    releaseTab = undefined;
    update({ readOnly: true });
    void queue.then(release);
  });
  window.addEventListener('pageshow', event => {
    if (event.persisted && view.workspace) void editInThisTab();
  });
  window.addEventListener('hashchange', () => {
    if (!new URLSearchParams(location.hash.slice(1)).has('key')) return;
    void queue.then(() => location.reload());
  });
  async function editInThisTab() {
    if (!view.workspace || !view.readOnly) return;
    try {
      await takeEditing(view.workspace);
      if (view.readOnly) update({ error: 'Close the other editing tab, then try again.' });
      else void sync(true);
    } catch {
      update({ error: 'This tab could not open the local draft for editing.' });
    }
  }

  window.addEventListener('offline', () => update({ online: false }));
  window.addEventListener('online', () => {
    update({ online: true });
    void sync(true);
  });
  window.addEventListener('focus', () => void sync(true));
  setInterval(() => {
    if (document.visibilityState === 'visible') void sync(true);
  }, 15000);

  return {
    get: () => view,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    initialize, create, edit, resolve, importCheckpoint, editInThisTab, toggleSyncPause, sync: () => sync(true),
  };
}
