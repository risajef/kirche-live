import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readingRate, setSpeechRate } from '../public/read-along.js';

test('LT-06 auto reading speeds up a backlog and returns to normal when caught up', () => {
  assert.equal(readingRate('auto', 0), 1);
  assert.equal(readingRate('auto', 1), 1);
  assert.equal(readingRate('auto', 3), 1.2);
  assert.equal(readingRate('auto', 20), 1.5);
  assert.equal(readingRate('1.25', 20), 1.25);
  assert.equal(readingRate('1', 20), 1);
});

test('LT-06 server speech changes tempo with pitch correction enabled', () => {
  const player = { preservesPitch: false, webkitPreservesPitch: false, playbackRate: 1 };
  for (const rate of [1.5, 0.75, 1]) {
    setSpeechRate(player, rate);
    assert.equal(player.playbackRate, rate);
    assert.equal(player.preservesPitch, true);
    assert.equal(player.webkitPreservesPitch, true);
  }
});
