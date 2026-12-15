import { NextRequest, NextResponse } from "next/server";
import { requireSuperAdmin } from "@/lib/auth/session";
import { hashPassword } from "@/lib/auth/password";
import {
  listSaasSubscribers,
  createSaasSubscriber,
  updateSaasSubscriber,
  deleteSaasSubscriber,
  setSubscriberPasswordHash,
  getGlobalSaaSStatsFromDb,
  getTeamMemberCountsByWorkspace,
  getConnectedAccountCountsByWorkspace,
} from "@/lib/saas/subscribers-db";
import { getPlanConfig } from "@/lib/saas/plans";
import {
  createPasswordActivationToken,
  resolvePublicOrigin,
  WELCOME_ACTIVATION_TTL_MS,
} from "@/lib/auth/activation-token";
import { isResendConfigured, sendSubscriptionWelcomeEmail } from "@/lib/email/resend";
import type { PlanTier, SubscriptionStatus, UserRole } from "@/lib/saas/types";

export async function GET(req: NextRequest) {
  const auth = await requireSuperAdmin(req);
  if (!auth.ok) return auth.response;

  try {
    const teamCounts = getTeamMemberCountsByWorkspace();
    const accountCounts = getConnectedAccountCountsByWorkspace();
    const subscribers = listSaasSubscribers().map((sub) => ({
      ...sub,
      teamMembersCount: teamCounts[sub.id] || 0,
      connectedAccountsCount: accountCounts[sub.id] || 0,
    }));
    const stats = getGlobalSaaSStatsFromDb();

    return NextResponse.json({
      success: true,
      subscribers,
      stats,
    });
  } catch (error: unknown) {
    return NextResponse.json(
      {
        error: "Error al listar suscriptores",
        message: error instanceof Error ? error.message : String(error),
      },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireSuperAdmin(req);
  if (!auth.ok) return auth.response;

  try {
    const body = await req.json();
    const {
      email,
      name,
      companyName,
      planTier,
      slotsLimit,
      subscriptionStatus,
      billingPeriod,
      nextBillingDate,
      phone,
      country,
      initialPassword,
      sendWelcomeEmail,
    } = body;

    if (!email || !companyName) {
      return NextResponse.json(
        { error: "Correo electronico y nombre de empresa son obligatorios." },
        { status: 400 }
      );
    }

    if (typeof initialPassword === "string" && initialPassword.trim().length > 0 && initialPassword.trim().length < 8) {
      return NextResponse.json(
        { error: "La contraseña inicial debe tener al menos 8 caracteres." },
        { status: 400 }
      );
    }

    const plan = getPlanConfig((planTier as PlanTier) || "starter");
    const slots = typeof slotsLimit === "number" ? Math.max(1, slotsLimit) : plan.slots;

    let newSubscriber = createSaasSubscriber({
      email,
      name,
      companyName,
      planTier: (planTier as PlanTier) || "starter",
      slotsLimit: slots,
      subscriptionStatus: (subscriptionStatus as SubscriptionStatus) || "active",
      billingPeriod: typeof billingPeriod === "string" ? billingPeriod : "monthly",
    });

    if (phone || country || nextBillingDate) {
      newSubscriber =
        updateSaasSubscriber(newSubscriber.id, {
          phone: typeof phone === "string" ? phone : undefined,
          country: typeof country === "string" ? country : undefined,
          nextBillingDate: typeof nextBillingDate === "string" ? nextBillingDate : undefined,
        }) || newSubscriber;
    }

    const hasInitialPassword =
      typeof initialPassword === "string" && initialPassword.trim().length >= 8;
    if (hasInitialPassword) {
      newSubscriber =
        setSubscriberPasswordHash(newSubscriber.id, hashPassword(initialPassword.trim())) ||
        newSubscriber;
    }

    const shouldSendWelcome =
      sendWelcomeEmail !== undefined ? Boolean(sendWelcomeEmail) : !hasInitialPassword;
    let welcomeEmailSent = false;
    let welcomeEmailError: string | undefined;
    let activationUrl: string | undefined;

    if (shouldSendWelcome) {
      try {
        const { rawToken } = createPasswordActivationToken(
          newSubscriber.id,
          newSubscriber.email,
          WELCOME_ACTIVATION_TTL_MS
        );
        const origin = resolvePublicOrigin(req);
        activationUrl = `${origin}/reset-password?token=${encodeURIComponent(rawToken)}&welcome=1`;
        if (isResendConfigured()) {
          const emailRes = await sendSubscriptionWelcomeEmail({
            to: newSubscriber.email,
            name: newSubscriber.name,
            companyName: newSubscriber.companyName,
            planName: plan.name,
            slots,
            loginUrl: `${origin}/signin`,
            activateUrl: activationUrl,
          });
          welcomeEmailSent = emailRes.ok;
          if (!emailRes.ok) welcomeEmailError = emailRes.error;
        }
      } catch (emailErr) {
        welcomeEmailError = emailErr instanceof Error ? emailErr.message : String(emailErr);
      }
    }

    return NextResponse.json(
      {
        success: true,
        user: newSubscriber,
        welcomeEmailSent,
        welcomeEmailError,
        activationUrl,
        emailConfigured: isResendConfigured(),
      },
      { status: 201 }
    );
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    const status = message.includes("Ya existe") ? 409 : 500;
    return NextResponse.json(
      {
        error: "Error al crear suscriptor",
        message,
      },
      { status }
    );
  }
}

export async function PUT(req: NextRequest) {
  const auth = await requireSuperAdmin(req);
  if (!auth.ok) return auth.response;

  try {
    const body = await req.json();
    const {
      id,
      email,
      companyName,
      name,
      role,
      planTier,
      slotsLimit,
      subscriptionStatus,
      billingPeriod,
      lemonSubscriptionId,
      lemonCustomerId,
      billingProvider,
      cancelAtPeriodEnd,
      phone,
      country,
      taxId,
      billingName,
      billingAddress,
      paymentMethodLabel,
      paymentMethodExp,
      nextBillingDate,
      adminNotes,
    } = body;

    if (!id) {
      return NextResponse.json(
        { error: "El ID del suscriptor es requerido." },
        { status: 400 }
      );
    }

    const updated = updateSaasSubscriber(id, {
      email,
      companyName,
      name,
      role: role as UserRole | undefined,
      planTier: planTier as PlanTier | undefined,
      slotsLimit: typeof slotsLimit === "number" ? slotsLimit : undefined,
      subscriptionStatus: subscriptionStatus as SubscriptionStatus | undefined,
      billingPeriod,
      lemonSubscriptionId,
      lemonCustomerId,
      billingProvider,
      cancelAtPeriodEnd:
        typeof cancelAtPeriodEnd === "boolean" ? cancelAtPeriodEnd : undefined,
      phone,
      country,
      taxId,
      billingName,
      billingAddress,
      paymentMethodLabel,
      paymentMethodExp,
      nextBillingDate,
      adminNotes,
    });

    if (!updated) {
      return NextResponse.json(
        { error: "Suscriptor no encontrado." },
        { status: 404 }
      );
    }

    return NextResponse.json({
      success: true,
      user: updated,
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    const status = message.includes("Ya existe") ? 409 : 500;
    return NextResponse.json(
      {
        error: "Error al actualizar suscriptor",
        message,
      },
      { status }
    );
  }
}

export async function DELETE(req: NextRequest) {
  const auth = await requireSuperAdmin(req);
  if (!auth.ok) return auth.response;

  try {
    const { searchParams } = new URL(req.url);
    const id = searchParams.get("id");

    if (!id) {
      return NextResponse.json(
        { error: "El ID del suscriptor es requerido." },
        { status: 400 }
      );
    }

    const success = deleteSaasSubscriber(id);
    if (!success) {
      return NextResponse.json(
        { error: "No se puede eliminar la cuenta principal de Super Administrador o el suscriptor no existe." },
        { status: 400 }
      );
    }

    return NextResponse.json({
      success: true,
      message: "Suscriptor eliminado exitosamente.",
    });
  } catch (error: unknown) {
    return NextResponse.json(
      {
        error: "Error al eliminar suscriptor",
        message: error instanceof Error ? error.message : String(error),
      },
      { status: 500 }
    );
  }
}
