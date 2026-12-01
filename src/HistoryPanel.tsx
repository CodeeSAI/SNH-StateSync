import { useEffect, useRef, useState } from 'react';
import { fieldLabels, fields, type Remote, type Snapshot } from './model.ts';
import { workspaceHistory, workspaceRevision, type HistoryEntry } from './workspace.ts';

type Workspace = Parameters<typeof workspaceHistory>[0] & { base: Remote; draft: Snapshot };

export function HistoryPanel({ workspace, enabled, onRestore }: {
  workspace: Workspace;
  enabled: boolean;
  onRestore: (snapshot: Snapshot) => void;
}) {
  const [entries, setEntries] = useState<HistoryEntry[]>();
  const [preview, setPreview] = useState<Remote>();
  const [error, setError] = useState('');
  const [loadingPreview, setLoadingPreview] = useState(false);
  const request = useRef<AbortController | undefined>(undefined);
  const { id, token, base } = workspace;

  useEffect(() => {
    const abort = new AbortController();
    const current = { id, token };
    void workspaceHistory(current, abort.signal).then(items => {
      if (!abort.signal.aborted) setEntries(items);
    }, () => {
      if (!abort.signal.aborted) setError('Could not load synced revision history. Check your connection and reopen this panel.');
    });
    return () => abort.abort();
  }, [id, token, base.revision]);
  useEffect(() => () => request.current?.abort(), []);

  const changed = preview && fields.filter(field => preview.snapshot[field] !== workspace.draft[field]);

  function open(revision: number) {
    request.current?.abort();
    const abort = new AbortController();
    request.current = abort;
    setLoadingPreview(true);
    setPreview(undefined);
    setError('');
    void workspaceRevision(workspace, revision, abort.signal).then(setPreview, () => {
      if (!abort.signal.aborted) setError('Could not load that revision.');
    }).finally(() => {
      if (!abort.signal.aborted) setLoadingPreview(false);
    });
  }

  return <section className="handoff-panel history-panel" aria-labelledby="history-heading">
    <div className="tool-heading"><h2 id="history-heading">Revision history</h2></div>
    <p>Preview a synced checkpoint, then restore it as a new draft. Previous revisions remain available.</p>
    {error && <p className="error" role="alert">{error}</p>}
    {!entries && !error && <p>Loading revisions…</p>}
    {entries && <ul className="history-list">
      {entries.map(entry => <li key={entry.revision}>
        <div><strong>Revision {entry.revision}</strong><span>{entry.title || 'Untitled release'} · {entry.step}</span></div>
        <button className="secondary" onClick={() => open(entry.revision)}>Preview revision {entry.revision}</button>
      </li>)}
    </ul>}
    {loadingPreview && <p>Loading checkpoint…</p>}
    {preview && changed && <div className="checkpoint-preview">
      <h3>Revision {preview.revision} preview</h3>
      <p>{changed.length ? `${changed.length} fields differ from your current draft.` : 'This matches your current draft.'}</p>
      {changed.length > 0 && <ul>{changed.map(field =>
        <li key={field}><strong>{fieldLabels[field]}</strong><span>{preview.snapshot[field] || 'Cleared'}</span></li>,
      )}</ul>}
      <button className="primary" disabled={!enabled || !changed.length} onClick={() => onRestore(preview.snapshot)}>
        Restore this checkpoint
      </button>
    </div>}
  </section>;
}
