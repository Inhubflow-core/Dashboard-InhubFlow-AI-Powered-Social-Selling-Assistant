import "server-only";
import type Database from "better-sqlite3";
import {
  canonicalLinkedInUrl,
  canonicalPersonKey,
  normalizeAccountId,
  normalizeProductKey,
} from "./keys";

export { canonicalLinkedInUrl, canonicalPersonKey, normalizeProductKey };

export const PROSPECT_COOLDOWN_DAYS = 30;
export const DEFAULT_PRODUCT_NAME = "Oferta Principal";

export type ProspectStatus =
  | "available"
  | "in_campaign"
  | "in_pipeline"
  | "customer"
  | "cooldown"
  | "do_not_contact";

export interface ProspectRecord {
  workspace_id: string;
  person_key: string;
  full_name: string | null;
  linkedin_url: string | null;
  provider_id: string | null;
  owner_account_id: string | null;
  owner_user_id: string | null;
  status: ProspectStatus;
  active_campaign_id: string | null;
  active_product_key: string | null;
  last_touch_at: string | null;
  cooldown_until: string | null;
  updated_at: string;
}

export interface EligibilityResult {
  allowed: boolean;
  reason: string;
  label: string;
  record?: ProspectRecord;
}

const DAY_MS = 86_400_000;

/** Los miembros del equipo comparten la bóveda de su empresa (workspace padre). */
export function resolveRegistryWorkspaceId(db: Database.Database, workspaceId: string): string {
  try {
    const row = db
      .prepare("SELECT parent_workspace_id FROM saas_subscribers WHERE id = ?")
      .get(workspaceId) as { parent_workspace_id?: string | null } | undefined;
    const parent = row?.parent_workspace_id?.trim();
    return parent || workspaceId;
  } catch {
    return workspaceId;
  }
}

export function getProspectRecord(
  db: Database.Database,
  workspaceId: string,
  personKey: string
): ProspectRecord | undefined {
  return db
    .prepare("SELECT * FROM workspace_prospect_registry WHERE workspace_id = ? AND person_key = ?")
    .get(workspaceId, personKey) as ProspectRecord | undefined;
}

function hasProductHistory(
  db: Database.Database,
  workspaceId: string,
  personKey: string,
  productKey: string
): { campaign_id: string | null } | undefined {
  return db
    .prepare(
      "SELECT campaign_id FROM workspace_prospect_product_history WHERE workspace_id = ? AND person_key = ? AND product_key = ?"
    )
    .get(workspaceId, personKey, productKey) as { campaign_id: string | null } | undefined;
}

export function evaluateProspectEligibility(
  db: Database.Database,
  params: {
    workspaceId: string;
    personKey: string;
    accountId: string;
    campaignId: string;
    productKey: string;
    now?: Date;
  }
): EligibilityResult {
  const { workspaceId, personKey, accountId, campaignId, productKey } = params;
  const now = params.now || new Date();
  const record = getProspectRecord(db, workspaceId, personKey);
  const history = hasProductHistory(db, workspaceId, personKey, productKey);

  const blocked = (reason: string, label: string): EligibilityResult => ({
    allowed: false,
    reason,
    label,
    record,
  });

  if (!record || record.status === "available") {
    if (history && history.campaign_id && history.campaign_id !== campaignId) {
      return blocked("same_product_already_offered", "Mismo producto ya ofrecido");
    }
    return { allowed: true, reason: "ok", label: "Disponible", record };
  }

  switch (record.status) {
    case "do_not_contact":
      return blocked("do_not_contact", "No Contactar");
    case "customer":
      return blocked("customer", "Protegido · Cliente");
    case "in_pipeline":
      return blocked("in_pipeline", "Protegido · En Kanban");
    case "in_campaign": {
      const sameOwner =
        normalizeAccountId(record.owner_account_id) === normalizeAccountId(accountId);
      if (sameOwner && record.active_campaign_id === campaignId) {
        return { allowed: true, reason: "ok", label: "En campaña", record };
      }
      if (!sameOwner) return blocked("other_slot", "En campaña con otro slot");
      return blocked("other_campaign", "Ya está en otra campaña");
    }
    case "cooldown": {
      if (history) return blocked("same_product_already_offered", "Mismo producto ya ofrecido");
      const until = record.cooldown_until ? new Date(record.cooldown_until).getTime() : 0;
      if (until > now.getTime()) {
        const days = Math.max(1, Math.ceil((until - now.getTime()) / DAY_MS));
        return blocked("cooldown", `Enfriamiento (${days}d)`);
      }
      return { allowed: true, reason: "ok", label: "Disponible", record };
    }
    default:
      return { allowed: true, reason: "ok", label: "Disponible", record };
  }
}

export function claimProspectForCampaign(
  db: Database.Database,
  params: {
    workspaceId: string;
    personKey: string;
    fullName?: string | null;
    linkedinUrl?: string | null;
    providerId?: string | null;
    accountId: string;
    userId?: string | null;
    campaignId: string;
    productKey: string;
  }
): EligibilityResult {
  const tx = db.transaction((): EligibilityResult => {
    const result = evaluateProspectEligibility(db, params);
    if (!result.allowed) return result;

    const nowIso = new Date().toISOString();
    db.prepare(
      `INSERT INTO workspace_prospect_registry (
         workspace_id, person_key, full_name, linkedin_url, provider_id, owner_account_id, owner_user_id,
         status, active_campaign_id, active_product_key, last_touch_at, cooldown_until, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, 'in_campaign', ?, ?, ?, NULL, ?)
       ON CONFLICT(workspace_id, person_key) DO UPDATE SET
         full_name = COALESCE(excluded.full_name, workspace_prospect_registry.full_name),
         linkedin_url = COALESCE(excluded.linkedin_url, workspace_prospect_registry.linkedin_url),
         provider_id = COALESCE(excluded.provider_id, workspace_prospect_registry.provider_id),
         owner_account_id = excluded.owner_account_id,
         owner_user_id = COALESCE(excluded.owner_user_id, workspace_prospect_registry.owner_user_id),
         status = 'in_campaign',
         active_campaign_id = excluded.active_campaign_id,
         active_product_key = excluded.active_product_key,
         last_touch_at = excluded.last_touch_at,
         cooldown_until = NULL,
         updated_at = excluded.updated_at`
    ).run(
      params.workspaceId,
      params.personKey,
      params.fullName || null,
      canonicalLinkedInUrl(params.linkedinUrl),
      params.providerId || null,
      normalizeAccountId(params.accountId),
      params.userId || null,
      params.campaignId,
      params.productKey,
      nowIso,
      nowIso
    );

    db.prepare(
      `INSERT INTO workspace_prospect_product_history (
         workspace_id, person_key, product_key, campaign_id, owner_account_id, first_contact_at, last_contact_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(workspace_id, person_key, product_key) DO UPDATE SET
         last_contact_at = excluded.last_contact_at`
    ).run(
      params.workspaceId,
      params.personKey,
      params.productKey,
      params.campaignId,
      normalizeAccountId(params.accountId),
      nowIso,
      nowIso
    );

    return { allowed: true, reason: "ok", label: "En campaña" };
  });
  return tx();
}

export function acquireStepLock(
  db: Database.Database,
  params: {
    workspaceId: string;
    personKey: string;
    campaignId: string;
    stepId: string;
    accountId?: string | null;
  }
): boolean {
  const res = db
    .prepare(
      `INSERT OR IGNORE INTO prospect_step_locks (
         workspace_id, person_key, campaign_id, step_id, account_id, locked_at
       ) VALUES (?, ?, ?, ?, ?, ?)`
    )
    .run(
      params.workspaceId,
      params.personKey,
      params.campaignId,
      params.stepId,
      params.accountId ? normalizeAccountId(params.accountId) : null,
      new Date().toISOString()
    );
  return res.changes === 1;
}

export function releaseStepLock(
  db: Database.Database,
  params: { workspaceId: string; personKey: string; campaignId: string; stepId: string }
): void {
  db.prepare(
    "DELETE FROM prospect_step_locks WHERE workspace_id = ? AND person_key = ? AND campaign_id = ? AND step_id = ?"
  ).run(params.workspaceId, params.personKey, params.campaignId, params.stepId);
}

export function hasAnyStepLock(
  db: Database.Database,
  workspaceId: string,
  personKey: string,
  campaignId: string
): boolean {
  const row = db
    .prepare(
      "SELECT 1 AS x FROM prospect_step_locks WHERE workspace_id = ? AND person_key = ? AND campaign_id = ? LIMIT 1"
    )
    .get(workspaceId, personKey, campaignId);
  return Boolean(row);
}

export function touchProspect(db: Database.Database, workspaceId: string, personKey: string): void {
  const nowIso = new Date().toISOString();
  db.prepare(
    "UPDATE workspace_prospect_registry SET last_touch_at = ?, updated_at = ? WHERE workspace_id = ? AND person_key = ?"
  ).run(nowIso, nowIso, workspaceId, personKey);
}

export function markSequenceFinished(
  db: Database.Database,
  workspaceId: string,
  personKey: string
): void {
  const now = new Date();
  const until = new Date(now.getTime() + PROSPECT_COOLDOWN_DAYS * DAY_MS).toISOString();
  db.prepare(
    `UPDATE workspace_prospect_registry
     SET status = 'cooldown', cooldown_until = ?, active_campaign_id = NULL, last_touch_at = ?, updated_at = ?
     WHERE workspace_id = ? AND person_key = ? AND status = 'in_campaign'`
  ).run(until, now.toISOString(), now.toISOString(), workspaceId, personKey);
}

export function markProspectStatus(
  db: Database.Database,
  workspaceId: string,
  params: {
    personKey: string;
    fullName?: string | null;
    linkedinUrl?: string | null;
    providerId?: string | null;
    status: ProspectStatus;
  }
): void {
  const existing = getProspectRecord(db, workspaceId, params.personKey);
  if (existing) {
    // Nunca degradar estados terminales/protegidos
    if (
      (existing.status === "customer" || existing.status === "do_not_contact") &&
      (params.status === "in_pipeline" || params.status === "cooldown")
    ) {
      return;
    }
    if (existing.status === params.status && params.status !== "cooldown") return;
  }

  const nowIso = new Date().toISOString();
  const cooldownUntil =
    params.status === "cooldown"
      ? new Date(Date.now() + PROSPECT_COOLDOWN_DAYS * DAY_MS).toISOString()
      : null;

  db.prepare(
    `INSERT INTO workspace_prospect_registry (
       workspace_id, person_key, full_name, linkedin_url, provider_id, status,
       cooldown_until, last_touch_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(workspace_id, person_key) DO UPDATE SET
       full_name = COALESCE(excluded.full_name, workspace_prospect_registry.full_name),
       linkedin_url = COALESCE(excluded.linkedin_url, workspace_prospect_registry.linkedin_url),
       provider_id = COALESCE(excluded.provider_id, workspace_prospect_registry.provider_id),
       status = excluded.status,
       active_campaign_id = CASE WHEN excluded.status = 'in_campaign' THEN workspace_prospect_registry.active_campaign_id ELSE NULL END,
       cooldown_until = excluded.cooldown_until,
       last_touch_at = excluded.last_touch_at,
       updated_at = excluded.updated_at`
  ).run(
    workspaceId,
    params.personKey,
    params.fullName || null,
    canonicalLinkedInUrl(params.linkedinUrl),
    params.providerId || null,
    params.status,
    cooldownUntil,
    nowIso,
    nowIso
  );
}

export function clearDoNotContact(
  db: Database.Database,
  workspaceId: string,
  personKey: string
): void {
  db.prepare(
    `UPDATE workspace_prospect_registry
     SET status = 'available', cooldown_until = NULL, active_campaign_id = NULL, updated_at = ?
     WHERE workspace_id = ? AND person_key = ? AND status = 'do_not_contact'`
  ).run(new Date().toISOString(), workspaceId, personKey);
}

function listProtectedRows(
  db: Database.Database,
  workspaceId: string,
  now: Date
): Array<{ person_key: string; linkedin_url: string | null; provider_id: string | null }> {
  return db
    .prepare(
      `SELECT person_key, linkedin_url, provider_id FROM workspace_prospect_registry
       WHERE workspace_id = ? AND (
         status IN ('in_campaign', 'in_pipeline', 'customer', 'do_not_contact')
         OR (status = 'cooldown' AND cooldown_until IS NOT NULL AND cooldown_until > ?)
       )`
    )
    .all(workspaceId, now.toISOString()) as Array<{
    person_key: string;
    linkedin_url: string | null;
    provider_id: string | null;
  }>;
}

export function getProtectedUrlSet(
  db: Database.Database,
  workspaceId: string,
  now: Date = new Date()
): Set<string> {
  const set = new Set<string>();
  for (const row of listProtectedRows(db, workspaceId, now)) {
    const url = canonicalLinkedInUrl(row.linkedin_url);
    if (url) set.add(url);
    else if (row.person_key.startsWith("li:")) {
      set.add(`https://www.linkedin.com/in/${row.person_key.slice(3)}`);
    }
  }
  return set;
}

export function filterProtectedProspects<T extends { linkedinUrl?: string; providerId?: string }>(
  db: Database.Database,
  workspaceId: string,
  items: T[]
): { kept: T[]; skipped: number } {
  const keys = new Set(listProtectedRows(db, workspaceId, new Date()).map((r) => r.person_key));
  if (keys.size === 0) return { kept: items, skipped: 0 };
  const kept: T[] = [];
  let skipped = 0;
  for (const item of items) {
    const byUrl = canonicalPersonKey(item.linkedinUrl, null, null);
    const byPid = item.providerId ? canonicalPersonKey(null, item.providerId, null) : null;
    if ((byUrl && keys.has(byUrl)) || (byPid && keys.has(byPid))) {
      skipped += 1;
    } else {
      kept.push(item);
    }
  }
  return { kept, skipped };
}

export function syncRegistryFromLead(
  db: Database.Database,
  workspaceId: string,
  lead: {
    id?: string;
    fullName?: string;
    linkedinUrl?: string;
    stage?: string;
    sequenceStatus?: string;
    hasReplied?: boolean;
    doNotContact?: boolean;
    providerId?: string;
  }
): void {
  const personKey = canonicalPersonKey(lead.linkedinUrl, lead.providerId, lead.id);
  if (!personKey) return;
  let status: ProspectStatus | null = null;
  if (lead.doNotContact === true) status = "do_not_contact";
  else if (lead.stage === "closed_won") status = "customer";
  else if (lead.stage === "closed_lost") status = "cooldown";
  else if (
    lead.stage === "active_conversation" ||
    lead.stage === "meeting_scheduled" ||
    lead.stage === "proposal_presented" ||
    lead.sequenceStatus === "replied" ||
    lead.hasReplied === true
  ) {
    status = "in_pipeline";
  }
  if (!status) return;
  markProspectStatus(db, workspaceId, {
    personKey,
    fullName: lead.fullName,
    linkedinUrl: lead.linkedinUrl,
    providerId: lead.providerId,
    status,
  });
}

export function syncRegistryFromPipelineStage(
  db: Database.Database,
  workspaceId: string,
  params: {
    linkedinUrl?: string | null;
    providerId?: string | null;
    fullName?: string | null;
    leadId?: string | null;
    stageId: string;
  }
): void {
  const personKey = canonicalPersonKey(params.linkedinUrl, params.providerId, params.leadId);
  if (!personKey) return;
  let status: ProspectStatus | null = null;
  if (
    params.stageId === "interested" ||
    params.stageId === "meeting_scheduled" ||
    params.stageId === "proposal_sent"
  ) {
    status = "in_pipeline";
  } else if (params.stageId === "closed_won") status = "customer";
  else if (params.stageId === "closed_lost") status = "cooldown";
  if (!status) return;
  markProspectStatus(db, workspaceId, {
    personKey,
    fullName: params.fullName,
    linkedinUrl: params.linkedinUrl,
    providerId: params.providerId,
    status,
  });
}
