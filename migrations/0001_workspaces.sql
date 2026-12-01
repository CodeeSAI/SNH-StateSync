CREATE TABLE IF NOT EXISTS workspaces (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS revisions (
  workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL,
  mutation_id TEXT NOT NULL,
  snapshot TEXT NOT NULL,
  PRIMARY KEY (workspace_id, revision),
  UNIQUE (workspace_id, mutation_id)
);
