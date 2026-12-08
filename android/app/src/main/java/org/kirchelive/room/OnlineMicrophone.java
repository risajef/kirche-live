package org.kirchelive.room;

import android.annotation.SuppressLint;
import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.MediaRecorder;

import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.function.Consumer;

final class OnlineMicrophone {
    private static final int SAMPLE_RATE = WaveClips.SAMPLE_RATE;
    private static final int[] SAMPLE_RATES = { SAMPLE_RATE, 48_000, 44_100 };
    private static final int CHANNEL = AudioFormat.CHANNEL_IN_MONO;
    private static final int ENCODING = AudioFormat.ENCODING_PCM_16BIT;

    private volatile boolean recording = true;
    private AudioRecord active;

    interface FrameSink {
        boolean send(byte[] pcm, int bytes);
    }

    private record Input(AudioRecord record, int rate) {}

    OnlineMicrophone(FrameSink sink, Consumer<String> failed) {
        this(false, sink, () -> {}, failed, () -> {});
    }

    OnlineMicrophone(boolean preferDeviceMic, FrameSink sink, Runnable started, Consumer<String> failed, Runnable stopped) {
        new Thread(() -> capture(preferDeviceMic, sink, started, failed, stopped), "kirche-live-microphone").start();
    }

    @SuppressLint("MissingPermission")
    private Input open(boolean preferDeviceMic) {
        int mic = MediaRecorder.AudioSource.MIC;
        int recognition = MediaRecorder.AudioSource.VOICE_RECOGNITION;
        int[] sources = preferDeviceMic ? new int[]{mic, recognition} : new int[]{recognition, mic};
        for (int rate : SAMPLE_RATES) {
            int minBuffer = AudioRecord.getMinBufferSize(rate, CHANNEL, ENCODING);
            if (minBuffer <= 0) continue;
            for (int source : sources) {
                if (!recording) return null;
                AudioRecord candidate = null;
                try {
                    candidate = new AudioRecord(source, rate, CHANNEL, ENCODING, Math.max(minBuffer, rate * 2 / 5));
                    if (candidate.getState() != AudioRecord.STATE_INITIALIZED) continue;
                    candidate.startRecording();
                    if (candidate.getRecordingState() != AudioRecord.RECORDSTATE_RECORDING) continue;
                    synchronized (this) {
                        if (!recording) return null;
                        active = candidate;
                        candidate = null;
                        return new Input(active, rate);
                    }
                } catch (IllegalStateException | IllegalArgumentException ignored) {
                    // Try a different input mode or sample rate on this device.
                } finally {
                    if (candidate != null) release(candidate);
                }
            }
        }
        return null;
    }

    private void capture(boolean preferDeviceMic, FrameSink sink, Runnable started, Consumer<String> failed, Runnable stopped) {
        try {
            Input input = open(preferDeviceMic);
            if (input == null) {
                if (recording) failed.accept("Android konnte das Mikrofon nicht öffnen. Prüfe, ob eine andere App oder ein Anruf das Mikrofon nutzt.");
                return;
            }
            started.run();
            short[] samples = new short[input.rate() / 10];
            byte[] pcm = new byte[(SAMPLE_RATE / 10 + 1) * 2];
            var frame = ByteBuffer.wrap(pcm).order(ByteOrder.LITTLE_ENDIAN);
            var converter = new SampleRateConverter(input.rate(), SAMPLE_RATE);
            while (recording) {
                int count = input.record().read(samples, 0, samples.length, AudioRecord.READ_BLOCKING);
                if (!recording) return;
                if (count <= 0) {
                    failed.accept("Die Mikrofonaufnahme wurde unterbrochen.");
                    return;
                }
                frame.clear();
                converter.write(samples, count, frame);
                if (frame.position() > 0 && !sink.send(pcm, frame.position())) {
                    failed.accept("Der Audioabschnitt konnte nicht weitergeleitet werden.");
                    return;
                }
            }
        } catch (SecurityException error) {
            if (recording) failed.accept("Erlaube Kirche Live den Mikrofonzugriff in den Android-Einstellungen.");
        } catch (RuntimeException error) {
            if (recording) failed.accept("Das Mikrofon konnte nicht geöffnet werden.");
        } finally {
            synchronized (this) {
                if (active != null) {
                    release(active);
                    active = null;
                }
            }
            stopped.run();
        }
    }

    private static void stopInput(AudioRecord microphone) {
        try {
            if (microphone.getRecordingState() == AudioRecord.RECORDSTATE_RECORDING) microphone.stop();
        } catch (IllegalStateException ignored) {}
    }

    private static void release(AudioRecord microphone) {
        stopInput(microphone);
        microphone.release();
    }

    synchronized void stop() {
        recording = false;
        if (active != null) stopInput(active);
    }
}
