import project from '../config/project.json' with { type: 'json' };
import { initialTemplateId, readSnapshot, sameSnapshot, startingReview, validSnapshot, type Remote, type Role } from '../src/model.ts';
import { equalKeys, keyHash, viewerKeyFromHash } from '../src/access.ts';

type Env = { DB: D1Database; WRITE_LIMIT: RateLimit; WORKSPACE_TTL_DAYS?: string };
type RevisionRow = { revision: number; snapshot: string };
const keyPattern = /^[a-f0-9]{64}$/;
const idPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const maxBodyBytes = 64 * 1024;

function json(data: unknown, status = 200) {
  return Response.json(data, {
    status,
    headers: {
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
      'Cross-Origin-Resource-Policy': 'same-origin',
    },
  });
}

function decode(row: RevisionRow): Remote {
  const snapshot = readSnapshot(JSON.parse(row.snapshot));
  if (!snapshot) throw new Error('Stored review is invalid.');
  return { revision: row.revision, snapshot };
}

async function readBody(request: Request, empty: unknown = null) {
  if (!request.body) return empty;
  const mediaType = request.headers.get('Content-Type')?.split(';', 1)[0]?.trim().toLowerCase();
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let length = 0;
  let text = '';
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) return length === 0 ? empty : JSON.parse(text + decoder.decode());
      length += value.byteLength;
      if (length > maxBodyBytes || (length > 0 && mediaType !== 'application/json')) {
        await reader.cancel();
        return null;
      }
      text += decoder.decode(value, { stream: true });
    }
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

async function latest(db: D1Database, id: string) {
  return db.prepare(
    'SELECT revision, snapshot FROM revisions WHERE workspace_id = ? ORDER BY revision DESC LIMIT 1',
  ).bind(id).first<RevisionRow>();
}

async function handle(request: Request, env: Env) {
  const url = new URL(request.url);
  if (request.headers.has('Origin') && request.headers.get('Origin') !== url.origin) {
    return json({ error: 'Origin not allowed.' }, 403);
  }

  if (request.method === 'POST' && url.pathname === '/api/workspaces') {
    const client = request.headers.get('CF-Connecting-IP') ?? 'local';
    if (!(await env.WRITE_LIMIT.limit({ key: `create:${client}` })).success) {
      return json({ error: 'Too many new workspaces. Try again in a minute.' }, 429);
    }
    const options = await readBody(request, { template: initialTemplateId });
    const snapshot = typeof options?.template === 'string' && startingReview(options.template);
    if (!snapshot) return json({ error: 'Choose a valid review template.' }, 400);
    const days = Number(env.WORKSPACE_TTL_DAYS);
    const lifetime = Number.isSafeInteger(days) && days > 0 ? days : project.workspaceLifetimeDays;
    const id = crypto.randomUUID();
    const token = Array.from(crypto.getRandomValues(new Uint8Array(32)),
      byte => byte.toString(16).padStart(2, '0')).join('');
    await env.DB.batch([
      env.DB.prepare('INSERT INTO workspaces VALUES (?, ?, ?)').bind(id, await keyHash(token), Date.now() + lifetime * 86400000),
      env.DB.prepare('INSERT INTO revisions VALUES (?, 1, ?, ?)').bind(id, crypto.randomUUID(), JSON.stringify(snapshot)),
      env.DB.prepare('INSERT INTO viewer_links VALUES (?, ?)').bind(id, crypto.randomUUID()),
    ]);
    return json({ id, token, remote: { revision: 1, snapshot } }, 201);
  }

  const route = url.pathname.match(/^\/api\/workspaces\/([^/]+)(?:\/(history|view-link)(?:\/([1-9]\d{0,15}))?)?$/);
  const id = route?.[1];
  if (!id || !idPattern.test(id)) return json({ error: 'Workspace not found.' }, 404);
  const token = request.headers.get('Authorization')?.match(/^Bearer ([a-f0-9]+)$/)?.[1];
  if (!token || !keyPattern.test(token)) return json({ error: 'Workspace access required.' }, 401);

  const entry = await env.DB.prepare(`
    SELECT workspaces.token_hash, COALESCE(viewer_links.nonce, '') AS viewer_nonce
    FROM workspaces LEFT JOIN viewer_links ON viewer_links.workspace_id = workspaces.id
    WHERE workspaces.id = ? AND workspaces.expires_at > ?
  `).bind(id, Date.now()).first<{ token_hash: string; viewer_nonce: string }>();
  if (!entry) return json({ error: 'Workspace access is invalid or expired.' }, 403);
  const role: Role | undefined = equalKeys(await keyHash(token), entry.token_hash) ? 'editor'
    : equalKeys(token, await viewerKeyFromHash(entry.token_hash, entry.viewer_nonce)) ? 'viewer' : undefined;
  if (!role) return json({ error: 'Workspace access is invalid or expired.' }, 403);

  if (route?.[2] === 'view-link') {
    if (route[3]) return json({ error: 'Not found.' }, 404);
    if (role !== 'editor') return json({ error: 'Use an edit link to manage view-only access.' }, 403);
    if (request.method === 'GET') return json({ key: await viewerKeyFromHash(entry.token_hash, entry.viewer_nonce) });
    if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);
    if (!(await env.WRITE_LIMIT.limit({ key: `view-link:${id}` })).success) {
      return json({ error: 'Try replacing the link again in a minute.' }, 429);
    }
    const nonce = crypto.randomUUID();
    const updated = await env.DB.prepare(`
      INSERT INTO viewer_links (workspace_id, nonce)
      SELECT id, ? FROM workspaces WHERE id = ? AND expires_at > ?
      ON CONFLICT(workspace_id) DO UPDATE SET nonce = excluded.nonce
      RETURNING nonce AS viewer_nonce
    `).bind(nonce, id, Date.now()).first<{ viewer_nonce: string }>();
    if (!updated) return json({ error: 'Workspace access is invalid or expired.' }, 403);
    return json({ key: await viewerKeyFromHash(entry.token_hash, updated.viewer_nonce) });
  }

  if (route?.[2] === 'history') {
    if (request.method !== 'GET') return json({ error: 'Method not allowed.' }, 405);
    if (route[3]) {
      const row = await env.DB.prepare(
        'SELECT revision, snapshot FROM revisions WHERE workspace_id = ? AND revision = ?',
      ).bind(id, Number(route[3])).first<RevisionRow>();
      return row ? json(decode(row)) : json({ error: 'Revision not found.' }, 404);
    }
    const history = await env.DB.prepare(`
      SELECT revision, json_extract(snapshot, '$.title') AS title, json_extract(snapshot, '$.step') AS step
      FROM revisions WHERE workspace_id = ? ORDER BY revision DESC LIMIT 15
    `).bind(id).all();
    return json(history.results);
  }

  if (request.method === 'GET') {
    const row = await latest(env.DB, id);
    return row ? json(role === 'viewer' ? { ...decode(row), role } : decode(row)) : json({ error: 'Workspace not found.' }, 404);
  }

  if (request.method !== 'PUT') return json({ error: 'Method not allowed.' }, 405);
  if (role !== 'editor') return json({ error: 'This link can view the review. An edit link is required to save changes.' }, 403);
  if (!(await env.WRITE_LIMIT.limit({ key: `update:${id}` })).success) {
    return json({ error: 'Sync is paused briefly. Your pending draft stays on this device.' }, 429);
  }
  const update = await readBody(request);
  if (!update || !Number.isSafeInteger(update.baseRevision) || update.baseRevision < 1
    || update.baseRevision >= Number.MAX_SAFE_INTEGER
    || typeof update.mutationId !== 'string' || !idPattern.test(update.mutationId)) {
    return json({ error: 'Invalid workspace update.' }, 400);
  }
  let snapshot = update.snapshot;
  if (!validSnapshot(snapshot)) {
    const row = await env.DB.prepare(
      'SELECT revision, snapshot FROM revisions WHERE workspace_id = ? AND revision = ?',
    ).bind(id, update.baseRevision).first<RevisionRow>();
    snapshot = readSnapshot(snapshot, row ? decode(row).snapshot : undefined);
    if (!snapshot) return json({ error: 'Invalid workspace update.' }, 400);
  }

  const inserted = await env.DB.prepare(`
    INSERT INTO revisions (workspace_id, revision, mutation_id, snapshot)
    SELECT ?, ?, ?, ?
    WHERE (SELECT MAX(revision) FROM revisions WHERE workspace_id = ?) = ?
    ON CONFLICT DO NOTHING
    RETURNING revision, snapshot
  `).bind(id, update.baseRevision + 1, update.mutationId, JSON.stringify(snapshot),
    id, update.baseRevision).first<RevisionRow>();
  if (inserted) return json(decode(inserted));

  const receipt = await env.DB.prepare(
    'SELECT revision, snapshot FROM revisions WHERE workspace_id = ? AND mutation_id = ?',
  ).bind(id, update.mutationId).first<RevisionRow>();
  if (receipt) {
    const previous = decode(receipt);
    if (previous.revision !== update.baseRevision + 1 || !sameSnapshot(previous.snapshot, snapshot)) {
      return json({ error: 'This update identifier is already tied to a different edit.' }, 422);
    }
    return json(previous);
  }

  const current = await latest(env.DB, id);
  return current ? json(decode(current), 409) : json({ error: 'Workspace not found.' }, 404);
}

export default {
  async fetch(request: Request, env: Env) {
    try {
      return await handle(request, env);
    } catch {
      return json({ error: 'Sync is temporarily unavailable. Your local draft can still be edited.' }, 503);
    }
  },
} satisfies ExportedHandler<Env>;
