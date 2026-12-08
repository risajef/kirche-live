import { audioFrameSize, audioSampleRate, SpeechSegments } from './segments.js';

export class MeetingLiveSegments {
  constructor(submit) {
    this.submit = submit;
    this.detector = new SpeechSegments();
    this.frame = new Float32Array(audioFrameSize);
    this.used = 0;
  }

  push(pcm) {
    for (const sample of new Int16Array(pcm)) {
      this.frame[this.used++] = sample / 32768;
      if (this.used === this.frame.length) {
        this.emit(this.detector.push(this.frame));
        this.used = 0;
      }
    }
  }

  finish() {
    if (this.used) {
      this.emit(this.detector.push(this.frame.subarray(0, this.used)));
      this.used = 0;
    }
    this.emit(this.detector.flush());
  }

  emit(clip) {
    if (!clip) return;
    const offset = Math.round(this.detector.clipRange.start * audioSampleRate) * 2;
    this.submit({ offset, length: clip.byteLength });
  }
}
