# Kirche Live für Android

Das Gastgeber-Handy nimmt Deutsch auf und übersetzt lokal. Vosk verarbeitet das Mikrofon, Google ML Kit übersetzt den erkannten Text mit den Offline-Modellen von Google Translate. Für diese Verarbeitung brauchst du weder API-Schlüssel noch ein kostenpflichtiges Kontingent. Das deutsche Vosk-Modell steckt in der APK. ML Kit lädt die Modelle für die gewählten Zielsprachen beim ersten Raumstart herunter und speichert sie auf dem Gastgeber-Handy. Mit installierten Modellen reicht für den Betrieb das gemeinsame WLAN, auch ohne Internetzugang. [Vosk-Modell und Lizenz](https://alphacephei.com/vosk/models) · [ML Kit für Android](https://developers.google.com/ml-kit/language/translation/android) · [Google Translate](https://translate.google.com/)

## Als Gastgeber starten

1. Lade im letzten erfolgreichen [Android-Build in GitHub Actions](https://github.com/risajef/kirche-live/actions/workflows/android.yml) das Artefakt **kirche-live-android** herunter. Entpacke es und installiere `kirche-live-android.apk` auf dem Gastgeber-Handy. Die APK ist für Android 8 oder neuer erstellt und mit einem Debug-Schlüssel für den Probelauf signiert.
2. Verbinde alle Geräte mit demselben WLAN. Das WLAN braucht IPv4 und muss direkte Verbindungen zwischen Geräten zulassen. Wenn ein Gästenetz Verbindungen zwischen Teilnehmern blockiert, benötigt ihr ein anderes gemeinsames WLAN.
3. Öffne die App, wähle eine bis drei Zielsprachen und tippe auf **Raum starten**. Erlaube den Mikrofonzugriff. Plane beim ersten Start Internetzugang und Zeit für den Modelldownload ein. Lass die App im Vordergrund. Sie hält das Display wach und beendet den Raum, wenn du sie verlässt.
4. Zeige den QR-Code. Gäste öffnen ihn im Browser, schliessen Kopfhörer an, wählen ihre Sprache und tippen auf **Vorlesen einschalten**. Jedes Gerät spricht mit seiner lokal installierten Stimme. Ist im Browser keine lokale Stimme verfügbar, bleiben die Untertitel sichtbar. Installiere bei Bedarf die Stimme vorher in den Geräteeinstellungen.

Die erste Version bietet als Zielsprachen Englisch, Französisch, Spanisch, Ukrainisch, Arabisch und Polnisch. Deutsch ist zusätzlich als Original verfügbar. Vosk erkennt deutsche Sprache in Abschnitten. Kurze Pausen zwischen Sätzen helfen. Die Qualität bei Schweizerdeutsch, Abstand zum Mikrofon oder gleichzeitig sprechenden Personen sollte im Raum geprüft werden.

Die App sendet Text und Übersetzungen an Gäste im lokalen WLAN. Sie spielt selbst keine Übersetzung ab und verschickt keine Audiodaten an Gäste. Der zufällige Raumlink ist der Zugang zum Raum. Nutze für sensible Gespräche ein privates WLAN, da die lokale Verbindung per HTTP läuft. Die letzten 20 Texte liegen im Arbeitsspeicher und werden beim Beenden verworfen.

## APK bauen

Mit JDK 17 und Android SDK 35 auf Linux oder in GitHub Actions:

```sh
cd android
./prepare-model.sh
./gradlew :app:assembleDebug
```

Das APK liegt unter `app/build/outputs/apk/debug/app-debug.apk`. Der Workflow prüft Signatur, Gastoberfläche und mitgeliefertes Vosk-Modell. Der Modelldownload ist in `prepare-model.sh` per SHA-256 fixiert.
