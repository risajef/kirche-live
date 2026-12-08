# Kirche Live für Android

Das Android-Handy in der Tischmitte erfasst **Schweizerdeutsch**. Es sendet Audio und Transkript an die in der App gewählten Cloud-Dienste. Französisch, Ukrainisch und Englisch sind vorausgewählt. Gäste treten im gemeinsamen WLAN per QR-Code bei und hören mit Kopfhörern über die lokale Stimme ihres Geräts.

## Cloud-Einstellungen

Öffne in der Technikansicht **Cloud-Einstellungen**. Transkription und Übersetzung lassen sich unabhängig einstellen. Die App speichert die Konfiguration aller Anbieter verschlüsselt auf dem Gastgeber-Handy. Beim Wechsel bleiben die hinterlegten Schlüssel erhalten. Ein Raum verwendet die Konfiguration vom Start bis zum Beenden.

| Stufe | Anbieter | Einstellungen |
| --- | --- | --- |
| Transkription | **Suisse Speech** | API-Schlüssel. Das Echtzeitmodell wählt der Anbieter. Die App sendet Schweizerdeutsch mit `de-CH`. |
| Transkription | **Microsoft Azure Speech** | Ressourcenname und Schlüssel der Speech-Ressource. Wähle **MAI-Transcribe-2.5** oder **MAI-Transcribe-2** sowie Deutsch oder automatische Spracherkennung. Wenn der Endpunkt `https://kirche-speech.cognitiveservices.azure.com` lautet, ist der Ressourcenname `kirche-speech`. |
| Transkription | **OpenAI-kompatibel** | HTTPS-Basis-URL, Modell, API-Schlüssel und optionaler Sprachcode. Der Anbieter braucht einen `/audio/transcriptions`-Endpunkt für WAV. |
| Übersetzung | **Microsoft Azure Translator** | Translator-Schlüssel und bei regionalen Ressourcen die Region. Ohne Kategorie gilt das Standardmodell. Eine Custom-Translator-Kategorie kann für ein eingerichtetes Modell eingetragen werden. |
| Übersetzung | **DeepL** | API-Schlüssel und Tarif des Kontos. Für API Pro stehen automatisches Routing, bevorzugte Qualität, Qualität und Geschwindigkeit zur Wahl. Die Modellverfügbarkeit kann je Sprachpaar abweichen. |
| Übersetzung | **OpenAI-kompatibles LLM** | HTTPS-Basis-URL, Modell oder Deployment-Name und API-Schlüssel für einen `/chat/completions`-Endpunkt. |

MAI und kompatible Transkriptionsanbieter verarbeiten in der App WAV-Abschnitte von etwa fünf Sekunden. Abschnitte unterhalb der Lautstärkeschwelle werden ausgelassen. Die Zeit für Transkription und Übersetzung kommt hinzu. Microsoft führt Deutsch als unterstützt. Einen eigenen Nachweis für eure Mundart gibt es hier noch nicht. Suisse Speech dokumentiert die Erkennung von Schweizerdeutsch und bleibt die vorausgewählte Option. [MAI Fast Transcription](https://learn.microsoft.com/en-us/azure/ai-services/speech-service/mai-transcribe) · [Suisse Speech](https://suisse-speech.ch/docs/speech-to-text/) · [DeepL-Modellwahl](https://developers.deepl.com/api-reference/translate/request-translation)

## Als Gastgeber starten

1. Lade `kirche-live-android.apk` unter **Assets** auf der Seite [GitHub Releases](https://github.com/risajef/kirche-live/releases/latest) herunter und installiere sie. Die Release-APK ist für Android 8 oder neuer gebaut und verwendet den dauerhaften Release-Schlüssel. Beim Start zeigt die App neuere stabile Versionen an. Mit **Herunterladen** öffnest du die APK auf GitHub. Danach bestätigt und installiert Android die Aktualisierung.
2. Konfiguriere beide Anbieter in den Cloud-Einstellungen und speichere die Einträge. Für MAI und Azure Translator werden separate Schlüssel verwendet.
3. Verbinde alle Geräte mit demselben WLAN. Das Gastgeber-Handy benötigt Internetzugang für die APIs. Das WLAN muss IPv4 und direkte Verbindungen zwischen Geräten zulassen.
4. Wähle bis zu drei Zielsprachen und tippe auf **Raum starten**. Erlaube den Mikrofonzugriff und lass die App geöffnet. Sie hält das Display wach und beendet den Raum, wenn du sie verlässt.
5. Gäste scannen den QR-Code, schliessen Kopfhörer an und tippen nach der Sprachwahl auf **Vorlesen einschalten**. Fehlt eine lokale Stimme, bleiben die Untertitel sichtbar. Deutsch ist als Transkript verfügbar. Spanisch, Arabisch und Polnisch stehen zusätzlich zur Wahl.

## Privates Sitzungsprotokoll

Öffne **Sitzungsprotokoll** in der App. Das Handy startet dafür einen lokalen Server und zeigt dieselbe Oberfläche wie Windows und Linux. Du kannst bis zu vier Stunden mit dem Mikrofon aufnehmen oder WAV, MP3, FLAC und Ogg im Präzisionsmodus importieren. **Live** zeigt ein vorläufiges Transkript während der Aufnahme. **Präzise** speichert die Aufnahme lokal, bis du die Sprecherzuordnung startest.

Speichere in den Cloud-Einstellungen die **Azure-Speech-Ressource** und ihren Schlüssel. Für **Sprecher zuordnen** verwendet das Protokoll MAI-Transcribe 2.5. Die in den Cloud-Einstellungen ausgewählte Spracherkennung gilt für den Live-Raum. Das Protokoll behält Originalaudio, Sprecherzuordnung und Notizen im privaten App-Speicher. Tippe auf eine Zeitmarke, um die betreffende Stelle abzuspielen. Beim Textexport wählst du den Zielordner über die Android-Dateiauswahl.

Für einen optionalen Entwurf hinterlegst du auch die Daten des **OpenAI-kompatiblen LLMs**. Erst beim Anfordern des Entwurfs erhält es das Transkript. Der QR-Code des Live-Raums führt zur Publikumsansicht. [Anforderungen an das Protokoll](../openspec/specs/private-meeting-protocol/spec.md)

## Übersetzungen vergleichen

1. Hinterlege die Zugangsdaten für **Microsoft Azure Translator** und **OpenAI-kompatibles LLM** in den Cloud-Einstellungen. Speichere danach. Du kannst weiterhin frei auswählen, welcher Dienst im Live-Raum verwendet wird.
2. Wähle im Hauptfenster die Zielsprachen, tippe auf **Übersetzungen vergleichen** und füge einen kurzen Transkriptausschnitt ein. Optional gibst du die vorherigen Sätze als Kontext mit.
3. Tippe auf **Vergleichen**. Beide Dienste erhalten denselben Ausschnitt. Nur das LLM erhält den vorherigen Kontext. Die App zeigt beide Antworten und ihre Antwortzeiten. Der Vergleich erzeugt API-Aufrufe bei beiden Anbietern.

Für OpenAI lautet die Basis-URL `https://api.openai.com/v1`. Bei Azure OpenAI v1 wählst du **Azure-Authentifizierung (api-key)** und verwendest den Deployment-Namen als Modell. Basis-URLs enthalten keine Route wie `/chat/completions` oder `/audio/transcriptions`. Du kannst zu jedem Anbieter wechseln, der das jeweilige API-Format unterstützt. Die Sprachvorgabe `de` ist für generisches STT vorausgefüllt. Lass sie leer, wenn der Dienst die Sprache automatisch erkennen soll, oder trage einen unterstützten Sprachcode ein.

Im Live-Raum sieht das LLM zusätzlich bis zu 1’200 Zeichen aus vorherigen Transkriptabschnitten. Es soll nur den neuen Abschnitt übersetzen und Namen, Zahlen und Bibelstellen erhalten. Kann eine Übersetzung nicht gelesen werden, bleibt der Originaltext für die Gäste sichtbar.

## Kosten und Daten

Microsoft veröffentlicht einen Aktionspreis von USD 0.10 pro Audiostunde für MAI Transcribe 2.5 bis Ende 2026. Prüfe den Preis für deine Azure-Ressource vor dem Einsatz. Suisse Speech bietet Neukunden einmaliges Startguthaben. Danach kostet die Echtzeit-Transkription laut Preisliste CHF 2.20 pro gesendete Audiostunde (exkl. MWST). Ein Suisse-Speech-Sandbox-Schlüssel (`sv_test_…`) liefert synthetische Beispieltexte. Azure Translator F0 enthält bis zu zwei Millionen Zeichen pro Monat. Bei DeepL gilt das Kontingent des gewählten Tarifs. Übersetzung zählt je Zielsprache. Die Wiedergabe auf Gäste-Handys verursacht keine Sprachausgabe-API-Kosten. [Microsoft MAI](https://microsoft.ai/models/mai-transcribe-2-5/) · [Suisse Speech](https://suisse-speech.ch/de/pricing/) · [Azure Translator](https://azure.microsoft.com/de-de/pricing/details/translator/) · [DeepL API](https://www.deepl.com/pro-api)

Das Gastgeber-Handy sendet Audio und Text nur an die für den jeweiligen Verarbeitungsschritt gewählten Dienste. Gäste erhalten Text und Übersetzungen im lokalen WLAN. Der zufällige Raumlink dient als Zugang. Für sensible Gespräche eignet sich ein privates WLAN, da der lokale Abruf über HTTP läuft. Das Gastgeber-Handy hält bis zu 20 Abschnitte im Arbeitsspeicher und verwirft sie beim Beenden.

## APK bauen

Mit Node.js, JDK 17 und Android SDK 35 auf Linux oder in GitHub Actions:

```sh
npm ci
cd android
./gradlew :app:testDebugUnitTest :app:assembleDebug
```

Die APK liegt unter `app/build/outputs/apk/debug/app-debug.apk`. Die Tests simulieren die Anbieteranfragen und prüfen die getrennte Auswahl der Schlüssel. Der Workflow prüft zusätzlich die Signatur und die Gastoberfläche in der APK.
