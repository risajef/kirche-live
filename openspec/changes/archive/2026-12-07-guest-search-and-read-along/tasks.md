## 1. Umsetzung und Prüfung

- [x] 1.1 Direkte Spracheingabe und Mehrdeutigkeit umsetzen [LT-02].
- [x] 1.2 Vorlesen ab angeklicktem Abschnitt, Sprung und Abbruch umsetzen [LT-05].
- [x] 1.3 Automatische Auswahl und fortlaufende Wiedergabe im Browser prüfen [LT-02, LT-05].

## Nachweise

| Anforderung | Implementierung | Verifikation |
| --- | --- | --- |
| LT-02 | Spracheingabe in `public/index.html` und automatische Auswahl in `public/app.js` | Chromium prüft die automatische Auswahl nach Sprachcode, deutscher Bezeichnung und Eigenbezeichnung. Nach einer mehrdeutigen Suche bleibt Deutsch aktiv und es wird keine Sprachmeldung gesendet. |
| LT-05 | Anklickbare Untertitel und Wiedergabe ab Abschnittsindex in `public/app.js` | Chromium prüft Einstieg bei einem älteren Abschnitt, das Überspringen eines Abschnitts ohne Übersetzung, die Wiedergabe eines neuen Folgeabschnitts, einen Sprung und das Ausschalten. |
