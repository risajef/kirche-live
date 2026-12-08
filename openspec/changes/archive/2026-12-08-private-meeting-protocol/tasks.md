## 1. Implementation

- [x] 1.1 Protect meeting storage and routes from guest access (MP-01).
- [x] 1.2 Support recording, upload, MAI diarization, correction, optional LLM drafting and export (MP-02).
- [x] 1.3 Bundle the shared responsive interface and provide desktop start instructions (MP-03).

## 2. Verification

- [x] 2.1 Run the private access and simulated provider tests in `test/meeting-protocol.test.js` and `MeetingServerTest.java` (MP-01, MP-02).
- [x] 2.2 Exercise recording, playback, editing, draft review and export in the mobile-width browser flow using a simulated microphone and provider (MP-02).
- [x] 2.3 Run `test:exe` on Windows and Linux and verify the Android APK signature and bundled assets (MP-03).
