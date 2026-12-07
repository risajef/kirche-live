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

import okhttp3.HttpUrl;

final class BackendSettings {
    private static final String ALIAS = "kirche-live-backends-v1";
    private static final String ENTRY = "configuration";
    private static final String CIPHER = "AES/GCM/NoPadding";
    private static final int IV_BYTES = 12;
    private final SharedPreferences preferences;

    static final String OPENAI_BASE = "https://api.openai.com/v1";

    enum SpeechProvider { SUISSE, AZURE, COMPATIBLE }
    enum TranslatorProvider { AZURE, DEEPL, LLM }

    record Endpoint(String baseUrl, String model, String key, boolean azureKey) {
        HttpUrl route(String service, String operation) {
            return HttpUrl.get(baseUrl).newBuilder().addPathSegment(service).addPathSegment(operation).build();
        }
    }

    record Speech(SpeechProvider provider, String key, String model, String resource, String locale, Endpoint endpoint) {
        String label() { return streaming() ? "Suisse Speech Echtzeit" : model; }
        boolean streaming() { return provider == SpeechProvider.SUISSE; }
    }

    record Translator(TranslatorProvider provider, String key, String region, String category, boolean pro,
                      String model, Endpoint endpoint) {
        String label() {
            return switch (provider) {
                case AZURE -> "Azure Translator";
                case DEEPL -> "DeepL";
                case LLM -> model.isEmpty() ? "LLM" : "LLM · " + model;
            };
        }
    }

    record Selection(Speech speech, Translator translator) {}

    BackendSettings(Context context) {
        preferences = context.getSharedPreferences("backends", Context.MODE_PRIVATE);
    }

    static Selection selection(JSONObject data) {
        Speech speech = switch (data.optString("speech")) {
            case "azure" -> new Speech(SpeechProvider.AZURE, data.optString("azureSpeechKey"),
                    data.optString("azureModel", "MAI-Transcribe-2.5"), data.optString("azureResource"),
                    data.optString("azureLocale", "de"), null);
            case "compatible" -> {
                Endpoint endpoint = endpoint(data, "compatibleStt");
                yield new Speech(SpeechProvider.COMPATIBLE, endpoint.key(), endpoint.model(), "",
                        data.optString("compatibleSttLocale", "de"), endpoint);
            }
            default -> new Speech(SpeechProvider.SUISSE, data.optString("suisseKey"), "", "", "", null);
        };
        TranslatorProvider provider = switch (data.optString("translator")) {
            case "deepl" -> TranslatorProvider.DEEPL;
            case "llm" -> TranslatorProvider.LLM;
            default -> TranslatorProvider.AZURE;
        };
        return new Selection(speech, translator(data, provider));
    }

    static Translator translator(JSONObject data, TranslatorProvider provider) {
        return switch (provider) {
            case AZURE -> new Translator(provider, data.optString("azureTranslatorKey"),
                    data.optString("azureRegion"), data.optString("azureCategory"), false, "", null);
            case DEEPL -> new Translator(provider, data.optString("deepLKey"), "", "",
                    data.optBoolean("deepLPro"), data.optString("deepLModel"), null);
            case LLM -> {
                Endpoint endpoint = endpoint(data, "llm");
                yield new Translator(provider, endpoint.key(), "", "", false, endpoint.model(), endpoint);
            }
        };
    }

    private static Endpoint endpoint(JSONObject data, String prefix) {
        return new Endpoint(data.optString(prefix + "Base", OPENAI_BASE), data.optString(prefix + "Model"),
                data.optString(prefix + "Key"), data.optBoolean(prefix + "AzureKey"));
    }

    private static boolean validKey(String key) {
        return key.matches("[!-~]{1,512}");
    }

    static String validate(Selection configuration) {
        Speech speech = configuration.speech();
        if (!validKey(speech.key())) return "Trage den Schlüssel für die Spracherkennung ein.";
        if (speech.provider() == SpeechProvider.AZURE && !speech.resource().matches("[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?")) {
            return "Trage den Azure-Speech-Ressourcennamen ein. Beispiel: kirche-speech.";
        }
        if (speech.provider() == SpeechProvider.COMPATIBLE) {
            String issue = validateEndpoint(speech.endpoint(), "Spracherkennung");
            if (!issue.isEmpty()) return issue;
            if (!speech.locale().isEmpty() && !speech.locale().matches("[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*")) {
                return "Prüfe den Sprachcode für die Spracherkennung.";
            }
        }
        return validateTranslator(configuration.translator());
    }

    static String validateTranslator(Translator translator) {
        if (!validKey(translator.key())) return "Trage den Schlüssel für " + (translator.provider() == TranslatorProvider.LLM ? "das LLM" : translator.label()) + " ein.";
        if (translator.provider() == TranslatorProvider.AZURE && !translator.region().matches("[a-z0-9-]{0,40}")) {
            return "Prüfe die Azure-Translator-Region.";
        }
        return translator.provider() == TranslatorProvider.LLM ? validateEndpoint(translator.endpoint(), "LLM-Übersetzung") : "";
    }

    private static String validateEndpoint(Endpoint endpoint, String service) {
        HttpUrl url = HttpUrl.parse(endpoint.baseUrl());
        if (url == null || !url.isHttps() || !url.username().isEmpty() || !url.password().isEmpty()
                || url.query() != null || url.fragment() != null) {
            return "Trage für " + service + " eine HTTPS-Basis-URL ohne Zugangsdaten und URL-Parameter ein.";
        }
        return endpoint.model().isEmpty() ? "Trage einen Modellnamen für " + service + " ein." : "";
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
