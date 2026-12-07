import { randomUUID } from 'node:crypto';
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';

export function readCredentials(file) {
  try {
    return credentialUpdates(JSON.parse(readFileSync(file, 'utf8')));
  } catch (error) {
    if (error.code === 'ENOENT') return {};
    throw new Error('Die gespeicherten Anbieter-Zugangsdaten konnten nicht geladen werden.');
  }
}

export function credentialUpdates(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Ungültige Zugangsdaten.');
  const updates = {};
  for (const [name, raw] of Object.entries(input)) {
    if (typeof raw !== 'string' || raw.length > 1024) throw new Error('Ungültige Zugangsdaten.');
    const value = raw.trim();
    switch (name) {
      case 'openaiKey':
      case 'speechKey':
      case 'translatorKey':
        if (value && !/^[!-~]+$/.test(value)) throw new Error('Schlüssel dürfen keine Leer- oder Steuerzeichen enthalten.');
        if (value) updates[name] = value;
        break;
      case 'speechEndpoint':
        if (!/^https:\/\/[a-z0-9][a-z0-9-]*\.cognitiveservices\.azure\.com\/?$/i.test(value)) {
          throw new Error('Für Azure Speech wird eine HTTPS-Ressourcenadresse unter cognitiveservices.azure.com benötigt.');
        }
        updates[name] = value.replace(/\/$/, '');
        break;
      case 'translatorRegion':
        if (value && !/^[a-z][a-z0-9]{1,31}$/.test(value)) throw new Error('Gib die Azure-Region als Code ein, zum Beispiel westeurope.');
        updates[name] = value;
        break;
      default:
        throw new Error('Unbekanntes Feld für Zugangsdaten.');
    }
  }
  return updates;
}

export function providerEnvironment(base, credentials) {
  const env = { ...base };
  if (credentials.openaiKey) {
    env.OPENAI_API_KEY = credentials.openaiKey;
    env.OPENAI_STT_API_KEY = credentials.openaiKey;
    if (usesOpenAI(env)) {
      env.MT_LLM_API_KEY = credentials.openaiKey;
      env.MT_LLM_MODEL ||= 'gpt-6-luna';
    }
  }
  if (credentials.speechEndpoint) env.AZURE_SPEECH_ENDPOINT = credentials.speechEndpoint;
  if (credentials.speechKey) env.AZURE_SPEECH_KEY = credentials.speechKey;
  if (credentials.translatorKey) env.AZURE_TRANSLATOR_KEY = credentials.translatorKey;
  if (credentials.translatorRegion !== undefined) env.AZURE_TRANSLATOR_REGION = credentials.translatorRegion;
  return env;
}

function usesOpenAI(env) {
  return (env.MT_LLM_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, '') === 'https://api.openai.com/v1';
}

export function credentialStatus(env) {
  return {
    openaiConfigured: Boolean(env.OPENAI_STT_API_KEY || env.OPENAI_API_KEY || (usesOpenAI(env) && env.MT_LLM_API_KEY)),
    speechKeyConfigured: Boolean(env.AZURE_SPEECH_KEY),
    translatorKeyConfigured: Boolean(env.AZURE_TRANSLATOR_KEY),
    speechEndpoint: env.AZURE_SPEECH_ENDPOINT || '',
    translatorRegion: env.AZURE_TRANSLATOR_REGION || '',
  };
}

export function writeCredentials(file, credentials) {
  const temporary = `${file}.${randomUUID()}`;
  try {
    writeFileSync(temporary, `${JSON.stringify(credentials, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
    renameSync(temporary, file);
  } finally {
    rmSync(temporary, { force: true });
  }
}
