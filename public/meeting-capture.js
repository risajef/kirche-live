class MeetingCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buffer = new Int16Array(8192);
    this.length = 0;
    this.port.onmessage = () => {
      this.stopped = true;
      this.emit();
      this.port.postMessage({ done: true });
    };
  }

  emit() {
    if (!this.length) return;
    const pcm = this.buffer.slice(0, this.length).buffer;
    this.port.postMessage({ pcm }, [pcm]);
    this.length = 0;
  }

  process(inputs) {
    if (this.stopped) return false;
    const channel = inputs[0]?.[0];
    if (!channel) return true;
    for (const sample of channel) {
      this.buffer[this.length++] = Math.max(-1, Math.min(1, sample)) * 32767;
      if (this.length === this.buffer.length) this.emit();
    }
    return true;
  }
}

registerProcessor('meeting-capture', MeetingCapture);
