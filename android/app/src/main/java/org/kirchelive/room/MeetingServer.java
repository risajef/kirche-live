package org.kirchelive.room;

import android.content.res.AssetManager;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.regex.Pattern;

import fi.iki.elonen.NanoHTTPD;

final class MeetingServer extends NanoHTTPD {
    private static final Pattern ROUTE = Pattern.compile("/api/meetings/([a-f0-9-]{36})(?:/(audio|analyze|draft))?");
    private final AssetManager assets;
    private final Path root;
    private final BackendSettings settings;
    private final OnlineServices online;
    private final String token = UUID.randomUUID().toString().replace("-", "");
    private final Set<String> pending = ConcurrentHashMap.newKeySet();

    MeetingServer(AssetManager assets, Path root, BackendSettings settings, OnlineServices online) {
        super("127.0.0.1", 0);
        this.assets = assets;
        this.root = root;
        this.settings = settings;
        this.online = online;
        setAsyncRunner(new RoomServer.LimitedConnections());
    }

    String origin() {
        return "http://127.0.0.1:" + getListeningPort();
    }

    String url() {
        return origin() + "/protocol#" + token;
    }

    @Override
    public Response serve(IHTTPSession request) {
        Response response;
        try {
            response = handle(request);
        } catch (Issue error) {
            response = error(error.status, error.getMessage());
        } catch (IOException | JSONException | GeneralSecurityException error) {
            response = error(Response.Status.INTERNAL_ERROR, "Das Protokoll konnte nicht verarbeitet werden.");
        }
        response.closeConnection(true);
        response.addHeader("Cache-Control", "no-store");
        response.addHeader("Content-Security-Policy", "default-src 'self'; media-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
        response.addHeader("Referrer-Policy", "no-referrer");
        response.addHeader("X-Content-Type-Options", "nosniff");
        return response;
    }

    private Response handle(IHTTPSession request) throws IOException, JSONException, GeneralSecurityException, Issue {
        String path = request.getUri();
        Method method = request.getMethod();
        if (!path.startsWith("/api/")) {
            if (method != Method.GET) throw new Issue(Response.Status.NOT_FOUND, "Seite nicht gefunden.");
            return switch (path) {
                case "/protocol" -> asset("protocol.html", "text/html; charset=utf-8");
                case "/protocol.js", "/meeting-capture.js" -> asset(path.substring(1), "text/javascript; charset=utf-8");
                case "/kirche-live-icon.svg" -> asset(path.substring(1), "image/svg+xml");
                case "/kirche-live-mark.png", "/kirche-live-icon.png" -> asset(path.substring(1), "image/png");
                case "/styles.css" -> asset("styles.css", "text/css; charset=utf-8");
                case "/dm-sans.woff2", "/dm-sans-latin-ext.woff2" -> asset(path.substring(1), "font/woff2");
                default -> throw new Issue(Response.Status.NOT_FOUND, "Seite nicht gefunden.");
            };
        }
        String value = request.getHeaders().getOrDefault("authorization", "");
        if (!MessageDigest.isEqual(value.getBytes(StandardCharsets.UTF_8),
                ("Bearer " + token).getBytes(StandardCharsets.UTF_8))) {
            throw new Issue(Response.Status.UNAUTHORIZED, "Öffne den Protokollmodus in Kirche Live.");
        }
        String origin = request.getHeaders().get("origin");
        if (origin != null && !origin.equals(origin())) throw new Issue(Response.Status.FORBIDDEN, "Ungültiger Ursprung.");
        Files.createDirectories(root);
        if (path.equals("/api/meetings")) {
            if (method == Method.GET) return list();
            if (method == Method.POST) return upload(request);
        }
        var route = ROUTE.matcher(path);
        if (!route.matches()) throw new Issue(Response.Status.NOT_FOUND, "Protokoll nicht gefunden.");
        String id = route.group(1);
        String action = route.group(2);
        if (method == Method.GET && (action == null || "audio".equals(action))) {
            JSONObject meeting = get(id);
            if (action == null) return json(Response.Status.OK, meeting);
            Path file = audio(meeting);
            long length = Files.size(file);
            return newFixedLengthResponse(Response.Status.OK, meeting.getString("type"), Files.newInputStream(file), length);
        }
        if (method != Method.POST || "audio".equals(action)) throw new Issue(Response.Status.METHOD_NOT_ALLOWED, "Methode nicht verfügbar.");
        if (!pending.add(id)) throw new Issue(Response.Status.CONFLICT, "Dieses Protokoll wird gerade verarbeitet.");
        try {
            JSONObject meeting = get(id);
            if ("draft".equals(action)) return json(Response.Status.OK, draft(meeting));
            if ("analyze".equals(action)) {
                if (!meeting.getBoolean("analyzed")) analyze(meeting);
            } else {
                edit(request, meeting);
            }
            return json(Response.Status.OK, meeting);
        } finally {
            pending.remove(id);
        }
    }

    private Response asset(String name, String type) throws IOException {
        return newChunkedResponse(Response.Status.OK, type, assets.open("meeting/" + name));
    }

    private Response list() throws IOException, JSONException, Issue {
        var items = new ArrayList<JSONObject>();
        try (var files = Files.list(root)) {
            for (Path file : (Iterable<Path>) files::iterator) {
                if (!Files.isRegularFile(file.resolve("meeting.json"))) continue;
                JSONObject meeting = get(file.getFileName().toString());
                items.add(new JSONObject().put("id", meeting.getString("id")).put("title", meeting.getString("title"))
                        .put("created", meeting.getLong("created")));
            }
        }
        items.sort(Comparator.comparingLong((JSONObject item) -> item.optLong("created")).reversed());
        return json(Response.Status.OK, new JSONObject().put("meetings", new JSONArray(items)));
    }

    private JSONObject get(String id) throws IOException, JSONException, Issue {
        Path file = root.resolve(id).resolve("meeting.json");
        if (!Files.isRegularFile(file)) throw new Issue(Response.Status.NOT_FOUND, "Protokoll nicht gefunden.");
        return new JSONObject(new String(Files.readAllBytes(file), StandardCharsets.UTF_8));
    }

    private static String extension(String type) {
        return switch (type) {
            case "audio/wav" -> "wav";
            case "audio/mpeg" -> "mp3";
            case "audio/flac" -> "flac";
            case "audio/ogg" -> "ogg";
            default -> null;
        };
    }

    private Path audio(JSONObject meeting) throws JSONException {
        return root.resolve(meeting.getString("id")).resolve("audio." + extension(meeting.getString("type")));
    }

    private void save(JSONObject meeting) throws IOException, JSONException {
        Path folder = root.resolve(meeting.getString("id"));
        Path file = Files.createTempFile(folder, "meeting", ".tmp");
        try {
            Files.write(file, meeting.toString().getBytes(StandardCharsets.UTF_8));
            Files.move(file, folder.resolve("meeting.json"), StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
        } finally {
            Files.deleteIfExists(file);
        }
    }

    private Response upload(IHTTPSession request) throws IOException, JSONException, Issue {
        String type = request.getHeaders().getOrDefault("content-type", "");
        String title = request.getParms().getOrDefault("title", "").trim();
        if (title.isEmpty() || extension(type) == null) {
            throw new Issue(Response.Status.BAD_REQUEST, "Gib einen Titel ein und verwende WAV, MP3, FLAC oder Ogg.");
        }
        int length = length(request, 64 * 1024 * 1024);
        String id = UUID.randomUUID().toString();
        JSONObject meeting = new JSONObject().put("id", id).put("type", type).put("title", title.substring(0, Math.min(title.length(), 120)))
                .put("created", System.currentTimeMillis()).put("analyzed", false).put("notes", "").put("turns", new JSONArray());
        Path folder = root.resolve(id);
        Files.createDirectory(folder);
        Path file = audio(meeting);
        try {
            try (OutputStream output = Files.newOutputStream(file)) {
                InputStream input = request.getInputStream();
                byte[] buffer = new byte[16 * 1024];
                int remaining = length;
                while (remaining > 0) {
                    int count = input.read(buffer, 0, Math.min(remaining, buffer.length));
                    if (count < 0) throw new IOException("Unvollständige Audioübertragung");
                    output.write(buffer, 0, count);
                    remaining -= count;
                }
            }
            save(meeting);
        } catch (IOException | JSONException error) {
            Files.deleteIfExists(file);
            Files.deleteIfExists(folder);
            throw error;
        }
        return json(Response.Status.CREATED, meeting);
    }

    private void analyze(JSONObject meeting) throws IOException, JSONException, GeneralSecurityException, Issue {
        JSONObject config = settings.load();
        String resource = config.optString("azureResource");
        String key = config.optString("azureSpeechKey");
        if (!resource.matches("[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?") || !key.matches("[!-~]{1,512}")) {
            throw new Issue(Response.Status.SERVICE_UNAVAILABLE, "Hinterlege die Speech-Ressource und den Schlüssel in den Cloud-Einstellungen.");
        }
        JSONArray turns;
        try {
            turns = online.diarizeMai(resource, key, audio(meeting).toFile(), meeting.getString("type"));
        } catch (IOException | JSONException error) {
            throw new Issue(Response.Status.SERVICE_UNAVAILABLE, "MAI-Transcribe 2.5 konnte das Audio nicht verarbeiten. Prüfe Azure Speech und das Audioformat.");
        }
        meeting.put("turns", turns).put("analyzed", true);
        save(meeting);
    }

    private JSONObject draft(JSONObject meeting) throws IOException, JSONException, GeneralSecurityException, Issue {
        JSONArray turns = meeting.getJSONArray("turns");
        if (turns.length() == 0) throw new Issue(Response.Status.CONFLICT, "Für den Entwurf braucht es ein Transkript.");
        var config = BackendSettings.translator(settings.load(), BackendSettings.TranslatorProvider.LLM);
        if (!BackendSettings.validateTranslator(config).isEmpty()) {
            throw new Issue(Response.Status.SERVICE_UNAVAILABLE, "Konfiguriere Schlüssel und Modell für das LLM in den Cloud-Einstellungen.");
        }
        JSONArray transcript = new JSONArray();
        for (int i = 0; i < turns.length(); i++) {
            transcript.put(new JSONObject(turns.getJSONObject(i).toString()).put("source", i + 1));
        }
        if (transcript.toString().length() > 180_000) {
            throw new Issue(Response.Status.PAYLOAD_TOO_LARGE, "Das Transkript ist zu lang für einen einzelnen Entwurf.");
        }
        try (var prompt = new java.util.Scanner(assets.open("meeting/meeting-summary.txt"), "UTF-8").useDelimiter("\\A")) {
            return online.meetingDraft(config.endpoint(), prompt.next(), transcript);
        } catch (IOException | JSONException error) {
            throw new Issue(Response.Status.SERVICE_UNAVAILABLE, "Das LLM konnte keinen lesbaren Entwurf erstellen.");
        }
    }

    private void edit(IHTTPSession request, JSONObject meeting) throws IOException, JSONException, Issue {
        int length = length(request, 2_000_000);
        byte[] bytes = new byte[length];
        int offset = 0;
        while (offset < length) {
            int count = request.getInputStream().read(bytes, offset, length - offset);
            if (count < 0) throw new Issue(Response.Status.BAD_REQUEST, "Unvollständige Protokolländerungen.");
            offset += count;
        }
        try {
            JSONObject edits = new JSONObject(new String(bytes, StandardCharsets.UTF_8));
            JSONArray turns = meeting.getJSONArray("turns");
            JSONArray speakers = edits.getJSONArray("speakers");
            String notes = edits.getString("notes");
            if (notes.length() > 100_000 || speakers.length() != turns.length()) throw new JSONException("Invalid edit");
            for (int i = 0; i < turns.length(); i++) {
                String name = speakers.getString(i).trim();
                if (name.isEmpty() || name.length() > 120) throw new JSONException("Invalid speaker");
                turns.getJSONObject(i).put("speaker", name);
            }
            meeting.put("notes", notes);
        } catch (JSONException error) {
            throw new Issue(Response.Status.BAD_REQUEST, "Ungültige Protokolländerungen.");
        }
        save(meeting);
    }

    private static int length(IHTTPSession request, int maximum) throws Issue {
        try {
            int length = Integer.parseInt(request.getHeaders().getOrDefault("content-length", ""));
            if (length > 0 && length <= maximum) return length;
        } catch (NumberFormatException ignored) {
        }
        throw new Issue(Response.Status.PAYLOAD_TOO_LARGE, "Die Anfrage ist zu gross oder leer.");
    }

    private static Response json(Response.Status status, JSONObject body) {
        return newFixedLengthResponse(status, "application/json; charset=utf-8", body.toString());
    }

    private static Response error(Response.Status status, String message) {
        return newFixedLengthResponse(status, "application/json; charset=utf-8", "{\"error\":" + JSONObject.quote(message) + "}");
    }

    private static final class Issue extends Exception {
        final Response.Status status;
        Issue(Response.Status status, String message) {
            super(message);
            this.status = status;
        }
    }
}
