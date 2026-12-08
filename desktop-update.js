import { spawn } from 'node:child_process';
import { createHash, randomBytes, verify } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { chmod, copyFile, mkdir, mkdtemp, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { setTimeout as wait } from 'node:timers/promises';
import { createGunzip } from 'node:zlib';

export const repository = 'risajef/kirche-live';
const manifestName = 'kirche-live-update.json';
const signatureName = manifestName + '.sig';
const maxBinaryBytes = 250 * 1024 * 1024;
const validVersion = /^\d{1,4}\.\d{1,3}\.\d{1,3}$/;

export function isNewer(candidate, current) {
  if (!validVersion.test(candidate) || !validVersion.test(current)) return false;
  const left = candidate.split('.').map(Number);
  const right = current.split('.').map(Number);
  const index = left.findIndex((value, i) => value !== right[i]);
  return index !== -1 && left[index] > right[index];
}

async function response(fetcher, url, timeout) {
  const result = await fetcher(url, { signal: AbortSignal.timeout(timeout), headers: { 'User-Agent': 'Kirche-Live' } });
  if (!result.ok) throw new Error('GitHub HTTP ' + result.status);
  return result;
}

export function desktopUpdate({ executable, version, publicKey, fetcher = fetch, platform = process.platform }) {
  const target = platform === 'win32' ? 'windows-x64' : 'linux-x64';
  const payload = 'kirche-live-update-' + target + '.gz';
  const work = join(dirname(executable), '.kirche-live', 'updates');
  let lastCheck = 0;
  let checking;
  let available;
  let phase = 'idle';
  let failure;
  let staged;
  setTimeout(async () => {
    try {
      for (const entry of await readdir(work, { withFileTypes: true })) {
        if (!entry.isDirectory() || !entry.name.startsWith('stage-')) continue;
        const directory = join(work, entry.name);
        const completed = await stat(join(directory, 'finished')).catch(() => null);
        if (completed) await rm(directory, { recursive: true, force: true }).catch(() => {});
      }
    } catch {}
  }, 75_000).unref();

  function releaseUrl(tag, asset) {
    return 'https://github.com/' + repository + '/releases/download/' + tag + '/' + asset;
  }

  async function lookup() {
    const latest = await response(fetcher, 'https://api.github.com/repos/' + repository + '/releases/latest', 8000);
    const release = await latest.json();
    const next = /^v(\d{1,4}\.\d{1,3}\.\d{1,3})$/.exec(release.tag_name)?.[1];
    if (release.draft || release.prerelease || !next || !isNewer(next, version)) return undefined;
    if (![manifestName, signatureName, payload].every(name => release.assets?.some(asset => asset.name === name))) return undefined;
    const [metadata, signature] = await Promise.all([
      response(fetcher, releaseUrl(release.tag_name, manifestName), 8000),
      response(fetcher, releaseUrl(release.tag_name, signatureName), 8000),
    ]);
    const body = Buffer.from(await metadata.arrayBuffer());
    const signed = Buffer.from(await signature.arrayBuffer());
    if (body.length > 4096 || signed.length !== 64 || !verify(null, body, publicKey, signed)) {
      throw new Error('Die Update-Signatur ist ungültig.');
    }
    const manifest = JSON.parse(body);
    const asset = manifest.platforms?.[target];
    if (manifest.version !== next || asset?.file !== payload || !/^[0-9a-f]{64}$/.test(asset.sha256) ||
        !Number.isSafeInteger(asset.bytes) || asset.bytes <= 0 || asset.bytes > maxBinaryBytes) {
      throw new Error('Die Update-Metadaten sind ungültig.');
    }
    return { version: next, sha256: asset.sha256, bytes: asset.bytes, url: releaseUrl(release.tag_name, payload) };
  }

  function check() {
    if (checking) return checking;
    if (Date.now() - lastCheck < 5 * 60_000) return;
    lastCheck = Date.now();
    checking = lookup().then(next => {
      available = next;
    }).catch(() => {}).finally(() => { checking = undefined; });
    return checking;
  }

  async function status() {
    let result;
    try {
      result = JSON.parse(await readFile(join(work, 'result.json'), 'utf8'));
    } catch {}
    check();
    return {
      version, available: available?.version, state: checking && phase === 'idle' ? 'checking' : phase,
      error: failure || (result?.version !== version ? result?.error : undefined),
    };
  }

  async function install({ canRestart, reserveRestart, releaseRestart, onRestart, host, port }) {
    if (phase !== 'idle') throw new Error('Ein Update wird bereits installiert.');
    if (!available) throw new Error('Es ist kein Update verfügbar.');
    if (!canRestart()) throw new Error('Stoppe zuerst die laufende Aufnahme oder Verarbeitung.');
    phase = 'download';
    failure = undefined;
    const update = available;
    try {
      await mkdir(work, { recursive: true, mode: 0o700 });
      await rm(join(work, 'result.json'), { force: true });
      if (!staged) {
        const directory = await mkdtemp(join(work, 'stage-'));
        try {
          const next = join(directory, 'next-' + basename(executable));
          const hash = createHash('sha256');
          let bytes = 0;
          const integrity = new Transform({
            transform(chunk, _, callback) {
              bytes += chunk.length;
              if (bytes > update.bytes) return callback(new Error('Die Update-Datei ist zu gross.'));
              hash.update(chunk);
              callback(null, chunk);
            },
          });
          const download = await response(fetcher, update.url, 180_000);
          await pipeline(Readable.fromWeb(download.body), createGunzip(), integrity, createWriteStream(next, { mode: 0o700 }));
          if (bytes !== update.bytes || hash.digest('hex') !== update.sha256) {
            throw new Error('Die Update-Datei konnte nicht verifiziert werden.');
          }
          if (platform !== 'win32') await chmod(next, (await stat(executable)).mode & 0o777);
          const helper = join(directory, 'helper-' + basename(executable));
          await copyFile(executable, helper);
          staged = { next, helper, directory, version: update.version };
        } catch (error) {
          await rm(directory, { recursive: true, force: true });
          throw error;
        }
      }
      if (staged.version !== update.version) {
        await rm(staged.directory, { recursive: true, force: true });
        staged = undefined;
        throw new Error('Die verfügbare Version hat sich geändert. Starte das Update erneut.');
      }
      if (!canRestart()) throw new Error('Das Update ist bereit. Stoppe die laufende Aufnahme oder Verarbeitung und klicke erneut.');
      phase = 'restart';
      const token = randomBytes(32).toString('hex');
      const job = join(staged.directory, 'job.json');
      const report = join(work, 'result.json');
      await writeFile(job, JSON.stringify({ executable, next: staged.next, version: staged.version,
        parent: process.pid, cwd: process.cwd(), host, port, report, token }), { mode: 0o600 });
      if (!reserveRestart()) throw new Error('Stoppe zuerst die laufende Aufnahme oder Verarbeitung.');
      const child = spawn(staged.helper, ['--apply-update', job], { detached: true, stdio: 'inherit' });
      await new Promise((resolve, reject) => child.once('spawn', resolve).once('error', reject));
      child.unref();
      onRestart();
    } catch (error) {
      releaseRestart();
      phase = 'idle';
      failure = error.message || 'Das Update konnte nicht installiert werden.';
    }
  }

  return { check, status, install };
}

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error.code === 'EPERM';
  }
}

async function replace(from, to) {
  for (let i = 0; ; i++) {
    try {
      return await rename(from, to);
    } catch (error) {
      if (i >= 20 || !['EACCES', 'EBUSY', 'EPERM'].includes(error.code)) throw error;
      await wait(250);
    }
  }
}

export async function applyDesktopUpdate(job, {
  start = (file, options) => spawn(file, [], options), fetcher = fetch, isAlive = alive,
  interval = 250, shutdownAttempts = 100, healthAttempts = 120,
} = {}) {
  const { executable, next, version, parent, cwd, host, port, report, token } = job;
  const backup = join(dirname(next), 'previous-' + basename(executable));
  const launch = (healthToken) => start(executable, { cwd, stdio: 'inherit', detached: true, env: {
    ...process.env, PORT: String(port), HOST: host, KIRCHE_UPDATE_HEALTH: healthToken || '',
  } });
  let child;
  let canRollback = false;
  let parentExited = false;
  const finished = () => writeFile(join(dirname(next), 'finished'), '', { mode: 0o600 }).catch(() => {});
  try {
    for (let i = 0; isAlive(parent); i++) {
      if (i >= shutdownAttempts) throw new Error('Die bisherige Version konnte nicht beendet werden.');
      await wait(interval);
    }
    parentExited = true;
    await replace(executable, backup);
    canRollback = true;
    await replace(next, executable);
    child = launch(token);
    let exited = false;
    child.once('error', () => { exited = true; });
    child.once('exit', () => { exited = true; });
    const address = ['0.0.0.0', '::'].includes(host) ? (host === '::' ? '[::1]' : '127.0.0.1') : host;
    const health = new URL('http://localhost/api/updates/health');
    health.hostname = address.includes(':') && !address.startsWith('[') ? '[' + address + ']' : address;
    health.port = String(port);
    for (let i = 0; i < healthAttempts && !exited; i++) {
      await wait(interval);
      let result;
      try {
        result = await fetcher(health, {
          headers: { Authorization: 'Bearer ' + token }, signal: AbortSignal.timeout(800), redirect: 'error',
        });
      } catch {}
      if (result?.ok && (await result.json().catch(() => null))?.version === version) {
        await writeFile(report, JSON.stringify({ version }), { mode: 0o600 }).catch(() => {});
        await rm(backup, { force: true }).catch(() => {});
        await finished();
        child.unref();
        return true;
      }
    }
    throw new Error('Die neue Version konnte nicht gestartet werden.');
  } catch (error) {
    if (child?.pid && isAlive(child.pid)) {
      child.kill();
      for (let i = 0; i < shutdownAttempts && isAlive(child.pid); i++) await wait(interval);
    }
    let message = error.message;
    if (canRollback) {
      try {
        await replace(backup, executable);
        message += ' Die vorige Version wurde wiederhergestellt.';
        await finished();
      } catch {
        message += ' Die vorige Programmdatei liegt unter ' + backup;
      }
    }
    await writeFile(report, JSON.stringify({ version, error: message }), { mode: 0o600 }).catch(() => {});
    console.error(message);
    if (parentExited) {
      const previous = launch();
      previous.once('error', error => console.error(error.message));
      previous.unref();
    }
    return false;
  }
}
