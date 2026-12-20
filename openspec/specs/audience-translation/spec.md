# audience-translation Specification

## Purpose
Die Web-Publikumsansicht soll Gästen die freie Sprachwahl ermöglichen und die Kosten von Live-Übersetzungen an die tatsächliche Nachfrage koppeln. Das Original bleibt für die Technik und das Publikum verfügbar.

## Requirements

### Requirement: LT-01 Transkription unabhängig von der Nachfrage
Kirche Live SHALL jeden angenommenen Live-Audioabschnitt auch dann transkribieren und als Original veröffentlichen, wenn keine Zielsprache aktiv ist. Ohne aktive Zielsprache MUST der Server den Übersetzungsanbieter überspringen.

#### Scenario: Keine Nachfrage nach einer Zielsprache
- **WHEN** niemand eine Zielsprache angefordert hat und der Server einen Sprachabschnitt annimmt
- **THEN** der Server transkribiert und veröffentlicht das Original ohne Übersetzungsanfrage

### Requirement: LT-02 Sprachwahl ab dem nächsten Abschnitt
Gäste SHALL in der Web-Publikumsansicht aus mindestens 100 Zielsprachen wählen können, wenn ein normaler Live-Webraum ausgewählt ist. Das Eingabefeld SHALL deutsche Namen, Eigenbezeichnungen und Sprachcodes finden. Eine exakte oder eindeutig passende Eingabe SHALL nach kurzer Tipp-Pause automatisch die Zielsprache aktivieren. Der Server MUST eine neu gewählte Zielsprache ab dem nächsten nach der Wahl angenommenen Live-Audioabschnitt berücksichtigen. Pro Abschnitt und Zielsprache MUST die Übersetzung für alle Gäste gemeinsam erzeugt werden.

#### Scenario: Neue Sprache während eines Abschnitts
- **WHEN** ein Gast eine Zielsprache anfordert, während ein Abschnitt bereits verarbeitet wird
- **THEN** die neue Zielsprache wird frühestens für den nächsten angenommenen Abschnitt übersetzt

#### Scenario: Mehrere Gäste wählen dieselbe Sprache
- **WHEN** mindestens zwei Gäste dieselbe Zielsprache aktiv halten
- **THEN** der Server fordert einmal die Übersetzung pro Abschnitt und Sprache an und stellt sie allen Interessierten bereit

#### Scenario: Gast findet eine Sprache im Katalog
- **WHEN** ein Gast nach dem deutschen Namen, dem Namen in der Zielsprache oder dem Sprachcode sucht
- **THEN** eine eindeutige Sprache wird direkt gewählt
- **AND** bei mehrdeutiger Eingabe ändert sich die aktive Sprache nicht

### Requirement: LT-03 Anwesenheit auf Zeit
Die Publikumsansicht SHALL eine gewählte Zielsprache regelmässig per Ping aktiv halten. Der Server MUST die Nachfrage des einzelnen Gasts nach spätestens 30 Sekunden ohne Ping beenden. Ein bestätigter Wechsel oder ein bestätigtes Verlassen MUST dessen bisherige Nachfrage sofort beenden. Bereits eingereichte Übersetzungsanfragen dürfen fertig werden.

#### Scenario: Ein Gast geht und ein weiterer liest mit
- **WHEN** ein Gast die Sprache verlässt und ein weiterer Gast diese Sprache aktiv hält
- **THEN** der Server übersetzt weitere Abschnitte für diese Sprache

#### Scenario: Letzter Gast sendet keinen weiteren Ping
- **WHEN** die letzte Nachfrage für eine Sprache abläuft
- **THEN** der Server fordert keine weitere Übersetzung für diese Sprache an und transkribiert weiter

### Requirement: LT-04 Web-Datei-Upload folgt der Sprachnachfrage
Ein Datei-Upload der Web-Technikansicht SHALL an die gewählte Sitzung angehängt werden. Die Übersetzung SHALL dieselben Sprachanfragen wie eine Mikrofonaufnahme verwenden. Bestehende API-Aufrufer können weiterhin feste Zielsprachen angeben.

#### Scenario: Web-Upload ohne Publikum
- **WHEN** die Technik eine Datei hochlädt und keine Zielsprache angefragt ist
- **THEN** die App speichert die Audioabschnitte und transkribiert sie im Original

#### Scenario: Web-Upload mit Publikum
- **WHEN** eine Zielsprache während des Uploads nachgefragt wird
- **THEN** neue Abschnitte werden auch in diese Sprache übersetzt

#### Scenario: Upload ohne Publikum
- **WHEN** ein bestehender API-Aufrufer einen Datei-Raum mit festen Zielsprachen anlegt und Abschnitte hochlädt
- **THEN** die API liefert die Übersetzungen in diesen Sprachen auch ohne Publikumsanfragen

### Requirement: LT-05 Vorlesen ab einem Untertitel
In der Publikumsansicht SHALL die Auswahl eines übersetzten Untertitels das Vorlesen bei diesem Abschnitt starten. Danach SHALL die App die folgenden verfügbaren Untertitel derselben Sprache in Reihenfolge vorlesen und auf neue Abschnitte warten.

#### Scenario: Gast steigt bei einem älteren Abschnitt ein
- **WHEN** der Gast auf einen übersetzten Abschnitt klickt
- **THEN** die Wiedergabe beginnt dort, überspringt davor liegende Abschnitte und fährt mit den darauffolgenden Übersetzungen fort

#### Scenario: Gast springt oder schaltet aus
- **WHEN** der Gast einen anderen Untertitel anklickt oder das Vorlesen ausschaltet
- **THEN** die bisherige Wiedergabe und ihr laufender Abruf werden abgebrochen

### Requirement: LT-06 Kontinuierliche und anpassbare Wiedergabe
Die Publikumsansicht SHALL den nächsten verfügbaren Server-Sprachabschnitt während der aktuellen Wiedergabe vorbereiten. Das automatische Vorlesetempo SHALL bei mehreren wartenden Abschnitten bis auf 1,5-fache Geschwindigkeit ansteigen und nach dem Aufholen zum normalen Tempo zurückkehren. Gäste SHALL das Tempo auch manuell einstellen können. Dies gilt für Server- und lokale Stimmen; kein verfügbarer Abschnitt wird übersprungen. Bei Server-Sprachdateien SHALL die Tonhöhe bei automatischem oder manuellem Tempowechsel erhalten bleiben.

#### Scenario: Wartende Abschnitte
- **WHEN** während der Wiedergabe weitere Abschnitte eintreffen
- **THEN** der nächste Abschnitt wird vorbereitet und das automatische Tempo passt sich dem Rückstand an
- **AND** die gewählte feste Geschwindigkeit hat Vorrang

Prüfnachweis: `test/read-along.test.js` prüft die automatische und manuelle Geschwindigkeit und die aktivierte Tonhöhenkorrektur des Media-Players.

### Requirement: LT-07 Besucher anhand ihrer IP verwalten
Die authentifizierte Technikansicht SHALL verbundene Besucher nach der Netzwerk-IP des Servers gruppieren, die Verbindungsanzahl und die aktuell gemeldeten Sprachen mit der Anzahl der Besucher pro Sprache anzeigen (einschliesslich Originalsprache) und eine IP für die gewählte Sitzung entfernen oder wieder zulassen können. Das Entfernen SHALL bestehende Besucherverbindungen und Sprachmeldungen beenden sowie neue Besucherzugriffe derselben IP bis zur Freigabe oder zum Sitzungswechsel abweisen. Die IP-Liste MUST nur der authentifizierten Technik zugänglich sein.

#### Scenario: Technik entfernt eine IP
- **WHEN** die Technik eine verbundene IP entfernt
- **THEN** deren Besucher werden getrennt und können nach der Freigabe wieder beitreten
- **AND** die authentifizierte Technik bleibt verbunden

#### Scenario: Mehrere Gäste wählen Sprachen unter derselben IP
- **WHEN** Gäste unter derselben IP die Originalsprache oder eine Übersetzung auswählen
- **THEN** die Technik sieht die Sprachen mit der Anzahl aktiver Sprachmeldungen, ohne dass die Originalsprache eine Übersetzung auslöst
- **AND** Sprachwechsel, Abmeldungen und abgelaufene Sprachmeldungen aktualisieren die Übersicht

Prüfnachweis: `test/service.test.js` prüft Authentifizierung, IP-Sperre, Wiederverbindung, Freigabe und Sprachmeldungen einschliesslich Originalsprache und Ablauf (LT-07).
