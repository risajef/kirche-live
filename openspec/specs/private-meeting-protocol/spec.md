# private-meeting-protocol Specification

## Purpose
Let a host on Windows, Linux or Android record a meeting, review speaker-labelled audio and prepare private minutes on the host device.

## Requirements

### Requirement: MP-01 Private access
The application SHALL limit meeting recordings, transcripts, edits and exports to the host device and require operator authorization. Public room endpoints SHALL have no access to meeting data.

#### Scenario: A guest opens a public room
- **WHEN** the operator creates a private meeting
- **THEN** the guest receives no meeting audio, speaker labels or transcript

### Requirement: MP-02 Speaker-labelled archive
The application SHALL store a continuous recording on the host and use MAI-Transcribe 2.5 diarization to produce timestamped speaker turns. The operator SHALL be able to replay the audio, correct speaker assignments and names, save notes and reopen or export a meeting.

#### Scenario: A meeting recording is processed
- **WHEN** the operator records or imports supported audio and requests analysis
- **THEN** the app stores the recording, shows the detected speaker turns and lets the operator replay the audio at their timestamps

#### Scenario: Azure analysis fails
- **WHEN** the speech service rejects a saved recording
- **THEN** the app keeps the recording and lets the operator retry

#### Scenario: The operator requests draft minutes
- **WHEN** the operator requests a draft from a saved speaker-labelled transcript
- **THEN** the configured language model receives the transcript and returns decisions, tasks and open issues with source references for review before the operator adds them to the notes

### Requirement: MP-03 Self-hosting and launch instructions
Windows, Linux and Android SHALL be able to host sessions without another host device. Android and desktop SHALL use the same responsive meeting interface. The desktop server and package SHALL show where to open the operator and local meeting interfaces and how guests can join.

#### Scenario: An operator starts a desktop executable
- **WHEN** the desktop server starts
- **THEN** it displays the operator and meeting URLs and the guest URL or the setting required for LAN access
