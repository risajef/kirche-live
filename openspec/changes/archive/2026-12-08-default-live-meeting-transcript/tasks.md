## 1. Implementation and verification

- [x] 1.1 Default to live transcription and keep incoming text visible (MP-06). Chromium with simulated microphone input showed text before stop and preserved it after reopening.
- [x] 1.2 Use speech sections and retain original timestamps and audio (MP-06). `npm test` checks PCM offsets in `test/segments.test.js` and transcript storage and drafting in `test/long-meeting-modes.test.js`.
- [x] 1.3 Verify packaging and export (MP-06). Chromium checked text export and archived audio with pauses. `npm run test:exe` checked the default mode and packaged assets. Android unit tests and release assembly passed, and the APK contains both segmenter modules.
