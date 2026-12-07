import { translationCatalog } from './translation-languages.js';

const speechLanguages = {
  de: ['Deutsch', 'de-DE'],
  en: ['English', 'en-US'],
  fr: ['Français', 'fr-FR'],
  uk: ['Українська', 'uk-UA'],
  ar: ['العربية', 'ar-SA'],
  es: ['Español', 'es-ES'],
  it: ['Italiano', 'it-IT'],
  pl: ['Polski', 'pl-PL'],
  'pt-PT': ['Português', 'pt-PT'],
  ro: ['Română', 'ro-RO'],
  ru: ['Русский', 'ru-RU'],
  tr: ['Türkçe', 'tr-TR'],
};

export const sourceLanguages = Object.keys(speechLanguages);
export const languages = Object.fromEntries(Object.entries(translationCatalog).map(([code, [name, nativeName]]) => {
  const locale = new Intl.Locale(code).maximize();
  const voiceLocale = locale.region ? `${locale.language}-${locale.region}` : code;
  const [label, spoken] = speechLanguages[code] || [name, voiceLocale];
  return [code, [label, spoken, name, nativeName]];
}));
