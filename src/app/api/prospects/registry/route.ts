import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth/session";
import { getSocialSellingDb } from "@/lib/persistence/db";
import {
  canonicalPersonKey,
  clearDoNotContact,
  markProspectStatus,
  resolveRegistryWorkspaceId,
  type ProspectRecord,
} from "@/lib/prospects/registry";

export async function GET(req: NextRequest) {
  const auth = await requireAuth(req);
  if (!auth.ok) return auth.response;

  try {
    const db = getSocialSellingDb();
    const registryWs = resolveRegistryWorkspaceId(db, auth.workspaceId);
    const rows = db
      .prepare(
        `SELECT person_key, linkedin_url, status, owner_account_id, active_product_key, cooldown_until
         FROM workspace_prospect_registry
         WHERE workspace_id = ?`
      )
      .all(registryWs) as Array<
      Pick<
        ProspectRecord,
        | "person_key"
        | "linkedin_url"
        | "status"
        | "owner_account_id"
        | "active_product_key"
        | "cooldown_until"
      >
    >;

    const items = rows.map((r) => ({
      personKey: r.person_key,
      linkedinUrl: r.linkedin_url,
      status: r.status,
      ownerAccountId: r.owner_account_id,
      activeProductKey: r.active_product_key,
      cooldownUntil: r.cooldown_until,
    }));

    return NextResponse.json({ ok: true, items });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Error al consultar registro de prospectos";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireAuth(req);
  if (!auth.ok) return auth.response;

  try {
    const body = await req.json().catch(() => ({}));
    const action = String(body?.action || "").trim();
    const linkedinUrl = typeof body?.linkedinUrl === "string" ? body.linkedinUrl.trim() : "";
    const providerId = typeof body?.providerId === "string" ? body.providerId.trim() : "";
    const fullName = typeof body?.fullName === "string" ? body.fullName.trim() : "";
    const leadId = typeof body?.leadId === "string" ? body.leadId.trim() : "";

    if (action !== "do_not_contact" && action !== "clear_do_not_contact") {
      return NextResponse.json(
        { ok: false, error: "Acción inválida (usa 'do_not_contact' o 'clear_do_not_contact')." },
        { status: 400 }
      );
    }

    if (action === "clear_do_not_contact") {
      const canUnlock = auth.isSuperAdmin || auth.effectiveUser.role !== "member";
      if (!canUnlock) {
        return NextResponse.json(
          { ok: false, error: "Solo un administrador puede quitar el estado No Contactar." },
          { status: 403 }
        );
      }
    }

    const personKey = canonicalPersonKey(linkedinUrl || null, providerId || null, leadId || null);
    if (!personKey) {
      return NextResponse.json(
        { ok: false, error: "Se requiere linkedinUrl o providerId para identificar al prospecto." },
        { status: 400 }
      );
    }

    const db = getSocialSellingDb();
    const registryWs = resolveRegistryWorkspaceId(db, auth.workspaceId);

    if (action === "do_not_contact") {
      markProspectStatus(db, registryWs, {
        personKey,
        fullName: fullName || null,
        linkedinUrl: linkedinUrl || null,
        providerId: providerId || null,
        status: "do_not_contact",
      });
    } else {
      clearDoNotContact(db, registryWs, personKey);
    }

    return NextResponse.json({
      ok: true,
      personKey,
      status: action === "do_not_contact" ? "do_not_contact" : "available",
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Error actualizando estado del prospecto";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
