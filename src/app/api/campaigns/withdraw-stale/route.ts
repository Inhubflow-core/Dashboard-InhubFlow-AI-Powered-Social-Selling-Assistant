import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth/session";
import { getSocialSellingDb } from "@/lib/persistence/db";
import { resolveWorkspaceUnipileAccountId } from "@/lib/unipile/workspace-account";
import { withdrawStaleInvitationsForWorkspace } from "@/lib/campaigns/cron-worker";

export async function POST(req: NextRequest) {
  const auth = await requireAuth(req);
  if (!auth.ok) return auth.response;

  try {
    const body = await req.json().catch(() => ({}));
    const rawMaxAge = Number(body.maxAgeDays);
    const maxAgeDays =
      Number.isFinite(rawMaxAge) && rawMaxAge >= 7 && rawMaxAge <= 90 ? Math.floor(rawMaxAge) : 14;
    const requestedAccountId =
      typeof body.accountId === "string" && body.accountId.trim()
        ? body.accountId.trim()
        : undefined;

    const db = getSocialSellingDb();
    let targetAccounts: Array<{ remoteId: string; meta: Record<string, any> }> = [];

    if (requestedAccountId) {
      const resolved = resolveWorkspaceUnipileAccountId(auth, requestedAccountId, {
        allowScannerFallback: false,
      });
      if (!resolved.ok || !resolved.accountId) {
        return NextResponse.json(
          { ok: false, error: resolved.error || "No se encontró una cuenta activa de LinkedIn." },
          { status: resolved.forbidden ? 403 : 400 }
        );
      }
      targetAccounts = [{ remoteId: resolved.accountId, meta: {} }];
    } else {
      const rows = db
        .prepare(
          "SELECT id, unipile_account_id, status, payload_json FROM linkedin_accounts_v2 WHERE workspace_id = ?"
        )
        .all(auth.workspaceId) as Array<{
        id: string;
        unipile_account_id: string | null;
        status: string;
        payload_json: string;
      }>;
      const seen = new Set<string>();
      for (const row of rows) {
        const st = String(row.status || "").toUpperCase();
        if (st && st !== "OK" && st !== "CONNECTED" && st !== "RUNNING" && st !== "ACTIVE") {
          continue;
        }
        const remoteId = String(row.unipile_account_id || row.id).replace(/^acc-li-/, "").trim();
        if (!remoteId || seen.has(remoteId)) continue;
        let meta: Record<string, any> = {};
        try {
          meta = row.payload_json ? JSON.parse(row.payload_json) : {};
        } catch {
          meta = {};
        }
        seen.add(remoteId);
        targetAccounts.push({ remoteId, meta });
      }
    }

    if (targetAccounts.length === 0) {
      return NextResponse.json({
        ok: true,
        withdrawn: 0,
        checked: 0,
        maxAgeDays,
        errors: [],
      });
    }

    const result = await withdrawStaleInvitationsForWorkspace(
      auth.workspaceId,
      targetAccounts,
      maxAgeDays
    );

    return NextResponse.json({
      ok: true,
      maxAgeDays,
      withdrawn: result.withdrawn,
      checked: result.checked,
      errors: result.errors,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Error retirando invitaciones pendientes";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
