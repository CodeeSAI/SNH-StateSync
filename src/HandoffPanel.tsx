import { useEffect, useRef, useState } from 'react';
import { byteCount, maxCheckpointBytes, maxQrBytes, parseCheckpoint, type Checkpoint } from './checkpoint.ts';
import { checks, fieldLabels } from './model.ts';

type Props = {
  link: string;
  makeViewLink?: () => Promise<string>;
  checkpoint: Checkpoint;
  canImport: boolean;
  onImport: (checkpoint: Checkpoint) => Promise<void>;
};

const modes = ['Private link', 'Send offline', 'Receive offline'] as const;
type Mode = typeof modes[number];

function LiveScanner({ onScan, onError }: { onScan: (text: string) => void; onError: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const calls = useRef({ onScan, onError });
  useEffect(() => { calls.current = { onScan, onError }; }, [onScan, onError]);
  useEffect(() => {
    let canceled = false;
    let stop: (() => void) | undefined;
    void (async () => {
      try {
        const { default: Scanner } = await import('qr-scanner');
        if (canceled || !video.current) return;
        const scanner = new Scanner(video.current, result => calls.current.onScan(result.data), {
          preferredCamera: 'environment', returnDetailedScanResult: true,
        });
        stop = () => scanner.destroy();
        await scanner.start();
      } catch {
        if (!canceled) calls.current.onError();
      }
    })();
    return () => { canceled = true; stop?.(); };
  }, []);
  return <video className="scanner-video" aria-label="Camera preview" muted playsInline ref={video} />;
}

export function HandoffPanel({ link, makeViewLink, checkpoint, canImport, onImport }: Props) {
  const [mode, setMode] = useState<Mode>('Private link');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [qr, setQr] = useState<{ payload: string; url: string }>();
  const [showCamera, setShowCamera] = useState(false);
  const [pending, setPending] = useState<Checkpoint>();
  const [applying, setApplying] = useState(false);
  const [linkRole, setLinkRole] = useState<'editor' | 'viewer'>('editor');
  const [viewLink, setViewLink] = useState('');
  const selectedLink = linkRole === 'viewer' ? viewLink : link;
  const payload = JSON.stringify(checkpoint);
  const qrFits = byteCount(payload) <= maxQrBytes;
  function selectMode(value: Mode) {
    setMode(value);
    setShowCamera(false);
    setPending(undefined);
    setError('');
    setMessage('');
  }

  useEffect(() => {
    if (mode !== 'Send offline' || !qrFits) return;
    let canceled = false;
    void import('qrcode').then(({ default: generator }) =>
      generator.toDataURL(payload, { errorCorrectionLevel: 'M', width: 300, margin: 3 }),
    ).then(url => {
      if (!canceled) setQr({ payload, url });
    }, () => {
      if (!canceled) setError('Could not create a QR code. Download the checkpoint file instead.');
    });
    return () => { canceled = true; };
  }, [mode, payload, qrFits]);

  function receive(text: string) {
    setShowCamera(false);
    setError('');
    setPending(undefined);
    try {
      setPending(parseCheckpoint(text, checkpoint.workspaceId));
    } catch (issue) {
      setError(issue instanceof Error ? issue.message : 'Could not read this checkpoint.');
    }
  }

  async function receiveImage(file: File) {
    setPending(undefined);
    setError('');
    if (file.size > 8 * 1024 * 1024) {
      setError('Choose a QR image smaller than 8 MB.');
      return;
    }
    try {
      const { default: Scanner } = await import('qr-scanner');
      const result = await Scanner.scanImage(file, { returnDetailedScanResult: true });
      receive(result.data);
    } catch {
      setError('No readable QR code found in this image.');
    }
  }

  function download() {
    const url = URL.createObjectURL(new Blob([payload], { type: 'application/json' }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'draftlatch-checkpoint.json';
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return <section className="handoff-panel" aria-label="Device handoff">
    <h2>Keep working on another device</h2>
    {mode !== 'Private link' && <div className="segmented" aria-label="Offline transfer options">
      {modes.slice(1).map(item => <button key={item} type="button" aria-pressed={mode === item}
        onClick={() => selectMode(item)}>{item}</button>)}
      <button className="text-button" onClick={() => selectMode('Private link')}>Use a link instead</button>
    </div>}
    {mode === 'Private link' && <>
      <p>Open this link on another device to continue from the last online save.</p>
      <small>To try it on one computer, open the link in a private window or a different browser.</small>
      {makeViewLink && <fieldset className="result-options">
        <legend>What can this link do?</legend>
        <label><input type="radio" name="link-role" checked={linkRole === 'editor'} onChange={() => {
          setLinkRole('editor'); setMessage(''); setError('');
        }} />Can edit</label>
        <label><input type="radio" name="link-role" checked={linkRole === 'viewer'} onChange={() => {
          setLinkRole('viewer'); setMessage(''); setError('');
          if (!viewLink) void makeViewLink().then(setViewLink, () => setError('Could not make a view-only link.'));
        }} />View only</label>
      </fieldset>}
      <label>Private link<input readOnly value={selectedLink} placeholder="Making link…" onFocus={event => event.target.select()} /></label>
      <button className="secondary" disabled={!selectedLink} onClick={async () => {
        setMessage('');
        try {
          await navigator.clipboard.writeText(selectedLink);
          setMessage('Link copied.');
        } catch {
          setMessage('Select and copy the link from the field above.');
        }
      }}>Copy link</button>
      {makeViewLink && <button className="text-button" onClick={() => selectMode('Send offline')}>Transfer without internet</button>}
    </>}
    {mode === 'Send offline' && <>
      <p>Open this workspace on both devices while online. Then scan the checkpoint on the receiving device or transfer the file.</p>
      <p>{checkpoint.changes.length} changed {checkpoint.changes.length === 1 ? 'field' : 'fields'} · {checkpoint.position.step}</p>
      {qrFits && qr?.payload === payload && <div className="qr-card"><img src={qr.url} alt="QR code for this offline checkpoint" width="224" height="224" /></div>}
      {!qrFits && <p>This draft is too large for a readable QR code. Use the checkpoint file.</p>}
      <button className="secondary" onClick={download}>Download checkpoint</button>
      <small>The QR code and file contain the changed draft content. Share them only with the intended reviewer.</small>
    </>}
    {mode === 'Receive offline' && <>
      <p>Scan a code or pick a saved file. You can review the changes before opening them.</p>
      <div className="import-actions">
        <button className="secondary" onClick={() => setShowCamera(open => !open)}>
          {showCamera ? 'Stop camera' : 'Scan with camera'}
        </button>
        <label>Checkpoint file<input type="file" accept=".json,application/json" onChange={event => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (!file) return;
          if (file.size > maxCheckpointBytes) { setPending(undefined); setError('This checkpoint is too large.'); return; }
          void file.text().then(receive, () => setError('Could not read the checkpoint file.'));
        }} /></label>
        <label>QR image<input type="file" accept="image/*" onChange={event => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) void receiveImage(file);
        }} /></label>
      </div>
      {showCamera && <LiveScanner onScan={receive} onError={() => {
        setShowCamera(false);
        setError('Camera unavailable. Use a QR image or checkpoint file instead.');
      }} />}
      {pending && <div className="checkpoint-preview">
        <h3>Changes to bring over</h3>
        <p>{checks.find(check => check.id === pending.position.selected)?.name}</p>
        {pending.changes.length > 0 && <ul>{pending.changes.map(([field, , value]) =>
          <li key={field}><strong>{fieldLabels[field]}</strong><span>{value || 'Cleared'}</span></li>,
        )}</ul>}
        <button className="primary" disabled={!canImport || applying} onClick={async () => {
          setApplying(true);
          try { await onImport(pending); }
          catch (issue) { setError(issue instanceof Error ? issue.message : 'Could not import this checkpoint.'); }
          finally { setApplying(false); }
        }}>Resume here</button>
      </div>}
    </>}
    {message && <p aria-live="polite">{message}</p>}
    {error && <p className="error" role="alert">{error}</p>}
  </section>;
}
