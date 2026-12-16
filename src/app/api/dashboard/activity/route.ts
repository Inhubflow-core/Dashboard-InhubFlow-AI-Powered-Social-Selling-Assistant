import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth/session";
import { getSocialSellingDb } from "@/lib/persistence/db";
import { toSdrScopedKey } from "@/lib/bot/agent-helpers";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export type LiveActivityCategory =
  | "campaigns"
  | "sdr"
  | "signals"
  | "comments"
  | "posts"
  | "system";

export interface LiveActivityAccountOption {
  id: string;
  name: string;
  status: string;
}

export interface LiveActivityItem {
  id: string;
  category: LiveActivityCategory;
  actor: "assistant" | "platform";
  status: "success" | "pending" | "warning" | "error" | "info";
  title: string;
  detail: string;
  timestamp: string;
  actionUrl?: string;
  accountId?: string;
  accountName?: string;
}

const VALID_CATEGORIES = new Set<string>([
  "all",
  "campaigns",
  "sdr",
  "signals",
  "comments",
  "posts",
  "system",
]);

function cleanAccountId(raw?: unknown): string {
  return String(raw || "")
    .trim()
    .replace(/^acc-li-/, "");
}

function normalizeIsoTimestamp(raw: unknown): string | null {
  if (typeof raw !== "string" && typeof raw !== "number") return null;
  const parsed = Date.parse(String(raw));
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return new Date(parsed).toISOString();
}

function mapCampaignStatus(rawStatus: string): LiveActivityItem["status"] {
  const s = String(rawStatus || "").toLowerCase();
  if (s === "success" || s === "completed") return "success";
  if (s === "delayed" || s === "pending" || s === "waiting") return "pending";
  if (s === "failed" || s === "error") return "error";
  if (s === "warning") return "warning";
  return "info";
}

function isAssistantCampaignNode(nodeType: string): boolean {
  const t = String(nodeType || "").toLowerCase();
  return (
    t.includes("comment") ||
    t.includes("dm") ||
    t.includes("message") ||
    t.includes("reply") ||
    t.includes("ai")
  );
}

function mapNotificationSeverity(rawSeverity: string): LiveActivityItem["status"] {
  const s = String(rawSeverity || "").toLowerCase();
  if (s === "error" || s === "critical") return "error";
  if (s === "warning" || s === "warn") return "warning";
  if (s === "success") return "success";
  return "info";
}

export async function GET(req: NextRequest) {
  const auth = await requireAuth(req);
  if (!auth.ok) return auth.response;

  try {
    const { searchParams } = new URL(req.url);
    const rawLimit = Number(searchParams.get("limit") || 40);
    const limit = Number.isFinite(rawLimit)
      ? Math.min(100, Math.max(1, Math.floor(rawLimit)))
      : 40;

    const rawCategory = String(searchParams.get("category") || "all").toLowerCase();
    const categoryFilter = VALID_CATEGORIES.has(rawCategory) ? rawCategory : "all";

    const db = getSocialSellingDb();
    const ws = auth.workspaceId;

    // Mapa de cuentas de LinkedIn (slots) del workspace
    const accountMap = new Map<string, LiveActivityAccountOption>();
    const workspaceAccounts: LiveActivityAccountOption[] = [];
    const seenCanonical = new Set<string>();

    try {
      const accRows = db
        .prepare(
          `SELECT id, unipile_account_id, name, status
           FROM linkedin_accounts_v2
           WHERE workspace_id = ?
           ORDER BY name ASC`
        )
        .all(ws) as Array<{
        id: string;
        unipile_account_id: string | null;
        name: string | null;
        status: string | null;
      }>;

      for (const row of accRows) {
        const idClean = cleanAccountId(row.id);
        const unipileClean = cleanAccountId(row.unipile_account_id);
        const canonicalId = unipileClean || idClean;
        if (!canonicalId) continue;

        const option: LiveActivityAccountOption = {
          id: canonicalId,
          name: (row.name || "").trim() || canonicalId,
          status: (row.status || "UNKNOWN").toUpperCase(),
        };

        if (idClean) accountMap.set(idClean, option);
        if (unipileClean) accountMap.set(unipileClean, option);
        if (!seenCanonical.has(canonicalId)) {
          seenCanonical.add(canonicalId);
          workspaceAccounts.push(option);
        }
      }
    } catch {
      // ignore
    }

    const resolveAccount = (rawId?: unknown): { accountId?: string; accountName?: string } => {
      const cleaned = cleanAccountId(rawId);
      if (!cleaned) return {};
      const match = accountMap.get(cleaned);
      if (match) {
        return { accountId: match.id, accountName: match.name };
      }
      return { accountId: cleaned };
    };

    // Mapa auxiliar campaign_id -> accountId para logs que no incluyan accountId en details_json
    const campaignAccountMap = new Map<string, string>();
    try {
      const campRows = db
        .prepare("SELECT id, metadata_json FROM linear_campaigns WHERE workspace_id = ?")
        .all(ws) as Array<{ id: string; metadata_json: string | null }>;
      for (const c of campRows) {
        if (!c.metadata_json) continue;
        try {
          const meta = JSON.parse(c.metadata_json) as Record<string, unknown>;
          const acc = cleanAccountId(
            meta.accountId || meta.senderAccountId || meta.linkedinAccountId || meta.assignedAccountId
          );
          if (acc) campaignAccountMap.set(c.id, acc);
        } catch {
          // ignore
        }
      }
    } catch {
      // ignore
    }

    const events: LiveActivityItem[] = [];

    // 1. Logs de ejecución de campañas (acciones del Asistente IA y Plataforma)
    try {
      const rows = db
        .prepare(
          `SELECT id, campaign_id, lead_name, node_label, node_type, timestamp, status, message, details_json
           FROM campaign_execution_logs_v2
           WHERE workspace_id = ?
           ORDER BY timestamp DESC
           LIMIT 40`
        )
        .all(ws) as Array<{
        id: string;
        campaign_id: string | null;
        lead_name: string | null;
        node_label: string | null;
        node_type: string | null;
        timestamp: string;
        status: string;
        message: string | null;
        details_json: string | null;
      }>;

      for (const r of rows) {
        const ts = normalizeIsoTimestamp(r.timestamp);
        if (!ts) continue;
        let details: Record<string, unknown> = {};
        if (r.details_json) {
          try {
            details = JSON.parse(r.details_json) as Record<string, unknown>;
          } catch {
            details = {};
          }
        }
        const rawAcc =
          details.accountId ||
          details.senderAccountId ||
          details.unipileAccountId ||
          (r.campaign_id ? campaignAccountMap.get(r.campaign_id) : undefined);

        const stepTitle = r.node_label || r.node_type || "Paso de campaña";
        const leadLabel = r.lead_name || "Prospecto";
        events.push({
          id: `camp-${r.id}`,
          category: "campaigns",
          actor: isAssistantCampaignNode(r.node_type || "") ? "assistant" : "platform",
          status: mapCampaignStatus(r.status),
          title: `${stepTitle} · ${leadLabel}`,
          detail: r.message || r.campaign_id || "Ejecución de secuencia",
          timestamp: ts,
          actionUrl: "/campaigns",
          ...resolveAccount(rawAcc),
        });
      }
    } catch {
      // ignore if table is empty or missing
    }

    // 2. Actividad y aprobaciones pendientes del Asistente SDR IA
    try {
      const logsKey = toSdrScopedKey(ws, "logs");
      const logsRow = db
        .prepare("SELECT payload_json FROM sdr_state_v2 WHERE key = ? AND workspace_id = ?")
        .get(logsKey, ws) as { payload_json?: string } | undefined;

      if (logsRow?.payload_json) {
        const parsedLogs = JSON.parse(logsRow.payload_json);
        if (Array.isArray(parsedLogs)) {
          const recentLogs = parsedLogs.slice(-25);
          for (let i = 0; i < recentLogs.length; i++) {
            const item = recentLogs[i] as Record<string, unknown> | null;
            if (!item || typeof item !== "object") continue;
            const ts = normalizeIsoTimestamp(item.timestamp || item.createdAt || item.date);
            if (!ts) continue;
            const leadName = String(item.leadName || item.prospectName || "").trim();
            const actionLabel = String(item.action || item.type || item.summary || "Interacción SDR").trim();
            const detail = String(
              item.message || item.reply || item.reason || item.detail || actionLabel
            ).trim();
            events.push({
              id: `sdr-log-${String(item.id || i)}-${ts}`,
              category: "sdr",
              actor: "assistant",
              status: "success",
              title: leadName ? `${actionLabel} · ${leadName}` : actionLabel,
              detail,
              timestamp: ts,
              actionUrl: "/sdr-assistant",
              ...resolveAccount(item.accountId || item.unipileAccountId || item.linkedinAccountId),
            });
          }
        }
      }

      const pendingKey = toSdrScopedKey(ws, "pending");
      const pendRow = db
        .prepare("SELECT payload_json FROM sdr_state_v2 WHERE key = ? AND workspace_id = ?")
        .get(pendingKey, ws) as { payload_json?: string } | undefined;

      if (pendRow?.payload_json) {
        const parsedPend = JSON.parse(pendRow.payload_json);
        if (Array.isArray(parsedPend)) {
          const pendingItems = parsedPend
            .filter(
              (p: unknown) =>
                p && typeof p === "object" && (p as Record<string, unknown>).status === "pending"
            )
            .slice(0, 15) as Array<Record<string, unknown>>;

          for (let i = 0; i < pendingItems.length; i++) {
            const p = pendingItems[i];
            const ts =
              normalizeIsoTimestamp(p.createdAt || p.updatedAt || p.timestamp) ||
              new Date().toISOString();
            const leadName = String(p.leadName || p.prospectName || "Prospecto").trim();
            const detail = String(
              p.suggestedReply || p.draft || p.reason || p.lastMessage || "Pendiente de aprobación"
            ).trim();
            events.push({
              id: `sdr-pend-${String(p.id || i)}`,
              category: "sdr",
              actor: "assistant",
              status: "pending",
              title: `Respuesta pendiente · ${leadName}`,
              detail,
              timestamp: ts,
              actionUrl: "/sdr-assistant",
              ...resolveAccount(p.accountId || p.unipileAccountId || p.linkedinAccountId),
            });
          }
        }
      }
    } catch {
      // ignore
    }

    // 3. Comentarios de valor publicados con IA
    try {
      const commentRows = db
        .prepare(
          `SELECT account_id, post_key, post_url, comment_preview, commented_at
           FROM value_commented_posts_v1
           WHERE workspace_id = ?
           ORDER BY commented_at DESC
           LIMIT 20`
        )
        .all(ws) as Array<{
        account_id: string | null;
        post_key: string;
        post_url: string | null;
        comment_preview: string | null;
        commented_at: string;
      }>;

      for (const c of commentRows) {
        const ts = normalizeIsoTimestamp(c.commented_at);
        if (!ts) continue;
        const preview = c.comment_preview ? c.comment_preview.trim() : "";
        events.push({
          id: `cmt-${c.post_key}-${ts}`,
          category: "comments",
          actor: "assistant",
          status: "success",
          title: preview
            ? `“${preview.slice(0, 90)}${preview.length > 90 ? "..." : ""}”`
            : "Comentario de valor publicado",
          detail: c.post_url || c.post_key,
          timestamp: ts,
          actionUrl: "/signals/competitors",
          ...resolveAccount(c.account_id),
        });
      }
    } catch {
      // ignore
    }

    // 4. Leads cosechados por Signal Radar
    try {
      const leadRows = db
        .prepare(
          `SELECT id, full_name, created_at, metadata_json
           FROM crm_leads_360
           WHERE workspace_id = ?
           ORDER BY created_at DESC
           LIMIT 25`
        )
        .all(ws) as Array<{
        id: string;
        full_name: string;
        created_at: string;
        metadata_json: string | null;
      }>;

      for (const l of leadRows) {
        const ts = normalizeIsoTimestamp(l.created_at);
        if (!ts) continue;
        let meta: Record<string, unknown> = {};
        try {
          meta = l.metadata_json ? (JSON.parse(l.metadata_json) as Record<string, unknown>) : {};
        } catch {
          meta = {};
        }
        const detail = String(
          meta.signalSnippet || meta.signalSource || "Capturado en Signal Radar"
        ).trim();
        events.push({
          id: `sig-${l.id}`,
          category: "signals",
          actor: "platform",
          status: "info",
          title: l.full_name || "Prospecto capturado",
          detail,
          timestamp: ts,
          actionUrl: "/leads",
          ...resolveAccount(
            meta.accountId || meta.assignedAccountId || meta.ownerAccountId || meta.unipileAccountId
          ),
        });
      }
    } catch {
      // ignore
    }

    // 5. Posts virales programados o publicados
    try {
      const postRows = db
        .prepare(
          `SELECT id, title, status, scheduled_at, published_at, created_at, target_account_id
           FROM viral_posts
           WHERE workspace_id = ?
           ORDER BY COALESCE(published_at, scheduled_at, created_at) DESC
           LIMIT 15`
        )
        .all(ws) as Array<{
        id: string;
        title: string | null;
        status: string | null;
        scheduled_at: string | null;
        published_at: string | null;
        created_at: string;
        target_account_id: string | null;
      }>;

      for (const p of postRows) {
        const ts = normalizeIsoTimestamp(p.published_at || p.scheduled_at || p.created_at);
        if (!ts) continue;
        const st = String(p.status || "draft").toLowerCase();
        const mappedStatus: LiveActivityItem["status"] =
          st === "published" ? "success" : st === "scheduled" ? "pending" : "info";
        events.push({
          id: `post-${p.id}`,
          category: "posts",
          actor: "platform",
          status: mappedStatus,
          title: p.title || "Post LinkedIn",
          detail: st,
          timestamp: ts,
          actionUrl: "/viral-posts/radar",
          ...resolveAccount(p.target_account_id),
        });
      }
    } catch {
      // ignore
    }

    // 6. Notificaciones y eventos del sistema
    try {
      const notifRows = db
        .prepare(
          `SELECT id, target_account_id, severity, title, message, action_url, created_at
           FROM workspace_notifications_v1
           WHERE workspace_id = ?
           ORDER BY created_at DESC
           LIMIT 20`
        )
        .all(ws) as Array<{
        id: string;
        target_account_id: string | null;
        severity: string | null;
        title: string;
        message: string;
        action_url: string | null;
        created_at: string;
      }>;

      for (const n of notifRows) {
        const ts = normalizeIsoTimestamp(n.created_at);
        if (!ts) continue;
        events.push({
          id: `sys-${n.id}`,
          category: "system",
          actor: "platform",
          status: mapNotificationSeverity(n.severity || "info"),
          title: n.title,
          detail: n.message,
          timestamp: ts,
          actionUrl: n.action_url || undefined,
          ...resolveAccount(n.target_account_id),
        });
      }
    } catch {
      // ignore
    }

    events.sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));

    // Control por rol: un miembro con slot asignado solo ve la actividad de su cuenta
    const isMemberScoped =
      !auth.isSuperAdmin &&
      auth.effectiveUser.role === "member" &&
      Boolean(auth.effectiveUser.assignedAccountId);
    const forcedAccountId = isMemberScoped
      ? cleanAccountId(auth.effectiveUser.assignedAccountId)
      : "";
    const requestedAccountId = cleanAccountId(searchParams.get("accountId"));
    const effectiveAccountFilter =
      forcedAccountId ||
      (requestedAccountId && requestedAccountId !== "all" ? requestedAccountId : "");

    const accountFilteredEvents = effectiveAccountFilter
      ? events.filter((item) => item.accountId === effectiveAccountFilter)
      : events;

    const counts: Record<"all" | LiveActivityCategory, number> = {
      all: accountFilteredEvents.length,
      campaigns: 0,
      sdr: 0,
      signals: 0,
      comments: 0,
      posts: 0,
      system: 0,
    };
    for (const item of accountFilteredEvents) {
      counts[item.category] += 1;
    }

    const filtered =
      categoryFilter === "all"
        ? accountFilteredEvents
        : accountFilteredEvents.filter((item) => item.category === categoryFilter);

    const visibleAccounts = isMemberScoped
      ? workspaceAccounts.filter((acc) => acc.id === forcedAccountId)
      : workspaceAccounts;

    return NextResponse.json({
      ok: true,
      updatedAt: new Date().toISOString(),
      accounts: visibleAccounts,
      isMemberScoped,
      activeAccountId: effectiveAccountFilter || "all",
      counts,
      items: filtered.slice(0, limit),
    });
  } catch (err: unknown) {
    const message =
      err instanceof Error ? err.message : "Error cargando actividad reciente";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
