import assert from 'node:assert/strict';
import { test } from 'node:test';
import { initial, mergeSnapshots, parseEditingPoint, readSnapshot, validSnapshot } from '../src/model.ts';

test('keeps changes to independent fields', () => {
  const result = mergeSnapshots(initial, { ...initial, checkoutNote: 'Mobile bug' },
    { ...initial, loginStatus: 'Passed' });
  assert.deepEqual(result.conflicts, []);
  assert.equal(result.snapshot.loginStatus, 'Passed');
  assert.equal(result.snapshot.checkoutNote, 'Mobile bug');
});

test('preserves both conflicting values for the user', () => {
  const result = mergeSnapshots(initial, { ...initial, checkoutNote: 'iOS fails' },
    { ...initial, checkoutNote: 'Android passes' });
  assert.deepEqual(result.conflicts, [{ field: 'checkoutNote', local: 'iOS fails', remote: 'Android passes' }]);
});

test('a recorded sign-off stays a draft when a concurrent edit changes the recorded note', () => {
  const base = { ...initial, decision: 'Ready to release', signoff: 'Original note' } as const;
  const recorded = { ...base, decisionState: 'Recorded' } as const;
  const edited = { ...base, signoff: 'Unfinished edit' };
  const merged = mergeSnapshots(base, recorded, edited);
  assert.deepEqual(merged.conflicts, []);
  assert.equal(merged.snapshot.signoff, edited.signoff);
  assert.equal(merged.snapshot.decisionState, 'Draft');
  assert.equal(mergeSnapshots(base, recorded, { ...base, mobileNote: 'Independent check' }).snapshot.decisionState, 'Recorded');
});

test('identical changes converge and invalid states are rejected', () => {
  const update = { ...initial, checkoutNote: 'Verified' };
  assert.deepEqual(mergeSnapshots(initial, update, update).conflicts, []);
  assert.equal(validSnapshot(initial), true);
  assert.equal(validSnapshot({ ...initial, selected: 'missing' }), false);
  assert.equal(validSnapshot({ ...initial, checkoutNote: 'x'.repeat(1001) }), false);
});

test('historic reviews upgrade without losing a recorded decision or current recovery metadata', () => {
  const { editingPoint, minutesPerCheck, decisionState, ...legacy } = initial;
  const historic = readSnapshot({ ...legacy, decision: 'Ready to release' });
  assert.equal(historic?.decisionState, 'Recorded');
  const previous = { ...initial, editingPoint: 'checkoutNote:2:5', minutesPerCheck: '17' };
  assert.equal(readSnapshot(legacy, previous)?.editingPoint, 'checkoutNote:2:5');
  assert.equal(readSnapshot(legacy, previous)?.minutesPerCheck, '17');
  assert.equal(readSnapshot({ ...legacy, madeUp: 'value' }), undefined);
  assert.equal(validSnapshot({ ...initial, editingPoint: 'checkoutNote:5:2' }), false);
  assert.deepEqual(parseEditingPoint(previous.editingPoint), { field: 'checkoutNote', start: 2, end: 5 });
  const merged = mergeSnapshots(initial, previous, { ...initial, editingPoint: 'checkoutNote:0:1' });
  assert.deepEqual(merged.conflicts, []);
  assert.equal(merged.snapshot.editingPoint, previous.editingPoint);
});
