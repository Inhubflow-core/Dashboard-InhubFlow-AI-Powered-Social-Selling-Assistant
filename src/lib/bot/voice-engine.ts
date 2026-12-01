import type { BotLocale } from "@/lib/bot/i18n";

export interface NeuralVoiceOption {
  id: string;
  label: string;
  region: string;
  gender: "male" | "female";
  tier?: "multilingual" | "regional";
}

/**
 * Voces neuronales verificadas 100% gratuitas ($0, sin tarjeta ni API key).
 * Las voces MultilingualNeural son la generación más reciente y conversacional
 * y hablan español, inglés y portugués con prosodia mucho más humana.
 */
export const NEURAL_VOICES_BY_LOCALE: Record<BotLocale, NeuralVoiceOption[]> = {
  es: [
    { id: "en-US-BrianMultilingualNeural", label: "Brian (Joven · 3 idiomas)", region: "Multilingüe", gender: "male", tier: "multilingual" },
    { id: "fr-FR-RemyMultilingualNeural", label: "Remy (Joven · Enérgica)", region: "Multilingüe", gender: "male", tier: "multilingual" },
    { id: "en-AU-WilliamMultilingualNeural", label: "William (Joven · Fresca)", region: "Multilingüe", gender: "male", tier: "multilingual" },
    { id: "it-IT-GiuseppeMultilingualNeural", label: "Giuseppe (Joven · Expresiva)", region: "Multilingüe", gender: "male", tier: "multilingual" },
    { id: "es-MX-JorgeNeural", label: "Jorge", region: "México", gender: "male", tier: "regional" },
    { id: "es-CO-GonzaloNeural", label: "Gonzalo", region: "Colombia", gender: "male", tier: "regional" },
    { id: "es-AR-TomasNeural", label: "Tomás", region: "Argentina", gender: "male", tier: "regional" },
    { id: "es-ES-AlvaroNeural", label: "Álvaro", region: "España", gender: "male", tier: "regional" },
    { id: "en-US-EmmaMultilingualNeural", label: "Emma (3 idiomas)", region: "Multilingüe", gender: "female", tier: "multilingual" },
  ],
  "pt-BR": [
    { id: "en-US-BrianMultilingualNeural", label: "Brian (Jovem · 3 idiomas)", region: "Multilíngue", gender: "male", tier: "multilingual" },
    { id: "fr-FR-RemyMultilingualNeural", label: "Remy (Jovem · Energética)", region: "Multilíngue", gender: "male", tier: "multilingual" },
    { id: "en-AU-WilliamMultilingualNeural", label: "William (Jovem · Fresca)", region: "Multilíngue", gender: "male", tier: "multilingual" },
    { id: "it-IT-GiuseppeMultilingualNeural", label: "Giuseppe (Jovem · Expressiva)", region: "Multilíngue", gender: "male", tier: "multilingual" },
    { id: "pt-BR-AntonioNeural", label: "Antônio", region: "Brasil", gender: "male", tier: "regional" },
    { id: "pt-BR-FabioNeural", label: "Fábio", region: "Brasil", gender: "male", tier: "regional" },
    { id: "pt-BR-ThalitaMultilingualNeural", label: "Thalita (3 idiomas)", region: "Brasil · Multi", gender: "female", tier: "multilingual" },
  ],
  en: [
    { id: "en-US-BrianMultilingualNeural", label: "Brian (Young · 3 languages)", region: "Multilingual", gender: "male", tier: "multilingual" },
    { id: "fr-FR-RemyMultilingualNeural", label: "Remy (Young · Energetic)", region: "Multilingual", gender: "male", tier: "multilingual" },
    { id: "en-AU-WilliamMultilingualNeural", label: "William (Young · Fresh)", region: "Multilingual", gender: "male", tier: "multilingual" },
    { id: "it-IT-GiuseppeMultilingualNeural", label: "Giuseppe (Young · Expressive)", region: "Multilingual", gender: "male", tier: "multilingual" },
    { id: "en-US-GuyNeural", label: "Guy", region: "US", gender: "male", tier: "regional" },
    { id: "en-US-EmmaMultilingualNeural", label: "Emma (3 languages)", region: "Multilingual", gender: "female", tier: "multilingual" },
  ],
};

export function getDefaultNeuralVoiceId(locale: BotLocale): string {
  return NEURAL_VOICES_BY_LOCALE[locale]?.[0]?.id || "en-US-BrianMultilingualNeural";
}

export function resolveNeuralVoiceId(locale: BotLocale, requestedVoiceId?: string): string {
  const list = NEURAL_VOICES_BY_LOCALE[locale] || NEURAL_VOICES_BY_LOCALE.es;
  if (requestedVoiceId && list.some((v) => v.id === requestedVoiceId)) {
    return requestedVoiceId;
  }
  return list[0].id;
}

export function getFallbackVoiceChain(locale: BotLocale, primaryVoiceId: string): string[] {
  const list = NEURAL_VOICES_BY_LOCALE[locale] || NEURAL_VOICES_BY_LOCALE.es;
  const fallbackPool = [
    primaryVoiceId,
    "en-US-BrianMultilingualNeural",
    locale === "pt-BR" ? "pt-BR-AntonioNeural" : locale === "en" ? "en-US-EmmaMultilingualNeural" : "es-MX-JorgeNeural",
    ...list.map((v) => v.id),
  ];
  return Array.from(new Set(fallbackPool)).slice(0, 3);
}

const PREFERRED_MALE_VOICE_NAMES = [
  "brian",
  "alvaro",
  "jorge",
  "tomas",
  "gonzalo",
  "dario",
  "pablo",
  "raul",
  "alonso",
  "antonio",
  "daniel",
  "donato",
  "fabio",
  "julio",
  "nicolau",
  "guy",
  "andrew",
  "christopher",
  "eric",
  "ryan",
  "male",
  "hombre",
  "masculino",
];

const KNOWN_FEMALE_VOICE_NAMES = [
  "emma",
  "ava",
  "ximena",
  "elena",
  "dalia",
  "paloma",
  "elvira",
  "monica",
  "paulina",
  "sabina",
  "francisca",
  "thalita",
  "raquel",
  "luciana",
  "aria",
  "jenny",
  "samantha",
  "karen",
  "helena",
  "laura",
  "maria",
  "female",
  "mujer",
  "feminino",
];

/**
 * Limpia markdown, bloques de código, URLs y emojis para una lectura natural y fluida.
 */
export function cleanTextForSpeech(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/https?:\/\/\S+/gi, "")
    .replace(/^\s*[-*•]\s+/gm, "")
    .replace(/[*_#`~>]+/g, "")
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{2700}-\u{27BF}]/gu, "")
    .replace(/\n{2,}/g, ". ")
    .replace(/\n/g, ", ")
    .replace(/\s*([.,!?])\s*/g, "$1 ")
    .replace(/\.{2,}/g, ".")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Divide un texto limpio en bloques cortos respetando límites de oración
 * para empezar a reproducir en < 1s y mantener fluidez natural sin cortes.
 */
export function splitTextIntoSpeechChunks(text: string, maxChunkChars = 200): string[] {
  const clean = cleanTextForSpeech(text);
  if (!clean) return [];
  if (clean.length <= maxChunkChars) return [clean];

  const sentences = clean.match(/[^.!?]+[.!?]+|[^.!?]+$/g) || [clean];
  const chunks: string[] = [];
  let current = "";

  for (const rawSentence of sentences) {
    const sentence = rawSentence.trim();
    if (!sentence) continue;

    if (!current) {
      if (sentence.length <= maxChunkChars) {
        current = sentence;
      } else {
        // Si una oración sola es muy larga, partir por comas o espacios
        let rest = sentence;
        while (rest.length > maxChunkChars) {
          const cutIdx = Math.max(
            rest.lastIndexOf(", ", maxChunkChars),
            rest.lastIndexOf(" ", maxChunkChars)
          );
          const idx = cutIdx > 40 ? cutIdx + 1 : maxChunkChars;
          chunks.push(rest.slice(0, idx).trim());
          rest = rest.slice(idx).trim();
        }
        current = rest;
      }
      continue;
    }

    if (current.length + 1 + sentence.length <= maxChunkChars) {
      current = `${current} ${sentence}`;
    } else {
      chunks.push(current);
      current = sentence;
    }
  }

  if (current) chunks.push(current);
  // Limitar a 5 bloques (~1000 chars) para no extender indefinidamente en móvil
  return chunks.slice(0, 5);
}

function scoreVoice(voice: SpeechSynthesisVoice, targetLang: string): number {
  const voiceLang = (voice.lang || "").toLowerCase().replace("_", "-");
  const target = targetLang.toLowerCase().replace("_", "-");
  const baseLang = target.split("-")[0];

  if (!voiceLang.startsWith(baseLang)) {
    return -1;
  }

  let score = 0;

  if (voiceLang === target) {
    score += 300;
  } else if (
    baseLang === "es" &&
    (voiceLang === "es-mx" ||
      voiceLang === "es-419" ||
      voiceLang === "es-us" ||
      voiceLang === "es-ar" ||
      voiceLang === "es-co")
  ) {
    score += 270;
  } else {
    score += 150;
  }

  const name = (voice.name || "").toLowerCase();

  if (name.includes("online (natural)") || name.includes("natural")) {
    score += 1000;
  } else if (name.includes("google")) {
    score += 650;
  } else if (name.includes("siri") || name.includes("enhanced") || name.includes("premium")) {
    score += 550;
  } else if (name.includes("neural")) {
    score += 500;
  }

  if (!voice.localService) {
    score += 120;
  }

  if (PREFERRED_MALE_VOICE_NAMES.some((preferred) => name.includes(preferred))) {
    score += 80;
  } else if (KNOWN_FEMALE_VOICE_NAMES.some((female) => name.includes(female))) {
    score -= 40;
  }

  return score;
}

export function listVoicesForLang(
  voices: SpeechSynthesisVoice[],
  speechLang: string
): SpeechSynthesisVoice[] {
  if (!voices || voices.length === 0) return [];
  return voices
    .map((voice) => ({ voice, score: scoreVoice(voice, speechLang) }))
    .filter((item) => item.score >= 0)
    .sort((a, b) =>
      b.score !== a.score
        ? b.score - a.score
        : a.voice.name.localeCompare(b.voice.name)
    )
    .map((item) => item.voice);
}

/**
 * Fallback browser voice selector solo si el servidor neural TTS no responde.
 */
export function pickBestVoice(
  voices: SpeechSynthesisVoice[],
  speechLang: string,
  preferredVoiceUri?: string
): SpeechSynthesisVoice | null {
  if (!voices || voices.length === 0) return null;

  if (preferredVoiceUri) {
    const manual = voices.find((v) => v.voiceURI === preferredVoiceUri);
    if (manual) return manual;
  }

  const ranked = listVoicesForLang(voices, speechLang);
  return ranked[0] || null;
}
