package org.kirchelive.room;

import android.Manifest;
import android.app.Activity;
import android.content.Context;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.Typeface;
import android.net.ConnectivityManager;
import android.net.LinkProperties;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.view.WindowInsets;
import android.widget.Button;
import android.widget.CheckBox;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import com.google.android.gms.tasks.Task;
import com.google.android.gms.tasks.Tasks;
import com.google.mlkit.common.model.DownloadConditions;
import com.google.mlkit.nl.translate.Translation;
import com.google.mlkit.nl.translate.Translator;
import com.google.mlkit.nl.translate.TranslatorOptions;
import com.google.zxing.BarcodeFormat;
import com.google.zxing.qrcode.QRCodeWriter;

import org.json.JSONException;
import org.json.JSONObject;
import org.vosk.Model;
import org.vosk.Recognizer;
import org.vosk.android.RecognitionListener;
import org.vosk.android.SpeechService;
import org.vosk.android.StorageService;

import java.io.IOException;
import java.net.Inet4Address;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public final class MainActivity extends Activity {
    private static final int INK = Color.rgb(36, 70, 59);
    private static final int PAPER = Color.rgb(245, 243, 238);
    private static final String MODEL = "vosk-model-small-de-0.15";
    private static final int SAMPLE_RATE = 16_000;
    private static final int PERMISSION_REQUEST = 1;
    private static final int MAX_TARGETS = 3;
    private final Map<String, CheckBox> choices = new LinkedHashMap<>();
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private final Handler handler = new Handler(Looper.getMainLooper());
    private TextView status;
    private TextView link;
    private TextView transcript;
    private ImageView qr;
    private Button start;
    private Button stop;
    private Model model;
    private Session session;

    private static final class Session {
        final Map<String, String> languages;
        final Map<String, Translator> translators = new LinkedHashMap<>();
        final ArrayDeque<String> pending = new ArrayDeque<>();
        RoomServer room;
        Recognizer recognizer;
        SpeechService microphone;
        boolean translating;

        Session(Map<String, String> languages) {
            this.languages = languages;
        }
    }

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        ScrollView scroll = new ScrollView(this);
        scroll.setBackgroundColor(PAPER);
        LinearLayout layout = new LinearLayout(this);
        layout.setOrientation(LinearLayout.VERTICAL);
        layout.setPadding(dp(24), dp(22), dp(24), dp(28));
        scroll.setFillViewport(true);
        scroll.addView(layout);
        scroll.setOnApplyWindowInsetsListener((view, insets) -> {
            if (android.os.Build.VERSION.SDK_INT >= 30) {
                android.graphics.Insets bars = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
                view.setPadding(bars.left, bars.top, bars.right, bars.bottom);
            }
            return insets;
        });
        setContentView(scroll);

        TextView title = text("Kirche Live", 38);
        title.setTypeface(Typeface.SERIF);
        layout.addView(title);
        layout.addView(text("Tischdolmetscher · Mikrofon auf Deutsch", 17));
        addGap(layout, 16);
        layout.addView(text("Zielsprachen auswählen (bis zu drei)", 17));
        addLanguage(layout, "en", "English", true);
        addLanguage(layout, "fr", "Français", true);
        addLanguage(layout, "es", "Español", false);
        addLanguage(layout, "uk", "Українська", false);
        addLanguage(layout, "ar", "العربية", false);
        addLanguage(layout, "pl", "Polski", false);
        addGap(layout, 12);
        start = new Button(this);
        start.setText("Raum starten");
        start.setOnClickListener(view -> requestStart());
        layout.addView(start);
        stop = new Button(this);
        stop.setText("Raum beenden");
        stop.setVisibility(View.GONE);
        stop.setOnClickListener(view -> stopSession("Raum beendet."));
        layout.addView(stop);
        status = text("Verbinde das Android-Handy und die Gäste mit demselben WLAN.", 16);
        status.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        layout.addView(status);
        qr = new ImageView(this);
        qr.setContentDescription("QR-Code für Gäste");
        qr.setVisibility(View.GONE);
        LinearLayout.LayoutParams qrSize = new LinearLayout.LayoutParams(-1, dp(240));
        qrSize.topMargin = dp(8);
        layout.addView(qr, qrSize);
        link = text("", 15);
        link.setTextIsSelectable(true);
        layout.addView(link);
        transcript = text("", 18);
        layout.addView(transcript);
    }

    private void addLanguage(LinearLayout layout, String code, String label, boolean selected) {
        CheckBox box = new CheckBox(this);
        box.setText(label);
        box.setTextColor(INK);
        box.setTextSize(16);
        box.setChecked(selected);
        choices.put(code, box);
        layout.addView(box);
    }

    private TextView text(String value, int size) {
        TextView text = new TextView(this);
        text.setText(value);
        text.setTextColor(INK);
        text.setTextSize(size);
        return text;
    }

    private void addGap(LinearLayout layout, int height) {
        layout.addView(new View(this), new LinearLayout.LayoutParams(1, dp(height)));
    }

    private int dp(int value) {
        return Math.round(value * getResources().getDisplayMetrics().density);
    }

    private String wifiAddress() {
        ConnectivityManager networkManager = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
        for (Network network : networkManager.getAllNetworks()) {
            NetworkCapabilities capabilities = networkManager.getNetworkCapabilities(network);
            if (capabilities == null || !capabilities.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)) continue;
            LinkProperties networkProperties = networkManager.getLinkProperties(network);
            if (networkProperties == null) continue;
            for (android.net.LinkAddress link : networkProperties.getLinkAddresses()) {
                if (link.getAddress() instanceof Inet4Address && !link.getAddress().isLoopbackAddress()) {
                    return link.getAddress().getHostAddress();
                }
            }
        }
        return null;
    }

    private void requestStart() {
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, PERMISSION_REQUEST);
            return;
        }
        prepare();
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(requestCode, permissions, results);
        if (requestCode != PERMISSION_REQUEST) return;
        if (results.length != 0 && results[0] == PackageManager.PERMISSION_GRANTED) prepare();
        else status.setText("Für die Übersetzung braucht Kirche Live Zugriff auf das Mikrofon.");
    }

    private void prepare() {
        if (session != null || isFinishing() || isDestroyed()) return;
        if (wifiAddress() == null) {
            status.setText("Verbinde dieses Handy zuerst mit einem WLAN mit IPv4.");
            return;
        }
        Map<String, String> targets = new LinkedHashMap<>();
        choices.forEach((code, box) -> {
            if (box.isChecked()) targets.put(code, box.getText().toString());
        });
        if (targets.isEmpty() || targets.size() > MAX_TARGETS) {
            status.setText("Wähle eine bis drei Zielsprachen.");
            return;
        }

        Session current = new Session(targets);
        session = current;
        setBusy(true);
        status.setText("Sprachmodelle werden vorbereitet. Der erste Download braucht Internet.");
        ArrayList<Task<Void>> downloads = new ArrayList<>();
        try {
            DownloadConditions conditions = new DownloadConditions.Builder().requireWifi().build();
            for (String code : targets.keySet()) {
                Translator translator = Translation.getClient(new TranslatorOptions.Builder()
                        .setSourceLanguage("de").setTargetLanguage(code).build());
                current.translators.put(code, translator);
                downloads.add(translator.downloadModelIfNeeded(conditions));
            }
        } catch (RuntimeException error) {
            stopSession("Die Übersetzungsmodelle konnten nicht gestartet werden.");
            return;
        }
        Tasks.whenAll(downloads).addOnCompleteListener(task -> {
            if (session != current) return;
            if (!task.isSuccessful()) {
                stopSession("Die Sprachmodelle konnten nicht geladen werden. Prüfe WLAN, Internet und freien Speicher.");
                return;
            }
            if (model == null) loadSpeechModel(current);
            else openRoom(current);
        });
    }

    private void loadSpeechModel(Session current) {
        status.setText("Deutsches Sprachmodell wird geladen …");
        Context context = getApplicationContext();
        worker.execute(() -> {
            try {
                Model loaded = new Model(StorageService.sync(context, MODEL, "stt"));
                handler.post(() -> {
                    if (session != current) {
                        loaded.close();
                        return;
                    }
                    model = loaded;
                    openRoom(current);
                });
            } catch (IOException | RuntimeException error) {
                handler.post(() -> {
                    if (session == current) stopSession("Das deutsche Sprachmodell konnte nicht geladen werden. Prüfe den freien Speicher.");
                });
            }
        });
    }

    private void openRoom(Session current) {
        String address = wifiAddress();
        if (address == null) {
            stopSession("Die WLAN-Verbindung ist unterbrochen.");
            return;
        }
        try {
            current.recognizer = new Recognizer(model, SAMPLE_RATE);
            current.recognizer.setEndpointerDelays(5.0f, 0.65f, 9.0f);
            current.microphone = new SpeechService(current.recognizer, SAMPLE_RATE);
            current.room = new RoomServer(getAssets(), address, current.languages);
            current.room.start(2500, true);
            String url = current.room.joinUrl();
            qr.setImageBitmap(qrFor(url));
            qr.setVisibility(View.VISIBLE);
            link.setText(url);
            transcript.setText("");
            status.setText("Der Raum hört zu. Gäste scannen den QR-Code und verwenden Kopfhörer.");
            current.microphone.startListening(new RecognitionListener() {
                @Override public void onPartialResult(String json) {}
                @Override public void onResult(String json) { onSpeech(current, json); }
                @Override public void onFinalResult(String json) { onSpeech(current, json); }
                @Override public void onTimeout() {
                    if (session == current) stopSession("Die Mikrofonaufnahme wurde unterbrochen.");
                }
                @Override public void onError(Exception error) {
                    if (session == current) stopSession("Das Mikrofon konnte nicht geöffnet werden.");
                }
            });
        } catch (Exception error) {
            stopSession("Raum oder Mikrofon konnte nicht gestartet werden. Prüfe WLAN und Mikrofonzugriff.");
        }
    }

    private Bitmap qrFor(String url) throws com.google.zxing.WriterException {
        int size = 550;
        var matrix = new QRCodeWriter().encode(url, BarcodeFormat.QR_CODE, size, size);
        int[] pixels = new int[size * size];
        for (int row = 0; row < size; row++) {
            for (int col = 0; col < size; col++) {
                pixels[row * size + col] = matrix.get(col, row) ? Color.BLACK : Color.WHITE;
            }
        }
        return Bitmap.createBitmap(pixels, size, size, Bitmap.Config.ARGB_8888);
    }

    private void onSpeech(Session current, String json) {
        if (session != current || current.room == null) return;
        try {
            String text = new JSONObject(json).optString("text").trim();
            if (text.isEmpty()) return;
            transcript.setText(text);
            if (current.pending.size() >= 6) {
                current.pending.removeFirst();
                status.setText("Übersetzung ist ausgelastet. Ein Abschnitt wurde übersprungen.");
            }
            current.pending.addLast(text);
            translateNext(current);
        } catch (JSONException ignored) {
            status.setText("Ein Audioabschnitt konnte nicht erkannt werden.");
        }
    }

    private void translateNext(Session current) {
        if (current.translating || current.pending.isEmpty()) return;
        current.translating = true;
        String text = current.pending.removeFirst();
        Map<String, Task<String>> translations = new LinkedHashMap<>();
        current.translators.forEach((code, translator) -> translations.put(code, translator.translate(text)));
        Tasks.whenAllComplete(translations.values()).addOnCompleteListener(task -> {
            if (session != current) return;
            Map<String, String> result = new LinkedHashMap<>();
            translations.forEach((code, translation) -> {
                if (translation.isSuccessful()) result.put(code, translation.getResult());
            });
            if (result.size() < translations.size()) {
                status.setText("Eine Übersetzung fehlt. Gäste können den Originaltext sehen.");
            }
            current.room.publish(text, result);
            current.translating = false;
            translateNext(current);
        });
    }

    private void setBusy(boolean busy) {
        start.setVisibility(busy ? View.GONE : View.VISIBLE);
        stop.setVisibility(busy ? View.VISIBLE : View.GONE);
        choices.values().forEach(box -> box.setEnabled(!busy));
        if (busy) getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        else getWindow().clearFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    }

    private void stopSession(String message) {
        Session current = session;
        session = null;
        if (current != null) {
            if (current.microphone != null) {
                current.microphone.cancel();
                current.microphone.shutdown();
            }
            if (current.recognizer != null) current.recognizer.close();
            current.translators.values().forEach(Translator::close);
            if (current.room != null) {
                current.room.end();
                handler.postDelayed(current.room::stop, 3500);
            }
        }
        qr.setVisibility(View.GONE);
        qr.setImageDrawable(null);
        link.setText("");
        transcript.setText("");
        status.setText(message);
        setBusy(false);
    }

    @Override
    protected void onStop() {
        if (session != null) stopSession("Raum beendet. Lass die App für die Aufnahme geöffnet.");
        super.onStop();
    }

    @Override
    protected void onDestroy() {
        worker.shutdown();
        if (model != null) model.close();
        super.onDestroy();
    }
}
