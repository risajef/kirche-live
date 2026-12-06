const demo = {
  de: ['Herzlich willkommen zum Gottesdienst.', 'Heute sprechen wir über Hoffnung.', 'Schön, dass ihr hier seid.'],
  en: ['Welcome to our service.', 'Today we are talking about hope.', 'We are glad you are here.'],
  fr: ['Bienvenue à notre célébration.', 'Aujourd’hui, nous parlons d’espérance.', 'Nous sommes heureux de vous accueillir.'],
  uk: ['Ласкаво просимо на богослужіння.', 'Сьогодні ми говоримо про надію.', 'Ми раді, що ви тут.'],
};

function required(env, name) {
  if (!env[name]) throw new Error(`Bitte ${name} konfigurieren.`);
  return env[name];
}

async function post(fetcher, url, headers, body, signal) {
  const response = await fetcher(url, {
    method: 'POST', headers, body,
    signal: AbortSignal.any([signal, AbortSignal.timeout(12_000)]),
    redirect: 'error',
  });
  if (!response.ok) throw new Error(`Anbieter antwortet mit HTTP ${response.status}.`);
  return response.json();
}

function multipartTranscription(fetcher, { endpoint, key, model, name = model }) {
  return {
    name,
    async run({ audio, source, signal }) {
      const form = new FormData();
      form.set('file', new Blob([audio], { type: 'audio/wav' }), 'clip.wav');
      form.set('model', model);
      form.set('language', source.split('-')[0]);
      const result = await post(fetcher, `${endpoint}/audio/transcriptions`, { Authorization: `Bearer ${key}` }, form, signal);
      if (typeof result.text !== 'string') throw new Error('Unerwartete Antwort der Transkription.');
      return result.text.trim();
    },
  };
}

// Adapters take one independent WAV clip or one confirmed transcript per call.
export function createProviders(env, fetcher = fetch) {
  const mode = env.APP_MODE || 'demo';
  if (mode === 'demo') {
    return {
      mode,
      sttName: 'Beispieltext',
      mtName: 'Beispielübersetzung',
      async transcribe({ index }) {
        return demo.de[index % demo.de.length];
      },
      async translate({ index, targets }) {
        return Object.fromEntries(targets.map(language => [language, demo[language][index % demo.de.length]]));
      },
    };
  }
  if (mode !== 'live') throw new Error('APP_MODE muss demo oder live sein.');

  const stt = env.STT_PROVIDER || 'azure-mai';
  const mt = env.MT_PROVIDER || 'azure-translator';
  const adapters = {
    'azure-mai': () => {
      const endpoint = required(env, 'AZURE_SPEECH_ENDPOINT').replace(/\/$/, '');
      const key = required(env, 'AZURE_SPEECH_KEY');
      const model = env.AZURE_SPEECH_MODEL || 'MAI-Transcribe-2.5';
      return {
        name: model,
        async run({ audio, locale, signal }) {
          const form = new FormData();
          form.set('audio', new Blob([audio], { type: 'audio/wav' }), 'clip.wav');
          form.set('definition', JSON.stringify({
            locales: [locale],
            enhancedMode: { enabled: true, model },
          }));
          const result = await post(fetcher, `${endpoint}/speechtotext/transcriptions:transcribe?api-version=2025-10-15`,
            { 'Ocp-Apim-Subscription-Key': key }, form, signal);
          if (!Array.isArray(result.combinedPhrases)) throw new Error('Unerwartete Antwort der Transkription.');
          return result.combinedPhrases.map(phrase => phrase.text).join(' ').trim();
        },
      };
    },
    groq: () => multipartTranscription(fetcher, {
      endpoint: 'https://api.groq.com/openai/v1',
      key: required(env, 'GROQ_API_KEY'),
      model: 'whisper-large-v3-turbo',
      name: 'Groq Whisper Large v3 Turbo',
    }),
    'openai-compatible': () => multipartTranscription(fetcher, {
      endpoint: required(env, 'STT_BASE_URL').replace(/\/$/, ''),
      model: required(env, 'STT_MODEL'),
      key: required(env, 'STT_API_KEY'),
    }),
  };

  const translators = {
    'azure-translator': () => {
      const url = new URL('/translate', env.AZURE_TRANSLATOR_ENDPOINT || 'https://api.cognitive.microsofttranslator.com');
      const headers = {
        'Content-Type': 'application/json',
        'Ocp-Apim-Subscription-Key': required(env, 'AZURE_TRANSLATOR_KEY'),
      };
      if (env.AZURE_TRANSLATOR_REGION) headers['Ocp-Apim-Subscription-Region'] = env.AZURE_TRANSLATOR_REGION;
      return {
        name: 'Azure Translator',
        async run({ text, source, targets, signal }) {
          const requestUrl = new URL(url);
          requestUrl.searchParams.set('api-version', '3.0');
          requestUrl.searchParams.set('from', source);
          for (const target of targets) requestUrl.searchParams.append('to', target);
          const result = await post(fetcher, requestUrl, headers, JSON.stringify([{ Text: text }]), signal);
          if (!Array.isArray(result[0]?.translations)) throw new Error('Unerwartete Antwort der Übersetzung.');
          return Object.fromEntries(result[0].translations.map(({ to, text: translated }) => [to, translated]));
        },
      };
    },
    libretranslate: () => {
      const endpoint = required(env, 'LIBRETRANSLATE_URL').replace(/\/$/, '');
      return {
        name: 'LibreTranslate',
        async run({ text, source, targets, signal }) {
          const results = await Promise.allSettled(targets.map(async target => {
            const result = await post(fetcher, `${endpoint}/translate`, { 'Content-Type': 'application/json' },
              JSON.stringify({
                q: text, source: source === 'pt-PT' ? 'pt' : source, target: target === 'pt-PT' ? 'pt' : target,
                format: 'text', api_key: env.LIBRETRANSLATE_KEY || undefined,
              }), signal);
            return [target, result.translatedText];
          }));
          return Object.fromEntries(results.filter(result => result.status === 'fulfilled').map(result => result.value));
        },
      };
    },
  };

  if (!Object.hasOwn(adapters, stt) || !Object.hasOwn(translators, mt)) throw new Error('Unbekannter Anbieter in STT_PROVIDER oder MT_PROVIDER.');
  const speech = adapters[stt]();
  const translation = translators[mt]();
  return { mode, sttName: speech.name, mtName: translation.name, transcribe: speech.run, translate: translation.run };
}
