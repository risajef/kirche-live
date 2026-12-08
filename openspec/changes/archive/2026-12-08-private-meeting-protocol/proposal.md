## Why

Die Technik soll Sitzungen mit Sprecherzuordnung protokollieren können. Computer und Android müssen ihren jeweiligen Server selbst starten können.

## What Changes

- Eine gemeinsame responsive Protokollansicht erfasst Audio, ordnet Beiträge per MAI-Transcribe 2.5 zu und speichert Korrekturen auf dem Gastgebergerät.
- Der Protokollmodus ist nur am Gastgebergerät erreichbar und erscheint niemals im Publikumsraum.
- Desktop-Pakete zeigen Startbefehl, Technikadresse, Protokolladresse und Publikumsadresse.
- Android behält den eingebauten Publikumsserver und stellt die Protokollansicht über einen separaten lokalen Server bereit.

## Capabilities

- `private-meeting-protocol`

## Impact

Desktop-Server, Android-Host, gemeinsame Web-Assets, Azure Speech, Desktop-Pakete.
