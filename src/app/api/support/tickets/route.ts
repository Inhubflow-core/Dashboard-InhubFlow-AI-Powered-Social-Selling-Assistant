import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { requireAuth, requireSuperAdmin } from "@/lib/auth/session";
import { getSocialSellingDb } from "@/lib/persistence/db";
import {
  isResendConfigured,
  sendResendEmail,
  sendSupportTicketNotificationEmail,
} from "@/lib/email/resend";

const VALID_CATEGORIES = new Set(["technical", "billing", "campaigns", "linkedin"]);
const VALID_PRIORITIES = new Set(["low", "medium", "high"]);
const VALID_STATUSES = new Set(["open", "in_review", "resolved"]);

interface SupportTicketRow {
  id: string;
  workspace_id: string;
  user_id: string | null;
  user_email: string | null;
  user_name: string | null;
  subject: string;
  category: string;
  priority: string;
  status: string;
  description: string;
  last_reply: string;
  created_at: string;
  updated_at: string;
}

function mapTicket(row: SupportTicketRow) {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    userEmail: row.user_email || "",
    userName: row.user_name || "",
    subject: row.subject,
    category: VALID_CATEGORIES.has(row.category) ? row.category : "technical",
    priority: VALID_PRIORITIES.has(row.priority) ? row.priority : "medium",
    status: VALID_STATUSES.has(row.status) ? row.status : "open",
    description: row.description,
    lastReply: row.last_reply,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function GET(req: NextRequest) {
  const auth = await requireAuth(req);
  if (!auth.ok) return auth.response;

  try {
    const db = getSocialSellingDb();
    const isGlobalView =
      auth.isSuperAdmin && auth.effectiveUser.id === auth.sessionUser.id;

    const rows = isGlobalView
      ? (db
          .prepare("SELECT * FROM support_tickets_v2 ORDER BY created_at DESC")
          .all() as SupportTicketRow[])
      : (db
          .prepare(
            "SELECT * FROM support_tickets_v2 WHERE workspace_id = ? ORDER BY created_at DESC"
          )
          .all(auth.workspaceId) as SupportTicketRow[]);

    return NextResponse.json({
      ok: true,
      tickets: rows.map(mapTicket),
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Error al consultar tickets";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireAuth(req);
  if (!auth.ok) return auth.response;

  try {
    const body = await req.json().catch(() => ({}));
    const subject = String(body?.subject || "").trim();
    const description = String(body?.description || "").trim();
    const category = VALID_CATEGORIES.has(String(body?.category))
      ? String(body.category)
      : "technical";
    const priority = VALID_PRIORITIES.has(String(body?.priority))
      ? String(body.priority)
      : "medium";

    if (!subject) {
      return NextResponse.json(
        { ok: false, error: "El asunto del ticket es obligatorio." },
        { status: 400 }
      );
    }

    const now = new Date().toISOString();
    const id = `TICK-${crypto.randomInt(1000, 9999)}-${crypto.randomBytes(2).toString("hex").toUpperCase()}`;
    const initialReply =
      "Ticket registrado. Un especialista de InhubFlow revisará tu solicitud en breve.";

    const db = getSocialSellingDb();
    db.prepare(`
      INSERT INTO support_tickets_v2 (
        id, workspace_id, user_id, user_email, user_name,
        subject, category, priority, status, description, last_reply,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, ?)
    `).run(
      id,
      auth.workspaceId,
      auth.sessionUser.id,
      auth.sessionUser.email,
      auth.sessionUser.name,
      subject,
      category,
      priority,
      description,
      initialReply,
      now,
      now
    );

    if (isResendConfigured()) {
      sendSupportTicketNotificationEmail({
        ticketId: id,
        workspaceId: auth.workspaceId,
        userEmail: auth.sessionUser.email,
        userName: auth.sessionUser.name,
        subject,
        category,
        priority,
        description,
      }).catch(() => {});
    }

    const row = db
      .prepare("SELECT * FROM support_tickets_v2 WHERE id = ?")
      .get(id) as SupportTicketRow;

    return NextResponse.json(
      { ok: true, ticket: mapTicket(row) },
      { status: 201 }
    );
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Error al crear ticket";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  const auth = await requireSuperAdmin(req);
  if (!auth.ok) return auth.response;

  try {
    const body = await req.json().catch(() => ({}));
    const id = String(body?.id || "").trim();
    const status = String(body?.status || "").trim();
    const lastReply =
      typeof body?.lastReply === "string" ? body.lastReply.trim() : undefined;

    if (!id || (status && !VALID_STATUSES.has(status))) {
      return NextResponse.json(
        { ok: false, error: "ID o estado de ticket inválido." },
        { status: 400 }
      );
    }

    const db = getSocialSellingDb();
    const existing = db
      .prepare("SELECT * FROM support_tickets_v2 WHERE id = ?")
      .get(id) as SupportTicketRow | undefined;

    if (!existing) {
      return NextResponse.json(
        { ok: false, error: "Ticket no encontrado." },
        { status: 404 }
      );
    }

    const nextStatus = status || existing.status;
    const nextReply = lastReply !== undefined ? lastReply : existing.last_reply;
    const now = new Date().toISOString();

    db.prepare(`
      UPDATE support_tickets_v2
      SET status = ?, last_reply = ?, updated_at = ?
      WHERE id = ?
    `).run(nextStatus, nextReply, now, id);

    if (lastReply && existing.user_email && isResendConfigured()) {
      sendResendEmail({
        to: existing.user_email,
        subject: `[${id}] Actualización en tu ticket: ${existing.subject}`,
        html: `<p>Hola ${existing.user_name || ""},</p><p>Actualizamos tu ticket <strong>${id}</strong> (${nextStatus}):</p><blockquote style="border-left:3px solid #0099ff;padding-left:12px;color:#334155;">${lastReply}</blockquote>`,
      }).catch(() => {});
    }

    const updated = db
      .prepare("SELECT * FROM support_tickets_v2 WHERE id = ?")
      .get(id) as SupportTicketRow;

    return NextResponse.json({ ok: true, ticket: mapTicket(updated) });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Error al actualizar ticket";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
