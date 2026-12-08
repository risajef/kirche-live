import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, open, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { meetingProtocol } from '../meeting-protocol.js';
import { analysisWindowBytes, bytesPerSecond, wavHeader } from '../public/meeting-audio.js';

test('MP-04 maintains a two-hour meeting timeline, ranged playback and isolated live speaker labels', async t => {
  const root = await mkdtemp(join(tmpdir(), 'kirche-long-meeting-'));
  const requests = [];
  let draftInput;
  const meetings = meetingProtocol(root, () => ({
    AZURE_SPEECH_ENDPOINT: 'https://test.invalid', AZURE_SPEECH_KEY: 'test',
    MT_LLM_BASE_URL: 'https://draft.invalid', MT_LLM_API_KEY: 'test', MT_LLM_MODEL: 'test',
  }),
    () => 'test', async (url, options) => {
      if (url === 'https://draft.invalid/chat/completions') {
        draftInput = JSON.parse(JSON.parse(options.body).messages[1].content);
        const content = JSON.stringify({ decisions: [{ text: 'Beschluss', source: 1 }], tasks: [], openQuestions: [] });
        return Response.json({ choices: [{ message: { content } }] });
      }
      const diarize = JSON.parse(options.body.get('definition')).diarization.enabled;
      const audio = options.body.get('audio');
      const header = Buffer.from(await audio.slice(0, 44).arrayBuffer());
      requests.push({ diarize, size: audio.size, wavBytes: header.readUInt32LE(40) });
      return Response.json({ phrases: [{ speaker: 1, offsetMilliseconds: 250, text: 'Test' }] });
    });
  const server = createServer((request, response) => {
    const path = new URL(request.url, 'http://localhost').pathname;
    meetings(request, response, path).catch(error => {
      response.writeHead(error.status || 500, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify({ error: error.message }));
    });
  }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await rm(root, { recursive: true, force: true });
  });
  const base = 'http://127.0.0.1:' + server.address().port + '/api/meetings';
  const post = (path, body) => fetch(base + path, { method: 'POST', body });
  const initial = await (await post('/capture?mode=precise&title=Zwei%20Stunden')).json();
  assert.equal(initial.mode, 'precise');
  const long = '/' + initial.id;
  const data = Buffer.from([1, 2, 3, 4]);
  for (let i = 0; i < 2; i++) {
    const chunk = await post(long + '/chunk?offset=0', data);
    assert.deepEqual(await chunk.json(), { offset: 4 });
  }
  assert.equal((await post(long + '/chunk?offset=0', Buffer.from([1, 0, 0, 2]))).status, 409);
  assert.equal(requests.length, 0);

  const bytes = 120 * 60 * bytesPerSecond;
  // Advance the local WAV to the two-hour boundary without a real Azure call or prolonged audio input.
  const audio = await open(join(root, initial.id, 'audio.wav'), 'r+');
  await audio.truncate(44 + bytes);
  await audio.write(wavHeader(bytes), 0, 44, 0);
  await audio.close();
  assert.equal((await (await post(long + '/finish')).json()).audioBytes, bytes);
  const { url } = await (await post(long + '/playback')).json();
  const path = new URL(url, base).pathname;
  assert.ok(meetings.hasPlaybackTicket({ method: 'GET', url }, path));
  assert.ok(!meetings.hasPlaybackTicket({ method: 'GET', url }, '/api/meetings/00000000-0000-0000-0000-000000000000/audio'));
  const range = await fetch(new URL(url, base), { headers: { Range: 'bytes=44-47' } });
  assert.equal(range.status, 206);
  assert.deepEqual(Buffer.from(await range.arrayBuffer()), data);

  const analyzed = await (await post(long + '/analyze')).json();
  assert.equal(requests.length, 6);
  assert.ok(requests.every(item => item.diarize && item.size === analysisWindowBytes + 44 && item.wavBytes === analysisWindowBytes));
  assert.equal(analyzed.turns[5].start, 100 * 60 * 1000 + 250);
  assert.equal(analyzed.turns[5].speaker, 'Teil 6 · Sprecher 1');

  const live = await (await post('/capture?mode=live&title=%20')).json();
  assert.match(live.title, /^Sitzung-\d{4}(?:-\d{2}){5}$/);
  const prefix = '/' + live.id;
  await post(prefix + '/chunk?offset=0', data);
  const preview = await (await post(prefix + '/preview?offset=0&length=4')).json();
  assert.deepEqual(preview.turns, [{ text: 'Test', speaker: 'Live', start: 250 }]);
  assert.equal(requests.at(-1).diarize, false);
  const reopened = await (await fetch(base + prefix)).json();
  assert.equal(reopened.title, live.title);
  assert.deepEqual(reopened.liveTurns, preview.turns);
  await post(prefix + '/finish');
  const draft = await (await post(prefix + '/draft')).json();
  assert.deepEqual(draftInput, [{ source: 1, ...preview.turns[0] }]);
  assert.deepEqual(draft.decisions, [{ text: 'Beschluss', source: 1 }]);
});
