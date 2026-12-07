## Context

Die Web-App verarbeitet Audio nacheinander über die vorhandene Raum-API und verteilt Untertitel über Server-Sent Events. Die HTTP-API für bestehende Clients sowie der Datei-Upload unterstützen fest vorgegebene Zielsprachen.

## Decisions

- Web-Live-Räume aktivieren bedarfsgesteuerte Übersetzung. Die Publikumsansicht startet im Original und meldet eine gewählte Zielsprache sofort und danach alle zehn Sekunden. Damit löst das Öffnen des Links allein keinen kostenpflichtigen Übersetzungsaufruf aus.
- Der Server speichert pro Tab eine Sprachwahl mit 30 Sekunden Gültigkeit. Eine Sequenznummer verhindert, dass ein verspäteter Ping einen jüngeren Sprachwechsel oder ein Verlassen rückgängig macht. Die Wahl der Originalsprache und das Schliessen geben die bisherige Sprache frei, falls der Server die Meldung empfängt.
- Die Übersetzung verwendet die Schnittmenge aus den bei der Annahme des Abschnitts und unmittelbar vor der Übersetzungsanfrage aktiven Sprachen. Der Server stellt dem Client den nächsten Abschnittsindex bereit. Frühere Abschnitte werden nie rückwirkend übersetzt.
- Datei-Uploads gelten als expliziter Übersetzungsauftrag der Technik. Bestehende API-Aufrufer können weiterhin fest vorgegebene Zielsprachen verwenden.

## Risks / Trade-offs

- Mobilbrowser können Pings im Hintergrund verzögern. Bei Rückkehr meldet der Tab die aktuelle Sprache erneut.
- Wenn ein Gast eine Sprache auswählt, während ein Abschnitt schon transkribiert wird, beginnt seine Übersetzung beim Folgeabschnitt.
