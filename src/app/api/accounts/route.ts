import { requireAdminOrSuperAdmin, requireAuth } from "@/lib/auth/session";
import { getSocialSellingDb } from "@/lib/persistence/db";
import { getWorkspacePlanLimits } from "@/lib/saas/limits";
import { NextRequest, NextResponse } from "next/server";

export async function GET(req: NextRequest) {
  const auth = await requireAuth(req);
  if (!auth.ok) return auth.response;

  try {
    const db = getSocialSellingDb();
    const isUnscopedSuperAdmin =
      auth.isSuperAdmin && auth.effectiveUser.id === auth.sessionUser.id;

    const rows = isUnscopedSuperAdmin
      ? (db
          .prepare("SELECT workspace_id, payload_json FROM linkedin_accounts_v2 ORDER BY updated_at DESC")
          .all() as Array<{ workspace_id: string; payload_json: string }>)
      : (db
          .prepare(
            "SELECT workspace_id, payload_json FROM linkedin_accounts_v2 WHERE workspace_id = ? ORDER BY updated_at DESC"
          )
          .all(auth.workspaceId) as Array<{ workspace_id: string; payload_json: string }>);

    let accounts = rows
      .map((r): Record<string, unknown> | null => {
        try {
          const parsed = JSON.parse(r.payload_json) as Record<string, unknown>;
          return { ...parsed, ownerId: parsed.ownerId || r.workspace_id };
        } catch {
          return null;
        }
      })
      .filter((a): a is Record<string, unknown> => a !== null);

    if (!auth.isSuperAdmin && auth.effectiveUser.role === "member") {
      const assignedId = auth.effectiveUser.assignedAccountId;
      accounts = accounts.filter(
        (acc) =>
          acc.assignedUserId === auth.effectiveUser.id ||
          (assignedId && (acc.id === assignedId || acc.unipileAccountId === assignedId))
      );
    }

    return NextResponse.json({ ok: true, accounts });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Error al consultar cuentas";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

export async function PUT(req: NextRequest) {
  const auth = await requireAdminOrSuperAdmin(req);
  if (!auth.ok) return auth.response;

  try {
    const body = await req.json().catch(() => ({}));
    const db = getSocialSellingDb();
    const now = new Date().toISOString();

    const list = Array.isArray(body.accounts)
      ? body.accounts
      : body.account && typeof body.account === "object"
        ? [body.account]
        : null;

    if (!list) {
      return NextResponse.json(
        { ok: false, error: "Se requiere 'account' o 'accounts[]'." },
        { status: 400 }
      );
    }

    if (!auth.isSuperAdmin) {
      const limits = getWorkspacePlanLimits(auth.workspaceId, auth);
      if (!limits.isUnlimited) {
        const existingRows = db
          .prepare("SELECT id FROM linkedin_accounts_v2 WHERE workspace_id = ?")
          .all(auth.workspaceId) as Array<{ id: string }>;
        const existingIds = new Set(existingRows.map((r) => r.id));
        let addedNew = 0;
        for (const acc of list as Array<Record<string, unknown>>) {
          if (acc && typeof acc.id === "string" && acc.id.trim() && !existingIds.has(acc.id)) {
            existingIds.add(acc.id);
            addedNew++;
          }
        }
        if (addedNew > 0 && existingIds.size > limits.slotsLimit) {
          return NextResponse.json(
            {
              ok: false,
              errorCode: "SLOTS_LIMIT_REACHED",
              error: `Has alcanzado el límite de ${limits.slotsLimit} cuenta(s) de LinkedIn de tu plan.`,
            },
            { status: 403 }
          );
        }
      }
    }

    const stmt = db.prepare(`
      INSERT INTO linkedin_accounts_v2 (
        id, workspace_id, unipile_account_id, name, status, updated_at, payload_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        workspace_id = excluded.workspace_id,
        unipile_account_id = excluded.unipile_account_id,
        name = excluded.name,
        status = excluded.status,
        updated_at = excluded.updated_at,
        payload_json = excluded.payload_json
      WHERE linkedin_accounts_v2.workspace_id = excluded.workspace_id OR ? = 1
    `);

    const tx = db.transaction((items: Array<Record<string, unknown>>) => {
      for (const acc of items) {
        if (!acc || typeof acc.id !== "string" || !acc.id.trim()) continue;
        const targetWs =
          auth.isSuperAdmin && typeof acc.ownerId === "string" && acc.ownerId.trim()
            ? acc.ownerId.trim()
            : auth.workspaceId;
        const scopedAcc = { ...acc, ownerId: targetWs };
        stmt.run(
          acc.id,
          targetWs,
          typeof acc.unipileAccountId === "string" ? acc.unipileAccountId : null,
          String(acc.name || "LinkedIn Account"),
          String(acc.status || "OK"),
          now,
          JSON.stringify(scopedAcc),
          auth.isSuperAdmin ? 1 : 0
        );
      }
    });

    tx(list);
    return NextResponse.json({ ok: true, count: list.length });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Error al guardar cuentas";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  const auth = await requireAdminOrSuperAdmin(req);
  if (!auth.ok) return auth.response;

  try {
    const { searchParams } = new URL(req.url);
    const id = searchParams.get("id");
    const unipileAccountId = searchParams.get("unipileAccountId");
    if (!id && !unipileAccountId) {
      return NextResponse.json(
        { ok: false, error: "Se requiere 'id' o 'unipileAccountId'." },
        { status: 400 }
      );
    }
    const db = getSocialSellingDb();
    const cleanId = (id || "").trim();
    const cleanRemoteId = (unipileAccountId || cleanId.replace(/^acc-li-/, "")).trim();

    if (auth.isSuperAdmin && auth.effectiveUser.id === auth.sessionUser.id) {
      db.prepare("DELETE FROM linkedin_accounts_v2 WHERE id = ? OR unipile_account_id = ? OR id = ?").run(
        cleanId,
        cleanRemoteId,
        `acc-li-${cleanRemoteId}`
      );
    } else {
      db.prepare(
        "DELETE FROM linkedin_accounts_v2 WHERE workspace_id = ? AND (id = ? OR unipile_account_id = ? OR id = ?)"
      ).run(auth.workspaceId, cleanId, cleanRemoteId, `acc-li-${cleanRemoteId}`);
    }
    return NextResponse.json({ ok: true });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Error al eliminar cuenta";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
