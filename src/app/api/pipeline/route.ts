import { requireAuth } from "@/lib/auth/session";
import { getSocialSellingDb } from "@/lib/persistence/db";
import {
  resolveRegistryWorkspaceId,
  syncRegistryFromPipelineStage,
} from "@/lib/prospects/registry";
import { NextRequest, NextResponse } from "next/server";

export async function GET(req: NextRequest) {
  const auth = await requireAuth(req);
  if (!auth.ok) return auth.response;

  try {
    const db = getSocialSellingDb();
    const rows = db
      .prepare("SELECT payload_json FROM pipeline_deals_v2 WHERE workspace_id = ? ORDER BY updated_at DESC")
      .all(auth.workspaceId) as Array<{ payload_json: string }>;

    const deals = rows
      .map((r) => {
        try {
          return JSON.parse(r.payload_json);
        } catch {
          return null;
        }
      })
      .filter(Boolean);

    return NextResponse.json({ ok: true, deals });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Error al consultar pipeline";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

export async function PUT(req: NextRequest) {
  const auth = await requireAuth(req);
  if (!auth.ok) return auth.response;

  try {
    const body = await req.json().catch(() => ({}));
    const list = Array.isArray(body.deals)
      ? body.deals
      : body.deal && typeof body.deal === "object"
        ? [body.deal]
        : null;

    if (!list) {
      return NextResponse.json(
        { ok: false, error: "Se requiere 'deals[]' o 'deal'." },
        { status: 400 }
      );
    }

    const db = getSocialSellingDb();
    const now = new Date().toISOString();

    const tx = db.transaction((items: Array<Record<string, unknown>>) => {
      // Safe upsert only: never wipe the workspace table on array PUT so a stale tab
      // or empty payload cannot destroy deals. Explicit deletions use DELETE ?id=...
      const stmt = db.prepare(`
        INSERT INTO pipeline_deals_v2 (
          id, workspace_id, lead_id, stage_id, updated_at, payload_json
        ) VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          lead_id = excluded.lead_id,
          stage_id = excluded.stage_id,
          updated_at = excluded.updated_at,
          payload_json = excluded.payload_json
        WHERE pipeline_deals_v2.workspace_id = excluded.workspace_id
      `);
      const registryWs = resolveRegistryWorkspaceId(db, auth.workspaceId);
      const findLeadStmt = db.prepare(
        "SELECT full_name, linkedin_url, metadata_json FROM crm_leads_360 WHERE id = ? AND workspace_id = ?"
      );
      for (const deal of items) {
        if (!deal || typeof deal.id !== "string" || !deal.id.trim()) continue;
        const leadId = typeof deal.leadId === "string" ? deal.leadId : null;
        const stageId = String(deal.stageId || "lead_captured");
        stmt.run(
          deal.id,
          auth.workspaceId,
          leadId,
          stageId,
          now,
          JSON.stringify(deal)
        );
        if (leadId) {
          const leadRow = findLeadStmt.get(leadId, auth.workspaceId) as
            | { full_name: string; linkedin_url: string | null; metadata_json: string }
            | undefined;
          let providerId: string | null = null;
          if (leadRow?.metadata_json) {
            try {
              const parsed = JSON.parse(leadRow.metadata_json) as { providerId?: string };
              providerId = parsed.providerId || null;
            } catch {}
          }
          syncRegistryFromPipelineStage(db, registryWs, {
            linkedinUrl: leadRow?.linkedin_url || null,
            providerId,
            fullName: leadRow?.full_name || (typeof deal.leadName === "string" ? deal.leadName : null),
            leadId,
            stageId,
          });
        }
      }
    });

    tx(list);
    return NextResponse.json({ ok: true, count: list.length });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Error al guardar pipeline";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  const auth = await requireAuth(req);
  if (!auth.ok) return auth.response;

  try {
    const { searchParams } = new URL(req.url);
    const id = searchParams.get("id");
    if (!id) {
      return NextResponse.json({ ok: false, error: "Se requiere 'id'." }, { status: 400 });
    }
    const db = getSocialSellingDb();
    db.prepare("DELETE FROM pipeline_deals_v2 WHERE id = ? AND workspace_id = ?").run(
      id,
      auth.workspaceId
    );
    return NextResponse.json({ ok: true });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Error al eliminar deal";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
