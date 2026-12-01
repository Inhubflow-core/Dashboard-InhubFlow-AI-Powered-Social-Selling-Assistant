import { NextRequest, NextResponse } from "next/server";
import { requireSuperAdmin } from "@/lib/auth/session";
import { getSocialSellingDb } from "@/lib/persistence/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Endpoint exclusivo de SuperAdmin para limpiar datos operativos de prueba
 * (leads, listas, pipeline, campañas, radares de señales y posts NO publicados),
 * preservando al 100% los posts ya publicados (`status = 'published'`),
 * el Asistente SDR IA (`sdr_state_v2`), cuentas de LinkedIn y usuarios.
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

      // 3. Campañas, ejecuciones y logs
      safeDelete("linear_campaigns");
      safeDelete("campaign_workflows");
      safeDelete("campaign_executions");
      safeDelete("campaign_execution_logs");
      safeDelete("campaign_execution_logs_v2");
      safeDelete("campaign_daily_pacing_v2");

      // 4. Radares de Señales
      safeDelete("signal_monitors");
    })();

    // Confirmar registros preservados
    let preservedPublishedPosts = 0;
    let preservedSdrKeys = 0;
    try {
      preservedPublishedPosts = Number(
        (
          db.prepare("SELECT COUNT(*) as c FROM viral_posts WHERE status = 'published'").get() as {
            c: number;
          }
        )?.c || 0
      );
    } catch {}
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
      preserved: {
        publishedPosts: preservedPublishedPosts,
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
