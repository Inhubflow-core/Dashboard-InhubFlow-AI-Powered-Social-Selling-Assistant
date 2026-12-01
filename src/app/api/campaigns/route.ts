import { requireAuth } from "@/lib/auth/session";
import {
  getMemberScopeContext,
  matchesMemberScope,
  stampMemberOwnership,
} from "@/lib/auth/member-scope";
import { getSocialSellingDb } from "@/lib/persistence/db";
import type { LinearSequenceCampaign } from "@/lib/campaigns/types";
import { NextRequest, NextResponse } from "next/server";

function rowToLinearCampaign(row: any): LinearSequenceCampaign {
  let metadata: Record<string, any> = {};
  try {
    metadata = row.metadata_json ? JSON.parse(row.metadata_json) : {};
  } catch {
    metadata = {};
  }
  return {
    ...metadata,
    id: row.id,
    name: metadata.name ?? row.name,
    code: metadata.code ?? row.code,
    status: metadata.status ?? row.status ?? "active",
    createdAt: metadata.createdAt ?? row.created_at,
    updatedAt: metadata.updatedAt ?? row.updated_at,
  } as LinearSequenceCampaign;
}

export async function GET(req: NextRequest) {
  const auth = await requireAuth(req);
  if (!auth.ok) return auth.response;

  try {
    const db = getSocialSellingDb();
    const scope = getMemberScopeContext(db, auth);
    const rows = db
      .prepare("SELECT * FROM linear_campaigns WHERE workspace_id = ? ORDER BY code ASC")
      .all(auth.workspaceId);

    const campaigns = rows
      .map(rowToLinearCampaign)
      .filter((c) => matchesMemberScope(c as unknown as Record<string, unknown>, scope));

    return NextResponse.json({
      ok: true,
      campaigns,
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Error al consultar campañas";
    console.error("[Campaigns API GET] Error:", error);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireAuth(req);
  if (!auth.ok) return auth.response;

  try {
    const body = await req.json().catch(() => ({}));
    const incoming: LinearSequenceCampaign[] = Array.isArray(body.campaigns)
      ? body.campaigns
      : body.campaign
      ? [body.campaign]
      : [];

    if (incoming.length === 0) {
      return NextResponse.json(
        { ok: false, error: "Se requiere 'campaign' o 'campaigns'." },
        { status: 400 }
      );
    }

    const db = getSocialSellingDb();
    const scope = getMemberScopeContext(db, auth);
    const nowIso = new Date().toISOString();

    const upsertStmt = db.prepare(`
      INSERT INTO linear_campaigns (
        id, workspace_id, name, code, status, created_at, updated_at, metadata_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        code = excluded.code,
        status = excluded.status,
        updated_at = excluded.updated_at,
        metadata_json = excluded.metadata_json
      WHERE linear_campaigns.workspace_id = excluded.workspace_id
    `);

    let synced = 0;
    const tx = db.transaction((items: LinearSequenceCampaign[]) => {
      for (const rawCamp of items) {
        if (!rawCamp || typeof rawCamp.id !== "string" || !rawCamp.id.trim()) continue;
        const camp = stampMemberOwnership(
          rawCamp as unknown as Record<string, unknown>,
          scope
        ) as unknown as LinearSequenceCampaign;
        upsertStmt.run(
          camp.id.trim(),
          auth.workspaceId,
          camp.name || "Secuencia",
          camp.code || "01_lists",
          camp.status || "active",
          camp.createdAt || nowIso,
          camp.updatedAt || nowIso,
          JSON.stringify(camp)
        );
        synced += 1;
      }
    });

    tx(incoming);

    return NextResponse.json({ ok: true, synced });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Error al guardar campañas";
    console.error("[Campaigns API POST] Error:", error);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
