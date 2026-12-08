import { BlobSource, Conversion, FLAC, Input, MP3, NullTarget, OGG, Output, WAVE, WavOutputFormat } from './mediabunny.mjs';
import { bytesPerSecond, maximumRecordingBytes } from './meeting-audio.js';

export async function importMeetingAudio(file, save) {
  const input = new Input({ source: new BlobSource(file), formats: [WAVE, MP3, FLAC, OGG] });
  const buffer = new Int16Array(5 * bytesPerSecond / 2);
  let count = 0;
  let bytes = 0;
  async function flush() {
    if (!count) return;
    bytes += count * 2;
    if (bytes > maximumRecordingBytes) throw new Error('Die Audiodatei ist länger als vier Stunden.');
    await save(buffer.slice(0, count).buffer);
    count = 0;
  }

  try {
    const conversion = await Conversion.init({
      input, output: new Output({ format: new WavOutputFormat(), target: new NullTarget() }),
      tracks: 'primary',
      audio: {
        codec: 'pcm-s16', sampleRate: 16000, numberOfChannels: 1, forceTranscode: true,
        async process(sample) {
          const values = new Float32Array(sample.numberOfFrames);
          sample.copyTo(values, { planeIndex: 0, format: 'f32-planar' });
          for (const value of values) {
            buffer[count++] = Math.max(-1, Math.min(1, value)) * 32767;
            if (count === buffer.length) await flush();
          }
          return sample;
        },
      },
      video: { discard: true },
    });
    if (!conversion.isValid) throw new DOMException('Dieser Browser kann das Audioformat nicht lesen. Verwende eine PCM-WAV-Datei.', 'NotSupportedError');
    await conversion.execute();
    await flush();
    if (!bytes) throw new Error('Die Datei enthält kein lesbares Audio.');
  } finally {
    input.dispose();
  }
}
