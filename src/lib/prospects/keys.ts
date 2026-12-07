// Utilidades puras (cliente + servidor) para identificar de forma canónica a una persona.

export function extractLinkedInSlug(url?: string | null): string | null {
  if (!url || typeof url !== "string") return null;
  const match = url.match(/linkedin\.com\/in\/([^/?#&\s]+)/i);
  if (!match) return null;
  let slug = match[1];
  try {
    slug = decodeURIComponent(slug);
  } catch {
    // slug sin decodificar
  }
  slug = slug.trim().toLowerCase().replace(/\/+$/, "");
  return slug || null;
}

export function canonicalPersonKey(
  linkedinUrl?: string | null,
  providerId?: string | null,
  fallbackLeadId?: string | null
): string | null {
  const slug = extractLinkedInSlug(linkedinUrl);
  if (slug) return `li:${slug}`;
  if (providerId && providerId.trim()) return `pid:${providerId.trim()}`;
  if (fallbackLeadId && fallbackLeadId.trim()) return `lead:${fallbackLeadId.trim()}`;
  return null;
}

export function canonicalLinkedInUrl(url?: string | null): string | null {
  const slug = extractLinkedInSlug(url);
  return slug ? `https://www.linkedin.com/in/${slug}` : null;
}

export function normalizeProductKey(productName?: string | null): string {
  const slug = (productName || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "oferta-principal";
}

export function normalizeAccountId(raw?: string | null): string {
  return (raw || "").trim().replace(/^acc-li-/, "");
}
