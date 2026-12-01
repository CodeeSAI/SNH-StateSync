import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import worker from '../worker/index.ts';

function setup() {
  const database = new DatabaseSync(':memory:');
  database.exec(readFileSync(new URL('../migrations/0001_workspaces.sql', import.meta.url), 'utf8'));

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
  const WRITE_LIMIT = { limit: () => ({ success: true }) };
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
