import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Mp3Encoder } from '@breezystack/lamejs';
import { encodeArchiveMp3, isArchiveMp3 } from '../mp3-encoder.js';
import { exportSession, importSession } from '../session-archive.js';
import { crc32 } from 'node:zlib';

function wave(rate) {
  const size = rate / 5;
  const wav = Buffer.alloc(44 + size * 2);
  wav.write('RIFF', 0);
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(size * 2, 40);
  for (let i = 0; i < size; i++) wav.writeInt16LE(Math.round(12000 * Math.sin(2 * Math.PI * 440 * i / rate)), 44 + 2 * i);
  return wav;
}

function azureMp3() {
  const encoder = new Mp3Encoder(1, 24000, 48);
  const pcm = Int16Array.from({ length: 4800 }, (_, i) => Math.round(12000 * Math.sin(2 * Math.PI * 440 * i / 24000)));
  return Buffer.concat([Buffer.from(encoder.encodeBuffer(pcm)), Buffer.from(encoder.flush())]);
}

test('OS-08 embedded MP3 encoder handles recording and OpenAI WAV sample rates', async () => {
  for (const rate of [16000, 24000]) {
    const mp3 = await encodeArchiveMp3(wave(rate), 'audio/wav');
    assert.ok(isArchiveMp3(mp3, 1));
    assert.ok(mp3.length > 192);
  }
  await assert.rejects(encodeArchiveMp3(Buffer.from('bad'), 'audio/wav'), { status: 422 });
  await assert.rejects(encodeArchiveMp3(wave(16000), 'audio/wav', AbortSignal.abort()));
});

test('OS-08 Azure MP3 passes through without transcoding and optional metadata is removed', async () => {
  const mp3 = azureMp3();
  assert.ok(isArchiveMp3(mp3));
  assert.ok(!isArchiveMp3(mp3, 1));
  const id3 = Buffer.from([0x49, 0x44, 0x33, 3, 0, 0, 0, 0, 0, 2, 0, 0]);
  const trailer = Buffer.alloc(128);
  trailer.write('TAG');
  assert.deepEqual(await encodeArchiveMp3(Buffer.concat([id3, mp3, trailer]), 'audio/mpeg'), mp3);
  await assert.rejects(encodeArchiveMp3(mp3.subarray(0, -1), 'audio/mpeg'), { status: 422 });
});

test('OS-08 mixed bitrate and previous v1 archives remain independently playable', async () => {
  const speech = azureMp3();
  const saved = { id: 'test', title: 'Test', source: 'de', created: 1, updated: 1, languages: ['en'] };
  const store = {
    archiveClips: () => [0, 1].map(idx => ({ idx, seconds: .2, characters: 5, caption: JSON.stringify({ index: idx, text: 'Hallo', translations: { en: 'Hello' }, hasAudio: true }) })),
    audio: () => wave(16000),
    archiveSpeech: (_, idx) => [{ language: 'en', audio: idx ? wave(24000) : speech, type: idx ? 'audio/wav' : 'audio/mpeg' }],
  };
  const archive = await exportSession(store, saved);
  const decoded = importSession(archive, ['de'], ['de', 'en']);
  assert.deepEqual(decoded.clips[0].speech[0].audio, speech);
  assert.ok(isArchiveMp3(decoded.clips[1].speech[0].audio, 1));

  // Construct a legacy manifest in an all-64-kbit/s archive, recomputing CRC.
  const legacy = await exportSession({ ...store, archiveSpeech: () => [] }, saved);
  const firstLength = legacy.readUInt32LE(18), start = 30 + legacy.readUInt16LE(26);
  const json = legacy.subarray(start, start + firstLength);
  const pos = json.indexOf(Buffer.from('"version": 2')) + '"version": '.length;
  assert.ok(pos >= '"version": '.length);
  json[pos] = 0x31;
  const crc = crc32(json);
  legacy.writeUInt32LE(crc, 14);
  const central = legacy.readUInt32LE(legacy.length - 6);
  legacy.writeUInt32LE(crc, central + 16);
  assert.equal(importSession(legacy, ['de'], ['de', 'en']).clips.length, 2);
});
