## 1. Implementation

- [x] 1.1 Implement background version checks and host notices (UP-01).
- [x] 1.2 Install and verify desktop replacements with restart and rollback (UP-02).
- [x] 1.3 Configure stable Android signing and desktop release metadata (UP-03).

## 2. Verification

- [x] 2.1 Exercise release detection, corrupt update rejection, authenticated restart gating and rollback in `test/desktop-update.test.js`; run executable startup checks and the real Windows and Linux binary update flows (UP-01, UP-02).
- [x] 2.2 Verify Android release parsing in `ReleaseUpdateTest`, build the release APK and inspect its version and certificate (UP-01, UP-03).
