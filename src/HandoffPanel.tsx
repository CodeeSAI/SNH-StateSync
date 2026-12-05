import { useEffect, useRef, useState } from 'react';
import { byteCount, maxCheckpointBytes, maxQrBytes, packCheckpointQr, sealCheckpoint, verifyCheckpoint, type Checkpoint } from './checkpoint.ts';
import { fieldLabels, type Snapshot } from './model.ts';

type Props = {
  link: string;
  editKey?: string;
  makeViewLink?: (replace?: boolean) => Promise<string>;
  checkpoint: Checkpoint;
  checks: Array<{ id: Snapshot['selected']; name: string }>;
  canImport: boolean;
  onImport: (checkpoint: Checkpoint, verified: boolean) => Promise<void>;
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

export function HandoffPanel({ link, editKey, makeViewLink, checkpoint, checks, canImport, onImport }: Props) {
  const [mode, setMode] = useState<Mode>('Private link');
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [qr, setQr] = useState<{ payload: string; url: string }>();
  const [showCamera, setShowCamera] = useState(false);
  const [pending, setPending] = useState<{ checkpoint: Checkpoint; verified: boolean }>();
  const [trustLegacy, setTrustLegacy] = useState(false);
  const importedCheck = pending?.checkpoint.position.selected;
  const nameField = importedCheck ? `${importedCheck}Name` as const : undefined;
  const importedName = pending?.checkpoint.changes.find(([field]) => field === nameField)?.[2]
    ?? (nameField && pending?.checkpoint.base?.[nameField]);
  const [applying, setApplying] = useState(false);
  const [linkRole, setLinkRole] = useState<'editor' | 'viewer'>('editor');
  const [viewLink, setViewLink] = useState('');
  const [requestingLink, setRequestingLink] = useState(false);
  const [confirmReplace, setConfirmReplace] = useState(false);
  const [offlineReady, setOfflineReady] = useState(() => Boolean(navigator.serviceWorker?.controller));
  const selectedLink = linkRole === 'viewer' ? viewLink : link;
  const draftTransfer = JSON.stringify(checkpoint);
  const [sealed, setSealed] = useState<{ source: string; text: string; qrText: string }>();
  const payload = sealed?.source === draftTransfer ? sealed.text : '';
  const qrPayload = sealed?.source === draftTransfer ? sealed.qrText : '';
  const qrFits = Boolean(qrPayload) && byteCount(qrPayload) <= maxQrBytes;
  const transferSequence = useRef(0);

  useEffect(() => {
    const serviceWorker = navigator.serviceWorker;
    if (!serviceWorker) return;
    const update = () => setOfflineReady(Boolean(serviceWorker.controller));
    serviceWorker.addEventListener('controllerchange', update);
    update();
    return () => serviceWorker.removeEventListener('controllerchange', update);
  }, []);

  useEffect(() => {
    if (mode !== 'Send offline' || !editKey) return;
    let canceled = false;
    void sealCheckpoint(JSON.parse(draftTransfer) as Checkpoint, editKey).then(async text => {
      const qrText = await packCheckpointQr(text).catch(() => '');
      if (!canceled) setSealed({ source: draftTransfer, text, qrText });
    }).catch(() => {
      if (!canceled) setError('Could not prepare a secure checkpoint.');
    });
    return () => { canceled = true; };
  }, [mode, draftTransfer, editKey]);
  async function loadViewLink(replace = false) {
    if (!makeViewLink) return;
    setRequestingLink(true);
    setError('');
    setMessage('');
    try {
      setViewLink(await makeViewLink(replace));
      if (replace) setMessage('View-only link replaced.');
    } catch (issue) {
      setError(issue instanceof TypeError ? 'Connect to the internet to get a view-only link.'
        : issue instanceof Error ? issue.message : 'Could not get a view-only link.');
    } finally {
      setRequestingLink(false);
      setConfirmReplace(false);
    }
  }
  function selectMode(value: Mode) {
    transferSequence.current++;
    setMode(value);
    setShowCamera(false);
    setPending(undefined);
    setTrustLegacy(false);
    setError('');
    setMessage('');
  }

  useEffect(() => {
    if (mode !== 'Send offline' || !qrFits) return;
    let canceled = false;
    void import('qrcode').then(({ default: generator }) =>
      generator.toDataURL(qrPayload, { errorCorrectionLevel: 'M', scale: 8, margin: 4 }),
    ).then(url => {
      if (!canceled) setQr({ payload: qrPayload, url });
    }, () => {
      if (!canceled) setError('Could not create a QR code. Download the checkpoint file instead.');
    });
    return () => { canceled = true; };
  }, [mode, qrPayload, qrFits]);

  function receive(text: string) {
    if (!editKey) return;
    const sequence = ++transferSequence.current;
    setShowCamera(false);
    setError('');
    setPending(undefined);
    setTrustLegacy(false);
    void verifyCheckpoint(text, checkpoint.workspaceId, editKey).then(result => {
      if (sequence === transferSequence.current) setPending(result);
    }, issue => {
      if (sequence === transferSequence.current) setError(issue instanceof Error ? issue.message : 'Could not read this checkpoint.');
    });
  }

  async function receiveImage(file: File) {
    const sequence = ++transferSequence.current;
    setPending(undefined);
    setError('');
    if (file.size > 8 * 1024 * 1024) {
      setError('Choose a QR image smaller than 8 MB.');
      return;
    }
    try {
      const { default: Scanner } = await import('qr-scanner');
      const result = await Scanner.scanImage(file, { returnDetailedScanResult: true });
      if (sequence === transferSequence.current) receive(result.data);
    } catch {
      if (sequence === transferSequence.current) setError('No readable QR code found in this image.');
    }
  }

  function download() {
    if (!payload) return;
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
      {makeViewLink && navigator.serviceWorker && <small aria-live="polite">
        {offlineReady ? 'Ready for offline use on this device.' : 'Keep this device online until offline setup finishes.'}
      </small>}
      {makeViewLink && <fieldset className="result-options">
        <legend>What can this link do?</legend>
        <label><input type="radio" name="link-role" checked={linkRole === 'editor'} onChange={() => {
          setLinkRole('editor'); setMessage(''); setError(''); setConfirmReplace(false);
        }} />Can edit</label>
        <label><input type="radio" name="link-role" checked={linkRole === 'viewer'} onChange={() => {
          setLinkRole('viewer'); setMessage(''); setError('');
          void loadViewLink();
        }} />View only</label>
      </fieldset>}
      <label>Private link<input readOnly value={requestingLink && linkRole === 'viewer' ? '' : selectedLink}
        placeholder={requestingLink ? 'Getting link…' : 'No link available'} onFocus={event => event.target.select()} /></label>
      <button className="secondary" disabled={!selectedLink || requestingLink} onClick={async () => {
        setMessage('');
        try {
          await navigator.clipboard.writeText(selectedLink);
          setMessage('Link copied.');
        } catch {
          setMessage('Select and copy the link from the field above.');
        }
      }}>Copy link</button>
      {linkRole === 'viewer' && selectedLink && (confirmReplace ? <div className="notice">
        <p>Replace this link? Earlier view-only links will stop working online. Copies already saved offline may still exist.</p>
        <div className="decision-actions">
          <button className="secondary" disabled={requestingLink} onClick={() => void loadViewLink(true)}>Replace link</button>
          <button className="text-button" disabled={requestingLink} onClick={() => setConfirmReplace(false)}>Cancel</button>
        </div>
      </div> : <button className="text-button" disabled={requestingLink} onClick={() => setConfirmReplace(true)}>
        Replace view-only link
      </button>)}
      {makeViewLink && <button className="text-button" onClick={() => selectMode('Send offline')}>Transfer without internet</button>}
    </>}
    {mode === 'Send offline' && <>
      <p>Open this workspace on both devices while online and wait for offline setup on each. Then scan the checkpoint or transfer the file.</p>
      <p>{checkpoint.changes.length} changed {checkpoint.changes.length === 1 ? 'field' : 'fields'} · {checkpoint.position.step}</p>
      {qrFits && qr?.payload === qrPayload && <div className="qr-card"><img src={qr.url} alt="QR code for this offline checkpoint" width="288" height="288" /></div>}
      {payload && !qrFits && <p>Use the checkpoint file when a QR code is unavailable.</p>}
      <button className="secondary" disabled={!payload} onClick={download}>Download checkpoint</button>
      <small>The QR code and file contain saved review content and draft changes. Share them only with the intended reviewer.</small>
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
          const sequence = ++transferSequence.current;
          void file.text().then(text => {
            if (sequence === transferSequence.current) receive(text);
          }, () => {
            if (sequence === transferSequence.current) setError('Could not read the checkpoint file.');
          });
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
        <p>{importedName || checks.find(check => check.id === importedCheck)?.name}
          {pending.verified && ' · Verified for this review'}</p>
        {pending.checkpoint.changes.length > 0 && <ul>{pending.checkpoint.changes.map(([field, , value]) =>
          <li key={field}><strong>{fieldLabels[field]}</strong><span>{value || 'Cleared'}</span></li>,
        )}</ul>}
        {!pending.verified && <label className="legacy-checkpoint">
          <input type="checkbox" checked={trustLegacy} onChange={event => setTrustLegacy(event.target.checked)} />
          I trust this older checkpoint, whose contents could not be verified.
        </label>}
        <button className="primary" disabled={!canImport || applying || (!pending.verified && !trustLegacy)} onClick={async () => {
          setApplying(true);
          try { await onImport(pending.checkpoint, pending.verified); }
          catch (issue) { setError(issue instanceof Error ? issue.message : 'Could not import this checkpoint.'); }
          finally { setApplying(false); }
        }}>Resume here</button>
      </div>}
    </>}
    {message && <p aria-live="polite">{message}</p>}
    {error && <p className="error" role="alert">{error}</p>}
  </section>;
}
