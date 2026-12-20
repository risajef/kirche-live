import { languages } from './languages.js';
import { audioFrameSize, audioSampleRate, SpeechSegments } from './segments.js';
import { readingRate, setSpeechRate } from './read-along.js';

const maxAudioFileBytes = 50 * 1024 * 1024;

const byId = id => document.getElementById(id);
const guestId = /^\/listen\/([a-f0-9]{32})$/.exec(location.pathname)?.[1];
const fixedGuest = location.pathname === '/listen';
const flags = { de: '🇩🇪', en: '🇬🇧', fr: '🇫🇷', uk: '🇺🇦', ar: '🇸🇦', es: '🇪🇸', it: '🇮🇹', pl: '🇵🇱', 'pt-PT': '🇵🇹', ro: '🇷🇴', ru: '🇷🇺', tr: '🇹🇷' };

function notice(id, message) {
  byId(id).textContent = message;
  byId(id).hidden = !message;
}

function status(message) {
  byId('connection').textContent = message;
}

async function api(path, options) {
  const response = await fetch(path, { ...options, signal: AbortSignal.timeout(28_000) });
  if (!response.ok) {
    const error = new Error((await response.json()).error);
    error.status = response.status;
    const retryAfter = response.headers.get('Retry-After');
    if (retryAfter !== null) error.retryAfterMs = Number(retryAfter) * 1000;
    throw error;
  }
  return response.json();
}

function subscribe(id, handlers, operatorTicket) {
  const path = id ? `/api/room/${id}/events` : '/api/live/events';
  const events = new EventSource(operatorTicket ? `${path}?operator=${operatorTicket}` : path);
  for (const [type, handler] of Object.entries(handlers)) {
    events.addEventListener(type, event => handler(JSON.parse(event.data)));
  }
  return events;
}

function option(code) {
  const item = new Option(languages[code][0], code);
  const [label, locale, germanName, nativeName] = languages[code];
  item.lang = label === germanName && label !== nativeName ? 'de' : locale;
  return item;
}

function wav(samples) {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  const encode = new TextEncoder();
  for (const [offset, label] of [[0, 'RIFF'], [8, 'WAVEfmt '], [36, 'data']]) {
    bytes.set(encode.encode(label), offset);
  }
  view.setUint32(4, buffer.byteLength - 8, true);
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, audioSampleRate, true);
  view.setUint32(28, audioSampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  view.setUint32(40, samples.length * 2, true);
  samples.forEach((value, index) => view.setInt16(44 + index * 2, value, true));
  return buffer;
}

function showDesktopUpdates(installed, authorization) {
  const banner = byId('desktop-update');
  const message = byId('update-message');
  const button = byId('install-update');
  let installing;
  let requestedAt;
  let lastError;

  async function refresh() {
    try {
      const state = await api('/api/updates');
      if (state.version !== installed) {
        location.reload();
        return;
      }
      button.hidden = !state.available || Boolean(installing);
      banner.hidden = !state.available && !state.error && !installing;
      if (installing && state.state === 'idle' && state.error) {
        installing = undefined;
        button.hidden = !state.available;
      }
      if (installing) {
        message.textContent = state.state === 'restart' ? 'Kirche Live startet neu …' :
          `Update auf v${installing} wird geladen und geprüft …`;
      } else {
        message.textContent = lastError || state.error || (state.available ? `Update auf v${state.available} verfügbar` : '');
        button.dataset.version = state.available || '';
      }
    } catch {
      if (installing) message.textContent = Date.now() - requestedAt > 180_000
        ? 'Der Server ist noch nicht erreichbar. Prüfe das Serverfenster.'
        : 'Warte auf den Neustart von Kirche Live …';
    }
    setTimeout(refresh, installing ? 1500 : 15_000);
  }

  button.onclick = async () => {
    if (!authorization()) {
      lastError = 'Entsperre zuerst die Technik, um das Update zu installieren.';
      message.textContent = lastError;
      byId('password').focus();
      return;
    }
    lastError = undefined;
    button.disabled = true;
    try {
      await api('/api/updates', { method: 'POST', headers: { Authorization: authorization() } });
      installing = button.dataset.version;
      requestedAt = Date.now();
      button.hidden = true;
      message.textContent = `Update auf v${installing} wird vorbereitet …`;
    } catch (error) {
      lastError = error.message;
      message.textContent = lastError;
    } finally {
      button.disabled = false;
    }
  };
  refresh();
}

async function operator() {
  const config = await api('/api/config');
  const settings = byId('settings');
  const source = byId('source');
  const password = byId('password');
  const device = byId('device');
  const speechProvider = byId('stt-provider');
  const translationProvider = byId('mt-provider');
  const upload = byId('upload');
  const audioFile = byId('audio-file');
  const fileMeter = byId('file-meter');
  const filePlayer = byId('file-player');
  const resultRows = byId('result-rows');
  const credentialsForm = byId('credentials-form');
  const credentialsPanel = byId('provider-credentials');
  const sessionSelect = byId('session-select');
  const newSession = byId('new-session');
  const exportSession = byId('export-session');
  const importSession = byId('import-session');
  const archiveFile = byId('session-archive-file');
  let archiving = false;
  const sessionDialog = byId('session-dialog');
  let authorization;
  let currentSession;
  let credentialState;
  let playbackUrl;
  let segmentPlayback;
  let active;
  let capture;
  let preview;
  let previewSequence = 0;
  let events;
  let heartbeat;
  let queue = Promise.resolve();
  const selected = new Set(['en', 'fr', 'uk']);

  byId('operator').hidden = false;
  if (config.canUpdate && ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)) {
    showDesktopUpdates(config.version, () => authorization);
  }
  if (config.shareUrl) showShare(config.shareUrl, '/api/live/qr');
  function showProviders() {
    const speechName = speechProvider.selectedOptions[0]?.textContent || config.sttName;
    const translationName = translationProvider.selectedOptions[0]?.textContent || config.mtName;
    byId('providers').textContent = [speechName, translationName].filter(Boolean).join(' · ');
  }
  function refreshProviderControls() {
    for (const [select, container, options] of [
      [speechProvider, byId('stt-options'), config.sttOptions || []],
      [translationProvider, byId('mt-options'), config.mtOptions || []],
    ]) {
      const selectedProvider = select.value;
      select.replaceChildren(...options.map(({ id, name }) => new Option(name, id)));
      if (options.some(option => option.id === selectedProvider)) select.value = selectedProvider;
      container.hidden = options.length < 2;
      select.onchange = showProviders;
    }
    showProviders();
    byId('comparison-form').hidden = !config.canCompare;
    byId('comparison-config').hidden = config.canCompare;
    notice('mode', config.needsProviderSetup
      ? 'Hinterlege zuerst die Zugangsdaten unter Anbieterschlüssel.'
      : config.demo ? (config.canConfigureProviders ? 'Demo mit Beispielsätzen.' : 'Demo mit Beispielsätzen. Kennwort: demo.') : '');
    if (!settings.disabled) {
      byId('start').disabled = config.needsProviderSetup;
      upload.disabled = config.needsProviderSetup;
    }
  }
  refreshProviderControls();
  upload.hidden = config.demo;
  byId('fixed-targets').hidden = config.demo;
  byId('audio-options').hidden = config.demo;
  byId('comparison').hidden = config.demo;
  credentialsPanel.hidden = !config.canConfigureProviders;
  sessionSelect.closest('.session-picker').hidden = !config.sessionArchive;
  status(config.demo ? 'Demo bereit' : 'Bereit');
  if (config.demo) {
    if (!config.canConfigureProviders) password.value = 'demo';
    byId('start').title = 'Demo starten';
  }
  const sourceOptions = () => (config.demo ? ['de'] : config.allowedLanguages).map(code => {
    const item = option(code);
    item.textContent = `${flags[code]} ${item.textContent}`;
    return item;
  });
  source.replaceChildren(...sourceOptions());
  byId('session-source').replaceChildren(...sourceOptions());

  function showShare(link, qr) {
    byId('guest-link').href = link;
    byId('guest-link').hidden = false;
    byId('share-tools').hidden = false;
    byId('qr').src = qr;
  }

  byId('operator-login').onsubmit = async event => {
    event.preventDefault();
    const form = byId('operator-login');
    const button = form.querySelector('button');
    const key = `Bearer ${password.value}`;
    button.disabled = true;
    try {
      const headers = { Authorization: key };
      const archive = await api(config.sessionArchive ? '/api/sessions' : '/api/operator', { headers });
      authorization = key;
      password.value = '';
      form.hidden = true;
      byId('operator-workspace').hidden = false;
      byId('protocol-link').hidden = !config.sessionArchive ||
        !['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
      if (config.sessionArchive) {
        showSessions(archive.sessions, archive.selected?.id);
        if (archive.selected) attachSession(archive.selected);
      }
    } catch (error) {
      notice('login-message', error.message);
    } finally {
      button.disabled = false;
    }
  };

  function showCredentialStatus(state) {
    credentialState = state;
    for (const [id, configured] of [
      ['openai-key', state.openaiConfigured],
      ['azure-speech-key', state.speechKeyConfigured],
      ['azure-translator-key', state.translatorKeyConfigured],
    ]) {
      byId(id).value = '';
      byId(id).placeholder = configured ? 'Schlüssel hinterlegt' : 'API-Schlüssel eingeben';
    }
    byId('azure-speech-endpoint').value = state.speechEndpoint;
    byId('azure-translator-region').value = state.translatorRegion;
    byId('custom-provider-settings').checked = state.preset === 'custom' && !config.needsProviderSetup;
    byId('provider-preset').value = state.preset === 'azure' || (state.preset === 'custom' && state.speechKeyConfigured)
      ? 'azure' : 'openai';
    showPresetFields();
  }

  function showPresetFields() {
    const custom = byId('custom-provider-settings').checked;
    const azure = byId('provider-preset').value === 'azure';
    const showBoth = custom && byId('advanced-credentials').open;
    byId('openai-credentials').hidden = azure && !showBoth;
    byId('azure-credentials').hidden = !azure && !showBoth;
    byId('azure-speech-endpoint').disabled = byId('azure-credentials').hidden;
  }

  byId('provider-preset').onchange = () => {
    byId('custom-provider-settings').checked = false;
    showPresetFields();
  };
  byId('custom-provider-settings').onchange = showPresetFields;
  byId('advanced-credentials').ontoggle = showPresetFields;

  credentialsPanel.ontoggle = async () => {
    if (!credentialsPanel.open) {
      credentialsForm.reset();
      byId('advanced-credentials').open = false;
      credentialsForm.hidden = true;
      notice('credentials-message', '');
      return;
    }
    if (!authorization) return;
    notice('credentials-message', '');
    try {
      const state = await api('/api/provider-credentials', { headers: { Authorization: authorization } });
      if (!credentialsPanel.open) return;
      showCredentialStatus(state);
      credentialsForm.hidden = false;
    } catch (error) {
      notice('credentials-message', error.message);
    }
  };

  credentialsForm.onsubmit = async event => {
    event.preventDefault();
    if (!authorization) return;
    const fields = byId('credentials-fields');
    fields.disabled = true;
    notice('credentials-message', '');
    try {
      const speechEndpoint = byId('azure-speech-endpoint').value.trim();
      const translatorRegion = byId('azure-translator-region').value.trim();
      const preset = byId('custom-provider-settings').checked ? 'custom' : byId('provider-preset').value;
      const body = { preset };
      if (preset !== 'azure') body.openaiKey = byId('openai-key').value;
      if (preset !== 'openai') {
        body.speechKey = byId('azure-speech-key').value;
        body.translatorKey = byId('azure-translator-key').value;
        if (speechEndpoint && speechEndpoint !== credentialState.speechEndpoint) body.speechEndpoint = speechEndpoint;
      }
      if (translatorRegion !== credentialState.translatorRegion) body.translatorRegion = translatorRegion;
      const result = await api('/api/provider-credentials', {
        method: 'POST',
        headers: { Authorization: authorization, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      Object.assign(config, result.config);
      showCredentialStatus(result.status);
      speechProvider.selectedIndex = -1;
      translationProvider.selectedIndex = -1;
      refreshProviderControls();
      notice('credentials-message', config.needsProviderSetup
        ? 'Gespeichert. Für die gewählten Anbieter fehlen noch Zugangsdaten.'
        : 'Zugangsdaten gespeichert.');
    } catch (error) {
      notice('credentials-message', error.message);
    } finally {
      fields.disabled = false;
    }
  };

  function targets() {
    byId('targets').replaceChildren(...config.allowedLanguages.filter(code => code !== source.value).map(code => {
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.value = code;
      input.checked = selected.has(code);
      input.addEventListener('change', () => {
        if (input.checked && [...selected].filter(item => item !== source.value).length >= 5) {
          input.checked = false;
          notice('operator-message', 'Bitte wähle höchstens fünf Zielsprachen.');
          return;
        }
        if (input.checked) selected.add(code);
        else selected.delete(code);
        notice('operator-message', '');
      });
      const label = document.createElement('label');
      label.lang = languages[code][1];
      label.append(input, languages[code][0]);
      return label;
    }));
  }

  source.addEventListener('change', () => {
    selected.delete(source.value);
    targets();
  });
  targets();

  byId('comparison-form').onsubmit = async event => {
    event.preventDefault();
    if (active || !authorization) return;
    const targets = [...byId('targets').querySelectorAll(':checked')].map(input => input.value);
    if (!targets.length) return notice('comparison-status', 'Bitte wähle mindestens eine Zielsprache.');
    const run = byId('comparison-run');
    const output = byId('comparison-results');
    run.disabled = true;
    output.replaceChildren();
    notice('comparison-status', 'Beide Übersetzungen werden angefragt …');
    try {
      const { results } = await api('/api/compare', {
        method: 'POST', headers: { Authorization: authorization, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          source: source.value, targets, text: byId('comparison-text').value,
          context: byId('comparison-context').value,
        }),
      });
      for (const result of results) {
        const section = document.createElement('section');
        const heading = document.createElement('h3');
        const seconds = new Intl.NumberFormat('de', { maximumFractionDigits: 2 }).format(result.milliseconds / 1000);
        heading.textContent = `${result.name} · ${seconds} s`;
        section.append(heading);
        for (const [code, translated] of Object.entries(result.translations)) {
          const languageName = document.createElement('strong');
          languageName.textContent = languages[code][0];
          const paragraph = document.createElement('p');
          paragraph.dir = 'auto';
          paragraph.lang = code;
          paragraph.textContent = translated;
          section.append(languageName, paragraph);
        }
        if (result.issue) {
          const issue = document.createElement('p');
          issue.textContent = result.issue;
          section.append(issue);
        }
        output.append(section);
      }
      notice('comparison-status', 'Vergleich abgeschlossen.');
    } catch (error) {
      notice('comparison-status', error.message);
    } finally {
      run.disabled = false;
    }
  };

  function stopPreview() {
    previewSequence++;
    if (preview) {
      cancelAnimationFrame(preview.frame);
      preview.stream.getTracks().forEach(track => track.stop());
      preview.context.close().catch(() => {});
      preview = undefined;
    }
  }

  async function previewDevice(loadDevices = false) {
    if (config.demo || active || settings.disabled) return;
    stopPreview();
    const sequence = previewSequence;
    let stream;
    let context;
    try {
      const selectedDevice = device.value;
      stream = await navigator.mediaDevices.getUserMedia({ audio: selectedDevice ? { deviceId: { exact: selectedDevice } } : true });
      if (sequence !== previewSequence) return;
      if (loadDevices) {
        const options = (await navigator.mediaDevices.enumerateDevices())
          .filter(item => item.kind === 'audioinput' && item.deviceId !== 'default')
          .map((item, index) => new Option(item.label || `Audioeingang ${index + 1}`, item.deviceId));
        if (sequence !== previewSequence) return;
        device.replaceChildren(new Option('Systemstandard', ''), ...options);
        if (options.some(option => option.value === selectedDevice)) device.value = selectedDevice;
      }
      byId('device-name').textContent = device.selectedOptions[0].textContent;
      context = new AudioContext();
      await context.resume();
      if (sequence !== previewSequence) return;
      const analyser = context.createAnalyser();
      context.createMediaStreamSource(stream).connect(analyser);
      const samples = new Float32Array(analyser.fftSize);
      const meter = byId('meter');
      preview = { context, stream };
      byId('meter-panel').hidden = false;
      function measure() {
        analyser.getFloatTimeDomainData(samples);
        meter.value = Math.min(1, Math.sqrt(samples.reduce((sum, value) => sum + value * value, 0) / samples.length) * 5);
        preview.frame = requestAnimationFrame(measure);
      }
      measure();
    } catch {
      if (sequence === previewSequence) notice('operator-message', 'Öffne die Technikansicht über localhost und prüfe die Mikrofonfreigabe.');
    } finally {
      if (preview?.stream !== stream) {
        stream?.getTracks().forEach(track => track.stop());
        context?.close().catch(() => {});
      }
    }
  }
  byId('audio-options').ontoggle = () => { if (byId('audio-options').open) previewDevice(true); };
  device.onchange = () => previewDevice();

  function usage(data) {
    byId('seconds').textContent = `${new Intl.NumberFormat('de', { maximumFractionDigits: 1 }).format(data.seconds)} s`;
    byId('characters').textContent = new Intl.NumberFormat('de').format(data.characters);
  }

  function request(room, action, options = {}) {
    return api(`/api/room/${room.id}/${action}`, {
      method: 'POST', ...options,
      headers: { Authorization: room.authorization, ...options.headers },
    });
  }

  function showAudience({ active = [], languages: previous = [] }) {
    const names = values => values.map(code => [flags[code], languages[code][0]].filter(Boolean).join(' ')).join(', ') || '—';
    byId('active-languages').textContent = names(active);
    byId('session-languages').textContent = names(previous);
  }

  const visitorPanel = byId('visitor-panel');
  let visitorTimer;

  function watchVisitors(room) {
    clearInterval(visitorTimer);
    visitorPanel.hidden = !room;
    if (!room) return;
    const list = byId('visitors');
    list.replaceChildren();
    const stillSelected = () => room === (currentSession || active);
    const renderVisitors = ({ visitors }) => {
      if (!stillSelected()) return;
      list.replaceChildren(...visitors.map(({ ip, connections, blocked, languages: choices = [] }) => {
        const row = document.createElement('li');
        const label = document.createElement('span');
        label.textContent = `${ip} · ${blocked ? 'Entfernt' : `${connections} verbunden`}`;
        if (!blocked) {
          const selected = document.createElement('small');
          selected.className = 'visitor-languages';
          const names = choices.map(({ language, count }) => {
            const name = [flags[language], languages[language]?.[0] || language].filter(Boolean).join(' ');
            return `${name}${language === room.source ? ' (Original)' : ''} × ${count}`;
          });
          selected.textContent = names.length ? names.join(' · ') : 'Sprache noch nicht gemeldet';
          label.append(selected);
        }
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'secondary';
        button.textContent = blocked ? 'Wieder zulassen' : 'Entfernen';
        button.onclick = async () => {
          button.disabled = true;
          try {
            renderVisitors(await request(room, 'visitors', {
              headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ip, blocked: !blocked }),
            }));
          } catch (error) { notice('visitor-message', error.message); }
          finally { button.disabled = false; }
        };
        row.append(label, button);
        return row;
      }));
      notice('visitor-message', visitors.length ? '' : 'Keine Besucher verbunden.');
    };
    const refresh = () => {
      if (!stillSelected()) return;
      api(`/api/room/${room.id}/visitors`, { headers: { Authorization: room.authorization } })
        .then(renderVisitors).catch(error => { if (stillSelected()) notice('visitor-message', error.message); });
    };
    refresh();
    visitorTimer = setInterval(refresh, 5000);
  }

  function showSessions(sessions, id) {
    sessionSelect.replaceChildren(new Option('Sitzung wählen', ''), ...sessions.map(item =>
      new Option(`${item.title} · ${flags[item.source]} ${languages[item.source][0]} · ${item.clips} Abschn.`, item.id)));
    sessionSelect.value = id || '';
  }

  async function refreshSessions() {
    if (!config.sessionArchive) return;
    const data = await api('/api/sessions', { headers: { Authorization: authorization } });
    showSessions(data.sessions, currentSession?.id);
  }

  function mergeArchive(room, captions) {
    const merged = new Map(captions.map(caption => [caption.index, caption]));
    for (const caption of room.results) {
      if (caption.text || !merged.has(caption.index)) merged.set(caption.index, caption);
    }
    room.results = [...merged.values()].sort((a, b) => a.index - b.index);
    refreshResults(room);
  }

  function watchSession(room, persistent) {
    events?.close();
    watchVisitors(room);
    events = subscribe(room.id, {
      state: data => {
        if (data.status !== 'live') {
          if (persistent && currentSession === room) {
            currentSession = undefined;
            source.disabled = false;
            sessionSelect.value = '';
            archiveControls();
          }
          setIdle('Sitzung ist nicht mehr ausgewählt.');
          return;
        }
        usage(data);
        showAudience({ active: data.activeLanguages, languages: data.languages });
        room.canSpeakOnServer = data.canSpeakOnServer;
        if (persistent) {
          api(`/api/room/${room.id}/transcript`, { headers: { Authorization: room.authorization } }).then(({ captions }) => {
            if (room === currentSession) mergeArchive(room, captions);
          }).catch(() => {});
        } else if (!room.fileController) mergeArchive(room, data.captions);
      },
      recording: data => {
        if (data.canSpeakOnServer !== undefined) room.canSpeakOnServer = data.canSpeakOnServer;
        if (!data.recording && room === active && !room.stopping) setIdle('Aufnahme gestoppt.');
      },
      caption: caption => { if (!room.fileController) appendResult(room, caption); },
      audience: showAudience,
      usage,
    }, room.operatorTicket);
    events.onerror = () => { if (active) notice('operator-message', 'Die Anzeige verbindet sich erneut.'); };
  }

  function attachSession(data) {
    stopSegment();
    const room = { ...data, authorization, index: data.nextIndex, pending: 0, results: data.captions };
    currentSession = room;
    sessionSelect.value = data.id;
    archiveControls();
    source.value = data.source;
    source.disabled = true;
    targets();
    showResults(room, null);
    showAudience({ active: data.activeLanguages, languages: data.languages });
    usage(data);
    watchSession(room, true);
    return room;
  }

  function archiveControls() {
    exportSession.disabled = archiving || Boolean(active) || !currentSession;
    importSession.disabled = archiving || Boolean(active);
  }

  function archiveWorking(value) {
    archiving = value;
    sessionSelect.disabled = newSession.disabled = value;
    byId('start').disabled = upload.disabled = value || config.needsProviderSetup;
    archiveControls();
  }

  exportSession.onclick = async () => {
    if (!currentSession || active || archiving) return;
    archiveWorking(true);
    notice('operator-message', 'Sitzung wird als ZIP mit MP3-Dateien exportiert …');
    try {
      const response = await fetch('/api/sessions/' + currentSession.id + '/export', {
        headers: { Authorization: authorization },
      });
      if (!response.ok) throw new Error((await response.json()).error);
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement('a');
      link.href = url;
      link.download = 'kirche-live-' + currentSession.id + '.zip';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      notice('operator-message', 'Export erstellt. Enthalten sind die Aufnahme und bereits gespeicherte Vorlesedateien.');
    } catch (error) {
      notice('operator-message', error.message);
    } finally {
      archiveWorking(false);
    }
  };

  importSession.onclick = () => archiveFile.click();
  archiveFile.onchange = async () => {
    const file = archiveFile.files[0];
    archiveFile.value = '';
    if (!file || archiving || active) return;
    if (file.size > 256 * 1024 * 1024) {
      notice('operator-message', 'Das Sitzungsarchiv überschreitet 256 MiB.');
      return;
    }
    archiveWorking(true);
    notice('operator-message', 'Sitzung wird importiert …');
    try {
      const response = await fetch('/api/sessions/import', {
        method: 'POST', headers: { Authorization: authorization, 'Content-Type': 'application/zip' }, body: file,
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      attachSession(data);
      await refreshSessions();
      notice('operator-message', 'Sitzung importiert. Bestehende Sitzungen bleiben unverändert.');
    } catch (error) {
      notice('operator-message', error.message);
    } finally {
      archiveWorking(false);
    }
  };

  async function createSession(language, title) {
    const data = await api('/api/sessions', {
      method: 'POST', headers: { Authorization: authorization, 'Content-Type': 'application/json' },
      body: JSON.stringify({ source: language, title }),
    });
    const room = attachSession(data);
    refreshSessions().catch(() => {});
    return room;
  }

  sessionSelect.onchange = async () => {
    if (!sessionSelect.value || sessionSelect.value === currentSession?.id) {
      sessionSelect.value = currentSession?.id || '';
      return;
    }
    sessionSelect.disabled = true;
    exportSession.disabled = importSession.disabled = true;
    byId('start').disabled = upload.disabled = true;
    try {
      const data = await api(`/api/sessions/${sessionSelect.value}/select`, { method: 'POST', headers: { Authorization: authorization } });
      attachSession(data);
      status('Bereit');
      notice('operator-message', '');
    } catch (error) {
      sessionSelect.value = currentSession?.id || '';
      notice('operator-message', error.message);
    } finally {
      sessionSelect.disabled = false;
      archiveControls();
      byId('start').disabled = upload.disabled = config.needsProviderSetup;
    }
  };
  newSession.onclick = () => {
    byId('session-title').value = '';
    byId('session-source').value = source.value;
    notice('session-message', '');
    sessionDialog.showModal();
  };
  byId('cancel-session').onclick = () => sessionDialog.close();
  byId('session-form').onsubmit = async event => {
    event.preventDefault();
    const button = event.currentTarget.querySelector('[type="submit"]');
    button.disabled = true;
    try {
      await createSession(byId('session-source').value, byId('session-title').value);
      sessionDialog.close();
    } catch (error) {
      notice('session-message', error.message);
    } finally {
      button.disabled = false;
    }
  };

  function releaseMicrophone() {
    if (!capture) return;
    const { context, stream, node } = capture;
    capture = null;
    if (node) node.port.onmessage = null;
    stream?.getTracks().forEach(track => track.stop());
    context.close().catch(() => {});
  }

  function setIdle(message = '') {
    active?.fileController?.abort();
    if (active && !active.results.length) {
      byId('results-waiting').textContent = 'Keine Abschnitte zum Anzeigen.';
    }
    if (active) active.fileController = undefined;
    active = null;
    if (!currentSession) events?.close();
    if (!currentSession) watchVisitors(null);
    clearInterval(heartbeat);
    releaseMicrophone();
    for (const id of ['sample', 'stop', 'meter-panel', 'file-progress']) byId(id).hidden = true;
    byId('start').hidden = false;
    byId('start').disabled = config.needsProviderSetup;
    upload.hidden = config.demo;
    upload.disabled = config.needsProviderSetup;
    byId('stop').disabled = false;
    settings.disabled = false;
    sessionSelect.disabled = newSession.disabled = archiving;
    if (archiving) byId('start').disabled = upload.disabled = true;
    archiveControls();
    source.disabled = Boolean(currentSession);
    byId('comparison').hidden = config.demo;
    status(config.demo ? 'Demo bereit' : 'Bereit');
    notice('operator-message', message);
    refreshSessions().catch(() => {});
    if (byId('audio-options').open || device.value) previewDevice();
  }

  function enqueue(room, body, clipRange) {
    if (room !== active || room.failed) return;
    const version = room.recordingVersion;
    const recording = () => room === active && version === room.recordingVersion;
    if (room.pending >= 3) {
      notice('operator-message', 'Die Verarbeitung ist ausgelastet. Ein Audioabschnitt wurde übersprungen.');
      return;
    }
    room.pending++;
    queue = queue.then(async () => {
      if (!recording() || room.failed) return;
      const options = {
        body,
        headers: { 'Content-Type': config.demo ? 'text/plain' : 'audio/wav', 'X-Clip-Index': String(room.index) },
      };
      if (room.recordings) {
        room.recordings.set(room.index, body);
        if (room.recordings.size > 40) room.recordings.delete(room.recordings.keys().next().value);
      }
      const result = room.fileController ? await requestFileClip(room, options) : await request(room, 'clip', options);
      if (!result || !recording()) return;
      room.index = result.index;
      if (result.issue) {
        if (result.issueStage) room.fileIssues[result.issueStage]++;
        if (result.issueStage === 'transcription') room.transcriptionIssue = result.issue;
        notice('operator-message', result.issue);
      }
      if (result.caption) appendResult(room, { ...result.caption, clipRange });
      return true;
    }).catch(error => {
      if (!recording()) return;
      if ([404, 410].includes(error.status)) setIdle(error.message);
      else {
        room.failed = true;
        releaseMicrophone();
        status('Unterbrochen');
        notice('operator-message', `${error.message} Beende die Übertragung und starte sie erneut.`);
      }
    }).finally(() => {
      if (version === room.recordingVersion) room.pending--;
      if (recording() && !byId('stop').disabled) byId('sample').disabled = false;
    });
    return queue;
  }

  async function requestFileClip(room, options) {
    const signal = room.fileController.signal;
    const delays = [2000, 4000, 8000, 16_000, 32_000];
    for (let attempt = 0; !signal.aborted; attempt++) {
      try {
        const result = await request(room, 'clip', options);
        if (attempt && !signal.aborted) {
          status('Datei wird übersetzt');
          notice('operator-message', '');
        }
        return result;
      } catch (error) {
        if (signal.aborted) return;
        const delay = Math.max(delays[attempt], error.retryAfterMs || 0);
        if (![429, 503].includes(error.status) || attempt >= delays.length || delay > 60_000) throw error;
        status('Dateiverarbeitung wartet');
        notice('operator-message', `${error.message} Neuer Versuch in ${Math.ceil(delay / 1000)} s.`);
        const waiting = AbortSignal.any([signal, AbortSignal.timeout(delay)]);
        await new Promise(resolve => waiting.addEventListener('abort', resolve, { once: true }));
      }
    }
  }

  function stopSegment(message = '') {
    const current = segmentPlayback;
    segmentPlayback = undefined;
    if (current) {
      current.controller.abort();
      if (current.audio) {
        current.audio.pause();
        current.audio.removeAttribute('src');
        current.audio.load();
      }
      if (current.url) URL.revokeObjectURL(current.url);
      if (current.utterance) window.speechSynthesis.cancel();
    }
    byId('stop-segment').hidden = true;
    notice('segment-status', message);
  }

  async function playSegment(room, caption, language) {
    stopSegment();
    filePlayer.pause();
    const current = { controller: new AbortController() };
    segmentPlayback = current;
    byId('stop-segment').hidden = false;
    const completed = () => { if (segmentPlayback === current) stopSegment(); };
    const unavailable = 'Dieser Abschnitt konnte nicht abgespielt werden.';
    try {
      const original = language === room.source;
      const recording = original && room.recordings?.get(caption.index);
      const range = original && caption.clipRange;
      let url;
      if (range || recording) {
        notice('segment-status', 'Originalausschnitt wird abgespielt.');
        url = range ? `${playbackUrl}#t=${range.start},${range.end}`
          : (current.url = URL.createObjectURL(new Blob([recording], { type: 'audio/wav' })));
      } else if (room.persistent && (original ? caption.hasAudio : room.canSpeakOnServer)) {
        notice('segment-status', original ? 'Originalausschnitt wird abgespielt.' : 'Abschnitt wird mit einer synthetischen Stimme vorgelesen.');
        const path = original ? `/api/sessions/${room.id}/audio/${caption.index}`
          : `/api/room/${room.id}/speech?${new URLSearchParams({ index: caption.index, language })}`;
        const response = await fetch(path, {
          headers: { Authorization: room.authorization },
          signal: AbortSignal.any([current.controller.signal, AbortSignal.timeout(35_000)]),
        });
        if (!response.ok) throw new Error(unavailable);
        const audio = await response.blob();
        if (segmentPlayback !== current) return;
        url = current.url = URL.createObjectURL(audio);
      } else {
        const text = original ? caption.text : caption.translations[language];
        const locale = languages[language][1];
        notice('segment-status', 'Abschnitt wird mit einer synthetischen Stimme vorgelesen.');
        if (!config.canSynthesize) {
          const synth = window.speechSynthesis;
          const voices = synth?.getVoices().filter(voice => voice.localService) || [];
          const voice = voices.find(voice => voice.lang.toLowerCase() === locale.toLowerCase())
            || voices.find(voice => voice.lang.split('-')[0].toLowerCase() === locale.split('-')[0].toLowerCase());
          if (!voice) throw new Error('Für diese Sprache ist keine lokale Stimme verfügbar.');
          const utterance = new SpeechSynthesisUtterance(text);
          current.utterance = utterance;
          utterance.lang = locale;
          utterance.voice = voice;
          utterance.onend = completed;
          utterance.onerror = () => { if (segmentPlayback === current) stopSegment(unavailable); };
          synth.speak(utterance);
          return;
        }
        if (room.cachedSpeech?.text !== text || room.cachedSpeech?.language !== language) {
          const response = await fetch('/api/speech', {
            method: 'POST',
            headers: { Authorization: room.authorization, 'Content-Type': 'application/json' },
            body: JSON.stringify({ text, language }),
            signal: AbortSignal.any([current.controller.signal, AbortSignal.timeout(20_000)]),
          });
          if (!response.ok) throw new Error('Die Sprachausgabe ist vorübergehend nicht verfügbar.');
          const audio = await response.blob();
          if (segmentPlayback !== current) return;
          room.cachedSpeech = { text, language, audio };
        }
        url = current.url = URL.createObjectURL(room.cachedSpeech.audio);
      }
      const player = new Audio();
      current.audio = player;
      player.onended = completed;
      player.onerror = () => { if (segmentPlayback === current) stopSegment(unavailable); };
      if (range) {
        player.onloadedmetadata = () => { if (player.currentTime < range.start) player.currentTime = range.start; };
        player.ontimeupdate = () => { if (player.currentTime >= range.end) completed(); };
        player.onpause = () => { if (player.currentTime >= range.end - .03) completed(); };
      }
      player.src = url;
      await player.play();
    } catch (error) {
      if (segmentPlayback === current) stopSegment(error.name === 'NotAllowedError' ? 'Klicke den Abschnitt erneut, um ihn abzuspielen.' : error.message || unavailable);
    }
  }

  byId('stop-segment').onclick = () => stopSegment();
  filePlayer.onplay = () => stopSegment();

  function playbackButton(room, caption, language, text, action) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'segment-button';
    button.title = action;
    button.setAttribute('aria-label', `${action}. ${text}`);
    button.textContent = text;
    button.onclick = () => playSegment(room, caption, language);
    return button;
  }

  function resultRow(room, caption) {
    const row = document.createElement('tr');
    const original = row.insertCell();
    original.dir = 'auto';
    original.lang = languages[room.source][1];
    const originalAction = caption.clipRange || caption.hasAudio || room.recordings?.has(caption.index)
      ? 'Originalausschnitt abspielen' : 'Originaltext vorlesen';
    if (caption.text || caption.hasAudio) {
      original.append(playbackButton(room, caption, room.source, caption.text || 'Audio ohne Transkript', originalAction));
    } else original.textContent = 'Kein Transkript';
    const translation = row.insertCell();
    const codes = [...new Set([...Object.keys(caption.translations), ...(caption.requestedTargets || [])])];
    if (!codes.length) {
      translation.className = 'missing-translation';
      translation.textContent = 'Keine Übersetzung angefragt';
    }
    for (const code of codes) {
      const item = document.createElement('div');
      item.className = 'translation-entry';
      const label = document.createElement('span');
      label.textContent = languages[code]?.[0] || code;
      item.append(label);
      const text = caption.translations[code];
      if (text && languages[code]) {
        const button = playbackButton(room, caption, code, text, `Übersetzung vorlesen (${label.textContent})`);
        button.dir = 'auto';
        button.lang = languages[code][1];
        item.append(button);
      } else {
        const missing = document.createElement('p');
        missing.className = 'missing-translation';
        missing.textContent = 'Übersetzung fehlt';
        item.append(missing);
      }
      translation.append(item);
    }
    return row;
  }

  function refreshResults(room) {
    resultRows.replaceChildren(...room.results.map(caption => resultRow(room, caption)));
    byId('result-table').hidden = !room.results.length;
    byId('results-waiting').hidden = Boolean(room.results.length);
  }

  function appendResult(room, caption) {
    if (room.results.at(-1)?.index >= caption.index) {
      const index = room.results.findIndex(item => item.index === caption.index);
      if (index >= 0 && (!room.results[index].text || caption.clipRange)) {
        room.results[index] = caption;
        resultRows.children[index].replaceWith(resultRow(room, caption));
      }
      return;
    }
    room.results.push(caption);
    resultRows.append(resultRow(room, caption));
    if (!room.persistent && !room.fileController && room.results.length > 40) {
      room.results.shift();
      resultRows.firstElementChild.remove();
    }
    byId('result-table').hidden = false;
    byId('results-waiting').hidden = true;
  }

  function showResults(room, file) {
    if (playbackUrl) {
      for (const caption of room.results) delete caption.clipRange;
      filePlayer.removeAttribute('src');
      filePlayer.load();
      URL.revokeObjectURL(playbackUrl);
      playbackUrl = undefined;
    }
    byId('file-playback').hidden = !file;
    if (file) {
      playbackUrl = URL.createObjectURL(file);
      filePlayer.src = playbackUrl;
      byId('file-name').textContent = file.name;
      notice('file-summary', '');
      notice('file-playback-error', '');
    }
    byId('results-title').textContent = room.persistent ? 'Sitzung' : file ? 'Übersetzte Audiodatei' : 'Live-Untertitel';
    byId('results-waiting').textContent = 'Warte auf den ersten Abschnitt.';
    byId('result-original').textContent = `Original · ${languages[room.source][0]}`;
    refreshResults(room);
    byId('operator-results').hidden = false;
  }

  filePlayer.onerror = () => {
    if (filePlayer.error) notice('file-playback-error', 'Der Browser konnte die Originalaufnahme nicht abspielen.');
  };

  async function decodeFile(file) {
    if (file.size > maxAudioFileBytes) throw new Error('Die Audiodatei darf höchstens 50 MB gross sein.');
    let decoded;
    try {
      const decoder = new OfflineAudioContext(1, 1, audioSampleRate);
      decoded = await decoder.decodeAudioData(await file.arrayBuffer());
    } catch {
      throw new Error('Die Audiodatei konnte nicht gelesen werden. Versuche eine WAV- oder MP3-Datei.');
    }
    if (decoded.duration > config.maxMinutes * 60) {
      throw new Error(`Die Audiodatei darf höchstens ${config.maxMinutes} Minuten lang sein.`);
    }
    return decoded;
  }

  async function processFile(room, audio) {
    const channels = Array.from({ length: audio.numberOfChannels }, (_, index) => audio.getChannelData(index));
    const frame = new Float32Array(audioFrameSize);
    const segments = new SpeechSegments({ compactPauses: true });
    const controller = room.fileController;
    const processing = () => room === active && !controller.signal.aborted && !room.stopping && !room.failed;
    const framesPerTick = Math.ceil(5 * audioSampleRate / audioFrameSize);
    let sentSamples = 0;
    fileMeter.max = audio.length;
    fileMeter.value = 0;
    status('Datei wird übersetzt');
    for (let offset = 0, frameIndex = 0; offset < audio.length && processing(); offset += frame.length, frameIndex++) {
      const length = Math.min(frame.length, audio.length - offset);
      for (let i = 0; i < length; i++) {
        let sum = 0;
        for (const channel of channels) sum += channel[offset + i];
        frame[i] = sum / channels.length;
      }
      const clip = segments.push(frame.subarray(0, length));
      if (clip) {
        if (await enqueue(room, wav(clip), segments.clipRange)) sentSamples += clip.length;
        if (processing()) fileMeter.value = offset + length;
      } else if (frameIndex % framesPerTick === 0) {
        fileMeter.value = offset + length;
        await new Promise(resolve => setTimeout(resolve, 0));
      }
    }
    const lastClip = processing() ? segments.flush() : undefined;
    if (lastClip && await enqueue(room, wav(lastClip), segments.clipRange)) sentSamples += lastClip.length;
    if (room !== active || controller !== room.fileController) return;
    const seconds = samples => `${new Intl.NumberFormat('de', { maximumFractionDigits: 1 }).format(samples / audioSampleRate)} s`;
    notice('file-summary', `${seconds(sentSamples)} von ${seconds(audio.length)} zur Transkription gesendet.`);
    if (!processing()) return;
    fileMeter.value = audio.length;
    status('Datei verarbeitet');
    const { transcription, translation } = room.fileIssues;
    const issues = [];
    if (transcription) {
      issues.push(`${transcription} ${transcription === 1 ? 'Abschnitt' : 'Abschnitte'} ohne Transkript. ${room.transcriptionIssue}`);
    }
    if (translation) issues.push(`Übersetzung fehlt bei ${translation} ${translation === 1 ? 'Abschnitt' : 'Abschnitten'}.`);
    if (!room.results.length) byId('results-waiting').textContent = 'Keine Abschnitte zum Anzeigen.';
    const recognized = room.results.some(caption => caption.index >= room.fileStartIndex && caption.text);
    notice('operator-message', issues.join(' ') || (recognized ? '' : 'In der Datei wurde keine Sprache erkannt.'));
  }

  async function start(file) {
    if (!authorization || active || archiving || byId('start').disabled) return;
    settings.disabled = true;
    sessionSelect.disabled = newSession.disabled = true;
    exportSession.disabled = importSession.disabled = true;
    byId('start').disabled = true;
    upload.disabled = true;
    notice('operator-message', '');
    stopSegment();
    stopPreview();
    filePlayer.pause();

    try {
      let audio;
      if (file) {
        status('Audiodatei wird geöffnet');
        byId('file-progress').hidden = false;
        byId('file-label').textContent = file.name;
        fileMeter.removeAttribute('value');
        audio = await decodeFile(file);
      } else if (!config.demo) {
        if (!navigator.mediaDevices?.getUserMedia || !window.AudioContext) throw new Error('Die Mikrofonaufnahme braucht einen modernen Browser mit HTTPS.');
        const context = new AudioContext({ sampleRate: audioSampleRate });
        capture = { context };
        await context.resume();
        if (context.sampleRate !== audioSampleRate || !context.audioWorklet) throw new Error('Der Browser unterstützt den benötigten Audioeingang nicht.');
        capture.stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            deviceId: device.value ? { exact: device.value } : undefined,
            channelCount: 1, autoGainControl: false, echoCancellation: false, noiseSuppression: false,
          },
        });
        await context.audioWorklet.addModule('/capture.js');
        capture.node = new AudioWorkletNode(context, 'speech-capture', { channelCount: 1, channelCountMode: 'explicit' });
      }
      const saved = config.sessionArchive ? (currentSession || await createSession(source.value)) : undefined;
      const settingsBody = {
        source: source.value, audioFile: Boolean(file),
        audienceTranslation: !file, targets: file && !saved ? [...selected].filter(code => code !== source.value) : undefined,
        sttProvider: speechProvider.value || undefined, mtProvider: translationProvider.value || undefined,
      };
      const options = { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(settingsBody) };
      const data = saved ? await request(saved, 'record', options) : await api('/api/room', {
        method: 'POST', ...options, headers: { ...options.headers, Authorization: authorization },
      });
      const room = saved || { id: data.id, authorization, source: data.source, operatorTicket: data.operatorTicket, pending: 0, results: [] };
      room.index = data.nextIndex;
      room.recordingVersion = (room.recordingVersion || 0) + 1;
      room.pending = 0;
      room.stopping = room.failed = false;
      room.canSpeakOnServer = data.canSpeakOnServer;
      if (file) {
        room.fileController = new AbortController();
        room.fileIssues = { transcription: 0, translation: 0 };
        room.fileStartIndex = room.index;
      } else if (capture && !saved) room.recordings = new Map();
      active = room;
      queue = Promise.resolve();
      showResults(room, file);

      if (capture) {
        const { context, stream, node } = capture;
        node.port.onmessage = ({ data }) => {
          if (data.type === 'clip') enqueue(room, wav(data.clip));
          if (data.type === 'level') byId('meter').value = Math.min(1, data.level * 5);
          if (data.type === 'flushed') room.onFlushed?.();
        };
        stream.getAudioTracks()[0].addEventListener('ended', () => {
          if (room !== active) return;
          notice('operator-message', 'Der Audioeingang wurde getrennt. Wähle nach dem Beenden einen verfügbaren Eingang.');
          status('Audio unterbrochen');
        });
        context.createMediaStreamSource(stream).connect(node);
        const mute = new GainNode(context, { gain: 0 });
        node.connect(mute).connect(context.destination);
      }

      if (!saved) showShare(new URL(`/listen/${room.id}`, config.publicUrl || location.origin), `/api/room/${room.id}/qr`);
      byId('copy-state').hidden = true;
      byId('start').hidden = true;
      upload.hidden = true;
      byId('sample').hidden = !config.demo;
      byId('sample').disabled = false;
      byId('stop').hidden = false;
      byId('comparison').hidden = true;
      byId('meter-panel').hidden = !capture;
      status(config.demo ? 'Demo läuft' : 'Übertragung läuft');
      usage(data);
      heartbeat = setInterval(() => request(room, 'ping').catch(error => {
        if (room !== active) return;
        if ([404, 410].includes(error.status)) setIdle(error.message);
        else notice('operator-message', 'Die Verbindung ist unterbrochen.');
      }), 20_000);
      if (!saved) watchSession(room, false);
      if (file) {
        await processFile(room, audio);
        if (saved && active === room && !room.stopping && !room.failed) {
          room.stopping = true;
          await request(room, 'end');
          setIdle(byId('operator-message').hidden ? '' : byId('operator-message').textContent);
        }
      }
    } catch (error) {
      if (active) await request(active, 'end').catch(() => {});
      setIdle(error.message || 'Die Übertragung konnte nicht starten.');
    }
  }

  byId('setup').onsubmit = event => {
    event.preventDefault();
    start(null);
  };

  upload.onclick = () => {
    if (authorization) audioFile.click();
  };

  audioFile.onchange = () => {
    const [file] = audioFile.files;
    audioFile.value = '';
    if (file) start(file);
  };

  byId('sample').onclick = () => {
    if (!active) return;
    byId('sample').disabled = true;
    enqueue(active, '');
  };

  byId('stop').onclick = async () => {
    const room = active;
    if (!room) return;
    room.stopping = true;
    room.fileController?.abort();
    byId('stop').disabled = true;
    byId('sample').disabled = true;
    status('Wird beendet');
    if (capture) {
      await Promise.race([
        new Promise(resolve => {
          room.onFlushed = resolve;
          capture.node.port.postMessage('flush');
        }),
        new Promise(resolve => setTimeout(resolve, 500)),
      ]);
      releaseMicrophone();
    }
    await queue;
    if (active !== room) return;
    try {
      await request(room, 'end');
      setIdle(room.persistent ? '' : 'Die Übertragung ist beendet.');
    } catch (error) {
      if (error.status === 404) setIdle('Die Übertragung ist beendet.');
      else {
        byId('stop').disabled = false;
        notice('operator-message', 'Beenden konnte nicht bestätigt werden. Bitte erneut versuchen.');
      }
    }
  };

  byId('copy').onclick = async () => {
    try {
      await navigator.clipboard.writeText(byId('guest-link').href);
      notice('copy-state', 'Link kopiert.');
    } catch {
      notice('copy-state', byId('guest-link').href);
    }
  };

  window.addEventListener('pagehide', event => {
    stopPreview();
    stopSegment();
    filePlayer.pause();
    if (playbackUrl && !event.persisted) URL.revokeObjectURL(playbackUrl);
    releaseMicrophone();
    if (active) fetch(`/api/room/${active.id}/end`, {
      method: 'POST', headers: { Authorization: active.authorization }, keepalive: true,
    }).catch(() => {});
  });
}

function guest() {
  const languageSearch = byId('guest-language-search');
  const languageMatches = byId('guest-language-matches');
  const list = byId('captions');
  const speakButton = byId('speak');
  const speedSelect = byId('speech-speed');
  const synth = window.speechSynthesis;
  let history = [];
  let roomId = guestId;
  let persistent = false;
  let source = 'de';
  let selectedLanguage = 'de';
  let languageTimer;
  let serverSpeech = false;
  let roomLive = false;
  const speechPlayer = new Audio();
  setSpeechRate(speechPlayer, 1);
  let playback;
  let audienceTranslation = false;
  let translationFrom = Infinity;
  let languageSequence = 0;
  let confirmedSequence = 0;
  let selectionSequence = 0;
  let audienceHeartbeat;
  let routes = [];
  const listener = Array.from(crypto.getRandomValues(new Uint8Array(16)),
    byte => byte.toString(16).padStart(2, '0')).join('');

  byId('guest').hidden = false;
  status('Verbinde');
  speakButton.hidden = true;
  const baseLanguage = tag => tag.toLowerCase().split('-')[0];
  const sortLanguages = new Intl.Collator('de');
  const normalizeSearch = text => text.toLocaleLowerCase().normalize('NFKD').replace(/\p{Diacritic}/gu, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const namesFor = code => [code, languages[code][0], languages[code][2], languages[code][3]].map(normalizeSearch);

  function showSelectedLanguage() {
    byId('guest-current-language').textContent = `Aktiv · ${languages[selectedLanguage][0]}`;
  }

  function chooseLanguage(code, fillInput = false) {
    clearTimeout(languageTimer);
    languageMatches.hidden = true;
    byId('guest-language-empty').hidden = true;
    if (fillInput) languageSearch.value = languages[code][0];
    if (code === selectedLanguage || !roomLive) return;
    const continueReading = Boolean(playback);
    stopReading();
    selectedLanguage = code;
    showSelectedLanguage();
    if (audienceTranslation) {
      translationFrom = Infinity;
      selectionSequence = languageSequence + 1;
    }
    sendLanguage(code);
    updateVoice();
    render();
    if (continueReading) startReading();
  }

  function findLanguage(fillInput = false) {
    const query = normalizeSearch(languageSearch.value);
    languageMatches.hidden = true;
    byId('guest-language-empty').hidden = true;
    if (!query || !roomLive) return;
    const exact = routes.filter(code => namesFor(code).includes(query));
    const words = query.split(' ');
    const matches = exact.length ? exact : routes.filter(code =>
      namesFor(code).some(name => words.every(word => name.includes(word))));
    if (matches.length === 1 && (query.length > 1 || exact.length)) {
      chooseLanguage(matches[0], fillInput);
    } else if (matches.length && query.length > 1) {
      languageMatches.replaceChildren(...matches.slice(0, 6).map(code => {
        const item = document.createElement('li');
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'secondary';
        button.textContent = `${languages[code][0]} · ${code}`;
        button.onclick = () => {
          chooseLanguage(code, true);
          languageSearch.focus();
        };
        item.append(button);
        return item;
      }));
      languageMatches.hidden = false;
    } else if (query.length > 1) byId('guest-language-empty').hidden = false;
  }

  languageSearch.oninput = event => {
    clearTimeout(languageTimer);
    if (!event.isComposing) languageTimer = setTimeout(findLanguage, 350);
  };
  languageSearch.oncompositionend = () => {
    clearTimeout(languageTimer);
    languageTimer = setTimeout(findLanguage, 350);
  };
  languageSearch.onfocus = () => languageSearch.select();
  languageSearch.onkeydown = event => {
    if (event.isComposing) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      clearTimeout(languageTimer);
      findLanguage(true);
    } else if (event.key === 'Escape') {
      chooseLanguage(selectedLanguage, true);
    }
  };

  function voice(language = selectedLanguage) {
    const target = languages[language][1].toLowerCase();
    return synth?.getVoices().find(item => item.localService && item.lang.toLowerCase() === target)
      || synth?.getVoices().find(item => item.localService && baseLanguage(item.lang) === baseLanguage(target || ''));
  }

  function updateVoice() {
    const available = serverSpeech || Boolean(voice());
    if (!available && playback) stopReading();
    speakButton.hidden = !serverSpeech && !synth;
    speakButton.disabled = !roomLive || !available;
    notice('speech-status', serverSpeech ? 'KI-Stimme vom Server'
      : synth && !available ? 'Für diese Sprache ist keine lokale Stimme verfügbar.' : '');
  }

  function showReading(value) {
    speakButton.setAttribute('aria-pressed', String(value));
    speakButton.textContent = value ? 'Vorlesen ausschalten' : 'Vorlesen einschalten';
  }

  function markCaption(index, scroll = false) {
    list.querySelector('[aria-current]')?.removeAttribute('aria-current');
    const button = index === undefined ? null : list.querySelector(`[data-caption-index="${index}"]`);
    if (button) {
      button.setAttribute('aria-current', 'true');
      if (scroll) button.scrollIntoView({ block: 'nearest' });
    }
  }

  function stopReading() {
    const current = playback;
    playback = undefined;
    current?.controller.abort();
    if (current?.server) speechPlayer.pause();
    if (current?.voice) synth.cancel();
    showReading(false);
    markCaption();
  }

  function playbackRate(current) {
    const pending = history.filter(caption => caption.index >= current.nextIndex && readableText(caption, current.language)).length;
    return readingRate(speedSelect.value, pending);
  }

  function updateRate(current) {
    if (current?.server && current.playing) setSpeechRate(speechPlayer, playbackRate(current));
  }

  speedSelect.onchange = () => updateRate(playback);

  async function fetchSpeech(current, index) {
    const { roomId, language, controller } = current;
    const query = new URLSearchParams({ index, language });
    const response = await fetch(`/api/room/${roomId}/speech?${query}`, {
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(35_000)]),
    });
    if (!response.ok) throw new Error('Sprachausgabe nicht verfügbar');
    return response.blob();
  }

  function prefetchSpeech(current) {
    if (!current?.server || !current.ready || current.controller.signal.aborted || current.prefetch) return;
    const next = history.find(caption => caption.index >= current.nextIndex && readableText(caption, current.language));
    if (!next) return;
    const audio = fetchSpeech(current, next.index);
    audio.catch(() => {});
    current.prefetch = { index: next.index, audio };
  }

  async function playServerSpeech(current, index) {
    const prefetched = current.prefetch;
    current.prefetch = undefined;
    const pending = prefetched?.index === index ? prefetched.audio.catch(() => {
      current.controller.signal.throwIfAborted();
      return fetchSpeech(current, index);
    }) : fetchSpeech(current, index);
    prefetchSpeech(current);
    const audio = await pending;
    const { controller } = current;
    controller.signal.throwIfAborted();
    const url = URL.createObjectURL(audio);
    try {
      await new Promise((resolve, reject) => {
        let settled = false;
        const finish = error => {
          if (settled) return;
          settled = true;
          controller.signal.removeEventListener('abort', abort);
          speechPlayer.onended = speechPlayer.onerror = null;
          error ? reject(error) : resolve();
        };
        const abort = () => finish(controller.signal.reason);
        controller.signal.addEventListener('abort', abort, { once: true });
        speechPlayer.onended = () => finish();
        speechPlayer.onerror = () => finish(new Error('Sprachausgabe nicht verfügbar'));
        speechPlayer.src = url;
        setSpeechRate(speechPlayer, playbackRate(current));
        speechPlayer.play().catch(finish);
      });
    } finally {
      if (speechPlayer.src === url) {
        speechPlayer.pause();
        speechPlayer.removeAttribute('src');
        speechPlayer.load();
      }
      URL.revokeObjectURL(url);
    }
  }

  function playLocalSpeech(current, text) {
    const signal = current.controller.signal;
    return new Promise((resolve, reject) => {
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.voice = current.voice;
      utterance.lang = current.voice.lang;
      utterance.rate = playbackRate(current);
      utterance.pitch = 1;
      const finish = () => {
        signal.removeEventListener('abort', finish);
        resolve();
      };
      signal.addEventListener('abort', finish, { once: true });
      utterance.onend = finish;
      utterance.onerror = () => {
        signal.removeEventListener('abort', finish);
        reject(new Error('Sprachausgabe nicht verfügbar'));
      };
      synth.speak(utterance);
    });
  }

  function readableText(caption, language) {
    return language === source ? caption.text : translationFor(caption, language);
  }

  async function readAvailable(current = playback) {
    if (!current?.ready || current !== playback) return;
    if (current.playing) {
      prefetchSpeech(current);
      updateRate(current);
      return;
    }
    current.playing = true;
    const signal = current.controller.signal;
    try {
      while (!signal.aborted) {
        const caption = history.find(item => item.index >= current.nextIndex && readableText(item, current.language));
        if (!caption) break;
        current.nextIndex = caption.index + 1;
        current.captionIndex = caption.index;
        markCaption(caption.index, true);
        try {
          if (current.server) {
            notice('speech-status', 'KI-Stimme vom Server');
            await playServerSpeech(current, caption.index);
          } else await playLocalSpeech(current, readableText(caption, current.language));
        } catch {
          if (!signal.aborted) notice('speech-status', 'Dieser Abschnitt konnte nicht vorgelesen werden.');
        }
      }
    } finally {
      current.playing = false;
      current.captionIndex = undefined;
      if (current === playback) markCaption();
    }
  }

  async function startReading(index) {
    if (!roomLive) return;
    const localVoice = serverSpeech ? undefined : voice();
    if (!serverSpeech && !localVoice) return updateVoice();
    stopReading();
    const start = index ?? history.findLast(caption => readableText(caption, selectedLanguage))?.index
      ?? (history.at(-1)?.index ?? -1) + 1;
    const current = {
      controller: new AbortController(), server: serverSpeech, voice: localVoice,
      roomId, language: selectedLanguage, nextIndex: start,
    };
    playback = current;
    showReading(true);
    if (serverSpeech) {
      try {
        // Unlock the same media element during the user's click, before fetching speech.
        const silence = 'UklGRsQAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YaAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
        const url = URL.createObjectURL(new Blob([Uint8Array.from(atob(silence), c => c.charCodeAt(0))], { type: 'audio/wav' }));
        speechPlayer.src = url;
        setSpeechRate(speechPlayer, 1);
        try { await speechPlayer.play(); } finally { URL.revokeObjectURL(url); }
      } catch {
        if (playback === current) {
          stopReading();
          notice('speech-status', 'Der Browser konnte die Wiedergabe nicht starten.');
        }
        return;
      }
      if (playback !== current) return;
      speechPlayer.pause();
    }
    current.ready = true;
    readAvailable(current);
  }

  function translationFor(caption, language) {
    if (audienceTranslation && !persistent && caption.index < translationFrom) return;
    return caption.translations[language];
  }

  function sendLanguage(language, keepalive = false) {
    const id = roomId;
    if (!id) return;
    const sequence = ++languageSequence;
    const options = {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ listener, language, sequence }),
    };
    const path = `/api/room/${id}/audience`;
    if (keepalive) {
      fetch(path, { ...options, keepalive: true }).catch(() => {});
      return;
    }
    api(path, options).then(({ fromIndex }) => {
      if (!roomLive || id !== roomId || language !== selectedLanguage || sequence < Math.max(confirmedSequence, selectionSequence)) return;
      confirmedSequence = sequence;
      if (!audienceTranslation || language === source) return;
      if (translationFrom !== fromIndex) {
        translationFrom = fromIndex;
        render();
        readAvailable();
      }
      notice('guest-message', 'Live-Untertitel für den Gottesdienst.');
    }).catch(() => {
      if (roomLive && language !== null && language === selectedLanguage && sequence === languageSequence) {
        notice('guest-message', 'Die Sprachauswahl wird erneut verbunden.');
      }
    });
  }

  function renewLanguage() {
    if (roomLive) sendLanguage(selectedLanguage);
  }

  function render() {
    const code = selectedLanguage;
    const scrollTop = list.scrollTop;
    const nearEnd = list.scrollHeight - scrollTop - list.clientHeight < 40;
    const focusedCaption = list.contains(document.activeElement) ? document.activeElement.dataset.captionIndex : undefined;
    list.replaceChildren(...history.filter(caption => caption.text).map(caption => {
      const paragraph = document.createElement('p');
      const translation = translationFor(caption, code);
      const displayLanguage = translation ? code : source;
      paragraph.dir = 'auto';
      paragraph.lang = languages[displayLanguage][1];
      if (!translation && code !== source) {
        const label = document.createElement('small');
        label.lang = 'de';
        label.textContent = audienceTranslation && (caption.index < translationFrom || !caption.requestedTargets?.includes(code))
          ? 'Original'
          : 'Original · Übersetzung fehlt';
        paragraph.append(label);
      }
      if (translation || code === source) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'caption-play';
        button.dataset.captionIndex = caption.index;
        button.textContent = translation || caption.text;
        button.title = 'Ab hier vorlesen';
        button.onclick = () => startReading(caption.index);
        paragraph.append(button);
      } else paragraph.append(caption.text);
      return paragraph;
    }));
    byId('empty').hidden = history.length > 0;
    list.scrollTop = nearEnd && playback?.captionIndex === undefined ? list.scrollHeight : scrollTop;
    markCaption(playback?.captionIndex);
    if (focusedCaption !== undefined) list.querySelector(`[data-caption-index="${focusedCaption}"]`)?.focus({ preventScroll: true });
  }

  synth?.addEventListener('voiceschanged', updateVoice);
  speakButton.onclick = () => {
    if (playback) {
      stopReading();
      updateVoice();
    } else startReading();
  };

  const events = subscribe(guestId, {
    removed() {
      roomLive = false;
      clearInterval(audienceHeartbeat);
      clearTimeout(languageTimer);
      stopReading();
      events.close();
      history = [];
      list.replaceChildren();
      byId('guest-tools').hidden = true;
      byId('empty').hidden = true;
      status('Entfernt');
      notice('guest-message', 'Die Technik hat diese Verbindung entfernt.');
      notice('speech-status', '');
    },
    state(data) {
      if (data.status !== 'live') {
        roomLive = false;
        clearInterval(audienceHeartbeat);
        audienceHeartbeat = undefined;
        clearTimeout(languageTimer);
        stopReading();
        speakButton.disabled = true;
        if (fixedGuest) {
          roomId = undefined;
          history = [];
          list.replaceChildren();
          byId('guest-tools').hidden = true;
          byId('guest-language-empty').hidden = true;
          byId('empty').hidden = true;
          notice('speech-status', '');
          status('Wartet');
          notice('guest-message', 'Die Technik hat noch keine Sitzung ausgewählt.');
        } else {
          events.close();
          status('Beendet');
          notice('guest-message', 'Dieser Gottesdienst ist beendet oder der Link ist abgelaufen.');
          if (!history.length) byId('empty').hidden = true;
        }
        return;
      }
      const changedSession = data.id !== roomId;
      if (changedSession) {
        clearTimeout(languageTimer);
        stopReading();
        translationFrom = Infinity;
        languageMatches.hidden = true;
        byId('guest-language-empty').hidden = true;
      }
      roomId = data.id;
      persistent = Boolean(data.persistent);
      routes = [data.source, ...data.targets.toSorted((a, b) => sortLanguages.compare(languages[a][2], languages[b][2]))];
      const old = changedSession && selectedLanguage === source ? '' : selectedLanguage;
      source = data.source;
      roomLive = true;
      audienceTranslation = Boolean(data.audienceTranslation);
      serverSpeech = Boolean(data.canSpeakOnServer && window.AudioContext);
      const preferred = navigator.languages.map(baseLanguage);
      const selection = routes.includes(old) ? old
        : audienceTranslation ? source
          : preferred.map(code => routes.find(route => baseLanguage(route) === code)).find(Boolean) || data.targets[0];
      if (changedSession || !languageSearch.value) languageSearch.value = languages[selection][0];
      selectedLanguage = selection;
      showSelectedLanguage();
      byId('guest-tools').hidden = false;
      status(persistent && !data.recording ? 'Aufnahme pausiert' : 'Live');
      notice('guest-message', persistent && !data.recording ? 'Untertitel der ausgewählten Sitzung.' : 'Live-Untertitel für den Gottesdienst.');
      history = data.captions;
      updateVoice();
      render();
      if (persistent) {
        const id = roomId;
        api(`/api/room/${id}/transcript`).then(({ captions }) => {
          if (id !== roomId || !roomLive) return;
          const merged = new Map(captions.map(caption => [caption.index, caption]));
          for (const caption of history) merged.set(caption.index, caption);
          history = [...merged.values()].sort((a, b) => a.index - b.index);
          render();
          readAvailable();
        }).catch(() => {});
      }
      audienceHeartbeat ??= setInterval(renewLanguage, 10_000);
      renewLanguage();
    },
    recording(data) {
      status(data.recording ? 'Live' : 'Aufnahme pausiert');
      notice('guest-message', data.recording ? 'Live-Untertitel für den Gottesdienst.' : 'Untertitel der ausgewählten Sitzung.');
      if (data.canSpeakOnServer !== undefined) {
        serverSpeech = Boolean(data.canSpeakOnServer && window.AudioContext);
        updateVoice();
      }
    },
    caption(caption) {
      if (!caption.text) return;
      const existing = history.findIndex(old => old.index === caption.index);
      if (existing >= 0) {
        if (history[existing].text) return;
        history[existing] = caption;
      } else if (persistent) history.push(caption);
      else history = [...history.slice(-39), caption];
      render();
      readAvailable();
    },
  });
  events.onerror = () => {
    status('Verbinde erneut');
    notice('guest-message', 'Die Verbindung wurde unterbrochen.');
  };
  window.addEventListener('pagehide', () => {
    if (roomLive) sendLanguage(null, true);
    clearTimeout(languageTimer);
    stopReading();
    speechPlayer.removeAttribute('src');
    speechPlayer.load();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') renewLanguage();
  });
}

if (guestId || fixedGuest) guest();
else operator().catch(error => {
  status('Nicht verfügbar');
  notice('fatal', error.message);
});
