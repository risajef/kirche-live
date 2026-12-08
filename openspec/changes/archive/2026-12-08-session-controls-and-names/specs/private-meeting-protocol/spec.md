## ADDED Requirements

### Requirement: MP-07 Compact controls and optional session name
The private meeting view SHALL use recording, stop and upload icons with accessible labels. It SHALL offer a two-option control for Live and Precision with Live selected initially. A recording or import with a blank title SHALL be named `Sitzung-yyyy-mm-dd-hh-mm-ss` using the host's local time.

#### Scenario: A host starts an unnamed meeting
- **WHEN** the host leaves the session name blank and starts recording
- **THEN** the icon starts recording in the selected mode and the generated name is stored in the local archive

#### Scenario: A host imports audio
- **WHEN** the host imports supported audio with the session name left blank
- **THEN** the app stores the audio under the generated meeting name
