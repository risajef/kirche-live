import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bytesPerSecond } from '../public/meeting-audio.js';
import { MeetingLiveSegments } from '../public/meeting-live-segments.js';
import { audioFrameSize, audioSampleRate, maxClipSeconds, SpeechSegments } from '../public/segments.js';

function feed(segments, seconds, amplitude) {
  const clips = [];
  const frame = new Float32Array(audioFrameSize).fill(amplitude);
  for (let offset = 0; offset < seconds * audioSampleRate; offset += frame.length) {
    const clip = segments.push(frame);
    if (clip) clips.push(clip);
  }
  return clips;
}

test('speech keeps short pauses within a segment and cuts at a longer pause', () => {
  const segments = new SpeechSegments();
  assert.deepEqual(feed(segments, 5, 0), []);
  assert.deepEqual(feed(segments, 1.2, .06), []);
  assert.deepEqual(feed(segments, .24, 0), []);
  assert.deepEqual(feed(segments, 1.2, .06), []);
  const [clip] = feed(segments, .6, 0);
  assert.ok(clip.length > 2.7 * audioSampleRate, 'Keep preceding audio and the short pause');
  assert.ok(clip.length < 3.1 * audioSampleRate, 'Trim the longer pause');
  assert.deepEqual(feed(segments, 2, 0), []);
  assert.equal(segments.flush(), undefined);
});

test('continuous speech fits the upload limit and stopping sends the remainder', () => {
  const segments = new SpeechSegments();
  const [first, ...extra] = feed(segments, 9, .06);
  assert.equal(extra.length, 0);
  assert.equal(first.length, maxClipSeconds * audioSampleRate);
  assert.equal(segments.flush().length, audioSampleRate);
});

test('MP-06 live meeting speech ranges refer to the original PCM across uneven blocks and pauses', () => {
  const ranges = [];
  const segments = new MeetingLiveSegments(range => ranges.push(range));
  const pcm = new Int16Array(audioSampleRate * 9 + 17);
  pcm.fill(1600, audioSampleRate * 2, audioSampleRate * 5);
  pcm.fill(2400, audioSampleRate * 8);
  const send = (start, end) => {
    for (let offset = start; offset < end; offset += 997) {
      segments.push(pcm.slice(offset, Math.min(offset + 997, end)).buffer);
    }
  };
  const pause = Math.floor(audioSampleRate * 5.5);
  send(0, pause);
  assert.equal(ranges.length, 1);
  const [first] = ranges;
  assert.ok(first.offset > 1.79 * bytesPerSecond && first.offset < 2 * bytesPerSecond);
  assert.ok(first.offset + first.length >= 5 * bytesPerSecond);
  assert.ok(first.offset + first.length < pause * 2);
  send(pause, pcm.length);
  assert.equal(ranges.length, 1);
  segments.finish();
  assert.equal(ranges.length, 2);
  const second = ranges[1];
  assert.ok(second.offset > 7.79 * bytesPerSecond && second.offset < 8 * bytesPerSecond);
  assert.equal(second.offset + second.length, pcm.byteLength);
});

test('file processing skips silence and keeps both phrases in one short clip', () => {
  const segments = new SpeechSegments({ compactPauses: true });
  assert.deepEqual(feed(segments, 3, 0), []);
  assert.deepEqual(feed(segments, 1, .06), []);
  assert.deepEqual(feed(segments, 4, 0), []);
  assert.deepEqual(feed(segments, 1, .1), []);
  assert.deepEqual(feed(segments, 3, 0), []);
  const clip = segments.flush();
  assert.ok(clip.length < 2.55 * audioSampleRate);
  assert.ok(segments.clipRange.start > 2.8 && segments.clipRange.start < 3);
  assert.equal(segments.clipRange.end, 9.16);
  assert.equal(clip.filter(sample => sample === Math.round(.06 * 32767)).length, audioSampleRate);
  assert.equal(clip.filter(sample => sample === Math.round(.1 * 32767)).length, audioSampleRate);
});

test('file processing starts a fresh clip at a pause near the upload limit', () => {
  const segments = new SpeechSegments({ compactPauses: true });
  assert.deepEqual(feed(segments, 6.5, .06), []);
  const [clip, ...extra] = feed(segments, 4, 0);
  assert.ok(clip.length < maxClipSeconds * audioSampleRate);
  assert.deepEqual(extra, []);
  assert.equal(segments.flush(), undefined);
});
