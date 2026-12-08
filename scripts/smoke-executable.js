import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { once } from 'node:events';
import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const root = fileURLToPath(new URL('../', import.meta.url));
const temp = await mkdtemp(join(tmpdir(), 'kirche live test-'));
const install = join(temp, 'installation');
const name = process.platform === 'win32' ? 'kirche-live.exe' : 'kirche-live';
const executable = join(install, name);
let child;
let closed;
let stdout;

try {
  await mkdir(install);
  await copyFile(join(root, 'dist', name), executable);
  await writeFile(join(install, '.env'), [
    'APP_MODE=demo',
    'HOST=127.0.0.1',
    'PORT=0',
    'PUBLIC_URL=https://kirche-live.example',
  ].join('\n'));
  await assert.rejects(promisify(execFile)(executable, ['--apply-update', join(temp, 'missing-job.json')], {
    cwd: temp, timeout: 5000,
  }), error => error.stderr.includes('ENOENT') && !error.killed);
  const overrides = new Set(['APP_MODE', 'HOST', 'PORT', 'PUBLIC_URL', 'OPERATOR_PASSWORD']);
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !overrides.has(key.toUpperCase())));
  child = spawn(executable, { cwd: temp, env, stdio: ['ignore', 'pipe', 'inherit'] });
  stdout = createInterface({ input: child.stdout });
  closed = once(child, 'close');
  const startup = [];
  const actualPort = (async () => {
    let port;
    for await (const line of stdout) {
      startup.push(line);
      port ??= /^  Technik im Browser +http:\/\/localhost:(\d+)\/$/.exec(line)?.[1];
      if (port && line.trim() === `Privates Protokoll     http://localhost:${port}/protocol`) return port;
    }
  })();
  const port = await Promise.race([
    actualPort,
    closed.then(([code]) => { throw new Error(`Executable wurde vor dem Start beendet (Exit-Code ${code}).`); }),
    new Promise((_, reject) => {
      setTimeout(() => reject(new Error('Startadressen fehlen.')), 10_000).unref();
    }),
  ]);
  assert.ok(port, startup.join('\n'));

  const request = (path, options) => fetch(`http://127.0.0.1:${port}${path}`, {
    ...options, signal: AbortSignal.timeout(5000),
  });
  const { demo, publicUrl, version, canUpdate } = await (await request('/api/config')).json();
  assert.equal(demo, true);
  assert.match(version, /^\d+\.\d+\.\d+$/);
  assert.equal(canUpdate, true);
  assert.equal(publicUrl, 'https://kirche-live.example');
  for (const [path, expected] of [
    ['/', /<title>Kirche Live<\/title>/],
    ['/styles.css', /\.studio/],
    ['/app.js', /function operator/],
    ['/capture.js', /registerProcessor/],
    ['/protocol', /type="radio" name="meeting-mode" value="live" checked/],
    ['/protocol.js', /api\/meetings/],
    ['/meeting-import.js', /importMeetingAudio/],
    ['/meeting-microphone.js', /startMeetingMicrophone/],
    ['/meeting-live-segments.js', /class MeetingLiveSegments/],
    ['/segments.js', /class SpeechSegments/],
    ['/mediabunny.mjs', /BlobSource/],
    ['/languages.js', /Deutsch/],
    ['/translation-languages.js', /Japanisch/],
  ]) {
    const response = await request(path);
    assert.equal(response.status, 200, path);
    assert.match(await response.text(), expected, path);
  }
  for (const path of ['/', '/listen', '/protocol']) {
    const html = await (await request(path)).text();
    assert.match(html, /<link rel="icon"[^>]+kirche-live-icon\.png/);
    assert.match(html, /<link rel="icon"[^>]+kirche-live-icon\.svg/);
    assert.match(html, /<img class="mark"[^>]+kirche-live-mark\.png/);
  }
  for (const path of ['/kirche-live-mark.png', '/kirche-live-icon.png']) {
    const png = await request(path);
    assert.equal(png.headers.get('content-type'), 'image/png');
    const bytes = Buffer.from(await png.arrayBuffer());
    assert.deepEqual(bytes.subarray(0, 8), Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  }
  const svg = await request('/kirche-live-icon.svg');
  assert.equal(svg.headers.get('content-type'), 'image/svg+xml');
  assert.match(await svg.text(), /<title[^>]*>Kirche Live<\/title>/);
  const font = await request('/dm-sans.woff2');
  assert.equal(font.headers.get('content-type'), 'font/woff2');
  assert.equal(Buffer.from(await font.arrayBuffer()).subarray(0, 4).toString(), 'wOF2');
  const published = await request('/listen');
  assert.equal(published.status, 200);
  const sessionList = await request('/api/sessions', { headers: { Authorization: 'Bearer demo' } });
  assert.deepEqual(await sessionList.json(), { sessions: [], selected: null });

  const room = await request('/api/room', {
    method: 'POST',
    headers: { Authorization: 'Bearer demo', 'Content-Type': 'application/json' },
    body: JSON.stringify({ source: 'de', targets: ['en'] }),
  });
  assert.equal(room.status, 201);
  const { id } = await room.json();
  const qr = await request(`/api/room/${id}/qr`);
  assert.equal(qr.status, 200);
  assert.equal(Buffer.from(await qr.arrayBuffer()).subarray(1, 4).toString(), 'PNG');
  console.log('Executable startet eigenständig und liefert Weboberfläche, Demo und QR-Code.');
} finally {
  stdout?.close();
  if (child) {
    child.kill();
    await closed.catch(() => {});
  }
  await rm(temp, { recursive: true, force: true });
}
