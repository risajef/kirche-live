## 1. Umsetzung

- [x] 1.1 Zielsprachenkatalog und Publikumsuche ergänzen [LT-02].
- [x] 1.2 Technikübersicht auf automatisch angefragte Übersetzungen umstellen [OS-04].
- [x] 1.3 Katalog, Sprachwahl, Anbietergrenzen und gleichzeitige Anzeige prüfen [LT-02, OS-04].
- [x] 1.4 Gestaltung und lokal gebündelte Schrift prüfen [OS-01].

## Nachweise

| Anforderung | Implementierung | Verifikation |
| --- | --- | --- |
| LT-02 | `public/translation-languages.js`, `public/languages.js`, `public/app.js`, `server.js`, `providers.js` | Chromium prüft 156 Menüeinträge und die Suche nach Eigenbezeichnung und Code. Zwei Gäste erhalten mit Azure gleichzeitig die gewählte Übersetzung. Die Testfälle in `test/service.test.js` prüfen Sprach-Leases und mehrere Anbieteranfragen bei grossen Sprachgruppen. |
| OS-04 | Ergebniszeilen in `public/app.js` und `public/index.html` | Chromium zeigt Japanisch und traditionelles Chinesisch beim selben Originalabschnitt in der Technikansicht. Beim Filtern allein entsteht keine Übersetzung. |
| OS-01 | `public/styles.css`, lokal gebündelte DM Sans, Schrift-Route in `server.js` | Chromium prüft Schrift, Akzentfarbe und Darstellung bei Handybreite. `npm run test:exe` prüft den binären Schriftabruf im Programm. |
