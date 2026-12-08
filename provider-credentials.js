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
      case 'preset':
        if (!['openai', 'azure', 'custom'].includes(value)) throw new Error('Wähle Azure oder OpenAI.');
        updates[name] = value;
        break;
      case 'speechEndpoint': {
        if (!/^https:\/\/(?:[a-z0-9][a-z0-9-]*\.cognitiveservices\.azure\.com|[a-z0-9]+\.api\.cognitive\.microsoft\.com)\/?$/i.test(value)) {
          throw new Error('Gib einen gültigen Azure-Speech-HTTPS-Endpunkt ein.');
        }
        updates[name] = new URL(value).origin;
        break;
      }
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
  env.PROVIDER_PRESET = credentials.preset || 'custom';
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
  if (env.PROVIDER_PRESET === 'openai') {
    env.STT_PROVIDER = 'openai';
    env.MT_PROVIDER = 'llm';
    env.MT_LLM_BASE_URL = 'https://api.openai.com/v1';
    delete env.MT_LLM_AUTH_HEADER;
    env.MT_LLM_MODEL = (usesOpenAI(base) && base.MT_LLM_MODEL) || 'gpt-6-luna';
    env.MT_LLM_API_KEY = credentials.openaiKey || base.OPENAI_API_KEY || base.OPENAI_STT_API_KEY ||
      (usesOpenAI(base) ? base.MT_LLM_API_KEY : undefined);
  } else if (env.PROVIDER_PRESET === 'azure') {
    env.STT_PROVIDER = 'azure-mai';
    env.MT_PROVIDER = 'azure-translator';
  }
  return env;
}

function usesOpenAI(env) {
  return (env.MT_LLM_BASE_URL || 'https://api.openai.com/v1').replace(/\/+$/, '') === 'https://api.openai.com/v1';
}

export function credentialStatus(env) {
  return {
    preset: env.PROVIDER_PRESET || 'custom',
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
