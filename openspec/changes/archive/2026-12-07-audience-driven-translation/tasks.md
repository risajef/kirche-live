## 1. Server und Publikum

- [x] 1.1 Live-Abschnitte unabhängig von aktiven Sprachen transkribieren und nur nachgefragte Sprachen übersetzen [LT-01, LT-02, LT-03].
- [x] 1.2 Sprachwahl, Pings, Wechsel und Ablauf in der Publikumsansicht anbinden [LT-02, LT-03].
- [x] 1.3 Explizite Aufträge bei Datei-Uploads erhalten [LT-04].

## 2. Verifikation

- [x] 2.1 Integrationstests zu fehlender Nachfrage, gemeinsamem Sprachbedarf, Wechsel, verspäteten und abgelaufenen Pings durchführen [LT-01–LT-04].
- [x] 2.2 Zwei Gastansichten mit Sprachwechsel im Browser verifizieren und die Spezifikation validieren [LT-02, LT-03].

## Nachweise

| Anforderung | Implementierung | Verifikation |
| --- | --- | --- |
| LT-01 | Annahme, Transkription und Untertitelversand in `server.js` | `npm test`, Testfall `LT-01–LT-03 live subtitles follow audience leases without translating earlier audio`. Live-Browsertest mit OpenAI und Übersetzungszähler auf null vor der Nachfrage. |
| LT-02 | Sprachwahl in `public/app.js`, Abschnittsgrenze und gemeinsame Übersetzungsanfrage in `server.js` | Derselbe Testfall prüft den Wechsel während eines laufenden Abschnitts und gemeinsame Nachfrage. Zwei Chromium-Gäste prüfen die Auswahl und dass ältere Abschnitte im Original bleiben. |
| LT-03 | Pings und Freigabe in `public/app.js`, Sequenz und Ablauf in `server.js` | Derselbe Testfall prüft Verlängerung, Wechsel, verspätete Meldungen und Ablauf. Ein Chromium-Test mit beschleunigter Uhr prüft die automatische Erneuerung. |
| LT-04 | Feste Zielsprachen für Datei-Aufträge in `public/app.js` und `server.js` | `npm test`, Testfall `LT-04 file processing translates for the operator and retains the original on a translation failure`. |
