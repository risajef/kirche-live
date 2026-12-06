package org.kirchelive.room;

import android.annotation.SuppressLint;
import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.MediaRecorder;

import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.function.Consumer;

import okhttp3.WebSocket;
import okio.ByteString;

final class OnlineMicrophone {
    private static final int SAMPLE_RATE = 16_000;
    private static final int FRAME_BYTES = SAMPLE_RATE * 2 / 10;
    private static final long MAX_QUEUED_BYTES = SAMPLE_RATE * 2 * 4L;
    private volatile boolean recording = true;

    @SuppressLint("MissingPermission")
    OnlineMicrophone(WebSocket socket, Consumer<String> failed) throws IOException {
        int minBuffer = AudioRecord.getMinBufferSize(SAMPLE_RATE, AudioFormat.CHANNEL_IN_MONO,
                AudioFormat.ENCODING_PCM_16BIT);
        if (minBuffer <= 0) throw new IOException("Audioformat wird nicht unterstützt");
        AudioRecord microphone = new AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION, SAMPLE_RATE,
                AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, Math.max(minBuffer, FRAME_BYTES * 2));
        if (microphone.getState() != AudioRecord.STATE_INITIALIZED) {
            microphone.release();
            throw new IOException("Mikrofon nicht initialisiert");
        }
        new Thread(() -> capture(microphone, socket, failed), "kirche-live-microphone").start();
    }

    private void capture(AudioRecord microphone, WebSocket socket, Consumer<String> failed) {
        try {
            if (!recording) return;
            microphone.startRecording();
            short[] samples = new short[FRAME_BYTES / 2];
            byte[] pcm = new byte[FRAME_BYTES];
            var frame = ByteBuffer.wrap(pcm).order(ByteOrder.LITTLE_ENDIAN).asShortBuffer();
            while (recording) {
                int count = microphone.read(samples, 0, samples.length, AudioRecord.READ_BLOCKING);
                if (!recording) return;
                if (count <= 0) {
                    failed.accept("Die Mikrofonaufnahme wurde unterbrochen.");
                    return;
                }
                frame.clear();
                frame.put(samples, 0, count);
                if (socket.queueSize() > MAX_QUEUED_BYTES || !socket.send(ByteString.of(pcm, 0, count * 2))) {
                    failed.accept("Die Internetverbindung ist für Live-Audio unterbrochen oder zu langsam.");
                    return;
                }
            }
        } catch (RuntimeException error) {
            if (recording) failed.accept("Das Mikrofon konnte nicht geöffnet werden.");
        } finally {
            try {
                if (microphone.getRecordingState() == AudioRecord.RECORDSTATE_RECORDING) microphone.stop();
            } finally {
                microphone.release();
            }
        }
    }

    void stop() {
        recording = false;
    }
}
