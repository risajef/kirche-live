export const audioSampleRate = 16_000;
export const maxClipSeconds = 8;
export const audioFrameSize = 128;
const pausePadding = audioSampleRate * .16;

export class SpeechSegments {
  constructor({ compactPauses = false } = {}) {
    this.buffer = new Int16Array(audioSampleRate * maxClipSeconds);
    this.compactPauses = compactPauses;
    this.length = 0;
    this.voiced = 0;
    this.quiet = 0;
    this.level = 0;
    this.position = 0;
    this.start = 0;
    this.end = 0;
  }

  push(frame) {
    const frameStart = this.position;
    this.position += frame.length;
    let sum = 0;
    for (const sample of frame) sum += sample * sample;
    this.level = Math.sqrt(sum / frame.length);
    const speaking = this.level >= .006;

    // Files can wait for the next phrase and reuse the same clip across a long pause.
    if (this.compactPauses && !speaking && this.voiced) {
      const remaining = pausePadding - this.quiet;
      if (frame.length > remaining) {
        if (this.length >= audioSampleRate * 6) return this.flush();
        if (!remaining) return;
        frame = frame.subarray(0, remaining);
      }
    }

    const preRoll = audioSampleRate * .2;
    if (!this.voiced && this.length + frame.length > preRoll) {
      const discard = this.length + frame.length - preRoll;
      this.buffer.copyWithin(0, discard, this.length);
      this.length -= discard;
      this.start += discard;
    }

    let clip;
    for (let offset = 0; offset < frame.length; offset++) {
      if (!this.length) this.start = frameStart + offset;
      this.buffer[this.length++] = Math.round(Math.max(-1, Math.min(1, frame[offset])) * 32767);
      if (speaking) {
        this.voiced++;
        this.quiet = 0;
      } else {
        this.quiet++;
      }
      if (this.length === this.buffer.length) clip = this.flush(frameStart + offset + 1);
    }
    if (this.length) this.end = frameStart + frame.length;

    const pause = this.length >= audioSampleRate * 6 ? .2
      : this.voiced >= audioSampleRate * 2 ? .45 : .85;
    if (!this.compactPauses && this.voiced && this.quiet >= audioSampleRate * pause) return this.flush();
    return clip;
  }

  flush(end = this.end) {
    const trim = Math.max(0, this.quiet - pausePadding);
    const clip = this.voiced >= audioSampleRate * .1 ? this.buffer.slice(0, this.length - trim) : undefined;
    this.clipRange = clip ? { start: this.start / audioSampleRate, end: (end - trim) / audioSampleRate } : undefined;
    this.length = 0;
    this.voiced = 0;
    this.quiet = 0;
    return clip;
  }
}
