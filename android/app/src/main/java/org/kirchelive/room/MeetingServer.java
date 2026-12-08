package org.kirchelive.room;

import android.content.res.AssetManager;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.FileInputStream;
import java.io.IOException;
import java.io.RandomAccessFile;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Comparator;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.regex.Pattern;

import fi.iki.elonen.NanoHTTPD;

final class MeetingServer extends NanoHTTPD {
    private static final Pattern ROUTE = Pattern.compile("/api/meetings/([a-f0-9-]{36})(?:/(audio|analyze|draft|chunk|finish|preview|playback))?");
    private final AssetManager assets;
    private final Path root;
    private final BackendSettings settings;
    private final OnlineServices online;
    private final String token = UUID.randomUUID().toString().replace("-", "");
    private static final int BYTES_PER_SECOND = 32_000;
    private static final int MAXIMUM_CHUNK = 30 * BYTES_PER_SECOND;
    private static final int MAXIMUM_RECORDING = 4 * 60 * 60 * BYTES_PER_SECOND;
    private static final int OPENAI_ANALYSIS_WINDOW = 45 * BYTES_PER_SECOND;
    private static final long OPENAI_FILE_LIMIT = 25_000_000;
    private static final int ANALYSIS_WINDOW = 20 * 60 * BYTES_PER_SECOND;
    private static final Pattern RANGE = Pattern.compile("bytes=(\\d+)-(\\d*)");
    private record Ticket(String id, long expires) {}
    private final ConcurrentHashMap<String, Ticket> playback = new ConcurrentHashMap<>();
    private final Set<String> previews = ConcurrentHashMap.newKeySet();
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
                case "/protocol.js", "/meeting-capture.js", "/meeting-microphone.js", "/meeting-audio.js", "/meeting-live-segments.js", "/segments.js", "/meeting-import.js", "/mediabunny.mjs" -> asset(path.substring(1), "text/javascript; charset=utf-8");
                case "/kirche-live-icon.svg" -> asset(path.substring(1), "image/svg+xml");
                case "/kirche-live-mark.png", "/kirche-live-icon.png" -> asset(path.substring(1), "image/png");
                case "/mediabunny-LICENSE.txt" -> asset(path.substring(1), "text/plain; charset=utf-8");
                case "/styles.css" -> asset("styles.css", "text/css; charset=utf-8");
                case "/dm-sans.woff2", "/dm-sans-latin-ext.woff2" -> asset(path.substring(1), "font/woff2");
                default -> throw new Issue(Response.Status.NOT_FOUND, "Seite nicht gefunden.");
            };
        }
        String value = request.getHeaders().getOrDefault("authorization", "");
        var route = ROUTE.matcher(path);
        boolean matched = route.matches();
        Ticket ticket = playback.get(request.getParms().getOrDefault("ticket", ""));
        boolean canPlay = ticket != null && ticket.expires() >= System.currentTimeMillis() && method == Method.GET &&
                matched && "audio".equals(route.group(2)) && ticket.id().equals(route.group(1));
        if (!canPlay && !MessageDigest.isEqual(value.getBytes(StandardCharsets.UTF_8),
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
        if (path.equals("/api/meetings/preferences") && method == Method.GET) {
            JSONObject config = settings.load();
            return json(Response.Status.OK, new JSONObject()
                    .put("liveProvider", BackendSettings.openaiMeeting(config, false) ? "OpenAI" : "Azure Speech")
                    .put("precisionProvider", BackendSettings.openaiMeeting(config, true) ? "OpenAI" : "Azure Speech")
                    .put("diarization", !BackendSettings.openaiMeeting(config, true)));
        }
        if (path.equals("/api/meetings/capture") && method == Method.POST) return createCapture(request);
        if (!matched) throw new Issue(Response.Status.NOT_FOUND, "Protokoll nicht gefunden.");
        String id = route.group(1);
        String action = route.group(2);
        if (method == Method.GET && (action == null || "audio".equals(action))) {
            JSONObject meeting = get(id);
            if (action == null) return json(Response.Status.OK, details(meeting));
            return playbackAudio(request, meeting);
        }
        if (method == Method.POST && "playback".equals(action)) {
            get(id);
            long now = System.currentTimeMillis();
            playback.entrySet().removeIf(entry -> entry.getValue().expires() < now);
            String ticketId = UUID.randomUUID().toString();
            playback.put(ticketId, new Ticket(id, now + 8 * 60 * 60_000));
            return json(Response.Status.OK, new JSONObject().put("url", "/api/meetings/" + id + "/audio?ticket=" + ticketId));
        }
        if (method == Method.POST && "preview".equals(action)) {
            if (!previews.add(id)) throw new Issue(Response.Status.CONFLICT, "Die Live-Transkription läuft bereits.");
            try {
                return json(Response.Status.OK, new JSONObject().put("turns", preview(get(id),
                        parameter(request, "offset"), parameter(request, "length"))));
            } finally {
                previews.remove(id);
            }
        }
        if (method != Method.POST || "audio".equals(action)) throw new Issue(Response.Status.METHOD_NOT_ALLOWED, "Methode nicht verfügbar.");
        if (!pending.add(id)) throw new Issue(Response.Status.CONFLICT, "Dieses Protokoll wird gerade verarbeitet.");
        try {
            JSONObject meeting = get(id);
            if ("chunk".equals(action)) {
                return json(Response.Status.OK, new JSONObject().put("offset", append(meeting, request)));
            }
            if ("finish".equals(action)) {
                if (!meeting.optBoolean("incremental")) throw new Issue(Response.Status.CONFLICT, "Die Aufnahme ist bereits abgeschlossen.");
                if (Files.size(audio(meeting)) <= 44) throw new Issue(Response.Status.BAD_REQUEST, "Die Aufnahme enthält kein Audio.");
                meeting.put("finished", true);
                save(meeting);
                return json(Response.Status.OK, details(meeting));
            }
            if ("draft".equals(action)) return json(Response.Status.OK, draft(meeting));
            if ("analyze".equals(action)) {
                if (!meeting.getBoolean("analyzed")) analyze(meeting);
            } else {
                edit(request, meeting);
            }
            return json(Response.Status.OK, details(meeting));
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
        writeJson(root.resolve(meeting.getString("id")).resolve("meeting.json"), meeting.toString());
    }

    private static void writeJson(Path target, String content) throws IOException {
        Path file = Files.createTempFile(target.getParent(), "meeting", ".tmp");
        try {
            Files.write(file, content.getBytes(StandardCharsets.UTF_8));
            Files.move(file, target, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
        } finally {
            Files.deleteIfExists(file);
        }
    }

    private static JSONArray readTurns(Path target) throws IOException, JSONException {
        return new JSONArray(new String(Files.readAllBytes(target), StandardCharsets.UTF_8));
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

    private Response createCapture(IHTTPSession request) throws IOException, JSONException, Issue {
        String title = request.getParms().getOrDefault("title", "").trim();
        String mode = request.getParms().getOrDefault("mode", "");
        if (title.isEmpty() || !("live".equals(mode) || "precise".equals(mode))) {
            throw new Issue(Response.Status.BAD_REQUEST, "Titel oder Aufnahmemodus fehlt.");
        }
        String id = UUID.randomUUID().toString();
        JSONObject meeting = new JSONObject().put("id", id).put("type", "audio/wav")
                .put("title", title.substring(0, Math.min(title.length(), 120))).put("created", System.currentTimeMillis())
                .put("mode", mode).put("incremental", true).put("analyzed", false)
                .put("notes", "").put("turns", new JSONArray()).put("audioBytes", 0);
        Files.createDirectory(root.resolve(id));
        Files.write(audio(meeting), wavHeader(0));
        save(meeting);
        return json(Response.Status.CREATED, meeting);
    }

    private static byte[] wavHeader(int bytes) {
        return ByteBuffer.allocate(44).order(ByteOrder.LITTLE_ENDIAN)
                .put(new byte[]{'R','I','F','F'}).putInt(36 + bytes).put(new byte[]{'W','A','V','E','f','m','t',' '})
                .putInt(16).putShort((short) 1).putShort((short) 1).putInt(16_000).putInt(BYTES_PER_SECOND)
                .putShort((short) 2).putShort((short) 16).put(new byte[]{'d','a','t','a'}).putInt(bytes).array();
    }

    private static int parameter(IHTTPSession request, String name) throws Issue {
        try {
            return Integer.parseInt(request.getParms().getOrDefault(name, ""));
        } catch (NumberFormatException error) {
            throw new Issue(Response.Status.BAD_REQUEST, "Ungültige Audio-Position.");
        }
    }

    private int append(JSONObject meeting, IHTTPSession request) throws IOException, JSONException, Issue {
        if (!meeting.optBoolean("incremental") || meeting.optBoolean("finished") || meeting.optBoolean("analyzed")) {
            throw new Issue(Response.Status.CONFLICT, "Die Aufnahme ist bereits abgeschlossen.");
        }
        int offset = parameter(request, "offset");
        int length = length(request, MAXIMUM_CHUNK);
        if (offset < 0 || offset > MAXIMUM_RECORDING - length || (offset | length) % 2 != 0) {
            throw new Issue(Response.Status.BAD_REQUEST, "Ungültiger Audioabschnitt.");
        }
        byte[] data = new byte[length];
        var input = new java.io.DataInputStream(request.getInputStream());
        input.readFully(data);
        try (var file = new RandomAccessFile(audio(meeting).toFile(), "rw")) {
            int stored = (int) file.length() - 44;
            if (offset < stored && offset + length <= stored) {
                byte[] existing = new byte[length];
                file.seek(44L + offset);
                file.readFully(existing);
                if (Arrays.equals(data, existing)) {
                    file.seek(0);
                    file.write(wavHeader(stored));
                    return offset + length;
                }
            }
            if (offset != stored) throw new Issue(Response.Status.CONFLICT, "Der Audioabschnitt passt nicht zum gespeicherten Stand.");
            try {
                file.seek(44L + offset);
                file.write(data);
                file.seek(0);
                file.write(wavHeader(offset + length));
            } catch (IOException error) {
                file.setLength(44L + stored);
                file.seek(0);
                file.write(wavHeader(stored));
                throw error;
            }
        }
        return offset + length;
    }

    private Response playbackAudio(IHTTPSession request, JSONObject meeting) throws IOException, JSONException {
        Path file = audio(meeting);
        long total = Files.size(file);
        String header = request.getHeaders().get("range");
        var range = RANGE.matcher(header == null ? "" : header);
        boolean partial = range.matches();
        long start = 0;
        long end = total - 1;
        if (partial) {
            try {
                start = Long.parseLong(range.group(1));
                if (!range.group(2).isEmpty()) end = Math.min(end, Long.parseLong(range.group(2)));
            } catch (NumberFormatException malformed) {
                start = total;
            }
        }
        if (start > end || (header != null && !partial)) {
            Response response = newFixedLengthResponse(Response.Status.RANGE_NOT_SATISFIABLE, MIME_PLAINTEXT, "");
            response.addHeader("Content-Range", "bytes */" + total);
            return response;
        }
        var input = new FileInputStream(file.toFile());
        input.getChannel().position(start);
        Response response = newFixedLengthResponse(partial ? Response.Status.PARTIAL_CONTENT : Response.Status.OK,
                meeting.getString("type"), input, end - start + 1);
        response.addHeader("Accept-Ranges", "bytes");
        if (partial) response.addHeader("Content-Range", "bytes " + start + "-" + end + "/" + total);
        return response;
    }

    private Path window(JSONObject meeting, int start, int bytes) throws IOException, JSONException {
        Path file = Files.createTempFile(root.resolve(meeting.getString("id")), "window-", ".wav");
        try (var input = new RandomAccessFile(audio(meeting).toFile(), "r");
             var output = Files.newOutputStream(file)) {
            output.write(wavHeader(bytes));
            input.seek(44L + start);
            byte[] buffer = new byte[64 * 1024];
            for (int remaining = bytes; remaining > 0;) {
                int length = Math.min(remaining, buffer.length);
                input.readFully(buffer, 0, length);
                output.write(buffer, 0, length);
                remaining -= length;
            }
            return file;
        } catch (IOException error) {
            Files.deleteIfExists(file);
            throw error;
        }
    }

    private JSONArray transcribe(JSONObject config, Path file, String type, boolean diarization)
            throws IOException, JSONException, GeneralSecurityException, Issue {
        if (BackendSettings.openaiMeeting(config, diarization)) {
            BackendSettings.Endpoint endpoint = BackendSettings.openaiTranscription(config);
            if (!BackendSettings.validKey(endpoint.key())) {
                throw new Issue(Response.Status.SERVICE_UNAVAILABLE, "Hinterlege einen OpenAI API-Schlüssel in den Cloud-Einstellungen.");
            }
            if (Files.size(file) > OPENAI_FILE_LIMIT) {
                throw new Issue(Response.Status.PAYLOAD_TOO_LARGE, "Importiere diese ältere Aufnahme erneut, um sie in Abschnitten zu transkribieren.");
            }
            try {
                return online.openaiMeetingTranscription(endpoint, file.toFile(), type);
            } catch (IOException | JSONException error) {
                throw new Issue(Response.Status.SERVICE_UNAVAILABLE, "OpenAI konnte das Audio nicht transkribieren. Prüfe Schlüssel und Modell.");
            }
        }
        boolean override = BackendSettings.profile(config) == BackendSettings.Profile.OPENAI;
        String resource = override ? config.optString("openaiDiarizationResource", config.optString("azureResource")) : config.optString("azureResource");
        String key = override ? config.optString("openaiDiarizationKey", config.optString("azureSpeechKey")) : config.optString("azureSpeechKey");
        if (!resource.matches("[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?") || !key.matches("[!-~]{1,512}")) {
            throw new Issue(Response.Status.SERVICE_UNAVAILABLE, "Hinterlege die Speech-Ressource und den Schlüssel in den Cloud-Einstellungen.");
        }
        try {
            return online.meetingTranscription(resource, key, file.toFile(), type, diarization);
        } catch (IOException | JSONException error) {
            throw new Issue(Response.Status.SERVICE_UNAVAILABLE, "MAI-Transcribe 2.5 konnte das Audio nicht verarbeiten. Prüfe Azure Speech und das Audioformat.");
        }
    }

    private JSONArray transcribeWindow(JSONObject config, JSONObject meeting, int start, int bytes, boolean diarization)
            throws IOException, JSONException, GeneralSecurityException, Issue {
        Path temp = window(meeting, start, bytes);
        try {
            return transcribe(config, temp, "audio/wav", diarization);
        } finally {
            Files.deleteIfExists(temp);
        }
    }

    private JSONArray preview(JSONObject meeting, int offset, int bytes)
            throws IOException, JSONException, GeneralSecurityException, Issue {
        if (!"live".equals(meeting.optString("mode")) || offset < 0 || bytes < 2 || bytes > MAXIMUM_CHUNK ||
                (offset | bytes) % 2 != 0 || (long) offset + bytes > Files.size(audio(meeting)) - 44) {
            throw new Issue(Response.Status.BAD_REQUEST, "Ungültiger Live-Abschnitt.");
        }
        Path target = root.resolve(meeting.getString("id")).resolve("preview-" + offset + ".json");
        if (Files.isRegularFile(target)) return readTurns(target);
        JSONArray turns = transcribeWindow(settings.load(), meeting, offset, bytes, false);
        for (int i = 0; i < turns.length(); i++) {
            JSONObject turn = turns.getJSONObject(i);
            turn.put("speaker", "Live").put("start", turn.getLong("start") + offset * 1000L / BYTES_PER_SECOND);
        }
        writeJson(target, turns.toString());
        return turns;
    }

    private JSONObject details(JSONObject meeting) throws IOException, JSONException {
        if (meeting.optBoolean("incremental")) meeting.put("audioBytes", Files.size(audio(meeting)) - 44);
        if ("live".equals(meeting.optString("mode")) && !meeting.optBoolean("analyzed")) {
            JSONArray turns = new JSONArray();
            try (var files = Files.list(root.resolve(meeting.getString("id")))) {
                var entries = new ArrayList<Path>();
                files.filter(path -> path.getFileName().toString().matches("preview-\\d+\\.json")).forEach(entries::add);
                entries.sort(Comparator.comparingInt(path -> Integer.parseInt(path.getFileName().toString()
                        .replace("preview-", "").replace(".json", ""))));
                for (Path file : entries) {
                    JSONArray part = readTurns(file);
                    for (int i = 0; i < part.length(); i++) turns.put(part.getJSONObject(i));
                }
            }
            meeting.put("liveTurns", turns);
        }
        return meeting;
    }

    private void analyze(JSONObject meeting) throws IOException, JSONException, GeneralSecurityException, Issue {
        JSONObject config = settings.load();
        boolean openai = BackendSettings.openaiMeeting(config, true);
        int windowSize = openai ? OPENAI_ANALYSIS_WINDOW : ANALYSIS_WINDOW;
        String analysis = openai ? "analysis-openai-" + Integer.toUnsignedString(BackendSettings.openaiTranscription(config).model().hashCode()) + "-" : "analysis-";
        JSONArray turns;
        if (!meeting.optBoolean("incremental")) {
            turns = transcribe(config, audio(meeting), meeting.getString("type"), true);
        } else {
            int bytes = (int) Files.size(audio(meeting)) - 44;
            if (bytes <= 0) throw new Issue(Response.Status.CONFLICT, "Diese Sitzung enthält noch kein Audio.");
            turns = new JSONArray();
            for (int start = 0; start < bytes; start += windowSize) {
                int size = Math.min(windowSize, bytes - start);
                Path target = root.resolve(meeting.getString("id")).resolve(analysis + start + "-" + size + ".json");
                JSONArray part;
                if (Files.isRegularFile(target)) {
                    part = readTurns(target);
                } else {
                    part = transcribeWindow(config, meeting, start, size, true);
                    writeJson(target, part.toString());
                }
                for (int i = 0; i < part.length(); i++) {
                    JSONObject turn = part.getJSONObject(i);
                    turn.put("start", turn.getLong("start") + start * 1000L / BYTES_PER_SECOND);
                    if (bytes > windowSize) turn.put("speaker",
                            "Teil " + (start / windowSize + 1) + " · " + turn.getString("speaker"));
                    turns.put(turn);
                }
            }
        }
        meeting.put("turns", turns).put("analyzed", true).put("diarized", !openai);
        save(meeting);
    }

    private JSONObject draft(JSONObject meeting) throws IOException, JSONException, GeneralSecurityException, Issue {
        boolean live = "live".equals(meeting.optString("mode")) && !meeting.optBoolean("analyzed");
        JSONArray turns = live ? details(meeting).getJSONArray("liveTurns") : meeting.getJSONArray("turns");
        if (turns.length() == 0) throw new Issue(Response.Status.CONFLICT, "Für den Entwurf braucht es ein Transkript.");
        var config = BackendSettings.meetingDraft(settings.load());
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
