package org.kirchelive.room;

import org.junit.Test;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNull;

public class ReleaseUpdateTest {
    private static final String URL = "https://github.com/risajef/kirche-live/releases/download/v0.10.0/kirche-live-android.apk";

    @Test public void offersOnlyNewerStableTrustedApk() throws Exception {
        String release = """
                {"tag_name":"v0.10.0","prerelease":false,"assets":[
                {"name":"kirche-live-android.apk","browser_download_url":"%s"}
                ]}
                """.formatted(URL);
        var update = ReleaseUpdate.parse(release, "0.9.1");
        assertEquals("0.10.0", update.version());
        assertEquals(URL, update.url());
        assertNull(ReleaseUpdate.parse(release, "0.10.0"));
        assertNull(ReleaseUpdate.parse(release, "1.0.0"));
        assertNull(ReleaseUpdate.parse(release.replace("false", "true"), "0.9.1"));
        assertNull(ReleaseUpdate.parse(release.replace("github.com", "example.com"), "0.9.1"));
    }
}
