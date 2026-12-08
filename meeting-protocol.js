import { randomBytes, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream, openAsBlob } from 'node:fs';
import { mkdir, open, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { openaiTranscriber } from './providers.js';
import { sessionTitle } from './session-title.js';
import { analysisWindowBytes, bytesPerSecond, maximumChunkBytes, maximumRecordingBytes, wavHeader } from './public/meeting-audio.js';

const maximumBytes = 64 * 1024 * 1024;
const openaiFileLimit = 24_000_000;
const audioTypes = new Map([
  ['audio/wav', 'wav'], ['audio/mpeg', 'mp3'], ['audio/flac', 'flac'], ['audio/ogg', 'ogg'],
]);
const model = 'MAI-Transcribe-2.5';

class MeetingError extends Error {
  constructor(status, message) {
    super(message);
    this.name = 'MeetingError';
    this.status = status;
  }
}

function meetingJson(response, data, status = 200) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(data));
}

export function meetingProtocol(root, environment, summaryPrompt, fetcher = fetch) {
  const pending = new Set();
  const previews = new Set();
  const playback = new Map();
  const directory = id => join(root, id);
  const audioPath = meeting => join(directory(meeting.id), 'audio.' + audioTypes.get(meeting.type));

  async function writeJson(target, data) {
    const temp = target + '.' + randomUUID();
    try {
      await writeFile(temp, JSON.stringify(data), { mode: 0o600 });
      await rename(temp, target);
    } finally {
      await rm(temp, { force: true });
    }
  }

  const save = meeting => writeJson(join(directory(meeting.id), 'meeting.json'), meeting);
  async function cachedTurns(target, transcribeWindow) {
    try {
      return JSON.parse(await readFile(target, 'utf8'));
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    const turns = await transcribeWindow();
    await writeJson(target, turns);
    return turns;
  }

  async function get(id) {
    try {
      return JSON.parse(await readFile(join(directory(id), 'meeting.json'), 'utf8'));
    } catch (error) {
      if (error.code === 'ENOENT') throw new MeetingError(404, 'Protokoll nicht gefunden.');
      throw error;
    }
  }

  async function transcribe(audio, type, diarization, useOpenAI) {
    const env = environment();
    if (useOpenAI) {
      const key = env.OPENAI_STT_API_KEY || env.OPENAI_API_KEY || env.MT_LLM_API_KEY;
      if (!key) throw new MeetingError(503, 'Hinterlege einen OpenAI API-Schlüssel in den Anbietereinstellungen.');
      if (audio.size > openaiFileLimit) throw new MeetingError(413, 'Importiere diese Aufnahme erneut, um sie in Abschnitten zu transkribieren.');
      try {
        const text = await openaiTranscriber(key, fetcher).run({
          audio, type, filename: 'sitzung.' + audioTypes.get(type),
          signal: AbortSignal.timeout(120_000), timeout: 120_000,
        });
        return text ? [{ text, speaker: 'Unbekannt', start: 0 }] : [];
      } catch {
        throw new MeetingError(502, 'OpenAI konnte das Audio nicht transkribieren. Prüfe den API-Schlüssel und das Audioformat.');
      }
    }
    if (!env.AZURE_SPEECH_ENDPOINT || !env.AZURE_SPEECH_KEY) {
      throw new MeetingError(503, 'Hinterlege unter Anbieterschlüssel die Azure-Speech-Ressourcenadresse und ihren Schlüssel.');
    }
    const form = new FormData();
    form.set('audio', audio, 'sitzung.' + audioTypes.get(type));
    form.set('definition', JSON.stringify({
      enhancedMode: { enabled: true, model, modelOptions: { timestamps: 'segment' } },
      diarization: { enabled: diarization },
    }));
    let result;
    try {
      const response = await fetcher(env.AZURE_SPEECH_ENDPOINT.replace(/\/+$/, '') +
        '/speechtotext/transcriptions:transcribe?api-version=2025-10-15', {
        method: 'POST', headers: { 'Ocp-Apim-Subscription-Key': env.AZURE_SPEECH_KEY },
        body: form, redirect: 'error', signal: AbortSignal.timeout(300_000),
      });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      result = await response.json();
    } catch {
      throw new MeetingError(502, 'MAI-Transcribe 2.5 konnte das Audio nicht verarbeiten. Prüfe die Azure-Speech-Ressource und das Audioformat.');
    }

    if (!Array.isArray(result.phrases)) throw new MeetingError(502, 'Azure hat keine Sprecherabschnitte geliefert.');
    return result.phrases.filter(turn => typeof turn.text === 'string' && turn.text.trim()).map(turn => ({
      speaker: Number.isInteger(turn.speaker) ? 'Sprecher ' + turn.speaker : 'Unbekannt',
      start: Number.isFinite(turn.offsetMilliseconds) ? Math.max(0, turn.offsetMilliseconds) : 0,
      text: turn.text.trim(),
    })).sort((a, b) => a.start - b.start);
  }

  async function audioWindow(file, start, bytes) {
    const pcm = new Uint8Array(bytes);
    const stream = await open(file, 'r');
    try {
      let length = 0;
      while (length < bytes) {
        const { bytesRead } = await stream.read(pcm, length, bytes - length, 44 + start + length);
        if (!bytesRead) throw new MeetingError(400, 'Dieser Audioabschnitt ist nicht vollständig.');
        length += bytesRead;
      }
    } finally {
      await stream.close();
    }
    return new Blob([wavHeader(bytes), pcm], { type: 'audio/wav' });
  }

  async function analyze(meeting) {
    const file = audioPath(meeting);
    const useOpenAI = environment().PROVIDER_PRESET === 'openai';
    if (!meeting.incremental) {
      meeting.turns = await transcribe(await openAsBlob(file, { type: meeting.type }), meeting.type, true, useOpenAI);
    } else {
      const bytes = (await stat(file)).size - 44;
      if (bytes <= 0) throw new MeetingError(409, 'Diese Sitzung enthält noch kein Audio.');
      const turns = [];
      const windowBytes = useOpenAI ? 10 * 60 * bytesPerSecond : analysisWindowBytes;
      const prefix = useOpenAI ? 'analysis-openai-' : 'analysis-';
      for (let start = 0; start < bytes; start += windowBytes) {
        const window = start / windowBytes + 1;
        const size = Math.min(windowBytes, bytes - start);
        const target = join(directory(meeting.id), prefix + start + '-' + size + '.json');
        const part = await cachedTurns(target, async () => transcribe(await audioWindow(file, start, size), 'audio/wav', true, useOpenAI));
        turns.push(...part.map(turn => ({
          ...turn, start: turn.start + start / bytesPerSecond * 1000,
          speaker: bytes > windowBytes ? `Teil ${window} · ${turn.speaker}` : turn.speaker,
        })));
      }
      meeting.turns = turns;
    }
    meeting.analyzed = true;
    await save(meeting);
  }

  async function append(meeting, request, length, offset) {
    if (!meeting.incremental || meeting.finished || meeting.analyzed) throw new MeetingError(409, 'Die Aufnahme ist bereits abgeschlossen.');
    if (!Number.isSafeInteger(length) || length < 2 || length > maximumChunkBytes || length % 2 ||
        !Number.isSafeInteger(offset) || offset < 0 || offset % 2 || offset + length > maximumRecordingBytes) {
      throw new MeetingError(400, 'Ungültiger Audioabschnitt.');
    }
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const audio = Buffer.concat(chunks);
    if (audio.length !== length) throw new MeetingError(400, 'Die Audioübertragung war unvollständig.');
    const file = await open(audioPath(meeting), 'r+');
    try {
      const stored = (await file.stat()).size - 44;
      if (offset < stored && offset + length <= stored) {
        const existing = Buffer.alloc(length);
        await file.read(existing, 0, length, 44 + offset);
        if (audio.equals(existing)) {
          await file.write(wavHeader(stored), 0, 44, 0);
          return offset + length;
        }
      }
      if (offset !== stored) throw new MeetingError(409, 'Der Audioabschnitt passt nicht zum gespeicherten Stand.');
      try {
        let written = 0;
        while (written < length) written += (await file.write(audio, written, length - written, 44 + offset + written)).bytesWritten;
        await file.write(wavHeader(offset + length), 0, 44, 0);
      } catch (error) {
        await file.truncate(44 + stored);
        await file.write(wavHeader(stored), 0, 44, 0);
        throw error;
      }
      return offset + length;
    } finally {
      await file.close();
    }
  }

  async function preview(meeting, start, length) {
    const file = audioPath(meeting);
    if (meeting.mode !== 'live' || start < 0 || !Number.isSafeInteger(start) || start % 2 ||
        length < 2 || !Number.isSafeInteger(length) || length > maximumChunkBytes || length % 2 ||
        start + length > (await stat(file)).size - 44) throw new MeetingError(400, 'Ungültiger Live-Abschnitt.');
    const target = join(directory(meeting.id), 'preview-' + start + '.json');
    return cachedTurns(target, async () => {
      const audio = await audioWindow(file, start, length);
      return (await transcribe(audio, 'audio/wav', false, meeting.liveProvider === 'openai')).map(turn => ({
        text: turn.text, speaker: 'Live', start: turn.start + start / bytesPerSecond * 1000,
      }));
    });
  }

  async function details(meeting) {
    if (meeting.incremental) meeting.audioBytes = (await stat(audioPath(meeting))).size - 44;
    if (meeting.mode === 'live' && !meeting.analyzed) {
      const entries = (await readdir(directory(meeting.id))).filter(name => /^preview-\d+\.json$/.test(name));
      entries.sort((a, b) => Number(a.slice(8, -5)) - Number(b.slice(8, -5)));
      meeting.liveTurns = (await Promise.all(entries.map(async name =>
        JSON.parse(await readFile(join(directory(meeting.id), name), 'utf8'))))).flat();
    }
    return meeting;
  }

  async function draft(meeting) {
    const turns = meeting.mode === 'live' && !meeting.analyzed ? (await details(meeting)).liveTurns : meeting.turns;
    if (!turns.length) throw new MeetingError(409, 'Für den Entwurf braucht es ein Transkript.');
    const env = environment();
    const base = (env.MT_LLM_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, '');
    const key = env.MT_LLM_API_KEY || (base === 'https://api.openai.com/v1' && (env.OPENAI_API_KEY || env.OPENAI_STT_API_KEY));
    if (!key || !env.MT_LLM_MODEL) throw new MeetingError(503, 'Konfiguriere Schlüssel und Modell für das LLM in .env.');
    const transcript = JSON.stringify(turns.map((turn, index) => ({ source: index + 1, ...turn })));
    if (transcript.length > 180_000) throw new MeetingError(413, 'Das Transkript ist zu lang für einen einzelnen Entwurf.');
    try {
      const response = await fetcher(base + '/chat/completions', {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(90_000),
        headers: { 'Content-Type': 'application/json', ...(
          env.MT_LLM_AUTH_HEADER === 'api-key' ? { 'api-key': key } : { Authorization: 'Bearer ' + key }) },
        body: JSON.stringify({ model: env.MT_LLM_MODEL, messages: [
          { role: 'system', content: (await summaryPrompt()).trim() },
          { role: 'user', content: transcript },
        ] }),
      });
      if (!response.ok) throw new Error();
      const result = await response.json();
      const draft = JSON.parse(result.choices[0].message.content.replace(/^```(?:json)?\s*|\s*```$/g, ''));
      const groups = ['decisions', 'tasks', 'openQuestions'];
      return Object.fromEntries(groups.map(group => [group, draft[group].filter(item =>
        typeof item?.text === 'string' && Number.isInteger(item.source) && turns[item.source - 1]
      ).slice(0, 40).map(({ source, text }) => ({ source, text: text.trim().slice(0, 600) }))]));
    } catch {
      throw new MeetingError(502, 'Das LLM konnte keinen lesbaren Entwurf erstellen.');
    }
  }

  const handle = async (request, response, path) => {
    const method = request.method;
    const url = new URL(request.url, 'http://localhost');
    const length = Number(request.headers['content-length']);
    if (path === '/api/meetings/preferences' && method === 'GET') {
      const openai = environment().PROVIDER_PRESET === 'openai';
      const name = openai ? 'OpenAI' : 'Azure Speech';
      return meetingJson(response, { liveProvider: name, precisionProvider: name, diarization: !openai });
    }
    if (path === '/api/meetings' && method === 'GET') {
      await mkdir(root, { recursive: true, mode: 0o700 });
      const ids = (await readdir(root)).filter(id => /^[a-f0-9-]{36}$/.test(id));
      const meetings = await Promise.all(ids.map(id => get(id).catch(error => {
        if (error.status !== 404) throw error;
      })));
      return meetingJson(response, { meetings: meetings.filter(Boolean)
        .map(({ id, title, created }) => ({ id, title, created })).sort((a, b) => b.created - a.created) });
    }
    if (path === '/api/meetings/capture' && method === 'POST') {
      const mode = url.searchParams.get('mode');
      if (!['live', 'precise'].includes(mode)) throw new MeetingError(400, 'Wähle einen gültigen Aufnahmemodus.');
      const created = Date.now();
      const title = sessionTitle('Sitzung', url.searchParams.get('title'), created);
      const meeting = { id: randomUUID(), title, mode, type: 'audio/wav', created,
        liveProvider: environment().PROVIDER_PRESET === 'openai' ? 'openai' : 'azure',
        incremental: true, analyzed: false, turns: [], notes: '', audioBytes: 0 };
      await mkdir(directory(meeting.id), { recursive: true, mode: 0o700 });
      await writeFile(audioPath(meeting), wavHeader(0), { mode: 0o600 });
      await save(meeting);
      return meetingJson(response, meeting, 201);
    }
    if (path === '/api/meetings' && method === 'POST') {
      const type = request.headers['content-type'];
      if (!audioTypes.has(type)) throw new MeetingError(400, 'Verwende WAV, MP3, FLAC oder Ogg.');
      if (!Number.isSafeInteger(length) || length < 1 || length > maximumBytes) {
        throw new MeetingError(413, 'Die Audiodatei muss zwischen 1 Byte und 64 MB gross sein.');
      }
      const created = Date.now();
      const title = sessionTitle('Sitzung', url.searchParams.get('title'), created);
      const meeting = { id: randomUUID(), title, type, created, analyzed: false, turns: [], notes: '' };
      await mkdir(directory(meeting.id), { recursive: true, mode: 0o700 });
      try {
        await pipeline(request, createWriteStream(audioPath(meeting), { flags: 'wx', mode: 0o600 }));
        if ((await stat(audioPath(meeting))).size !== length) throw new MeetingError(400, 'Die Audioübertragung war unvollständig.');
        await save(meeting);
      } catch (error) {
        await rm(directory(meeting.id), { recursive: true, force: true });
        throw error;
      }
      return meetingJson(response, meeting, 201);
    }
    const route = /^\/api\/meetings\/([a-f0-9-]{36})(?:\/(audio|analyze|draft|chunk|finish|preview|playback))?$/.exec(path);
    if (!route) throw new MeetingError(404, 'Protokoll nicht gefunden.');
    const [, id, action] = route;
    if (method === 'GET' && (!action || action === 'audio')) {
      const meeting = await get(id);
      if (!action) return meetingJson(response, await details(meeting));
      const file = audioPath(meeting);
      const total = (await stat(file)).size;
      const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range || '');
      const start = range ? Number(range[1]) : 0;
      const end = range?.[2] ? Math.min(total - 1, Number(range[2])) : total - 1;
      if (start > end || (request.headers.range && !range)) {
        response.writeHead(416, { 'Content-Range': `bytes */${total}` });
        response.end();
        return;
      }
      response.writeHead(range ? 206 : 200, { 'Content-Type': meeting.type, 'Accept-Ranges': 'bytes',
        'Content-Length': end - start + 1, ...(range && { 'Content-Range': `bytes ${start}-${end}/${total}` }) });
      await pipeline(createReadStream(file, { start, end }), response);
      return;
    }
    if (method === 'POST' && action === 'playback') {
      await get(id);
      for (const [key, ticket] of playback) if (ticket.expiry < Date.now()) playback.delete(key);
      const token = randomBytes(24).toString('hex');
      playback.set(token, { id, expiry: Date.now() + 8 * 60 * 60_000 });
      return meetingJson(response, { url: `/api/meetings/${id}/audio?ticket=${token}` });
    }
    if (method === 'POST' && action === 'preview') {
      if (previews.has(id)) throw new MeetingError(409, 'Die Live-Transkription verarbeitet bereits einen Abschnitt.');
      previews.add(id);
      try {
        return meetingJson(response, { turns: await preview(await get(id), Number(url.searchParams.get('offset')),
          Number(url.searchParams.get('length'))) });
      } finally { previews.delete(id); }
    }
    if (method !== 'POST' || action === 'audio') throw new MeetingError(405, 'Methode nicht verfügbar.');
    if (pending.has(id)) throw new MeetingError(409, 'Dieses Protokoll wird gerade verarbeitet.');
    pending.add(id);
    try {
      const meeting = await get(id);
      if (action === 'chunk') {
        return meetingJson(response, { offset: await append(meeting, request, length, Number(url.searchParams.get('offset'))) });
      }
      if (action === 'finish') {
        if (!meeting.incremental) throw new MeetingError(409, 'Die Aufnahme ist bereits abgeschlossen.');
        if ((await stat(audioPath(meeting))).size <= 44) throw new MeetingError(400, 'Die Aufnahme enthält kein Audio.');
        meeting.finished = true;
        await save(meeting);
        return meetingJson(response, await details(meeting));
      }
      if (action === 'draft') return meetingJson(response, await draft(meeting));
      if (action === 'analyze') {
        if (!meeting.analyzed) await analyze(meeting);
      } else {
        if (!Number.isSafeInteger(length) || length < 1 || length > 2_000_000) throw new MeetingError(413, 'Protokoll zu gross.');
        const parts = [];
        for await (const part of request) parts.push(part);
        let edits;
        try {
          edits = JSON.parse(Buffer.concat(parts));
          if (typeof edits.notes !== 'string' || edits.notes.length > 100_000 ||
              !Array.isArray(edits.speakers) || edits.speakers.length !== meeting.turns.length ||
              edits.speakers.some(name => typeof name !== 'string' || !name.trim() || name.length > 120)) throw new Error();
        } catch {
          throw new MeetingError(400, 'Ungültige Protokolländerungen.');
        }
        meeting.notes = edits.notes;
        meeting.turns.forEach((turn, i) => { turn.speaker = edits.speakers[i].trim(); });
        await save(meeting);
      }
      return meetingJson(response, await details(meeting));
    } finally {
      pending.delete(id);
    }
  };
  handle.hasPlaybackTicket = (request, path) => {
    if (request.method !== 'GET') return false;
    const id = /^\/api\/meetings\/([a-f0-9-]{36})\/audio$/.exec(path)?.[1];
    if (!id) return false;
    const token = new URL(request.url, 'http://localhost').searchParams.get('ticket');
    const ticket = playback.get(token);
    return ticket?.id === id && ticket.expiry >= Date.now();
  };
  return handle;
}
