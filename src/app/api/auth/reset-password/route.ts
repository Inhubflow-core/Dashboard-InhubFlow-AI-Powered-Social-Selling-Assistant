import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { hashPassword } from "@/lib/auth/password";
import { attachSessionCookie } from "@/lib/auth/session";
import { getSocialSellingDb } from "@/lib/persistence/db";
import {
  promotePendingInvitationToMember,
  setSubscriberPasswordHash,
} from "@/lib/saas/subscribers-db";

interface ResetTokenRow {
  token_hash: string;
  user_id: string;
  email: string;
  expires_at: string;
  used_at: string | null;
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const rawToken = String(body?.token || "").trim();
    const password = String(body?.password || "");
    const keepLoggedIn = Boolean(body?.keepLoggedIn ?? true);

    if (!rawToken || !password) {
      return NextResponse.json(
        { errorCode: "MISSING_FIELDS", error: "Token y contraseña requeridos." },
        { status: 400 }
      );
    }

    if (password.length < 8) {
      return NextResponse.json(
        { errorCode: "PASSWORD_TOO_SHORT", error: "La contraseña debe tener al menos 8 caracteres." },
        { status: 400 }
      );
    }

    const tokenHash = crypto.createHash("sha256").update(rawToken).digest("hex");
    const db = getSocialSellingDb();
    const row = db
      .prepare("SELECT * FROM password_reset_tokens_v2 WHERE token_hash = ?")
      .get(tokenHash) as ResetTokenRow | undefined;

    if (!row || row.used_at) {
      return NextResponse.json(
        { errorCode: "INVALID_OR_EXPIRED_TOKEN", error: "El enlace de recuperación es inválido o ya fue usado." },
        { status: 400 }
      );
    }

    if (new Date(row.expires_at).getTime() < Date.now()) {
      return NextResponse.json(
        { errorCode: "INVALID_OR_EXPIRED_TOKEN", error: "El enlace de recuperación ha expirado." },
        { status: 400 }
      );
    }

    const updatedUser = setSubscriberPasswordHash(row.user_id, hashPassword(password));
    if (!updatedUser) {
      return NextResponse.json(
        { errorCode: "ACCOUNT_NOT_FOUND", error: "Cuenta no encontrada." },
        { status: 404 }
      );
    }

    const nowIso = new Date().toISOString();
    db.prepare("UPDATE password_reset_tokens_v2 SET used_at = ? WHERE token_hash = ?").run(
      nowIso,
      tokenHash
    );

    try {
      promotePendingInvitationToMember(updatedUser.email || row.email);
    } catch (promoteErr) {
      console.warn("[auth/reset-password] Error promoviendo invitación pendiente:", promoteErr);
    }

    const res = NextResponse.json({
      success: true,
      user: updatedUser,
    });
    await attachSessionCookie(res, updatedUser, keepLoggedIn, req);
    return res;
  } catch (error: unknown) {
    return NextResponse.json(
      {
        errorCode: "SERVER_ERROR",
        error: error instanceof Error ? error.message : "No se pudo restablecer la contraseña.",
      },
      { status: 500 }
    );
  }
}
