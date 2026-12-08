import { bytesPerSecond, maximumRecordingBytes } from './meeting-audio.js';

const byId = id => document.getElementById('meeting-' + id);
const status = byId('status');
const select = byId('select');
const player = byId('player');
let authorization;
let meeting;
let audioUrl;
let recording;
let pendingAudio;
let busy = false;
let meetingProvider = { liveProvider: 'Azure Speech', precisionProvider: 'Azure Speech', diarization: true };
const renderedLiveTurns = new Set();
let recordingLease;
let renewal;

async function startRecordingLease() {
  if (localToken) return;
  const id = crypto.randomUUID();
  const send = active => api('/recording', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ id, active }) });
  await send(true);
  recordingLease = () => send(false).catch(() => {});
  renewal = setInterval(() => send(true).catch(() => {}), 15_000);
}

async function endRecordingLease() {
  clearInterval(renewal);
  const release = recordingLease;
  recordingLease = undefined;
  await release?.();
}

async function api(path = '', options = {}) {
  const response = await fetch('/api/meetings' + path, {
    ...options, headers: { Authorization: 'Bearer ' + authorization, ...options.headers },
  });
  if (!response.ok) {
    const problem = await response.json().catch(() => ({}));
    throw new Error(problem.error || 'Die Anfrage ist fehlgeschlagen.');
  }
  return response.json();
}

function availability() {
  for (const id of ['record', 'upload', 'select', 'play', 'analyze', 'save', 'export', 'retry', 'notes', 'title', 'mode', 'rename', 'draft', 'accept']) {
    byId(id).disabled = busy || Boolean(recording);
  }
  for (const input of byId('turns').querySelectorAll('input, button')) input.disabled = busy || Boolean(recording);
  if (pendingAudio) {
    byId('record').disabled = true;
    byId('upload').disabled = true;
  }
  byId('analyze').disabled ||= Boolean(meeting?.incremental && !meeting.audioBytes);
  byId('stop').hidden = !recording;
  byId('record').hidden = Boolean(recording);
  byId('retry').hidden = !pendingAudio;
}

async function run(task, message = '') {
  if (busy) return;
  busy = true;
  availability();
  status.textContent = message;
  try {
    await task();
  } catch (error) {
    status.textContent = error.message;
  } finally {
    busy = false;
    availability();
  }
}

async function archive(activeId) {
  const { meetings } = await api();
  select.replaceChildren(new Option('Sitzung wählen', ''), ...meetings.map(item =>
    new Option(item.title + ' · ' + new Date(item.created).toLocaleString('de-CH'), item.id)));
  select.value = activeId || '';
}

async function unlock(password) {
  authorization = password;
  if (localToken) {
    meetingProvider = await api('/preferences');
    byId('provider-info').textContent = `Privates Protokoll auf diesem Gerät. Für Live-Text wird Audio während der Aufnahme an ${meetingProvider.liveProvider} gesendet. Präzise verarbeitet ${meetingProvider.precisionProvider} erst auf Anfrage.`;
    if (!meetingProvider.diarization) {
      byId('provider-info').textContent += ' Für die automatische Sprecherzuordnung kann Azure in den erweiterten Einstellungen gewählt werden.';
      byId('analyze').textContent = 'Transkript erstellen';
      byId('live-help').textContent = 'Für das vollständige Transkript nach der Aufnahme «Transkript erstellen» wählen.';
      byId('mode').options[0].textContent = 'Präzise · Transkript nach der Aufnahme erstellen';
    }
  }
  await archive();
  byId('login').hidden = true;
  byId('workspace').hidden = false;
}

byId('login').onsubmit = event => {
  event.preventDefault();
  const input = byId('password');
  const password = input.value;
  input.value = '';
  run(() => unlock(password));
};

const localToken = location.hash.slice(1);
if (/^[a-f0-9]{32}$/.test(localToken)) {
  history.replaceState(null, '', location.pathname);
  const home = document.querySelector('#protocol-home');
  home.href = '#zurueck';
  home.onclick = event => {
    event.preventDefault();
    if (window.KircheLiveAndroid) requestClose();
  };
  byId('login').hidden = true;
  run(() => unlock(localToken));
}

const timeLabel = milliseconds => {
  const seconds = Math.floor(milliseconds / 1000);
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
};

function resetAudio() {
  player.pause();
  player.removeAttribute('src');
  player.load();
  player.hidden = true;
  audioUrl = undefined;
}

function editInputs() {
  return [...byId('turns').querySelectorAll('input')];
}

function show(data) {
  if (meeting?.id !== data?.id) {
    resetAudio();
    byId('draft-preview').hidden = true;
  }
  meeting = data;
  byId('detail').hidden = !meeting;
  if (!meeting) return;
  byId('heading').textContent = meeting.title;
  byId('notes').value = meeting.notes;
  byId('analyze').hidden = meeting.analyzed;
  byId('analyze').disabled = Boolean(recording) || (meeting.incremental && !meeting.audioBytes);
  byId('live').hidden = meeting.analyzed || meeting.mode !== 'live';
  byId('live-turns').replaceChildren();
  renderedLiveTurns.clear();
  addLiveTurns(meeting.liveTurns || []);
  byId('draft').hidden = !meeting.turns.length;
  byId('rename-tools').hidden = !meeting.turns.length;
  const turns = byId('turns');
  turns.replaceChildren();
  if (meeting.analyzed && !meeting.turns.length) turns.textContent = 'In dieser Aufnahme wurde keine Sprache erkannt.';
  for (const turn of meeting.turns) {
    const row = document.createElement('article');
    row.className = 'meeting-turn';
    const play = document.createElement('button');
    play.type = 'button';
    play.className = 'secondary';
    play.textContent = timeLabel(turn.start);
    play.setAttribute('aria-label', 'Audio ab ' + play.textContent);
    play.onclick = () => run(() => playAudio(turn.start / 1000), 'Audio wird geladen …');
    const speaker = document.createElement('input');
    speaker.value = turn.speaker;
    speaker.maxLength = 120;
    speaker.onchange = updateSpeakerNames;
    speaker.setAttribute('aria-label', 'Sprecher bei ' + play.textContent);
    const text = document.createElement('p');
    text.textContent = turn.text;
    row.append(play, speaker, text);
    turns.append(row);
  }
  updateSpeakerNames();
}

function addLiveTurns(turns) {
  for (const turn of turns) {
    const key = JSON.stringify([turn.start, turn.text]);
    if (renderedLiveTurns.has(key)) continue;
    renderedLiveTurns.add(key);
    const item = document.createElement('li');
    item.textContent = timeLabel(turn.start) + ' · ' + turn.text;
    byId('live-turns').append(item);
  }
}

function updateSpeakerNames() {
  const speaker = byId('speaker');
  const previous = speaker.value;
  const names = [...new Set(editInputs().map(input => input.value.trim()).filter(Boolean))];
  speaker.replaceChildren(...names.map(name => new Option(name, name)));
  if (names.includes(previous)) speaker.value = previous;
}

byId('rename').onclick = () => {
  const source = byId('speaker').value;
  const name = byId('new-name').value.trim();
  if (!name || !source) return;
  for (const input of editInputs()) if (input.value.trim() === source) input.value = name;
  byId('new-name').value = '';
  updateSpeakerNames();
  byId('speaker').value = name;
};

function startTime(seconds) {
  if (player.readyState > 0) player.currentTime = seconds;
  else player.addEventListener('loadedmetadata', () => { player.currentTime = seconds; }, { once: true });
}

async function playAudio(seconds) {
  if (!audioUrl) {
    ({ url: audioUrl } = await api('/' + meeting.id + '/playback', { method: 'POST' }));
    player.src = audioUrl;
    player.hidden = false;
  }
  status.textContent = '';
  if (seconds !== undefined) {
    startTime(seconds);
    await player.play();
  }
}

byId('play').onclick = () => run(() => playAudio(), 'Audio wird geladen …');
select.onchange = () => run(async () => {
  show(select.value ? await api('/' + select.value) : null);
});

function requireTitle() {
  const title = byId('title').value.trim();
  if (!title) {
    status.textContent = 'Gib zuerst einen Titel für die Sitzung ein.';
    byId('title').focus();
  }
  return title;
}

async function createCapture(title, mode) {
  const params = new URLSearchParams({ title, mode });
  return api('/capture?' + params, { method: 'POST' });
}

async function saveChunk(id, data, offset) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await api(`/${id}/chunk?offset=${offset}`, {
        method: 'POST', body: data, signal: AbortSignal.timeout(15_000),
        headers: { 'Content-Type': 'application/octet-stream' },
      });
    } catch (error) {
      if (attempt >= 2) throw error;
      await new Promise(resolve => setTimeout(resolve, 350 * (attempt + 1)));
    }
  }
}

async function finishCapture(id) {
  const saved = await api('/' + id + '/finish', { method: 'POST' });
  await endRecordingLease();
  show(saved);
  await archive(id);
  status.textContent = meetingProvider.diarization
    ? 'Aufnahme gespeichert. Starte die Sprecherzuordnung, wenn du bereit bist.'
    : 'Aufnahme gespeichert. Starte das vollständige Transkript, wenn du bereit bist.';
}

byId('upload').onclick = () => {
  if (requireTitle()) byId('file').click();
};

const importTypes = { wav: 'audio/wav', mp3: 'audio/mpeg', flac: 'audio/flac', ogg: 'audio/ogg', opus: 'audio/ogg' };

byId('file').onchange = () => {
  const [file] = byId('file').files;
  byId('file').value = '';
  const title = requireTitle();
  if (!file || !title) return;
  run(async () => {
    const { importMeetingAudio } = await import('./meeting-import.js');
    await startRecordingLease();
    let saved;
    let offset = 0;
    try {
      await importMeetingAudio(file, async data => {
        saved ??= await createCapture(title, 'precise');
        ({ offset } = await saveChunk(saved.id, data, offset));
        status.textContent = `Audio wird gespeichert · ${timeLabel(offset / bytesPerSecond * 1000)}`;
      });
      await finishCapture(saved.id);
    } catch (error) {
      const type = importTypes[file.name.split('.').at(-1).toLowerCase()];
      if (!saved && type && file.size <= 64 * 1024 * 1024 && error.name === 'NotSupportedError') {
        const fallback = await api('?title=' + encodeURIComponent(title), {
          method: 'POST', body: file, headers: { 'Content-Type': type },
        });
        show(fallback);
        await archive(fallback.id);
        status.textContent = 'Originaldatei gespeichert. Starte die Sprecherzuordnung, wenn du bereit bist.';
        return;
      }
      if (saved && offset > 0) {
        show(await api('/' + saved.id));
        await archive(saved.id);
        throw new Error(error.message + ' Der bereits gespeicherte Teil bleibt im Archiv.');
      }
      throw error;
    } finally {
      await endRecordingLease();
    }
  }, 'Audiodatei wird geöffnet …');
};

function queuePreview(current, offset, length) {
  if (current.mode !== 'live') return;
  current.previewQueue = current.previewQueue.then(async () => {
    try {
      const { turns } = await api(`/${current.id}/preview?offset=${offset}&length=${length}`, {
        method: 'POST', signal: AbortSignal.timeout(35_000),
      });
      if (meeting?.id === current.id && !meeting.analyzed) addLiveTurns(turns);
    } catch {
      if (recording === current && !busy) {
        status.textContent = 'Ein Live-Abschnitt konnte nicht transkribiert werden. Das Audio bleibt gespeichert.';
      }
    }
  });
}

function flushCapture(current) {
  if (!current.parts.length) return;
  current.queue.push(new Blob(current.parts));
  current.parts = [];
  current.partBytes = 0;
}

function drainCapture(current) {
  return current.saving ??= (async () => {
    while (current.queue.length) {
      const part = current.queue[0];
      const previous = current.offset;
      const { offset } = await saveChunk(current.id, part, previous);
      current.offset = offset;
      current.queue.shift();
      if (meeting?.id === current.id) meeting.audioBytes = offset;
      queuePreview(current, previous, part.size);
    }
  })().finally(() => { current.saving = undefined; });
}

byId('record').onclick = () => {
  const title = requireTitle();
  if (!title) return;
  run(async () => {
    if (!navigator.mediaDevices?.getUserMedia || !window.AudioWorkletNode) {
      throw new Error('Öffne das Protokoll auf dem Gastgebergerät über localhost oder importiere eine Audiodatei.');
    }
    await startRecordingLease();
    let stream;
    let context;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: false } });
      context = new AudioContext({ sampleRate: 16000 });
      await context.audioWorklet.addModule('/meeting-capture.js');
      const node = new AudioWorkletNode(context, 'meeting-capture', { outputChannelCount: [1] });
      const mode = byId('mode').value;
      const saved = await createCapture(title, mode);
      const current = { id: saved.id, mode, stream, node, context, parts: [], queue: [],
        partBytes: 0, total: 0, offset: 0, previewQueue: Promise.resolve() };
      let stopped;
      current.done = new Promise(resolve => { stopped = resolve; });
      resetAudio();
      show(saved);
      recording = current;
      node.port.onmessage = ({ data }) => {
        if (data.done) return stopped();
        const bytes = Math.min(data.pcm.byteLength, maximumRecordingBytes - current.total);
        if (bytes > 0) {
          current.parts.push(bytes === data.pcm.byteLength ? data.pcm : data.pcm.slice(0, bytes));
          current.total += bytes;
          current.partBytes += bytes;
        }
        if (recording !== current) return;
        if (current.partBytes >= (mode === 'live' ? 12 : 5) * bytesPerSecond) {
          flushCapture(current);
          void drainCapture(current).catch(() => {
            if (recording === current) stopRecording();
          });
        }
        if (current.total >= maximumRecordingBytes || current.total - current.offset > 90 * bytesPerSecond) {
          stopRecording();
        }
      };
      context.createMediaStreamSource(stream).connect(node).connect(context.destination);
      await context.resume();
      stream.getAudioTracks()[0].addEventListener('ended', () => {
        if (recording === current) stopRecording();
      }, { once: true });
      status.textContent = 'Aufnahme läuft …';
    } catch (error) {
      recording = undefined;
      stream?.getTracks().forEach(track => track.stop());
      await endRecordingLease();
      if (context) await context.close();
      throw error;
    }
  });
};

async function completePending() {
  const current = pendingAudio;
  await drainCapture(current);
  // Live cloud calls can finish separately. The original local audio is saved first.
  await finishCapture(current.id);
  pendingAudio = undefined;
}

function stopRecording() {
  if (!recording) return;
  const current = recording;
  run(async () => {
    recording = undefined;
    current.node.port.postMessage('stop');
    let timeout;
    try {
      await Promise.race([current.done, new Promise(resolve => { timeout = setTimeout(resolve, 500); })]);
    } finally {
      clearTimeout(timeout);
      current.stream.getTracks().forEach(track => track.stop());
      await current.context.close();
    }
    if (!current.total) {
      await endRecordingLease();
      throw new Error('Die Aufnahme enthält kein Audio.');
    }
    flushCapture(current);
    pendingAudio = current;
    await completePending();
  });
}

byId('retry').onclick = () => run(completePending, 'Audio wird gespeichert …');
byId('stop').onclick = stopRecording;

byId('analyze').onclick = () => run(async () => {
  const notes = byId('notes').value;
  show(await api('/' + meeting.id + '/analyze', { method: 'POST' }));
  byId('notes').value = notes;
  status.textContent = meetingProvider.diarization ? 'Sprecherzuordnung abgeschlossen.' : 'Transkript erstellt.';
}, `${meetingProvider.precisionProvider} analysiert die Aufnahme …`);

byId('save').onclick = () => run(async () => {
  show(await api('/' + meeting.id, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ notes: byId('notes').value, speakers: editInputs().map(input => input.value) }),
  }));
  status.textContent = 'Protokoll gespeichert.';
});

const draftLabels = { decisions: 'Beschlüsse', tasks: 'Aufgaben', openQuestions: 'Offene Punkte' };
byId('draft').onclick = () => run(async () => {
  if (editInputs().some((input, index) => input.value !== meeting.turns[index].speaker)) {
    throw new Error('Speichere zuerst die korrigierten Sprechernamen.');
  }
  const draft = await api('/' + meeting.id + '/draft', { method: 'POST' });
  const preview = byId('draft-content');
  preview.replaceChildren();
  const lines = [];
  for (const [group, name] of Object.entries(draftLabels)) {
    const heading = document.createElement('h3');
    heading.textContent = name;
    preview.append(heading);
    lines.push(name);
    for (const entry of draft[group]) {
      const start = meeting.turns[entry.source - 1].start;
      const row = document.createElement('p');
      const audio = document.createElement('button');
      audio.type = 'button';
      audio.className = 'secondary';
      audio.textContent = timeLabel(start);
      audio.onclick = () => run(() => playAudio(start / 1000));
      row.append(audio, ' ' + entry.text);
      preview.append(row);
      lines.push('- [' + timeLabel(start) + '] ' + entry.text);
    }
    if (!draft[group].length) lines.push('–');
    lines.push('');
  }
  byId('draft-preview').hidden = false;
  byId('accept').onclick = () => {
    const notes = byId('notes');
    notes.value = [notes.value.trim(), lines.join('\n').trim()].filter(Boolean).join('\n\n');
    byId('draft-preview').hidden = true;
    status.textContent = 'Entwurf übernommen. Prüfe die Notizen und speichere das Protokoll.';
  };
  status.textContent = 'Entwurf erstellt. Prüfe die Aussagen anhand der Audioquellen.';
}, 'Das LLM verarbeitet das Transkript …');

byId('export').onclick = () => {
  const speakers = editInputs();
  const content = [meeting.title, byId('notes').value, ...meeting.turns.map((turn, i) =>
    timeLabel(turn.start) + ' · ' + speakers[i].value + '\n' + turn.text)].join('\n\n');
  if (window.KircheLiveAndroid) {
    window.KircheLiveAndroid.saveProtocol(content);
    return;
  }
  const url = URL.createObjectURL(new Blob([content], { type: 'text/plain;charset=utf-8' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = 'sitzungsprotokoll.txt';
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

function hasUnsavedWork() {
  return recording || pendingAudio || (meeting && (byId('notes').value !== meeting.notes ||
    editInputs().some((input, index) => input.value !== meeting.turns[index].speaker)));
}

function requestClose() {
  if (!hasUnsavedWork() || window.confirm('Die laufende Aufnahme oder ungespeicherte Änderungen gehen beim Schliessen verloren. Schliessen?')) {
    window.KircheLiveAndroid.closeProtocol();
  }
}

window.addEventListener('beforeunload', event => {
  if (hasUnsavedWork()) {
    event.preventDefault();
    event.returnValue = '';
  }
});
