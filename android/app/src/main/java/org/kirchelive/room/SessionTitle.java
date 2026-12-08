package org.kirchelive.room;

import java.time.Instant;
import java.time.ZoneId;
import java.time.format.DateTimeFormatter;
import java.util.Locale;

final class SessionTitle {
    private static final DateTimeFormatter TIMESTAMP = DateTimeFormatter.ofPattern("uuuu-MM-dd-HH-mm-ss", Locale.ROOT);

    static String resolve(String prefix, String title, long created) {
        String name = title.trim();
        if (!name.isEmpty()) return name.substring(0, Math.min(name.length(), 120));
        return prefix + "-" + TIMESTAMP.format(Instant.ofEpochMilli(created).atZone(ZoneId.systemDefault()));
    }
}
