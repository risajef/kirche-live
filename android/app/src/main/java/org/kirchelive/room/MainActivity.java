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
import android.text.InputType;
import android.text.method.PasswordTransformationMethod;
import android.view.View;
import android.view.WindowInsets;
import android.widget.Button;
import android.widget.CheckBox;
import android.widget.EditText;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import com.google.zxing.BarcodeFormat;
import com.google.zxing.qrcode.QRCodeWriter;

import java.io.IOException;
import java.net.Inet4Address;
import java.util.ArrayDeque;
import java.util.LinkedHashMap;
import java.util.Map;
import okhttp3.Call;
import okhttp3.WebSocket;

public final class MainActivity extends Activity {
    private static final int INK = Color.rgb(36, 70, 59);
    private static final int PAPER = Color.rgb(245, 243, 238);
    private static final int PERMISSION_REQUEST = 1;
    private static final int MAX_TARGETS = 3;
    private final Map<String, CheckBox> choices = new LinkedHashMap<>();
    private final OnlineServices online = new OnlineServices();
    private final Handler handler = new Handler(Looper.getMainLooper());
    private TextView status;
    private TextView link;
    private TextView transcript;
    private ImageView qr;
    private Button start;
    private Button stop;
    private EditText speechKey;
    private EditText translationKey;
    private EditText translationRegion;
    private Session session;

    private static final class Session {
        final Map<String, String> languages;
        final ArrayDeque<String> pending = new ArrayDeque<>();
        final String translationKey;
        final String translationRegion;
        RoomServer room;
        WebSocket socket;
        OnlineMicrophone microphone;
        Call translation;

        Session(Map<String, String> languages, String translationKey, String translationRegion) {
            this.languages = languages;
            this.translationKey = translationKey;
            this.translationRegion = translationRegion;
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
        layout.addView(text("Tischdolmetscher · Schweizerdeutsch", 17));
        addGap(layout, 16);
        speechKey = addSetting(layout, "Suisse Speech API-Schlüssel", true);
        translationKey = addSetting(layout, "Azure Translator API-Schlüssel", true);
        translationRegion = addSetting(layout, "Azure-Region bei regionaler Ressource", false);
        addGap(layout, 16);
        layout.addView(text("Zielsprachen auswählen (bis zu drei)", 17));
        addLanguage(layout, "en", "English", true);
        addLanguage(layout, "fr", "Français", true);
        addLanguage(layout, "uk", "Українська", true);
        addLanguage(layout, "es", "Español", false);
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
        status = text("Verbinde das Gastgeber-Handy und die Gäste mit demselben WLAN. Das Gastgeber-Handy braucht Internet.", 16);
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

    private EditText addSetting(LinearLayout layout, String label, boolean secret) {
        EditText field = new EditText(this);
        field.setSingleLine();
        field.setHint(label);
        field.setInputType(InputType.TYPE_CLASS_TEXT | (secret ? InputType.TYPE_TEXT_VARIATION_PASSWORD : InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS));
        if (secret) field.setTransformationMethod(PasswordTransformationMethod.getInstance());
        field.setSaveEnabled(false);
        field.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);
        layout.addView(field);
        return field;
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

        String stt = speechKey.getText().toString().trim();
        String translator = translationKey.getText().toString().trim();
        String region = translationRegion.getText().toString().trim();
        if (!stt.matches("[!-~]+") || !translator.matches("[!-~]+")
                || (!region.isEmpty() && !region.matches("[A-Za-z0-9-]+"))) {
            status.setText("Trage beide API-Schlüssel und bei Bedarf die Azure-Region ein.");
            return;
        }

        Session current = new Session(targets, translator, region);
        session = current;
        setBusy(true);
        status.setText("Verbindung zu Suisse Speech wird aufgebaut …");
        try {
            current.socket = online.speech(stt, new OnlineServices.SpeechEvents() {
                @Override public void ready() {
                    handler.post(() -> {
                        if (session == current && current.room == null) openRoom(current, stt.startsWith("sv_test_"));
                    });
                }

                @Override public void transcript(String text) {
                    handler.post(() -> onSpeech(current, text));
                }

                @Override public void failed(String issue) {
                    handler.post(() -> {
                        if (session == current) stopSession(issue);
                    });
                }
            });
        } catch (RuntimeException error) {
            stopSession("Suisse Speech konnte nicht verbunden werden.");
            return;
        }
        handler.postDelayed(() -> {
            if (session == current && current.room == null) stopSession("Suisse Speech hat nicht rechtzeitig geantwortet.");
        }, 20_000);
    }

    private void openRoom(Session current, boolean sandbox) {
        String address = wifiAddress();
        if (address == null) {
            stopSession("Die WLAN-Verbindung ist unterbrochen.");
            return;
        }
        try {
            current.room = new RoomServer(getAssets(), address, current.languages);
            current.room.start(2500, true);
            String url = current.room.joinUrl();
            qr.setImageBitmap(qrFor(url));
            qr.setVisibility(View.VISIBLE);
            qr.requestRectangleOnScreen(new android.graphics.Rect(0, 0, qr.getWidth(), dp(240)), false);
            link.setText(url);
            transcript.setText("");
            status.setText(sandbox
                    ? "Suisse-Speech-Sandbox aktiv. Die Gäste erhalten synthetische Beispieltexte."
                    : "Der Raum hört zu. Gäste scannen den QR-Code und verwenden Kopfhörer.");
            current.microphone = new OnlineMicrophone(current.socket, issue -> handler.post(() -> {
                if (session == current) stopSession(issue);
            }));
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

    private void onSpeech(Session current, String text) {
        if (session != current || current.room == null) return;
        transcript.setText(text);
        if (current.pending.size() >= 6) {
            current.pending.removeFirst();
            status.setText("Übersetzung ist ausgelastet. Ein Abschnitt wurde übersprungen.");
        }
        current.pending.addLast(text);
        translateNext(current);
    }

    private void translateNext(Session current) {
        if (current.translation != null || current.pending.isEmpty()) return;
        String text = current.pending.removeFirst();
        current.translation = online.translate(current.translationKey, current.translationRegion,
                text, current.languages.keySet(), (result, issue) -> handler.post(() -> {
                    if (session != current) return;
                    if (!issue.isEmpty()) status.setText(issue + " Gäste können den Originaltext sehen.");
                    current.room.publish(text, result);
                    current.translation = null;
                    translateNext(current);
                }));
    }

    private void setBusy(boolean busy) {
        start.setVisibility(busy ? View.GONE : View.VISIBLE);
        stop.setVisibility(busy ? View.VISIBLE : View.GONE);
        choices.values().forEach(box -> box.setEnabled(!busy));
        speechKey.setEnabled(!busy);
        translationKey.setEnabled(!busy);
        translationRegion.setEnabled(!busy);
        if (busy) getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        else getWindow().clearFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    }

    private void stopSession(String message) {
        Session current = session;
        session = null;
        if (current != null) {
            if (current.microphone != null) current.microphone.stop();
            if (current.socket != null) current.socket.cancel();
            if (current.translation != null) current.translation.cancel();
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
}
