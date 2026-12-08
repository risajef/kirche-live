## Why

Some Android WebViews report that they cannot start the microphone even when the app can access it directly.

## What Changes

- Capture private meeting audio through Android's microphone API inside the Android app.
- Reuse the existing incremental recording and transcription pipeline.
- Release the microphone promptly and distinguish an unavailable source from denied permission.

## Capabilities

- `private-meeting-protocol`
