CREATE TABLE IF NOT EXISTS viewer_links (
  workspace_id TEXT PRIMARY KEY REFERENCES workspaces(id) ON DELETE CASCADE,
  nonce TEXT NOT NULL
);
