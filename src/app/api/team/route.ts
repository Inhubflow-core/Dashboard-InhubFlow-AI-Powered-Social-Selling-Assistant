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
      .prepare("SELECT id, payload_json FROM team_members_v2 WHERE workspace_id = ? ORDER BY updated_at DESC")
      .all(workspaceId) as Array<{ id: string; payload_json: string }>;

    const invitationRows = db
      .prepare(
        "SELECT id, payload_json FROM team_invitations_v2 WHERE workspace_id = ? ORDER BY updated_at DESC"
      )
      .all(workspaceId) as Array<{ id: string; payload_json: string }>;

    const activatedSubRows = db
      .prepare(
        "SELECT LOWER(email) as email, name FROM saas_subscribers WHERE parent_workspace_id = ? AND password_hash IS NOT NULL AND TRIM(password_hash) != ''"
      )
      .all(workspaceId) as Array<{ email: string; name?: string }>;
    const activatedEmails = new Map<string, string>();
    for (const sr of activatedSubRows) {
      if (sr.email) activatedEmails.set(sr.email.trim().toLowerCase(), sr.name || "");
    }

    let members = memberRows
      .map((r) => {
        try {
          return JSON.parse(r.payload_json);
        } catch {
          return null;
        }
      })
      .filter(Boolean) as Array<Record<string, any>>;

    let invitations = invitationRows
      .map((r) => {
        try {
          return JSON.parse(r.payload_json);
        } catch {
          return null;
        }
      })
      .filter(Boolean) as Array<Record<string, any>>;

    // Reconciliar estado real:
    // 1) Si una invitación pendiente ya tiene password_hash en saas_subscribers, promoverla a miembro activo.
    // 2) Si un miembro aparece en team_members_v2 Y tiene invitación pendiente sin activar (bug previo de doble inserción),
    //    quitarlo de team_members_v2 para que figure únicamente en Invitaciones Pendientes hasta aceptar.
    const nowIso = new Date().toISOString();
    const pendingInviteEmails = new Set<string>();
    const memberEmails = new Set(
      members.map((m) => String(m?.email || "").trim().toLowerCase()).filter(Boolean)
    );

    const txReconcile = db.transaction(() => {
      for (let idx = 0; idx < invitations.length; idx++) {
        const inv = invitations[idx];
        const invEmail = String(inv?.email || "").trim().toLowerCase();
        if (!invEmail || inv?.status !== "pending") continue;

        if (activatedEmails.has(invEmail)) {
          const acceptedInv = { ...inv, status: "accepted", acceptedAt: nowIso };
          invitations[idx] = acceptedInv;
          db.prepare(
            "UPDATE team_invitations_v2 SET status = 'accepted', updated_at = ?, payload_json = ? WHERE id = ? AND workspace_id = ?"
          ).run(nowIso, JSON.stringify(acceptedInv), String(inv.id), workspaceId);

          if (!memberEmails.has(invEmail)) {
            const newMemberId = `member-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
            const newMember = {
              id: newMemberId,
              name: activatedEmails.get(invEmail) || invEmail.split("@")[0],
              email: invEmail,
              role: inv.role === "admin" ? "admin" : "member",
              ownerId: workspaceId,
              assignedAccountId: inv.assignedAccountId || null,
              accountName: null,
              status: "active",
              joinedAt: nowIso,
            };
            db.prepare(
              "INSERT OR REPLACE INTO team_members_v2 (id, workspace_id, email, updated_at, payload_json) VALUES (?, ?, ?, ?, ?)"
            ).run(newMemberId, workspaceId, invEmail, nowIso, JSON.stringify(newMember));
            members.push(newMember);
            memberEmails.add(invEmail);
          }
        } else {
          pendingInviteEmails.add(invEmail);
        }
      }

      if (pendingInviteEmails.size > 0) {
        const filteredMembers: Array<Record<string, any>> = [];
        for (const m of members) {
          const mEmail = String(m?.email || "").trim().toLowerCase();
          if (mEmail && pendingInviteEmails.has(mEmail) && !activatedEmails.has(mEmail)) {
            db.prepare(
              "DELETE FROM team_members_v2 WHERE workspace_id = ? AND (id = ? OR LOWER(email) = LOWER(?))"
            ).run(workspaceId, String(m.id || ""), mEmail);
            continue;
          }
          filteredMembers.push(m);
        }
        members = filteredMembers;
      }
    });
    txReconcile();

    const activePendingInvitations = invitations.filter((inv) => inv?.status === "pending");

    return NextResponse.json({ ok: true, members, invitations: activePendingInvitations });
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

    const incomingMembers = Array.isArray(body.members)
      ? (body.members as Array<Record<string, unknown>>)
      : [];
    const incomingInvitations = Array.isArray(body.invitations)
      ? (body.invitations as Array<Record<string, unknown>>)
      : [];

    const existingMemberRows = db
      .prepare("SELECT email FROM team_members_v2 WHERE workspace_id = ?")
      .all(workspaceId) as Array<{ email: string }>;
    const existingInviteRows = db
      .prepare("SELECT email FROM team_invitations_v2 WHERE workspace_id = ? AND status = 'pending'")
      .all(workspaceId) as Array<{ email: string }>;
    const knownEmails = new Set([
      ...existingMemberRows.map((r) => String(r.email || "").trim().toLowerCase()),
      ...existingInviteRows.map((r) => String(r.email || "").trim().toLowerCase()),
    ].filter(Boolean));

    // Calcular correos únicos ocupados entre miembros activos + invitaciones pendientes
    const uniqueUsedEmails = new Set<string>();
    for (const m of incomingMembers) {
      const em = typeof m?.email === "string" ? m.email.trim().toLowerCase() : "";
      if (em) uniqueUsedEmails.add(em);
    }
    for (const inv of incomingInvitations) {
      if (inv?.status !== "pending") continue;
      const em = typeof inv?.email === "string" ? inv.email.trim().toLowerCase() : "";
      if (em) uniqueUsedEmails.add(em);
    }

    const limits = getWorkspacePlanLimits(workspaceId, auth);
    if (!limits.isUnlimited && uniqueUsedEmails.size > limits.maxTeamMembers) {
      return NextResponse.json(
        {
          ok: false,
          errorCode: "TEAM_LIMIT_REACHED",
          error: `Tu plan permite hasta ${limits.maxTeamMembers} miembro(s) adicional(es) de equipo.`,
        },
        { status: 403 }
      );
    }

    if (Array.isArray(body.members)) {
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
      tx(incomingMembers);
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
      tx(incomingInvitations);
    }

    // Sincronizar miembros activos + invitados pendientes en saas_subscribers para que puedan activar su contraseña en /reset-password o /activate
    const subscriberSyncMap = new Map<
      string,
      { id?: unknown; email?: unknown; name?: unknown; assignedAccountId?: unknown }
    >();
    for (const inv of incomingInvitations) {
      if (inv?.status !== "pending") continue;
      const email = typeof inv?.email === "string" ? inv.email.trim().toLowerCase() : "";
      if (!email) continue;
      subscriberSyncMap.set(email, {
        id: inv.id,
        email,
        name: email.split("@")[0],
        assignedAccountId: inv.assignedAccountId ?? null,
      });
    }
    for (const m of incomingMembers) {
      const email = typeof m?.email === "string" ? m.email.trim().toLowerCase() : "";
      if (!email) continue;
      subscriberSyncMap.set(email, {
        id: m.id,
        email,
        name: m.name || email.split("@")[0],
        assignedAccountId: m.assignedAccountId ?? null,
      });
    }
    syncTeamMembersToSubscribers(workspaceId, Array.from(subscriberSyncMap.values()));

    // Notificar por correo a los miembros o invitados recién agregados
    if (isResendConfigured()) {
      const origin =
        process.env.NEXT_PUBLIC_APP_URL?.trim().replace(/\/+$/, "") ||
        `${req.headers.get("x-forwarded-proto") || "https"}://${req.headers.get("host") || "app.inhubflow.online"}`;
      for (const email of subscriberSyncMap.keys()) {
        if (!knownEmails.has(email)) {
          sendTeamInviteEmail({
            to: email,
            companyName: auth.effectiveUser.companyName || auth.effectiveUser.name,
            inviterName: auth.sessionUser.name,
            activateUrl: `${origin}/reset-password?mode=activate&email=${encodeURIComponent(email)}`,
          }).catch(() => {});
        }
      }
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
      const invRow = db
        .prepare("SELECT email FROM team_invitations_v2 WHERE id = ? AND workspace_id = ?")
        .get(id, auth.workspaceId) as { email?: string } | undefined;
      db.prepare("DELETE FROM team_invitations_v2 WHERE id = ? AND workspace_id = ?").run(
        id,
        auth.workspaceId
      );
      if (invRow?.email) {
        db.prepare(
          "DELETE FROM saas_subscribers WHERE LOWER(email) = LOWER(?) AND parent_workspace_id = ? AND role = 'member' AND (password_hash IS NULL OR TRIM(password_hash) = '')"
        ).run(invRow.email, auth.workspaceId);
      }
    }

    return NextResponse.json({ ok: true });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Error al eliminar elemento del equipo";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
