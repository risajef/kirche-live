package org.kirchelive.room;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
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
            services.translate("fake-translation-key", "westeurope", "Guten Morgen.", languages,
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
}
