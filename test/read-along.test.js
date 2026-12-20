import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readingRate } from '../public/read-along.js';

test('LT-06 auto reading speeds up a backlog and returns to normal when caught up', () => {
  assert.equal(readingRate('auto', 0), 1);
  assert.equal(readingRate('auto', 1), 1);
  assert.equal(readingRate('auto', 3), 1.2);
  assert.equal(readingRate('auto', 20), 1.5);
  assert.equal(readingRate('1.25', 20), 1.25);
  assert.equal(readingRate('1', 20), 1);
});
