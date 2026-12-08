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

async function api(path = '', options = {}, audio = false) {
  const response = await fetch('/api/meetings' + path, {
    ...options, headers: { Authorization: 'Bearer ' + authorization, ...options.headers },
  });
  if (!response.ok) {
    const problem = await response.json().catch(() => ({}));
    throw new Error(problem.error || 'Die Anfrage ist fehlgeschlagen.');
  }
  return audio ? response.blob() : response.json();
}

function availability() {
  for (const id of ['record', 'upload', 'select', 'play', 'analyze', 'save', 'export', 'retry', 'notes', 'title', 'rename', 'draft', 'accept']) {
    byId(id).disabled = busy || Boolean(recording);
  }
  for (const input of byId('turns').querySelectorAll('input, button')) input.disabled = busy || Boolean(recording);
  if (pendingAudio) {
    byId('record').disabled = true;
    byId('upload').disabled = true;
  }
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
  if (audioUrl) URL.revokeObjectURL(audioUrl);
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
    audioUrl = URL.createObjectURL(await api('/' + meeting.id + '/audio', {}, true));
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

async function uploadPending() {
  status.textContent = 'Audio wird auf dem Gastgebergerät gespeichert …';
  const { audio, title, type } = pendingAudio;
  const saved = await api('?title=' + encodeURIComponent(title), {
    method: 'POST', headers: { 'Content-Type': type }, body: audio,
  });
  pendingAudio = undefined;
  await endRecordingLease();
  show(saved);
  await archive(saved.id);
  status.textContent = 'Aufnahme gespeichert. Starte die Sprecherzuordnung, wenn du bereit bist.';
}

byId('retry').onclick = () => run(uploadPending);
byId('upload').onclick = () => {
  if (requireTitle()) byId('file').click();
};
const formats = { wav: 'audio/wav', mp3: 'audio/mpeg', flac: 'audio/flac', ogg: 'audio/ogg', opus: 'audio/ogg' };
byId('file').onchange = () => {
  const [audio] = byId('file').files;
  byId('file').value = '';
  if (!audio) return;
  const type = formats[audio.name.split('.').at(-1).toLowerCase()];
  if (!type || !audio.size || audio.size > 64 * 1024 * 1024) {
    status.textContent = 'Wähle eine WAV-, MP3-, FLAC- oder Ogg-Datei bis 64 MB.';
    return;
  }
  pendingAudio = { audio, type, title: requireTitle() };
  if (pendingAudio.title) run(uploadPending);
};

function wav(parts, bytes) {
  const header = new DataView(new ArrayBuffer(44));
  function text(offset, value) {
    for (let i = 0; i < value.length; i++) header.setUint8(offset + i, value.charCodeAt(i));
  }
  text(0, 'RIFF');
  header.setUint32(4, 36 + bytes, true);
  text(8, 'WAVEfmt ');
  header.setUint32(16, 16, true);
  header.setUint16(20, 1, true);
  header.setUint16(22, 1, true);
  header.setUint32(24, 16000, true);
  header.setUint32(28, 32000, true);
  header.setUint16(32, 2, true);
  header.setUint16(34, 16, true);
  text(36, 'data');
  header.setUint32(40, bytes, true);
  return new Blob([header.buffer, ...parts], { type: 'audio/wav' });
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
      const parts = [];
      let bytes = 0;
      let stopped;
      const done = new Promise(resolve => { stopped = resolve; });
      node.port.onmessage = ({ data }) => {
        if (data.done) return stopped();
        parts.push(data.pcm);
        bytes += data.pcm.byteLength;
      };
      context.createMediaStreamSource(stream).connect(node).connect(context.destination);
      await context.resume();
      const timer = setTimeout(stopRecording, 30 * 60 * 1000);
      const interrupted = () => { if (recording) stopRecording(); };
      stream.getAudioTracks()[0].addEventListener('ended', interrupted, { once: true });
      recording = { title, stream, node, context, timer, done, parts, bytes: () => bytes };
      status.textContent = 'Aufnahme läuft …';
    } catch {
      stream?.getTracks().forEach(track => track.stop());
      await endRecordingLease();
      if (context) await context.close();
      throw new Error('Das Mikrofon konnte nicht gestartet werden. Prüfe die Browserberechtigungen.');
    }
  });
};

function stopRecording() {
  if (!recording) return;
  const current = recording;
  run(async () => {
    recording = undefined;
    clearTimeout(current.timer);
    current.node.port.postMessage('stop');
    let timeout;
    try {
      await Promise.race([current.done, new Promise(resolve => { timeout = setTimeout(resolve, 500); })]);
    } finally {
      clearTimeout(timeout);
      current.stream.getTracks().forEach(track => track.stop());
      await current.context.close();
    }
    if (!current.bytes()) {
      await endRecordingLease();
      throw new Error('Die Aufnahme enthält kein Audio.');
    }
    pendingAudio = { title: current.title, type: 'audio/wav', audio: wav(current.parts, current.bytes()) };
    await uploadPending();
  });
}
byId('stop').onclick = stopRecording;

byId('analyze').onclick = () => run(async () => {
  const notes = byId('notes').value;
  show(await api('/' + meeting.id + '/analyze', { method: 'POST' }));
  byId('notes').value = notes;
  status.textContent = 'Sprecherzuordnung abgeschlossen.';
}, 'MAI-Transcribe 2.5 analysiert die Aufnahme …');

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
