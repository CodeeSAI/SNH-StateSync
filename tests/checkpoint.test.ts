import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyCheckpoint, createCheckpoint, packCheckpointQr, parseCheckpoint, sealCheckpoint, verifyCheckpoint } from '../src/checkpoint.ts';
import { initial } from '../src/model.ts';

test('a checkpoint carries its saved revision, draft changes, and location without workspace credentials', () => {
  const checkpoint = createCheckpoint('review', { revision: 3, snapshot: initial },
    { ...initial, step: 'Checklist', selected: 'mobile', mobileNote: '좁은 화면', checkoutStatus: 'Passed' });
  const payload = JSON.stringify(checkpoint);
  assert(!payload.includes('token'));
  const importResult = applyCheckpoint({ ...initial, scope: 'Local scope' }, parseCheckpoint(payload, 'review'));
  assert.equal(importResult.snapshot.selected, 'mobile');
  assert.equal(importResult.snapshot.mobileNote, '좁은 화면');
  assert.equal(importResult.snapshot.scope, 'Local scope');
  assert.equal(importResult.snapshot.checkoutStatus, 'Passed');
  assert.deepEqual(importResult.conflicts, []);
});

test('new checkpoints detect modified contents or incorrect edit keys', async () => {
  const checkpoint = createCheckpoint('review', { revision: 2, snapshot: initial }, { ...initial, checkoutNote: 'Original draft' });
  const payload = await sealCheckpoint(checkpoint, 'editor-test-key');
  assert.equal(payload.includes('editor-test-key'), false);
  assert.deepEqual(await verifyCheckpoint(payload, 'review', 'editor-test-key'), { checkpoint, verified: true });
  const qrPayload = await packCheckpointQr(payload);
  assert(qrPayload.length < payload.length);
  assert.deepEqual(await verifyCheckpoint(qrPayload, 'review', 'editor-test-key'), { checkpoint, verified: true });
  await assert.rejects(() => verifyCheckpoint(payload.replace('Original draft', 'Altered draft'), 'review', 'editor-test-key'), /was changed/);
  await assert.rejects(() => verifyCheckpoint(payload, 'review', 'different-key'), /different edit link/);
  assert.equal((await verifyCheckpoint(JSON.stringify(checkpoint), 'review', 'editor-test-key')).verified, false);
});

test('an older receiver keeps independent edits and recovers the sender’s saved and offline changes', () => {
  const senderBase = { revision: 4, snapshot: { ...initial, loginNote: 'Saved online while the tablet was offline' } };
  const checkpoint = createCheckpoint('review', senderBase,
    { ...senderBase.snapshot, checkoutNote: 'Written offline', selected: 'checkout' });
  const result = applyCheckpoint({ ...initial, mobileNote: 'Tablet note' }, checkpoint, { revision: 1, snapshot: initial });
  assert.deepEqual(result.conflicts, []);
  assert.deepEqual(result.base, senderBase);
  assert.equal(result.snapshot.loginNote, senderBase.snapshot.loginNote);
  assert.equal(result.snapshot.checkoutNote, 'Written offline');
  assert.equal(result.snapshot.mobileNote, 'Tablet note');
  assert.equal(result.snapshot.selected, 'checkout');
});

test('signed QR codes from the previous release remain readable', async () => {
  const { base, ...legacy } = createCheckpoint('review', { revision: 2, snapshot: initial }, { ...initial, checkoutNote: 'Old draft' });
  const key = 'editor-test-key';
  const { tag } = JSON.parse(await sealCheckpoint(legacy, key));
  const { step, selected, filter, editingPoint, layout, viewport } = legacy.position;
  const qr = 'DL3.' + JSON.stringify([legacy.workspaceId, legacy.revision, step, selected, filter,
    editingPoint, layout, viewport, legacy.changes, tag]);
  assert.deepEqual(await verifyCheckpoint(qr, 'review', key), { checkpoint: legacy, verified: true });
});

test('checkpoint import validates identity and preserves different local edits', () => {
  const checkpoint = createCheckpoint('review', { revision: 2, snapshot: initial }, { ...initial, checkoutNote: 'Incoming' });
  assert.throws(() => parseCheckpoint(JSON.stringify(checkpoint), 'another'), /matching workspace/);
  assert.throws(() => parseCheckpoint(JSON.stringify({ ...checkpoint, changes: [['checkoutStatus', 'Pending', 'Unknown']] }), 'review'));
  assert.throws(() => parseCheckpoint(JSON.stringify({ ...checkpoint, position: { ...checkpoint.position, title: 'Overwrite' } }), 'review'));
  const result = applyCheckpoint({ ...initial, checkoutNote: 'Local' }, checkpoint);
  assert.deepEqual(result.conflicts, [{ field: 'checkoutNote', local: 'Local', remote: 'Incoming', source: 'handoff' }]);
  assert.equal(result.snapshot.checkoutNote, 'Local');
});
