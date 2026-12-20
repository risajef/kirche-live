// Portable, versioned ZIP with stored entries (MP3 is already compressed).
import { spawn } from 'node:child_process';
import { crc32 } from 'node:zlib';

export const maxArchiveBytes = 256 * 1024 * 1024;
const invalid = () => Object.assign(new Error('Ungültiges oder nicht unterstütztes Sitzungsarchiv.'), { status: 400 });
const tooLarge = () => Object.assign(new Error('Das Sitzungsarchiv überschreitet 256 MiB.'), { status: 413 });

function headers(name, data, offset) {
  const filename = Buffer.from(name);
  const crc = crc32(data);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(33, 12); // 1980-01-01
  local.writeUInt32LE(crc, 14);
  local.writeUInt32LE(data.length, 18);
  local.writeUInt32LE(data.length, 22);
  local.writeUInt16LE(filename.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50);
  central.writeUInt16LE(20, 4);
  local.copy(central, 6, 4, 30);
  central.writeUInt32LE(offset, 42);
  return { local: Buffer.concat([local, filename]), central: Buffer.concat([central, filename]) };
}

function directory(entries, offset) {
  const central = Buffer.concat(entries);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(central.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([central, end]);
}

function zip(files) {
  const chunks = [], entries = [];
  let offset = 0;
  for (const [name, data] of files) {
    const entry = headers(name, data, offset);
    chunks.push(entry.local, data);
    entries.push(entry.central);
    offset += entry.local.length + data.length;
  }
  const ending = directory(entries, offset);
  if (offset + ending.length > maxArchiveBytes) throw tooLarge();
  return Buffer.concat([...chunks, ending]);
}

function unzip(file) {
  if (file.length > maxArchiveBytes) throw tooLarge();
  const files = new Map(), entries = [];
  let pos = 0;
  while (pos + 30 <= file.length && file.readUInt32LE(pos) === 0x04034b50) {
    const size = file.readUInt32LE(pos + 18), length = file.readUInt16LE(pos + 26);
    const start = pos + 30 + length, end = start + size;
    if (length > 100 || end > file.length || entries.length >= 256) throw invalid();
    const name = file.toString('utf8', pos + 30, start);
    if (!/^(session\.json|recording\.mp3|tts\/[a-zA-Z0-9-]+\.mp3)$/.test(name) || files.has(name)) throw invalid();
    const data = file.subarray(start, end);
    const expected = headers(name, data, pos);
    if (!file.subarray(pos, start).equals(expected.local)) throw invalid();
    entries.push(expected.central);
    files.set(name, data);
    pos = end;
  }
  if (!file.subarray(pos).equals(directory(entries, pos))) throw invalid();
  return files;
}

// Each encoded chunk consists of independent CBR MP3 frames, without tags or
// a Xing header. Concatenating chunks therefore produces an ordinary MP3 track,
// while the manifest's byte ranges allow independent playback after import.
function normalizedMp3(data) {
  if (!data.length || data.length % 192) return false;
  for (let i = 0; i < data.length; i += 192) {
    if (data[i] !== 0xff || (data[i + 1] & 0xfe) !== 0xf2 ||
        data[i + 2] !== 0x84 || (data[i + 3] & 0xc0) !== 0xc0) return false;
  }
  return true;
}

async function mp3(audio, type, ffmpeg, signal) {
  const input = Buffer.from(audio);
  if (type === 'audio/mpeg' && normalizedMp3(input)) return input;
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpeg, ['-nostdin', '-hide_banner', '-loglevel', 'error',
      '-protocol_whitelist', 'pipe', '-f', type === 'audio/mpeg' ? 'mp3' : 'wav', '-i', 'pipe:0',
      '-map', '0:a:0', '-ac', '1', '-ar', '24000', '-c:a', 'libmp3lame', '-b:a', '64k',
      '-write_xing', '0', '-id3v2_version', '0', '-f', 'mp3', 'pipe:1'],
    { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true, signal });
    const chunks = [];
    let size = 0;
    const timer = setTimeout(() => child.kill(), 30_000);
    child.stdin.on('error', () => {});
    child.stdout.on('data', chunk => {
      size += chunk.length;
      if (size > 2 * 1024 * 1024) child.kill();
      else chunks.push(chunk);
    });
    child.on('error', error => {
      clearTimeout(timer);
      reject(Object.assign(new Error(error.code === 'ENOENT'
        ? 'Für den MP3-Export muss FFmpeg installiert und im PATH verfügbar sein.'
        : 'MP3-Konvertierung fehlgeschlagen.'), { status: 503 }));
    });
    child.on('close', code => {
      clearTimeout(timer);
      const data = Buffer.concat(chunks);
      if (code === 0 && normalizedMp3(data)) resolve(data);
      else reject(Object.assign(new Error('MP3-Konvertierung fehlgeschlagen.'), { status: 422 }));
    });
    child.stdin.end(input);
  });
}

export async function exportSession(store, saved, { ffmpeg = 'ffmpeg', signal } = {}) {
  const tracks = new Map();
  let total = 0;
  async function append(name, audio, type) {
    if (!audio?.length) return null;
    const data = await mp3(audio, type, ffmpeg, signal);
    total += data.length;
    if (total > maxArchiveBytes) throw tooLarge();
    if (!tracks.has(name)) tracks.set(name, { chunks: [], size: 0 });
    const track = tracks.get(name);
    const range = { offset: track.size, length: data.length };
    track.chunks.push(data);
    track.size += data.length;
    return range;
  }
  const clips = [];
  for (const clip of store.archiveClips(saved.id)) {
    signal?.throwIfAborted();
    const audio = store.audio(saved.id, clip.idx);
    const caption = clip.caption ? JSON.parse(clip.caption) : null;
    const recording = await append('recording.mp3', audio, originalType(audio));
    const speech = {};
    for (const { language, audio, type } of store.archiveSpeech(saved.id, clip.idx)) {
      speech[language] = await append('tts/' + language + '.mp3', audio, type);
    }
    clips.push({ index: clip.idx, seconds: clip.seconds, characters: clip.characters, caption, recording, speech });
  }
  const manifest = { format: 'kirche-live-session', version: 1,
    session: { title: saved.title, source: saved.source, created: saved.created, updated: saved.updated, languages: saved.languages },
    clips };
  const files = new Map([['session.json', Buffer.from(JSON.stringify(manifest, null, 2))]]);
  for (const [name, track] of tracks) files.set(name, Buffer.concat(track.chunks, track.size));
  return zip(files);
}

export function originalType(audio) {
  return audio?.[0] === 0xff ? 'audio/mpeg' : 'audio/wav';
}

const object = value => value && typeof value === 'object' && !Array.isArray(value);
const integer = (value, max) => Number.isSafeInteger(value) && value >= 0 && value <= max;
const validText = (value, max) => typeof value === 'string' && value.length <= max;

export function importSession(file, sources, languages) {
  const files = unzip(file);
  let manifest;
  try { manifest = JSON.parse(files.get('session.json').toString('utf8')); } catch { throw invalid(); }
  const session = manifest?.session;
  const validLanguages = list => Array.isArray(list) && list.length <= languages.length &&
    new Set(list).size === list.length && list.every(code => languages.includes(code));
  if (manifest?.format !== 'kirche-live-session' || manifest.version !== 1 || !object(session) ||
      !sources.includes(session.source) || !validText(session.title, 120) ||
      !integer(session.created, 8.64e15) || !integer(session.updated, 8.64e15) ||
      !validLanguages(session.languages) || !Array.isArray(manifest.clips) || manifest.clips.length > 100_000) throw invalid();
  const offsets = new Map();
  function take(name, range) {
    const data = files.get(name), offset = offsets.get(name) || 0;
    if (!data || !object(range) || range.offset !== offset || !integer(range.length, 2 * 1024 * 1024) ||
        !range.length || offset + range.length > data.length) throw invalid();
    const chunk = data.subarray(offset, offset + range.length);
    if (!normalizedMp3(chunk)) throw invalid();
    offsets.set(name, offset + range.length);
    return chunk;
  }
  let previous = -1;
  const clips = manifest.clips.map(clip => {
    if (!object(clip) || !integer(clip.index, 99_999_998) || clip.index <= previous ||
        !Number.isFinite(clip.seconds) || clip.seconds < 0 || clip.seconds > 8 ||
        !integer(clip.characters, 4_000 * languages.length) || !object(clip.speech)) throw invalid();
    previous = clip.index;
    const audio = clip.recording === null ? Buffer.alloc(0) : take('recording.mp3', clip.recording);
    let caption = null;
    if (clip.caption !== null) {
      const value = clip.caption;
      if (!object(value) || value.index !== clip.index || !validText(value.text, 4000) || !object(value.translations) ||
          Object.entries(value.translations).some(([code, text]) => !languages.includes(code) || !validText(text, 8000)) ||
          (value.requestedTargets !== undefined && !validLanguages(value.requestedTargets))) throw invalid();
      caption = { index: clip.index, text: value.text, translations: value.translations,
        requestedTargets: value.requestedTargets, hasAudio: Boolean(audio.length) };
    }
    const speech = Object.entries(clip.speech).map(([language, range]) => {
      if (!languages.includes(language) || !(language === session.source ? caption?.text : caption?.translations[language])) throw invalid();
      return { language, audio: take('tts/' + language + '.mp3', range), type: 'audio/mpeg' };
    });
    return { index: clip.index, seconds: clip.seconds, characters: clip.characters, caption, audio, speech };
  });
  for (const [name, data] of files) {
    if (name !== 'session.json' && offsets.get(name) !== data.length) throw invalid();
  }
  return { session, clips };
}
