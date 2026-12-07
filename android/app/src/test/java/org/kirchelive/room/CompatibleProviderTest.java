package org.kirchelive.room;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertTrue;

import java.util.Map;
import java.util.Set;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;

import okhttp3.OkHttpClient;
import okhttp3.mockwebserver.MockResponse;
import okhttp3.mockwebserver.MockWebServer;
import okhttp3.mockwebserver.RecordedRequest;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

public class CompatibleProviderTest {
    @Test
    public void translatingUsesTheConfiguredModelAndOnlyReturnsRequestedLanguages() throws Exception {
        try (MockWebServer server = new MockWebServer()) {
            JSONObject returned = new JSONObject().put("translations",
                    new JSONObject().put("fr", "Elle a répondu.").put("uk", "Вона відповіла.").put("en", 99));
            server.enqueue(new MockResponse().setBody(new JSONObject().put("choices",
                    new JSONArray().put(new JSONObject().put("message",
                            new JSONObject().put("content", returned.toString())))).toString()));
            var online = new OnlineServices(new OkHttpClient(), server.url("/stream"), server.url("/translate"));
            var endpoint = new BackendSettings.Endpoint(server.url("/openai/v1/").toString(), "translator-test", "fake-key", true);
            var config = new BackendSettings.Translator(BackendSettings.TranslatorProvider.LLM, endpoint.key(),
                    "", "", false, endpoint.model(), endpoint);
            var result = new CompletableFuture<Map<String, String>>();
            online.translate(config, "Sie hat geantwortet.", "Maria hörte zu.", Set.of("fr", "en"), (translations, issue) -> {
                if (issue.isEmpty()) result.completeExceptionally(new AssertionError("Expected partial output"));
                else result.complete(translations);
            });
            assertEquals(Map.of("fr", "Elle a répondu."), result.get(5, TimeUnit.SECONDS));

            RecordedRequest request = server.takeRequest(5, TimeUnit.SECONDS);
            assertNotNull(request);
            assertEquals("/openai/v1/chat/completions", request.getPath());
            assertEquals("fake-key", request.getHeader("api-key"));
            JSONObject body = new JSONObject(request.getBody().readUtf8());
            assertEquals("translator-test", body.getString("model"));
            JSONObject input = new JSONObject(body.getJSONArray("messages").getJSONObject(1).getString("content"));
            assertEquals("Maria hörte zu.", input.getString("previous_context"));
            assertEquals("Sie hat geantwortet.", input.getString("text"));
        }
    }

    @Test
    public void speechUsesTheConfiguredUrlAndModelAndCanOmitLanguage() throws Exception {
        try (MockWebServer server = new MockWebServer()) {
            server.enqueue(new MockResponse().setBody("{\"text\":\"Grüezi\"}"));
            var online = new OnlineServices(new OkHttpClient(), server.url("/stream"), server.url("/translate"));
            var endpoint = new BackendSettings.Endpoint(server.url("/v1").toString(), "whisper-test", "other-key", false);
            var speech = new BackendSettings.Speech(BackendSettings.SpeechProvider.COMPATIBLE,
                    endpoint.key(), endpoint.model(), "", "", endpoint);
            var result = new CompletableFuture<String>();
            online.transcribe(speech, new byte[]{82, 73, 70, 70}, (text, error) -> {
                if (error.isEmpty()) result.complete(text);
                else result.completeExceptionally(new AssertionError(error));
            });
            assertEquals("Grüezi", result.get(5, TimeUnit.SECONDS));

            RecordedRequest request = server.takeRequest(5, TimeUnit.SECONDS);
            assertNotNull(request);
            assertEquals("/v1/audio/transcriptions", request.getPath());
            assertEquals("Bearer other-key", request.getHeader("Authorization"));
            String body = request.getBody().readUtf8();
            assertTrue(body.contains("whisper-test"));
            assertTrue(body.contains("filename=\"clip.wav\""));
            assertFalse(body.contains("name=\"language\""));
        }
    }

    @Test
    public void contextIsBoundedAndDoesNotIncludeTheNewSegment() {
        TranslationContext context = new TranslationContext();
        assertEquals("", context.remember("Maria hörte zu."));
        assertEquals("Maria hörte zu.", context.remember("Sie hat geantwortet."));
        context.remember("x".repeat(1400));
        assertEquals("x".repeat(1200), context.remember("Neuer Satz."));
    }
}
