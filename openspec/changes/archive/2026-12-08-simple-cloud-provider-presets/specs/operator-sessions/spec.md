## ADDED Requirements

### Requirement: OS-07 Basic provider presets
The browser host settings SHALL offer an OpenAI preset with one API key and an Azure preset with a Speech endpoint, Speech key and Translator key. The saved choice SHALL set the default transcription, translation and server narration provider. The advanced settings SHALL retain the option to use provider choices from the environment and configure the Translator region.

#### Scenario: The host switches between presets
- **WHEN** the host saves one preset and later selects the other
- **THEN** each preset's stored credentials remain available and the new choice supplies the defaults for subsequent recordings
