package org.kirchelive.room;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.nio.file.Files;
import java.util.concurrent.TimeUnit;

import okhttp3.MediaType;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.RequestBody;
import okhttp3.Response;
import okhttp3.mockwebserver.MockResponse;
import okhttp3.mockwebserver.MockWebServer;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

public class MeetingServerTest {
    @Rule public TemporaryFolder temporary = new TemporaryFolder();

    @Test public void privateLocalEndpointStoresAudioWithoutACloudCall() throws Exception {
        var directory = temporary.newFolder().toPath();
        MeetingServer server = new MeetingServer(null, directory, null, null);
        server.start(5_000, true);
        try {
            var client = new OkHttpClient();
            var endpoint = server.origin() + "/api/meetings";
            try (Response denied = client.newCall(new Request.Builder().url(endpoint).build()).execute()) {
                assertEquals(401, denied.code());
            }
            String token = server.url().split("#")[1];
            byte[] recording = new byte[40_000];
            recording[39_999] = 37;
            String id;
            try (Response created = client.newCall(new Request.Builder().url(endpoint + "?title=Teamsitzung%20B%C3%BClach")
                    .header("Authorization", "Bearer " + token)
                    .post(RequestBody.create(recording, MediaType.get("audio/wav"))).build()).execute()) {
                assertEquals(201, created.code());
                JSONObject meeting = new JSONObject(created.body().string());
                assertEquals("Teamsitzung Bülach", meeting.getString("title"));
                id = meeting.getString("id");
            }
            assertArrayEquals(recording, Files.readAllBytes(directory.resolve(id).resolve("audio.wav")));
            try (Response guest = client.newCall(new Request.Builder().url(server.origin() + "/listen").build()).execute()) {
                assertEquals(404, guest.code());
            }
            try (Response audio = client.newCall(new Request.Builder().url(endpoint + "/" + id + "/audio")
                    .header("Authorization", "Bearer " + token).build()).execute()) {
                assertEquals(200, audio.code());
                assertArrayEquals(recording, audio.body().bytes());
            }
        } finally {
            server.stop();
        }
    }

    @Test public void incrementalAudioSupportsIdempotentChunksAndRangedPlayback() throws Exception {
        var directory = temporary.newFolder().toPath();
        MeetingServer server = new MeetingServer(null, directory, null, null);
        server.start(5_000, true);
        try {
            var client = new OkHttpClient();
            var endpoint = server.origin() + "/api/meetings";
            String token = "Bearer " + server.url().split("#")[1];
            var empty = RequestBody.create(new byte[0], null);
            String id;
            try (Response created = client.newCall(new Request.Builder().url(endpoint + "/capture?mode=live")
                    .header("Authorization", token).post(empty).build()).execute()) {
                assertEquals(201, created.code());
                JSONObject meeting = new JSONObject(created.body().string());
                assertTrue(meeting.getString("title").matches("Sitzung-\\d{4}(?:-\\d{2}){5}"));
                id = meeting.getString("id");
            }
            byte[] chunk = { 1, 2, 3, 4 };
            for (int retry = 0; retry <= 1; retry++) {
                try (Response appended = client.newCall(new Request.Builder().url(endpoint + "/" + id + "/chunk?offset=0")
                        .header("Authorization", token).post(RequestBody.create(chunk, null)).build()).execute()) {
                    assertEquals(200, appended.code());
                    assertEquals(chunk.length, new JSONObject(appended.body().string()).getInt("offset"));
                }
            }
            String url;
            try (Response ticket = client.newCall(new Request.Builder().url(endpoint + "/" + id + "/playback")
                    .header("Authorization", token).post(empty).build()).execute()) {
                assertEquals(200, ticket.code());
                url = new JSONObject(ticket.body().string()).getString("url");
            }
            try (Response fetched = client.newCall(new Request.Builder().url(server.origin() + url)
                    .header("Range", "bytes=44-47").build()).execute()) {
                assertEquals(206, fetched.code());
                assertArrayEquals(chunk, fetched.body().bytes());
            }
        } finally {
            server.stop();
        }
    }

    @Test public void maiReturnsTimestampedSpeakers() throws Exception {
        try (var azure = new MockWebServer()) {
            azure.enqueue(new MockResponse().setBody("""
                    {"phrases":[
                    {"text":"Weiter.","speaker":2,"offsetMilliseconds":3000},
                    {"text":"Hallo.","speaker":1,"offsetMilliseconds":0}
                    ]}
                    """));
            var services = new OnlineServices(new OkHttpClient(), azure.url("/stream"), azure.url("/translate"), azure.url("/mai"), null);
            var file = temporary.newFile("meeting.wav");
            Files.write(file.toPath(), new byte[]{1, 2, 3, 4});
            JSONArray turns = services.diarizeMai("test", "speech-key", file, "audio/wav");
            assertEquals("Sprecher 1", turns.getJSONObject(0).getString("speaker"));
            assertEquals(3000, turns.getJSONObject(1).getInt("start"));
            var request = azure.takeRequest(5, TimeUnit.SECONDS);
            assertEquals("speech-key", request.getHeader("Ocp-Apim-Subscription-Key"));
            String form = request.getBody().readUtf8();
            assertTrue(form.contains("\"model\":\"MAI-Transcribe-2.5\""));
            assertTrue(form.contains("\"diarization\":{\"enabled\":true}"));
        }
    }
}
