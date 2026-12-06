package org.kirchelive.room;

import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;

final class WaveClips {
    static final int SAMPLE_RATE = 16_000;
    private static final int HEADER_BYTES = 44;
    private final byte[] pcm = new byte[SAMPLE_RATE * 2 * 5];
    private int count;
    private boolean audible;

    byte[] add(byte[] frame, int size) {
        byte[] clip = null;
        for (int offset = 0; offset < size;) {
            int bytes = Math.min(size - offset, pcm.length - count);
            System.arraycopy(frame, offset, pcm, count, bytes);
            audible |= audible(frame, offset, bytes);
            count += bytes;
            offset += bytes;
            if (count == pcm.length) {
                if (audible) clip = wav();
                count = 0;
                audible = false;
            }
        }
        return clip;
    }

    private static boolean audible(byte[] frame, int start, int bytes) {
        long energy = 0;
        for (int i = start; i < start + bytes; i += 2) {
            short sample = (short) ((frame[i] & 0xff) | (frame[i + 1] << 8));
            energy += (long) sample * sample;
        }
        return energy >= (long) (bytes / 2) * 196 * 196;
    }

    private byte[] wav() {
        return ByteBuffer.allocate(HEADER_BYTES + pcm.length).order(ByteOrder.LITTLE_ENDIAN)
                .put("RIFF".getBytes(StandardCharsets.US_ASCII)).putInt(36 + pcm.length)
                .put("WAVEfmt ".getBytes(StandardCharsets.US_ASCII)).putInt(16)
                .putShort((short) 1).putShort((short) 1)
                .putInt(SAMPLE_RATE).putInt(SAMPLE_RATE * 2)
                .putShort((short) 2).putShort((short) 16)
                .put("data".getBytes(StandardCharsets.US_ASCII)).putInt(pcm.length)
                .put(pcm).array();
    }
}
