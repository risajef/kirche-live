package org.kirchelive.room;

import org.json.JSONObject;
import org.junit.Test;

import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;

import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;
import okhttp3.WebSocket;
import okhttp3.WebSocketListener;
import okhttp3.mockwebserver.MockResponse;
import okhttp3.mockwebserver.MockWebServer;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

public class ProviderPresetTest {
    @Test public void azureUsesIndependentSpeechAndTranslatorKeys() throws Exception {
        var settings = new JSONObject().put("profile", "azure")
                .put("azureResource", "https://northeurope.api.cognitive.microsoft.com/")
                .put("azureSpeechKey", "speech-test").put("azureTranslatorKey", "translator-test")
                .put("openaiKey", "openai-test").put("speech", "suisse").put("translator", "deepl");
        var selection = BackendSettings.selection(settings);
        assertEquals("", BackendSettings.validate(selection));
        assertEquals(BackendSettings.SpeechProvider.AZURE, selection.speech().provider());
        assertEquals("MAI-Transcribe-2.5", selection.speech().model());
        assertEquals("speech-test", selection.speech().key());
        assertEquals("speech-test", selection.narration().key());
        assertEquals("https://northeurope.api.cognitive.microsoft.com", selection.narration().azureEndpoint());
        assertEquals(BackendSettings.TranslatorProvider.AZURE, selection.translator().provider());
        assertEquals("translator-test", selection.translator().key());
        assertFalse(BackendSettings.openaiMeeting(settings, false));
        assertEquals("openai-test", BackendSettings.openaiKey(settings));
    }

    @Test public void openaiUsesOneKeyAndWorkingDefaults() throws Exception {
        assertEquals(BackendSettings.Profile.OPENAI, BackendSettings.profile(new JSONObject()));
        var settings = new JSONObject().put("profile", "openai").put("openaiKey", "test-key");
        var selection = BackendSettings.selection(settings);
        assertEquals("", BackendSettings.validate(selection));
        assertEquals(BackendSettings.SpeechProvider.OPENAI, selection.speech().provider());
        assertEquals("gpt-transcribe", selection.speech().model());
        assertEquals("gpt-6-luna", selection.translator().endpoint().model());
        assertEquals("gpt-6-luna", BackendSettings.meetingDraft(settings).endpoint().model());
        assertEquals("gpt-realtime-2.1-mini", selection.narration().model());
        assertEquals("marin", selection.narration().voice());
        assertEquals("test-key", selection.speech().endpoint().key());
        assertEquals("test-key", selection.translator().endpoint().key());
        assertEquals("test-key", BackendSettings.meetingDraft(settings).endpoint().key());
        assertEquals("test-key", selection.narration().key());
        assertTrue(BackendSettings.openaiMeeting(settings, true));
    }

    @Test public void legacySettingsAndOverridesRemainIndependent() throws Exception {
        var settings = new JSONObject().put("speech", "suisse").put("suisseKey", "suisse-test")
                .put("translator", "llm").put("llmKey", "legacy-openai").put("llmModel", "legacy-model");
        assertEquals(BackendSettings.Profile.CUSTOM, BackendSettings.profile(settings));
        assertEquals("suisse-test", BackendSettings.selection(settings).speech().key());
        assertEquals("legacy-model", BackendSettings.selection(settings).translator().model());
        assertNull(BackendSettings.selection(settings).narration());
        assertEquals("legacy-openai", BackendSettings.openaiKey(settings));
        settings.put("profile", "openai").put("openaiKey", "new-key").put("openaiText", "override-model")
                .put("openaiAzureDiarization", true);
        assertEquals("override-model", BackendSettings.selection(settings).translator().model());
        assertEquals("override-model", BackendSettings.meetingDraft(settings).model());
        settings.put("openaiDraft", "draft-model");
        assertEquals("draft-model", BackendSettings.meetingDraft(settings).model());
        assertTrue(BackendSettings.openaiMeeting(settings, false));
        assertFalse(BackendSettings.openaiMeeting(settings, true));
        settings.put("profile", "custom");
        assertEquals("legacy-model", BackendSettings.selection(settings).translator().model());
    }

    @Test public void realtimeNarrationUsesConfiguredModelAndReturnsWav() throws Exception {
        try (var mock = new MockWebServer()) {
            var sent = new AtomicReference<String>();
            mock.enqueue(new MockResponse().withWebSocketUpgrade(new WebSocketListener() {
                @Override public void onOpen(WebSocket socket, Response response) {
                    socket.send("{\"type\":\"session.created\"}");
                }

                @Override public void onMessage(WebSocket socket, String text) {
                    sent.set(text);
                    socket.send("{\"type\":\"response.output_audio.delta\",\"delta\":\"AQACAA==\"}");
                    socket.send("{\"type\":\"response.done\",\"response\":{\"status\":\"completed\"}}");
                }
            }));
            var config = new BackendSettings.Narration("test-key", "gpt-realtime-2.1-mini", "marin");
            byte[] audio = OpenAINarration.speak(new OkHttpClient(), mock.url("/realtime"), config, "Bonjour.", "fr");
            var request = mock.takeRequest(5, TimeUnit.SECONDS);
            assertEquals("/realtime?model=gpt-realtime-2.1-mini", request.getPath());
            assertEquals("Bearer test-key", request.getHeader("Authorization"));
            var body = new JSONObject(sent.get()).getJSONObject("response");
            assertEquals("marin", body.getJSONObject("audio").getJSONObject("output").getString("voice"));
            assertEquals("Bonjour.", body.getJSONArray("input").getJSONObject(0)
                    .getJSONArray("content").getJSONObject(0).getString("text"));
            assertEquals("RIFF", new String(audio, 0, 4, StandardCharsets.US_ASCII));
            assertArrayEquals(new byte[]{1, 0, 2, 0}, java.util.Arrays.copyOfRange(audio, 44, audio.length));
        }
    }

    @Test public void audienceCanOnlyPlayExistingCaptionsAndSharesCachedAudio() throws Exception {
        AtomicInteger calls = new AtomicInteger();
        RoomServer server = new RoomServer(null, "127.0.0.1", Map.of("fr", "Français"), (text, lang) -> {
            calls.incrementAndGet();
            assertEquals("Bonjour.", text);
            assertEquals("fr", lang);
            return new byte[]{1, 2, 3, 4};
        });
        server.start(5_000, true);
        try {
            var client = new OkHttpClient();
            try (var state = client.newCall(new Request.Builder().url(server.joinUrl() + "state").build()).execute()) {
                assertTrue(new JSONObject(state.body().string()).getBoolean("serverSpeech"));
            }
            server.publish("Grüezi.", Map.of("fr", "Bonjour."));
            for (var path : new String[]{"speech/2/fr", "speech/1/en"}) {
                try (var denied = client.newCall(new Request.Builder().url(server.joinUrl() + path).build()).execute()) {
                    assertEquals(404, denied.code());
                }
            }
            for (int i = 0; i < 2; i++) {
                try (var wav = client.newCall(new Request.Builder().url(server.joinUrl() + "speech/1/fr").build()).execute()) {
                    assertEquals(200, wav.code());
                    assertArrayEquals(new byte[]{1, 2, 3, 4}, wav.body().bytes());
                }
            }
            assertEquals(1, calls.get());
        } finally {
            server.stop();
        }
    }

    @Test public void openaiTranscriptionSendsTheSamePresetKeyAndModel() throws Exception {
        try (var mock = new MockWebServer()) {
            mock.enqueue(new MockResponse().setBody("{\"text\":\"Grüezi.\"}"));
            var endpoint = new BackendSettings.Endpoint(mock.url("/v1").toString(), "gpt-transcribe", "test-key", false);
            var config = new BackendSettings.Speech(BackendSettings.SpeechProvider.OPENAI, "test-key", "gpt-transcribe", "", "", endpoint);
            var online = new OnlineServices();
            var result = new AtomicReference<String>();
            var done = new CountDownLatch(1);
            online.transcribe(config, new byte[]{1, 2}, (text, issue) -> {
                result.set(text);
                done.countDown();
            });
            assertTrue(done.await(5, TimeUnit.SECONDS));
            assertEquals("Grüezi.", result.get());
            var request = mock.takeRequest(5, TimeUnit.SECONDS);
            assertEquals("/v1/audio/transcriptions", request.getPath());
            assertEquals("Bearer test-key", request.getHeader("Authorization"));
            assertTrue(request.getBody().readUtf8().contains("gpt-transcribe"));
        }
    }
}
