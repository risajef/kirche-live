import { randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream, openAsBlob } from 'node:fs';
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';

const maximumBytes = 64 * 1024 * 1024;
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
  const directory = id => join(root, id);
  const audioPath = meeting => join(directory(meeting.id), 'audio.' + audioTypes.get(meeting.type));

  async function save(meeting) {
    const target = join(directory(meeting.id), 'meeting.json');
    const temp = target + '.' + randomUUID();
    try {
      await writeFile(temp, JSON.stringify(meeting), { mode: 0o600 });
      await rename(temp, target);
    } finally {
      await rm(temp, { force: true });
    }
  }

  async function get(id) {
    try {
      return JSON.parse(await readFile(join(directory(id), 'meeting.json'), 'utf8'));
    } catch (error) {
      if (error.code === 'ENOENT') throw new MeetingError(404, 'Protokoll nicht gefunden.');
      throw error;
    }
  }

  async function analyze(meeting) {
    const env = environment();
    if (!env.AZURE_SPEECH_ENDPOINT || !env.AZURE_SPEECH_KEY) {
      throw new MeetingError(503, 'Hinterlege unter Anbieterschlüssel die Azure-Speech-Ressourcenadresse und ihren Schlüssel.');
    }
    const form = new FormData();
    form.set('audio', await openAsBlob(audioPath(meeting), { type: meeting.type }), 'sitzung.' + audioTypes.get(meeting.type));
    form.set('definition', JSON.stringify({
      enhancedMode: { enabled: true, model, modelOptions: { timestamps: 'segment' } },
      diarization: { enabled: true },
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
    meeting.turns = result.phrases.filter(turn => typeof turn.text === 'string' && turn.text.trim()).map(turn => ({
      speaker: Number.isInteger(turn.speaker) ? 'Sprecher ' + turn.speaker : 'Unbekannt',
      start: Number.isFinite(turn.offsetMilliseconds) ? Math.max(0, turn.offsetMilliseconds) : 0,
      text: turn.text.trim(),
    })).sort((a, b) => a.start - b.start);
    meeting.analyzed = true;
    await save(meeting);
  }

  async function draft(meeting) {
    if (!meeting.turns.length) throw new MeetingError(409, 'Für den Entwurf braucht es ein Transkript.');
    const env = environment();
    const base = (env.MT_LLM_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, '');
    const key = env.MT_LLM_API_KEY || (base === 'https://api.openai.com/v1' && (env.OPENAI_API_KEY || env.OPENAI_STT_API_KEY));
    if (!key || !env.MT_LLM_MODEL) throw new MeetingError(503, 'Konfiguriere Schlüssel und Modell für das LLM in .env.');
    const transcript = JSON.stringify(meeting.turns.map((turn, index) => ({ source: index + 1, ...turn })));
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
        typeof item?.text === 'string' && Number.isInteger(item.source) && meeting.turns[item.source - 1]
      ).slice(0, 40).map(({ source, text }) => ({ source, text: text.trim().slice(0, 600) }))]));
    } catch {
      throw new MeetingError(502, 'Das LLM konnte keinen lesbaren Entwurf erstellen.');
    }
  }

  return async (request, response, path) => {
    const method = request.method;
    const url = new URL(request.url, 'http://localhost');
    const length = Number(request.headers['content-length']);
    if (path === '/api/meetings' && method === 'GET') {
      await mkdir(root, { recursive: true, mode: 0o700 });
      const ids = (await readdir(root)).filter(id => /^[a-f0-9-]{36}$/.test(id));
      const meetings = await Promise.all(ids.map(id => get(id).catch(error => {
        if (error.status !== 404) throw error;
      })));
      return meetingJson(response, { meetings: meetings.filter(Boolean)
        .map(({ id, title, created }) => ({ id, title, created })).sort((a, b) => b.created - a.created) });
    }
    if (path === '/api/meetings' && method === 'POST') {
      const type = request.headers['content-type'];
      const title = (url.searchParams.get('title') || '').trim().slice(0, 120);
      if (!title || !audioTypes.has(type)) throw new MeetingError(400, 'Gib einen Titel ein und verwende WAV, MP3, FLAC oder Ogg.');
      if (!Number.isSafeInteger(length) || length < 1 || length > maximumBytes) {
        throw new MeetingError(413, 'Die Audiodatei muss zwischen 1 Byte und 64 MB gross sein.');
      }
      const meeting = { id: randomUUID(), title, type, created: Date.now(), analyzed: false, turns: [], notes: '' };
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
    const route = /^\/api\/meetings\/([a-f0-9-]{36})(?:\/(audio|analyze|draft))?$/.exec(path);
    if (!route) throw new MeetingError(404, 'Protokoll nicht gefunden.');
    const [, id, action] = route;
    if (method === 'GET' && (!action || action === 'audio')) {
      const meeting = await get(id);
      if (!action) return meetingJson(response, meeting);
      const file = audioPath(meeting);
      response.writeHead(200, { 'Content-Type': meeting.type, 'Content-Length': (await stat(file)).size });
      await pipeline(createReadStream(file), response);
      return;
    }
    if (method !== 'POST' || action === 'audio') throw new MeetingError(405, 'Methode nicht verfügbar.');
    if (pending.has(id)) throw new MeetingError(409, 'Dieses Protokoll wird gerade verarbeitet.');
    pending.add(id);
    try {
      const meeting = await get(id);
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
      return meetingJson(response, meeting);
    } finally {
      pending.delete(id);
    }
  };
}
