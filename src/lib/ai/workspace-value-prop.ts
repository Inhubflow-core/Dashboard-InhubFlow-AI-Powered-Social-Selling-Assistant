import "server-only";
import type Database from "better-sqlite3";
import { resolveSdrProductContext } from "@/lib/sdr/product-resolver";

export const DAILY_VALUE_COMMENTS_LIMIT = 12;

export interface WorkspaceValuePropContext {
  companyName: string;
  valueProposition: string;
  hasCustomValueProp: boolean;
  sourcesCount: number;
}

function cleanAccountId(accountId?: string | null): string {
  return (accountId || "").trim().replace(/^acc-li-/, "") || "default";
}

function resolveSettingsKeys(workspaceId: string): string[] {
  if (!workspaceId || workspaceId === "default") {
    return ["app_settings", "default", "app_settings:default"];
  }
  return [`app_settings:${workspaceId}`, `${workspaceId}:app_settings`, workspaceId];
}

const CATEGORY_PRIORITY: Record<string, number> = {
  value_prop: 1,
  product: 2,
  case_study: 3,
  general: 4,
};

/**
 * Lee el nombre de empresa y la propuesta de valor activa del workspace desde SQLite
 * (`workspace_settings_v2` y `sdr_state_v2`).
 */
export function getWorkspaceValueProposition(
  db: Database.Database,
  workspaceId: string,
  options?: {
    accountId?: string;
    campaignId?: string;
    productKey?: string;
    productId?: string;
  }
): WorkspaceValuePropContext {
  let companyName = "Nuestra empresa";

  try {
    const keys = resolveSettingsKeys(workspaceId);
    const stmt = db.prepare("SELECT payload_json FROM workspace_settings_v2 WHERE key = ? LIMIT 1");
    for (const k of keys) {
      const row = stmt.get(k) as { payload_json: string } | undefined;
      if (!row?.payload_json) continue;
      const parsed = JSON.parse(row.payload_json) as { companyName?: string };
      if (parsed?.companyName && parsed.companyName.trim()) {
        companyName = parsed.companyName.trim();
        break;
      }
    }
  } catch {
    // Usar fallback si settings aún no existe
  }

  let sdrConfigObj: Record<string, unknown> | null = null;
  let knowledgeDocs: Array<Record<string, unknown>> = [];

  try {
    const rows = db
      .prepare("SELECT key, payload_json FROM sdr_state_v2 WHERE workspace_id = ?")
      .all(workspaceId) as Array<{ key: string; payload_json: string }>;

    for (const r of rows) {
      const logical = r.key.startsWith(`${workspaceId}:`)
        ? r.key.slice(workspaceId.length + 1)
        : r.key;
      try {
        const parsed = JSON.parse(r.payload_json);
        if (logical === "knowledge" && Array.isArray(parsed)) {
          knowledgeDocs = parsed as Array<Record<string, unknown>>;
        } else if (logical === "config" && parsed && typeof parsed === "object") {
          sdrConfigObj = parsed as Record<string, unknown>;
        }
      } catch {
        // Ignorar JSON corrupto
      }
    }
  } catch {
    // Tabla vacía o sin registros
  }

  const resolvedProduct = options
    ? resolveSdrProductContext(db, workspaceId, options)
    : null;
  const activeProduct = resolvedProduct?.product || null;

  const activeDocs = knowledgeDocs
    .filter((doc) => {
      if (!doc || doc.status === "archived" || doc.status === "retired") return false;
      const docProdId = typeof doc.productId === "string" ? doc.productId.trim() : "";
      if (activeProduct) {
        return !docProdId || docProdId === activeProduct.id;
      }
      return true;
    })
    .sort((a, b) => {
      const pA = CATEGORY_PRIORITY[String(a.category || "general")] ?? 99;
      const pB = CATEGORY_PRIORITY[String(b.category || "general")] ?? 99;
      return pA - pB;
    });

  const parts: string[] = [];

  if (activeProduct) {
    parts.push(`Producto / Oferta: ${activeProduct.name}`);
    if (activeProduct.valueProposition?.trim()) {
      parts.push(activeProduct.valueProposition.trim());
    }
    if (activeProduct.targetAudience?.trim()) {
      parts.push(`Audiencia objetivo: ${activeProduct.targetAudience.trim()}`);
    }
  } else if (sdrConfigObj) {
    const configFields = [
      sdrConfigObj.valueProposition,
      sdrConfigObj.offerSummary,
      sdrConfigObj.businessDescription,
      sdrConfigObj.personaPrompt,
    ];
    for (const f of configFields) {
      if (typeof f === "string" && f.trim().length > 10) {
        parts.push(f.trim());
      }
    }
  }

  for (const doc of activeDocs) {
    const title = typeof doc.title === "string" ? doc.title.trim() : "";
    const content = typeof doc.content === "string" ? doc.content.trim() : "";
    const summary = typeof doc.summary === "string" ? doc.summary.trim() : "";
    const body = content || summary;
    if (!body) continue;
    parts.push(title ? `${title}: ${body}` : body);
  }

  const combined = parts.join("\n\n").slice(0, 1400).trim();
  const hasCustomValueProp = combined.length > 0;

  return {
    companyName,
    valueProposition:
      combined ||
      `${companyName} ayuda a equipos y empresas B2B a resolver retos reales de crecimiento, eficiencia operativa y captación comercial mediante procesos estructurados.`,
    hasCustomValueProp,
    sourcesCount: activeDocs.length,
  };
}

export function getAccountDailyValueComments(
  db: Database.Database,
  workspaceId: string,
  accountId?: string | null,
  today: string = new Date().toISOString().slice(0, 10)
): { used: number; limit: number; remaining: number } {
  const cleanId = cleanAccountId(accountId);
  const row = db
    .prepare(
      `SELECT comments_count, daily_limit
       FROM account_daily_value_comments_v1
       WHERE workspace_id = ? AND account_id = ? AND action_date = ?`
    )
    .get(workspaceId, cleanId, today) as
    | { comments_count: number; daily_limit: number }
    | undefined;

  const used = Number(row?.comments_count || 0);
  const limit = Number(row?.daily_limit || DAILY_VALUE_COMMENTS_LIMIT);
  return {
    used,
    limit,
    remaining: Math.max(0, limit - used),
  };
}

export function incrementAccountDailyValueComments(
  db: Database.Database,
  workspaceId: string,
  accountId?: string | null
): { used: number; limit: number; remaining: number } {
  const cleanId = cleanAccountId(accountId);
  const nowIso = new Date().toISOString();
  const today = nowIso.slice(0, 10);

  db.prepare(
    `INSERT INTO account_daily_value_comments_v1 (
       workspace_id, account_id, action_date, comments_count, daily_limit, updated_at
     ) VALUES (?, ?, ?, 1, ?, ?)
     ON CONFLICT(workspace_id, account_id, action_date) DO UPDATE SET
       comments_count = account_daily_value_comments_v1.comments_count + 1,
       updated_at = excluded.updated_at`
  ).run(workspaceId, cleanId, today, DAILY_VALUE_COMMENTS_LIMIT, nowIso);

  return getAccountDailyValueComments(db, workspaceId, cleanId, today);
}

/**
 * Normaliza un ID o URL de publicación de LinkedIn a una clave estable (`urn:li:...` o URL limpia).
 */
export function normalizeCommentPostKey(postIdOrUrl: string): string {
  const raw = String(postIdOrUrl || "").trim();
  if (!raw) return "";

  const urnMatch = raw.match(/urn:li:(activity|share|ugcPost):(\d+)/i);
  if (urnMatch) {
    return `urn:li:${urnMatch[1].toLowerCase()}:${urnMatch[2]}`;
  }

  const activityMatch = raw.match(/activity-(\d{10,25})/i);
  if (activityMatch) {
    return `urn:li:activity:${activityMatch[1]}`;
  }

  const numMatch = raw.match(/^(\d{10,25})$/);
  if (numMatch) {
    return `urn:li:activity:${numMatch[1]}`;
  }

  return raw.toLowerCase().split("?")[0].replace(/\/+$/, "");
}

export function recordCommentedPost(
  db: Database.Database,
  params: {
    workspaceId: string;
    accountId?: string | null;
    postIdOrUrl: string;
    postUrl?: string | null;
    commentText?: string | null;
  }
): string {
  const cleanId = cleanAccountId(params.accountId);
  const postKey = normalizeCommentPostKey(params.postIdOrUrl) || normalizeCommentPostKey(params.postUrl || "");
  if (!postKey) return "";

  const nowIso = new Date().toISOString();
  const preview = typeof params.commentText === "string" ? params.commentText.trim().slice(0, 180) : null;

  db.prepare(
    `INSERT OR REPLACE INTO value_commented_posts_v1 (
       workspace_id, account_id, post_key, post_url, comment_preview, commented_at
     ) VALUES (?, ?, ?, ?, ?, ?)`
  ).run(params.workspaceId, cleanId, postKey, params.postUrl || null, preview, nowIso);

  return postKey;
}

export function getCommentedPostKeys(
  db: Database.Database,
  workspaceId: string,
  accountId?: string | null
): string[] {
  const rawAcc = (accountId || "").trim().replace(/^acc-li-/, "");
  const rows = rawAcc
    ? (db
        .prepare(
          "SELECT post_key FROM value_commented_posts_v1 WHERE workspace_id = ? AND account_id = ?"
        )
        .all(workspaceId, rawAcc) as Array<{ post_key: string }>)
    : (db
        .prepare("SELECT DISTINCT post_key FROM value_commented_posts_v1 WHERE workspace_id = ?")
        .all(workspaceId) as Array<{ post_key: string }>);

  return rows.map((r) => r.post_key).filter(Boolean);
}
