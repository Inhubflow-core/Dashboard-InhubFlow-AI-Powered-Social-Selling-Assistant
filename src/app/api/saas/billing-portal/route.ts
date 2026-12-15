import { requireAuth } from "@/lib/auth/session";
import {
  getSaasSubscriberByEmail,
  getSaasSubscriberById,
} from "@/lib/saas/subscribers-db";
import { NextRequest, NextResponse } from "next/server";

const DEFAULT_PORTAL_URL: string | null =
  process.env.BILLING_PORTAL_URL?.trim() ||
  process.env.LEMONSQUEEZY_BILLING_PORTAL_URL?.trim() ||
  null;

async function fetchLemonJson(url: string, apiKey: string): Promise<any | null> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 6000);
  try {
    const res = await fetch(url, {
      headers: {
        Accept: "application/vnd.api+json",
        "Content-Type": "application/vnd.api+json",
        Authorization: `Bearer ${apiKey}`,
      },
      signal: controller.signal,
      cache: "no-store",
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

export async function GET(req: NextRequest) {
  const auth = await requireAuth(req);
  if (!auth.ok) return auth.response;

  if (!auth.isSuperAdmin && auth.effectiveUser.role === "member") {
    return NextResponse.json(
      {
        ok: false,
        error: "Solo el administrador de la cuenta puede gestionar la suscripción.",
      },
      { status: 403 }
    );
  }

  try {
    const subscriber =
      getSaasSubscriberById(auth.workspaceId) ||
      getSaasSubscriberByEmail(auth.effectiveUser.email) ||
      auth.effectiveUser;

    let customerPortalUrl: string | null = DEFAULT_PORTAL_URL;
    let updatePaymentUrl: string | null = null;
    let nextBillingDate = subscriber.nextBillingDate || null;
    let paymentMethodLabel = subscriber.paymentMethodLabel || null;
    let cancelled = subscriber.subscriptionStatus === "canceled";
    let endsAt: string | null = null;
    let resolvedFromApi = false;

    const apiKey = process.env.LEMONSQUEEZY_API_KEY?.trim();
    const subId = subscriber.lemonSubscriptionId?.trim();
    const custId = subscriber.lemonCustomerId?.trim();
    const isRealSubId = Boolean(subId && !subId.startsWith("sub_"));

    if (apiKey) {
      if (isRealSubId && subId) {
        const subJson = await fetchLemonJson(
          `https://api.lemonsqueezy.com/v1/subscriptions/${encodeURIComponent(subId)}`,
          apiKey
        );
        const attrs = subJson?.data?.attributes;
        if (attrs) {
          if (attrs.urls?.customer_portal) {
            customerPortalUrl = String(attrs.urls.customer_portal);
            resolvedFromApi = true;
          }
          if (attrs.urls?.update_payment_method) {
            updatePaymentUrl = String(attrs.urls.update_payment_method);
          }
          if (attrs.renews_at || attrs.ends_at || attrs.trial_ends_at) {
            nextBillingDate = String(
              attrs.renews_at || attrs.ends_at || attrs.trial_ends_at
            );
          }
          if (attrs.ends_at) endsAt = String(attrs.ends_at);
          if (typeof attrs.cancelled === "boolean") cancelled = attrs.cancelled;
          if (attrs.card_brand && attrs.card_last_four) {
            const brand = String(attrs.card_brand).trim();
            paymentMethodLabel = `${brand.charAt(0).toUpperCase() + brand.slice(1)} •••• ${String(attrs.card_last_four).trim()}`;
          }
        }
      }

      if (!resolvedFromApi && custId) {
        const custJson = await fetchLemonJson(
          `https://api.lemonsqueezy.com/v1/customers/${encodeURIComponent(custId)}`,
          apiKey
        );
        const portal = custJson?.data?.attributes?.urls?.customer_portal;
        if (portal) {
          customerPortalUrl = String(portal);
          resolvedFromApi = true;
        }
      }

      if (!resolvedFromApi && subscriber.email) {
        const listJson = await fetchLemonJson(
          `https://api.lemonsqueezy.com/v1/customers?filter[email]=${encodeURIComponent(
            subscriber.email.trim().toLowerCase()
          )}`,
          apiKey
        );
        const portal = listJson?.data?.[0]?.attributes?.urls?.customer_portal;
        if (portal) {
          customerPortalUrl = String(portal);
          resolvedFromApi = true;
        }
      }
    }

    const isCourtesy = Boolean(
      subscriber.role !== "super_admin" && subscriber.billingPeriod === "courtesy"
    );
    const paymentProviderConfigured = Boolean(apiKey || customerPortalUrl);

    return NextResponse.json({
      ok: true,
      billing: {
        planTier: subscriber.planTier,
        slotsLimit: subscriber.slotsLimit,
        subscriptionStatus: subscriber.subscriptionStatus,
        billingPeriod: subscriber.billingPeriod || "monthly",
        isCourtesy,
        paymentProviderConfigured,
        nextBillingDate,
        paymentMethodLabel,
        lemonSubscriptionId: subscriber.lemonSubscriptionId || null,
        lemonCustomerId: subscriber.lemonCustomerId || null,
        hasLiveSubscription: isRealSubId,
        cancelled,
        endsAt,
        customerPortalUrl,
        updatePaymentUrl: updatePaymentUrl || customerPortalUrl,
        portalMode: resolvedFromApi
          ? "signed_portal"
          : customerPortalUrl
          ? "store_portal"
          : "unconfigured",
      },
    });
  } catch (error: unknown) {
    const message =
      error instanceof Error ? error.message : "Error consultando estado de facturación";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
