import { NextRequest, NextResponse } from "next/server";
import crypto from "node:crypto";
import {
  upsertSubscriberFromLemonWebhook,
  updateSubscriberStatusFromWebhook,
} from "@/lib/saas/subscribers-db";
import { getPlanConfig, SAAS_PLANS } from "@/lib/saas/plans";
import {
  createPasswordActivationToken,
  resolvePublicOrigin,
  WELCOME_ACTIVATION_TTL_MS,
} from "@/lib/auth/activation-token";
import { isResendConfigured, sendSubscriptionWelcomeEmail } from "@/lib/email/resend";
import type { PlanTier, SubscriptionStatus } from "@/lib/saas/types";

function resolvePlanFromWebhook(customData: Record<string, any>, attributes: Record<string, any>): {
  planTier: PlanTier;
  slots: number;
} {
  const variantId = String(attributes.variant_id || "");
  if (variantId === "2088581") return { planTier: "business", slots: 10 };
  if (variantId === "2088578") return { planTier: "growth", slots: 5 };
  if (variantId === "2088572") return { planTier: "starter", slots: 1 };

  const planHint = String(
    customData.plan_id || attributes.variant_name || attributes.product_name || ""
  ).toLowerCase();

  if (planHint.includes("10") || planHint.includes("business")) {
    return { planTier: "business", slots: 10 };
  }
  if (planHint.includes("5") || planHint.includes("growth")) {
    return { planTier: "growth", slots: 5 };
  }
  return { planTier: "starter", slots: 1 };
}

function mapLemonStatus(lemonStatus?: string): SubscriptionStatus {
  const normalized = String(lemonStatus || "active").toLowerCase();
  if (normalized === "past_due" || normalized === "unpaid") return "past_due";
  if (normalized === "cancelled" || normalized === "expired" || normalized === "paused") return "canceled";
  if (normalized === "on_trial") return "trial";
  return "active";
}

export async function POST(req: NextRequest) {
  try {
    const rawBodyString = await req.text();
    const signature = req.headers.get("x-signature") || "";
    const secret = process.env.LEMONSQUEEZY_WEBHOOK_SECRET?.trim() || "";

    if (process.env.NODE_ENV === "production" && !secret) {
      return NextResponse.json(
        { error: "LEMONSQUEEZY_WEBHOOK_SECRET no está configurado en el servidor." },
        { status: 503 }
      );
    }

    if (secret) {
      if (!signature) {
        return NextResponse.json(
          { error: "Falta la cabecera de firma x-signature obligatoria" },
          { status: 401 }
        );
      }

      const hmac = crypto.createHmac("sha256", secret).update(rawBodyString).digest("hex");
      const hmacBuf = Buffer.from(hmac, "utf8");
      const sigBuf = Buffer.from(signature, "utf8");

      if (hmacBuf.length !== sigBuf.length || !crypto.timingSafeEqual(hmacBuf, sigBuf)) {
        return NextResponse.json(
          { error: "Firma criptografica invalida de Lemon Squeezy" },
          { status: 401 }
        );
      }
    }

    let body: any;
    try {
      body = JSON.parse(rawBodyString);
    } catch {
      return NextResponse.json({ error: "JSON malformado" }, { status: 400 });
    }

    const eventName = body?.meta?.event_name || req.headers.get("x-event-name") || "unknown";
    const customData = body?.meta?.custom_data || {};
    const data = body?.data || {};
    const attributes = data?.attributes || {};

    const customerEmail = (
      attributes.user_email ||
      data?.customer?.email ||
      customData.admin_email ||
      ""
    )
      .trim()
      .toLowerCase();

    const companyName = (
      customData.company_name ||
      attributes.user_name ||
      (customerEmail ? customerEmail.split("@")[0] : "Empresa")
    ).trim();

    const { planTier, slots } = resolvePlanFromWebhook(customData, attributes);
    const subscriptionId = String(attributes.subscription_id || data.id || attributes.order_id || `sub_${Date.now()}`);
    const customerId = attributes.customer_id ? String(attributes.customer_id) : undefined;
    const billingPeriod = String(customData.billing_period || "monthly");
    const nextBillingDate =
      (attributes.renews_at || attributes.ends_at || attributes.trial_ends_at || null) as string | null;
    const rawBrand = String(attributes.card_brand || "").trim();
    const rawLast4 = String(attributes.card_last_four || "").trim();
    const paymentMethodLabel =
      rawBrand && rawLast4
        ? `${rawBrand.charAt(0).toUpperCase() + rawBrand.slice(1)} •••• ${rawLast4}`
        : null;

    console.log(
      `[LemonSqueezy Webhook] Evento: ${eventName} | Plan: ${planTier} | Slots: ${slots} | Email: ${customerEmail}`
    );

    if (
      eventName === "order_created" ||
      eventName === "subscription_created" ||
      eventName === "subscription_resumed" ||
      eventName === "subscription_payment_success"
    ) {
      if (!customerEmail) {
        return NextResponse.json(
          { ok: false, error: "El webhook no incluye email del cliente para aprovisionar." },
          { status: 400 }
        );
      }

      const result = upsertSubscriberFromLemonWebhook({
        email: customerEmail,
        name: attributes.user_name || companyName,
        companyName,
        planTier,
        slotsLimit: slots,
        subscriptionStatus: mapLemonStatus(attributes.status || "active"),
        lemonSubscriptionId: subscriptionId,
        lemonCustomerId: customerId,
        billingPeriod,
        nextBillingDate,
        paymentMethodLabel,
      });

      if (result.action === "created" && isResendConfigured()) {
        try {
          const { rawToken } = createPasswordActivationToken(
            result.user.id,
            result.user.email,
            WELCOME_ACTIVATION_TTL_MS
          );
          const origin = resolvePublicOrigin(req);
          const planCfg = getPlanConfig(planTier);
          await sendSubscriptionWelcomeEmail({
            to: result.user.email,
            name: result.user.name,
            companyName: result.user.companyName,
            planName: planCfg.name,
            slots,
            loginUrl: `${origin}/signin`,
            activateUrl: `${origin}/reset-password?token=${encodeURIComponent(rawToken)}&welcome=1`,
          });
        } catch (emailErr) {
          console.warn("[Webhook] Error enviando correo de bienvenida:", emailErr);
        }
      }

      return NextResponse.json({
        ok: true,
        received: true,
        event: eventName,
        action: result.action,
        subscriberId: result.user.id,
        customerEmail,
        planTier,
        slots,
        subscriptionId,
        status: result.user.subscriptionStatus,
        timestamp: new Date().toISOString(),
      });
    }

    if (eventName === "subscription_updated") {
      if (customerEmail) {
        const result = upsertSubscriberFromLemonWebhook({
          email: customerEmail,
          name: attributes.user_name || companyName,
          companyName,
          planTier,
          slotsLimit: slots,
          subscriptionStatus: mapLemonStatus(attributes.status),
          lemonSubscriptionId: subscriptionId,
          lemonCustomerId: customerId,
          billingPeriod,
        });
        return NextResponse.json({
          ok: true,
          received: true,
          event: eventName,
          action: result.action,
          subscriberId: result.user.id,
          status: result.user.subscriptionStatus,
        });
      }
    }

    if (eventName === "subscription_payment_failed") {
      const updated = updateSubscriberStatusFromWebhook({
        lemonSubscriptionId: subscriptionId,
        email: customerEmail,
        subscriptionStatus: "past_due",
      });
      return NextResponse.json({
        ok: true,
        received: true,
        event: eventName,
        subscriberId: updated?.id || null,
        status: "past_due",
      });
    }

    if (eventName === "subscription_cancelled" || eventName === "subscription_expired") {
      const updated = updateSubscriberStatusFromWebhook({
        lemonSubscriptionId: subscriptionId,
        email: customerEmail,
        subscriptionStatus: "canceled",
      });
      return NextResponse.json({
        ok: true,
        received: true,
        event: eventName,
        subscriberId: updated?.id || null,
        status: "canceled",
      });
    }

    return NextResponse.json({
      ok: true,
      received: true,
      event: eventName,
      ignored: true,
      timestamp: new Date().toISOString(),
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Error procesando webhook de Lemon Squeezy";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

export async function GET() {
  return NextResponse.json({
    status: "online",
    endpoint: "/api/webhooks/lemonsqueezy",
    service: "Lemon Squeezy SaaS Billing & Multislot Provisioning",
    supportedPlans: {
      starter: {
        slots: SAAS_PLANS.starter.slots,
        priceMonthly: SAAS_PLANS.starter.monthlyPrice,
        priceAnnual: SAAS_PLANS.starter.annualPrice,
      },
      growth: {
        slots: SAAS_PLANS.growth.slots,
        priceMonthly: SAAS_PLANS.growth.monthlyPrice,
        priceAnnual: SAAS_PLANS.growth.annualPrice,
      },
      business: {
        slots: SAAS_PLANS.business.slots,
        priceMonthly: SAAS_PLANS.business.monthlyPrice,
        priceAnnual: SAAS_PLANS.business.annualPrice,
      },
    },
    timestamp: new Date().toISOString(),
  });
}
