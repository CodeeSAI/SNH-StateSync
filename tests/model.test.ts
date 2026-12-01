import assert from 'node:assert/strict';
import { test } from 'node:test';
import { initial, mergeSnapshots, validSnapshot } from '../src/model.ts';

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

test('identical changes converge and invalid states are rejected', () => {
  const update = { ...initial, checkoutNote: 'Verified' };
  assert.deepEqual(mergeSnapshots(initial, update, update).conflicts, []);
  assert.equal(validSnapshot(initial), true);
  assert.equal(validSnapshot({ ...initial, selected: 'missing' }), false);
  assert.equal(validSnapshot({ ...initial, checkoutNote: 'x'.repeat(1001) }), false);
});
