## ADDED Requirements

### Requirement: OS-05 Recognisable translation session names
The host SHALL be able to provide an optional name for a new translation session. If the name is blank, the host SHALL use `Übersetzung-yyyy-mm-dd-hh-mm-ss` in the host's local time. The desktop archive SHALL retain new session names and display a name derived from the original creation time for older sessions without a stored name.

#### Scenario: The host starts without a selected session
- **WHEN** a recording or upload automatically creates a translation session
- **THEN** the generated name appears in the archive and remains available after restarting

#### Scenario: The host names a new translation session
- **WHEN** the host creates a session with a custom name
- **THEN** the host interface displays that name

### Requirement: OS-06 Translation comparison starts on request
The browser comparison SHALL send its text to Azure Translator and the configured language model only when the host submits the comparison. Browser live recordings SHALL continue to translate using audience demand.

#### Scenario: The comparison has selected languages when a recording starts
- **WHEN** the host starts a browser recording with the default comparison languages selected
- **THEN** the live room transcribes and only translates to languages requested by the audience
