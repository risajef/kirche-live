// MP3 encoding is bundled in the desktop executable, without a child process.
// LAME is distributed under the LGPL; see README and THIRD-PARTY-LICENSES.txt.
import { Mp3Encoder } from '@breezystack/lamejs';
import { setImmediate } from 'node:timers/promises';

const sampleRate = 24_000;
const maxSegmentBytes = 2 * 1024 * 1024;
const failure = () => Object.assign(new Error('MP3-Konvertierung fehlgeschlagen: nicht unterstütztes oder beschädigtes Audio.'), { status: 422 });
const bitrate = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0];

// All tracks use MPEG-2 Layer III mono at 24 kHz. Bitrates may vary within
// the same track (e.g. 48 kbit/s Azure speech and 64 kbit/s encoded PCM).
function frameLength(data, pos) {
  if (pos + 4 > data.length || data[pos] !== 0xff || (data[pos + 1] & 0xfe) !== 0xf2 ||
      (data[pos + 2] & 0x0c) !== 0x04 || (data[pos + 3] & 0xc0) !== 0xc0) return 0;
  const kbps = bitrate[data[pos + 2] >> 4];
  return kbps ? 3 * kbps + ((data[pos + 2] >> 1) & 1) : 0;
}

function firstTag(data, pos) {
  // MPEG-2 mono side information occupies nine bytes after the header/CRC.
  const side = pos + 4 + (data[pos + 1] & 1 ? 0 : 2) + 9;
  const tag = data.toString('ascii', side, side + 4);
  return tag === 'Xing' || tag === 'Info' || data.toString('ascii', pos + 36, pos + 40) === 'VBRI';
}

export function isArchiveMp3(data, version = 2) {
  if (!data.length || data.length > maxSegmentBytes || firstTag(data, 0)) return false;
  for (let pos = 0; pos < data.length;) {
    const length = frameLength(data, pos);
    if (!length || pos + length > data.length || (version === 1 && (length !== 192 || data[pos + 2] !== 0x84))) return false;
    pos += length;
  }
  return true;
}

// Azure's configured output already uses the required sample rate/channel
// layout. Strip optional file-level metadata, not the audio frames themselves.
function cleanMp3(input) {
  let start = 0, end = input.length;
  if (input.toString('ascii', 0, 3) === 'ID3') {
    if (input.length < 10 || ![2, 3, 4].includes(input[3]) ||
        [...input.subarray(6, 10)].some(byte => byte & 0x80)) throw failure();
    start = 10 + [...input.subarray(6, 10)].reduce((length, byte) => length * 128 + byte, 0);
    if (input[3] === 4 && input[5] & 0x10) start += 10;
  }
  if (end >= 128 && input.toString('ascii', end - 128, end - 125) === 'TAG') end -= 128;
  if (start >= end) throw failure();
  const length = frameLength(input, start);
  if (length && start + length <= end && firstTag(input, start)) start += length;
  const data = input.subarray(start, end);
  if (!isArchiveMp3(data)) throw failure();
  return data;
}

// The local archive and OpenAI TTS store canonical 16-bit mono PCM WAVs
// at 16 kHz and 24 kHz respectively.
function pcmWave(input) {
  if (input.length <= 44 || input.length > 6 * 1024 * 1024 ||
      input.toString('ascii', 0, 4) !== 'RIFF' || input.readUInt32LE(4) !== input.length - 8 ||
      input.toString('ascii', 8, 16) !== 'WAVEfmt ' || input.readUInt32LE(16) !== 16 ||
      input.readUInt16LE(20) !== 1 || input.readUInt16LE(22) !== 1 ||
      ![16_000, 24_000].includes(input.readUInt32LE(24)) || input.readUInt16LE(32) !== 2 ||
      input.readUInt16LE(34) !== 16 || input.toString('ascii', 36, 40) !== 'data' ||
      input.readUInt32LE(40) !== input.length - 44 || (input.length - 44) % 2) throw failure();
  const rate = input.readUInt32LE(24);
  const count = (input.length - 44) / 2;
  const samples = new Int16Array(Math.round(count * sampleRate / rate));
  for (let i = 0; i < samples.length; i++) {
    const position = i * rate / sampleRate;
    const left = Math.min(count - 1, Math.floor(position));
    const right = Math.min(count - 1, left + 1);
    const a = input.readInt16LE(44 + 2 * left);
    const b = input.readInt16LE(44 + 2 * right);
    samples[i] = Math.round(a + (b - a) * (position - left));
  }
  return samples;
}

export async function encodeArchiveMp3(audio, type, signal) {
  signal?.throwIfAborted();
  // Yield even on MP3 passthrough so long exports remain cancellable.
  await setImmediate(undefined, { signal });
  const input = Buffer.from(audio);
  if (type === 'audio/mpeg') return cleanMp3(input);
  if (type !== 'audio/wav') throw failure();
  const samples = pcmWave(input);
  const encoder = new Mp3Encoder(1, sampleRate, 64);
  const chunks = [];
  for (let i = 0; i < samples.length; i += 1152) {
    chunks.push(Buffer.from(encoder.encodeBuffer(samples.subarray(i, i + 1152))));
    if (i && i % (1152 * 64) === 0) await setImmediate(undefined, { signal });
  }
  chunks.push(Buffer.from(encoder.flush()));
  const data = Buffer.concat(chunks);
  if (!isArchiveMp3(data, 1)) throw failure();
  return data;
}
