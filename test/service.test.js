import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { buildServer } from '../server.js';
import { createProviders } from '../providers.js';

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

test('live pipeline keeps the original on a translation failure and counts one upload', { timeout: 5000 }, async t => {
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
  const { id } = await (await start(request, env.OPERATOR_PASSWORD)).json();
  const path = `/api/room/${id}`;
  const clip = body => request(path + '/clip', {
    method: 'POST', body, headers: { Authorization: `Bearer ${env.OPERATOR_PASSWORD}`, 'X-Clip-Index': '0' },
  });
  assert.equal((await clip(Buffer.from('junk'))).status, 400);
  const result = await (await clip(sampleWav())).json();
  assert.match(result.issue, /Originaltext/);
  assert.equal((await clip(sampleWav())).status, 200);
  assert.equal(calls, 1);
  const response = await request(path + '/events');
  const read = await nextEvent(response.body.getReader());
  const { data } = await read();
  assert.equal(data.seconds, 0.1);
  assert.equal(data.characters, 18);
  assert.deepEqual(data.captions, [{ index: 0, text: 'Guten Tag', translations: { en: 'Hello' } }]);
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
