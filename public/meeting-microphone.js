let nativeId = 0;

export async function startMeetingMicrophone(receive, interrupted) {
  const android = window.KircheLiveAndroid;
  if (typeof android?.startMeetingMicrophone === 'function') {
    return nativeMicrophone(android, receive, interrupted);
  }
  return browserMicrophone(receive, interrupted);
}

function waitForStop(done, milliseconds) {
  let timer;
  return Promise.race([done, new Promise(resolve => { timer = setTimeout(resolve, milliseconds); })])
    .finally(() => clearTimeout(timer));
}

function nativeMicrophone(android, receive, interrupted) {
  const id = ++nativeId;
  let finish;
  const done = new Promise(resolve => { finish = resolve; });
  return new Promise((resolve, reject) => {
    let ready = false;
    const event = (eventId, type, value) => {
      if (eventId !== id) return;
      if (type === 'audio') {
        const pcm = Uint8Array.from(atob(value), byte => byte.charCodeAt(0));
        receive(pcm.buffer);
      } else if (type === 'ready') {
        ready = true;
        resolve({
          async stop() {
            android.stopMeetingMicrophone(id);
            await waitForStop(done, 3000);
            if (window.kircheMeetingMic === event) delete window.kircheMeetingMic;
          },
        });
      } else if (type === 'error') {
        if (ready) interrupted(value);
        else reject(new Error(value));
      } else if (type === 'done') {
        if (window.kircheMeetingMic === event) delete window.kircheMeetingMic;
        finish();
        if (!ready) reject(new Error('Die Mikrofonaufnahme wurde nicht gestartet.'));
      }
    };
    window.kircheMeetingMic = event;
    try {
      android.startMeetingMicrophone(id);
    } catch (error) {
      delete window.kircheMeetingMic;
      reject(error);
    }
  });
}

async function openBrowserStream() {
  const constraints = { audio: { channelCount: 1, echoCancellation: false } };
  try {
    return await navigator.mediaDevices.getUserMedia(constraints);
  } catch (error) {
    if (error.name === 'OverconstrainedError' || error.name === 'NotReadableError') {
      return navigator.mediaDevices.getUserMedia({ audio: true });
    }
    throw error;
  }
}

async function browserMicrophone(receive, interrupted) {
  if (!navigator.mediaDevices?.getUserMedia || !window.AudioWorkletNode) {
    throw new Error('Öffne das Protokoll auf dem Gastgebergerät über localhost oder importiere eine Audiodatei.');
  }
  let stream;
  let context;
  try {
    stream = await openBrowserStream();
    context = new AudioContext({ sampleRate: 16000 });
    await context.audioWorklet.addModule('/meeting-capture.js');
    const node = new AudioWorkletNode(context, 'meeting-capture', { outputChannelCount: [1] });
    let finish;
    const done = new Promise(resolve => { finish = resolve; });
    node.port.onmessage = ({ data }) => {
      if (data.done) finish();
      else receive(data.pcm);
    };
    const source = context.createMediaStreamSource(stream);
    source.connect(node).connect(context.destination);
    await context.resume();
    stream.getAudioTracks()[0].addEventListener('ended', () => interrupted('Das Mikrofon wurde getrennt.'), { once: true });
    return {
      async stop() {
        try {
          node.port.postMessage('stop');
          await waitForStop(done, 500);
        } finally {
          stream.getTracks().forEach(track => track.stop());
          await context.close();
        }
      },
    };
  } catch (error) {
    stream?.getTracks().forEach(track => track.stop());
    if (context) await context.close();
    const messages = {
      NotAllowedError: 'Erlaube den Mikrofonzugriff in den Browser-Einstellungen.',
      NotFoundError: 'Es wurde kein Mikrofon gefunden.',
      NotReadableError: 'Das Mikrofon ist nicht verfügbar. Prüfe, ob eine andere App den Eingang verwendet.',
      AbortError: 'Der Mikrofonzugriff wurde unterbrochen.',
    };
    throw new Error(messages[error.name] || 'Das Mikrofon konnte nicht gestartet werden.');
  }
}
