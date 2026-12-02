import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import worker from '../worker/index.ts';
import { keyHash, viewerKeyFromHash } from '../src/access.ts';
import { startingReview } from '../src/model.ts';

function setup(allowWrite = (_key: string) => true) {
  const database = new DatabaseSync(':memory:');
  database.exec(readFileSync(new URL('../migrations/0001_workspaces.sql', import.meta.url), 'utf8'));
  database.exec(readFileSync(new URL('../migrations/0002_view_link_rotation.sql', import.meta.url), 'utf8'));

  const DB = {
    prepare(query: string) {
      return {
        bind(...params: Array<string | number>) {
          return {
            run: () => database.prepare(query).run(...params),
            first: () => database.prepare(query).get(...params),
            all: () => ({ results: database.prepare(query).all(...params) }),
          };
        },
      };
    },
    batch(statements: Array<{ run(): unknown }>) {
      database.exec('BEGIN');
      try {
        const rows = statements.map(statement => statement.run());
        database.exec('COMMIT');
        return rows;
      } catch (error) {
        database.exec('ROLLBACK');
        throw error;
      }
    },
  };
  const WRITE_LIMIT = { limit: ({ key }: { key: string }) => ({ success: allowWrite(key) }) };
  const request = (path: string, init?: RequestInit) =>
    worker.fetch(new Request(`https://resumepoint.test/api/workspaces${path}`, init),
      { DB, WRITE_LIMIT } as unknown as Parameters<typeof worker.fetch>[1]);
  return { request, database };
}

test('protects workspaces and rejects stale writes without losing accepted updates', async () => {
  const { request, database } = setup();
  try {
    const created = await request('', { method: 'POST' });
    assert.equal(created.status, 201);
    const { id, token, remote } = await created.json();
    assert.equal(database.prepare('SELECT token_hash FROM workspaces WHERE id = ?').get(id)?.token_hash, await keyHash(token));
    const path = `/${id}`;
    const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
    const second = await (await request('', { method: 'POST' })).json();
    assert.equal((await request(path)).status, 401);
    assert.equal((await request(path, { headers: { Authorization: `Bearer ${second.token}` } })).status, 403);
    assert.deepEqual(await (await request(path, { headers })).json(), remote);

    const write = (baseRevision: number, mutationId: string, note: string) => request(path, {
      method: 'PUT', headers,
      body: JSON.stringify({ baseRevision, mutationId, snapshot: { ...remote.snapshot, checkoutNote: note } }),
    });
    const firstId = crypto.randomUUID();
    const secondId = crypto.randomUUID();
    assert.equal((await write(1, firstId, 'First note')).status, 200);
    const stale = await write(1, secondId, 'Second note');
    assert.equal(stale.status, 409);
    assert.equal((await stale.json()).snapshot.checkoutNote, 'First note');
    assert.equal((await write(2, secondId, 'Resolved note')).status, 200);
    const retry = await write(1, firstId, 'First note');
    assert.equal(retry.status, 200);
    assert.equal((await retry.json()).revision, 2);
    assert.equal((await write(1, firstId, 'Different payload')).status, 422);
    assert.equal((await write(3, firstId, 'First note')).status, 422);
    assert.equal((await (await request(path, { headers })).json()).snapshot.checkoutNote, 'Resolved note');
    assert.equal((await request(`${path}/history`)).status, 401);
    assert.equal((await request(`${path}/history/missing`, { headers })).status, 404);
    const history = await (await request(`${path}/history`, { headers })).json();
    assert.deepEqual(history.map((entry: { revision: number }) => entry.revision), [3, 2, 1]);
    const original = await (await request(`${path}/history/1`, { headers })).json();
    assert.deepEqual(original, remote);
  } finally {
    database.close();
  }
});

test('workspace creation loads a configured template and rejects unknown templates', async () => {
  const { request, database } = setup();
  try {
    const create = (template: string) => request('', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ template }),
    });
    const selected = await create('accessibility');
    assert.equal(selected.status, 201);
    assert.deepEqual((await selected.json()).remote.snapshot, startingReview('accessibility'));
    const emptyStream = await request('', { method: 'POST', body: '' });
    assert.equal(emptyStream.status, 201);
    assert.deepEqual((await emptyStream.json()).remote.snapshot, startingReview('website'));
    assert.equal((await create('unknown-template')).status, 400);
  } finally {
    database.close();
  }
});

test('rejects cross-origin, malformed, and oversized writes without changing the review', async () => {
  const { request, database } = setup();
  try {
    const foreign = { Origin: 'https://another-site.test', 'Content-Type': 'application/json' };
    assert.equal((await request('', { method: 'POST', headers: foreign, body: '{"template":"website"}' })).status, 403);
    const created = await request('', { method: 'POST' });
    const { id, token, remote } = await created.json();
    const path = `/${id}`;
    const authorization = { Authorization: `Bearer ${token}` };
    assert.equal(created.headers.get('Cache-Control'), 'no-store');
    assert.equal(created.headers.get('Referrer-Policy'), 'no-referrer');
    assert.equal((await request(path, { headers: { ...authorization, ...foreign } })).status, 403);
    const mutation = { baseRevision: remote.revision, mutationId: crypto.randomUUID(), snapshot: remote.snapshot };
    const write = (body: string, type = 'application/json') => request(path, {
      method: 'PUT', headers: { ...authorization, 'Content-Type': type }, body,
    });
    assert.equal((await write(JSON.stringify(mutation), 'application/json-invalid')).status, 400);
    assert.equal((await write('{')).status, 400);
    assert.equal((await write(JSON.stringify({ ...mutation, snapshot: { ...remote.snapshot, unknown: true } }))).status, 400);
    assert.equal((await write(JSON.stringify({ ...mutation, snapshot: { ...remote.snapshot, scope: 'a'.repeat(64 * 1024) } }))).status, 400);
    assert.equal((await request(path, { method: 'DELETE', headers: authorization })).status, 405);
    assert.deepEqual(await (await request(path, { headers: authorization })).json(), remote);
    assert.equal((await write(JSON.stringify(mutation), 'Application/JSON; charset=utf-8')).status, 200);
  } finally {
    database.close();
  }
});

test('write limits protect workspace creation, edits, and link rotation', async () => {
  const blocked = new Set<string>();
  const { request, database } = setup(key => !blocked.has(key));
  try {
    blocked.add('create:local');
    assert.equal((await request('', { method: 'POST' })).status, 429);
    blocked.clear();
    const { id, token, remote } = await (await request('', { method: 'POST' })).json();
    const path = `/${id}`;
    const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
    blocked.add(`update:${id}`);
    blocked.add(`view-link:${id}`);
    const before = await (await request(`${path}/view-link`, { headers })).json();
    assert.equal((await request(`${path}/view-link`, { headers, method: 'POST' })).status, 429);
    assert.equal((await request(path, { method: 'PUT', headers,
      body: JSON.stringify({ baseRevision: remote.revision, mutationId: crypto.randomUUID(), snapshot: remote.snapshot }),
    })).status, 429);
    assert.deepEqual(await (await request(`${path}/view-link`, { headers })).json(), before);
    assert.deepEqual(await (await request(path, { headers })).json(), remote);
  } finally {
    database.close();
  }
});

test('a saved workspace restores its draft a week later', async context => {
  const { request, database } = setup();
  const startedAt = Date.now();
  context.mock.timers.enable({ apis: ['Date'], now: startedAt });
  try {
    const { id, token, remote } = await (await request('', { method: 'POST' })).json();
    const path = `/${id}`;
    const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
    const draft = {
      ...remote.snapshot, step: 'Sign-off', decision: 'Needs fixes',
      signoff: 'Waiting for the mobile fix', viewport: '850',
    };
    const saved = await request(path, { method: 'PUT', headers,
      body: JSON.stringify({ baseRevision: remote.revision, mutationId: crypto.randomUUID(), snapshot: draft }),
    });
    assert.equal(saved.status, 200);
    context.mock.timers.setTime(startedAt + 7 * 24 * 60 * 60 * 1000);
    const reopened = await request(path, { headers });
    assert.equal(reopened.status, 200);
    assert.deepEqual((await reopened.json()).snapshot, draft);
  } finally {
    context.mock.timers.reset();
    database.close();
  }
});

test('viewer credentials permit recovery without writes and old clients preserve new state', async () => {
  const { request, database } = setup();
  try {
    const { id, token, remote } = await (await request('', { method: 'POST' })).json();
    const path = `/${id}`;
    const write = (key: string, baseRevision: number, snapshot: object) => request(path, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ baseRevision, mutationId: crypto.randomUUID(), snapshot }),
    });
    const detailed = { ...remote.snapshot, checkoutNote: 'Try again', editingPoint: 'checkoutNote:1:4', minutesPerCheck: '12' };
    assert.equal((await write(token, 1, detailed)).status, 200);

    const shareResponse = await request(`${path}/view-link`, { headers: { Authorization: `Bearer ${token}` } });
    assert.equal(shareResponse.headers.get('Cache-Control'), 'no-store');
    const { key: viewer } = await shareResponse.json();
    const viewerHeaders = { Authorization: `Bearer ${viewer}` };
    const shared = await (await request(path, { headers: viewerHeaders })).json();
    assert.equal(shared.role, 'viewer');
    assert.equal(shared.snapshot.editingPoint, 'checkoutNote:1:4');
    assert.equal((await request(`${path}/history/1`, { headers: viewerHeaders })).status, 200);
    assert.equal((await write(viewer, 2, { ...detailed, checkoutNote: 'Overwrite' })).status, 403);
    assert.equal((await request(`${path}/view-link`, { headers: viewerHeaders })).status, 403);
    assert.equal((await request(`${path}/view-link`, { method: 'POST', headers: viewerHeaders })).status, 403);

    const { editingPoint, decisionState, minutesPerCheck, ...olderClient } = detailed;
    const oldSave = await write(token, 2, { ...olderClient, title: 'Earlier client still works' });
    assert.equal(oldSave.status, 200);
    const latest = await oldSave.json();
    assert.equal(latest.snapshot.editingPoint, 'checkoutNote:1:4');
    assert.equal(latest.snapshot.minutesPerCheck, '12');

    const replaced = await request(`${path}/view-link`, { method: 'POST', headers: { Authorization: `Bearer ${token}` } });
    assert.equal(replaced.status, 200);
    const { key: newViewer } = await replaced.json();
    assert.notEqual(viewer, newViewer);
    assert.equal((await request(path, { headers: viewerHeaders })).status, 403);
    assert.equal((await request(path, { headers: { Authorization: `Bearer ${newViewer}` } })).status, 200);
    assert.equal((await request(path, { headers: { Authorization: `Bearer ${token}` } })).status, 200);
    assert.equal((await request(path, { headers: {
      Authorization: `Bearer ${await viewerKeyFromHash(await keyHash(token))}`,
    } })).status, 403);

    // Workspaces created by the preceding release have no viewer_links row.
    database.prepare('DELETE FROM viewer_links WHERE workspace_id = ?').run(id);
    const legacyViewer = await viewerKeyFromHash(await keyHash(token));
    assert.equal((await request(path, { headers: { Authorization: `Bearer ${legacyViewer}` } })).status, 200);
    database.prepare('UPDATE workspaces SET expires_at = 0 WHERE id = ?').run(id);
    assert.equal((await request(path, { headers: { Authorization: `Bearer ${legacyViewer}` } })).status, 403);
    assert.equal((await write(token, latest.revision, latest.snapshot)).status, 403);
  } finally {
    database.close();
  }
});
