import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { networkInterfaces } from 'node:os';
import { dirname, join } from 'node:path';
import { loadEnvFile } from 'node:process';
import { getAsset, isSea } from 'node:sea';
import { pathToFileURL } from 'node:url';
import QRCode from 'qrcode';
import { createProviders, maxContextLength, MissingProviderSetting, ProviderHttpError } from './providers.js';
import { credentialStatus, credentialUpdates, providerEnvironment, readCredentials, writeCredentials } from './provider-credentials.js';
import { languages, sourceLanguages } from './public/languages.js';
import { audioSampleRate, maxClipSeconds } from './public/segments.js';
import { openSessions } from './session-store.js';
import { exportSession, importSession, originalType, maxArchiveBytes } from './session-archive.js';
import { meetingProtocol } from './meeting-protocol.js';
import { applyDesktopUpdate, desktopUpdate } from './desktop-update.js';

const maxAudioBytes = 44 + audioSampleRate * 2 * maxClipSeconds;
const sessionIdleMs = 90_000;
const audienceLeaseMs = 30_000;
const separateLanguages = Object.keys(languages);
const demoLanguages = ['de', 'en', 'fr', 'uk'];
function lanAddresses() {
  return Object.values(networkInterfaces()).flat().filter(item =>
    item.family === 'IPv4' && !item.internal && !item.address.startsWith('169.254.')).map(item => item.address);
}

const assets = {
  '/': ['index.html', 'text/html'],
  '/protocol': ['protocol.html', 'text/html'],
  '/protocol.js': ['protocol.js', 'text/javascript'],
  '/meeting-capture.js': ['meeting-capture.js', 'text/javascript'],
  '/meeting-microphone.js': ['meeting-microphone.js', 'text/javascript'],
  '/meeting-audio.js': ['meeting-audio.js', 'text/javascript'],
  '/meeting-live-segments.js': ['meeting-live-segments.js', 'text/javascript'],
  '/meeting-import.js': ['meeting-import.js', 'text/javascript'],
  '/read-along.js': ['read-along.js', 'text/javascript'],
  '/mediabunny.mjs': ['mediabunny.mjs', 'text/javascript'],
  '/app.js': ['app.js', 'text/javascript'],
  '/capture.js': ['capture.js', 'text/javascript'],
  '/segments.js': ['segments.js', 'text/javascript'],
  '/languages.js': ['languages.js', 'text/javascript'],
  '/translation-languages.js': ['translation-languages.js', 'text/javascript'],
  '/styles.css': ['styles.css', 'text/css'],
  '/kirche-live-mark.png': ['kirche-live-mark.png', 'image/png'],
  '/kirche-live-icon.png': ['kirche-live-icon.png', 'image/png'],
  '/kirche-live-icon.svg': ['kirche-live-icon.svg', 'image/svg+xml'],
  '/dm-sans.woff2': ['dm-sans.woff2', 'font/woff2'],
  '/dm-sans-latin-ext.woff2': ['dm-sans-latin-ext.woff2', 'font/woff2'],
};

function digest(value) {
  return createHash('sha256').update(value).digest();
}

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function json(response, status, body) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(body));
}

async function readBody(request, limit) {
  const total = Number(request.headers['content-length']);
  if (!Number.isSafeInteger(total) || total < 0 || total > limit) {
    throw new HttpError(413, 'Ungültige Anfragegröße.');
  }
  const parts = [];
  let received = 0;
  for await (const part of request) {
    received += part.length;
    if (received > limit) throw new HttpError(413, 'Ungültige Anfragegröße.');
    parts.push(part);
  }
  return Buffer.concat(parts);
}

async function parseInput(request) {
  try {
    const input = JSON.parse(await readBody(request, 2048));
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error();
    return input;
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(400, 'Ungültige Einstellungen.');
  }
}

function wavSeconds(audio) {
  const bytes = audio.length - 44;
  if (bytes < 3200 || bytes % 2 ||
      audio.toString('ascii', 0, 4) !== 'RIFF' || audio.readUInt32LE(4) !== audio.length - 8 ||
      audio.toString('ascii', 8, 16) !== 'WAVEfmt ' || audio.readUInt32LE(16) !== 16 ||
      audio.readUInt16LE(20) !== 1 || audio.readUInt16LE(22) !== 1 ||
      audio.readUInt32LE(24) !== 16_000 || audio.readUInt32LE(28) !== 32_000 ||
      audio.readUInt16LE(32) !== 2 || audio.readUInt16LE(34) !== 16 ||
      audio.toString('ascii', 36, 40) !== 'data' || audio.readUInt32LE(40) !== bytes) {
    throw new HttpError(400, 'Erwartet wird eine WAV-Datei mit Mono-PCM, 16 kHz und 16 Bit.');
  }
  return bytes / 32_000;
}

function expireAudience(audience, now) {
  for (const [listener, lease] of audience) {
    if (lease.expiresAt <= now) audience.delete(listener);
  }
}

export function buildServer(env = process.env, providers, credentialsFile, sessionsFile, update, version) {
  const sessions = sessionsFile ? openSessions(sessionsFile) : undefined;
  const canConfigureProviders = Boolean(credentialsFile && (env.OPERATOR_PASSWORD || '').length >= 16);
  let credentials = credentialsFile ? readCredentials(credentialsFile) : {};
  let effectiveEnv = providerEnvironment(env, credentials);
  const meetings = sessionsFile && meetingProtocol(join(dirname(sessionsFile), 'meetings'), () => effectiveEnv, () =>
    isSea() ? getAsset('meeting-summary.txt', 'utf8') : readFile(new URL('./public/meeting-summary.txt', import.meta.url), 'utf8'));

  function availableProviders(settings) {
    try {
      return createProviders(settings);
    } catch (error) {
      if (!canConfigureProviders || !(error instanceof MissingProviderSetting)) throw error;
    }
  }

  providers ??= availableProviders(effectiveEnv);
  const demo = (providers?.mode ?? env.APP_MODE ?? 'demo') === 'demo';
  if (!demo && (env.OPERATOR_PASSWORD || '').length < 16) throw new Error('OPERATOR_PASSWORD braucht mindestens 16 Zeichen.');
  const password = digest(env.OPERATOR_PASSWORD || 'demo');
  const allowedLanguages = demo ? demoLanguages : sourceLanguages;
  const translationLanguages = demo ? demoLanguages : separateLanguages;
  const maxMinutes = Number(env.MAX_SESSION_MINUTES || 120);
  if (!Number.isInteger(maxMinutes) || maxMinutes < 1 || maxMinutes > 240) {
    throw new Error('MAX_SESSION_MINUTES muss zwischen 1 und 240 liegen.');
  }
  const publicUrl = env.PUBLIC_URL ? new URL(env.PUBLIC_URL).origin : null;
  let room;
  let comparing = false;
  let writing = 0;
  let restarting = false;
  const meetingRecordings = new Map();
  const listeners = new Set();
  const guestConnections = new Map();

  function clientIp(request) {
    return request.socket.remoteAddress?.replace(/^::ffff:/, '') || 'unbekannt';
  }

  function guestStream(request, response, current, connections) {
    const ip = clientIp(request);
    if (current?.blockedVisitors?.has(ip)) {
      send(response, 'removed', {});
      response.end();
      return;
    }
    guestConnections.set(response, { ip, connections });
    response.on('close', () => guestConnections.delete(response));
  }

  function visitors(current) {
    const ips = new Map();
    for (const [response, { ip, connections }] of guestConnections) {
      if (connections === current.clients || (current.persistent && connections === listeners)) {
        if (!response.writableEnded) ips.set(ip, (ips.get(ip) || 0) + 1);
      }
    }
    const selections = new Map();
    const now = Date.now();
    for (const lease of (current.audience || current.visitorSelections)?.values() || []) {
      if (!lease.selection || lease.expiresAt <= now || current.blockedVisitors.has(lease.ip)) continue;
      if (!ips.has(lease.ip)) ips.set(lease.ip, 0);
      if (!selections.has(lease.ip)) selections.set(lease.ip, new Map());
      const counts = selections.get(lease.ip);
      counts.set(lease.selection, (counts.get(lease.selection) || 0) + 1);
    }
    return [...new Set([...ips.keys(), ...current.blockedVisitors])].sort().map(ip => ({
      ip, connections: ips.get(ip) || 0, blocked: current.blockedVisitors.has(ip),
      languages: [...(selections.get(ip) || [])].sort(([a], [b]) => a.localeCompare(b))
        .map(([language, count]) => ({ language, count })),
    }));
  }

  function activeLanguages(current) {
    const leases = current.audience?.values() ?? [];
    return [...new Set([...leases].map(lease => lease.language).filter(Boolean))].sort();
  }

  function publishAudience(current) {
    if (!current.persistent) return;
    const active = activeLanguages(current);
    if (active.join(',') === current.activeLanguages.join(',')) return;
    current.activeLanguages = active;
    broadcast(current, 'audience', { active, languages: [...current.languages] });
  }

  function snapshot(current) {
    return {
      id: current.id, source: current.source, targets: current.targets,
      status: current.status, seconds: current.seconds, characters: current.characters,
      captions: current.captions, canSpeakOnServer: Boolean(current.guestSpeech || current.savedSpeech),
      audienceTranslation: Boolean(current.audience),
      persistent: Boolean(current.persistent), recording: current.recording, nextIndex: current.index,
      activeLanguages: current.activeLanguages, languages: current.languages && [...current.languages],
    };
  }

  function send(response, event, data) {
    if (response.writableEnded) return;
    if (response.writableLength > 128_000) return response.destroy();
    response.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  }

  function broadcast(current, event, data) {
    for (const client of current.clients) send(client, event, data);
    if (current.persistent && room === current) {
      for (const client of listeners) send(client, event, data);
    }
  }

  function pause(current) {
    current.recording = false;
    if (!current.busy) reconcileArchivedClips(current);
    broadcast(current, 'recording', { recording: false });
  }

  function reconcileArchivedClips(current) {
    const saved = sessions.get(current.id);
    if (saved.nextIndex <= current.index) return;
    current.index = saved.nextIndex;
    current.seconds = saved.seconds;
    current.characters = saved.characters;
    current.captions = sessions.recent(current.id);
    broadcast(current, 'state', snapshot(current));
  }

  function finish(current) {
    if (room !== current) return;
    room = null;
    current.status = 'ended';
    current.controller.abort();
    broadcast(current, 'state', { status: 'ended' });
    for (const client of current.clients) client.end();
    current.clients.clear();
  }

  const timer = setInterval(() => {
    for (const client of listeners) {
      if (client.writableLength > 128_000) client.destroy();
      else client.write(': heartbeat\n\n');
    }
    if (!room) return;
    const now = Date.now();
    if (room.audience) {
      expireAudience(room.audience, now);
      publishAudience(room);
    } else if (room.visitorSelections) expireAudience(room.visitorSelections, now);
    if (room.recording !== false && (now - room.touched > sessionIdleMs || now >= room.deadline)) {
      if (room.persistent) pause(room);
      else return finish(room);
    }
    for (const client of room.clients) {
      if (client.writableLength > 128_000) client.destroy();
      else client.write(': heartbeat\n\n');
    }
  }, 10_000).unref();

  function authorized(request) {
    const authorization = request.headers.authorization || '';
    return authorization.startsWith('Bearer ') && timingSafeEqual(digest(authorization.slice(7)), password);
  }

  function auth(request) {
    if (!authorized(request)) throw new HttpError(401, 'Das Kennwort stimmt nicht.');
  }

  function config() {
    const options = values => Object.entries(values || {}).map(([id, provider]) => ({ id, name: provider.name }));
    return {
      demo, allowedLanguages, maxMinutes, publicUrl, canConfigureProviders,
      needsProviderSetup: !providers, sessionArchive: Boolean(sessions), canUpdate: Boolean(update), version,
      sttName: providers?.sttName, sttOptions: options(providers?.speechOptions),
      mtName: providers?.mtName, mtOptions: options(providers?.translationOptions),
      canCompare: Boolean(providers?.compare), canSynthesize: Boolean(
        effectiveEnv.PROVIDER_PRESET === 'openai' ? providers?.guestSpeech : providers?.synthesize),
    };
  }

  function shareOrigin(request) {
    if (publicUrl) return publicUrl;
    const host = request.headers.host || 'localhost';
    const url = new URL(`http://${host}`);
    if (env.HOST === '0.0.0.0' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) {
      const [address] = lanAddresses();
      if (address) url.hostname = address;
    }
    return url.origin;
  }

  let archiveBusy = false;
  function requireIdle() {
    if (archiveBusy) throw new HttpError(409, 'Ein Sitzungsexport läuft bereits.');
    if ((room && (!room.persistent || room.recording || room.busy)) || comparing) {
      throw new HttpError(409, 'Stoppe zuerst die Aufnahme oder den laufenden Vergleich.');
    }
  }

  function selectSession(saved) {
    if (room?.id !== saved.id) {
      if (room) finish(room);
      room = {
        id: saved.id, title: saved.title, source: saved.source, persistent: true, recording: false, status: 'live',
        targets: translationLanguages.filter(code => code !== saved.source), languages: new Set(saved.languages), activeLanguages: [],
        index: saved.nextIndex, seconds: saved.seconds, characters: saved.characters,
        audience: new Map(), blockedVisitors: new Set(), operatorTicket: randomBytes(32).toString('hex'),
        captions: sessions.recent(saved.id), clients: new Set(), controller: new AbortController(),
        guestSpeech: providers?.guestSpeech, savedSpeech: sessions.hasSpeech(saved.id),
        guestSpeechJobs: 0, captionAudio: new WeakMap(), speechInProgress: new Map(),
      };
      for (const client of listeners) send(client, 'state', snapshot(room));
    }
    return { ...snapshot(room), title: room.title, operatorTicket: room.operatorTicket };
  }

  function chooseProviders({ sttProvider, mtProvider }) {
    if (!providers) throw new HttpError(503, 'Hinterlege zuerst die Zugangsdaten für die ausgewählten Anbieter.');
    const speechOptions = providers.speechOptions || {};
    const translationOptions = providers.translationOptions || {};
    if (sttProvider !== undefined && (typeof sttProvider !== 'string' || !Object.hasOwn(speechOptions, sttProvider))) {
      throw new HttpError(400, 'Wähle einen verfügbaren Transkriptionsanbieter.');
    }
    if (mtProvider !== undefined && (typeof mtProvider !== 'string' || !Object.hasOwn(translationOptions, mtProvider))) {
      throw new HttpError(400, 'Wähle einen verfügbaren Übersetzungsanbieter.');
    }
    return { transcribe: speechOptions[sttProvider]?.run || providers.transcribe, translate: translationOptions[mtProvider]?.run || providers.translate };
  }

  function localRequest(request) {
    const local = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(request.headers.host || '');
    const forwarded = Object.keys(request.headers).some(name => name === 'forwarded' || name.startsWith('x-forwarded-'));
    return local && !forwarded && ['::1', '127.0.0.1', '::ffff:127.0.0.1'].includes(request.socket.remoteAddress);
  }

  function sameOrigin(request) {
    return request.headers['sec-fetch-site'] !== 'cross-site' &&
      (!request.headers.origin || request.headers.origin === 'http://' + request.headers.host);
  }

  function canRestart() {
    const now = Date.now();
    for (const [id, expires] of meetingRecordings) if (expires <= now) meetingRecordings.delete(id);
    return !restarting && !writing && !comparing && !meetingRecordings.size &&
      !(room && (!room.persistent || room.recording || room.busy || room.guestSpeechJobs));
  }

  async function updates(request, response, path) {
    const method = request.method;
    if (path === '/api/updates/health' && method === 'GET' && env.KIRCHE_UPDATE_HEALTH &&
        request.headers.authorization === 'Bearer ' + env.KIRCHE_UPDATE_HEALTH) {
      return json(response, 200, { version });
    }
    if (!update || !localRequest(request) || !sameOrigin(request)) throw new HttpError(404, 'Hier sind keine Updates verfügbar.');
    if (path === '/api/updates' && method === 'GET') return json(response, 200, await update.status());
    if (path !== '/api/updates' || method !== 'POST') throw new HttpError(405, 'Methode nicht erlaubt.');
    auth(request);
    if (!canRestart()) throw new HttpError(409, 'Stoppe zuerst die Aufnahme oder warte, bis die Verarbeitung abgeschlossen ist.');
    const current = await update.status();
    if (current.state !== 'idle' || !current.available) throw new HttpError(409, 'Im Moment kann kein Update installiert werden.');
    void update.install({
      canRestart,
      reserveRestart() {
        if (!canRestart()) return false;
        restarting = true;
        return true;
      },
      releaseRestart() { restarting = false; },
      host: env.HOST || '127.0.0.1',
      port: server.address().port,
      onRestart() {
        server.close();
        server.closeAllConnections();
      },
    }).catch(error => console.error('Update:', error.message));
    return json(response, 202, {});
  }

  async function handle(request, response) {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('Permissions-Policy', 'microphone=(self)');
    response.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; media-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    const url = new URL(request.url, 'http://localhost');
    const path = url.pathname;
    const method = request.method;
    if (path === '/protocol' || path === '/api/meetings' || path.startsWith('/api/meetings/')) {
      if (!meetings || !localRequest(request)) throw new HttpError(404, 'Diese Ansicht ist nur am Gastgebergerät verfügbar.');
      if (path !== '/protocol') {
        if (!meetings.hasPlaybackTicket(request, path)) auth(request);
        if (!sameOrigin(request)) throw new HttpError(403, 'Öffne das Protokoll über localhost auf dem Gastgebergerät.');
        if (path === '/api/meetings/recording' && method === 'POST') {
          const { id, active } = await parseInput(request);
          if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id) || typeof active !== 'boolean') {
            throw new HttpError(400, 'Ungültige Aufnahme.');
          }
          if (active) meetingRecordings.set(id, Date.now() + 120_000);
          else meetingRecordings.delete(id);
          return json(response, 200, {});
        }
        return meetings(request, response, path);
      }
    }
    if (method === 'GET' && (Object.hasOwn(assets, path) || path === '/listen' || /^\/listen\/[a-f0-9]{32}$/.test(path))) {
      const [file, type] = Object.hasOwn(assets, path) ? assets[path] : assets['/'];
      const binary = !type.startsWith('text/');
      const contents = isSea()
        ? binary ? Buffer.from(getAsset(file)) : getAsset(file, 'utf8')
        : await readFile(new URL(file === 'mediabunny.mjs'
          ? './node_modules/mediabunny/dist/bundles/mediabunny.min.mjs' : `./public/${file}`, import.meta.url));
      response.writeHead(200, { 'Content-Type': binary ? type : `${type}; charset=utf-8` });
      response.end(contents);
      return;
    }
    if (method === 'GET' && path === '/api/config') {
      return json(response, 200, { ...config(), shareUrl: sessions && new URL('/listen', shareOrigin(request)).href });
    }
    if (method === 'GET' && path === '/api/operator') {
      auth(request);
      return json(response, 200, {});
    }
    if (method === 'GET' && path === '/api/live/events') {
      if (listeners.size >= 250) throw new HttpError(503, 'Die Teilnehmergrenze ist erreicht.');
      response.writeHead(200, { 'Content-Type': 'text/event-stream', 'X-Accel-Buffering': 'no' });
      guestStream(request, response, room, listeners);
      if (response.writableEnded) return;
      send(response, 'state', room?.persistent ? snapshot(room) : { status: 'waiting' });
      listeners.add(response);
      response.on('close', () => listeners.delete(response));
      return;
    }
    if (method === 'GET' && path === '/api/live/qr') {
      const png = await QRCode.toBuffer(new URL('/listen', shareOrigin(request)).href, { width: 240, margin: 2 });
      response.writeHead(200, { 'Content-Type': 'image/png' });
      response.end(png);
      return;
    }
    if (sessions && path === '/api/sessions' && ['GET', 'POST'].includes(method)) {
      auth(request);
      if (method === 'GET') {
        return json(response, 200, {
          sessions: sessions.list(), selected: room?.persistent ? { ...snapshot(room), title: room.title, operatorTicket: room.operatorTicket } : null,
        });
      }
      const { source, title } = await parseInput(request);
      if (!allowedLanguages.includes(source)) throw new HttpError(400, 'Wähle eine gültige Ausgangssprache.');
      requireIdle();
      return json(response, 201, selectSession(sessions.create(source, title)));
    }
    if (sessions && path === '/api/sessions/import' && method === 'POST') {
      auth(request);
      requireIdle();
      const file = await readBody(request, maxArchiveBytes);
      requireIdle();
      const archive = importSession(file, allowedLanguages, translationLanguages);
      return json(response, 201, selectSession(sessions.importArchive(archive)));
    }
    const archived = /^\/api\/sessions\/([a-f0-9]{32})\/(select|audio|export)(?:\/(\d{1,8}))?$/.exec(path);
    if (sessions && archived) {
      auth(request);
      const [, id, action, index] = archived;
      if (method === 'POST' && action === 'select' && !index) {
        requireIdle();
        const saved = sessions.get(id);
        if (!saved) throw new HttpError(404, 'Sitzung nicht gefunden.');
        return json(response, 200, selectSession(saved));
      }
      if (method === 'GET' && action === 'export' && !index) {
        requireIdle();
        const saved = sessions.get(id);
        if (!saved) throw new HttpError(404, 'Sitzung nicht gefunden.');
        const controller = new AbortController();
        const abort = () => controller.abort();
        response.on('close', abort);
        archiveBusy = true;
        try {
          const file = await exportSession(sessions, saved, { ffmpeg: env.FFMPEG_PATH || 'ffmpeg', signal: controller.signal });
          if (!response.destroyed) {
            response.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Length': file.length,
              'Content-Disposition': 'attachment; filename="kirche-live-' + id + '.zip"', 'Cache-Control': 'no-store' });
            response.end(file);
          }
        } finally {
          archiveBusy = false;
          response.off('close', abort);
        }
        return;
      }
      if (method === 'GET' && action === 'audio' && index) {
        const audio = sessions.audio(id, Number(index));
        if (!audio?.length) throw new HttpError(404, 'Für diesen Abschnitt ist kein Originalton vorhanden.');
        response.writeHead(200, { 'Content-Type': originalType(audio), 'Content-Length': audio.length });
        response.end(audio);
        return;
      }
      throw new HttpError(405, 'Methode nicht erlaubt.');
    }
    if (path === '/api/provider-credentials') {
      auth(request);
      if (!canConfigureProviders) throw new HttpError(403, 'Für die Schlüsselverwaltung wird ein eigenes Technikkennwort mit mindestens 16 Zeichen benötigt.');
      if (method === 'GET') return json(response, 200, credentialStatus(effectiveEnv));
      if (method !== 'POST') throw new HttpError(405, 'Methode nicht erlaubt.');
      const body = await readBody(request, 8192);
      let updates;
      try {
        updates = credentialUpdates(JSON.parse(body));
      } catch (error) {
        throw new HttpError(400, error instanceof SyntaxError ? 'Ungültige Zugangsdaten.' : error.message);
      }
      if (Object.keys(updates).length) {
        const nextCredentials = { ...credentials, ...updates };
        const nextEnv = providerEnvironment(env, nextCredentials);
        const nextProviders = availableProviders(nextEnv);
        writeCredentials(credentialsFile, nextCredentials);
        credentials = nextCredentials;
        effectiveEnv = nextEnv;
        providers = nextProviders;
      }
      return json(response, 200, { status: credentialStatus(effectiveEnv), config: config() });
    }

    if (method === 'POST' && path === '/api/speech') {
      auth(request);
      const speak = effectiveEnv.PROVIDER_PRESET === 'openai' ? providers?.guestSpeech :
        providers?.synthesize && (async params => ({ audio: await providers.synthesize(params), type: 'audio/mpeg' }));
      if (!speak) throw new HttpError(503, 'Die Sprachausgabe des Servers ist nicht konfiguriert.');
      let input;
      try {
        input = JSON.parse(await readBody(request, 64_000));
      } catch (error) {
        if (error instanceof HttpError) throw error;
        throw new HttpError(400, 'Ungültige Anfrage für die Sprachausgabe.');
      }
      const { text, language } = input || {};
      if (typeof text !== 'string' || !text.trim() || text.length > 8000 || !translationLanguages.includes(language)) {
        throw new HttpError(400, 'Wähle einen gültigen Textabschnitt und eine Sprache.');
      }
      const controller = new AbortController();
      response.once('close', () => controller.abort());
      let result;
      try {
        result = await speak({ text, locale: languages[language][1], signal: controller.signal });
      } catch (error) {
        if (response.destroyed) return;
        console.error('Sprachausgabe fehlgeschlagen:', error.status || error.name);
        throw new HttpError(502, 'Sprachausgabe vorübergehend nicht verfügbar.');
      }
      if (!response.destroyed) {
        response.writeHead(200, { 'Content-Type': result.type, 'Content-Length': result.audio.length });
        response.end(result.audio);
      }
      return;
    }

    if (method === 'POST' && path === '/api/compare') {
      auth(request);
      if (!providers?.compare) throw new HttpError(503, 'Konfiguriere Azure Translator und das LLM.');
      let input;
      try {
        input = JSON.parse(await readBody(request, 24_000));
      } catch (error) {
        if (error instanceof HttpError) throw error;
        throw new HttpError(400, 'Ungültige Vergleichsanfrage.');
      }
      const { text, context = '', source, targets } = input || {};
      if (typeof text !== 'string' || !text.trim() || text.length > 1800 ||
          typeof context !== 'string' || context.length > maxContextLength ||
          !allowedLanguages.includes(source) || !Array.isArray(targets) || targets.length < 1 || targets.length > 5 ||
          new Set(targets).size !== targets.length ||
          targets.some(target => target === source || !translationLanguages.includes(target))) {
        throw new HttpError(400, 'Wähle gültige Sprachen und füge einen kurzen Transkriptausschnitt ein.');
      }
      requireIdle();
      comparing = true;
      const controller = new AbortController();
      response.once('close', () => controller.abort());
      try {
        const results = await providers.compare({ text: text.trim(), context, source, targets, signal: controller.signal });
        if (!response.destroyed) return json(response, 200, { results });
      } finally {
        comparing = false;
      }
      return;
    }

    if (method === 'POST' && path === '/api/room') {
      auth(request);
      const settings = await parseInput(request);
      const { source, audioFile } = settings;
      const audienceTranslation = settings?.audienceTranslation === true && audioFile !== true;
      const targets = audienceTranslation ? translationLanguages.filter(code => code !== source) : settings?.targets;
      if (!allowedLanguages.includes(source) || (demo && source !== 'de') ||
          !Array.isArray(targets) || targets.length < 1 || (!audienceTranslation && targets.length > 5) ||
          new Set(targets).size !== targets.length ||
          targets.some(target => target === source || !translationLanguages.includes(target))) {
        throw new HttpError(400, 'Wähle eine Ausgangssprache und bis zu fünf andere Zielsprachen.');
      }
      if (room || comparing) throw new HttpError(409, 'Ein Gottesdienst oder Übersetzungsvergleich läuft bereits.');
      room = {
        id: randomBytes(16).toString('hex'), source, targets, audioFile: !demo && audioFile === true,
        index: 0, seconds: 0, characters: 0,
        ...chooseProviders(settings),
        guestSpeech: providers.guestSpeech, guestSpeechJobs: 0, captionAudio: new WeakMap(),
        audience: audienceTranslation ? new Map() : undefined, visitorSelections: new Map(), blockedVisitors: new Set(), operatorTicket: randomBytes(32).toString('hex'),
        status: 'live', touched: Date.now(), deadline: Date.now() + maxMinutes * 60_000,
        clients: new Set(), controller: new AbortController(), captions: [], busy: false,
      };
      return json(response, 201, { ...snapshot(room), operatorTicket: room.operatorTicket });
    }

    const match = /^\/api\/room\/([a-f0-9]{32})\/(events|qr|speech|clip|end|ping|audience|record|transcript|visitors)$/.exec(path);
    if (!match) throw new HttpError(404, 'Seite nicht gefunden.');
    const [, id, action] = match;
    if (action === 'visitors') {
      auth(request);
      const current = room?.id === id ? room : null;
      if (!current) throw new HttpError(404, 'Diese Sitzung ist beendet.');
      if (method === 'GET') return json(response, 200, { visitors: visitors(current) });
      if (method !== 'POST') throw new HttpError(405, 'Methode nicht erlaubt.');
      const { ip, blocked } = await parseInput(request);
      if (room !== current) throw new HttpError(409, 'Wähle die Sitzung erneut aus.');
      if (typeof ip !== 'string' || typeof blocked !== 'boolean' || !visitors(current).some(visitor => visitor.ip === ip)) {
        throw new HttpError(400, 'Unbekannter Besucher.');
      }
      if (blocked) {
        current.blockedVisitors.add(ip);
        for (const [client, connection] of guestConnections) {
          if (connection.ip === ip && (connection.connections === current.clients ||
              (current.persistent && connection.connections === listeners))) {
            send(client, 'removed', {});
            connection.connections.delete(client);
            client.end();
          }
        }
        const leases = current.audience || current.visitorSelections;
        for (const [listener, lease] of leases || []) {
          if (lease.ip === ip) leases.delete(listener);
        }
        publishAudience(current);
      } else current.blockedVisitors.delete(ip);
      return json(response, 200, { visitors: visitors(current) });
    }
    const publicAction = ['events', 'qr', 'speech', 'transcript'].includes(action);
    if (method !== (publicAction ? 'GET' : 'POST')) throw new HttpError(405, 'Methode nicht erlaubt.');
    if (!publicAction && action !== 'audience') auth(request);
    const current = room?.id === id ? room : null;
    if (action === 'events') {
      if (current?.clients.size >= 250) throw new HttpError(503, 'Die Teilnehmergrenze ist erreicht.');
      response.writeHead(200, { 'Content-Type': 'text/event-stream', 'X-Accel-Buffering': 'no' });
      if (!current || url.searchParams.get('operator') !== current.operatorTicket) guestStream(request, response, current, current?.clients);
      if (response.writableEnded) return;
      send(response, 'state', current ? snapshot(current) : { status: 'ended' });
      if (!current) return response.end();
      current.clients.add(response);
      response.on('close', () => current.clients.delete(response));
      return;
    }
    if (!current) throw new HttpError(404, 'Dieser Gottesdienst ist beendet.');
    if ((publicAction || action === 'audience') && current.blockedVisitors.has(clientIp(request)) && !authorized(request)) {
      throw new HttpError(403, 'Die Technik hat diesen Besucher entfernt.');
    }
    if (action === 'transcript') {
      if (!current.persistent) throw new HttpError(404, 'Für diesen Raum ist kein Archiv verfügbar.');
      return json(response, 200, { captions: sessions.transcript(id) });
    }
    if (action === 'record') {
      if (!current.persistent) throw new HttpError(405, 'Dieser Raum kann nicht fortgesetzt werden.');
      const settings = await parseInput(request);
      if (room !== current) throw new HttpError(409, 'Wähle die Sitzung erneut aus.');
      requireIdle();
      reconcileArchivedClips(current);
      Object.assign(current, chooseProviders(settings), {
        recording: true, audioFile: !demo && settings.audioFile === true,
        recordingStartSeconds: current.seconds, touched: Date.now(), deadline: Date.now() + maxMinutes * 60_000,
        guestSpeech: providers.guestSpeech,
      });
      broadcast(current, 'recording', { recording: true, canSpeakOnServer: Boolean(current.guestSpeech || current.savedSpeech) });
      return json(response, 200, snapshot(current));
    }
    if (action === 'speech') {
      const query = new URL(request.url, 'http://localhost').searchParams;
      const index = query.get('index') || '';
      const language = query.get('language');
      if (!/^\d{1,8}$/.test(index) || (language !== current.source && !current.targets.includes(language))) {
        throw new HttpError(400, 'Wähle einen gültigen Abschnitt und eine Sprache des Gottesdienstes.');
      }
      const caption = current.captions.find(item => item.index === Number(index)) ||
        (current.persistent && sessions.caption(id, Number(index)));
      const text = language === current.source ? caption?.text : caption?.translations[language];
      if (!text) throw new HttpError(404, 'Für diesen Abschnitt liegt kein Text in der gewählten Sprache vor.');

      const saved = current.persistent && sessions.speech(id, Number(index), language);
      if (saved) {
        response.writeHead(200, { 'Content-Type': saved.type, 'Content-Length': saved.audio.length });
        response.end(saved.audio);
        return;
      }
      if (!current.guestSpeech) throw new HttpError(503, 'Für diesen Gottesdienst ist keine serverseitige Sprachausgabe verfügbar.');
      let audioByLanguage = current.persistent ? current.speechInProgress.get(Number(index)) : current.captionAudio.get(caption);
      if (!audioByLanguage) {
        audioByLanguage = new Map();
        if (current.persistent) current.speechInProgress.set(Number(index), audioByLanguage);
        else current.captionAudio.set(caption, audioByLanguage);
      }
      if (!audioByLanguage.has(language)) {
        if (current.guestSpeechJobs >= 8) throw new HttpError(503, 'Die Sprachausgabe ist ausgelastet.');
        current.guestSpeechJobs++;
        const speech = Promise.resolve()
          .then(() => current.guestSpeech({ text, locale: languages[language][1], signal: current.controller.signal }))
          .then(result => {
            if (current.persistent && !current.controller.signal.aborted) {
              sessions.saveSpeech(id, Number(index), language, result);
              current.savedSpeech = true;
            }
            return result;
          })
          .finally(() => {
            current.guestSpeechJobs--;
            if (current.persistent) {
              audioByLanguage.delete(language);
              if (!audioByLanguage.size) current.speechInProgress.delete(Number(index));
            }
          });
        audioByLanguage.set(language, speech);
      }
      let speech;
      try {
        speech = await audioByLanguage.get(language);
      } catch (error) {
        if (current.controller.signal.aborted || response.destroyed) return response.end();
        console.error('Sprachausgabe für Publikum fehlgeschlagen:', error.status || error.name);
        throw new HttpError(502, 'Dieser Abschnitt konnte nicht vorgelesen werden.');
      }
      if (!response.destroyed) {
        response.writeHead(200, { 'Content-Type': speech.type, 'Content-Length': speech.audio.length });
        response.end(speech.audio);
      }
      return;
    }
    if (action === 'qr') {
      const origin = publicUrl || request.headers.origin || `http://${request.headers.host}`;
      // The browser supplies its own origin via query when using an HTTPS proxy.
      const supplied = new URL(request.url, origin).searchParams.get('origin');
      let linkOrigin = origin;
      if (!publicUrl && supplied) {
        const candidate = new URL(supplied);
        if (['https:', 'http:'].includes(candidate.protocol) && candidate.host === request.headers.host) linkOrigin = candidate.origin;
      }
      const png = await QRCode.toBuffer(new URL(`/listen/${id}`, linkOrigin).href, { width: 360, margin: 2 });
      response.writeHead(200, { 'Content-Type': 'image/png' });
      response.end(png);
      return;
    }
    if (action === 'end') {
      if (current.persistent) {
        pause(current);
        return json(response, 200, { status: 'live', recording: false });
      }
      finish(current);
      return json(response, 200, { status: 'ended' });
    }
    if ((!current.persistent || current.recording) && Date.now() >= current.deadline) {
      if (current.persistent) pause(current);
      else finish(current);
      throw new HttpError(410, 'Das Zeitlimit wurde erreicht.');
    }
    if (action === 'ping') {
      current.touched = Date.now();
      return json(response, 200, { status: current.status });
    }
    if (action === 'audience') {
      let input;
      try {
        input = JSON.parse(await readBody(request, 1024));
      } catch (error) {
        if (error instanceof HttpError) throw error;
        throw new HttpError(400, 'Ungültige Sprachmeldung.');
      }
      if (current.controller.signal.aborted) throw new HttpError(410, 'Der Gottesdienst wurde beendet.');
      if (current.blockedVisitors.has(clientIp(request))) throw new HttpError(403, 'Die Technik hat diesen Besucher entfernt.');
      const { listener, language: selection, sequence } = input || {};
      if (typeof listener !== 'string' || !/^[a-f0-9]{32}$/.test(listener) ||
          (selection !== null && selection !== current.source && !current.targets.includes(selection)) || !Number.isSafeInteger(sequence) || sequence < 1) {
        throw new HttpError(400, 'Ungültige Sprachmeldung.');
      }
      const now = Date.now();
      const leases = current.audience || current.visitorSelections;
      expireAudience(leases, now);
      const previous = leases.get(listener);
      if (previous && previous.sequence >= sequence) {
        return json(response, 200, { fromIndex: previous.fromIndex });
      }
      if (!previous && leases.size >= 500) throw new HttpError(503, 'Die Teilnehmergrenze ist erreicht.');
      // Report the original language too, but only selected target languages
      // in demand-driven rooms trigger translations.
      const language = current.audience && selection !== current.source ? selection : null;
      const fromIndex = language === null ? null : previous?.language === language ? previous.fromIndex
        : Math.max(current.index, (current.inFlightIndex ?? -1) + 1);
      leases.set(listener, { selection, language, sequence, fromIndex, expiresAt: now + audienceLeaseMs, ip: clientIp(request) });
      if (current.persistent && language && !current.languages.has(language)) {
        current.languages.add(language);
        sessions.languages(id, [...current.languages]);
      }
      publishAudience(current);
      return json(response, 200, { fromIndex });
    }

    if (current.persistent && !current.recording) throw new HttpError(409, 'Starte zuerst die Aufnahme.');
    if (current.busy) throw new HttpError(409, 'Ein Abschnitt wird bereits verarbeitet.');
    const index = Number(request.headers['x-clip-index']);
    if (index >= 0 && index === current.index - 1) return json(response, 200, { index: current.index });
    if (!Number.isSafeInteger(index) || index !== current.index) throw new HttpError(409, 'Abschnitt ist nicht in der erwarteten Reihenfolge.');
    current.busy = true;
    try {
      const audio = await readBody(request, demo ? 0 : maxAudioBytes);
      if (current.controller.signal.aborted) throw new HttpError(410, 'Der Gottesdienst wurde beendet.');
      if (current.persistent && !current.recording) throw new HttpError(409, 'Die Aufnahme wurde gestoppt.');
      const seconds = demo ? 0 : wavSeconds(audio);
      if (current.seconds - (current.recordingStartSeconds || 0) + seconds > maxMinutes * 60) {
        if (current.persistent) pause(current);
        else finish(current);
        throw new HttpError(410, 'Das Audiolimit wurde erreicht.');
      }
      if (current.persistent && !sessions.addClip(id, index, audio, seconds)) {
        throw new HttpError(409, 'Für diesen Abschnitt wurde bereits anderes Audio gespeichert.');
      }
      current.touched = Date.now();
      current.inFlightIndex = index;
      const params = { index, source: current.source, locale: languages[current.source][1], signal: current.controller.signal };
      let text = '';
      let translations = {};
      let issue = '';
      let issueStage;
      let characters = 0;
      try {
        text = (await current.transcribe({ ...params, audio })).slice(0, 4000);
      } catch (error) {
        const status = error instanceof ProviderHttpError ? error.status : undefined;
        console.error('Transkription fehlgeschlagen:', status ? `HTTP ${status}` : error.name);
        if (current.audioFile && [429, 500, 502, 503, 504].includes(status)) {
          if (error.retryAfter !== undefined) response.setHeader('Retry-After', error.retryAfter);
          if (status === 429) throw new HttpError(429, 'Der Transkriptionsdienst hat sein Anfragelimit erreicht (HTTP 429).');
          throw new HttpError(503, `Der Transkriptionsdienst ist vorübergehend nicht verfügbar (HTTP ${status}).`);
        }
        if (current.audioFile && [401, 402, 403].includes(status)) {
          throw new HttpError(502, `Der Transkriptionsdienst hat den Zugriff abgelehnt (HTTP ${status}). Prüfe die Zugangsdaten und den Tarif.`);
        }
        issueStage = 'transcription';
        issue = status ? `Transkription fehlgeschlagen (HTTP ${status}).`
          : error.name === 'TimeoutError' ? 'Der Transkriptionsdienst hat nicht rechtzeitig geantwortet.'
          : 'Transkription vorübergehend nicht verfügbar.';
      }
      current.seconds += seconds;
      current.index++;
      let targets = current.targets;
      if (current.audience) {
        expireAudience(current.audience, Date.now());
        publishAudience(current);
        targets = [...new Set([...current.audience.values()]
          .filter(lease => lease.language && lease.fromIndex <= index).map(lease => lease.language))];
      }
      if (text && targets.length && !params.signal.aborted) {
        characters = [...text].length * targets.length;
        current.characters += characters;
        try {
          const context = current.captions.slice(-8).map(caption => caption.text).join('\n').slice(-maxContextLength);
          translations = await current.translate({ ...params, targets, text, context });
        } catch (error) {
          console.error('Übersetzung fehlgeschlagen:', error.name);
        }
        translations = Object.fromEntries(targets
          .filter(target => typeof translations[target] === 'string' && translations[target].trim())
          .map(target => [target, translations[target].slice(0, 8000)]));
        if (Object.keys(translations).length < targets.length) {
          issueStage = 'translation';
          issue = 'Eine Übersetzung fehlt. Der Originaltext bleibt sichtbar.';
        }
      }
      let caption;
      if (!params.signal.aborted) {
        if (text || current.persistent) {
          caption = { index, text, translations };
          if (current.audience) caption.requestedTargets = targets;
          if (current.persistent) {
            caption.hasAudio = !demo;
            sessions.finishClip(id, index, caption, characters);
          }
          current.captions.push(caption);
          if (current.captions.length > 40) current.captions.shift();
          broadcast(current, 'caption', caption);
        }
        broadcast(current, 'usage', { seconds: current.seconds, characters: current.characters, issue });
      }
      return json(response, 200, {
        index: current.index, issue,
        issueStage: current.audioFile ? issueStage : undefined,
        caption: current.audioFile ? caption : undefined,
      });
    } finally {
      current.inFlightIndex = undefined;
      current.busy = false;
    }
  }

  const server = createServer({ requestTimeout: 20_000, headersTimeout: 10_000 }, (request, response) => {
    const path = request.url?.split('?')[0];
    const isUpdate = path === '/api/updates' || path === '/api/updates/health';
    const mutation = !isUpdate && !['GET', 'HEAD'].includes(request.method);
    if (mutation && restarting) return json(response, 503, { error: 'Kirche Live startet neu.' });
    if (mutation) writing++;
    const operation = isUpdate ? updates(request, response, path) : handle(request, response);
    operation.catch(error => {
      if (response.destroyed) return;
      if (response.headersSent) return response.end();
      if (!error.status) console.error('Anfrage fehlgeschlagen:', error.name);
      json(response, error.status || 500, { error: error.status ? error.message : 'Die Anfrage konnte nicht abgeschlossen werden.' });
    }).finally(() => { if (mutation) writing--; });
  });
  server.on('close', () => {
    clearInterval(timer);
    room?.controller.abort();
    sessions?.close();
  });
  return server;
}

const executable = isSea();
if (executable && process.argv[2] === '--apply-update') {
  readFile(process.argv[3], 'utf8').then(JSON.parse).then(applyDesktopUpdate).catch(error => {
    console.error('Update:', error.message);
    process.exitCode = 1;
  });
} else if (executable || (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)) {
  if (executable) {
    try {
      loadEnvFile(join(dirname(process.execPath), '.env'));
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }

  const port = Number(process.env.PORT || 3000);
  const host = process.env.HOST || '127.0.0.1';
  const root = executable ? dirname(process.execPath) : process.cwd();
  const credentialsFile = join(root, '.env.provider-credentials.json');
  const version = executable ? getAsset('release-version', 'utf8') : undefined;
  const update = executable ? desktopUpdate({ executable: process.execPath, version, publicKey: getAsset('update-public.pem', 'utf8') }) : undefined;
  const server = buildServer(process.env, undefined, credentialsFile, join(root, '.kirche-live', 'sessions.sqlite'), update, version);
  server.on('error', error => {
    console.error(error.code === 'EADDRINUSE'
      ? `Port ${port} ist bereits belegt. Beende den anderen Server oder ändere PORT in .env.`
      : `Der Server konnte nicht gestartet werden. ${error.message}`);
    process.exitCode = 1;
  });
  server.listen(port, host, () => {
    const actualPort = server.address().port;
    const local = `http://localhost:${actualPort}`;
    const bind = server.address().address;
    const wildcard = bind === '0.0.0.0' || bind === '::';
    const loopback = bind === '127.0.0.1' || bind === '::1';
    const explicit = `http://${bind.includes(':') ? '[' + bind + ']' : bind}:${actualPort}`;
    const wifi = wildcard ? lanAddresses().map(address => `http://${address}:${actualPort}`) : loopback ? [] : [explicit];
    const guestOrigins = process.env.PUBLIC_URL ? [new URL(process.env.PUBLIC_URL).origin] : wifi;
    console.log([
      'Kirche Live läuft. Lass dieses Fenster geöffnet.',
      `  Technik im Browser     ${wildcard || loopback ? local : explicit}/`,
      wildcard || loopback ? `  Privates Protokoll     ${local}/protocol`
        : '  Privates Protokoll     Für localhost HOST=0.0.0.0 setzen und neu starten.',
      ...guestOrigins.map(origin => `  Publikum               ${origin}/listen`),
      ...(guestOrigins.length ? [] : ['  Publikum im WLAN       HOST=0.0.0.0 in .env setzen, dann neu starten.']),
      ...(process.env.OPERATOR_PASSWORD || (process.env.APP_MODE && process.env.APP_MODE !== 'demo') ? [] : ['  Demo-Kennwort           demo']),
      '  Server beenden          Strg+C',
    ].join('\n'));
    update?.check()?.then(async () => {
      const { available } = await update.status();
      if (available) console.log(`  Update auf v${available}. Öffne die Technikansicht zum Installieren.`);
    });
  });
}
