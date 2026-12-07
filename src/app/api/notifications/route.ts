import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth/session";
import { getSocialSellingDb } from "@/lib/persistence/db";
import {
  createNotification,
  deleteNotification,
  isValidNotificationCategory,
  listNotificationsForAuth,
  markNotificationsRead,
  type NotificationSeverity,
} from "@/lib/notifications/service";

export async function GET(req: NextRequest) {
  const auth = await requireAuth(req);
  if (!auth.ok) return auth.response;

  try {
    const db = getSocialSellingDb();
    const data = listNotificationsForAuth(db, auth, 40);
    return NextResponse.json({ ok: true, ...data });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Error al consultar notificaciones";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireAuth(req);
  if (!auth.ok) return auth.response;

  try {
    const body = await req.json().catch(() => ({}));
    const action = String(body?.action || "").trim();
    const db = getSocialSellingDb();

    if (action === "mark_read") {
      const ids = Array.isArray(body?.ids) ? body.ids : [];
      const updated = markNotificationsRead(db, auth, ids);
      return NextResponse.json({ ok: true, updated });
    }

    if (action === "mark_all_read") {
      const updated = markNotificationsRead(db, auth);
      return NextResponse.json({ ok: true, updated });
    }

    if (action === "create") {
      const category = String(body?.category || "").trim();
      const title = String(body?.title || "").trim();
      const message = String(body?.message || "").trim();
      if (!isValidNotificationCategory(category) || !title || !message) {
        return NextResponse.json(
          { ok: false, error: "Se requiere category válida, title y message." },
          { status: 400 }
        );
      }
      const rawSeverity = String(body?.severity || "info");
      const severity: NotificationSeverity = ["urgent", "high", "info", "success"].includes(rawSeverity)
        ? (rawSeverity as NotificationSeverity)
        : "info";

      const created = createNotification(db, {
        workspaceId: auth.workspaceId,
        targetUserId: auth.effectiveUser.id,
        targetAccountId: typeof body?.targetAccountId === "string" ? body.targetAccountId : null,
        category,
        severity,
        title,
        message,
        actionUrl: typeof body?.actionUrl === "string" ? body.actionUrl : null,
        entityKey: typeof body?.entityKey === "string" ? body.entityKey : null,
      });

      return NextResponse.json({ ok: true, notification: created });
    }

    return NextResponse.json({ ok: false, error: "Acción no válida." }, { status: 400 });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Error en notificaciones";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  const auth = await requireAuth(req);
  if (!auth.ok) return auth.response;

  try {
    const body = await req.json().catch(() => ({}));
    const db = getSocialSellingDb();
    const ids = body?.markAll
      ? undefined
      : typeof body?.id === "string" && body.id.trim()
      ? [body.id.trim()]
      : Array.isArray(body?.ids)
      ? body.ids
      : undefined;

    const updated = markNotificationsRead(db, auth, ids);
    return NextResponse.json({ ok: true, updated });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Error actualizando notificaciones";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  const auth = await requireAuth(req);
  if (!auth.ok) return auth.response;

  try {
    const id = req.nextUrl.searchParams.get("id")?.trim();
    if (!id) {
      return NextResponse.json({ ok: false, error: "Se requiere parámetro 'id'." }, { status: 400 });
    }
    const db = getSocialSellingDb();
    const deleted = deleteNotification(db, auth, id);
    return NextResponse.json({ ok: true, deleted });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Error eliminando notificación";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
