import { languages } from './languages.js';

const byId = id => document.getElementById(id);
const guestId = /^\/listen\/([a-f0-9]{32})$/.exec(location.pathname)?.[1];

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
    throw error;
  }
  return response.json();
}

function subscribe(id, handlers) {
  const events = new EventSource(`/api/room/${id}/events`);
  for (const [type, handler] of Object.entries(handlers)) {
    events.addEventListener(type, event => handler(JSON.parse(event.data)));
  }
  return events;
}

function option(code) {
  const item = new Option(languages[code][0], code);
  item.lang = languages[code][1];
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
  view.setUint32(24, 16_000, true);
  view.setUint32(28, 32_000, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  view.setUint32(40, samples.length * 2, true);
  samples.forEach((value, index) => view.setInt16(44 + index * 2, value, true));
  return buffer;
}

async function operator() {
  const config = await api('/api/config');
  const settings = byId('settings');
  const source = byId('source');
  const password = byId('password');
  const device = byId('device');
  let active;
  let capture;
  let events;
  let heartbeat;
  let queue = Promise.resolve();
  const selected = new Set(['en', 'fr', 'uk']);

  byId('operator').hidden = false;
  byId('mode').textContent = config.demo
    ? 'Demo mit Beispielsätzen. Kennwort: demo.'
    : 'Die Übertragung beginnt nach der Mikrofonfreigabe.';
  byId('providers').textContent = `${config.sttName} · ${config.mtName}`;
  byId('audio-options').hidden = config.demo;
  byId('comparison').hidden = config.demo;
  byId('comparison-form').hidden = !config.canCompare;
  byId('comparison-config').hidden = config.canCompare;
  status(config.demo ? 'Demo bereit' : 'Bereit');
  if (config.demo) password.value = 'demo';
  source.replaceChildren(...(config.demo ? ['de'] : config.allowedLanguages).map(option));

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
    if (active || !password.reportValidity()) return;
    const targets = [...byId('targets').querySelectorAll(':checked')].map(input => input.value);
    if (!targets.length) return notice('comparison-status', 'Bitte wähle mindestens eine Zielsprache.');
    const run = byId('comparison-run');
    const output = byId('comparison-results');
    run.disabled = true;
    output.replaceChildren();
    notice('comparison-status', 'Beide Übersetzungen werden angefragt …');
    try {
      const { results } = await api('/api/compare', {
        method: 'POST', headers: { Authorization: `Bearer ${password.value}`, 'Content-Type': 'application/json' },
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

  byId('devices').onclick = async () => {
    let stream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const options = (await navigator.mediaDevices.enumerateDevices())
        .filter(item => item.kind === 'audioinput')
        .map((item, index) => new Option(item.label || `Audioeingang ${index + 1}`, item.deviceId));
      device.replaceChildren(new Option('Systemstandard', ''), ...options);
      notice('operator-message', '');
    } catch {
      notice('operator-message', 'Audioeingänge sind nicht verfügbar. Prüfe HTTPS und die Mikrofonfreigabe.');
    } finally {
      stream?.getTracks().forEach(track => track.stop());
    }
  };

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

  function releaseMicrophone() {
    if (!capture) return;
    const { context, stream } = capture;
    capture = null;
    stream?.getTracks().forEach(track => track.stop());
    context.close().catch(() => {});
  }

  function setIdle(message = '') {
    active = null;
    events?.close();
    clearInterval(heartbeat);
    releaseMicrophone();
    for (const id of ['share-active', 'monitor', 'sample', 'stop', 'meter-panel']) byId(id).hidden = true;
    byId('start').hidden = false;
    byId('start').disabled = false;
    byId('share-placeholder').hidden = false;
    byId('stop').disabled = false;
    settings.disabled = false;
    byId('comparison').hidden = config.demo;
    status(config.demo ? 'Demo bereit' : 'Bereit');
    notice('operator-message', message);
  }

  function enqueue(room, body) {
    if (room !== active || room.failed) return;
    if (room.pending >= 3) {
      notice('operator-message', 'Die Verarbeitung ist ausgelastet. Ein Audioabschnitt wurde übersprungen.');
      return;
    }
    room.pending++;
    queue = queue.then(async () => {
      if (room !== active || room.failed) return;
      const result = await request(room, 'clip', {
        body,
        headers: { 'Content-Type': config.demo ? 'text/plain' : 'audio/wav', 'X-Clip-Index': String(room.index) },
      });
      room.index = result.index;
      if (result.issue) notice('operator-message', result.issue);
    }).catch(error => {
      if (room !== active) return;
      if ([404, 410].includes(error.status)) setIdle(error.message);
      else {
        room.failed = true;
        releaseMicrophone();
        status('Unterbrochen');
        notice('operator-message', `${error.message} Beende die Übertragung und starte sie erneut.`);
      }
    }).finally(() => {
      room.pending--;
      if (room === active && !byId('stop').disabled) byId('sample').disabled = false;
    });
  }

  byId('setup').onsubmit = async event => {
    event.preventDefault();
    if (active) return;
    const targets = [...byId('targets').querySelectorAll(':checked')].map(input => input.value);
    if (!targets.length) return notice('operator-message', 'Bitte wähle mindestens eine Zielsprache.');
    const authorization = `Bearer ${password.value}`;
    settings.disabled = true;
    byId('start').disabled = true;
    notice('operator-message', '');

    try {
      if (!config.demo) {
        if (!navigator.mediaDevices?.getUserMedia || !window.AudioContext) throw new Error('Die Mikrofonaufnahme braucht einen modernen Browser mit HTTPS.');
        const context = new AudioContext({ sampleRate: 16_000 });
        capture = { context };
        await context.resume();
        if (context.sampleRate !== 16_000 || !context.audioWorklet) throw new Error('Der Browser unterstützt den benötigten Audioeingang nicht.');
        capture.stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            deviceId: device.value ? { exact: device.value } : undefined,
            channelCount: 1, autoGainControl: false, echoCancellation: false, noiseSuppression: false,
          },
        });
        await context.audioWorklet.addModule('/capture.js');
        capture.node = new AudioWorkletNode(context, 'speech-capture', { channelCount: 1, channelCountMode: 'explicit' });
      }
      const data = await api('/api/room', {
        method: 'POST', headers: { Authorization: authorization, 'Content-Type': 'application/json' },
        body: JSON.stringify({ source: source.value, targets }),
      });
      const room = { id: data.id, authorization, index: 0, pending: 0 };
      active = room;
      queue = Promise.resolve();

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

      const link = new URL(`/listen/${room.id}`, config.publicUrl || location.origin);
      byId('guest-link').href = link.href;
      byId('qr').src = `/api/room/${room.id}/qr?origin=${encodeURIComponent(location.origin)}`;
      byId('share-placeholder').hidden = true;
      byId('share-active').hidden = false;
      byId('copy-state').hidden = true;
      byId('start').hidden = true;
      byId('sample').hidden = !config.demo;
      byId('sample').disabled = false;
      byId('stop').hidden = false;
      byId('monitor').hidden = false;
      byId('comparison').hidden = true;
      byId('meter-panel').hidden = config.demo;
      byId('original').textContent = 'Warte auf den ersten Abschnitt.';
      status(config.demo ? 'Demo läuft' : 'Übertragung läuft');
      usage(data);
      heartbeat = setInterval(() => request(room, 'ping').catch(error => {
        if (room !== active) return;
        if ([404, 410].includes(error.status)) setIdle(error.message);
        else notice('operator-message', 'Die Verbindung ist unterbrochen.');
      }), 20_000);
      events = subscribe(room.id, {
        state: data => { if (data.status !== 'live') setIdle('Die Übertragung ist beendet.'); },
        caption: caption => { byId('original').textContent = caption.text; },
        usage,
      });
      events.onerror = () => {
        if (active) notice('operator-message', 'Die Anzeige versucht, sich erneut zu verbinden.');
      };
    } catch (error) {
      if (active) await request(active, 'end').catch(() => {});
      setIdle(error.message || 'Die Übertragung konnte nicht starten.');
    }
  };

  byId('sample').onclick = () => {
    if (!active) return;
    byId('sample').disabled = true;
    enqueue(active, '');
  };

  byId('stop').onclick = async () => {
    const room = active;
    if (!room) return;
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
      setIdle('Die Übertragung ist beendet.');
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

  window.addEventListener('pagehide', () => {
    releaseMicrophone();
    if (active) fetch(`/api/room/${active.id}/end`, {
      method: 'POST', headers: { Authorization: active.authorization }, keepalive: true,
    }).catch(() => {});
  });
}

function guest() {
  const chooser = byId('guest-language');
  const list = byId('captions');
  const synth = window.speechSynthesis;
  let history = [];
  let source = 'de';
  let speaking = false;
  let utterance;

  byId('guest').hidden = false;
  status('Verbinde');
  byId('speak').hidden = !synth;
  const baseLanguage = tag => tag.toLowerCase().split('-')[0];

  function voice() {
    const target = languages[chooser.value]?.[1]?.toLowerCase();
    return synth?.getVoices().find(item => item.localService && item.lang.toLowerCase() === target)
      || synth?.getVoices().find(item => item.localService && baseLanguage(item.lang) === baseLanguage(target || ''));
  }

  function updateVoice() {
    const available = voice();
    if (!available && speaking) toggleVoice(false);
    byId('speak').disabled = !available;
    notice('speech-status', synth && !available ? 'Für diese Sprache ist keine lokale Stimme verfügbar.' : '');
  }

  function toggleVoice(value) {
    speaking = value;
    synth.cancel();
    byId('speak').setAttribute('aria-pressed', String(value));
    byId('speak').textContent = value ? 'Vorlesen ausschalten' : 'Vorlesen einschalten';
  }

  function render() {
    const code = chooser.value;
    list.replaceChildren(...history.map(caption => {
      const paragraph = document.createElement('p');
      const translation = caption.translations[code];
      const displayLanguage = translation ? code : source;
      paragraph.dir = 'auto';
      paragraph.lang = languages[displayLanguage][1];
      if (!translation && code !== source) {
        const label = document.createElement('small');
        label.lang = 'de';
        label.textContent = 'Original · Übersetzung fehlt';
        paragraph.append(label);
      }
      paragraph.append(translation || caption.text);
      return paragraph;
    }));
    byId('empty').hidden = history.length > 0;
    list.scrollTop = list.scrollHeight;
  }

  chooser.onchange = () => {
    if (synth) toggleVoice(false);
    updateVoice();
    render();
  };
  synth?.addEventListener('voiceschanged', updateVoice);
  byId('speak').onclick = () => {
    if (voice()) toggleVoice(!speaking);
  };

  const events = subscribe(guestId, {
    state(data) {
      if (data.status !== 'live') {
        if (synth) toggleVoice(false);
        events.close();
        status('Beendet');
        notice('guest-message', 'Dieser Gottesdienst ist beendet oder der Link ist abgelaufen.');
        if (!history.length) byId('empty').hidden = true;
        return;
      }
      const routes = [data.source, ...data.targets];
      const old = chooser.value;
      source = data.source;
      chooser.replaceChildren(...routes.map(option));
      const preferred = navigator.languages.map(baseLanguage);
      chooser.value = routes.includes(old) ? old
        : preferred.map(code => routes.find(route => baseLanguage(route) === code)).find(Boolean) || data.targets[0];
      byId('guest-tools').hidden = false;
      status('Live');
      notice('guest-message', 'Live-Untertitel für den Gottesdienst.');
      history = data.captions;
      updateVoice();
      render();
    },
    caption(caption) {
      if (history.some(old => old.index === caption.index)) return;
      history = [...history.slice(-39), caption];
      render();
      const code = chooser.value;
      const text = code === source ? caption.text : caption.translations[code];
      const selectedVoice = voice();
      if (speaking && text && selectedVoice) {
        if (synth.pending) return;
        utterance = new SpeechSynthesisUtterance(text);
        utterance.voice = selectedVoice;
        utterance.lang = selectedVoice.lang;
        synth.speak(utterance);
      }
    },
  });
  events.onerror = () => {
    status('Verbinde erneut');
    notice('guest-message', 'Die Verbindung wurde unterbrochen.');
  };
}

if (guestId) guest();
else operator().catch(error => {
  status('Nicht verfügbar');
  notice('fatal', error.message);
});
