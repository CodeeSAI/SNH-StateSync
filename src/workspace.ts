import {
  initial, mergeSnapshots, sameSnapshot, type Conflict, type Field, type Remote, type Snapshot,
} from './model.ts';

type Pending = { baseRevision: number; mutationId: string; snapshot: Snapshot };
type Workspace = {
  id: string;
  token: string;
  base: Remote;
  draft: Snapshot;
  pending?: Pending;
  conflicts: Conflict[];
};
type View = {
  workspace?: Workspace;
  loading: boolean;
  syncing: boolean;
  saved: boolean;
  error: string;
  online: boolean;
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

async function stored(id: string) {
  const db = await database();
  return new Promise<Workspace | undefined>((resolve, reject) => {
    const request = db.transaction('workspaces').objectStore('workspaces').get(id);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function persist(workspace: Workspace) {
  const db = await database();
  return new Promise<void>((resolve, reject) => {
    const transaction = db.transaction('workspaces', 'readwrite');
    transaction.objectStore('workspaces').put(workspace);
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(transaction.error);
    transaction.onerror = () => reject(transaction.error);
  });
}

const workspacePath = (id: string) => `/review/${id}`;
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

export const handoffLink = ({ id, token }: Workspace) =>
  `${location.origin}${workspacePath(id)}#key=${token}`;

export function createWorkspaceController() {
  let view: View = { loading: true, syncing: false, saved: true, error: '', online: navigator.onLine };
  let queue = Promise.resolve();
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const listeners = new Set<() => void>();
  const update = (changes: Partial<View>) => {
    view = { ...view, ...changes };
    listeners.forEach(listener => listener());
  };

  function save(workspace: Workspace) {
    update({ workspace, saved: false });
    const write = queue.then(() => persist(workspace));
    queue = write.catch(() => undefined);
    void write.then(() => {
      if (view.workspace === workspace) update({ saved: true });
    }, () => {
      if (view.workspace === workspace) update({ error: 'Browser storage is unavailable. Keep this tab open.' });
    });
    return write;
  }

  function scheduleSync() {
    clearTimeout(timeout);
    timeout = setTimeout(() => void sync(false), 700);
  }

  function acceptRemote(workspace: Workspace, remote: Remote, base: Snapshot) {
    const { snapshot, conflicts } = mergeSnapshots(base, workspace.draft, remote.snapshot);
    return save({ ...workspace, base: remote, draft: snapshot, pending: undefined, conflicts });
  }

  async function sync(pull: boolean) {
    const current = view.workspace;
    if (!current || view.syncing || !view.online || current.conflicts.length) return;
    if (!pull && !current.pending && sameSnapshot(current.draft, current.base.snapshot)) return;
    update({ syncing: true, error: '' });
    try {
      for (let attempt = 0; attempt < 3; attempt++) {
        let workspace = view.workspace!;
        if (workspace.conflicts.length) break;
        if (!workspace.pending && sameSnapshot(workspace.draft, workspace.base.snapshot)) {
          if (!pull) break;
          const response = await fetch(apiPath(workspace.id), {
            headers: credentials(workspace.token), cache: 'no-store',
          });
          if (!response.ok) throw new Error(await responseError(response));
          const remote: Remote = await response.json();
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
      if (latest && !view.error && !latest.conflicts.length
        && !sameSnapshot(latest.draft, latest.base.snapshot)) scheduleSync();
    }
  }

  async function initialize() {
    try {
      const id = location.pathname.match(/^\/review\/([a-f0-9-]{36})\/?$/)?.[1];
      if (!id) return;
      const local = await stored(id);
      const key = new URLSearchParams(location.hash.slice(1)).get('key');
      if (local && (!key || key === local.token)) {
        update({ workspace: local });
        if (key) history.replaceState(null, '', workspacePath(id));
        void sync(true);
      } else if (key && /^[a-f0-9]{64}$/.test(key)) {
        const response = await fetch(apiPath(id), { headers: credentials(key), cache: 'no-store' });
        if (!response.ok) throw new Error(await responseError(response));
        const base: Remote = await response.json();
        await save({ id, token: key, base, draft: base.snapshot, conflicts: [] });
        history.replaceState(null, '', workspacePath(id));
      } else {
        throw new Error('Open the private handoff link to access this workspace.');
      }
    } catch (error) {
      update({ error: error instanceof TypeError ? 'Connect to the internet to open this handoff link for the first time.'
        : error instanceof Error ? error.message : 'This workspace could not be opened.' });
    } finally {
      update({ loading: false });
    }
  }

  async function create() {
    update({ loading: true, error: '' });
    try {
      const response = await fetch(apiPath(), { method: 'POST' });
      if (!response.ok) throw new Error(await responseError(response));
      const { id, token, remote: base }: { id: string; token: string; remote: Remote } = await response.json();
      history.replaceState(null, '', workspacePath(id));
      await save({ id, token, base, draft: { ...initial }, conflicts: [] });
    } catch (error) {
      update({ error: error instanceof TypeError ? 'Connect to the internet to create a workspace.'
        : error instanceof Error ? error.message : 'The workspace could not be created.' });
    } finally {
      update({ loading: false });
    }
  }

  function edit(changes: Partial<Snapshot>) {
    const workspace = view.workspace;
    if (!workspace || workspace.conflicts.length) return;
    void save({ ...workspace, draft: { ...workspace.draft, ...changes } }).catch(() => {});
    if (view.online) scheduleSync();
  }

  function resolve(values: Partial<Record<Field, string>>) {
    const workspace = view.workspace;
    if (!workspace?.conflicts.length) return;
    const draft = { ...workspace.draft };
    for (const conflict of workspace.conflicts) {
      const value = values[conflict.field];
      if (value !== conflict.local && value !== conflict.remote) return;
      Object.assign(draft, { [conflict.field]: value });
    }
    void save({ ...workspace, draft, conflicts: [] }).then(() => sync(true), () => {});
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
    initialize, create, edit, resolve, sync: () => sync(true),
  };
}
