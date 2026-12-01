import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyCheckpoint, createCheckpoint, parseCheckpoint } from '../src/checkpoint.ts';
import { initial } from '../src/model.ts';

test('a checkpoint carries draft changes and location without workspace credentials', () => {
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

test('checkpoint import validates identity and preserves different local edits', () => {
  const checkpoint = createCheckpoint('review', { revision: 2, snapshot: initial }, { ...initial, checkoutNote: 'Incoming' });
  assert.throws(() => parseCheckpoint(JSON.stringify(checkpoint), 'another'), /matching workspace/);
  assert.throws(() => parseCheckpoint(JSON.stringify({ ...checkpoint, changes: [['checkoutStatus', 'Pending', 'Unknown']] }), 'review'));
  assert.throws(() => parseCheckpoint(JSON.stringify({ ...checkpoint, position: { ...checkpoint.position, title: 'Overwrite' } }), 'review'));
  const result = applyCheckpoint({ ...initial, checkoutNote: 'Local' }, checkpoint);
  assert.deepEqual(result.conflicts, [{ field: 'checkoutNote', local: 'Local', remote: 'Incoming', source: 'handoff' }]);
  assert.equal(result.snapshot.checkoutNote, 'Local');
});
