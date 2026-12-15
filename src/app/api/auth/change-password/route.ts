import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth/session";
import { hashPassword, verifyPassword } from "@/lib/auth/password";
import {
  getSubscriberAuthRecordByEmail,
  setSubscriberPasswordHash,
} from "@/lib/saas/subscribers-db";

export async function POST(req: NextRequest) {
  const auth = await requireAuth(req);
  if (!auth.ok) return auth.response;

  try {
    const body = await req.json().catch(() => ({}));
    const currentPassword = String(body?.currentPassword || "");
    const newPassword = String(body?.newPassword || "");

    if (newPassword.length < 8) {
      return NextResponse.json(
        { ok: false, error: "La nueva contraseña debe tener al menos 8 caracteres." },
        { status: 400 }
      );
    }

    const record = getSubscriberAuthRecordByEmail(auth.sessionUser.email);
    if (!record) {
      return NextResponse.json(
        { ok: false, error: "Cuenta no encontrada." },
        { status: 404 }
      );
    }

    if (record.passwordHash) {
      if (!currentPassword) {
        return NextResponse.json(
          { ok: false, error: "Debes ingresar tu contraseña actual." },
          { status: 400 }
        );
      }
      const valid = verifyPassword(currentPassword, record.passwordHash);
      if (!valid) {
        return NextResponse.json(
          { ok: false, error: "La contraseña actual no es correcta." },
          { status: 403 }
        );
      }
    }

    const updated = setSubscriberPasswordHash(record.user.id, hashPassword(newPassword));
    if (!updated) {
      return NextResponse.json(
        { ok: false, error: "No se pudo actualizar la contraseña." },
        { status: 500 }
      );
    }

    return NextResponse.json({
      ok: true,
      message: "Contraseña actualizada correctamente.",
    });
  } catch (error: unknown) {
    return NextResponse.json(
      {
        ok: false,
        error: error instanceof Error ? error.message : "Error cambiando contraseña.",
      },
      { status: 500 }
    );
  }
}
