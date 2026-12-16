import "server-only";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type Database from "better-sqlite3";
import { getSocialSellingDataDir, getSocialSellingDb } from "@/lib/persistence/db";

const PICTURE_FIELDS = [
  "public_picture_url_large",
  "public_picture_url",
  "profile_picture_url_large",
  "profile_picture_url",
  "picture_url",
  "avatar_url",
  "avatarUrl",
] as const;

const MAX_AVATAR_BYTES = 1_572_864; // 1.5 MB
const MIN_AVATAR_BYTES = 100;
const CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 días
const MAX_CONCURRENT_DOWNLOADS = 4;

const inFlightKeys = new Set<string>();

interface AvatarCacheRow {
  profile_key: string;
  avatar_hash: string;
  source_url: string | null;
  file_ext: string;
  content_type: string;
  byte_size: number;
  updated_at: string;
}

function isValidAvatarCandidate(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (trimmed.includes("unsplash.com") || trimmed.includes("/images/user/owner.png")) {
    return false;
  }
  return (
    trimmed.startsWith("https://") ||
    trimmed.startsWith("http://") ||
    trimmed.startsWith("/api/avatars/")
  );
}

/**
 * Extrae la URL de foto de perfil desde uno o varios objetos de respuesta de Unipile.
 */
export function extractUnipilePictureUrl(...sources: unknown[]): string | undefined {
  for (const src of sources) {
    if (!src || typeof src !== "object") continue;
    const obj = src as Record<string, unknown>;
    for (const field of PICTURE_FIELDS) {
      const candidate = obj[field];
      if (isValidAvatarCandidate(candidate)) {
        return candidate.trim();
      }
    }
  }
  return undefined;
}

/**
 * Extrae todas las claves candidatas de perfil (`in/<slug>` y `pid:<id>`) para búsqueda en caché.
 */
export function getCandidateProfileKeys(input: {
  linkedinUrl?: string | null;
  providerId?: string | null;
}): string[] {
  const keys: string[] = [];
  if (typeof input.linkedinUrl === "string" && input.linkedinUrl.trim()) {
    const match = input.linkedinUrl.match(/linkedin\.com\/in\/([^/?#&]+)/i);
    if (match?.[1]) {
      try {
        const slug = decodeURIComponent(match[1]).trim().toLowerCase();
        if (slug) keys.push(`in/${slug}`);
      } catch {
        const slug = match[1].trim().toLowerCase();
        if (slug) keys.push(`in/${slug}`);
      }
    }
  }
  if (typeof input.providerId === "string" && input.providerId.trim()) {
    keys.push(`pid:${input.providerId.trim().toLowerCase()}`);
  }
  return keys;
}

/**
 * Normaliza la clave primaria de caché para un prospecto.
 */
export function normalizeProfileAvatarKey(input: {
  linkedinUrl?: string | null;
  providerId?: string | null;
  sourceUrl?: string | null;
}): string | null {
  const candidates = getCandidateProfileKeys(input);
  if (candidates.length > 0) return candidates[0];

  if (typeof input.sourceUrl === "string") {
    const trimmed = input.sourceUrl.trim();
    if (trimmed.startsWith("https://") || trimmed.startsWith("http://")) {
      const hash = crypto.createHash("sha256").update(trimmed).digest("hex").slice(0, 24);
      return `url:${hash}`;
    }
  }
  return null;
}

/**
 * Verifica que la URL pertenezca a un host permitido (protección SSRF).
 */
export function isAllowedAvatarHost(rawUrl: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return false;
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return false;
  }

  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    host === "localhost" ||
    host === "::1" ||
    host === "[::1]" ||
    host.startsWith("127.") ||
    host.startsWith("10.") ||
    host.startsWith("192.168.") ||
    host.startsWith("169.254.") ||
    host.startsWith("0.") ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
  ) {
    return false;
  }

  const allowedSuffixes = [
    ".licdn.com",
    ".linkedin.com",
    ".googleusercontent.com",
    ".gstatic.com",
  ];
  if (allowedSuffixes.some((suffix) => host === suffix.slice(1) || host.endsWith(suffix))) {
    return true;
  }

  const unipileDsn = process.env.UNIPILE_DSN?.trim();
  if (unipileDsn) {
    try {
      const dsnUrl = new URL(unipileDsn.startsWith("http") ? unipileDsn : `https://${unipileDsn}`);
      if (host === dsnUrl.hostname.toLowerCase()) {
        return true;
      }
    } catch {
      // ignore invalid UNIPILE_DSN
    }
  }

  return false;
}

export function getAvatarsDir(): string {
  const dir = path.join(getSocialSellingDataDir(), "avatars");
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function avatarFileExists(avatarsDir: string, hash: string, ext: string): boolean {
  try {
    const filePath = path.join(avatarsDir, `${hash}.${ext}`);
    return fs.existsSync(filePath);
  } catch {
    return false;
  }
}

/**
 * Busca una foto ya cacheada en SQLite y disco para un prospecto.
 */
export function lookupCachedAvatarUrl(
  db: Database.Database,
  input: { linkedinUrl?: string | null; providerId?: string | null }
): string | null {
  const keys = getCandidateProfileKeys(input);
  if (keys.length === 0) return null;

  const avatarsDir = getAvatarsDir();
  const stmt = db.prepare(
    "SELECT avatar_hash, file_ext FROM prospect_avatar_cache_v1 WHERE profile_key = ? LIMIT 1"
  );

  for (const key of keys) {
    const row = stmt.get(key) as { avatar_hash: string; file_ext: string } | undefined;
    if (row && avatarFileExists(avatarsDir, row.avatar_hash, row.file_ext)) {
      return `/api/avatars/${row.avatar_hash}`;
    }
  }
  return null;
}

/**
 * Resuelve en lote URLs de avatares cacheados. Devuelve un Map indexado por `profile_key`.
 */
export function lookupCachedAvatarsBatch(
  db: Database.Database,
  items: Array<{ linkedinUrl?: string | null; providerId?: string | null }>
): Map<string, string> {
  const result = new Map<string, string>();
  const allKeysSet = new Set<string>();

  for (const item of items) {
    for (const k of getCandidateProfileKeys(item)) {
      allKeysSet.add(k);
    }
  }

  const allKeys = Array.from(allKeysSet);
  if (allKeys.length === 0) return result;

  const avatarsDir = getAvatarsDir();
  const diskCheckCache = new Map<string, boolean>();
  const CHUNK_SIZE = 400;

  for (let i = 0; i < allKeys.length; i += CHUNK_SIZE) {
    const chunk = allKeys.slice(i, i + CHUNK_SIZE);
    const placeholders = chunk.map(() => "?").join(", ");
    const rows = db
      .prepare(
        `SELECT profile_key, avatar_hash, file_ext FROM prospect_avatar_cache_v1 WHERE profile_key IN (${placeholders})`
      )
      .all(...chunk) as Array<{ profile_key: string; avatar_hash: string; file_ext: string }>;

    for (const row of rows) {
      const fileKey = `${row.avatar_hash}.${row.file_ext}`;
      let exists = diskCheckCache.get(fileKey);
      if (exists === undefined) {
        exists = avatarFileExists(avatarsDir, row.avatar_hash, row.file_ext);
        diskCheckCache.set(fileKey, exists);
      }
      if (exists) {
        result.set(row.profile_key, `/api/avatars/${row.avatar_hash}`);
      }
    }
  }

  return result;
}

function resolveExtensionFromContentType(contentType: string): string {
  const ct = contentType.toLowerCase();
  if (ct.includes("webp")) return "webp";
  if (ct.includes("png")) return "png";
  if (ct.includes("gif")) return "gif";
  if (ct.includes("avif")) return "avif";
  return "jpg";
}

/**
 * Descarga anónimamente una foto de perfil pública y la persiste en disco + SQLite.
 */
export async function cacheProspectAvatar(
  db: Database.Database,
  input: {
    linkedinUrl?: string | null;
    providerId?: string | null;
    sourceUrl?: string | null;
  }
): Promise<string | undefined> {
  const rawSource = typeof input.sourceUrl === "string" ? input.sourceUrl.trim() : "";
  if (rawSource.startsWith("/api/avatars/")) {
    return rawSource;
  }

  const primaryKey = normalizeProfileAvatarKey(input);
  if (!rawSource || !isValidAvatarCandidate(rawSource)) {
    return lookupCachedAvatarUrl(db, input) || undefined;
  }

  if (!primaryKey) {
    return rawSource;
  }

  const avatarsDir = getAvatarsDir();
  const existing = db
    .prepare(
      "SELECT profile_key, avatar_hash, source_url, file_ext, content_type, byte_size, updated_at FROM prospect_avatar_cache_v1 WHERE profile_key = ? LIMIT 1"
    )
    .get(primaryKey) as AvatarCacheRow | undefined;

  if (existing && avatarFileExists(avatarsDir, existing.avatar_hash, existing.file_ext)) {
    const updatedMs = Date.parse(existing.updated_at);
    const isFresh = Number.isFinite(updatedMs) && Date.now() - updatedMs < CACHE_TTL_MS;
    if (existing.source_url === rawSource || isFresh) {
      return `/api/avatars/${existing.avatar_hash}`;
    }
  }

  if (!isAllowedAvatarHost(rawSource)) {
    return lookupCachedAvatarUrl(db, input) || rawSource;
  }

  try {
    const res = await fetch(rawSource, {
      signal: AbortSignal.timeout(8000),
      headers: {
        Accept: "image/*",
        "User-Agent": "Mozilla/5.0",
      },
    });

    if (!res.ok) {
      return lookupCachedAvatarUrl(db, input) || rawSource;
    }

    const contentType = (res.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
    if (!contentType.startsWith("image/")) {
      return lookupCachedAvatarUrl(db, input) || rawSource;
    }

    const arrayBuf = await res.arrayBuffer();
    const buffer = Buffer.from(arrayBuf);
    if (buffer.byteLength < MIN_AVATAR_BYTES || buffer.byteLength > MAX_AVATAR_BYTES) {
      return lookupCachedAvatarUrl(db, input) || rawSource;
    }

    const fileExt = resolveExtensionFromContentType(contentType);
    const avatarHash = crypto.createHash("sha256").update(primaryKey).digest("hex").slice(0, 24);
    const finalPath = path.join(avatarsDir, `${avatarHash}.${fileExt}`);
    const tmpPath = `${finalPath}.tmp`;

    await fs.promises.writeFile(tmpPath, buffer);
    await fs.promises.rename(tmpPath, finalPath);

    const nowIso = new Date().toISOString();
    const upsertStmt = db.prepare(`
      INSERT INTO prospect_avatar_cache_v1 (
        profile_key, avatar_hash, source_url, file_ext, content_type, byte_size, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(profile_key) DO UPDATE SET
        avatar_hash = excluded.avatar_hash,
        source_url = excluded.source_url,
        file_ext = excluded.file_ext,
        content_type = excluded.content_type,
        byte_size = excluded.byte_size,
        updated_at = excluded.updated_at
    `);

    const candidateKeys = getCandidateProfileKeys(input);
    const keysToUpsert = candidateKeys.length > 0 ? candidateKeys : [primaryKey];
    db.transaction(() => {
      for (const key of keysToUpsert) {
        upsertStmt.run(key, avatarHash, rawSource, fileExt, contentType, buffer.byteLength, nowIso);
      }
    })();

    return `/api/avatars/${avatarHash}`;
  } catch {
    return lookupCachedAvatarUrl(db, input) || rawSource;
  }
}

export interface AvatarCacheJobItem {
  workspaceId?: string;
  leadId?: string;
  linkedinUrl?: string | null;
  providerId?: string | null;
  sourceUrl?: string | null;
}

/**
 * Encola descargas de avatares en segundo plano (sin bloquear respuestas HTTP)
 * con deduplicación en memoria y concurrencia acotada.
 */
export function scheduleAvatarCaching(items: AvatarCacheJobItem[]): void {
  const queue: Array<AvatarCacheJobItem & { key: string }> = [];

  for (const item of items) {
    const src = typeof item.sourceUrl === "string" ? item.sourceUrl.trim() : "";
    if (!src || src.startsWith("/api/avatars/") || !isValidAvatarCandidate(src)) continue;
    const key = normalizeProfileAvatarKey(item);
    if (!key || inFlightKeys.has(key)) continue;
    inFlightKeys.add(key);
    queue.push({ ...item, sourceUrl: src, key });
  }

  if (queue.length === 0) return;

  const runQueue = async () => {
    const db = getSocialSellingDb();
    let index = 0;

    const worker = async () => {
      while (index < queue.length) {
        const current = queue[index++];
        if (!current) continue;
        try {
          const cachedUrl = await cacheProspectAvatar(db, {
            linkedinUrl: current.linkedinUrl,
            providerId: current.providerId,
            sourceUrl: current.sourceUrl,
          });

          if (cachedUrl && cachedUrl.startsWith("/api/avatars/") && current.workspaceId && current.leadId) {
            const row = db
              .prepare("SELECT metadata_json FROM crm_leads_360 WHERE id = ? AND workspace_id = ?")
              .get(current.leadId, current.workspaceId) as { metadata_json: string } | undefined;
            if (row) {
              let meta: Record<string, unknown> = {};
              try {
                meta = row.metadata_json ? JSON.parse(row.metadata_json) : {};
              } catch {
                meta = {};
              }
              if (meta.avatarUrl !== cachedUrl) {
                meta.avatarUrl = cachedUrl;
                db.prepare(
                  "UPDATE crm_leads_360 SET metadata_json = ?, updated_at = ? WHERE id = ? AND workspace_id = ?"
                ).run(JSON.stringify(meta), new Date().toISOString(), current.leadId, current.workspaceId);
              }
            }
          }
        } catch {
          // Silenciar errores en background
        } finally {
          inFlightKeys.delete(current.key);
        }
      }
    };

    const workersCount = Math.min(MAX_CONCURRENT_DOWNLOADS, queue.length);
    await Promise.all(Array.from({ length: workersCount }, () => worker()));
  };

  void runQueue();
}
