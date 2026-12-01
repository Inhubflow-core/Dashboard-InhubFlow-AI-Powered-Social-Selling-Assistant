import { NextRequest, NextResponse } from "next/server";
import { requireSuperAdmin } from "@/lib/auth/session";
import { getSocialSellingDb } from "@/lib/persistence/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Endpoint exclusivo de SuperAdmin para limpiar TODOS los datos operativos de prueba
 * (leads, listas, pipeline, campañas, logs, radares de señales, inbox, webhooks, sesiones bot
 * y posts NO publicados), preservando al 100%:
 * - Publicaciones ya emitidas (`viral_posts` con `status = 'published'`)
 * - Configuración y Base de Conocimiento del Asistente SDR IA (`sdr_state_v2`)
 * - Cuentas de LinkedIn, usuarios (`saas_subscribers`), equipo y configuración de workspace.
 */
export async function POST(req: NextRequest) {
  const auth = await requireSuperAdmin(req);
  if (!auth.ok) return auth.response;

  try {
    const body = await req.json().catch(() => ({}));
    const scope = body?.scope === "workspace" ? "workspace" : "all";
    const targetWorkspaceId =
      typeof body?.workspaceId === "string" && body.workspaceId.trim()
        ? body.workspaceId.trim()
        : auth.workspaceId;

    const db = getSocialSellingDb();
    const deleted: Record<string, number> = {};

    const safeDelete = (table: string, extraWhere = "", params: unknown[] = []) => {
      try {
        const whereParts: string[] = [];
        const finalParams: unknown[] = [];
        if (scope === "workspace") {
          whereParts.push("workspace_id = ?");
          finalParams.push(targetWorkspaceId);
        }
        if (extraWhere) {
          whereParts.push(`(${extraWhere})`);
          finalParams.push(...params);
        }
        const whereSql = whereParts.length > 0 ? ` WHERE ${whereParts.join(" AND ")}` : "";
        const info = db.prepare(`DELETE FROM ${table}${whereSql}`).run(...finalParams);
        deleted[table] = Number(info.changes || 0);
      } catch {
        deleted[table] = 0;
      }
    };

    db.transaction(() => {
      // 1. Leads, listas y Pipeline CRM
      safeDelete("crm_leads_360");
      safeDelete("crm_lead_lists");
      safeDelete("leads");
      safeDelete("pipeline_deals_v2");

      // 2. Publicaciones (preservando las que ya están publicadas)
      safeDelete("viral_posts", "status != 'published'");

      // 3. Campañas, ejecuciones, logs y pacing
      safeDelete("linear_campaigns");
      safeDelete("campaign_workflows");
      safeDelete("campaign_executions");
      safeDelete("campaign_execution_logs");
      safeDelete("campaign_execution_logs_v2");
      safeDelete("campaign_daily_pacing_v2");
      safeDelete("account_daily_pacing");

      // 4. Radares de Señales
      safeDelete("signal_monitors");

      // 5. Inbox, conversaciones, webhooks y sesiones del bot
      safeDelete("inbox_conversations_v2");
      safeDelete("conversation_messages");
      safeDelete("conversations");
      safeDelete("webhook_events");
      safeDelete("agent_messages_v1");
      safeDelete("agent_sessions_v1");

      // 6. Registrar marca de reset global para propagar limpieza a todos los navegadores
      const resetNow = new Date().toISOString();
      db.prepare(
        `INSERT OR REPLACE INTO workspace_settings_v2 (key, updated_at, payload_json)
         VALUES ('global_reset_at', ?, ?)`
      ).run(resetNow, JSON.stringify({ resetAt: resetNow }));
    })();

    // Devolver los posts publicados preservados para sincronizar el navegador limpio
    let publishedPosts: Array<Record<string, unknown>> = [];
    try {
      const rows = db
        .prepare("SELECT * FROM viral_posts WHERE status = 'published' ORDER BY published_at DESC")
        .all() as Array<Record<string, any>>;
      publishedPosts = rows.map((r) => {
        let meta: Record<string, unknown> = {};
        try {
          meta = r.metadata_json ? JSON.parse(String(r.metadata_json)) : {};
        } catch {}
        return {
          ...meta,
          id: r.id,
          title: r.title,
          format: r.format || "text",
          content: r.content || "",
          status: "published",
          publishedAt: r.published_at || undefined,
          createdAt: r.created_at,
          linkedinPostId: r.linkedin_post_id || undefined,
          postUrl: r.post_url || undefined,
          targetAccountId: r.target_account_id || undefined,
          leadMagnetKeyword: r.lead_magnet_keyword || "SISTEMA",
        };
      });
    } catch {}

    let preservedSdrKeys = 0;
    try {
      preservedSdrKeys = Number(
        (db.prepare("SELECT COUNT(*) as c FROM sdr_state_v2").get() as { c: number })?.c || 0
      );
    } catch {}

    return NextResponse.json({
      ok: true,
      scope,
      workspaceId: scope === "workspace" ? targetWorkspaceId : "all",
      deleted,
      publishedPosts,
      preserved: {
        publishedPosts: publishedPosts.length,
        sdrConfigEntries: preservedSdrKeys,
      },
    });
  } catch (err) {
    console.error("[API /admin/reset-workspace-data] Error:", err);
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "Reset failed" },
      { status: 500 }
    );
  }
}
