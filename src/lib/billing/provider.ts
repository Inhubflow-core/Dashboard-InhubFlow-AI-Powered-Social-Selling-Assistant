import type { NextRequest } from "next/server";
import type { PlanTier, SubscriptionStatus } from "@/lib/saas/types";

export type NormalizedBillingEventType =
  | "subscription.activated"
  | "subscription.updated"
  | "invoice.paid"
  | "invoice.payment_failed"
  | "subscription.canceled";

export interface NormalizedBillingEvent {
  provider: string;
  externalEventId: string;
  eventType: NormalizedBillingEventType;
  customerEmail?: string;
  companyName?: string;
  planTier?: PlanTier;
  slotsLimit?: number;
  subscriptionStatus?: SubscriptionStatus;
  providerCustomerId?: string;
  providerSubscriptionId?: string;
  billingPeriod?: "monthly" | "yearly" | "annual" | "courtesy";
  nextBillingDate?: string | null;
  cancelAtPeriodEnd?: boolean;
  paymentMethodBrand?: string | null;
  paymentMethodLast4?: string | null;
  paymentMethodExp?: string | null;
  invoice?: {
    providerInvoiceId: string;
    amountCents: number;
    currency: string;
    status: "paid" | "open" | "failed" | "refunded";
    description?: string;
    invoicePdfUrl?: string | null;
    hostedInvoiceUrl?: string | null;
    periodStart?: string | null;
    periodEnd?: string | null;
    paidAt?: string | null;
  };
  rawPayload?: unknown;
}

export interface CreateCheckoutSessionInput {
  email: string;
  companyName?: string;
  planTier: PlanTier;
  billingPeriod: "monthly" | "yearly";
  couponCode?: string;
  locale?: "es" | "en" | "pt-BR";
  successUrl: string;
  cancelUrl: string;
}

export interface CreatePortalSessionInput {
  customerId?: string | null;
  subscriptionId?: string | null;
  email?: string;
  returnUrl: string;
}

export interface SubscriptionSnapshot {
  providerSubscriptionId: string;
  providerCustomerId?: string | null;
  status: SubscriptionStatus;
  nextBillingDate?: string | null;
  cancelAtPeriodEnd?: boolean;
  paymentMethodBrand?: string | null;
  paymentMethodLast4?: string | null;
  paymentMethodExp?: string | null;
  portalUrl?: string | null;
  updatePaymentUrl?: string | null;
}

export interface BillingProvider {
  readonly id: string;
  createCheckoutSession(
    input: CreateCheckoutSessionInput
  ): Promise<{ checkoutUrl: string; sessionId?: string }>;
  createPortalSession(
    input: CreatePortalSessionInput
  ): Promise<{ portalUrl: string; updatePaymentUrl?: string }>;
  getSubscriptionSnapshot(params: {
    subscriptionId: string;
  }): Promise<SubscriptionSnapshot | null>;
  cancelSubscription(params: {
    subscriptionId: string;
    atPeriodEnd?: boolean;
  }): Promise<{ ok: boolean; cancelAtPeriodEnd: boolean }>;
  parseAndVerifyWebhook(req: NextRequest): Promise<NormalizedBillingEvent | null>;
}
