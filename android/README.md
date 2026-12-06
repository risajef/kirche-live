# Kirche Live für Android

Das Android-Handy in der Tischmitte erfasst **Schweizerdeutsch**. Es sendet Audio und Transkript an die in der App gewählten Cloud-Dienste. Französisch, Ukrainisch und Englisch sind vorausgewählt. Gäste treten im gemeinsamen WLAN per QR-Code bei und hören mit Kopfhörern über die lokale Stimme ihres Geräts.

## Cloud-Einstellungen

Öffne in der Technikansicht **Cloud-Einstellungen**. Transkription und Übersetzung lassen sich unabhängig einstellen. Die App speichert die Konfiguration aller Anbieter verschlüsselt auf dem Gastgeber-Handy. Beim Wechsel bleiben die hinterlegten Schlüssel erhalten. Ein Raum verwendet die Konfiguration vom Start bis zum Beenden.

| Stufe | Anbieter | Einstellungen |
| --- | --- | --- |
| Transkription | **Suisse Speech** | API-Schlüssel. Das Echtzeitmodell wählt der Anbieter. Die App sendet Schweizerdeutsch mit `de-CH`. |
| Transkription | **Microsoft Azure Speech** | Ressourcenname und Schlüssel der Speech-Ressource. Wähle **MAI-Transcribe-2.5** oder **MAI-Transcribe-2** sowie Deutsch oder automatische Spracherkennung. Wenn der Endpunkt `https://kirche-speech.cognitiveservices.azure.com` lautet, ist der Ressourcenname `kirche-speech`. |
| Übersetzung | **Microsoft Azure Translator** | Translator-Schlüssel und bei regionalen Ressourcen die Region. Ohne Kategorie gilt das Standardmodell. Eine Custom-Translator-Kategorie kann für ein eingerichtetes Modell eingetragen werden. |
| Übersetzung | **DeepL** | API-Schlüssel und Tarif des Kontos. Für API Pro stehen automatisches Routing, bevorzugte Qualität, Qualität und Geschwindigkeit zur Wahl. Die Modellverfügbarkeit kann je Sprachpaar abweichen. |

MAI verarbeitet in der App WAV-Abschnitte von etwa fünf Sekunden. Abschnitte unterhalb der Lautstärkeschwelle werden ausgelassen. Die Zeit für Transkription und Übersetzung kommt hinzu. Microsoft führt Deutsch als unterstützt. Einen eigenen Nachweis für eure Mundart gibt es hier noch nicht. Suisse Speech dokumentiert die Erkennung von Schweizerdeutsch und bleibt die vorausgewählte Option. [MAI Fast Transcription](https://learn.microsoft.com/en-us/azure/ai-services/speech-service/mai-transcribe) · [Suisse Speech](https://suisse-speech.ch/docs/speech-to-text/) · [DeepL-Modellwahl](https://developers.deepl.com/api-reference/translate/request-translation)

## Als Gastgeber starten

1. Lade im letzten erfolgreichen [Android-Build in GitHub Actions](https://github.com/risajef/kirche-live/actions/workflows/android.yml) das Artefakt **kirche-live-android** herunter. Entpacke es und installiere `kirche-live-android.apk`. Die Test-APK ist für Android 8 oder neuer gebaut und mit einem Debug-Schlüssel signiert. Wenn eine frühere Testversion wegen einer anderen Signatur nicht aktualisiert werden kann, deinstalliere diese vor der Installation.
2. Konfiguriere beide Anbieter in den Cloud-Einstellungen und speichere die Einträge. Für MAI und Azure Translator werden separate Schlüssel verwendet.
3. Verbinde alle Geräte mit demselben WLAN. Das Gastgeber-Handy benötigt Internetzugang für die APIs. Das WLAN muss IPv4 und direkte Verbindungen zwischen Geräten zulassen.
4. Wähle bis zu drei Zielsprachen und tippe auf **Raum starten**. Erlaube den Mikrofonzugriff und lass die App geöffnet. Sie hält das Display wach und beendet den Raum, wenn du sie verlässt.
5. Gäste scannen den QR-Code, schliessen Kopfhörer an und tippen nach der Sprachwahl auf **Vorlesen einschalten**. Fehlt eine lokale Stimme, bleiben die Untertitel sichtbar. Deutsch ist als Transkript verfügbar. Spanisch, Arabisch und Polnisch stehen zusätzlich zur Wahl.

## Kosten und Daten

Microsoft veröffentlicht einen Aktionspreis von USD 0.10 pro Audiostunde für MAI Transcribe 2.5 bis Ende 2026. Prüfe den Preis für deine Azure-Ressource vor dem Einsatz. Suisse Speech bietet Neukunden einmaliges Startguthaben. Danach kostet die Echtzeit-Transkription laut Preisliste CHF 2.20 pro gesendete Audiostunde (exkl. MWST). Ein Suisse-Speech-Sandbox-Schlüssel (`sv_test_…`) liefert synthetische Beispieltexte. Azure Translator F0 enthält bis zu zwei Millionen Zeichen pro Monat. Bei DeepL gilt das Kontingent des gewählten Tarifs. Übersetzung zählt je Zielsprache. Die Wiedergabe auf Gäste-Handys verursacht keine Sprachausgabe-API-Kosten. [Microsoft MAI](https://microsoft.ai/models/mai-transcribe-2-5/) · [Suisse Speech](https://suisse-speech.ch/de/pricing/) · [Azure Translator](https://azure.microsoft.com/de-de/pricing/details/translator/) · [DeepL API](https://www.deepl.com/pro-api)

Das Gastgeber-Handy sendet Audio und Text nur an die für den jeweiligen Verarbeitungsschritt gewählten Dienste. Gäste erhalten Text und Übersetzungen im lokalen WLAN. Der zufällige Raumlink dient als Zugang. Für sensible Gespräche eignet sich ein privates WLAN, da der lokale Abruf über HTTP läuft. Das Gastgeber-Handy hält bis zu 20 Abschnitte im Arbeitsspeicher und verwirft sie beim Beenden.

## APK bauen

Mit JDK 17 und Android SDK 35 auf Linux oder in GitHub Actions:

```sh
cd android
./gradlew :app:testDebugUnitTest :app:assembleDebug
```

Die APK liegt unter `app/build/outputs/apk/debug/app-debug.apk`. Die Tests simulieren die Anbieteranfragen und prüfen die getrennte Auswahl der Schlüssel. Der Workflow prüft zusätzlich die Signatur und die Gastoberfläche in der APK.
