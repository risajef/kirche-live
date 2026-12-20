import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { spawnSync } from 'node:child_process';
import { importSession } from '../session-archive.js';
import { test } from 'node:test';
import { buildServer } from '../server.js';
import { createProviders, ProviderHttpError } from '../providers.js';

async function serve(t, server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => {
    server.closeAllConnections();
    return new Promise(resolve => server.close(resolve));
  });
  const origin = `http://127.0.0.1:${server.address().port}`;
  return (path, options) => fetch(origin + path, options);
}

const roomSettings = { source: 'de', targets: ['en', 'fr'] };

function start(request, password, settings = roomSettings) {
  return request('/api/room', {
    method: 'POST',
    body: JSON.stringify(settings),
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${password}` },
  });
}

test('operators can save provider credentials without exposing secrets and use them after restart', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'kirche-credentials-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = join(directory, '.env.provider-credentials.json');
  const env = { APP_MODE: 'live', OPERATOR_PASSWORD: 'testing-password-long' };
  const request = await serve(t, buildServer(env, undefined, file));
  const path = '/api/provider-credentials';
  const headers = { Authorization: `Bearer ${env.OPERATOR_PASSWORD}`, 'Content-Type': 'application/json' };
  const save = updates => request(path, { method: 'POST', headers, body: JSON.stringify(updates) });
  assert.equal((await request(path)).status, 401);
  assert.equal((await request(path, { method: 'POST', body: '{}' })).status, 401);
  assert.equal((await start(request, env.OPERATOR_PASSWORD)).status, 503);
  assert.equal((await save({ speechEndpoint: 'http://private.example' })).status, 400);

  const partial = await (await save({ openaiKey: 'example-openai-secret' })).json();
  assert.equal(partial.config.needsProviderSetup, true);
  const saved = await (await save({
    speechEndpoint: 'https://test-speech.cognitiveservices.azure.com',
    speechKey: 'example-speech-secret', translatorKey: 'example-translator-secret', translatorRegion: 'westeurope',
  })).json();
  assert.equal(saved.config.needsProviderSetup, false);
  assert.deepEqual(saved.config.sttOptions.map(option => option.id), ['azure-mai', 'openai']);
  assert.deepEqual(saved.config.mtOptions.map(option => option.id), ['azure-translator', 'llm']);
  assert.doesNotMatch(JSON.stringify(saved), /example-.*-secret/);
  assert.equal((await start(request, env.OPERATOR_PASSWORD)).status, 201);
  assert.equal((await save({ openaiKey: ' ', translatorRegion: '' })).status, 200);
  const stored = JSON.parse(await readFile(file, 'utf8'));
  assert.equal(stored.openaiKey, 'example-openai-secret');
  assert.equal(stored.translatorRegion, '');
  if (process.platform !== 'win32') assert.equal((await stat(file)).mode & 0o777, 0o600);

  const restarted = await serve(t, buildServer(env, undefined, file));
  const status = await (await restarted(path, { headers })).json();
  assert.deepEqual(status, {
    preset: 'custom',
    openaiConfigured: true, speechKeyConfigured: true, translatorKeyConfigured: true,
    speechEndpoint: stored.speechEndpoint, translatorRegion: '',
  });
  assert.equal((await start(restarted, env.OPERATOR_PASSWORD)).status, 201);
  const openai = await (await save({ preset: 'openai' })).json();
  assert.equal(openai.config.sttOptions[0].id, 'openai');
  assert.equal(openai.config.mtOptions[0].id, 'llm');
  const azure = await (await save({ preset: 'azure', speechEndpoint: 'https://northeurope.api.cognitive.microsoft.com/' })).json();
  assert.equal(azure.config.sttOptions[0].id, 'azure-mai');
  assert.equal(azure.config.mtOptions[0].id, 'azure-translator');
  assert.equal(azure.status.speechEndpoint, 'https://northeurope.api.cognitive.microsoft.com');
  const savedKeys = JSON.parse(await readFile(file, 'utf8'));
  assert.equal(savedKeys.openaiKey, 'example-openai-secret');
  assert.equal(savedKeys.speechKey, 'example-speech-secret');
  assert.equal(savedKeys.translatorKey, 'example-translator-secret');
});

async function nextEvent(reader) {
  let pending = '';
  const decoder = new TextDecoder();
  return async function read() {
    while (!pending.includes('\n\n')) {
      const { value, done } = await reader.read();
      assert.equal(done, false, 'Stream ended without the expected event');
      pending += decoder.decode(value, { stream: true });
    }
    const end = pending.indexOf('\n\n');
    const [event, data] = pending.slice(0, end).split('\n');
    pending = pending.slice(end + 2);
    return { event: event.slice(7), data: JSON.parse(data.slice(6)) };
  };
}

test('LT-07 operator can remove and release a visitor by IP without disconnecting the operator', async t => {
  const password = 'testing-password-long';
  const directory = await mkdtemp(join(tmpdir(), 'kirche-visitors-'));
  const request = await serve(t, buildServer({ OPERATOR_PASSWORD: password }, {
    mode: 'live', transcribe: async () => 'Hallo', translate: async () => ({ en: 'Hello' }),
  }, undefined, join(directory, 'sessions.sqlite')));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const headers = { Authorization: `Bearer ${password}`, 'Content-Type': 'application/json' };
  const room = await (await request('/api/sessions', { method: 'POST', headers, body: '{"source":"de"}' })).json();
  const path = `/api/room/${room.id}`;
  const guest = await request('/api/live/events');
  const guestEvent = await nextEvent(guest.body.getReader());
  const state = await guestEvent();
  assert.equal(state.data.operatorTicket, undefined);
  const operator = await request(`${path}/events?operator=${room.operatorTicket}`);
  const operatorEvent = await nextEvent(operator.body.getReader());
  assert.equal((await operatorEvent()).event, 'state');
  assert.equal((await request(path + '/visitors')).status, 401);
  const { visitors } = await (await request(path + '/visitors', { headers })).json();
  assert.deepEqual(visitors, [{ ip: '127.0.0.1', connections: 1, blocked: false, languages: [] }]);
  const ping = () => request(path + '/audience', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ listener: 'a'.repeat(32), language: 'en', sequence: 1 }),
  });
  assert.equal((await ping()).status, 200);
  assert.equal((await guestEvent()).event, 'audience');
  assert.equal((await operatorEvent()).event, 'audience');
  const overview = async () => (await (await request(path + '/visitors', { headers })).json()).visitors;
  assert.deepEqual((await overview())[0].languages, [{ language: 'en', count: 1 }]);
  const change = blocked => request(path + '/visitors', {
    method: 'POST', headers, body: JSON.stringify({ ip: '127.0.0.1', blocked }),
  });
  const blocked = await change(true);
  assert.equal(blocked.status, 200);
  assert.deepEqual((await blocked.json()).visitors, [{ ip: '127.0.0.1', connections: 0, blocked: true, languages: [] }]);
  assert.equal((await guestEvent()).event, 'removed');
  assert.equal((await operatorEvent()).event, 'audience');
  assert.equal((await ping()).status, 403);
  assert.equal((await request(path + '/transcript')).status, 403);
  assert.equal((await request(path + '/transcript', { headers })).status, 200);
  const reconnect = await request(path + '/events');
  assert.equal((await (await nextEvent(reconnect.body.getReader()))()).event, 'removed');
  assert.equal((await change(false)).status, 200);
  assert.equal((await ping()).status, 200);
  const rejoined = await request(path + '/events');
  assert.equal((await (await nextEvent(rejoined.body.getReader()))()).event, 'state');
});

test('LT-07 visitor languages count original and target choices, switches, release and expiry', async t => {
  const password = 'testing-password-long';
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const providers = {
    mode: 'live', transcribe: async () => 'Hallo',
    translate: async ({ targets }) => Object.fromEntries(targets.map(code => [code, 'Translation'])),
  };
  const request = await serve(t, buildServer({ OPERATOR_PASSWORD: password }, providers));
  const auth = { Authorization: 'Bearer ' + password };
  for (const dynamic of [true, false]) {
    const room = await (await start(request, password, { source: 'de', targets: ['en', 'fr'], audienceTranslation: dynamic })).json();
    const path = '/api/room/' + room.id;
    const ping = async (listener, language, sequence) => request(path + '/audience', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ listener: listener.repeat(32), language, sequence }),
    });
    const overview = async () => (await (await request(path + '/visitors', { headers: auth })).json()).visitors;
    for (const [listener, language] of [['a', 'de'], ['b', 'en'], ['c', 'en'], ['d', 'fr']]) {
      assert.equal((await ping(listener, language, 1)).status, 200);
    }
    assert.deepEqual((await overview())[0].languages, [
      { language: 'de', count: 1 }, { language: 'en', count: 2 }, { language: 'fr', count: 1 },
    ]);
    assert.equal((await ping('a', 'fr', 2)).status, 200);
    assert.equal((await ping('a', 'de', 1)).status, 200); // stale request cannot revert the selection
    assert.equal((await ping('b', null, 2)).status, 200);
    assert.equal((await ping('z', 'invalid', 1)).status, 400);
    assert.deepEqual((await overview())[0].languages, [
      { language: 'en', count: 1 }, { language: 'fr', count: 2 },
    ]);
    now += 20_000;
    assert.equal((await ping('c', 'de', 2)).status, 200);
    now += 10_001;
    assert.deepEqual((await overview())[0].languages, [{ language: 'de', count: 1 }]);
    const clip = await request(path + '/clip', {
      method: 'POST', body: sampleWav(), headers: { ...auth, 'X-Clip-Index': '0' },
    });
    assert.equal(clip.status, 200);
    const events = await request(path + '/events');
    const state = (await (await nextEvent(events.body.getReader()))()).data;
    assert.deepEqual(Object.keys(state.captions[0].translations).sort(), dynamic ? [] : ['en', 'fr']);
    await request(path + '/end', { method: 'POST', headers: auth, body: '{}' });
  }
});

test('OS-02–OS-04, LT-04 local sessions keep audio, language history and speech across pause and restart', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'kirche-sessions-'));
  const database = join(directory, 'sessions.sqlite');
  const legacyId = 'a'.repeat(32);
  const legacy = new DatabaseSync(database);
  legacy.exec(`CREATE TABLE sessions (id TEXT PRIMARY KEY, source TEXT NOT NULL, created INTEGER NOT NULL,
      updated INTEGER NOT NULL, languages TEXT NOT NULL DEFAULT '[]')`);
  const legacyDate = new Date(2025, 0, 2, 3, 4, 5).getTime();
  legacy.prepare('INSERT INTO sessions (id, source, created, updated) VALUES (?, ?, ?, ?)').run(legacyId, 'fr', legacyDate, legacyDate);
  legacy.close();
  const env = { OPERATOR_PASSWORD: 'testing-password-long' };
  let synthesisCalls = 0;
  let failTranscriptionAt;
  const providers = {
    mode: 'live', sttName: 'STT', mtName: 'MT',
    async transcribe({ index }) {
      if (index === failTranscriptionAt) throw new ProviderHttpError(new Response(null, { status: 429 }));
      return `Original ${index}`;
    },
    async translate({ targets }) { return Object.fromEntries(targets.map(code => [code, 'Translated'])); },
    async guestSpeech() {
      synthesisCalls++;
      return { audio: Buffer.from('synthesized audio'), type: 'audio/wav' };
    },
  };
  const first = await serve(t, buildServer(env, providers, undefined, database));
  const authorization = { Authorization: `Bearer ${env.OPERATOR_PASSWORD}` };
  const send = (request, path, data = {}) => request(path, {
    method: 'POST', headers: { ...authorization, 'Content-Type': 'application/json' }, body: JSON.stringify(data),
  });
  const waiting = await first('/api/live/events');
  const read = await nextEvent(waiting.body.getReader());
  assert.equal((await read()).data.status, 'waiting');
  const created = await send(first, '/api/sessions', { source: 'de' });
  assert.equal(created.status, 201);
  const { id, title } = await created.json();
  assert.match(title, /^Übersetzung-\d{4}(?:-\d{2}){5}$/);
  const selected = (await read()).data;
  assert.equal(selected.id, id);
  assert.equal(selected.title, undefined);
  assert.equal(selected.recording, false);
  const path = `/api/room/${id}`;
  const clip = (request, index) => request(path + '/clip', {
    method: 'POST', body: sampleWav(), headers: { ...authorization, 'X-Clip-Index': String(index) },
  });
  assert.equal((await clip(first, 0)).status, 409);
  assert.equal((await send(first, path + '/record', { audioFile: true })).status, 200);
  assert.deepEqual((await (await clip(first, 0)).json()).caption.translations, {});
  const ping = language => send(first, path + '/audience', { listener: 'a'.repeat(32), language, sequence: language ? 1 : 2 });
  assert.equal((await ping('en')).status, 200);
  assert.deepEqual((await (await clip(first, 1)).json()).caption.translations, { en: 'Translated' });
  const speechPath = path + '/speech?index=1&language=en';
  assert.equal(await (await first(speechPath)).text(), 'synthesized audio');
  assert.equal((await ping(null)).status, 200);
  await send(first, path + '/end');
  const saved = await (await first('/api/sessions', { headers: authorization })).json();
  assert.deepEqual(saved.selected.activeLanguages, []);
  assert.deepEqual(saved.selected.languages, ['en']);
  assert.equal(saved.sessions[0].clips, 2);

  const second = await serve(t, buildServer(env, providers, undefined, database));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const restarted = await (await second('/api/sessions', { headers: authorization })).json();
  assert.equal(restarted.selected, null);
  assert.equal(restarted.sessions[0].id, id);
  assert.equal(restarted.sessions[0].title, title);
  assert.equal(restarted.sessions.find(item => item.id === legacyId).title, 'Übersetzung-2025-01-02-03-04-05');
  assert.equal((await second(speechPath)).status, 404);
  const reselected = await send(second, `/api/sessions/${id}/select`);
  assert.equal(reselected.status, 200);
  assert.equal((await reselected.json()).title, title);
  assert.equal(await (await second(speechPath)).text(), 'synthesized audio');
  assert.equal(synthesisCalls, 1);
  const audio = `/api/sessions/${id}/audio/0`;
  assert.equal((await second(audio)).status, 401);
  assert.deepEqual(Buffer.from(await (await second(audio, { headers: authorization })).arrayBuffer()), sampleWav());
  const continued = await send(second, path + '/record');
  assert.equal((await continued.json()).nextIndex, 2);
  assert.equal((await clip(second, 2)).status, 200);
  const transcript = await (await second(path + '/transcript')).json();
  assert.deepEqual(transcript.captions.map(item => item.text), ['Original 0', 'Original 1', 'Original 2']);

  await send(second, path + '/end');
  await send(second, path + '/record', { audioFile: true });
  failTranscriptionAt = 3;
  assert.equal((await clip(second, 3)).status, 429);
  await send(second, path + '/end');
  const resumed = await send(second, path + '/record');
  assert.equal((await resumed.json()).nextIndex, 4);
  assert.equal((await clip(second, 4)).status, 200);
  const recovered = await (await second(path + '/transcript')).json();
  assert.equal(recovered.captions[3].hasAudio, true);
  assert.equal(recovered.captions[3].text, '');
  assert.equal(recovered.captions[4].text, 'Original 4');
  await send(second, path + '/end');
  const named = await send(second, '/api/sessions', { source: 'de', title: '  Gottesdienst  ' });
  assert.equal(named.status, 201);
  assert.equal((await named.json()).title, 'Gottesdienst');
});

test('OS-08 portable session ZIP preserves all captions and playable MP3 tracks without overwriting', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'kirche-export-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const database = join(directory, 'sessions.sqlite');
  const env = { OPERATOR_PASSWORD: 'testing-password-long', FFMPEG_PATH: join(directory, 'not-installed') };
  const headers = { Authorization: 'Bearer ' + env.OPERATOR_PASSWORD };
  const providers = {
    mode: 'live', sttName: 'STT', mtName: 'MT',
    async transcribe({ index }) { return 'Original ' + index; },
    async translate({ targets }) { return Object.fromEntries(targets.map(code => [code, 'Translation ' + code])); },
    async guestSpeech() { return { audio: sampleWav(), type: 'audio/wav' }; },
  };
  const request = await serve(t, buildServer(env, providers, undefined, database));
  const send = (path, data = {}) => request(path, {
    method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' }, body: JSON.stringify(data),
  });
  const { id } = await (await send('/api/sessions', { source: 'de', title: 'Test Gottesdienst' })).json();
  const path = '/api/room/' + id;
  const exportPath = '/api/sessions/' + id + '/export';
  assert.equal((await request(exportPath)).status, 401);
  assert.equal((await send(path + '/record')).status, 200);
  assert.equal((await request(exportPath, { headers })).status, 409);
  await send(path + '/audience', { listener: 'a'.repeat(32), language: 'en', sequence: 1 });
  for (let index = 0; index < 2; index++) {
    assert.equal((await request(path + '/clip', { method: 'POST', body: sampleWav(),
      headers: { ...headers, 'X-Clip-Index': String(index) } })).status, 200);
  }
  assert.equal((await request(path + '/speech?index=0&language=en')).status, 200);
  await send(path + '/end');

  // The complete round trip must work even when FFMPEG_PATH is invalid.
  const exported = await request(exportPath, { headers });
  assert.equal(exported.status, 200);
  assert.equal(exported.headers.get('content-type'), 'application/zip');
  const zip = Buffer.from(await exported.arrayBuffer());
  const decoded = importSession(zip, ['de'], ['de', 'en']);
  assert.equal(decoded.session.title, 'Test Gottesdienst');
  assert.deepEqual(decoded.clips.map(clip => clip.caption.text), ['Original 0', 'Original 1']);
  assert.deepEqual(decoded.clips[0].caption.translations, { en: 'Translation en' });
  assert.equal(decoded.clips[0].speech[0].language, 'en');
  assert.equal(decoded.clips[1].speech.length, 0);
  // Optional independent decoder verification, never a prerequisite for the round trip.
  if (spawnSync('ffmpeg', ['-version']).status === 0) for (const audio of [decoded.clips[0].audio, decoded.clips[1].audio, decoded.clips[0].speech[0].audio]) {
    assert.equal(spawnSync('ffmpeg', ['-v', 'error', '-f', 'mp3', '-i', 'pipe:0', '-f', 'null', '-'], { input: audio }).status, 0);
  }
  const load = (body, authorization = headers) => request('/api/sessions/import', {
    method: 'POST', headers: { ...authorization, 'Content-Type': 'application/zip' }, body,
  });
  assert.equal((await load(zip, {})).status, 401);
  const damaged = Buffer.from(zip);
  damaged[45] ^= 1;
  assert.equal((await load(damaged)).status, 400);
  assert.equal((await load(zip.subarray(0, -1))).status, 400);
  const imported = await load(zip);
  assert.equal(imported.status, 201);
  const copy = await imported.json();
  assert.notEqual(copy.id, id);
  assert.equal(copy.title, 'Test Gottesdienst');
  assert.equal(copy.nextIndex, 2);
  assert.equal(copy.recording, false);
  const archive = await (await request('/api/sessions', { headers })).json();
  assert.equal(archive.sessions.length, 2);
  const clip = await request('/api/sessions/' + copy.id + '/audio/0', { headers });
  assert.equal(clip.headers.get('content-type'), 'audio/mpeg');
  assert.deepEqual(Buffer.from(await clip.arrayBuffer()), decoded.clips[0].audio);
  const tts = await request('/api/room/' + copy.id + '/speech?index=0&language=en');
  assert.equal(tts.headers.get('content-type'), 'audio/mpeg');
  assert.deepEqual(Buffer.from(await tts.arrayBuffer()), decoded.clips[0].speech[0].audio);
  const again = await request('/api/sessions/' + copy.id + '/export', { headers });
  assert.equal(again.status, 200);
  assert.deepEqual(Buffer.from(await again.arrayBuffer()), zip);
  assert.equal((await send('/api/room/' + copy.id + '/record')).status, 200);
  assert.equal((await load(zip)).status, 409);
  assert.equal((await request('/api/room/' + copy.id + '/clip', {
    method: 'POST', headers: { ...headers, 'X-Clip-Index': '2' }, body: sampleWav(),
  })).status, 200);
  await send('/api/room/' + copy.id + '/end');
});

test('demo shares only an authorized room and sends ordered, deduplicated captions', { timeout: 5000 }, async t => {
  const request = await serve(t, buildServer({}));
  assert.equal((await start(request, 'incorrect')).status, 401);
  assert.equal((await start(request, 'demo', { source: 'en', targets: ['fr'] })).status, 400);
  const created = await start(request, 'demo');
  assert.equal(created.status, 201);
  const { id } = await created.json();
  assert.equal((await start(request, 'demo')).status, 409);
  const path = `/api/room/${id}`;
  const qr = await request(path + '/qr');
  assert.equal(qr.headers.get('content-type'), 'image/png');
  assert.equal(Buffer.from(await qr.arrayBuffer()).subarray(1, 4).toString(), 'PNG');
  const response = await request(path + '/events');
  const event = await nextEvent(response.body.getReader());
  assert.equal((await event()).data.status, 'live');

  const clip = index => request(path + '/clip', {
    method: 'POST', body: '', headers: { Authorization: 'Bearer demo', 'X-Clip-Index': String(index) },
  });
  assert.equal((await clip(-1)).status, 409);
  assert.equal((await clip(2)).status, 409);
  assert.equal((await clip(0)).status, 200);
  const first = await event();
  assert.equal(first.event, 'caption');
  assert.equal(first.data.translations.en, 'Welcome to our service.');
  assert.equal((await event()).event, 'usage');
  assert.equal((await clip(0)).status, 200);
  assert.equal((await clip(1)).status, 200);
  assert.equal((await event()).data.index, 1);
  assert.equal((await event()).event, 'usage');

  assert.equal((await request(path + '/end', { method: 'POST' })).status, 401);
  assert.equal((await request(path + '/end', { method: 'POST', headers: { Authorization: 'Bearer demo' } })).status, 200);
  assert.equal((await event()).data.status, 'ended');
  assert.equal((await clip(2)).status, 404);
  const expired = await request(path + '/events');
  assert.match(await expired.text(), /"status":"ended"/);
});

function sampleWav() {
  const body = Buffer.alloc(44 + 3200);
  body.write('RIFF', 0);
  body.writeUInt32LE(body.length - 8, 4);
  body.write('WAVEfmt ', 8);
  body.writeUInt32LE(16, 16);
  body.writeUInt16LE(1, 20);
  body.writeUInt16LE(1, 22);
  body.writeUInt32LE(16000, 24);
  body.writeUInt32LE(32000, 28);
  body.writeUInt16LE(2, 32);
  body.writeUInt16LE(16, 34);
  body.write('data', 36);
  body.writeUInt32LE(3200, 40);
  return body;
}

test('LT-04 file processing translates for the operator and retains the original on a translation failure', { timeout: 5000 }, async t => {
  const env = { OPERATOR_PASSWORD: 'testing-password-long' };
  let calls = 0;
  const providers = {
    mode: 'live', sttName: 'Test STT', mtName: 'Test MT',
    async transcribe({ audio }) {
      assert.deepEqual(audio, sampleWav());
      calls++;
      return 'Guten Tag';
    },
    async translate() {
      return { en: 'Hello' };
    },
  };
  const request = await serve(t, buildServer(env, providers));
  const { id } = await (await start(request, env.OPERATOR_PASSWORD, { ...roomSettings, audioFile: true })).json();
  const path = `/api/room/${id}`;
  const clip = body => request(path + '/clip', {
    method: 'POST', body, headers: { Authorization: `Bearer ${env.OPERATOR_PASSWORD}`, 'X-Clip-Index': '0' },
  });
  assert.equal((await clip(Buffer.from('junk'))).status, 400);
  const result = await (await clip(sampleWav())).json();
  assert.match(result.issue, /Originaltext/);
  assert.equal(result.issueStage, 'translation');
  assert.deepEqual(result.caption, { index: 0, text: 'Guten Tag', translations: { en: 'Hello' } });
  assert.equal((await clip(sampleWav())).status, 200);
  assert.equal(calls, 1);
  const response = await request(path + '/events');
  const read = await nextEvent(response.body.getReader());
  const { data } = await read();
  assert.equal(data.seconds, 0.1);
  assert.equal(data.characters, 18);
  assert.deepEqual(data.captions, [{ index: 0, text: 'Guten Tag', translations: { en: 'Hello' } }]);
});

test('LT-01–LT-03 live subtitles follow audience leases without translating earlier audio', { timeout: 5000 }, async t => {
  const env = { OPERATOR_PASSWORD: 'testing-password-long' };
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const transcribed = [];
  const translated = [];
  const entered = Promise.withResolvers();
  const release = Promise.withResolvers();
  const providers = {
    mode: 'live', sttName: 'Test STT', mtName: 'Test MT',
    async transcribe({ index }) {
      transcribed.push(index);
      if (index === 1) {
        entered.resolve();
        await release.promise;
      }
      return 'Hallo';
    },
    async translate({ index, targets }) {
      translated.push({ index, targets: [...targets].sort() });
      const examples = { en: 'Hello', fr: 'Bonjour', ja: 'こんにちは' };
      return Object.fromEntries(targets.map(code => [code, examples[code]]));
    },
  };
  const request = await serve(t, buildServer(env, providers));
  const room = await (await start(request, env.OPERATOR_PASSWORD, { source: 'de', audienceTranslation: true })).json();
  assert.equal(room.audienceTranslation, true);
  assert.ok(room.targets.length >= 100);
  assert.ok(room.targets.includes('ja') && room.targets.includes('zh-Hant'));
  const path = `/api/room/${room.id}`;
  const clip = index => request(path + '/clip', {
    method: 'POST', body: sampleWav(),
    headers: { Authorization: `Bearer ${env.OPERATOR_PASSWORD}`, 'X-Clip-Index': String(index) },
  });
  const ping = async (listener, language, sequence) => {
    const response = await request(path + '/audience', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ listener: listener.repeat(32), language, sequence }),
    });
    assert.equal(response.status, 200);
    return (await response.json()).fromIndex;
  };

  assert.equal((await clip(0)).status, 200);
  const inFlight = clip(1);
  await entered.promise;
  try {
    assert.equal(await ping('a', 'en', 1), 2);
  } finally {
    release.resolve();
  }
  assert.equal((await inFlight).status, 200);
  assert.equal(await ping('b', 'en', 1), 2);
  assert.equal(await ping('c', 'ja', 1), 2);
  assert.equal((await clip(2)).status, 200);
  assert.equal(await ping('a', 'fr', 2), 3);
  assert.equal(await ping('a', 'en', 1), 3, 'An older packet must not bring back the old language');
  assert.equal((await clip(3)).status, 200);
  now += 20_000;
  assert.equal(await ping('a', 'fr', 3), 3);
  now += 10_001;
  assert.equal((await clip(4)).status, 200);
  assert.equal(await ping('a', null, 4), null);
  assert.equal(await ping('a', 'fr', 3), null);
  assert.equal((await clip(5)).status, 200);

  assert.deepEqual(transcribed, [0, 1, 2, 3, 4, 5]);
  assert.deepEqual(translated, [
    { index: 2, targets: ['en', 'ja'] }, { index: 3, targets: ['en', 'fr', 'ja'] }, { index: 4, targets: ['fr'] },
  ]);
  const events = await request(path + '/events');
  const read = await nextEvent(events.body.getReader());
  const { data } = await read();
  assert.equal(data.characters, 30);
  assert.deepEqual(data.captions.map(({ translations }) => translations), [
    {}, {}, { en: 'Hello', ja: 'こんにちは' }, { en: 'Hello', fr: 'Bonjour', ja: 'こんにちは' }, { fr: 'Bonjour' }, {},
  ]);
});

test('LT-02 multiple destination languages are split into provider batches', async () => {
  const targets = ['en', 'fr', 'ja', 'zh-Hant', 'ar', 'fi', 'ko', 'es', 'he', 'hi', 'vi', 'th', 'sw'];
  const env = {
    APP_MODE: 'live', STT_PROVIDER: 'groq', GROQ_API_KEY: 'example',
    AZURE_TRANSLATOR_KEY: 'example', MT_LLM_MODEL: 'gpt-test', MT_LLM_API_KEY: 'example',
  };
  const azureBatches = [];
  const llmBatches = [];
  const providers = createProviders(env, async (url, options) => {
    const destination = new URL(url);
    if (destination.pathname === '/translate') {
      const targets = destination.searchParams.getAll('to');
      azureBatches.push(targets.length);
      assert.ok(JSON.parse(options.body)[0].Text.length * targets.length <= 50_000);
      return Response.json([{ translations: targets.map(to => ({ to: to.toLowerCase(), text: 'übersetzt' })) }]);
    }
    const { target_languages: targets } = JSON.parse(JSON.parse(options.body).messages[1].content);
    llmBatches.push(targets.length);
    const translations = Object.fromEntries(targets.map(code => [code.toLowerCase(), 'übersetzt']));
    return Response.json({ choices: [{ message: { content: JSON.stringify({ translations }) } }] });
  });
  const params = { source: 'de', targets, text: 'a'.repeat(4000), signal: AbortSignal.timeout(5000) };
  for (const provider of Object.values(providers.translationOptions)) {
    assert.deepEqual(Object.keys(await provider.run(params)), targets);
  }
  assert.deepEqual(azureBatches, [12, 1]);
  assert.deepEqual(llmBatches, [8, 5]);
});

test('a throttled file clip can be retried at the same index without double-counting audio', { timeout: 5000 }, async t => {
  const env = { OPERATOR_PASSWORD: 'testing-password-long' };
  let attempts = 0;
  const providers = {
    mode: 'live', sttName: 'Test STT', mtName: 'Test MT',
    async transcribe() {
      if (attempts++ === 0) {
        throw new ProviderHttpError(new Response(null, { status: 429, headers: { 'Retry-After': '3' } }));
      }
      return 'Guten Tag';
    },
    async translate() { return { en: 'Hello', fr: 'Bonjour' }; },
  };
  const request = await serve(t, buildServer(env, providers));
  const { id } = await (await start(request, env.OPERATOR_PASSWORD, { ...roomSettings, audioFile: true })).json();
  const clip = () => request(`/api/room/${id}/clip`, {
    method: 'POST', body: sampleWav(),
    headers: { Authorization: `Bearer ${env.OPERATOR_PASSWORD}`, 'X-Clip-Index': '0' },
  });
  const limited = await clip();
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get('Retry-After'), '3');
  assert.match((await limited.json()).error, /Transkriptionsdienst/);
  const result = await (await clip()).json();
  assert.equal(result.index, 1);
  assert.equal(result.caption.translations.en, 'Hello');
  const { body } = await request(`/api/room/${id}/events`);
  const read = await nextEvent(body.getReader());
  const { data } = await read();
  assert.equal(data.seconds, .1);
  assert.equal(data.captions.length, 1);
});

test('Azure adapters send 2.5 WAV clips and a single multi-target request', async () => {
  const env = {
    APP_MODE: 'live', AZURE_SPEECH_ENDPOINT: 'https://speech.example', AZURE_SPEECH_KEY: 'speech-key',
    AZURE_TRANSLATOR_KEY: 'text-key', AZURE_TRANSLATOR_REGION: 'westeurope',
  };
  const requests = [];
  const providers = createProviders(env, async (url, options) => {
    requests.push([new URL(url), options]);
    return requests.length === 1
      ? Response.json({ combinedPhrases: [{ text: 'Guten Tag' }] })
      : Response.json([{ translations: [{ to: 'en', text: 'Hello' }, { to: 'fr', text: 'Bonjour' }] }]);
  });
  const signal = new AbortController().signal;
  const audio = sampleWav();
  const text = await providers.transcribe({ audio, source: 'de', locale: 'de-DE', signal });
  assert.equal(text, 'Guten Tag');
  assert.deepEqual(await providers.translate({ text, source: 'de', targets: ['en', 'fr'], signal }), { en: 'Hello', fr: 'Bonjour' });
  const [[speech, speechRequest], [translation, translationRequest]] = requests;
  assert.equal(speech.pathname, '/speechtotext/transcriptions:transcribe');
  assert.equal(speech.searchParams.get('api-version'), '2025-10-15');
  assert.equal(speechRequest.headers['Ocp-Apim-Subscription-Key'], 'speech-key');
  assert.deepEqual(JSON.parse(speechRequest.body.get('definition')), {
    locales: ['de-DE'], enhancedMode: { enabled: true, model: 'MAI-Transcribe-2.5' },
  });
  assert.equal(speechRequest.body.get('audio').type, 'audio/wav');
  assert.equal(translation.pathname, '/translate');
  assert.deepEqual(translation.searchParams.getAll('to'), ['en', 'fr']);
  assert.equal(translationRequest.headers['Ocp-Apim-Subscription-Region'], 'westeurope');
  assert.deepEqual(JSON.parse(translationRequest.body), [{ Text: 'Guten Tag' }]);
});

test('the Groq preset transcribes a clip and delivers Azure translations to the room', { timeout: 5000 }, async t => {
  const env = {
    APP_MODE: 'live', OPERATOR_PASSWORD: 'testing-password-long',
    STT_PROVIDER: 'groq', GROQ_API_KEY: 'groq-test-key',
    MT_PROVIDER: 'azure-translator', AZURE_TRANSLATOR_KEY: 'azure-test-key',
  };
  const requests = [];
  const providers = createProviders(env, async (url, options) => {
    requests.push([new URL(url), options]);
    if (requests.length === 1) return Response.json({ text: ' Guten Tag ' });
    return Response.json([{ translations: [{ to: 'en', text: 'Hello' }, { to: 'fr', text: 'Bonjour' }] }]);
  });
  const request = await serve(t, buildServer(env, providers));
  const config = await (await request('/api/config')).json();
  assert.equal(config.sttName, 'Groq Whisper Large v3 Turbo');
  assert.equal(config.mtName, 'Azure Translator');
  assert.doesNotMatch(JSON.stringify(config), /groq-test-key|azure-test-key/);

  const { id } = await (await start(request, env.OPERATOR_PASSWORD)).json();
  const path = `/api/room/${id}`;
  const audio = sampleWav();
  const clip = await request(path + '/clip', {
    method: 'POST', body: audio,
    headers: { Authorization: `Bearer ${env.OPERATOR_PASSWORD}`, 'X-Clip-Index': '0' },
  });
  assert.equal(clip.status, 200);
  assert.deepEqual(await clip.json(), { index: 1, issue: '' });
  assert.equal(requests.length, 2);
  const [[speech, speechRequest], [translator, translationRequest]] = requests;
  assert.equal(speech.href, 'https://api.groq.com/openai/v1/audio/transcriptions');
  assert.equal(speechRequest.headers.Authorization, 'Bearer groq-test-key');
  assert.equal(speechRequest.body.get('model'), 'whisper-large-v3-turbo');
  assert.equal(speechRequest.body.get('language'), 'de');
  const file = speechRequest.body.get('file');
  assert.equal(file.type, 'audio/wav');
  assert.deepEqual(Buffer.from(await file.arrayBuffer()), audio);
  assert.equal(translator.origin, 'https://api.cognitive.microsofttranslator.com');
  assert.equal(translator.searchParams.get('from'), 'de');
  assert.deepEqual(translator.searchParams.getAll('to'), ['en', 'fr']);
  assert.equal(translationRequest.headers['Ocp-Apim-Subscription-Key'], 'azure-test-key');
  assert.deepEqual(JSON.parse(translationRequest.body), [{ Text: 'Guten Tag' }]);

  const response = await request(path + '/events');
  const event = await nextEvent(response.body.getReader());
  assert.deepEqual((await event()).data.captions, [{
    index: 0, text: 'Guten Tag', translations: { en: 'Hello', fr: 'Bonjour' },
  }]);
});

test('the OpenAI speech option uses the configured OpenAI key and chosen language for a room', async t => {
  const env = {
    APP_MODE: 'live', OPERATOR_PASSWORD: 'testing-password-long',
    STT_PROVIDER: 'azure-mai', AZURE_SPEECH_KEY: 'speech-key', AZURE_SPEECH_ENDPOINT: 'https://speech.example',
    AZURE_TRANSLATOR_KEY: 'translator-key', MT_LLM_API_KEY: 'openai-test-key', MT_LLM_BASE_URL: 'https://api.openai.com/v1/',
  };
  const request = await serve(t, buildServer(env, createProviders(env, async (url, options) => {
    if (url === 'https://api.openai.com/v1/audio/transcriptions') {
      assert.equal(options.headers.Authorization, 'Bearer openai-test-key');
      assert.equal(options.body.get('model'), 'gpt-transcribe');
      assert.equal(options.body.get('languages[]'), 'de');
      assert.deepEqual(Buffer.from(await options.body.get('file').arrayBuffer()), sampleWav());
      return Response.json({ text: 'Guten Tag' });
    }
    assert.equal(new URL(url).origin, 'https://api.cognitive.microsofttranslator.com');
    return Response.json([{ translations: [{ to: 'en', text: 'Hello' }, { to: 'fr', text: 'Bonjour' }] }]);
  })));
  const config = await (await request('/api/config')).json();
  assert.deepEqual(config.sttOptions.map(option => option.id), ['azure-mai', 'openai']);
  assert.doesNotMatch(JSON.stringify(config), /openai-test-key/);
  assert.equal((await start(request, env.OPERATOR_PASSWORD, { ...roomSettings, sttProvider: '__proto__' })).status, 400);
  const { id } = await (await start(request, env.OPERATOR_PASSWORD, {
    ...roomSettings, sttProvider: 'openai', audioFile: true,
  })).json();
  const response = await request(`/api/room/${id}/clip`, {
    method: 'POST', body: sampleWav(),
    headers: { Authorization: `Bearer ${env.OPERATOR_PASSWORD}`, 'X-Clip-Index': '0' },
  });
  assert.equal((await response.json()).caption.translations.en, 'Hello');

  const thirdParty = createProviders({ ...env, MT_LLM_BASE_URL: 'https://other.example/v1' });
  assert.deepEqual(Object.keys(thirdParty.speechOptions), ['azure-mai']);
});

test('a room selects a text translator independently of speech recognition', async t => {
  const env = {
    APP_MODE: 'live', OPERATOR_PASSWORD: 'testing-password-long',
    AZURE_SPEECH_ENDPOINT: 'https://speech.example', AZURE_SPEECH_KEY: 'azure-speech',
    AZURE_TRANSLATOR_KEY: 'azure-translator', MT_LLM_API_KEY: 'openai-translation-key', MT_LLM_MODEL: 'test-model',
  };
  const calls = [];
  const providers = createProviders(env, async (url, options) => {
    calls.push(new URL(url).pathname);
    if (new URL(url).hostname === 'speech.example') {
      return Response.json({ combinedPhrases: [{ text: 'Guten Tag' }] });
    }
    assert.equal(url, 'https://api.openai.com/v1/chat/completions');
    const { messages } = JSON.parse(options.body);
    assert.equal(JSON.parse(messages[1].content).text, 'Guten Tag');
    return Response.json({ choices: [{ message: { content: JSON.stringify({ translations: { en: 'Hello' } }) } }] });
  });
  const request = await serve(t, buildServer(env, providers));
  const config = await (await request('/api/config')).json();
  assert.deepEqual(config.mtOptions, [
    { id: 'azure-translator', name: 'Azure Translator' }, { id: 'llm', name: 'OpenAI · test-model' },
  ]);
  assert.doesNotMatch(JSON.stringify(config), /openai-translation-key/);

  const settings = { ...roomSettings, targets: ['en'], sttProvider: 'azure-mai', audioFile: true };
  assert.equal((await start(request, env.OPERATOR_PASSWORD, { ...settings, mtProvider: '__proto__' })).status, 400);
  const { id } = await (await start(request, env.OPERATOR_PASSWORD, { ...settings, mtProvider: 'llm' })).json();
  const response = await request(`/api/room/${id}/clip`, {
    method: 'POST', body: sampleWav(),
    headers: { Authorization: `Bearer ${env.OPERATOR_PASSWORD}`, 'X-Clip-Index': '0' },
  });
  assert.equal((await response.json()).caption.translations.en, 'Hello');
  assert.deepEqual(calls, ['/speechtotext/transcriptions:transcribe', '/v1/chat/completions']);
});

test('section speech synthesis is operator-only and sends literal text in the requested language', async t => {
  const env = {
    APP_MODE: 'live', OPERATOR_PASSWORD: 'testing-password-long',
    AZURE_SPEECH_ENDPOINT: 'https://speech.example', AZURE_SPEECH_KEY: 'azure-speech',
    AZURE_TRANSLATOR_KEY: 'azure-translator',
  };
  const providers = createProviders(env, async (url, options) => {
    assert.equal(url, 'https://speech.example/tts/cognitiveservices/v1');
    assert.equal(options.headers['Ocp-Apim-Subscription-Key'], env.AZURE_SPEECH_KEY);
    assert.match(options.body, /<lang xml:lang="fr-FR">bonjour &amp; &lt;salut&gt;<\/lang>/);
    return new Response('mp3 bytes');
  });
  const request = await serve(t, buildServer(env, providers));
  const speak = (password, language) => request('/api/speech', {
    method: 'POST', headers: { Authorization: `Bearer ${password}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: 'bonjour & <salut>', language }),
  });
  assert.equal((await speak('wrong-password', 'fr')).status, 401);
  assert.equal((await speak(env.OPERATOR_PASSWORD, 'xx')).status, 400);
  const response = await speak(env.OPERATOR_PASSWORD, 'fr');
  assert.equal(response.headers.get('content-type'), 'audio/mpeg');
  assert.equal(await response.text(), 'mp3 bytes');
});

test('guest speech can only read room captions and shares one synthesis across listeners', async t => {
  const env = { OPERATOR_PASSWORD: 'testing-password-long' };
  const calls = [];
  const providers = {
    mode: 'live', sttName: 'Test STT', mtName: 'Test MT',
    async transcribe() { return 'Guten Tag'; },
    async translate() { return { en: 'Hello' }; },
    async guestSpeech({ text, locale }) {
      calls.push({ text, locale });
      return { audio: Buffer.from('audio bytes'), type: 'audio/wav' };
    },
  };
  const request = await serve(t, buildServer(env, providers));
  const room = await (await start(request, env.OPERATOR_PASSWORD)).json();
  assert.equal(room.canSpeakOnServer, true);
  const path = `/api/room/${room.id}`;
  const headers = { Authorization: `Bearer ${env.OPERATOR_PASSWORD}`, 'X-Clip-Index': '0' };
  const speech = (index, language) => request(`${path}/speech?index=${index}&language=${language}&text=ignored`);
  assert.equal((await speech(0, 'en')).status, 404);
  assert.equal((await request(path + '/clip', { method: 'POST', body: sampleWav(), headers })).status, 200);
  assert.equal((await speech(0, 'es')).status, 400);
  assert.equal((await speech(0, 'fr')).status, 404);
  assert.equal((await speech(1, 'en')).status, 404);
  const responses = await Promise.all([speech(0, 'en'), speech(0, 'en')]);
  for (const response of responses) {
    assert.equal(response.headers.get('content-type'), 'audio/wav');
    assert.equal(await response.text(), 'audio bytes');
  }
  assert.deepEqual(calls, [{ text: 'Hello', locale: 'en-US' }]);
  assert.equal((await request(path + '/end', { method: 'POST', headers })).status, 200);
  assert.equal((await speech(0, 'en')).status, 404);
});

test('the two alternatives can be configured together and preserve partial translations', async () => {
  const env = {
    APP_MODE: 'live',
    STT_PROVIDER: 'openai-compatible', STT_BASE_URL: 'https://stt.example/v1', STT_MODEL: 'whisper-1', STT_API_KEY: 'stt-key',
    MT_PROVIDER: 'libretranslate', LIBRETRANSLATE_URL: 'http://localhost:5000', LIBRETRANSLATE_KEY: 'mt-key',
  };
  const providers = createProviders(env, async (url, options) => {
    if (url === 'https://stt.example/v1/audio/transcriptions') {
      assert.equal(options.headers.Authorization, 'Bearer stt-key');
      assert.equal(options.body.get('model'), 'whisper-1');
      assert.equal(options.body.get('language'), 'de');
      assert.equal(options.body.get('file').type, 'audio/wav');
      return Response.json({ text: 'Guten Tag' });
    }
    assert.equal(url, 'http://localhost:5000/translate');
    const body = JSON.parse(options.body);
    assert.equal(body.api_key, 'mt-key');
    assert.equal(body.source, 'de');
    if (body.target === 'pt') return Response.json({ translatedText: 'Bom dia' });
    return Response.json({ error: 'Unsupported target' }, { status: 400 });
  });
  const signal = new AbortController().signal;
  const text = await providers.transcribe({ audio: sampleWav(), source: 'de', signal });
  const translations = await providers.translate({ text, source: 'de', targets: ['pt-PT', 'fr'], signal });
  assert.deepEqual(translations, { 'pt-PT': 'Bom dia' });
});

test('desktop comparison sends the same text to Azure and the chosen LLM and requires operator access', { timeout: 5000 }, async t => {
  const env = {
    APP_MODE: 'live', OPERATOR_PASSWORD: 'testing-password-long', STT_PROVIDER: 'openai-compatible',
    STT_BASE_URL: 'https://asr.example/v1', STT_MODEL: 'audio-model', STT_API_KEY: 'audio-key',
    MT_PROVIDER: 'llm', AZURE_TRANSLATOR_KEY: 'test-azure', MT_LLM_BASE_URL: 'https://chat.example/v1/',
    MT_LLM_MODEL: 'chat-model', MT_LLM_API_KEY: 'test-llm',
  };
  const input = { text: 'Sie hat geantwortet.', context: 'Maria hörte zu.', source: 'de', targets: ['en', 'fr'] };
  const calls = [];
  const providers = createProviders(env, async (url, options) => {
    calls.push(String(url));
    const body = JSON.parse(options.body);
    if (String(url).startsWith('https://api.cognitive.microsofttranslator.com/')) {
      assert.deepEqual(body, [{ Text: input.text }]);
      return Response.json([{ translations: [{ to: 'en', text: 'She answered.' }, { to: 'fr', text: 'Elle a répondu.' }] }]);
    }
    assert.equal(url, 'https://chat.example/v1/chat/completions');
    assert.equal(options.headers.Authorization, 'Bearer test-llm');
    assert.equal(body.model, 'chat-model');
    assert.deepEqual(JSON.parse(body.messages[1].content), {
      text: input.text, previous_context: input.context, source_language: 'de', target_languages: input.targets,
    });
    return Response.json({ choices: [{ message: { content: JSON.stringify({
      translations: { en: 'She replied.', fr: 'Elle a répondu.', uk: 'Не запитано' },
    }) } }] });
  });
  const request = await serve(t, buildServer(env, providers));
  const compare = headers => request('/api/compare', {
    method: 'POST', headers, body: JSON.stringify(input),
  });
  assert.equal((await compare({})).status, 401);
  assert.equal(calls.length, 0);
  const compared = await compare({ Authorization: `Bearer ${env.OPERATOR_PASSWORD}` });
  assert.equal(compared.status, 200);
  assert.equal(calls.length, 2);
  const { results } = await compared.json();
  assert.deepEqual(results.map(result => result.translations), [
    { en: 'She answered.', fr: 'Elle a répondu.' },
    { en: 'She replied.', fr: 'Elle a répondu.' },
  ]);
  assert.equal((await start(request, env.OPERATOR_PASSWORD)).status, 201);
  assert.equal((await compare({ Authorization: `Bearer ${env.OPERATOR_PASSWORD}` })).status, 409);
  assert.equal(calls.length, 2);
});
