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

### Requirement: MP-04 Private meeting modes and long audio
The private protocol SHALL offer Live and Precision modes on desktop and Android. Hosts SHALL be able to record or import supported audio for at least two hours into one meeting. The host SHALL persist audio incrementally, and precision analysis SHALL retain meeting-wide timestamps when dividing audio into separate requests.

#### Scenario: The host records in Live mode
- **WHEN** the microphone captures an audio segment in Live mode
- **THEN** the host saves the audio locally and displays provisional transcript segments during the recording

#### Scenario: The host records or imports in Precision mode
- **WHEN** the host records or imports a two-hour meeting and requests speaker analysis
- **THEN** the host archives the audio as one meeting and submits contiguous windows to the provider with their meeting-wide playback offsets

#### Scenario: The provider cannot identify speakers across windows
- **WHEN** separate analysis windows use the same provider speaker ID
- **THEN** labels remain distinguishable until an operator corrects the assignments

### Requirement: MP-05 Android microphone access
The Android app SHALL obtain microphone permission from Android and use native microphone capture for private meetings. Recorded PCM SHALL enter the same incremental archive and processing pipeline as browser recordings. The app SHALL release the native microphone when capture stops, the view closes, or the app leaves the foreground.

#### Scenario: Android WebView cannot open its audio source
- **WHEN** the operator starts a private meeting recording inside the Android app
- **THEN** the Android microphone API supplies the audio without a WebView microphone request

#### Scenario: Permission or the input source is unavailable
- **WHEN** Android denies permission or does not provide a usable input source
- **THEN** the app displays a microphone-specific message and does not create an empty recording

### Requirement: MP-06 Follow the meeting while recording
New microphone recordings SHALL default to Live mode. In Live mode, the app SHALL submit short speech sections during recording and make the transcript visible without stopping the recording. The original local recording SHALL include audio between the transcribed sections and the transcript SHALL remain usable after the session.

#### Scenario: A host starts a private meeting recording
- **WHEN** the host begins recording with the default mode
- **THEN** transcribed text appears while the microphone is still recording

#### Scenario: A host pauses while speaking
- **WHEN** the speech segmenter detects a pause or reaches the maximum segment length
- **THEN** the app submits the saved speech section with its original meeting timestamp

#### Scenario: A host stops a live recording
- **WHEN** the host ends the recording
- **THEN** the emitted transcript remains readable and is available for export and drafting

### Requirement: MP-07 Compact controls and optional session name
The private meeting view SHALL use recording, stop and upload icons with accessible labels. It SHALL offer a two-option control for Live and Precision with Live selected initially. A recording or import with a blank title SHALL be named `Sitzung-yyyy-mm-dd-hh-mm-ss` using the host's local time.

#### Scenario: A host starts an unnamed meeting
- **WHEN** the host leaves the session name blank and starts recording
- **THEN** the icon starts recording in the selected mode and the generated name is stored in the local archive

#### Scenario: A host imports audio
- **WHEN** the host imports supported audio with the session name left blank
- **THEN** the app stores the audio under the generated meeting name
