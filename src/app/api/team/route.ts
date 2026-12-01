import { requireAdminOrSuperAdmin, requireAuth } from "@/lib/auth/session";
import { isResendConfigured, sendTeamInviteEmail } from "@/lib/email/resend";
import { getSocialSellingDb } from "@/lib/persistence/db";
import { getWorkspacePlanLimits } from "@/lib/saas/limits";
import {
  deleteTeamMemberSubscriber,
  syncTeamMembersToSubscribers,
} from "@/lib/saas/subscribers-db";
import { NextRequest, NextResponse } from "next/server";

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const auth = await requireAuth(req, searchParams.get("workspaceId"));
    if (!auth.ok) return auth.response;

    const workspaceId = auth.workspaceId;
    const db = getSocialSellingDb();

    const memberRows = db
      .prepare("SELECT payload_json FROM team_members_v2 WHERE workspace_id = ? ORDER BY updated_at DESC")
      .all(workspaceId) as Array<{ payload_json: string }>;

    const invitationRows = db
      .prepare(
        "SELECT payload_json FROM team_invitations_v2 WHERE workspace_id = ? ORDER BY updated_at DESC"
      )
      .all(workspaceId) as Array<{ payload_json: string }>;

    const members = memberRows
      .map((r) => {
        try {
          return JSON.parse(r.payload_json);
        } catch {
          return null;
        }
      })
      .filter(Boolean);

    const invitations = invitationRows
      .map((r) => {
        try {
          return JSON.parse(r.payload_json);
        } catch {
          return null;
        }
      })
      .filter(Boolean);

    return NextResponse.json({ ok: true, members, invitations });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Error al consultar equipo";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const requestedWs =
      typeof body.workspaceId === "string" && body.workspaceId.trim()
        ? body.workspaceId.trim()
        : null;
    const auth = await requireAdminOrSuperAdmin(req, requestedWs);
    if (!auth.ok) return auth.response;

    const workspaceId = auth.workspaceId;
    const db = getSocialSellingDb();
    const now = new Date().toISOString();

    if (Array.isArray(body.members)) {
      const limits = getWorkspacePlanLimits(workspaceId, auth);
      if (!limits.isUnlimited && body.members.length > limits.maxTeamMembers) {
        return NextResponse.json(
          {
            ok: false,
            errorCode: "TEAM_LIMIT_REACHED",
            error: `Tu plan permite hasta ${limits.maxTeamMembers} miembro(s) adicional(es) de equipo.`,
          },
          { status: 403 }
        );
      }

      const existingRows = db
        .prepare("SELECT email FROM team_members_v2 WHERE workspace_id = ?")
        .all(workspaceId) as Array<{ email: string }>;
      const knownEmails = new Set(
        existingRows.map((r) => String(r.email || "").trim().toLowerCase()).filter(Boolean)
      );

      const tx = db.transaction((items: Array<Record<string, unknown>>) => {
        db.prepare("DELETE FROM team_members_v2 WHERE workspace_id = ?").run(workspaceId);
        const stmt = db.prepare(`
          INSERT OR REPLACE INTO team_members_v2 (id, workspace_id, email, updated_at, payload_json)
          VALUES (?, ?, ?, ?, ?)
        `);
        for (const m of items) {
          if (!m || typeof m.id !== "string") continue;
          stmt.run(m.id, workspaceId, String(m.email || ""), now, JSON.stringify(m));
        }
      });
      tx(body.members);

      // Sincronizar miembros del equipo en saas_subscribers para que puedan iniciar sesión en /signin
      syncTeamMembersToSubscribers(
        workspaceId,
        body.members as Array<{ id?: unknown; email?: unknown; name?: unknown; assignedAccountId?: unknown }>
      );

      // Notificar por correo a los miembros recién agregados
      if (isResendConfigured()) {
        const origin =
          process.env.NEXT_PUBLIC_APP_URL?.trim().replace(/\/+$/, "") ||
          `${req.headers.get("x-forwarded-proto") || "https"}://${req.headers.get("host") || "app.inhubflow.online"}`;
        for (const m of body.members as Array<Record<string, unknown>>) {
          const email = typeof m?.email === "string" ? m.email.trim().toLowerCase() : "";
          if (email && !knownEmails.has(email)) {
            sendTeamInviteEmail({
              to: email,
              companyName: auth.effectiveUser.companyName || auth.effectiveUser.name,
              inviterName: auth.sessionUser.name,
              activateUrl: `${origin}/reset-password`,
            }).catch(() => {});
          }
        }
      }
    }

    if (Array.isArray(body.invitations)) {
      const tx = db.transaction((items: Array<Record<string, unknown>>) => {
        db.prepare("DELETE FROM team_invitations_v2 WHERE workspace_id = ?").run(workspaceId);
        const stmt = db.prepare(`
          INSERT OR REPLACE INTO team_invitations_v2 (id, workspace_id, email, status, updated_at, payload_json)
          VALUES (?, ?, ?, ?, ?, ?)
        `);
        for (const inv of items) {
          if (!inv || typeof inv.id !== "string") continue;
          stmt.run(
            inv.id,
            workspaceId,
            String(inv.email || ""),
            String(inv.status || "pending"),
            now,
            JSON.stringify(inv)
          );
        }
      });
      tx(body.invitations);
    }

    return NextResponse.json({ ok: true });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Error al sincronizar equipo";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const auth = await requireAdminOrSuperAdmin(req, searchParams.get("workspaceId"));
    if (!auth.ok) return auth.response;

    const kind = searchParams.get("kind");
    const id = searchParams.get("id");
    if (!id || (kind !== "member" && kind !== "invitation")) {
      return NextResponse.json(
        { ok: false, error: "Se requieren parámetros kind (member|invitation) e id." },
        { status: 400 }
      );
    }

    const db = getSocialSellingDb();
    if (kind === "member") {
      deleteTeamMemberSubscriber(auth.workspaceId, id);
      db.prepare("DELETE FROM team_members_v2 WHERE id = ? AND workspace_id = ?").run(
        id,
        auth.workspaceId
      );
    } else {
      db.prepare("DELETE FROM team_invitations_v2 WHERE id = ? AND workspace_id = ?").run(
        id,
        auth.workspaceId
      );
    }

    return NextResponse.json({ ok: true });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Error al eliminar elemento del equipo";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
