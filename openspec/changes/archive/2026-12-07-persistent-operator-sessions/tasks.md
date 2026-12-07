## 1. Umsetzung

- [x] 1.1 Technikansicht verdichten und Anmeldung, Geräteauswahl, Pegel und Schlüssel anbinden [OS-01].
- [x] 1.2 Sitzungsarchiv, fortlaufende Aufnahme und Audioartefakte implementieren [OS-02].
- [x] 1.3 Festen Publikumslink und Sprachübersicht anbinden [OS-03, OS-04].
- [x] 1.4 Web-Uploads auf Sprachnachfrage umstellen [LT-04].

## 2. Verifikation

- [x] 2.1 API- und Browsertests mit Sitzungswechsel, Neustart, Fortsetzung und Publikumsansicht durchführen [OS-01–OS-04, LT-04].
- [x] 2.2 OpenSpec validieren und Nachweise archivieren.

## Nachweise

| Anforderung | Implementierung | Verifikation |
| --- | --- | --- |
| OS-01 | `public/index.html`, `public/styles.css`, `public/app.js` | Chromium prüft einmaliges Entsperren, Flaggen, aufklappbare Schlüssel, automatische Gerätesuche und Pegel vor dem Start sowie die schmale Ansicht. |
| OS-02 | `session-store.js`, Sitzungs- und Aufnahme-Endpunkte in `server.js` | `npm test`, Testfall `OS-02–OS-04, LT-04 local sessions keep audio, language history and speech across pause and restart`. Chromium prüft Aufnahmefortsetzung, Upload, Wiederauswahl und Originalton nach einem Serverneustart. |
| OS-03 | `/listen` und `/api/live/events` in `server.js`, Publikumsansicht in `public/app.js` | Derselbe Integrationstest prüft Wartezustand und Auswahl. Chromium prüft den Wechsel der veröffentlichten Sitzung unter derselben Adresse. Die LAN-Adresse liefert HTTP 200. |
| OS-04 | Sprach-Leases und persistierter Sprachverlauf in `server.js` und `session-store.js` | Derselbe Integrationstest prüft aktuelle und frühere Sprachen. Chromium prüft beide Listen nach dem Sprachwechsel. |
| LT-04 | Upload in `public/app.js` und Nachfragefilter in `server.js` | Derselbe Integrationstest prüft Upload mit und ohne Sprachnachfrage. Der bestehende Testfall zur Technikübersetzung prüft die kompatible API mit festen Zielsprachen. |
