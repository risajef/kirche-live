## ADDED Requirements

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
