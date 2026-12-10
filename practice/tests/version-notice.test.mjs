import test from 'node:test';
import assert from 'node:assert/strict';
import { KEY } from '../src/js/store.js';
import { recordVisit } from '../src/js/version-notice.js';

test('a first visit is silent and each subsequent build is announced once', async () => {
  const data = new Map();
  const visit = version => recordVisit(version, () => ({
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value),
  }));
  assert.equal(await visit('first'), false);
  assert.equal(await visit('first'), false);
  assert.deepEqual(await Promise.all([visit('second'), visit('second')]), [true, false]);
  assert.equal(await visit('first'), false);
  data.clear();
  data.set(KEY, '{}');
  assert.equal(await visit('first-tracked-release'), true);
  assert.equal(await visit('first-tracked-release'), false);
});

test('blocked storage suppresses the notice', async () => {
  assert.equal(await recordVisit('new', () => { throw new Error('blocked'); }), false);
});
