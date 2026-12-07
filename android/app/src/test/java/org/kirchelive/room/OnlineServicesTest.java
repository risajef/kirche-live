package org.kirchelive.room;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.util.Arrays;
import java.util.LinkedHashSet;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;

import okhttp3.OkHttpClient;
import okhttp3.Response;
import okhttp3.WebSocket;
import okhttp3.WebSocketListener;
import okhttp3.mockwebserver.MockResponse;
import okhttp3.mockwebserver.MockWebServer;
import okhttp3.mockwebserver.RecordedRequest;
import okio.ByteString;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

public class OnlineServicesTest {
    @Test
    public void speechConfiguresSwissGermanAndEmitsOnlyFinalText() throws Exception {
        try (MockWebServer server = new MockWebServer()) {
            var config = new CompletableFuture<String>();
            var audio = new CompletableFuture<ByteString>();
            var ready = new CompletableFuture<Void>();
            var result = new CompletableFuture<String>();
            server.enqueue(new MockResponse().withWebSocketUpgrade(new WebSocketListener() {
                @Override public void onMessage(WebSocket socket, String message) {
                    config.complete(message);
                    socket.send("{\"type\":\"session.ready\"}");
                    socket.send("{\"type\":\"transcript.partial\",\"text\":\"Teil\"}");
                }

                @Override public void onMessage(WebSocket socket, ByteString bytes) {
                    audio.complete(bytes);
                    socket.send("{\"type\":\"transcript.final\",\"text\":\" Guten Morgen. \"}");
                }
            }));
            var services = new OnlineServices(new OkHttpClient(), server.url("/stt/stream"), server.url("/translate"));
            WebSocket socket = services.speech("fake-speech-key", new OnlineServices.SpeechEvents() {
                @Override public void ready() { ready.complete(null); }
                @Override public void transcript(String text) { result.complete(text); }
                @Override public void failed(String issue) { result.completeExceptionally(new AssertionError(issue)); }
            });
            try {
                JSONObject settings = new JSONObject(config.get(5, TimeUnit.SECONDS));
                assertEquals("config", settings.getString("type"));
                assertEquals("de-CH", settings.getString("lang"));
                assertTrue(settings.getBoolean("finalize_on_pause"));
                RecordedRequest request = server.takeRequest(5, TimeUnit.SECONDS);
                assertNotNull(request);
                assertEquals("/stt/stream", request.getPath());
                assertEquals("fake-speech-key", request.getHeader("X-API-Key"));

                ready.get(5, TimeUnit.SECONDS);
                ByteString frame = ByteString.of((byte) 1, (byte) 2);
                assertTrue(socket.send(frame));
                assertEquals(frame, audio.get(5, TimeUnit.SECONDS));
                assertEquals("Guten Morgen.", result.get(5, TimeUnit.SECONDS));
            } finally {
                socket.cancel();
            }
        }
    }

    @Test
    public void translatesGermanTranscriptIntoTheThreeSelectedLanguagesInOneCall() throws Exception {
        try (MockWebServer server = new MockWebServer()) {
            server.enqueue(new MockResponse().setBody("""
                    [{"translations":[{"to":"fr","text":"Bonjour"},{"to":"uk","text":"Доброго ранку"},{"to":"en","text":"Good morning"}]}]
                    """));
            var services = new OnlineServices(new OkHttpClient(), server.url("/stt/stream"), server.url("/translate"));
            var result = new CompletableFuture<Map<String, String>>();
            var languages = new LinkedHashSet<>(Arrays.asList("fr", "uk", "en"));
            services.translateAzure("fake-translation-key", "westeurope", "", "Guten Morgen.", languages,
                    (translated, issue) -> {
                        if (issue.isEmpty()) result.complete(translated);
                        else result.completeExceptionally(new AssertionError(issue));
                    });
            assertEquals(Map.of("fr", "Bonjour", "uk", "Доброго ранку", "en", "Good morning"), result.get(5, TimeUnit.SECONDS));

            RecordedRequest request = server.takeRequest(5, TimeUnit.SECONDS);
            assertNotNull(request);
            assertEquals("POST", request.getMethod());
            assertEquals("/translate?api-version=3.0&from=de&to=fr&to=uk&to=en", request.getPath());
            assertEquals("fake-translation-key", request.getHeader("Ocp-Apim-Subscription-Key"));
            assertEquals("westeurope", request.getHeader("Ocp-Apim-Subscription-Region"));
            assertEquals("Guten Morgen.", new JSONArray(request.getBody().readUtf8()).getJSONObject(0).getString("Text"));
        }
    }

    @Test
    public void sendsBufferedWavToTheSelectedMaiModel() throws Exception {
        try (MockWebServer server = new MockWebServer()) {
            server.enqueue(new MockResponse().setBody("""
                    {"combinedPhrases":[{"text":" Guten Morgen. "}]}
                    """));
            var services = new OnlineServices(new OkHttpClient(), server.url("/stt/stream"), server.url("/translate"),
                    server.url("/speechtotext/transcriptions:transcribe"), server.url("/deepl"));
            WaveClips clips = new WaveClips();
            byte[] frame = new byte[3200];
            for (int i = 0; i < 50; i++) assertNull(clips.add(frame, frame.length));
            Arrays.fill(frame, (byte) 5);
            for (int i = 0; i < 49; i++) assertNull(clips.add(frame, frame.length));
            byte[] audio = clips.add(frame, frame.length);
            assertNotNull(audio);
            assertEquals(160_044, audio.length);
            assertEquals("RIFF", new String(audio, 0, 4, java.nio.charset.StandardCharsets.US_ASCII));
            var result = new CompletableFuture<String>();
            var speech = new BackendSettings.Speech(BackendSettings.SpeechProvider.AZURE, "fake-azure-speech-key", "MAI-Transcribe-2.5", "kirche", "de", null);
            services.transcribeMai(speech, audio, (text, issue) -> {
                if (issue.isEmpty()) result.complete(text);
                else result.completeExceptionally(new AssertionError(issue));
            });
            assertEquals("Guten Morgen.", result.get(5, TimeUnit.SECONDS));
            RecordedRequest request = server.takeRequest(5, TimeUnit.SECONDS);
            assertNotNull(request);
            assertEquals("/speechtotext/transcriptions:transcribe?api-version=2025-10-15", request.getPath());
            assertEquals("fake-azure-speech-key", request.getHeader("Ocp-Apim-Subscription-Key"));
            String multipart = request.getBody().readUtf8();
            assertTrue(multipart.contains("{\"enhancedMode\":{\"enabled\":true,\"model\":\"MAI-Transcribe-2.5\"},\"locales\":[\"de\"]}"));
            assertTrue(multipart.contains("filename=\"clip.wav\""));
        }
    }

    @Test
    public void deepLUsesTheSelectedModelAndLanguage() throws Exception {
        try (MockWebServer server = new MockWebServer()) {
            server.enqueue(new MockResponse().setBody("{\"translations\":[{\"text\":\"Bonjour\"}]}"));
            var services = new OnlineServices(new OkHttpClient(), server.url("/stt/stream"), server.url("/translate"),
                    server.url("/mai"), server.url("/v2/translate"));
            var config = new BackendSettings.Translator(BackendSettings.TranslatorProvider.DEEPL, "fake-deepl-key", "", "", true, "prefer_quality_optimized", null);
            var result = new CompletableFuture<Map<String, String>>();
            services.translate(config, "Guten Morgen.", "", java.util.Collections.singleton("fr"), (translations, issue) -> {
                if (issue.isEmpty()) result.complete(translations);
                else result.completeExceptionally(new AssertionError(issue));
            });
            assertEquals(Map.of("fr", "Bonjour"), result.get(5, TimeUnit.SECONDS));
            RecordedRequest request = server.takeRequest(5, TimeUnit.SECONDS);
            assertNotNull(request);
            assertEquals("DeepL-Auth-Key fake-deepl-key", request.getHeader("Authorization"));
            JSONObject body = new JSONObject(request.getBody().readUtf8());
            assertEquals("prefer_quality_optimized", body.getString("model_type"));
            assertEquals("FR", body.getString("target_lang"));
        }
    }

    @Test
    public void switchingProvidersUsesTheirOwnKeysAndModel() throws Exception {
        JSONObject settings = new JSONObject()
                .put("suisseKey", "key-suisse").put("azureSpeechKey", "key-mai")
                .put("azureResource", "kirche-speech").put("azureTranslatorKey", "key-azure-translator")
                .put("deepLKey", "key-deepl").put("deepLPro", true).put("deepLModel", "quality_optimized");
        var defaults = BackendSettings.selection(settings);
        assertEquals("key-suisse", defaults.speech().key());
        assertEquals("key-azure-translator", defaults.translator().key());
        var changed = BackendSettings.selection(settings.put("speech", "azure").put("translator", "deepl"));
        assertEquals("key-mai", changed.speech().key());
        assertEquals("MAI-Transcribe-2.5", changed.speech().model());
        assertEquals("key-deepl", changed.translator().key());
        assertEquals("quality_optimized", changed.translator().model());
        assertEquals("", BackendSettings.validate(changed));
    }
}
