package org.kirchelive.room;

import java.nio.ByteBuffer;

final class SampleRateConverter {
    private final int inputRate;
    private final int outputRate;
    private int position;
    private int sum;
    private int samplesInGroup;

    SampleRateConverter(int inputRate, int outputRate) {
        this.inputRate = inputRate;
        this.outputRate = outputRate;
    }

    void write(short[] samples, int count, ByteBuffer output) {
        if (inputRate == outputRate) {
            output.asShortBuffer().put(samples, 0, count);
            output.position(count * 2);
            return;
        }

        // Average input samples before downsampling. Keep fractional phase across reads.
        for (int i = 0; i < count; i++) {
            sum += samples[i];
            samplesInGroup++;
            position += outputRate;
            if (position >= inputRate) {
                output.putShort((short) (sum / samplesInGroup));
                position -= inputRate;
                sum = 0;
                samplesInGroup = 0;
            }
        }
    }
}
