## Context

Die Publikumsansicht nutzt derzeit eine Sprachsuche mit zusätzlichem Auswahlfeld und liest nach dem Einschalten den neuesten Abschnitt vor.

## Decisions

- Nach einer kurzen Tipp-Pause wählt der Browser einen exakten oder eindeutig passenden Eintrag. Bei Mehrdeutigkeit bleiben die aktuelle Sprache und ihre Nachfrage aktiv.
- Gelesen wird ab dem Index des angeklickten Abschnitts. Der Browser spielt verfügbare Fassungen in Reihenfolge ab und wartet danach auf weitere Untertitel. Die bestehende serverseitige Sprachausgabe bleibt zuständig. Ein erneuter Klick springt zur neuen Stelle.
- Fehlende Übersetzungen werden beim Vorlesen übersprungen. Ausschalten, Sprachwechsel und Sitzungswechsel brechen alte Wiedergabe und laufende Audioabrufe ab.
