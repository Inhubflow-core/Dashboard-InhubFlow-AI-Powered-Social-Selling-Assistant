import { NextRequest, NextResponse } from "next/server";
import { requireSuperAdmin } from "@/lib/auth/session";
import { hashPassword } from "@/lib/auth/password";
import {
  createPasswordActivationToken,
  resolvePublicOrigin,
  WELCOME_ACTIVATION_TTL_MS,
} from "@/lib/auth/activation-token";
import { getPlanConfig } from "@/lib/saas/plans";
import {
  getSaasSubscriberById,
  setSubscriberPasswordHash,
} from "@/lib/saas/subscribers-db";
import {
  isResendConfigured,
  sendPasswordResetEmail,
  sendSubscriptionWelcomeEmail,
} from "@/lib/email/resend";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ADMIN_RESET_TTL_MS = 24 * 60 * 60 * 1000; // 24 horas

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
      const { rawToken, expiresAt } = createPasswordActivationToken(
        user.id,
        user.email,
        ADMIN_RESET_TTL_MS
      );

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
        expiresAt,
        emailSent,
        emailConfigured: isResendConfigured(),
        emailError,
      });
    }

    if (action === "send_welcome_email") {
      const sendEmail = body?.sendEmail !== undefined ? Boolean(body.sendEmail) : true;
      const { rawToken, expiresAt } = createPasswordActivationToken(
        user.id,
        user.email,
        WELCOME_ACTIVATION_TTL_MS
      );
      const origin = resolvePublicOrigin(req);
      const activationUrl = `${origin}/reset-password?token=${encodeURIComponent(rawToken)}&welcome=1`;
      const plan = getPlanConfig(user.planTier);

      let emailSent = false;
      let emailError: string | undefined;
      if (sendEmail && isResendConfigured()) {
        const res = await sendSubscriptionWelcomeEmail({
          to: user.email,
          name: user.name,
          companyName: user.companyName,
          planName: plan.name,
          slots: user.slotsLimit || plan.slots,
          loginUrl: `${origin}/signin`,
          activateUrl: activationUrl,
        });
        emailSent = res.ok;
        if (!res.ok) emailError = res.error;
      }

      return NextResponse.json({
        ok: true,
        activationUrl,
        expiresAt,
        emailSent,
        emailConfigured: isResendConfigured(),
        emailError,
      });
    }

    return NextResponse.json(
      {
        ok: false,
        error: "Acción no válida. Usa set_password, generate_reset_link, send_welcome_email o clear_password.",
      },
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
