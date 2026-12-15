import { NextRequest, NextResponse } from "next/server";
import { resolvePublicOrigin } from "@/lib/auth/activation-token";
import { getActiveBillingProvider, listRegisteredBillingProviders } from "@/lib/billing/registry";
import type { PlanTier } from "@/lib/saas/types";

export async function POST(req: NextRequest) {
  try {
    const provider = getActiveBillingProvider();
    if (!provider) {
      return NextResponse.json(
        {
          ok: false,
          errorCode: "PAYMENT_PROVIDER_NOT_CONFIGURED",
          error:
            "La pasarela de pagos online se encuentra en configuración. Contáctanos en inhubflow@gmail.com para activar tu cuenta.",
          registeredProviders: listRegisteredBillingProviders(),
        },
        { status: 503 }
      );
    }

    const body = await req.json().catch(() => ({}));
    const email = String(body?.email || "").trim().toLowerCase();
    const companyName = String(body?.companyName || "").trim();
    const planTier = (String(body?.planTier || "starter").trim().toLowerCase() || "starter") as PlanTier;
    const billingPeriod = body?.billingPeriod === "yearly" ? "yearly" : "monthly";
    const couponCode = typeof body?.couponCode === "string" ? body.couponCode.trim() : undefined;
    const locale =
      body?.locale === "en" || body?.locale === "pt-BR" ? body.locale : "es";

    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return NextResponse.json(
        { ok: false, error: "Correo electrónico inválido." },
        { status: 400 }
      );
    }

    const origin = resolvePublicOrigin(req);
    const session = await provider.createCheckoutSession({
      email,
      companyName: companyName || undefined,
      planTier,
      billingPeriod,
      couponCode,
      locale,
      successUrl: `${origin}/plans?checkout=success`,
      cancelUrl: `${origin}/plans?checkout=canceled`,
    });

    return NextResponse.json({
      ok: true,
      provider: provider.id,
      checkoutUrl: session.checkoutUrl,
      sessionId: session.sessionId,
    });
  } catch (error: unknown) {
    return NextResponse.json(
      {
        ok: false,
        error: error instanceof Error ? error.message : "Error creando sesión de pago.",
      },
      { status: 500 }
    );
  }
}
