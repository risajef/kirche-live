## ADDED Requirements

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
