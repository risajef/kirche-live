package org.kirchelive.room;

import android.Manifest;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.app.AlertDialog;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.res.ColorStateList;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.graphics.drawable.StateListDrawable;
import android.net.ConnectivityManager;
import android.net.LinkProperties;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.InputFilter;
import android.view.Gravity;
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
import okio.ByteString;

public final class MainActivity extends Activity {
    private static final int PERMISSION_REQUEST = 1;
    private static final int MAX_TARGETS = 3;
    private final Map<String, CheckBox> choices = new LinkedHashMap<>();
    private final OnlineServices online = new OnlineServices();
    private final Handler handler = new Handler(Looper.getMainLooper());
    private TextView status;
    private TextView link;
    private TextView transcript;
    private Typeface dmSans;
    private ImageView qr;
    private Button start;
    private Button stop;
    private EditText roomTitle;
    private BackendSettings backendSettings;
    private TextView backendSummary;
    private Button settings;
    private Button compare;
    private Button meeting;
    private Button releaseNotice;
    private Call releaseCheck;
    private MeetingDialog meetingDialog;
    private AlertDialog comparison;
    private Session session;

    private static final class Session {
        final String title;
        final Map<String, String> languages;
        final ArrayDeque<Transcript> pending = new ArrayDeque<>();
        final TranslationContext context = new TranslationContext();
        final ArrayDeque<byte[]> audio = new ArrayDeque<>();
        final BackendSettings.Selection backends;
        RoomServer room;
        WebSocket socket;
        OnlineMicrophone microphone;
        Call transcription;
        Runnable cancelTranslation;

        Session(String title, Map<String, String> languages, BackendSettings.Selection backends) {
            this.title = title;
            this.languages = languages;
            this.backends = backends;
        }
    }

    private record Transcript(String text, String previous) {}

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        dmSans = getResources().getFont(R.font.dm_sans);
        ScrollView scroll = new ScrollView(this);
        scroll.setBackgroundColor(getColor(R.color.vineyard_paper));
        LinearLayout page = column();
        scroll.setFillViewport(true);
        scroll.addView(page);
        scroll.setOnApplyWindowInsetsListener((view, insets) -> {
            if (android.os.Build.VERSION.SDK_INT >= 30) {
                android.graphics.Insets bars = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
                view.setPadding(bars.left, bars.top, bars.right, bars.bottom);
            }
            return insets;
        });
        setContentView(scroll);

        LinearLayout masthead = new LinearLayout(this);
        masthead.setGravity(Gravity.CENTER_VERTICAL);
        masthead.setMinimumHeight(dp(62));
        masthead.setPadding(dp(20), dp(8), dp(20), dp(8));
        ImageView mark = new ImageView(this);
        mark.setImageResource(R.drawable.kirche_live_mark);
        LinearLayout.LayoutParams markSize = new LinearLayout.LayoutParams(dp(32), dp(32));
        markSize.setMarginEnd(dp(9));
        masthead.addView(mark, markSize);
        TextView brand = text("kirche", 20);
        brand.setFontVariationSettings("'wght' 800");
        brand.setLetterSpacing(-.04f);
        masthead.addView(brand);
        TextView live = text(" live", 20);
        live.setFontVariationSettings("'wght' 500");
        live.setLetterSpacing(-.04f);
        masthead.addView(live);
        page.addView(masthead);
        View divider = new View(this);
        divider.setBackgroundColor(getColor(R.color.vineyard_line));
        page.addView(divider, new LinearLayout.LayoutParams(-1, dp(1)));

        LinearLayout layout = column();
        layout.setPadding(dp(20), dp(16), dp(20), dp(24));
        page.addView(layout);
        TextView title = text("Live-Übersetzung", 30);
        title.setLetterSpacing(-.045f);
        title.setFontVariationSettings("'wght' 700");
        if (android.os.Build.VERSION.SDK_INT >= 28) title.setAccessibilityHeading(true);
        layout.addView(title);
        layout.addView(muted("Tischdolmetscher · Schweizerdeutsch", 15));
        addGap(layout, 14);
        meeting = action("Sitzungsprotokoll", false);
        meeting.setOnClickListener(view -> openMeeting());
        layout.addView(meeting);
        releaseNotice = action("", false);
        releaseNotice.setVisibility(View.GONE);
        layout.addView(releaseNotice);
        releaseCheck = ReleaseUpdate.check(BuildConfig.VERSION_NAME, release -> handler.post(() -> {
            if (isDestroyed() || isFinishing()) return;
            releaseNotice.setText("Update auf v" + release.version() + " verfügbar");
            releaseNotice.setVisibility(View.VISIBLE);
            releaseNotice.setEnabled(session == null);
            releaseNotice.setOnClickListener(view -> new AlertDialog.Builder(this)
                    .setTitle("Kirche Live v" + release.version())
                    .setMessage("Lade die neue APK von GitHub herunter und öffne sie zur Installation.")
                    .setPositiveButton("Herunterladen", (dialog, button) -> {
                        try {
                            startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(release.url())));
                        } catch (ActivityNotFoundException error) {
                            status.setText("Zum Herunterladen wird ein Browser benötigt.");
                        }
                    })
                    .setNegativeButton("Später", null).show());
        }));
        addGap(layout, 14);
        LinearLayout controls = card(layout);
        TextView languages = text("Zielsprachen für Raum und Vergleich", 15);
        languages.setFontVariationSettings("'wght' 680");
        controls.addView(languages);
        controls.addView(muted("Bis zu drei Sprachen", 14));
        addGap(controls, 8);
        LinearLayout first = languageRow(controls);
        addLanguage(first, "en", "English", true, true);
        addLanguage(first, "fr", "Français", true, false);
        LinearLayout second = languageRow(controls);
        addLanguage(second, "uk", "Українська", true, true);
        addLanguage(second, "es", "Español", false, false);
        LinearLayout third = languageRow(controls);
        addLanguage(third, "ar", "العربية", false, true);
        addLanguage(third, "pl", "Polski", false, false);
        addGap(controls, 10);

        TextView roomTitleLabel = text("Sitzungsname (optional)", 15);
        roomTitleLabel.setFontVariationSettings("'wght' 680");
        controls.addView(roomTitleLabel);
        addGap(controls, 4);
        roomTitle = new EditText(this);
        roomTitle.setId(View.generateViewId());
        roomTitleLabel.setLabelFor(roomTitle.getId());
        roomTitle.setSingleLine();
        roomTitle.setTypeface(dmSans);
        roomTitle.setTextSize(16);
        roomTitle.setMinHeight(dp(48));
        roomTitle.setPadding(dp(12), dp(6), dp(12), dp(6));
        StateListDrawable field = new StateListDrawable();
        field.addState(new int[]{android.R.attr.state_focused}, surface(R.color.vineyard_paper, R.color.vineyard_accent));
        field.addState(new int[]{}, surface(R.color.vineyard_paper, R.color.vineyard_field_border));
        roomTitle.setBackgroundTintList(null);
        roomTitle.setBackground(field);
        roomTitle.setFilters(new InputFilter[] { new InputFilter.LengthFilter(120) });
        roomTitle.setHint("Wird automatisch vergeben");
        controls.addView(roomTitle);
        addGap(controls, 10);
        start = action("Raum starten", true);
        start.setOnClickListener(view -> requestStart());
        controls.addView(start);
        stop = action("Raum beenden", true);
        stop.setVisibility(View.GONE);
        stop.setOnClickListener(view -> stopSession("Raum beendet."));
        controls.addView(stop);
        addGap(controls, 8);
        status = muted("Verbinde das Gastgeber-Handy und die Gäste mit demselben WLAN. Das Gastgeber-Handy braucht Internet.", 14);
        status.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        controls.addView(status);
        qr = new ImageView(this);
        qr.setContentDescription("QR-Code für Gäste");
        qr.setVisibility(View.GONE);
        LinearLayout.LayoutParams qrSize = new LinearLayout.LayoutParams(-1, dp(240));
        qrSize.topMargin = dp(8);
        controls.addView(qr, qrSize);
        link = muted("", 15);
        link.setTextIsSelectable(true);
        link.setVisibility(View.GONE);
        controls.addView(link);
        transcript = text("", 18);
        transcript.setTextIsSelectable(true);
        transcript.setVisibility(View.GONE);
        controls.addView(transcript);

        addGap(layout, 14);
        LinearLayout providers = card(layout);
        backendSettings = new BackendSettings(this);
        settings = action("Cloud-Einstellungen", false);
        settings.setOnClickListener(view -> BackendSettingsDialog.show(this, backendSettings, this::updateBackendSummary));
        providers.addView(settings);
        addGap(providers, 6);
        backendSummary = muted("", 14);
        providers.addView(backendSummary);
        updateBackendSummary();
        addGap(providers, 8);
        compare = action("Übersetzungen vergleichen", false);
        compare.setOnClickListener(view -> compareTranslations());
        providers.addView(compare);
    }

    private void updateBackendSummary() {
        try {
            var config = backendSettings.load();
            var selection = BackendSettings.selection(config);
            String configured = BackendSettings.validate(selection).isEmpty() ? "" : " · Einrichtung erforderlich";
            String provider = BackendSettings.profile(config) == BackendSettings.Profile.OPENAI ? "OpenAI" :
                    selection.speech().label() + " · " + selection.translator().label();
            backendSummary.setText(provider + configured);
        } catch (Exception error) {
            backendSummary.setText("Die Cloud-Einstellungen konnten nicht gelesen werden.");
        }
    }

    private LinearLayout column() {
        LinearLayout layout = new LinearLayout(this);
        layout.setOrientation(LinearLayout.VERTICAL);
        return layout;
    }

    private LinearLayout card(LinearLayout parent) {
        LinearLayout card = column();
        card.setBackground(surface(R.color.vineyard_paper, R.color.vineyard_line));
        card.setPadding(dp(16), dp(16), dp(16), dp(16));
        parent.addView(card);
        return card;
    }

    private GradientDrawable surface(int fill, int border) {
        GradientDrawable background = new GradientDrawable();
        background.setColor(getColor(fill));
        background.setStroke(dp(1), getColor(border));
        background.setCornerRadius(dp(3));
        return background;
    }

    private Button action(String label, boolean primary) {
        Button button = new Button(this);
        button.setText(label);
        button.setAllCaps(false);
        button.setTypeface(dmSans);
        button.setTextSize(15);
        button.setLetterSpacing(0);
        button.setFontVariationSettings("'wght' 650");
        button.setMinHeight(dp(48));
        button.setPadding(dp(12), dp(8), dp(12), dp(8));
        button.setStateListAnimator(null);
        button.setBackgroundTintList(null);
        int[][] states = {new int[]{-android.R.attr.state_enabled}, new int[]{}};
        button.setTextColor(new ColorStateList(states, new int[]{
                getColor(R.color.vineyard_muted),
                getColor(primary ? R.color.vineyard_paper : R.color.vineyard_accent)
        }));
        StateListDrawable background = new StateListDrawable();
        background.addState(states[0], surface(R.color.vineyard_pale, R.color.vineyard_line));
        background.addState(states[1], surface(primary ? R.color.vineyard_accent : R.color.vineyard_paper, R.color.vineyard_accent));
        button.setBackground(new RippleDrawable(ColorStateList.valueOf(
                primary ? 0x33FFFFFF : 0x22C42B4A), background, null));
        return button;
    }

    private LinearLayout languageRow(LinearLayout parent) {
        LinearLayout row = new LinearLayout(this);
        LinearLayout.LayoutParams spacing = new LinearLayout.LayoutParams(-1, -2);
        spacing.bottomMargin = dp(6);
        parent.addView(row, spacing);
        return row;
    }

    private void addLanguage(LinearLayout layout, String code, String label, boolean selected, boolean first) {
        CheckBox box = new CheckBox(this);
        box.setText(label);
        box.setTypeface(dmSans);
        box.setTextColor(getColor(R.color.vineyard_ink));
        box.setTextSize(15);
        box.setMinHeight(dp(48));
        box.setPadding(dp(6), dp(4), dp(6), dp(4));
        StateListDrawable background = new StateListDrawable();
        background.addState(new int[]{android.R.attr.state_checked}, surface(R.color.vineyard_pale, R.color.vineyard_line));
        background.addState(new int[]{}, surface(R.color.vineyard_paper, R.color.vineyard_line));
        box.setBackground(new RippleDrawable(ColorStateList.valueOf(0x22C42B4A), background, null));
        box.setChecked(selected);
        choices.put(code, box);
        LinearLayout.LayoutParams width = new LinearLayout.LayoutParams(0, -2, 1);
        if (first) width.setMarginEnd(dp(6));
        layout.addView(box, width);
    }

    private TextView text(String value, int size) {
        TextView text = new TextView(this);
        text.setTypeface(dmSans);
        text.setText(value);
        text.setTextColor(getColor(R.color.vineyard_ink));
        text.setTextSize(size);
        return text;
    }

    private TextView muted(String value, int size) {
        TextView text = text(value, size);
        text.setTextColor(getColor(R.color.vineyard_muted));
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

    private void openMeeting() {
        if (meetingDialog != null || session != null) return;
        try {
            meetingDialog = new MeetingDialog(this, backendSettings, online, () -> meetingDialog = null);
        } catch (IOException error) {
            status.setText("Der lokale Protokollserver konnte nicht gestartet werden.");
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (meetingDialog != null) meetingDialog.onActivityResult(requestCode, resultCode, data);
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
        if (requestCode != PERMISSION_REQUEST) {
            if (meetingDialog != null) meetingDialog.onPermissions(requestCode, results);
            return;
        }
        if (results.length != 0 && results[0] == PackageManager.PERMISSION_GRANTED) prepare();
        else status.setText("Für die Übersetzung braucht Kirche Live Zugriff auf das Mikrofon.");
    }

    private Map<String, String> selectedTargets() {
        Map<String, String> targets = new LinkedHashMap<>();
        choices.forEach((code, box) -> {
            if (box.isChecked()) targets.put(code, box.getText().toString());
        });
        return targets;
    }

    private void compareTranslations() {
        Map<String, String> targets = selectedTargets();
        if (targets.isEmpty() || targets.size() > MAX_TARGETS) {
            status.setText("Wähle eine bis drei Zielsprachen für den Vergleich.");
            return;
        }
        try {
            comparison = CompareTranslations.show(this, online, backendSettings.load(), targets);
        } catch (Exception error) {
            status.setText("Öffne die Cloud-Einstellungen und speichere sie erneut.");
        }
    }

    private void prepare() {
        if (session != null || meetingDialog != null || isFinishing() || isDestroyed()) return;
        if (wifiAddress() == null) {
            status.setText("Verbinde dieses Handy zuerst mit einem WLAN mit IPv4.");
            return;
        }
        Map<String, String> targets = selectedTargets();
        if (targets.isEmpty() || targets.size() > MAX_TARGETS) {
            status.setText("Wähle eine bis drei Zielsprachen.");
            return;
        }

        BackendSettings.Selection backends;
        try {
            backends = BackendSettings.selection(backendSettings.load());
        } catch (Exception error) {
            status.setText("Öffne die Cloud-Einstellungen und speichere sie erneut.");
            return;
        }
        String issue = BackendSettings.validate(backends);
        if (!issue.isEmpty()) {
            status.setText(issue + " Öffne die Cloud-Einstellungen.");
            return;
        }
        String title = SessionTitle.resolve("Übersetzung", roomTitle.getText().toString(), System.currentTimeMillis());
        Session current = new Session(title, targets, backends);
        roomTitle.setHint(current.title);
        session = current;
        setBusy(true);
        if (!backends.speech().streaming()) {
            openRoom(current);
            return;
        }
        status.setText("Verbindung zu Suisse Speech wird aufgebaut …");
        try {
            current.socket = online.speech(backends.speech().key(), new OnlineServices.SpeechEvents() {
                @Override public void ready() {
                    handler.post(() -> {
                        if (session == current && current.room == null) openRoom(current);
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

    private void openRoom(Session current) {
        String address = wifiAddress();
        if (address == null) {
            stopSession("Die WLAN-Verbindung ist unterbrochen.");
            return;
        }
        try {
            current.room = new RoomServer(getAssets(), address, current.languages,
                    current.backends.narration() == null ? null :
                            (text, language) -> online.narrate(current.backends.narration(), text, language));
            current.room.start(2500, true);
            String url = current.room.joinUrl();
            qr.setImageBitmap(qrFor(url));
            qr.setVisibility(View.VISIBLE);
            link.setText(url);
            link.setVisibility(View.VISIBLE);
            qr.post(() -> {
                if (session == current) qr.requestRectangleOnScreen(new android.graphics.Rect(0, 0, qr.getWidth(), qr.getHeight()), false);
            });
            var speech = current.backends.speech();
            status.setText(speech.streaming() && speech.key().startsWith("sv_test_")
                    ? "Suisse-Speech-Sandbox aktiv. Die Gäste erhalten synthetische Beispieltexte."
                    : "Der Raum hört zu. Gäste scannen den QR-Code und verwenden Kopfhörer.");
            current.microphone = new OnlineMicrophone(audioSink(current), issue -> handler.post(() -> {
                if (session == current) stopSession(issue);
            }));
        } catch (Exception error) {
            stopSession("Raum oder Mikrofon konnte nicht gestartet werden. Prüfe WLAN und Mikrofonzugriff.");
        }
    }

    private OnlineMicrophone.FrameSink audioSink(Session current) {
        if (current.backends.speech().streaming()) {
            return (pcm, size) -> current.socket.queueSize() <= WaveClips.SAMPLE_RATE * 2 * 4L
                    && current.socket.send(ByteString.of(pcm, 0, size));
        }
        WaveClips clips = new WaveClips();
        return (pcm, size) -> {
            byte[] wav = clips.add(pcm, size);
            if (wav != null) handler.post(() -> queueAudio(current, wav));
            return true;
        };
    }

    private void queueAudio(Session current, byte[] wav) {
        if (session != current) return;
        if (current.audio.size() >= 2) {
            current.audio.removeFirst();
            status.setText("Die Spracherkennung ist ausgelastet. Ein Audioabschnitt wurde übersprungen.");
        }
        current.audio.addLast(wav);
        transcribeNext(current);
    }

    private void transcribeNext(Session current) {
        if (current.transcription != null || current.audio.isEmpty()) return;
        current.transcription = online.transcribe(current.backends.speech(), current.audio.removeFirst(),
                (text, issue) -> handler.post(() -> {
                    if (session != current) return;
                    current.transcription = null;
                    if (!issue.isEmpty()) status.setText(issue);
                    else if (!text.isEmpty()) onSpeech(current, text);
                    transcribeNext(current);
                }));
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
        transcript.setVisibility(View.VISIBLE);
        if (current.pending.size() >= 6) {
            current.pending.removeFirst();
            status.setText("Übersetzung ist ausgelastet. Ein Abschnitt wurde übersprungen.");
        }
        String previous = current.backends.translator().provider() == BackendSettings.TranslatorProvider.LLM
                ? current.context.remember(text) : "";
        current.pending.addLast(new Transcript(text, previous));
        translateNext(current);
    }

    private void translateNext(Session current) {
        if (current.cancelTranslation != null || current.pending.isEmpty()) return;
        Transcript segment = current.pending.removeFirst();
        current.cancelTranslation = online.translate(current.backends.translator(),
                segment.text(), segment.previous(), current.languages.keySet(), (result, issue) -> handler.post(() -> {
                    if (session != current) return;
                    if (!issue.isEmpty()) status.setText(issue + " Gäste können den Originaltext sehen.");
                    current.room.publish(segment.text(), result);
                    current.cancelTranslation = null;
                    translateNext(current);
                }));
    }

    private void setBusy(boolean busy) {
        start.setVisibility(busy ? View.GONE : View.VISIBLE);
        stop.setVisibility(busy ? View.VISIBLE : View.GONE);
        choices.values().forEach(box -> box.setEnabled(!busy));
        roomTitle.setEnabled(!busy);
        if (!busy) roomTitle.setHint("Wird automatisch vergeben");
        settings.setEnabled(!busy);
        compare.setEnabled(!busy);
        releaseNotice.setEnabled(!busy);
        meeting.setEnabled(!busy);
        if (busy) getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        else getWindow().clearFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    }

    private void stopSession(String message) {
        Session current = session;
        session = null;
        if (current != null) {
            if (current.microphone != null) current.microphone.stop();
            if (current.socket != null) current.socket.cancel();
            if (current.transcription != null) current.transcription.cancel();
            if (current.cancelTranslation != null) current.cancelTranslation.run();
            if (current.room != null) {
                current.room.end();
                handler.postDelayed(current.room::stop, 3500);
            }
        }
        qr.setVisibility(View.GONE);
        qr.setImageDrawable(null);
        link.setText("");
        link.setVisibility(View.GONE);
        transcript.setText("");
        transcript.setVisibility(View.GONE);
        status.setText(message);
        setBusy(false);
    }

    @Override
    protected void onDestroy() {
        if (releaseCheck != null) releaseCheck.cancel();
        if (meetingDialog != null) meetingDialog.close();
        super.onDestroy();
    }

    @Override
    protected void onStop() {
        if (meetingDialog != null) meetingDialog.stopMicrophoneInBackground();
        if (comparison != null) {
            comparison.dismiss();
            comparison = null;
        }
        if (session != null) stopSession("Raum beendet. Lass die App für die Aufnahme geöffnet.");
        super.onStop();
    }
}
