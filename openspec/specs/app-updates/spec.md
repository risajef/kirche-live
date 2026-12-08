# app-updates Specification

## Purpose
Notify hosts about stable releases and install trustworthy desktop updates without losing access to local recordings or settings.

## Requirements

### Requirement: UP-01 Stable release notification
The Android app and packaged desktop server SHALL check for a newer published stable release in the background. An unavailable connection SHALL allow normal startup. Release notices SHALL be confined to host interfaces.

#### Scenario: A newer release is published
- **WHEN** a host starts an older supported installation
- **THEN** Android offers its APK and the desktop operator can install the corresponding platform update

### Requirement: UP-02 Verified desktop installation
The desktop host SHALL require local operator authorization, verify the release signature and binary digest, and install the update between active recordings and processing tasks. The helper SHALL restart the server, confirm its health and restore the previous binary if the new one does not start. Local settings and session files SHALL be preserved.

#### Scenario: A valid update is installed
- **WHEN** the operator clicks install and the host is idle
- **THEN** the desktop server installs the verified binary and becomes available again at the same address

#### Scenario: A download is invalid or startup fails
- **WHEN** package verification or the new server's health check fails
- **THEN** the previous binary remains in use or is restored

### Requirement: UP-03 Release signing and versioning
The release workflow SHALL derive platform versions from a common release tag, use a stable Android certificate and publish signed metadata for the Windows and Linux update payloads.

#### Scenario: A stable tag is published
- **WHEN** a release is built
- **THEN** each shipped binary reports that version and each linked update asset is verified before installation
