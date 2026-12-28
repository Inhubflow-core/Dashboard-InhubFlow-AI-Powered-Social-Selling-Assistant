export interface AuthorVoiceDna {
  enabled: boolean;
  accountId?: string;
  authorName?: string;
  toneSummary: string;
  structureStyle: string;
  vocabularySignature: string;
  emojiPolicy: string;
  avoidList: string;
  personalStories: string[];
  samplePostsCount: number;
  updatedAt: string;
}

const STORAGE_KEY = "inhubflow_author_voice_dna_v1";

function readAllVoiceDna(): Record<string, AuthorVoiceDna> {
  if (typeof window === "undefined") return {};
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export function createDefaultVoiceDna(
  accountId?: string,
  authorName?: string
): AuthorVoiceDna {
  return {
    enabled: false,
    accountId,
    authorName,
    toneSummary: "",
    structureStyle: "",
    vocabularySignature: "",
    emojiPolicy: "Mínimo y estratégico (0–2 por post)",
    avoidList: "Evitar clichés de IA, frases vacías o tono de anuncio",
    personalStories: [],
    samplePostsCount: 0,
    updatedAt: new Date().toISOString(),
  };
}

export function getAuthorVoiceDna(accountId?: string): AuthorVoiceDna {
  const key = accountId || "default";
  const all = readAllVoiceDna();
  return all[key] || createDefaultVoiceDna(accountId);
}

export function saveAuthorVoiceDna(
  accountId: string | undefined,
  dna: AuthorVoiceDna
): AuthorVoiceDna {
  const key = accountId || "default";
  const updated: AuthorVoiceDna = {
    ...dna,
    accountId,
    updatedAt: new Date().toISOString(),
  };
  if (typeof window !== "undefined") {
    try {
      const all = readAllVoiceDna();
      all[key] = updated;
      localStorage.setItem(STORAGE_KEY, JSON.stringify(all));
    } catch {}
  }
  return updated;
}
