import "server-only";
import { getSocialSellingDb } from "@/lib/persistence/db";
import { getPlanConfig } from "./plans";
import type { GlobalSaaSStats, PlanTier, SaaSUser, SubscriptionStatus, UserRole } from "./types";

interface SubscriberRow {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  company_name: string | null;
  plan_tier: PlanTier;
  slots_limit: number;
  subscription_status: SubscriptionStatus;
  lemon_subscription_id: string | null;
  lemon_customer_id: string | null;
  billing_period: string | null;
  avatar_url: string | null;
  assigned_account_id: string | null;
  parent_workspace_id?: string | null;
  password_hash?: string | null;
  phone?: string | null;
  country?: string | null;
  tax_id?: string | null;
  billing_name?: string | null;
  billing_address?: string | null;
  payment_method_label?: string | null;
  payment_method_exp?: string | null;
  billing_provider?: string | null;
  provider_customer_id?: string | null;
  provider_subscription_id?: string | null;
  cancel_at_period_end?: number | null;
  next_billing_date?: string | null;
  admin_notes?: string | null;
  created_at: string;
  updated_at: string;
}

function sanitizeAvatarUrl(raw?: string | null): string | undefined {
  if (!raw || typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.includes("/images/user/owner.")) return undefined;
  return trimmed;
}

function mapRowToUser(row: SubscriberRow): SaaSUser {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role,
    ownerId: row.parent_workspace_id || undefined,
    companyName: row.company_name || undefined,
    slotsLimit: row.slots_limit,
    planTier: row.plan_tier,
    subscriptionStatus: row.subscription_status,
    avatarUrl: sanitizeAvatarUrl(row.avatar_url),
    assignedAccountId: row.assigned_account_id,
    lemonSubscriptionId: row.provider_subscription_id || row.lemon_subscription_id,
    lemonCustomerId: row.provider_customer_id || row.lemon_customer_id,
    billingProvider: row.billing_provider || "manual",
    providerSubscriptionId: row.provider_subscription_id || row.lemon_subscription_id,
    providerCustomerId: row.provider_customer_id || row.lemon_customer_id,
    cancelAtPeriodEnd: Boolean(row.cancel_at_period_end),
    billingPeriod: (row.billing_period as SaaSUser["billingPeriod"]) || "monthly",
    phone: row.phone || undefined,
    country: row.country || undefined,
    taxId: row.tax_id || undefined,
    billingName: row.billing_name || undefined,
    billingAddress: row.billing_address || undefined,
    paymentMethodLabel: row.payment_method_label || undefined,
    paymentMethodExp: row.payment_method_exp || undefined,
    nextBillingDate: row.next_billing_date || undefined,
    adminNotes: row.admin_notes || undefined,
    hasPassword: Boolean(row.password_hash && row.password_hash.trim().length > 0),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function listSaasSubscribers(): SaaSUser[] {
  const db = getSocialSellingDb();
  const rows = db
    .prepare(
      `SELECT * FROM saas_subscribers
       WHERE role != 'member'
         AND (parent_workspace_id IS NULL OR TRIM(parent_workspace_id) = '')
       ORDER BY CASE WHEN role = 'super_admin' THEN 0 ELSE 1 END, created_at DESC`
    )
    .all() as SubscriberRow[];
  return rows.map(mapRowToUser);
}

export function getTeamMemberCountsByWorkspace(): Record<string, number> {
  const db = getSocialSellingDb();
  const rows = db
    .prepare("SELECT workspace_id, COUNT(*) as total FROM team_members_v2 GROUP BY workspace_id")
    .all() as Array<{ workspace_id: string; total: number }>;
  const map: Record<string, number> = {};
  for (const r of rows) {
    if (r.workspace_id) map[r.workspace_id] = Number(r.total || 0);
  }
  return map;
}

export function getConnectedAccountCountsByWorkspace(): Record<string, number> {
  const db = getSocialSellingDb();
  const rows = db
    .prepare("SELECT workspace_id, COUNT(*) as total FROM linkedin_accounts_v2 GROUP BY workspace_id")
    .all() as Array<{ workspace_id: string; total: number }>;
  const map: Record<string, number> = {};
  for (const r of rows) {
    if (r.workspace_id) map[r.workspace_id] = Number(r.total || 0);
  }
  return map;
}

export function getSaasSubscriberByEmail(email: string): SaaSUser | null {
  const db = getSocialSellingDb();
  const row = db
    .prepare("SELECT * FROM saas_subscribers WHERE LOWER(email) = LOWER(?)")
    .get(email.trim()) as SubscriberRow | undefined;
  return row ? mapRowToUser(row) : null;
}

export function getSaasSubscriberById(id: string): SaaSUser | null {
  const db = getSocialSellingDb();
  const row = db
    .prepare("SELECT * FROM saas_subscribers WHERE id = ?")
    .get(id) as SubscriberRow | undefined;
  return row ? mapRowToUser(row) : null;
}

export function getSubscriberAuthRecordByEmail(
  email: string
): { user: SaaSUser; passwordHash: string | null } | null {
  const db = getSocialSellingDb();
  const row = db
    .prepare("SELECT * FROM saas_subscribers WHERE LOWER(email) = LOWER(?)")
    .get(email.trim()) as SubscriberRow | undefined;
  if (!row) return null;
  return {
    user: mapRowToUser(row),
    passwordHash: row.password_hash ?? null,
  };
}

/**
 * Si un miembro fue invitado (en team_invitations_v2 o team_members_v2) pero aún no
 * existía su fila en saas_subscribers, lo auto-aprovisiona heredando el workspace del Admin.
 */
export function ensureInvitedMemberSubscriberByEmail(
  email: string
): { user: SaaSUser; passwordHash: string | null } | null {
  const cleanEmail = String(email || "").trim().toLowerCase();
  if (!cleanEmail) return null;

  const existing = getSubscriberAuthRecordByEmail(cleanEmail);
  if (existing) return existing;

  const db = getSocialSellingDb();
  const invRow = db
    .prepare(
      "SELECT id, workspace_id, payload_json FROM team_invitations_v2 WHERE LOWER(email) = LOWER(?) ORDER BY updated_at DESC LIMIT 1"
    )
    .get(cleanEmail) as { id: string; workspace_id: string; payload_json: string } | undefined;

  const memRow = !invRow
    ? (db
        .prepare(
          "SELECT id, workspace_id, payload_json FROM team_members_v2 WHERE LOWER(email) = LOWER(?) ORDER BY updated_at DESC LIMIT 1"
        )
        .get(cleanEmail) as { id: string; workspace_id: string; payload_json: string } | undefined)
    : undefined;

  const source = invRow || memRow;
  if (!source) return null;

  let payload: Record<string, unknown> = {};
  try {
    payload = source.payload_json ? JSON.parse(source.payload_json) : {};
  } catch {
    payload = {};
  }

  const owner = getSaasSubscriberById(source.workspace_id);
  const now = new Date().toISOString();
  const newId = `usr-mem-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const assignedAccountId =
    typeof payload.assignedAccountId === "string" && payload.assignedAccountId.trim()
      ? payload.assignedAccountId.trim()
      : null;
  const memberName =
    typeof payload.name === "string" && payload.name.trim()
      ? payload.name.trim()
      : cleanEmail.split("@")[0];

  db.prepare(`
    INSERT INTO saas_subscribers (
      id, email, name, role, company_name, plan_tier, slots_limit,
      subscription_status, avatar_url, assigned_account_id, parent_workspace_id,
      created_at, updated_at
    ) VALUES (?, ?, ?, 'member', ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    newId,
    cleanEmail,
    memberName,
    owner?.companyName || owner?.name || null,
    owner?.planTier || "starter",
    owner?.slotsLimit || 1,
    owner?.subscriptionStatus || "active",
    "/images/user/owner.png",
    assignedAccountId,
    source.workspace_id,
    now,
    now
  );

  return getSubscriberAuthRecordByEmail(cleanEmail);
}

export function setSubscriberPasswordHash(
  id: string,
  passwordHash: string | null
): SaaSUser | null {
  const db = getSocialSellingDb();
  const now = new Date().toISOString();
  const result = db
    .prepare("UPDATE saas_subscribers SET password_hash = ?, updated_at = ? WHERE id = ?")
    .run(passwordHash, now, id);
  if (result.changes === 0) return null;
  return getSaasSubscriberById(id);
}

export function registerOrActivateSubscriber(input: {
  email: string;
  firstName: string;
  lastName: string;
  companyName?: string;
  passwordHash: string;
}): SaaSUser {
  const db = getSocialSellingDb();
  const cleanEmail = input.email.trim().toLowerCase();
  const fullName = `${input.firstName.trim()} ${input.lastName.trim()}`.trim();
  const existing = getSubscriberAuthRecordByEmail(cleanEmail);

  if (existing) {
    if (existing.passwordHash) {
      throw new Error("EMAIL_ALREADY_REGISTERED");
    }
    const now = new Date().toISOString();
    db.prepare(
      "UPDATE saas_subscribers SET password_hash = ?, name = COALESCE(NULLIF(?, ''), name), updated_at = ? WHERE id = ?"
    ).run(input.passwordHash, fullName, now, existing.user.id);
    return getSaasSubscriberById(existing.user.id)!;
  }

  const created = createSaasSubscriber({
    email: cleanEmail,
    name: fullName || cleanEmail.split("@")[0],
    companyName: (input.companyName || fullName || cleanEmail.split("@")[0]).trim(),
    planTier: "starter",
    slotsLimit: 1,
    subscriptionStatus: "trial",
  });

  return setSubscriberPasswordHash(created.id, input.passwordHash)!;
}

export function createSaasSubscriber(input: {
  email: string;
  name?: string;
  companyName: string;
  planTier?: PlanTier;
  slotsLimit?: number;
  subscriptionStatus?: SubscriptionStatus;
  lemonSubscriptionId?: string | null;
  lemonCustomerId?: string | null;
  billingPeriod?: string;
}): SaaSUser {
  const db = getSocialSellingDb();
  const cleanEmail = input.email.trim().toLowerCase();
  const existing = getSaasSubscriberByEmail(cleanEmail);
  if (existing) {
    throw new Error(`Ya existe una cuenta registrada con el correo ${cleanEmail}`);
  }

  const planTier = input.planTier || "starter";
  const planConfig = getPlanConfig(planTier);
  const slotsLimit = typeof input.slotsLimit === "number" ? Math.max(1, input.slotsLimit) : planConfig.slots;
  const now = new Date().toISOString();
  const id = `usr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

  db.prepare(`
    INSERT INTO saas_subscribers (
      id, email, name, role, company_name, plan_tier, slots_limit,
      subscription_status, lemon_subscription_id, lemon_customer_id, billing_period,
      avatar_url, assigned_account_id, created_at, updated_at
    ) VALUES (?, ?, ?, 'client_admin', ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?)
  `).run(
    id,
    cleanEmail,
    (input.name || input.companyName || cleanEmail.split("@")[0]).trim(),
    input.companyName.trim(),
    planTier,
    slotsLimit,
    input.subscriptionStatus || "active",
    input.lemonSubscriptionId || null,
    input.lemonCustomerId || null,
    input.billingPeriod || "monthly",
    null,
    now,
    now
  );

  return getSaasSubscriberByEmail(cleanEmail)!;
}

export function updateSaasSubscriber(
  id: string,
  updates: {
    email?: string;
    companyName?: string;
    name?: string;
    role?: UserRole;
    planTier?: PlanTier;
    slotsLimit?: number;
    subscriptionStatus?: SubscriptionStatus;
    lemonSubscriptionId?: string | null;
    lemonCustomerId?: string | null;
    billingProvider?: string | null;
    cancelAtPeriodEnd?: boolean;
    billingPeriod?: string;
    phone?: string | null;
    country?: string | null;
    taxId?: string | null;
    billingName?: string | null;
    billingAddress?: string | null;
    paymentMethodLabel?: string | null;
    paymentMethodExp?: string | null;
    nextBillingDate?: string | null;
    adminNotes?: string | null;
  }
): SaaSUser | null {
  const db = getSocialSellingDb();
  const existing = db.prepare("SELECT * FROM saas_subscribers WHERE id = ?").get(id) as SubscriberRow | undefined;
  if (!existing) return null;

  const isSuper = existing.role === "super_admin";
  const nextEmail =
    updates.email !== undefined && updates.email.trim()
      ? updates.email.trim().toLowerCase()
      : existing.email;

  if (nextEmail !== existing.email.toLowerCase()) {
    const conflict = db
      .prepare("SELECT id FROM saas_subscribers WHERE LOWER(email) = LOWER(?) AND id != ?")
      .get(nextEmail, id) as { id: string } | undefined;
    if (conflict) {
      throw new Error(`Ya existe otra cuenta registrada con el correo ${nextEmail}`);
    }
  }

  const nextRole: UserRole = isSuper
    ? "super_admin"
    : updates.role && (updates.role === "client_admin" || updates.role === "member")
      ? updates.role
      : existing.role;

  const nextPlan = updates.planTier || existing.plan_tier;
  const nextSlots = isSuper
    ? 999
    : typeof updates.slotsLimit === "number"
    ? Math.max(1, updates.slotsLimit)
    : updates.planTier
    ? getPlanConfig(updates.planTier).slots
    : existing.slots_limit;
  const now = new Date().toISOString();

  const optStr = (val: string | null | undefined, prev: string | null | undefined) => {
    if (val === undefined) return prev ?? null;
    if (val === null) return null;
    const t = val.trim();
    return t.length > 0 ? t : null;
  };

  const nextCompanyName =
    updates.companyName !== undefined ? updates.companyName.trim() : existing.company_name;
  const nextStatus = isSuper ? "active" : updates.subscriptionStatus || existing.subscription_status;

  const nextLemonSubId = optStr(updates.lemonSubscriptionId, existing.lemon_subscription_id);
  const nextLemonCustId = optStr(updates.lemonCustomerId, existing.lemon_customer_id);
  const nextProvider = optStr(updates.billingProvider, existing.billing_provider) || "manual";
  const nextCancelAtPeriodEnd =
    updates.cancelAtPeriodEnd !== undefined
      ? updates.cancelAtPeriodEnd
        ? 1
        : 0
      : Number(existing.cancel_at_period_end || 0);

  db.transaction(() => {
    db.prepare(`
      UPDATE saas_subscribers
      SET email = ?,
          company_name = ?,
          name = ?,
          role = ?,
          plan_tier = ?,
          slots_limit = ?,
          subscription_status = ?,
          lemon_subscription_id = ?,
          lemon_customer_id = ?,
          billing_provider = ?,
          provider_subscription_id = ?,
          provider_customer_id = ?,
          cancel_at_period_end = ?,
          billing_period = ?,
          phone = ?,
          country = ?,
          tax_id = ?,
          billing_name = ?,
          billing_address = ?,
          payment_method_label = ?,
          payment_method_exp = ?,
          next_billing_date = ?,
          admin_notes = ?,
          updated_at = ?
      WHERE id = ?
    `).run(
      nextEmail,
      nextCompanyName,
      updates.name !== undefined ? updates.name.trim() : existing.name,
      nextRole,
      nextPlan,
      nextSlots,
      nextStatus,
      nextLemonSubId,
      nextLemonCustId,
      nextProvider,
      nextLemonSubId,
      nextLemonCustId,
      nextCancelAtPeriodEnd,
      updates.billingPeriod || existing.billing_period || "monthly",
      optStr(updates.phone, existing.phone),
      optStr(updates.country, existing.country),
      optStr(updates.taxId, existing.tax_id),
      optStr(updates.billingName, existing.billing_name),
      optStr(updates.billingAddress, existing.billing_address),
      optStr(updates.paymentMethodLabel, existing.payment_method_label),
      optStr(updates.paymentMethodExp, existing.payment_method_exp),
      optStr(updates.nextBillingDate, existing.next_billing_date),
      optStr(updates.adminNotes, existing.admin_notes),
      now,
      id
    );

    if (existing.role === "client_admin") {
      db.prepare(`
        UPDATE saas_subscribers
        SET company_name = ?,
            plan_tier = ?,
            slots_limit = ?,
            subscription_status = ?,
            updated_at = ?
        WHERE parent_workspace_id = ? AND role = 'member'
      `).run(nextCompanyName, nextPlan, nextSlots, nextStatus, now, id);
    }
  })();

  const updated = db.prepare("SELECT * FROM saas_subscribers WHERE id = ?").get(id) as SubscriberRow;
  return mapRowToUser(updated);
}

export function deleteSaasSubscriber(id: string): boolean {
  const db = getSocialSellingDb();
  const existing = db.prepare("SELECT role FROM saas_subscribers WHERE id = ?").get(id) as { role: string } | undefined;
  if (!existing || existing.role === "super_admin") {
    return false;
  }
  const result = db.prepare("DELETE FROM saas_subscribers WHERE id = ?").run(id);
  return result.changes > 0;
}

export function upsertSubscriberFromLemonWebhook(params: {
  email: string;
  name?: string;
  companyName?: string;
  planTier: PlanTier;
  slotsLimit: number;
  subscriptionStatus: SubscriptionStatus;
  lemonSubscriptionId: string;
  lemonCustomerId?: string;
  billingPeriod?: string;
  nextBillingDate?: string | null;
  paymentMethodLabel?: string | null;
}): { user: SaaSUser; action: "created" | "updated" } {
  const db = getSocialSellingDb();
  const cleanEmail = params.email.trim().toLowerCase();
  const existingByEmail = getSaasSubscriberByEmail(cleanEmail);

  if (existingByEmail) {
    const updated = updateSaasSubscriber(existingByEmail.id, {
      companyName: params.companyName || existingByEmail.companyName,
      planTier: params.planTier,
      slotsLimit: params.slotsLimit,
      subscriptionStatus: params.subscriptionStatus,
      lemonSubscriptionId: params.lemonSubscriptionId,
      lemonCustomerId: params.lemonCustomerId || existingByEmail.lemonCustomerId,
      billingPeriod: params.billingPeriod,
      ...(params.nextBillingDate !== undefined ? { nextBillingDate: params.nextBillingDate } : {}),
      ...(params.paymentMethodLabel !== undefined
        ? { paymentMethodLabel: params.paymentMethodLabel }
        : {}),
    });
    return { user: updated!, action: "updated" };
  }

  const bySubRow = db
    .prepare("SELECT * FROM saas_subscribers WHERE lemon_subscription_id = ?")
    .get(params.lemonSubscriptionId) as SubscriberRow | undefined;

  if (bySubRow) {
    const updated = updateSaasSubscriber(bySubRow.id, {
      planTier: params.planTier,
      slotsLimit: params.slotsLimit,
      subscriptionStatus: params.subscriptionStatus,
      lemonCustomerId: params.lemonCustomerId || bySubRow.lemon_customer_id,
      billingPeriod: params.billingPeriod,
      ...(params.nextBillingDate !== undefined ? { nextBillingDate: params.nextBillingDate } : {}),
      ...(params.paymentMethodLabel !== undefined
        ? { paymentMethodLabel: params.paymentMethodLabel }
        : {}),
    });
    return { user: updated!, action: "updated" };
  }

  const created = createSaasSubscriber({
    email: cleanEmail,
    name: params.name,
    companyName: params.companyName || params.name || cleanEmail.split("@")[0],
    planTier: params.planTier,
    slotsLimit: params.slotsLimit,
    subscriptionStatus: params.subscriptionStatus,
    lemonSubscriptionId: params.lemonSubscriptionId,
    lemonCustomerId: params.lemonCustomerId,
    billingPeriod: params.billingPeriod,
  });

  if (params.nextBillingDate || params.paymentMethodLabel) {
    const enriched = updateSaasSubscriber(created.id, {
      ...(params.nextBillingDate ? { nextBillingDate: params.nextBillingDate } : {}),
      ...(params.paymentMethodLabel ? { paymentMethodLabel: params.paymentMethodLabel } : {}),
    });
    return { user: enriched || created, action: "created" };
  }
  return { user: created, action: "created" };
}

export function updateSubscriberStatusFromWebhook(params: {
  lemonSubscriptionId?: string;
  email?: string;
  subscriptionStatus: SubscriptionStatus;
}): SaaSUser | null {
  const db = getSocialSellingDb();
  let row: SubscriberRow | undefined;

  if (params.lemonSubscriptionId) {
    row = db
      .prepare("SELECT * FROM saas_subscribers WHERE lemon_subscription_id = ?")
      .get(params.lemonSubscriptionId) as SubscriberRow | undefined;
  }
  if (!row && params.email) {
    row = db
      .prepare("SELECT * FROM saas_subscribers WHERE LOWER(email) = LOWER(?)")
      .get(params.email.trim()) as SubscriberRow | undefined;
  }
  if (!row || row.role === "super_admin") return null;

  return updateSaasSubscriber(row.id, {
    subscriptionStatus: params.subscriptionStatus,
  });
}

export function getGlobalSaaSStatsFromDb(): GlobalSaaSStats {
  const db = getSocialSellingDb();
  const users = listSaasSubscribers();
  let totalSlotsAllocated = 0;
  let activeSubscriptions = 0;
  let starterCount = 0;
  let growthCount = 0;
  let businessCount = 0;
  let estimatedMrrUsd = 0;
  let pastDueCount = 0;
  let trialCount = 0;
  let courtesyCount = 0;

  for (const u of users) {
    if (u.role !== "super_admin") {
      totalSlotsAllocated += u.slotsLimit || 1;
      if (u.billingPeriod === "courtesy") {
        courtesyCount++;
      }
      if (u.subscriptionStatus === "active") {
        activeSubscriptions++;
        if (u.billingPeriod !== "courtesy") {
          estimatedMrrUsd += getPlanConfig(u.planTier).monthlyPrice;
        }
      } else if (u.subscriptionStatus === "past_due") {
        pastDueCount++;
      } else if (u.subscriptionStatus === "trial") {
        trialCount++;
      }
    }
    if (u.planTier === "starter") starterCount++;
    if (u.planTier === "growth") growthCount++;
    if (u.planTier === "business") businessCount++;
  }

  const accountsRow = db
    .prepare("SELECT COUNT(*) as total FROM linkedin_accounts_v2")
    .get() as { total: number };

  return {
    totalSubscribers: users.filter((u) => u.role !== "super_admin").length,
    activeSubscriptions,
    totalSlotsAllocated,
    totalConnectedAccounts: Math.max(1, accountsRow.total || 0),
    starterCount,
    growthCount,
    businessCount,
    estimatedMrrUsd,
    pastDueCount,
    trialCount,
    courtesyCount,
  };
}

export function syncTeamMembersToSubscribers(
  workspaceId: string,
  members: Array<{
    id?: unknown;
    email?: unknown;
    name?: unknown;
    assignedAccountId?: unknown;
  }>
): void {
  const db = getSocialSellingDb();
  const owner = getSaasSubscriberById(workspaceId);
  const now = new Date().toISOString();

  const planTier: PlanTier = owner?.planTier || "starter";
  const slotsLimit = owner?.slotsLimit || 1;
  const subscriptionStatus: SubscriptionStatus = owner?.subscriptionStatus || "active";
  const companyName = owner?.companyName || owner?.name || null;

  const normalized = members
    .map((m) => ({
      id: typeof m.id === "string" && m.id.trim() ? m.id.trim() : "",
      email: typeof m.email === "string" ? m.email.trim().toLowerCase() : "",
      name: typeof m.name === "string" && m.name.trim() ? m.name.trim() : "",
      assignedAccountId:
        typeof m.assignedAccountId === "string" && m.assignedAccountId.trim()
          ? m.assignedAccountId.trim()
          : null,
    }))
    .filter((m) => Boolean(m.email) && m.email !== owner?.email.toLowerCase());

  const activeEmails = new Set(normalized.map((m) => m.email));

  const tx = db.transaction(() => {
    const existingScoped = db
      .prepare("SELECT id, email FROM saas_subscribers WHERE parent_workspace_id = ? AND role = 'member'")
      .all(workspaceId) as Array<{ id: string; email: string }>;

    for (const row of existingScoped) {
      if (!activeEmails.has(row.email.trim().toLowerCase())) {
        db.prepare("DELETE FROM saas_subscribers WHERE id = ?").run(row.id);
      }
    }

    for (const member of normalized) {
      const existingByEmail = db
        .prepare("SELECT * FROM saas_subscribers WHERE LOWER(email) = LOWER(?)")
        .get(member.email) as SubscriberRow | undefined;

      if (existingByEmail) {
        if (existingByEmail.role !== "member") continue;
        // Solo actualizar si pertenece a este workspace o aún no tiene padre asignado
        if (
          existingByEmail.parent_workspace_id &&
          existingByEmail.parent_workspace_id !== workspaceId
        ) {
          continue;
        }
        db.prepare(`
          UPDATE saas_subscribers
          SET name = COALESCE(NULLIF(?, ''), name),
              company_name = ?,
              plan_tier = ?,
              slots_limit = ?,
              subscription_status = ?,
              assigned_account_id = ?,
              parent_workspace_id = ?,
              updated_at = ?
          WHERE id = ?
        `).run(
          member.name,
          companyName,
          planTier,
          slotsLimit,
          subscriptionStatus,
          member.assignedAccountId,
          workspaceId,
          now,
          existingByEmail.id
        );
      } else {
        const memberId = member.id || `usr-mem-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        db.prepare(`
          INSERT INTO saas_subscribers (
            id, email, name, role, company_name, plan_tier, slots_limit,
            subscription_status, avatar_url, assigned_account_id, parent_workspace_id,
            created_at, updated_at
          ) VALUES (?, ?, ?, 'member', ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          memberId,
          member.email,
          member.name || member.email.split("@")[0],
          companyName,
          planTier,
          slotsLimit,
          subscriptionStatus,
          "/images/user/owner.png",
          member.assignedAccountId,
          workspaceId,
          now,
          now
        );
      }
    }
  });

  tx();
}

export function deleteTeamMemberSubscriber(workspaceId: string, memberId: string): void {
  const db = getSocialSellingDb();
  const memberRow = db
    .prepare("SELECT email FROM team_members_v2 WHERE id = ? AND workspace_id = ?")
    .get(memberId, workspaceId) as { email?: string } | undefined;

  if (memberRow?.email) {
    db.prepare(
      "DELETE FROM saas_subscribers WHERE LOWER(email) = LOWER(?) AND parent_workspace_id = ? AND role = 'member'"
    ).run(memberRow.email, workspaceId);
  }
  db.prepare(
    "DELETE FROM saas_subscribers WHERE id = ? AND parent_workspace_id = ? AND role = 'member'"
  ).run(memberId, workspaceId);
}

/**
 * Cuando un usuario invitado activa su cuenta o define su contraseña,
 * promueve su invitación pendiente ('pending' -> 'accepted') y lo registra
 * como miembro activo en team_members_v2 si aún no figuraba.
 */
export function promotePendingInvitationToMember(email: string): void {
  const normalizedEmail = String(email || "").trim().toLowerCase();
  if (!normalizedEmail) return;

  const db = getSocialSellingDb();
  const pendingRows = db
    .prepare(
      "SELECT id, workspace_id, payload_json FROM team_invitations_v2 WHERE LOWER(email) = LOWER(?) AND status = 'pending'"
    )
    .all(normalizedEmail) as Array<{ id: string; workspace_id: string; payload_json: string }>;

  if (pendingRows.length === 0) return;

  const nowIso = new Date().toISOString();
  const subRow = db
    .prepare("SELECT name FROM saas_subscribers WHERE LOWER(email) = LOWER(?) LIMIT 1")
    .get(normalizedEmail) as { name?: string } | undefined;

  const tx = db.transaction(() => {
    for (const row of pendingRows) {
      let invPayload: Record<string, unknown> = {};
      try {
        invPayload = row.payload_json ? JSON.parse(row.payload_json) : {};
      } catch {
        invPayload = {};
      }

      const acceptedPayload = {
        ...invPayload,
        status: "accepted",
        acceptedAt: nowIso,
      };

      db.prepare(
        "UPDATE team_invitations_v2 SET status = 'accepted', updated_at = ?, payload_json = ? WHERE id = ? AND workspace_id = ?"
      ).run(nowIso, JSON.stringify(acceptedPayload), row.id, row.workspace_id);

      const existingMember = db
        .prepare(
          "SELECT id FROM team_members_v2 WHERE workspace_id = ? AND LOWER(email) = LOWER(?) LIMIT 1"
        )
        .get(row.workspace_id, normalizedEmail) as { id: string } | undefined;

      if (!existingMember) {
        const memberId = `member-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        const memberPayload = {
          id: memberId,
          name:
            (subRow?.name && subRow.name.trim()) ||
            normalizedEmail.split("@")[0],
          email: normalizedEmail,
          role: invPayload.role === "admin" ? "admin" : "member",
          ownerId: row.workspace_id,
          assignedAccountId:
            typeof invPayload.assignedAccountId === "string" && invPayload.assignedAccountId.trim()
              ? invPayload.assignedAccountId.trim()
              : null,
          accountName: null,
          status: "active",
          joinedAt: nowIso,
        };

        db.prepare(
          "INSERT OR REPLACE INTO team_members_v2 (id, workspace_id, email, updated_at, payload_json) VALUES (?, ?, ?, ?, ?)"
        ).run(memberId, row.workspace_id, normalizedEmail, nowIso, JSON.stringify(memberPayload));
      }
    }
  });

  tx();
}
