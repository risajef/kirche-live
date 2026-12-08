## Why

Host devices should see new stable releases without checking GitHub manually. Desktop operators should install a verified update directly from the browser.

## What Changes

- Android checks GitHub Releases at startup and offers the matching APK.
- Windows and Linux offer a local, authenticated install action that stages, verifies, restarts and can roll back.
- GitHub Releases use stable Android signing and publish signed desktop update metadata.

## Capabilities

- `app-updates`

## Impact

Host interfaces, packaged desktop server, Android release signing, GitHub release workflow.
