## Context

Die Web-Technikansicht koppelte Aufnahme und Raum. Das Publikum teilte einen Link mit einer zufälligen Raum-ID. Abgelaufene Sprachwünsche wurden im Speicher verwaltet.

## Decisions

- Eine lokale SQLite-Datenbank speichert Sitzungen, Audioabschnitte und Vorlesedateien. Abschnitte werden fortlaufend nummeriert. Ein akzeptierter Audioclip wird vor dem Anbieteraufruf gespeichert.
- Eine ausgewählte Sitzung hat eine Laufzeitansicht und kann aufnahmebereit oder aktiv sein. Die Technik wählt sie nach einem Serverneustart bewusst aus. Ein Wechsel ist bei pausierter Aufnahme möglich.
- Der feste Pfad `/listen` folgt der ausgewählten Sitzung. Die Technik nutzt für Mikrofonzugriff localhost und der Publikumslink zeigt auf die LAN-Adresse. Der Signalpegel wird aus dem gewählten Eingang lokal im Browser ermittelt.
- Die Anmeldung nutzt das bestehende Kennwort. Der Browser hält die Freigabe im Technik-Tab, während Betreiber-Endpunkte weiter authentifiziert bleiben.
- Das Archiv zeigt bereits erzeugte Übersetzungen. Der Server fordert für alte Abschnitte keine neuen Textübersetzungen an.
