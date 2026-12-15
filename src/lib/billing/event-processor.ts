import "server-only";
import { getSocialSellingDb } from "@/lib/persistence/db";
import {
  createPasswordActivationToken,
  WELCOME_ACTIVATION_TTL_MS,
} from "@/lib/auth/activation-token";
import { createBillingInvoice } from "@/lib/billing/billing-db";
import type { NormalizedBillingEvent } from "@/lib/billing/provider";
import {
  isResendConfigured,
  sendPaymentFailedEmail,
  sendPaymentReceiptEmail,
  sendPlanChangedEmail,
  sendSubscriptionCanceledEmail,
  sendSubscriptionWelcomeEmail,
} from "@/lib/email/resend";
import { getPlanConfig } from "@/lib/saas/plans";
import {
  createSaasSubscriber,
  getSaasSubscriberByEmail,
  updateSaasSubscriber,
} from "@/lib/saas/subscribers-db";
import type { PlanTier, SaaSUser } from "@/lib/saas/types";

export interface ProcessBillingEventResult {
  ok: boolean;
  duplicate?: boolean;
  eventId: string;
  subscriberId?: string | null;
  action?: string;
}

function resolveSubscriberForEvent(event: NormalizedBillingEvent): SaaSUser | null {
  const db = getSocialSellingDb();
  if (event.providerSubscriptionId) {
    const row = db
      .prepare(
        "SELECT id FROM saas_subscribers WHERE provider_subscription_id = ? OR lemon_subscription_id = ? LIMIT 1"
      )
      .get(event.providerSubscriptionId, event.providerSubscriptionId) as { id: string } | undefined;
    if (row) {
      const byEmail = event.customerEmail ? getSaasSubscriberByEmail(event.customerEmail) : null;
      if (byEmail) return byEmail;
      const byIdRow = db
        .prepare("SELECT email FROM saas_subscribers WHERE id = ?")
        .get(row.id) as { email?: string } | undefined;
      if (byIdRow?.email) return getSaasSubscriberByEmail(byIdRow.email);
    }
  }
  if (event.customerEmail) {
    return getSaasSubscriberByEmail(event.customerEmail);
  }
  return null;
}

function formatPaymentLabel(
  brand?: string | null,
  last4?: string | null
): string | undefined {
  if (!brand || !last4) return undefined;
  const b = brand.trim();
  return `${b.charAt(0).toUpperCase() + b.slice(1)} •••• ${last4.trim()}`;
}

export async function processNormalizedBillingEvent(
  event: NormalizedBillingEvent,
  origin: string
): Promise<ProcessBillingEventResult> {
  const db = getSocialSellingDb();
  const webhookRowId = `wh-${event.provider}-${event.externalEventId}`;

  const existingEvent = db
    .prepare(
      "SELECT id, status FROM webhook_events WHERE provider = ? AND external_event_id = ? LIMIT 1"
    )
    .get(event.provider, event.externalEventId) as { id: string; status: string } | undefined;

  if (existingEvent && existingEvent.status === "processed") {
    return {
      ok: true,
      duplicate: true,
      eventId: existingEvent.id,
      action: "duplicate_ignored",
    };
  }

  if (!existingEvent) {
    db.prepare(
      `INSERT INTO webhook_events (
        id, workspace_id, provider, external_event_id, event_type, payload_json, status, attempts, received_at
      ) VALUES (?, NULL, ?, ?, ?, ?, 'received', 1, datetime('now'))`
    ).run(
      webhookRowId,
      event.provider,
      event.externalEventId,
      event.eventType,
      JSON.stringify(event.rawPayload ?? event)
    );
  }

  try {
    let subscriber = resolveSubscriberForEvent(event);
    const planTier: PlanTier = event.planTier || subscriber?.planTier || "starter";
    const planConfig = getPlanConfig(planTier);
    const slotsLimit = event.slotsLimit || planConfig.slots;
    const paymentLabel = formatPaymentLabel(event.paymentMethodBrand, event.paymentMethodLast4);
    let action: string = event.eventType;

    if (event.eventType === "subscription.activated") {
      if (!subscriber) {
        if (!event.customerEmail) {
          throw new Error("El evento subscription.activated no incluye customerEmail.");
        }
        subscriber = createSaasSubscriber({
          email: event.customerEmail,
          companyName: event.companyName || event.customerEmail.split("@")[0],
          planTier,
          slotsLimit,
          subscriptionStatus: event.subscriptionStatus || "active",
          lemonSubscriptionId: event.providerSubscriptionId || null,
          lemonCustomerId: event.providerCustomerId || null,
          billingPeriod: event.billingPeriod || "monthly",
        });
        action = "created";
      }

      subscriber =
        updateSaasSubscriber(subscriber.id, {
          planTier,
          slotsLimit,
          subscriptionStatus: event.subscriptionStatus || "active",
          billingProvider: event.provider,
          lemonSubscriptionId: event.providerSubscriptionId ?? subscriber.lemonSubscriptionId,
          lemonCustomerId: event.providerCustomerId ?? subscriber.lemonCustomerId,
          billingPeriod: event.billingPeriod || subscriber.billingPeriod || "monthly",
          nextBillingDate: event.nextBillingDate ?? subscriber.nextBillingDate ?? null,
          cancelAtPeriodEnd: Boolean(event.cancelAtPeriodEnd),
          ...(paymentLabel ? { paymentMethodLabel: paymentLabel } : {}),
          ...(event.paymentMethodExp ? { paymentMethodExp: event.paymentMethodExp } : {}),
        }) || subscriber;

      if (event.invoice) {
        createBillingInvoice({
          workspaceId: subscriber.id,
          provider: event.provider,
          providerInvoiceId: event.invoice.providerInvoiceId,
          amountCents: event.invoice.amountCents,
          currency: event.invoice.currency,
          status: event.invoice.status,
          description: event.invoice.description || planConfig.name,
          invoicePdfUrl: event.invoice.invoicePdfUrl,
          hostedInvoiceUrl: event.invoice.hostedInvoiceUrl,
          periodStart: event.invoice.periodStart,
          periodEnd: event.invoice.periodEnd,
          paidAt: event.invoice.paidAt,
        });
      }

      if (!subscriber.hasPassword && isResendConfigured()) {
        const { rawToken } = createPasswordActivationToken(
          subscriber.id,
          subscriber.email,
          WELCOME_ACTIVATION_TTL_MS
        );
        await sendSubscriptionWelcomeEmail({
          to: subscriber.email,
          name: subscriber.name,
          companyName: subscriber.companyName,
          planName: planConfig.name,
          slots: slotsLimit,
          loginUrl: `${origin}/signin`,
          activateUrl: `${origin}/reset-password?token=${encodeURIComponent(rawToken)}&welcome=1`,
        });
      }
    } else if (event.eventType === "subscription.updated" && subscriber) {
      const prevPlan = subscriber.planTier;
      subscriber =
        updateSaasSubscriber(subscriber.id, {
          planTier,
          slotsLimit,
          subscriptionStatus: event.subscriptionStatus || subscriber.subscriptionStatus,
          billingProvider: event.provider,
          lemonSubscriptionId: event.providerSubscriptionId ?? subscriber.lemonSubscriptionId,
          lemonCustomerId: event.providerCustomerId ?? subscriber.lemonCustomerId,
          billingPeriod: event.billingPeriod || subscriber.billingPeriod || "monthly",
          nextBillingDate: event.nextBillingDate ?? subscriber.nextBillingDate ?? null,
          cancelAtPeriodEnd:
            event.cancelAtPeriodEnd !== undefined
              ? event.cancelAtPeriodEnd
              : subscriber.cancelAtPeriodEnd,
          ...(paymentLabel ? { paymentMethodLabel: paymentLabel } : {}),
          ...(event.paymentMethodExp ? { paymentMethodExp: event.paymentMethodExp } : {}),
        }) || subscriber;

      if (prevPlan !== planTier && isResendConfigured()) {
        await sendPlanChangedEmail({
          to: subscriber.email,
          name: subscriber.name,
          companyName: subscriber.companyName,
          previousPlanName: getPlanConfig(prevPlan).name,
          newPlanName: planConfig.name,
          newSlots: slotsLimit,
          dashboardUrl: `${origin}/plans`,
          workspaceId: subscriber.id,
        });
      }
    } else if (event.eventType === "invoice.paid" && subscriber) {
      subscriber =
        updateSaasSubscriber(subscriber.id, {
          subscriptionStatus: "active",
          billingProvider: event.provider,
          nextBillingDate: event.nextBillingDate ?? subscriber.nextBillingDate ?? null,
          ...(paymentLabel ? { paymentMethodLabel: paymentLabel } : {}),
          ...(event.paymentMethodExp ? { paymentMethodExp: event.paymentMethodExp } : {}),
        }) || subscriber;

      db.prepare("UPDATE saas_subscribers SET grace_period_ends_at = NULL WHERE id = ?").run(
        subscriber.id
      );

      if (event.invoice) {
        createBillingInvoice({
          workspaceId: subscriber.id,
          provider: event.provider,
          providerInvoiceId: event.invoice.providerInvoiceId,
          amountCents: event.invoice.amountCents,
          currency: event.invoice.currency,
          status: "paid",
          description: event.invoice.description || `Renovación ${planConfig.name}`,
          invoicePdfUrl: event.invoice.invoicePdfUrl,
          hostedInvoiceUrl: event.invoice.hostedInvoiceUrl,
          periodStart: event.invoice.periodStart,
          periodEnd: event.invoice.periodEnd,
          paidAt: event.invoice.paidAt,
        });

        if (isResendConfigured()) {
          await sendPaymentReceiptEmail({
            to: subscriber.email,
            name: subscriber.name,
            companyName: subscriber.companyName,
            planName: planConfig.name,
            amountFormatted: (event.invoice.amountCents / 100).toFixed(2),
            currency: event.invoice.currency,
            invoiceUrl: event.invoice.invoicePdfUrl || event.invoice.hostedInvoiceUrl,
            nextBillingDate: event.nextBillingDate ?? subscriber.nextBillingDate,
            workspaceId: subscriber.id,
          });
        }
      }
    } else if (event.eventType === "invoice.payment_failed" && subscriber) {
      const graceEnds = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString();
      subscriber =
        updateSaasSubscriber(subscriber.id, {
          subscriptionStatus: "past_due",
          billingProvider: event.provider,
        }) || subscriber;
      db.prepare("UPDATE saas_subscribers SET grace_period_ends_at = ? WHERE id = ?").run(
        graceEnds,
        subscriber.id
      );

      if (event.invoice) {
        createBillingInvoice({
          workspaceId: subscriber.id,
          provider: event.provider,
          providerInvoiceId: event.invoice.providerInvoiceId,
          amountCents: event.invoice.amountCents,
          currency: event.invoice.currency,
          status: "failed",
          description: event.invoice.description || `Intento fallido ${planConfig.name}`,
          invoicePdfUrl: event.invoice.invoicePdfUrl,
          hostedInvoiceUrl: event.invoice.hostedInvoiceUrl,
        });
      }

      if (isResendConfigured()) {
        await sendPaymentFailedEmail({
          to: subscriber.email,
          name: subscriber.name,
          companyName: subscriber.companyName,
          planName: planConfig.name,
          billingUrl: `${origin}/plans`,
          graceDays: 7,
          workspaceId: subscriber.id,
        });
      }
    } else if (event.eventType === "subscription.canceled" && subscriber) {
      subscriber =
        updateSaasSubscriber(subscriber.id, {
          subscriptionStatus: "canceled",
          billingProvider: event.provider,
          cancelAtPeriodEnd: Boolean(event.cancelAtPeriodEnd),
        }) || subscriber;

      if (isResendConfigured()) {
        await sendSubscriptionCanceledEmail({
          to: subscriber.email,
          name: subscriber.name,
          companyName: subscriber.companyName,
          planName: planConfig.name,
          endsAt: event.nextBillingDate ?? subscriber.nextBillingDate,
          reactivateUrl: `${origin}/plans`,
          workspaceId: subscriber.id,
        });
      }
    }

    db.prepare(
      `UPDATE webhook_events
       SET workspace_id = ?, status = 'processed', processed_at = datetime('now'), result_json = ?
       WHERE provider = ? AND external_event_id = ?`
    ).run(
      subscriber?.id || null,
      JSON.stringify({ ok: true, action, subscriberId: subscriber?.id || null }),
      event.provider,
      event.externalEventId
    );

    return {
      ok: true,
      eventId: existingEvent?.id || webhookRowId,
      subscriberId: subscriber?.id || null,
      action,
    };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    db.prepare(
      `UPDATE webhook_events
       SET status = 'failed', error_message = ?
       WHERE provider = ? AND external_event_id = ?`
    ).run(message, event.provider, event.externalEventId);
    throw err;
  }
}
