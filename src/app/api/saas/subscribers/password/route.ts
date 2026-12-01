import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { requireSuperAdmin } from "@/lib/auth/session";
import { hashPassword } from "@/lib/auth/password";
import { getSocialSellingDb } from "@/lib/persistence/db";
import {
  getSaasSubscriberById,
  setSubscriberPasswordHash,
} from "@/lib/saas/subscribers-db";
import { isResendConfigured, sendPasswordResetEmail } from "@/lib/email/resend";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ADMIN_RESET_TTL_MS = 24 * 60 * 60 * 1000; // 24 horas

function resolvePublicOrigin(req: NextRequest): string {
  const configured = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (configured) {
    return configured.replace(/\/+$/, "");
  }
  const proto = req.headers.get("x-forwarded-proto") || "https";
  const host = req.headers.get("host") || "app.inhubflow.online";
  return `${proto}://${host}`;
}

export async function POST(req: NextRequest) {
  const auth = await requireSuperAdmin(req);
  if (!auth.ok) return auth.response;

  try {
    const body = await req.json().catch(() => ({}));
    const userId = String(body?.userId || "").trim();
    const action = String(body?.action || "").trim();

    if (!userId) {
      return NextResponse.json({ ok: false, error: "El ID de usuario es obligatorio." }, { status: 400 });
    }

    const user = getSaasSubscriberById(userId);
    if (!user) {
      return NextResponse.json({ ok: false, error: "Usuario no encontrado." }, { status: 404 });
    }

    if (action === "set_password") {
      const newPassword = String(body?.newPassword || "").trim();
      if (newPassword.length < 8) {
        return NextResponse.json(
          { ok: false, error: "La contraseña debe tener al menos 8 caracteres." },
          { status: 400 }
        );
      }

      const updated = setSubscriberPasswordHash(user.id, hashPassword(newPassword));
      return NextResponse.json({
        ok: true,
        user: updated,
        message: `Contraseña actualizada correctamente para ${user.email}.`,
      });
    }

    if (action === "clear_password") {
      const updated = setSubscriberPasswordHash(user.id, null);
      return NextResponse.json({
        ok: true,
        user: updated,
        message: `Contraseña eliminada para ${user.email}. El usuario deberá reactivar su acceso.`,
      });
    }

    if (action === "generate_reset_link") {
      const sendEmail = Boolean(body?.sendEmail);
      const rawToken = crypto.randomBytes(32).toString("hex");
      const tokenHash = crypto.createHash("sha256").update(rawToken).digest("hex");
      const now = new Date();
      const expiresAt = new Date(now.getTime() + ADMIN_RESET_TTL_MS);

      const db = getSocialSellingDb();
      db.transaction(() => {
        db.prepare("DELETE FROM password_reset_tokens_v2 WHERE user_id = ? AND used_at IS NULL").run(
          user.id
        );
        db.prepare(
          `INSERT INTO password_reset_tokens_v2 (token_hash, user_id, email, expires_at, created_at)
           VALUES (?, ?, ?, ?, ?)`
        ).run(tokenHash, user.id, user.email, expiresAt.toISOString(), now.toISOString());
      })();

      const origin = resolvePublicOrigin(req);
      const resetUrl = `${origin}/reset-password?token=${encodeURIComponent(rawToken)}`;

      let emailSent = false;
      let emailError: string | undefined;
      if (sendEmail && isResendConfigured()) {
        const res = await sendPasswordResetEmail({
          to: user.email,
          name: user.name,
          resetUrl,
        });
        emailSent = res.ok;
        if (!res.ok) emailError = res.error;
      }

      return NextResponse.json({
        ok: true,
        resetUrl,
        expiresAt: expiresAt.toISOString(),
        emailSent,
        emailConfigured: isResendConfigured(),
        emailError,
      });
    }

    return NextResponse.json(
      { ok: false, error: "Acción no válida. Usa set_password, generate_reset_link o clear_password." },
      { status: 400 }
    );
  } catch (error: unknown) {
    return NextResponse.json(
      {
        ok: false,
        error: error instanceof Error ? error.message : "Error al gestionar contraseña.",
      },
      { status: 500 }
    );
  }
}
