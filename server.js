import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { loadEnvFile } from 'node:process';
import { getAsset, isSea } from 'node:sea';
import { pathToFileURL } from 'node:url';
import QRCode from 'qrcode';
import { createProviders, maxContextLength } from './providers.js';
import { languages } from './public/languages.js';

const maxAudioBytes = 44 + 16_000 * 2 * 8;
const sessionIdleMs = 90_000;
const separateLanguages = Object.keys(languages);
const demoLanguages = ['de', 'en', 'fr', 'uk'];
const assets = {
  '/': ['index.html', 'text/html'],
  '/app.js': ['app.js', 'text/javascript'],
  '/capture.js': ['capture.js', 'text/javascript'],
  '/languages.js': ['languages.js', 'text/javascript'],
  '/styles.css': ['styles.css', 'text/css'],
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
  for await (const part of request) parts.push(part);
  return Buffer.concat(parts);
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

export function buildServer(env = process.env, providers = createProviders(env)) {
  const demo = providers.mode === 'demo';
  if (!demo && (env.OPERATOR_PASSWORD || '').length < 16) throw new Error('OPERATOR_PASSWORD braucht mindestens 16 Zeichen.');
  const password = digest(env.OPERATOR_PASSWORD || 'demo');
  const allowedLanguages = demo ? demoLanguages : separateLanguages;
  const maxMinutes = Number(env.MAX_SESSION_MINUTES || 120);
  if (!Number.isInteger(maxMinutes) || maxMinutes < 1 || maxMinutes > 240) {
    throw new Error('MAX_SESSION_MINUTES muss zwischen 1 und 240 liegen.');
  }
  const publicUrl = env.PUBLIC_URL ? new URL(env.PUBLIC_URL).origin : null;
  let room;
  let comparing = false;

  function snapshot(current) {
    return {
      id: current.id, source: current.source, targets: current.targets,
      status: current.status, seconds: current.seconds, characters: current.characters,
      captions: current.captions,
    };
  }

  function send(response, event, data) {
    if (response.writableLength > 128_000) return response.destroy();
    response.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
  }

  function broadcast(current, event, data) {
    for (const client of current.clients) send(client, event, data);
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
    if (!room) return;
    const now = Date.now();
    if (now - room.touched > sessionIdleMs || now >= room.deadline) {
      finish(room);
      return;
    }
    for (const client of room.clients) {
      if (client.writableLength > 128_000) client.destroy();
      else client.write(': heartbeat\n\n');
    }
  }, 10_000).unref();

  function auth(request) {
    const authorization = request.headers.authorization || '';
    if (!authorization.startsWith('Bearer ') || !timingSafeEqual(digest(authorization.slice(7)), password)) {
      throw new HttpError(401, 'Das Kennwort stimmt nicht.');
    }
  }

  async function handle(request, response) {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('Permissions-Policy', 'microphone=(self)');
    response.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    const path = new URL(request.url, 'http://localhost').pathname;
    const method = request.method;
    if (method === 'GET' && (Object.hasOwn(assets, path) || /^\/listen\/[a-f0-9]{32}$/.test(path))) {
      const [file, type] = Object.hasOwn(assets, path) ? assets[path] : assets['/'];
      const contents = isSea()
        ? getAsset(file, 'utf8')
        : await readFile(new URL(`./public/${file}`, import.meta.url));
      response.writeHead(200, { 'Content-Type': `${type}; charset=utf-8` });
      response.end(contents);
      return;
    }
    if (method === 'GET' && path === '/api/config') {
      return json(response, 200, { demo, allowedLanguages, sttName: providers.sttName, mtName: providers.mtName, publicUrl, canCompare: Boolean(providers.compare) });
    }

    if (method === 'POST' && path === '/api/compare') {
      auth(request);
      if (!providers.compare) throw new HttpError(503, 'Konfiguriere Azure Translator und das LLM in .env.');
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
          targets.some(target => target === source || !allowedLanguages.includes(target))) {
        throw new HttpError(400, 'Wähle gültige Sprachen und füge einen kurzen Transkriptausschnitt ein.');
      }
      if (room || comparing) throw new HttpError(409, 'Beende zuerst die aktive Übertragung oder den laufenden Vergleich.');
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
      let settings;
      try {
        settings = JSON.parse(await readBody(request, 2048));
      } catch (error) {
        if (error instanceof HttpError) throw error;
        throw new HttpError(400, 'Ungültige Einstellungen.');
      }
      const { source, targets } = settings || {};
      if (!allowedLanguages.includes(source) || (demo && source !== 'de') ||
          !Array.isArray(targets) || targets.length < 1 || targets.length > 5 ||
          new Set(targets).size !== targets.length ||
          targets.some(target => target === source || !allowedLanguages.includes(target))) {
        throw new HttpError(400, 'Wähle eine Ausgangssprache und bis zu fünf andere Zielsprachen.');
      }
      if (room || comparing) throw new HttpError(409, 'Ein Gottesdienst oder Übersetzungsvergleich läuft bereits.');
      room = {
        id: randomBytes(16).toString('hex'), source, targets, index: 0, seconds: 0, characters: 0,
        status: 'live', touched: Date.now(), deadline: Date.now() + maxMinutes * 60_000,
        clients: new Set(), controller: new AbortController(), captions: [], busy: false,
      };
      return json(response, 201, snapshot(room));
    }

    const match = /^\/api\/room\/([a-f0-9]{32})\/(events|qr|clip|end|ping)$/.exec(path);
    if (!match) throw new HttpError(404, 'Seite nicht gefunden.');
    const [, id, action] = match;
    const publicAction = action === 'events' || action === 'qr';
    if (method !== (publicAction ? 'GET' : 'POST')) throw new HttpError(405, 'Methode nicht erlaubt.');
    if (!publicAction) auth(request);
    const current = room?.id === id ? room : null;
    if (action === 'events') {
      if (current?.clients.size >= 250) throw new HttpError(503, 'Die Teilnehmergrenze ist erreicht.');
      response.writeHead(200, { 'Content-Type': 'text/event-stream', 'X-Accel-Buffering': 'no' });
      send(response, 'state', current ? snapshot(current) : { status: 'ended' });
      if (!current) return response.end();
      current.clients.add(response);
      response.on('close', () => current.clients.delete(response));
      return;
    }
    if (!current) throw new HttpError(404, 'Dieser Gottesdienst ist beendet.');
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
      finish(current);
      return json(response, 200, { status: 'ended' });
    }
    if (Date.now() >= current.deadline) {
      finish(current);
      throw new HttpError(410, 'Das Zeitlimit wurde erreicht.');
    }
    if (action === 'ping') {
      current.touched = Date.now();
      return json(response, 200, { status: current.status });
    }

    if (current.busy) throw new HttpError(409, 'Ein Abschnitt wird bereits verarbeitet.');
    const index = Number(request.headers['x-clip-index']);
    if (index >= 0 && index === current.index - 1) return json(response, 200, { index: current.index });
    if (!Number.isSafeInteger(index) || index !== current.index) throw new HttpError(409, 'Abschnitt ist nicht in der erwarteten Reihenfolge.');
    current.busy = true;
    try {
      const audio = await readBody(request, demo ? 0 : maxAudioBytes);
      if (current.controller.signal.aborted) throw new HttpError(410, 'Der Gottesdienst wurde beendet.');
      const seconds = demo ? 0 : wavSeconds(audio);
      if (current.seconds + seconds > maxMinutes * 60) {
        finish(current);
        throw new HttpError(410, 'Das Audiolimit wurde erreicht.');
      }
      current.touched = Date.now();
      current.seconds += seconds;
      current.index++;
      const params = { index, source: current.source, locale: languages[current.source][1], targets: current.targets, signal: current.controller.signal };
      let text = '';
      let translations = {};
      let issue = '';
      try {
        text = (await providers.transcribe({ ...params, audio })).slice(0, 4000);
      } catch (error) {
        console.error('Transkription fehlgeschlagen:', error.name);
        issue = 'Transkription vorübergehend nicht verfügbar.';
      }
      if (text && !params.signal.aborted) {
        current.characters += [...text].length * current.targets.length;
        try {
          const context = current.captions.slice(-8).map(caption => caption.text).join('\n').slice(-maxContextLength);
          translations = await providers.translate({ ...params, text, context });
        } catch (error) {
          console.error('Übersetzung fehlgeschlagen:', error.name);
        }
        translations = Object.fromEntries(current.targets
          .filter(target => typeof translations[target] === 'string' && translations[target].trim())
          .map(target => [target, translations[target].slice(0, 8000)]));
        if (Object.keys(translations).length < current.targets.length) issue = 'Eine Übersetzung fehlt. Der Originaltext bleibt sichtbar.';
      }
      if (!params.signal.aborted) {
        if (text) {
          const caption = { index, text, translations };
          current.captions.push(caption);
          if (current.captions.length > 40) current.captions.shift();
          broadcast(current, 'caption', caption);
        }
        broadcast(current, 'usage', { seconds: current.seconds, characters: current.characters, issue });
      }
      return json(response, 200, { index: current.index, issue });
    } finally {
      current.busy = false;
    }
  }

  const server = createServer({ requestTimeout: 20_000, headersTimeout: 10_000 }, (request, response) => {
    handle(request, response).catch(error => {
      if (response.destroyed) return;
      if (response.headersSent) return response.end();
      if (!(error instanceof HttpError)) console.error('Anfrage fehlgeschlagen:', error.name);
      json(response, error.status || 500, { error: error.status ? error.message : 'Die Anfrage konnte nicht abgeschlossen werden.' });
    });
  });
  server.on('close', () => clearInterval(timer));
  return server;
}

const executable = isSea();
if (executable || (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)) {
  if (executable) {
    try {
      loadEnvFile(join(dirname(process.execPath), '.env'));
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }

  const port = Number(process.env.PORT || 3000);
  const host = process.env.HOST || (executable ? '127.0.0.1' : '0.0.0.0');
  const server = buildServer();
  server.listen(port, host, () => console.log(`Kirche Live auf Port ${server.address().port}`));
}
