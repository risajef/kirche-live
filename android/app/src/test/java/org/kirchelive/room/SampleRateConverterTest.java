package org.kirchelive.room;

import org.junit.Test;

import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.util.Arrays;

import static org.junit.Assert.assertEquals;

public class SampleRateConverterTest {
    @Test public void preservesMonoPcmAtTheProtocolSampleRate() {
        var converter = new SampleRateConverter(16_000, 16_000);
        var output = ByteBuffer.allocate(6).order(ByteOrder.LITTLE_ENDIAN);
        converter.write(new short[]{120, -230, 350}, 3, output);
        assertEquals(6, output.position());
        assertEquals(120, output.getShort(0));
        assertEquals(-230, output.getShort(2));
        assertEquals(350, output.getShort(4));
    }

    @Test public void resamplesFallbackRatesAcrossIrregularAndroidReads() {
        for (int rate : new int[]{44_100, 48_000}) {
            var converter = new SampleRateConverter(rate, 16_000);
            var output = ByteBuffer.allocate(32_000).order(ByteOrder.LITTLE_ENDIAN);
            short[] source = new short[137];
            Arrays.fill(source, (short) 1234);
            for (int received = 0; received < rate;) {
                int count = Math.min(rate - received, source.length);
                converter.write(source, count, output);
                received += count;
            }
            assertEquals(32_000, output.position());
            output.flip();
            for (int i = 0; i < 16_000; i++) assertEquals(1234, output.getShort());
        }
    }
}
