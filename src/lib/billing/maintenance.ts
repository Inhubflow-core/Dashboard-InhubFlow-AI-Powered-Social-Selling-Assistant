import "server-only";
import { getSocialSellingDb } from "@/lib/persistence/db";
import { resolvePublicOrigin } from "@/lib/auth/activation-token";
import { isResendConfigured, sendSubscriptionCanceledEmail } from "@/lib/email/resend";
import { getPlanConfig } from "@/lib/saas/plans";
import { updateSaasSubscriber } from "@/lib/saas/subscribers-db";
import type { PlanTier } from "@/lib/saas/types";

export interface BillingMaintenanceResult {
  expiredTrials: number;
  expiredCourtesies: number;
  expiredPastDue: number;
}

interface CandidateRow {
  id: string;
  email: string;
  name: string;
  company_name: string | null;
  plan_tier: PlanTier;
  billing_period: string | null;
  subscription_status: string;
  trial_ends_at: string | null;
  grace_period_ends_at: string | null;
  next_billing_date: string | null;
}

function isPastDate(isoOrDate?: string | null, nowMs = Date.now()): boolean {
  if (!isoOrDate || !isoOrDate.trim()) return false;
  const trimmed = isoOrDate.trim();
  const parsed = /^\d{4}-\d{2}-\d{2}$/.test(trimmed)
    ? new Date(`${trimmed}T23:59:59.999Z`).getTime()
    : new Date(trimmed).getTime();
  return Number.isFinite(parsed) && parsed < nowMs;
}

export async function executeBillingMaintenanceTick(): Promise<BillingMaintenanceResult> {
  const db = getSocialSellingDb();
  const nowMs = Date.now();
  const origin = resolvePublicOrigin();

  const candidates = db
    .prepare(
      `SELECT id, email, name, company_name, plan_tier, billing_period,
              subscription_status, trial_ends_at, grace_period_ends_at, next_billing_date
       FROM saas_subscribers
       WHERE role = 'client_admin'
         AND subscription_status IN ('trial', 'active', 'past_due')`
    )
    .all() as CandidateRow[];

  let expiredTrials = 0;
  let expiredCourtesies = 0;
  let expiredPastDue = 0;

  for (const row of candidates) {
    if (row.subscription_status === "trial") {
      const trialLimit = row.trial_ends_at || row.next_billing_date;
      if (isPastDate(trialLimit, nowMs)) {
        updateSaasSubscriber(row.id, { subscriptionStatus: "canceled" });
        expiredTrials++;
        if (isResendConfigured()) {
          void sendSubscriptionCanceledEmail({
            to: row.email,
            name: row.name,
            companyName: row.company_name || undefined,
            planName: getPlanConfig(row.plan_tier).name,
            reactivateUrl: `${origin}/plans`,
            workspaceId: row.id,
          });
        }
      }
      continue;
    }

    if (row.subscription_status === "active" && row.billing_period === "courtesy") {
      if (isPastDate(row.next_billing_date, nowMs)) {
        updateSaasSubscriber(row.id, { subscriptionStatus: "canceled" });
        expiredCourtesies++;
      }
      continue;
    }

    if (row.subscription_status === "past_due") {
      if (isPastDate(row.grace_period_ends_at, nowMs)) {
        updateSaasSubscriber(row.id, { subscriptionStatus: "canceled" });
        expiredPastDue++;
        if (isResendConfigured()) {
          void sendSubscriptionCanceledEmail({
            to: row.email,
            name: row.name,
            companyName: row.company_name || undefined,
            planName: getPlanConfig(row.plan_tier).name,
            reactivateUrl: `${origin}/plans`,
            workspaceId: row.id,
          });
        }
      }
    }
  }

  return {
    expiredTrials,
    expiredCourtesies,
    expiredPastDue,
  };
}
