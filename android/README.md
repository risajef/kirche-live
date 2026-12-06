# Kirche Live für Android

Das Android-Handy in der Tischmitte erfasst **Schweizerdeutsch**. Suisse Speech transkribiert die Mundart zu hochdeutschem Text. Azure Translator übersetzt diesen online, standardmässig nach **Französisch, Ukrainisch und Englisch**. Gäste öffnen den Raum im gemeinsamen WLAN per QR-Code und hören den Text mit der lokalen Stimme ihres eigenen Geräts über Kopfhörer. [Suisse Speech für Schweizerdeutsch](https://suisse-speech.ch/docs/speech-to-text/) · [Azure Translator](https://learn.microsoft.com/de-de/azure/ai-services/translator/text-translation/overview)

## Als Gastgeber starten

1. Lade im letzten erfolgreichen [Android-Build in GitHub Actions](https://github.com/risajef/kirche-live/actions/workflows/android.yml) das Artefakt **kirche-live-android** herunter. Entpacke es und installiere `kirche-live-android.apk` auf dem Gastgeber-Handy. Die Test-APK ist für Android 8 oder neuer gebaut und mit einem Debug-Schlüssel signiert. Wenn eine frühere Testversion wegen einer anderen Signatur nicht aktualisiert werden kann, deinstalliere diese vor der Installation.
2. Erstelle einen Live-API-Schlüssel bei Suisse Speech und einen Schlüssel für **Azure Translator F0**. Trage beide in der Android-App ein. Nutzt du eine regionale Azure-Translator-Ressource, trage auch ihre Region ein, etwa `westeurope`. Die App hält die Schlüssel im Gastgeberprozess. [Suisse-Speech-Schlüssel](https://suisse-speech.ch/docs/authentication/) · [Azure Translator einrichten](https://learn.microsoft.com/de-de/azure/ai-services/translator/text-translation/quickstart/rest-api)
3. Verbinde alle Geräte mit demselben WLAN. Das Gastgeber-Handy benötigt Internetzugang für beide APIs. Das WLAN muss IPv4 und direkte Verbindungen zwischen Geräten zulassen. Ein Gästenetz mit Teilnehmerisolation eignet sich dafür nicht.
4. Wähle bis zu drei Zielsprachen und tippe auf **Raum starten**. Erlaube den Mikrofonzugriff und lass die App geöffnet. Sie hält das Display wach und beendet den Raum, wenn du sie verlässt.
5. Gäste scannen den QR-Code, schliessen Kopfhörer an und tippen nach der Sprachwahl auf **Vorlesen einschalten**. Bei fehlender lokaler Stimme bleiben die Untertitel sichtbar. Deutsch ist als Transkript verfügbar. Spanisch, Arabisch und Polnisch stehen zusätzlich zur Wahl.

## Kosten und Daten

Suisse Speech bietet Neukunden einmaliges Startguthaben. Danach kostet die Echtzeit-Transkription laut aktueller Preisliste CHF 2.20 pro gesendete Audiostunde (exkl. MWST). Ein Sandbox-Schlüssel (`sv_test_…`) liefert synthetische Beispieltexte. Für die Prüfung mit echter Mundart brauchst du einen Live-Schlüssel. Suisse Speech zählt die gesendeten Audiosekunden, einschliesslich Pausen. Azure Translator F0 enthält bis zu zwei Millionen Zeichen pro Monat. Der Text zählt je gewählter Zielsprache. Die Wiedergabe auf den Gäste-Handys verursacht keine Sprachausgabe-API-Kosten. [Suisse-Speech-Preise](https://suisse-speech.ch/de/pricing/) · [Azure-Translator-Tarife](https://azure.microsoft.com/de-de/pricing/details/translator/)

Das Gastgeber-Handy überträgt Audio an Suisse Speech und den erkannten Text an Azure Translator. Gäste erhalten Text und Übersetzungen über HTTP im lokalen WLAN. Der zufällige Raumlink dient als Zugang. Nutze für sensible Gespräche ein privates WLAN. Das Gastgeber-Handy hält bis zu 20 Abschnitte im Arbeitsspeicher und verwirft sie beim Beenden.

## APK bauen

Mit JDK 17 und Android SDK 35 auf Linux oder in GitHub Actions:

```sh
cd android
./gradlew :app:testDebugUnitTest :app:assembleDebug
```

Die APK liegt unter `app/build/outputs/apk/debug/app-debug.apk`. Die Tests simulieren den Schweizerdeutsch-Audiostream und die Übersetzungsantworten. Der Workflow prüft zusätzlich die Signatur und die Gastoberfläche in der APK.
