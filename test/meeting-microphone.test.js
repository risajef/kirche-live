import assert from 'node:assert/strict';
import test from 'node:test';
import { startMeetingMicrophone } from '../public/meeting-microphone.js';

test('MP-05 uses native capture in Android and flushes the final PCM before saving', async t => {
  const packets = [];
  let stopped = false;
  const android = {
    startMeetingMicrophone(id) {
      queueMicrotask(() => {
        window.kircheMeetingMic(id, 'ready', '');
        window.kircheMeetingMic(id, 'audio', 'AQACAA==');
      });
    },
    stopMeetingMicrophone(id) {
      stopped = true;
      queueMicrotask(() => {
        window.kircheMeetingMic(id, 'audio', 'AwAEAA==');
        window.kircheMeetingMic(id, 'done', '');
      });
    },
  };
  globalThis.window = { KircheLiveAndroid: android };
  t.after(() => { delete globalThis.window; });
  const microphone = await startMeetingMicrophone(pcm => packets.push(...new Int16Array(pcm)), assert.fail);
  await microphone.stop();
  assert.equal(stopped, true);
  assert.deepEqual(packets, [1, 2, 3, 4]);
  assert.equal(window.kircheMeetingMic, undefined);
});

test('MP-05 Android permission errors stop before browser capture is requested', async t => {
  globalThis.window = {
    KircheLiveAndroid: {
      startMeetingMicrophone(id) {
        window.kircheMeetingMic(id, 'error', 'Erlaube Kirche Live den Mikrofonzugriff in den Android-Einstellungen.');
        window.kircheMeetingMic(id, 'done', '');
      },
    },
  };
  t.after(() => { delete globalThis.window; });
  await assert.rejects(startMeetingMicrophone(assert.fail, assert.fail), /Android-Einstellungen/);
  assert.equal(window.kircheMeetingMic, undefined);
});

test('a busy browser microphone retries without optional constraints and reports a readable error', async t => {
  const constraints = [];
  globalThis.window = { AudioWorkletNode: function () {} };
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: {
    async getUserMedia(options) {
      constraints.push(options);
      throw new DOMException('Could not start audio source', 'NotReadableError');
    },
  } });
  t.after(() => {
    delete globalThis.window;
    delete navigator.mediaDevices;
  });
  await assert.rejects(startMeetingMicrophone(assert.fail, assert.fail), /Mikrofon ist nicht verfügbar/);
  assert.deepEqual(constraints, [{ audio: { channelCount: 1, echoCancellation: false } }, { audio: true }]);
});
