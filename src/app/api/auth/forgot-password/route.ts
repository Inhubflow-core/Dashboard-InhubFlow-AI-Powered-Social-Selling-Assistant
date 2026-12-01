import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { getSocialSellingDb } from "@/lib/persistence/db";
import { getSaasSubscriberByEmail } from "@/lib/saas/subscribers-db";
import { isResendConfigured, sendPasswordResetEmail } from "@/lib/email/resend";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const TOKEN_TTL_MS = 60 * 60 * 1000; // 1 hora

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
  try {
    const body = await req.json().catch(() => ({}));
    const email = String(body?.email || "").trim().toLowerCase();

    if (!email || !EMAIL_RE.test(email)) {
      return NextResponse.json(
        { errorCode: "INVALID_EMAIL", error: "Ingresa un correo electrónico válido." },
        { status: 400 }
      );
    }

    if (!isResendConfigured()) {
      return NextResponse.json(
        {
          errorCode: "EMAIL_NOT_CONFIGURED",
          error: "El envío de correos no está configurado en este servidor.",
        },
        { status: 503 }
      );
    }

    const user = getSaasSubscriberByEmail(email);
    if (!user) {
      // Responder genéricamente para no filtrar correos registrados
      return NextResponse.json({ success: true });
    }

    const rawToken = crypto.randomBytes(32).toString("hex");
    const tokenHash = crypto.createHash("sha256").update(rawToken).digest("hex");
    const now = new Date();
    const expiresAt = new Date(now.getTime() + TOKEN_TTL_MS);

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
    const sent = await sendPasswordResetEmail({
      to: user.email,
      name: user.name,
      resetUrl,
    });

    if (!sent.ok) {
      return NextResponse.json(
        {
          errorCode: "EMAIL_SEND_FAILED",
          error: sent.error || "No se pudo enviar el correo de recuperación.",
        },
        { status: 502 }
      );
    }

    return NextResponse.json({ success: true });
  } catch (error: unknown) {
    return NextResponse.json(
      {
        errorCode: "SERVER_ERROR",
        error: error instanceof Error ? error.message : "Error al procesar recuperación.",
      },
      { status: 500 }
    );
  }
}
