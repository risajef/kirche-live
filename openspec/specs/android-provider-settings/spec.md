# android-provider-settings Specification

## Purpose
Let an Android host configure the app with one provider credential and retain access to specialist providers when needed.

## Requirements

### Requirement: AP-01 Single-key provider preset
Selecting OpenAI SHALL use one encrypted API key for speech recognition, translation, meeting drafts and optional audience narration, with working default models.

#### Scenario: A new host saves an OpenAI key
- **WHEN** the host selects OpenAI and enters a key without modifying advanced settings
- **THEN** each supported cloud operation uses that key and its corresponding default model

### Requirement: AP-02 Advanced settings and compatibility
The app SHALL hide model overrides and separate provider settings behind an Advanced Settings control. An existing individually configured installation SHALL keep its working choices after an app update.

#### Scenario: The host changes or switches provider configuration
- **WHEN** a host opens advanced settings or switches the selected profile
- **THEN** existing credentials and model overrides remain available and changes apply to newly started sessions

#### Scenario: The host requires speaker diarization
- **WHEN** the host explicitly enables Azure for final speaker diarization
- **THEN** only the diarization step uses the configured Azure Speech resource while the OpenAI preset still handles the other operations

### Requirement: AP-03 Azure preset with separate service keys
The simple provider settings SHALL offer OpenAI and Azure. Selecting Azure SHALL show a Speech endpoint, a Speech key and a Translator key. Azure Speech SHALL use the Speech key for transcription and narration. Azure Translator SHALL use the Translator key. Region and model overrides SHALL be available in advanced settings.

#### Scenario: The host switches to Azure
- **WHEN** the host saves the Azure preset and starts a room
- **THEN** Speech and Translator use their respective keys and the saved OpenAI key remains available for switching back
