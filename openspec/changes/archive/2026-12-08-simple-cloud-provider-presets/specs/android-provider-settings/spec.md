## ADDED Requirements

### Requirement: AP-03 Azure preset with separate service keys
The simple provider settings SHALL offer OpenAI and Azure. Selecting Azure SHALL show a Speech endpoint, a Speech key and a Translator key. Azure Speech SHALL use the Speech key for transcription and narration. Azure Translator SHALL use the Translator key. Region and model overrides SHALL be available in advanced settings.

#### Scenario: The host switches to Azure
- **WHEN** the host saves the Azure preset and starts a room
- **THEN** Speech and Translator use their respective keys and the saved OpenAI key remains available for switching back
