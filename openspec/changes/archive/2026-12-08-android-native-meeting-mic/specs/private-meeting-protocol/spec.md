## ADDED Requirements

### Requirement: MP-05 Android microphone access
The Android app SHALL obtain microphone permission from Android and use native microphone capture for private meetings. Recorded PCM SHALL enter the same incremental archive and processing pipeline as browser recordings. The app SHALL release the native microphone when capture stops, the view closes, or the app leaves the foreground.

#### Scenario: Android WebView cannot open its audio source
- **WHEN** the operator starts a private meeting recording inside the Android app
- **THEN** the Android microphone API supplies the audio without a WebView microphone request

#### Scenario: Permission or the input source is unavailable
- **WHEN** Android denies permission or does not provide a usable input source
- **THEN** the app displays a microphone-specific message and does not create an empty recording
