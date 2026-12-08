import { bytesPerSecond, maximumRecordingBytes } from './meeting-audio.js';
import { MeetingLiveSegments } from './meeting-live-segments.js';
import { startMeetingMicrophone } from './meeting-microphone.js';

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
      byId('mode').querySelector('[value="precise"]').textContent = 'Präzise · Transkript nach der Aufnahme erstellen';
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
  byId('live').hidden = !meeting || meeting.analyzed || meeting.mode !== 'live';
  if (!meeting) return;
  byId('heading').textContent = meeting.title;
  byId('notes').value = meeting.notes;
  byId('analyze').hidden = meeting.analyzed;
  byId('analyze').disabled = Boolean(recording) || (meeting.incremental && !meeting.audioBytes);
  byId('live-turns').replaceChildren();
  const liveTurns = meeting.liveTurns || [];
  meeting.liveTurns = [];
  addLiveTurns(liveTurns);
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
  const list = byId('live-turns');
  const follow = list.scrollHeight - list.scrollTop - list.clientHeight < 48;
  for (const turn of turns) {
    const item = document.createElement('li');
    item.textContent = timeLabel(turn.start) + ' · ' + turn.text;
    meeting.liveTurns.push(turn);
    list.append(item);
  }
  if (follow) list.scrollTop = list.scrollHeight;
  byId('live-empty').hidden = meeting.liveTurns.length > 0;
  byId('live-empty').textContent = meeting.finished
    ? 'Für diese Sitzung liegt noch keine Live-Mitschrift vor.'
    : 'Sobald jemand spricht, erscheint hier die Mitschrift.';
  byId('draft').hidden = !transcript().length;
}

function transcript() {
  return meeting.analyzed ? meeting.turns : meeting.liveTurns;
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
  return api('/capture?' + params, { method: 'POST', signal: AbortSignal.timeout(12_000) });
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

async function finishCapture(id, previews) {
  const saved = await api('/' + id + '/finish', { method: 'POST' });
  await endRecordingLease();
  status.textContent = saved.mode === 'live'
    ? 'Aufnahme gespeichert. Die Live-Mitschrift bleibt im Archiv.'
    : meetingProvider.diarization
    ? 'Aufnahme gespeichert. Starte die Sprecherzuordnung, wenn du bereit bist.'
    : 'Aufnahme gespeichert. Starte das vollständige Transkript, wenn du bereit bist.';
  if (previews) await previews;
  show(previews ? await api('/' + id) : saved);
  await archive(id);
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
  function publishStoredSpeech() {
    while (current.liveRanges.length) {
      const { offset, length } = current.liveRanges[0];
      if (offset + length > current.offset) break;
      current.liveRanges.shift();
      queuePreview(current, offset, length);
    }
  }
  return current.saving ??= (async () => {
    publishStoredSpeech();
    while (current.queue.length) {
      const part = current.queue[0];
      const previous = current.offset;
      const { offset } = await saveChunk(current.id, part, previous);
      current.offset = offset;
      current.queue.shift();
      if (meeting?.id === current.id) meeting.audioBytes = offset;
      publishStoredSpeech();
    }
  })().finally(() => { current.saving = undefined; });
}

function publishCapturedAudio(current) {
  flushCapture(current);
  void drainCapture(current).catch(() => {
    if (recording === current) stopRecording();
  });
}

function collectAudio(current, pcm) {
  const ranges = current.liveRanges.length;
  const bytes = Math.min(pcm.byteLength, maximumRecordingBytes - current.total);
  if (bytes > 0) {
    const raw = bytes === pcm.byteLength ? pcm : pcm.slice(0, bytes);
    current.parts.push(raw);
    current.total += bytes;
    current.partBytes += bytes;
    current.liveDetector?.push(raw);
  }
  if (recording !== current) return;
  if (current.partBytes >= 5 * bytesPerSecond || current.liveRanges.length > ranges) {
    publishCapturedAudio(current);
  }
  if (current.total >= maximumRecordingBytes || current.total - current.offset > 90 * bytesPerSecond) {
    stopRecording();
  }
}

byId('record').onclick = () => {
  const title = requireTitle();
  if (!title) return;
  run(async () => {
    await startRecordingLease();
    let microphone;
    let interrupted;
    const mode = byId('mode').value;
    const current = { parts: [], queue: [], liveRanges: [], partBytes: 0, total: 0, offset: 0, previewQueue: Promise.resolve() };
    if (mode === 'live') current.liveDetector = new MeetingLiveSegments(range => current.liveRanges.push(range));
    try {
      microphone = await startMeetingMicrophone(pcm => collectAudio(current, pcm), message => {
        interrupted = message;
        if (recording === current) stopRecording(message);
      });
      const saved = await createCapture(title, mode);
      current.id = saved.id;
      current.microphone = microphone;
      resetAudio();
      show(saved);
      recording = current;
      if (current.liveDetector) byId('live').scrollIntoView({ block: 'nearest' });
      if (current.liveRanges.length || current.partBytes >= 5 * bytesPerSecond) publishCapturedAudio(current);
      status.textContent = 'Aufnahme läuft …';
      if (interrupted) setTimeout(() => {
        if (recording === current) stopRecording(interrupted);
      }, 0);
    } catch (error) {
      await microphone?.stop();
      await endRecordingLease();
      throw error;
    }
  });
};

async function completePending() {
  const current = pendingAudio;
  await drainCapture(current);
  // Save the original first, then let submitted speech sections finish before leaving.
  await finishCapture(current.id, current.liveDetector ? current.previewQueue : undefined);
  pendingAudio = undefined;
}

function stopRecording(message) {
  if (!recording) return;
  const current = recording;
  run(async () => {
    recording = undefined;
    await current.microphone.stop();
    if (!current.total) {
      await endRecordingLease();
      throw new Error(message || 'Die Aufnahme enthält kein Audio.');
    }
    current.liveDetector?.finish();
    flushCapture(current);
    pendingAudio = current;
    await completePending();
    if (message) status.textContent = message + ' Das bereits aufgenommene Audio wurde gespeichert.';
  });
}

byId('retry').onclick = () => run(completePending, 'Audio wird gespeichert …');
byId('stop').onclick = () => stopRecording();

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
  const turns = transcript().slice();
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
      const start = turns[entry.source - 1].start;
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
  const content = [meeting.title, byId('notes').value, ...transcript().map((turn, i) =>
    [timeLabel(turn.start), speakers[i]?.value ?? turn.speaker].filter(Boolean).join(' · ') + '\n' + turn.text)].join('\n\n');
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
