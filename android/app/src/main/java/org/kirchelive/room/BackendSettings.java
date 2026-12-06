package org.kirchelive.room;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.IOException;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyStore;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

final class BackendSettings {
    private static final String ALIAS = "kirche-live-backends-v1";
    private static final String ENTRY = "configuration";
    private static final String CIPHER = "AES/GCM/NoPadding";
    private static final int IV_BYTES = 12;
    private final SharedPreferences preferences;

    record Speech(boolean azure, String key, String model, String resource, String locale) {
        String label() { return azure ? model : "Suisse Speech Echtzeit"; }
    }

    record Translator(boolean deepL, String key, String region, String category, boolean pro, String model) {
        String label() { return deepL ? "DeepL" : "Azure Translator"; }
    }

    record Selection(Speech speech, Translator translator) {}

    BackendSettings(Context context) {
        preferences = context.getSharedPreferences("backends", Context.MODE_PRIVATE);
    }

    static Selection selection(JSONObject data) {
        boolean azure = "azure".equals(data.optString("speech"));
        boolean deepL = "deepl".equals(data.optString("translator"));
        return new Selection(
                new Speech(azure, data.optString(azure ? "azureSpeechKey" : "suisseKey"),
                        data.optString("azureModel", "MAI-Transcribe-2.5"),
                        data.optString("azureResource"), data.optString("azureLocale", "de")),
                new Translator(deepL, data.optString(deepL ? "deepLKey" : "azureTranslatorKey"),
                        data.optString("azureRegion"), data.optString("azureCategory"),
                        data.optBoolean("deepLPro"), data.optString("deepLModel")));
    }

    static boolean validKey(String key) {
        return key.matches("[!-~]{1,512}");
    }

    static String validate(Selection configuration) {
        Speech speech = configuration.speech();
        Translator translator = configuration.translator();
        if (!validKey(speech.key()) || !validKey(translator.key())) {
            return "Trage die Schlüssel der gewählten Anbieter ein.";
        }
        if (speech.azure() && !speech.resource().matches("[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?")) {
            return "Trage den Azure-Speech-Ressourcennamen ein. Beispiel: kirche-speech.";
        }
        if (!translator.deepL() && !translator.region().matches("[a-z0-9-]{0,40}")) {
            return "Prüfe die Azure-Translator-Region.";
        }
        return "";
    }

    JSONObject load() throws GeneralSecurityException, IOException, JSONException {
        String stored = preferences.getString(ENTRY, "");
        if (stored.isEmpty()) return new JSONObject();
        byte[] envelope = Base64.decode(stored, Base64.NO_WRAP);
        if (envelope.length <= IV_BYTES) throw new IOException("Ungültige Einstellungen.");
        byte[] iv = new byte[IV_BYTES];
        ByteBuffer.wrap(envelope).get(iv);
        Cipher cipher = Cipher.getInstance(CIPHER);
        cipher.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, iv));
        byte[] plain = cipher.doFinal(envelope, IV_BYTES, envelope.length - IV_BYTES);
        return new JSONObject(new String(plain, StandardCharsets.UTF_8));
    }

    void save(JSONObject data) throws GeneralSecurityException, IOException {
        Cipher cipher = Cipher.getInstance(CIPHER);
        cipher.init(Cipher.ENCRYPT_MODE, key());
        byte[] iv = cipher.getIV();
        if (iv.length != IV_BYTES) throw new IOException("Verschlüsselung fehlgeschlagen.");
        byte[] encrypted = cipher.doFinal(data.toString().getBytes(StandardCharsets.UTF_8));
        byte[] envelope = ByteBuffer.allocate(iv.length + encrypted.length).put(iv).put(encrypted).array();
        if (!preferences.edit().putString(ENTRY, Base64.encodeToString(envelope, Base64.NO_WRAP)).commit()) {
            throw new IOException("Speichern fehlgeschlagen.");
        }
    }

    private SecretKey key() throws GeneralSecurityException, IOException {
        KeyStore store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        if (store.getKey(ALIAS, null) instanceof SecretKey existing) return existing;
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build());
        return generator.generateKey();
    }
}
