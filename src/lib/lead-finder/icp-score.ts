import {
  isLeadTitleRelevant,
  normalizeSearchText,
  XRAY_TITLE_SYNONYMS,
} from "./query";

export interface LeadIcpProfileInput {
  title?: string | null;
  company?: string | null;
  location?: string | null;
  summary?: string | null;
  email?: string | null;
  phone?: string | null;
}

export interface LeadIcpCriteriaInput {
  title?: string;
  company?: string;
  city?: string;
  country?: string;
}

const REAL_ESTATE_STEMS = [
  "inmobiliar",
  "real estate",
  "propiedad",
  "desarrolladora",
  "constructora",
];

/**
 * Calcula un puntaje de afinidad ICP (60 a 98) para prospectos captados por Lead Finder
 * evaluando cargo exacto/similar, industria/empresa, ciudad y datos de contacto.
 */
export function computeLeadFinderIcpScore(
  profile: LeadIcpProfileInput,
  criteria: LeadIcpCriteriaInput
): number {
  let score = 60;

  const leadTitleNorm = normalizeSearchText(profile.title || "");
  const leadCompanyNorm = normalizeSearchText(profile.company || "");
  const leadLocationNorm = normalizeSearchText(profile.location || "");
  const leadSummaryNorm = normalizeSearchText(profile.summary || "");

  // 1. Cargo (+20 exacto / +12 similar / +15 neutro si no especificó cargo)
  const rawTitleQuery = (criteria.title || "").trim();
  if (!rawTitleQuery) {
    score += 15;
  } else {
    const requestedRoles = rawTitleQuery
      .split(/[,;/|]+|\b(?:or)\b/i)
      .map((s) => s.trim())
      .filter(Boolean);

    let exactMatch = false;
    for (const role of requestedRoles) {
      const roleNorm = normalizeSearchText(role);
      if (roleNorm && leadTitleNorm.includes(roleNorm)) {
        exactMatch = true;
        break;
      }
      const syns = XRAY_TITLE_SYNONYMS[roleNorm] || XRAY_TITLE_SYNONYMS[role.toLowerCase()] || [];
      for (const syn of syns.slice(0, 5)) {
        const cleanSyn = normalizeSearchText(syn.replace(/"/g, ""));
        if (cleanSyn && leadTitleNorm.includes(cleanSyn)) {
          exactMatch = true;
          break;
        }
      }
      if (exactMatch) break;
    }

    if (exactMatch) {
      score += 20;
    } else if (isLeadTitleRelevant(profile.title || null, rawTitleQuery, profile.summary || null, true)) {
      score += 12;
    }
  }

  // 2. Industria / Empresa (+10 si coincide, +8 neutro si no especificó)
  const rawCompanyQuery = (criteria.company || "").trim();
  if (!rawCompanyQuery) {
    score += 8;
  } else {
    const compCombined = `${leadCompanyNorm} ${leadTitleNorm} ${leadSummaryNorm}`;
    const compTokens = rawCompanyQuery
      .split(/[,;/|]+/)
      .map((t) => normalizeSearchText(t))
      .filter((t) => t.length > 1);

    let industryMatched = compTokens.some((token) => compCombined.includes(token));
    if (!industryMatched && compTokens.some((t) => t.includes("inmobiliar"))) {
      industryMatched = REAL_ESTATE_STEMS.some((stem) => compCombined.includes(stem));
    }
    if (industryMatched) {
      score += 10;
    }
  }

  // 3. Ciudad exacta (+5 si coincide, +4 neutro si no especificó)
  const rawCityQuery = (criteria.city || "").trim();
  if (!rawCityQuery) {
    score += 4;
  } else {
    const cityNorm = normalizeSearchText(rawCityQuery);
    const locCombined = `${leadLocationNorm} ${leadSummaryNorm}`;
    if (cityNorm && locCombined.includes(cityNorm)) {
      score += 5;
    }
  }

  // 4. Datos de contacto directos disponibles (+3)
  if ((profile.email && profile.email.trim()) || (profile.phone && profile.phone.trim())) {
    score += 3;
  }

  return Math.round(Math.max(60, Math.min(98, score)));
}
