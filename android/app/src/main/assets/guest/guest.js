const get = id => document.getElementById(id);
const language = get('language');
const captions = get('captions');
const button = get('speak');
const synth = window.speechSynthesis;
const welcome = {
  de: 'Vorlesen ist eingeschaltet.',
  en: 'Audio is on.',
  fr: 'La lecture est activée.',
  es: 'La lectura está activada.',
  uk: 'Озвучення увімкнено.',
  ar: 'تم تفعيل القراءة الصوتية.',
  pl: 'Czytanie na głos jest włączone.',
};
let history = [];
let latest;
let speaking = false;
let utterance;
let connected = false;
let playbackQueue = [];
let failures = 0;

function selectedVoice() {
  const code = language.value;
  return synth?.getVoices().find(voice => voice.localService
    && voice.lang.toLowerCase().split(/[-_]/)[0] === code);
}

function updateVoice() {
  const available = selectedVoice();
  if (!available && speaking) toggle(false);
  button.disabled = !connected || !available;
  const warning = get('voice-state');
  warning.textContent = synth
    ? 'Für diese Sprache ist keine lokale Stimme verfügbar. Installiere sie in den Spracheinstellungen deines Geräts und lade die Seite neu.'
    : 'Dieser Browser unterstützt keine Sprachausgabe.';
  warning.hidden = !connected || Boolean(available);
}

function toggle(enabled) {
  speaking = enabled;
  playbackQueue = [];
  utterance = null;
  synth?.cancel();
  button.textContent = enabled ? 'Vorlesen ausschalten' : 'Vorlesen einschalten';
  button.setAttribute('aria-pressed', String(enabled));
}

function playNext() {
  if (!speaking || utterance || !playbackQueue.length) return;
  const voice = selectedVoice();
  if (!voice) return;
  const next = new SpeechSynthesisUtterance(playbackQueue.shift());
  next.voice = voice;
  next.lang = voice.lang;
  utterance = next;
  next.onend = next.onerror = () => {
    if (utterance !== next) return;
    utterance = null;
    playNext();
  };
  synth.speak(next);
}

function addAudio(text) {
  if (!speaking || !text) return;
  if (playbackQueue.length === 3) playbackQueue.shift();
  playbackQueue.push(text);
  playNext();
}

function updateCaptions() {
  const target = language.value;
  const items = history.map(caption => {
    const item = document.createElement('li');
    const translated = caption.translations[target];
    item.dir = 'auto';
    item.lang = translated ? target : 'de';
    if (!translated && target !== 'de') {
      const label = document.createElement('small');
      label.textContent = 'Original · Übersetzung fehlt';
      item.append(label);
    }
    item.append(translated || caption.text);
    return item;
  });
  if (!items.length) {
    const empty = document.createElement('li');
    empty.textContent = 'Die Übersetzung erscheint, sobald jemand spricht.';
    items.push(empty);
  }
  captions.replaceChildren(...items);
}

function join(targets) {
  const enabled = Object.entries(targets);
  const preferred = navigator.languages.map(item => item.toLowerCase().split('-')[0]);
  language.replaceChildren(...enabled.map(([code, label]) => new Option(label, code)), new Option('Deutsch · Transkript', 'de'));
  language.value = preferred.find(code => Object.hasOwn(targets, code)) || enabled[0][0];
  language.disabled = false;
}

button.onclick = () => {
  toggle(!speaking);
  if (speaking) addAudio(welcome[language.value]);
};
language.onchange = () => {
  toggle(false);
  updateVoice();
  updateCaptions();
};
synth?.addEventListener('voiceschanged', updateVoice);
window.addEventListener('pagehide', () => toggle(false));

async function poll() {
  try {
    const response = await fetch('state', { cache: 'no-store', signal: AbortSignal.timeout(3500) });
    if (!response.ok) throw new Error('Raum nicht erreichbar');
    const state = await response.json();
    if (state.status === 'ended') {
      connected = false;
      toggle(false);
      updateVoice();
      get('room-state').textContent = 'Der Raum ist beendet.';
      language.disabled = true;
      return;
    }
    failures = 0;
    connected = true;
    get('room-state').textContent = 'Mit dem Raum verbunden.';
    if (!language.options.length) join(state.targets);
    if (latest === undefined || (state.captions.at(-1)?.id ?? 0) > latest) {
      if (latest !== undefined) {
        for (const caption of state.captions) {
          if (caption.id > latest) addAudio(language.value === 'de' ? caption.text : caption.translations[language.value]);
        }
      }
      history = state.captions;
      latest = history.at(-1)?.id ?? 0;
      updateCaptions();
    }
    updateVoice();
  } catch {
    failures++;
    if (failures >= 2) {
      connected = false;
      toggle(false);
      updateVoice();
      get('room-state').textContent = 'Der Raum ist nicht erreichbar. Prüfe WLAN und Raumlink.';
    }
  }
  setTimeout(poll, 1200);
}

poll();
