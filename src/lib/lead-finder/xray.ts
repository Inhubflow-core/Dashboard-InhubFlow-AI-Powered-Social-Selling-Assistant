import "server-only";
import { WebSearchClient, WebSearchProviderError } from "./serper-client";
import {
  XRaySearchError,
  buildXRayQuery,
  isLeadTitleRelevant,
  normalizeSearchText,
  XRAY_TITLE_SYNONYMS,
  type XRaySearchOptions,
} from "./query";

export { XRaySearchError, buildXRayQuery };

export interface LeadFinderProfile {
  linkedinUrl: string;
  fullName: string;
  firstName: string | null;
  lastName: string | null;
  title: string | null;
  company: string | null;
  location: string | null;
  email: string | null;
  phone: string | null;
  profileImageUrl: string | null;
  summary: string | null;
  language: "es" | "en" | "pt";
}

export interface LeadFinderProgressEvent {
  phase: "starting" | "navigating" | "extracting" | "complete";
  page: number;
  totalPages: number;
  totalFound: number;
  currentLead?: LeadFinderProfile;
  message: string;
}

export type LeadFinderProgressCallback = (event: LeadFinderProgressEvent) => void;

const LOCATION_ONLY_TITLE_RE =
  /^(gran\s+santiago|[aá]rea\s+metropolitana.*|santiago|chile|brasil|s[aã]o\s+paulo|m[eé]xico|colombia|bogot[aá]|lima|per[uú]|argentina|buenos\s+aires|espa[nñ]a|madrid|barcelona|regi[oó]n\s+.*)$/i;

const INDUSTRY_EXPANSIONS: Record<string, string[]> = {
  inmobiliaria: ["Inmobiliaria", "Inmobiliario, Real Estate", "Constructora, Desarrolladora"],
  mineria: ["Minería", "Minera, Mining"],
  "saas / software": ["SaaS, Software", "Tecnología, Tech"],
  "marketing & publicidad": ["Marketing, Publicidad", "Agencia Digital, Media"],
};

const EXTENDED_ROLE_VARIATIONS: Record<string, string[]> = {
  "director de marketing": [
    "Subgerente de Marketing, Jefe de Marketing",
    "Marketing Manager, Brand Manager",
    "Gerente Comercial y Marketing, Lider de Marketing",
    "Growth Marketing, Marketing Digital",
  ],
  "director comercial": [
    "Gerente Comercial, Subgerente Comercial",
    "Gerente de Ventas, Jefe de Ventas",
    "Head of Sales, Sales Director",
    "Business Development Manager, Key Account Manager",
  ],
  "gerente general": [
    "Director General, CEO",
    "Socio Director, Managing Director",
    "Presidente Ejecutivo, Country Manager",
  ],
  founder: [
    "Co-Founder, Fundador",
    "Socio Fundador, Co-Fundador",
    "Owner, Propietario",
  ],
};

export function normalizeXRayUrl(rawUrl: string): string | null {
  if (!rawUrl || !rawUrl.includes("linkedin.com/in/")) return null;
  try {
    let target = rawUrl;
    if (target.includes("/url?q=")) {
      const match = target.match(/\/url\?q=([^&]+)/);
      if (match) target = decodeURIComponent(match[1]);
    }
    const urlObj = new URL(target.startsWith("http") ? target : `https://${target}`);
    const cleanPath = urlObj.pathname.split("/").slice(0, 3).join("/");
    if (!cleanPath || cleanPath === "/in" || cleanPath.includes("/dir/")) return null;
    return `https://www.linkedin.com${cleanPath}/`;
  } catch {
    const match = rawUrl.match(/(https?:\/\/[a-z0-9.-]*linkedin\.com\/in\/[^/?#&]+)/i);
    return match ? `${match[1].replace(/\/+$/, "")}/` : null;
  }
}

export function extractContactDetails(
  text: string
): { email: string | null; phone: string | null } {
  if (!text) return { email: null, phone: null };
  const emailMatch = text.match(/([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/i);
  const email = emailMatch ? emailMatch[1].toLowerCase() : null;
  const phoneMatch = text.match(/(\+?\d{1,3}[\s-]?\(?\d{1,4}\)?[\s-]?\d{3,5}[\s-]?\d{3,5})/);
  const phone = phoneMatch ? phoneMatch[1].trim() : null;
  return { email, phone };
}

export function parseXRaySnippet(
  rawTitle: string,
  rawSnippet?: string,
  defaultCompany?: string,
  rawSubtitle?: string | null
): {
  fullName: string;
  firstName: string | null;
  lastName: string | null;
  title: string | null;
  company: string | null;
  email: string | null;
  phone: string | null;
} {
  const clean = rawTitle
    .replace(/\s*\|\s*LinkedIn.*$/i, "")
    .replace(/\s*-\s*LinkedIn.*$/i, "")
    .trim();
  const parts = clean.split(/\s+[-–—]\s+/);

  let fullName = "Prospecto de LinkedIn";
  let title: string | null = null;
  let company: string | null = defaultCompany || null;

  if (parts.length >= 2) {
    fullName = parts[0].trim();
    const candidateTitle = parts.slice(1).join(" - ").trim();
    if (!LOCATION_ONLY_TITLE_RE.test(candidateTitle)) {
      title = candidateTitle;
    }
  } else if (parts.length === 1 && parts[0].trim()) {
    fullName = parts[0].trim();
  }

  // Si Google puso solo ubicación en el <title>, recuperar cargo y empresa desde subtitle de Serper
  if (!title && rawSubtitle) {
    const subParts = rawSubtitle
      .split("·")
      .map((s) => s.trim())
      .filter(Boolean);
    if (subParts.length >= 2) {
      title = subParts[1];
      if (subParts[2] && !company) {
        company = subParts[2];
      }
    } else if (subParts.length === 1 && !LOCATION_ONLY_TITLE_RE.test(subParts[0])) {
      title = subParts[0];
    }
  }

  if (title) {
    const compMatch = title.match(/(?:at|en|@|\|)\s+([^,|•\n]+)/i);
    if (compMatch) {
      company = compMatch[1].trim();
    }
  }

  const nameParts = fullName.split(/\s+/);
  const firstName = nameParts[0] || null;
  const lastName = nameParts.slice(1).join(" ") || null;
  const { email, phone } = extractContactDetails(
    `${rawTitle} ${rawSubtitle || ""} ${rawSnippet || ""}`
  );

  return { fullName, firstName, lastName, title, company, email, phone };
}

function inferLeadLanguage(subdomain: string): "es" | "en" | "pt" {
  if (subdomain === "br" || subdomain === "pt") return "pt";
  if (["us", "uk", "ca", "au", "nz", "ie", "sg", "in", "www"].includes(subdomain)) return "en";
  return "es";
}

interface SearchBatchSpec {
  title: string;
  company: string;
  city: string;
  showSimilarJobs: boolean;
}

function buildSearchBatches(options: XRaySearchOptions): SearchBatchSpec[] {
  const limit = options.limit || 25;
  const baseCompany = (options.company || "").trim();
  const baseCity = (options.city || "").trim();
  const allowExpansion = options.showSimilarJobs !== false;

  const rawTitleTokens = (options.title || "")
    .split(/[,;/|]+|\b(?:or)\b/i)
    .map((s) => s.trim())
    .filter(Boolean);
  const uniqueRoles = [...new Set(rawTitleTokens)];

  const roleGroups: Array<{ title: string; showSimilar: boolean }> = [];

  if (uniqueRoles.length > 2) {
    for (let i = 0; i < uniqueRoles.length; i += 2) {
      roleGroups.push({
        title: uniqueRoles.slice(i, i + 2).join(", "),
        showSimilar: allowExpansion,
      });
    }
  } else {
    roleGroups.push({
      title: options.title || "",
      showSimilar: allowExpansion,
    });
  }

  // Para búsquedas de alto volumen (> 40 prospectos), dividir sinónimos y variaciones
  // en lotes separados para superar el tope de ~100 resultados de Google por consulta única.
  if (limit > 40 && allowExpansion && uniqueRoles.length > 0) {
    const seenTerms = new Set(uniqueRoles.map((r) => normalizeSearchText(r)));

    for (const r of uniqueRoles) {
      const norm = normalizeSearchText(r);
      const dictSyns = (XRAY_TITLE_SYNONYMS[norm] || XRAY_TITLE_SYNONYMS[r.toLowerCase()] || [])
        .map((s) => s.replace(/"/g, "").trim())
        .filter(Boolean);

      // Sub-lotes de a 2 sinónimos exactos para que Google entregue páginas frescas
      for (let i = 0; i < dictSyns.length; i += 2) {
        const slice = dictSyns.slice(i, i + 2);
        if (slice.length > 0) {
          roleGroups.push({
            title: slice.join(", "),
            showSimilar: false,
          });
          slice.forEach((s) => seenTerms.add(normalizeSearchText(s)));
        }
      }

      const extended = EXTENDED_ROLE_VARIATIONS[norm] || [];
      for (const extGroup of extended) {
        roleGroups.push({
          title: extGroup,
          showSimilar: false,
        });
      }
    }
  }

  const companyVariants = [baseCompany];
  if (limit > 60 && baseCompany) {
    const normComp = normalizeSearchText(baseCompany);
    const expansions = INDUSTRY_EXPANSIONS[normComp];
    if (expansions) {
      for (const exp of expansions) {
        if (normalizeSearchText(exp) !== normComp) {
          companyVariants.push(exp);
        }
      }
    }
  }

  const batches: SearchBatchSpec[] = [];
  const seenKeys = new Set<string>();

  for (const comp of companyVariants) {
    for (const rg of roleGroups) {
      const key = `${rg.title.toLowerCase()}|${comp.toLowerCase()}|${baseCity.toLowerCase()}|${rg.showSimilar}`;
      if (!seenKeys.has(key)) {
        seenKeys.add(key);
        batches.push({
          title: rg.title,
          company: comp,
          city: baseCity,
          showSimilarJobs: rg.showSimilar,
        });
      }
    }
  }

  // Último lote de respaldo a nivel país (sin forzar string exacto de ciudad) si aún faltan leads en alto volumen
  if (limit > 80 && baseCity) {
    for (const rg of roleGroups.slice(0, 3)) {
      const key = `${rg.title.toLowerCase()}|${baseCompany.toLowerCase()}||${rg.showSimilar}`;
      if (!seenKeys.has(key)) {
        seenKeys.add(key);
        batches.push({
          title: rg.title,
          company: baseCompany,
          city: "",
          showSimilarJobs: rg.showSimilar,
        });
      }
    }
  }

  return batches;
}

export async function searchLinkedInWithXRay(
  options: XRaySearchOptions,
  onProgress?: LeadFinderProgressCallback,
  apiKey?: string
): Promise<LeadFinderProfile[]> {
  const serperKey = apiKey || process.env.SERPER_API_KEY?.trim();
  if (!serperKey) {
    throw new XRaySearchError(
      "X-Ray LinkedIn Search requiere configurar SERPER_API_KEY en el servidor.",
      "provider_error"
    );
  }

  const { limit = 25, location = "", country = "" } = options;
  const collectedLeads: LeadFinderProfile[] = [];
  const seenUrls = new Set<string>();
  const pageSize = 10;

  const batches = buildSearchBatches(options);
  const webClient = new WebSearchClient({ apiKey: serperKey });

  onProgress?.({
    phase: "starting",
    page: 1,
    totalPages: Math.ceil(limit / pageSize),
    totalFound: 0,
    message: "Iniciando búsqueda inteligente X-Ray en LinkedIn...",
  });

  for (let batchIdx = 0; batchIdx < batches.length; batchIdx++) {
    if (collectedLeads.length >= limit) break;

    const batch = batches[batchIdx];
    const { query, subdomain, countryName } = buildXRayQuery({
      ...options,
      title: batch.title,
      company: batch.company,
      city: batch.city,
      showSimilarJobs: batch.showSimilarJobs,
    });

    const hl = subdomain === "br" || subdomain === "pt" ? "pt" : "es";
    const leadLang = inferLeadLanguage(subdomain);
    // Importante: usar gl="us" evita que Google envuelva enlaces en google.com/goto?url=CAES...,
    // mientras site:<pais>.linkedin.com/in/ mantiene el filtro geográfico exacto del país.
    const gl = "us";

    const maxPagesForBatch = Math.min(
      Math.max(Math.ceil(((limit - collectedLeads.length) * 1.5) / pageSize), 5),
      20
    );
    let consecutiveZeroNewPages = 0;

    for (let pageIdx = 1; pageIdx <= maxPagesForBatch; pageIdx++) {
      if (collectedLeads.length >= limit) break;

      onProgress?.({
        phase: "navigating",
        page: pageIdx,
        totalPages: Math.ceil(limit / pageSize),
        totalFound: collectedLeads.length,
        message: `Consultando prospectos en X-Ray LinkedIn (${collectedLeads.length}/${limit})...`,
      });

      let organic: Array<{
        title: string;
        subtitle?: string | null;
        link: string;
        snippet: string | null;
        imageUrl?: string | null;
      }>;
      try {
        const result = await webClient.search({
          query,
          country: gl,
          language: hl,
          limit: pageSize,
          page: pageIdx,
        });
        organic = result.items;
      } catch (error) {
        const message = error instanceof Error ? error.message : "error de red";
        if (error instanceof WebSearchProviderError && error.code === "invalid_credentials") {
          throw new XRaySearchError(
            "La clave SERPER_API_KEY no es válida o fue revocada.",
            "provider_error"
          );
        }
        if (error instanceof WebSearchProviderError && error.code === "rate_limited") {
          throw new XRaySearchError(
            "Serper.dev alcanzó temporalmente su límite de consultas.",
            "provider_error"
          );
        }
        throw new XRaySearchError(`Fallo al consultar el buscador web: ${message}`, "provider_error");
      }

      if (organic.length === 0) break;

      let newRawUrlsOnPage = 0;

      for (const item of organic) {
        if (collectedLeads.length >= limit) break;
        const cleanUrl = normalizeXRayUrl(item.link || "");
        if (!cleanUrl || seenUrls.has(cleanUrl)) continue;
        seenUrls.add(cleanUrl);
        newRawUrlsOnPage += 1;

        const normUrl = cleanUrl.toLowerCase().replace(/\/+$/, "");
        if (options.excludeExisting && options.existingUrls) {
          if (options.existingUrls.has(normUrl)) continue;
        }
        if (options.protectedUrls && options.protectedUrls.has(normUrl)) {
          if (options.skipStats) options.skipStats.protectedSkipped += 1;
          continue;
        }

        const parsed = parseXRaySnippet(
          item.title || "",
          item.snippet || "",
          batch.company || options.company,
          item.subtitle
        );
        const effectiveLocation =
          [options.city || batch.city, countryName].filter(Boolean).join(", ") ||
          location ||
          countryName ||
          "";

        const combinedContext = `${item.subtitle || ""} ${item.snippet || ""}`.trim();
        if (options.title && options.strictTitle !== false) {
          const isRelevant = isLeadTitleRelevant(
            parsed.title,
            options.title,
            combinedContext,
            true
          );
          if (!isRelevant) continue;
        }

        const fallbackSingleRole =
          (options.title || batch.title || "")
            .split(/[,;/|]+/)[0]
            ?.replace(/"/g, "")
            .trim() || null;

        const lead: LeadFinderProfile = {
          linkedinUrl: cleanUrl,
          fullName: parsed.fullName,
          firstName: parsed.firstName,
          lastName: parsed.lastName,
          title: parsed.title || fallbackSingleRole,
          company: parsed.company || options.company || null,
          location: effectiveLocation || null,
          profileImageUrl: item.imageUrl || null,
          email: parsed.email,
          phone: parsed.phone,
          summary: item.snippet || item.subtitle || null,
          language: leadLang,
        };

        collectedLeads.push(lead);

        onProgress?.({
          phase: "extracting",
          page: pageIdx,
          totalPages: Math.ceil(limit / pageSize),
          totalFound: collectedLeads.length,
          currentLead: lead,
          message: `Verificado prospecto: ${lead.fullName}`,
        });
      }

      if (newRawUrlsOnPage === 0) {
        consecutiveZeroNewPages += 1;
        if (consecutiveZeroNewPages >= 2) break;
      } else {
        consecutiveZeroNewPages = 0;
      }
    }
  }

  return collectedLeads;
}
