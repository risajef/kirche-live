class SpeechCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buffer = new Int16Array(sampleRate * 5);
    this.length = 0;
    this.hasSpeech = false;
    this.level = 0;
    this.frames = 0;
    this.stopped = false;
    this.port.onmessage = () => {
      this.stopped = true;
      this.emitClip();
      this.port.postMessage({ type: 'flushed' });
    };
  }

  emitClip() {
    if (this.length >= sampleRate / 10 && this.hasSpeech) {
      const clip = this.buffer.slice(0, this.length);
      this.port.postMessage({ type: 'clip', clip }, [clip.buffer]);
    }
    this.length = 0;
    this.hasSpeech = false;
  }

  process(inputs) {
    const input = inputs[0]?.[0];
    if (this.stopped || !input) return !this.stopped;
    let sum = 0;
    for (const sample of input) sum += sample * sample;
    const rms = Math.sqrt(sum / input.length);
    this.level = Math.max(this.level, rms);
    this.frames += input.length;
    for (const sample of input) {
      this.hasSpeech ||= rms >= .006;
      this.buffer[this.length++] = Math.round(Math.max(-1, Math.min(1, sample)) * 32767);
      if (this.length === this.buffer.length) this.emitClip();
    }
    if (this.frames >= sampleRate / 5) {
      this.port.postMessage({ type: 'level', level: this.level });
      this.frames = 0;
      this.level = 0;
    }
    return true;
  }
}

registerProcessor('speech-capture', SpeechCapture);
