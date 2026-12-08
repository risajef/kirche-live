import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { buildServer } from '../server.js';

test('MP-01–MP-02 private meetings keep their recording across failed analysis and expose no public data', async t => {
  const root = await mkdtemp(join(tmpdir(), 'kirche-meetings-'));
  const audio = Buffer.from('test recording');
  let tries = 0;
  const azure = createServer(async (request, response) => {
    const parts = [];
    for await (const part of request) parts.push(part);
    const body = Buffer.concat(parts).toString();
    response.setHeader('content-type', 'application/json');
    if (request.url === '/chat/completions') {
      assert.match(body, /"source/);
      assert.match(body, /Protokollentwurf/);
      response.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({
        decisions: [{ text: 'Beschluss', source: 1 }, { text: 'Ungültiger Verweis', source: 10 }],
        tasks: [], openQuestions: [],
      }) } }] }));
      return;
    }
    assert.equal(request.headers['ocp-apim-subscription-key'], 'test-key');
    assert.match(body, /"model":"MAI-Transcribe-2\.5"/);
    assert.match(body, /"diarization":\{"enabled":true\}/);
    assert.match(body, /test recording/);
    if (++tries === 1) {
      response.writeHead(503);
      response.end('{}');
    } else {
      response.end(JSON.stringify({ phrases: [
        { speaker: 2, offsetMilliseconds: 3200, text: 'Einverstanden.' },
        { speaker: 1, offsetMilliseconds: 10, text: 'Wir stimmen ab.' },
      ] }));
    }
  }).listen(0, '127.0.0.1');
  await once(azure, 'listening');
  const env = { APP_MODE: 'demo', AZURE_SPEECH_KEY: 'test-key', MT_LLM_MODEL: 'test-model', MT_LLM_API_KEY: 'llm-key',
    AZURE_SPEECH_ENDPOINT: 'http://127.0.0.1:' + azure.address().port, MT_LLM_BASE_URL: 'http://127.0.0.1:' + azure.address().port };
  const file = join(root, 'sessions.sqlite');
  const server = buildServer(env, undefined, undefined, file).listen(0, '0.0.0.0');
  await once(server, 'listening');
  t.after(async () => {
    await Promise.all([new Promise(resolve => server.close(resolve)), new Promise(resolve => azure.close(resolve))]);
    await rm(root, { recursive: true, force: true });
  });
  const base = 'http://127.0.0.1:' + server.address().port;
  const token = { Authorization: 'Bearer demo' };
  const request = (path, options) => fetch(base + path, {
    ...options, headers: { ...token, ...options?.headers }, signal: AbortSignal.timeout(5000),
  });
  const unauthorized = await fetch(base + '/api/meetings');
  assert.equal(unauthorized.status, 401);
  assert.equal((await request('/api/meetings', { headers: { 'X-Forwarded-For': '192.168.1.1' } })).status, 404);
  assert.equal((await request('/api/meetings', { headers: { Origin: 'https://example.com' } })).status, 403);
  const created = await request('/api/meetings?title=Private Sitzung', {
    method: 'POST', body: audio, headers: { 'Content-Type': 'audio/wav' },
  });
  assert.equal(created.status, 201);
  const { id } = await created.json();
  const endpoint = '/api/meetings/' + id;
  assert.equal((await request(endpoint + '/analyze', { method: 'POST' })).status, 502);
  assert.deepEqual(Buffer.from(await (await request(endpoint + '/audio')).arrayBuffer()), audio);
  assert.equal((await fetch(base + endpoint + '/audio')).status, 401);
  const live = await request('/api/sessions');
  assert.deepEqual(await live.json(), { selected: null, sessions: [] });
  const publicEvents = await request('/api/live/events');
  const stream = publicEvents.body.getReader();
  assert.match(new TextDecoder().decode((await stream.read()).value), /"status":"waiting"/);
  await stream.cancel();
  const finished = await (await request(endpoint + '/analyze', { method: 'POST' })).json();
  assert.deepEqual(finished.turns.map(turn => turn.speaker), ['Sprecher 1', 'Sprecher 2']);
  const draft = await (await request(endpoint + '/draft', { method: 'POST' })).json();
  assert.deepEqual(draft.decisions, [{ text: 'Beschluss', source: 1 }]);
  const edited = await request(endpoint, { method: 'POST', body: JSON.stringify({ speakers: ['Eva', 'Paul'], notes: 'Beschluss' }) });
  assert.equal(edited.status, 200);
  const saved = await (await request(endpoint)).json();
  assert.equal(saved.turns[0].speaker, 'Eva');
  assert.equal(saved.notes, 'Beschluss');
  assert.equal((await (await request('/api/meetings')).json()).meetings[0].id, id);
  assert.equal(tries, 2);
});
