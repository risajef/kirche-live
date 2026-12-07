import { SpeechSegments } from './segments.js';

class SpeechCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.segments = new SpeechSegments();
    this.level = 0;
    this.frames = 0;
    this.stopped = false;
    this.port.onmessage = () => {
      this.stopped = true;
      this.emitClip(this.segments.flush());
      this.port.postMessage({ type: 'flushed' });
    };
  }

  emitClip(clip) {
    if (clip) this.port.postMessage({ type: 'clip', clip }, [clip.buffer]);
  }

  process(inputs) {
    const input = inputs[0]?.[0];
    if (this.stopped || !input) return !this.stopped;
    this.emitClip(this.segments.push(input));
    this.level = Math.max(this.level, this.segments.level);
    this.frames += input.length;
    if (this.frames >= sampleRate / 5) {
      this.port.postMessage({ type: 'level', level: this.level });
      this.frames = 0;
      this.level = 0;
    }
    return true;
  }
}

registerProcessor('speech-capture', SpeechCapture);
