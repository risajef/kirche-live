import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { EventEmitter, once } from 'node:events';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { gzipSync } from 'node:zlib';
import { applyDesktopUpdate, desktopUpdate, isNewer } from '../desktop-update.js';
import { buildServer } from '../server.js';

test('UP-01 release comparison and signed payload selection reject altered metadata', async () => {
  const version = '0.10.0';
  assert.ok(isNewer(version, '0.5.0'));
  assert.ok(!isNewer(version, version));
  assert.ok(!isNewer('0.10.0-beta', '0.5.0'));
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const file = 'kirche-live-update-linux-x64.gz';
  const assets = [file, 'kirche-live-update.json', 'kirche-live-update.json.sig'].map(name => ({ name }));
  const manifest = Buffer.from(JSON.stringify({ version, platforms: {
    'linux-x64': { file, bytes: 3, sha256: createHash('sha256').update('app').digest('hex') },
  } }));
  const signature = sign(null, manifest, privateKey);
  function makeUpdater(changed) {
    return desktopUpdate({ platform: 'linux', executable: '/unused/kirche-live', version: '0.5.0', publicKey,
      async fetcher(url) {
        if (url.endsWith('/latest')) return Response.json({ tag_name: 'v' + version, assets });
        if (url.endsWith('.sig')) return new Response(signature);
        return new Response(changed ? Buffer.concat([manifest, Buffer.from(' ')]) : manifest);
      } });
  }
  const valid = makeUpdater(false);
  await valid.check();
  assert.equal((await valid.status()).available, version);
  const damaged = makeUpdater(true);
  await damaged.check();
  assert.equal((await damaged.status()).available, undefined);
});

test('UP-02 install only stages a binary when its decompressed hash matches', async t => {
  const root = await mkdtemp(join(tmpdir(), 'kirche-download-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const file = 'kirche-live-update-linux-x64.gz';
  const assets = [file, 'kirche-live-update.json', 'kirche-live-update.json.sig'].map(name => ({ name }));
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const manifest = Buffer.from(JSON.stringify({ version: '0.6.0', platforms: {
    'linux-x64': { file, bytes: 3, sha256: createHash('sha256').update('app').digest('hex') },
  } }));
  const server = desktopUpdate({ platform: 'linux', executable: join(root, 'kirche-live'), version: '0.5.0', publicKey,
    async fetcher(url) {
      if (url.endsWith('/latest')) return Response.json({ tag_name: 'v0.6.0', assets });
      if (url.endsWith('.sig')) return new Response(sign(null, manifest, privateKey));
      if (url.endsWith('.gz')) return new Response(gzipSync('bad'));
      return new Response(manifest);
    } });
  await server.check();
  await server.install({ canRestart: () => true, reserveRestart: assert.fail, releaseRestart() {}, onRestart: assert.fail });
  assert.match((await server.status()).error, /nicht verifiziert/);
});

test('UP-02 helper replaces the binary, checks health and rolls back if the new server fails', async t => {
  const root = await mkdtemp(join(tmpdir(), 'kirche-restart-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const executable = join(root, 'kirche-live');
  const next = join(root, 'next');
  const report = join(root, 'result.json');
  const settings = join(root, '.env');
  await writeFile(settings, 'original settings');
  for (const healthy of [true, false]) {
    await writeFile(executable, 'old binary');
    await writeFile(next, 'new binary');
    const launched = [];
    const ok = await applyDesktopUpdate({ executable, next, report, version: '0.6.0', parent: 11, cwd: root,
      port: 3010, host: '0.0.0.0', token: 'test' }, {
      isAlive: () => false, interval: 1, healthAttempts: 1,
      start(file, options) {
        launched.push([file, options.env.KIRCHE_UPDATE_HEALTH]);
        const child = new EventEmitter();
        child.unref = () => {};
        return child;
      },
      fetcher(url, options) {
        assert.equal(url.href, 'http://127.0.0.1:3010/api/updates/health');
        assert.equal(options.headers.Authorization, 'Bearer test');
        return Promise.resolve(healthy ? Response.json({ version: '0.6.0' }) : new Response(null, { status: 500 }));
      },
    });
    assert.equal(ok, healthy);
    assert.equal(await readFile(executable, 'utf8'), healthy ? 'new binary' : 'old binary');
    assert.equal(await readFile(settings, 'utf8'), 'original settings');
    assert.deepEqual(launched, healthy ? [[executable, 'test']] : [[executable, 'test'], [executable, '']]);
  }
});

test('UP-02 installing is restricted to local authenticated operators and idle meetings', async t => {
  const root = await mkdtemp(join(tmpdir(), 'kirche-update-api-'));
  await mkdir(root, { recursive: true });
  let installed = 0;
  const update = {
    async status() { return { state: 'idle', available: '0.6.0' }; },
    async install({ canRestart, reserveRestart, releaseRestart }) {
      assert.equal(canRestart(), true);
      assert.equal(reserveRestart(), true);
      assert.equal(canRestart(), false);
      releaseRestart();
      installed++;
    },
  };
  const server = buildServer({ APP_MODE: 'demo' }, undefined, undefined, join(root, 'sessions.sqlite'), update, '0.5.0');
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    await rm(root, { recursive: true, force: true });
  });
  const base = 'http://127.0.0.1:' + server.address().port;
  const auth = { Authorization: 'Bearer demo' };
  assert.equal((await fetch(base + '/api/updates', { method: 'POST' })).status, 401);
  assert.equal((await fetch(base + '/api/updates', { method: 'POST', headers: { ...auth, Origin: 'https://example.org' } })).status, 404);
  const lease = active => fetch(base + '/api/meetings/recording', { method: 'POST', headers: auth,
    body: JSON.stringify({ id: '00000000-0000-0000-0000-000000000001', active }) });
  assert.equal((await lease(true)).status, 200);
  assert.equal((await fetch(base + '/api/updates', { method: 'POST', headers: auth })).status, 409);
  assert.equal((await lease(false)).status, 200);
  assert.equal((await fetch(base + '/api/updates', { method: 'POST', headers: auth })).status, 202);
  assert.equal(installed, 1);
});
