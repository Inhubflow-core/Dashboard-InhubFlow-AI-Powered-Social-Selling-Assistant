import "server-only";
import { getSocialSellingDb } from "@/lib/persistence/db";
import { getWorkspaceValueProposition } from "@/lib/ai/workspace-value-prop";
import { unipile } from "@/lib/unipile/client";
import type { LinearSequenceCampaign } from "./types";
import {
  acquireStepLock,
  canonicalPersonKey,
  claimProspectForCampaign,
  evaluateProspectEligibility,
  getProspectRecord,
  markProspectStatus,
  markSequenceFinished,
  normalizeProductKey,
  releaseStepLock,
  resolveRegistryWorkspaceId,
  touchProspect,
} from "@/lib/prospects/registry";
import { createNotification } from "@/lib/notifications/service";
import {
  executeLinearSequenceStepForLead,
  getAccountDailyPacing,
  hydrateAccountDailyPacing,
  type CampaignExecutionLog,
  type LeadCampaignState,
} from "./runner";

export interface LinearCampaignsCronResult {
  ok: boolean;
  skippedBecauseBusy?: boolean;
  skippedSandboxOrUnconfigured?: boolean;
  workspacesProcessed: number;
  executedSteps: number;
  completedLeads: number;
  withdrawnInvitations?: number;
  errors: Array<{ workspaceId: string; leadId: string; error: string }>;
}

const DEFAULT_MAX_INVITE_AGE_DAYS = 14;
const MAX_WITHDRAWS_PER_ACCOUNT_PER_TICK = 5;

/**
 * Retira automáticamente invitaciones de conexión enviadas hace más de `maxAgeDays` días
 * para mantener saludable el índice de invitaciones pendientes de la cuenta de LinkedIn.
 */
export async function withdrawStaleInvitationsForWorkspace(
  workspaceId: string,
  healthyAccounts: Array<{ remoteId: string; meta: Record<string, any> }>,
  maxAgeDays: number = DEFAULT_MAX_INVITE_AGE_DAYS
): Promise<{ withdrawn: number; checked: number; errors: string[] }> {
  const db = getSocialSellingDb();
  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  const cutoffMs = maxAgeDays * 86_400_000;
  let withdrawn = 0;
  let checked = 0;
  const errors: string[] = [];

  for (const acc of healthyAccounts) {
    if (acc.meta?.auto_withdraw_invitations === false) continue;
    try {
      const sent = await unipile.listSentInvitations(acc.remoteId, 50);
      const items = sent.items || [];
      checked += items.length;
      let accWithdrawn = 0;

      for (const inv of items) {
        if (accWithdrawn >= MAX_WITHDRAWS_PER_ACCOUNT_PER_TICK) break;
        if (!inv?.id) continue;
        const rawDate = inv.parsed_datetime || inv.date;
        if (!rawDate) continue;
        const sentMs = Date.parse(rawDate);
        if (!Number.isFinite(sentMs) || now - sentMs <= cutoffMs) continue;

        try {
          if (accWithdrawn > 0) {
            await new Promise((r) => setTimeout(r, 300));
          }
          await unipile.cancelInvitation(inv.id, acc.remoteId);
          accWithdrawn++;
          withdrawn++;

          // Actualizar lead si coincide por invitationId o providerId
          const leadRows = db
            .prepare("SELECT id, metadata_json FROM crm_leads_360 WHERE workspace_id = ?")
            .all(workspaceId) as Array<{ id: string; metadata_json: string }>;
          for (const row of leadRows) {
            let meta: Record<string, any> = {};
            try {
              meta = row.metadata_json ? JSON.parse(row.metadata_json) : {};
            } catch {
              continue;
            }
            const matchByInv = meta.invitationId && meta.invitationId === inv.id;
            const matchByProvider =
              inv.invited_user_id && meta.providerId && meta.providerId === inv.invited_user_id;
            if (matchByInv || matchByProvider) {
              meta.invitationWithdrawnAt = nowIso;
              const timeline = Array.isArray(meta.timeline) ? meta.timeline : [];
              timeline.unshift({
                id: `tl-withdraw-${Date.now()}`,
                timestamp: nowIso,
                title: `Invitación retirada (>${maxAgeDays} días sin respuesta)`,
                detail: "Retirada automáticamente para proteger la reputación de tu cuenta de LinkedIn.",
                type: "crm",
              });
              meta.timeline = timeline;
              db.prepare(
                "UPDATE crm_leads_360 SET metadata_json = ?, updated_at = ? WHERE id = ? AND workspace_id = ?"
              ).run(JSON.stringify(meta), nowIso, row.id, workspaceId);
              break;
            }
          }
        } catch (cancelErr) {
          errors.push(
            `${acc.remoteId}/${inv.id}: ${cancelErr instanceof Error ? cancelErr.message : String(cancelErr)}`
          );
        }
      }

      if (accWithdrawn > 0) {
        try {
          createNotification(db, {
            workspaceId,
            targetAccountId: acc.remoteId,
            category: "shield_alert",
            severity: "info",
            title: "Higiene automática de invitaciones",
            message: `Se retiraron ${accWithdrawn} invitacion(es) pendiente(s) con más de ${maxAgeDays} días.`,
            actionUrl: "/campaigns",
            entityKey: `withdraw:${acc.remoteId}:${nowIso.slice(0, 10)}`,
          });
        } catch {}
      }
    } catch (listErr) {
      errors.push(
        `${acc.remoteId}: ${listErr instanceof Error ? listErr.message : String(listErr)}`
      );
    }
  }

  return { withdrawn, checked, errors };
}

const globalCampaignCron = globalThis as typeof globalThis & {
  __inhubCampaignCronRunning?: boolean;
};

const MAX_STEPS_PER_ACCOUNT_PER_TICK = 3;
const MAX_TOTAL_STEPS_PER_TICK = 12;

function isUnipileAccHealthy(acc: any): boolean {
  if (!acc) return false;
  const st = String(acc.status || "").toUpperCase();
  if (st === "OK" || st === "CONNECTED") return true;
  return (
    Array.isArray(acc.sources) &&
    acc.sources.some((s: any) => {
      const sSt = String(s?.status || "").toUpperCase();
      return sSt === "OK" || sSt === "CONNECTED";
    })
  );
}

function cleanRemoteAccountId(id?: string | null): string {
  return (id || "").replace(/^acc-li-/, "").trim();
}

function isWithinAccountWorkingSchedule(accMeta: Record<string, any>): boolean {
  const startHour =
    typeof accMeta.active_hours_start === "number" ? accMeta.active_hours_start : 8;
  const endHour =
    typeof accMeta.active_hours_end === "number" ? accMeta.active_hours_end : 20;
  const timeZone =
    typeof accMeta.timezone === "string" && accMeta.timezone.trim()
      ? accMeta.timezone.trim()
      : "America/Sao_Paulo";
  const workingDaysRaw =
    typeof accMeta.working_days === "string" ? accMeta.working_days : "1,2,3,4,5";
  const allowedDays = new Set(
    workingDaysRaw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
  );

  try {
    const now = new Date();
    const hourStr = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hour: "numeric",
      hour12: false,
    }).format(now);
    const currentHour = Number(hourStr) % 24;
    if (currentHour < startHour || currentHour >= endHour) {
      return false;
    }

    const weekdayShort = new Intl.DateTimeFormat("en-US", {
      timeZone,
      weekday: "short",
    }).format(now);
    const dayNumMap: Record<string, string> = {
      Sun: "0",
      Mon: "1",
      Tue: "2",
      Wed: "3",
      Thu: "4",
      Fri: "5",
      Sat: "6",
    };
    const dayCode = dayNumMap[weekdayShort];
    if (dayCode && allowedDays.size > 0 && !allowedDays.has(dayCode)) {
      return false;
    }
    return true;
  } catch {
    const h = new Date().getHours();
    return h >= startHour && h < endHour;
  }
}

function getHealthyWorkspaceAccounts(
  workspaceId: string,
  liveByRemoteId: Map<string, any>
): Array<{ remoteId: string; meta: Record<string, any> }> {
  const db = getSocialSellingDb();
  const rows = db
    .prepare(
      "SELECT id, unipile_account_id, status, payload_json FROM linkedin_accounts_v2 WHERE workspace_id = ? ORDER BY updated_at DESC"
    )
    .all(workspaceId) as Array<{
    id: string;
    unipile_account_id: string | null;
    status: string;
    payload_json: string;
  }>;

  const healthy: Array<{ remoteId: string; meta: Record<string, any> }> = [];
  const seen = new Set<string>();
  for (const row of rows) {
    const remoteId = cleanRemoteAccountId(row.unipile_account_id || row.id);
    if (!remoteId || seen.has(remoteId)) continue;
    const liveAcc = liveByRemoteId.get(remoteId);
    if (!liveAcc || !isUnipileAccHealthy(liveAcc)) continue;

    let meta: Record<string, any> = {};
    try {
      meta = row.payload_json ? JSON.parse(row.payload_json) : {};
    } catch {
      meta = {};
    }
    seen.add(remoteId);
    healthy.push({ remoteId, meta });
  }

  return healthy;
}

function resolveWorkspaceAccountForCampaign(
  workspaceId: string,
  liveByRemoteId: Map<string, any>
): { remoteId: string; meta: Record<string, any> } | null {
  return getHealthyWorkspaceAccounts(workspaceId, liveByRemoteId)[0] || null;
}

function persistLogAndPacing(
  workspaceId: string,
  accountId: string,
  log: CampaignExecutionLog
) {
  const db = getSocialSellingDb();
  const today = new Date().toISOString().slice(0, 10);
  const pacing = getAccountDailyPacing(accountId);

  db.prepare(`
    INSERT OR REPLACE INTO campaign_daily_pacing_v2 (
      account_id, action_date, invitations_sent, dms_sent, profiles_visited
    ) VALUES (?, ?, ?, ?, ?)
  `).run(
    accountId,
    today,
    pacing.invitationsSent,
    pacing.dmsSent,
    pacing.profilesVisited
  );

  db.prepare(`
    INSERT OR REPLACE INTO campaign_execution_logs_v2 (
      id, workspace_id, campaign_id, lead_id, lead_name, node_id, node_label, node_type, timestamp, status, message, details_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    log.id,
    workspaceId,
    log.campaignId,
    log.leadId,
    log.leadName,
    log.nodeId,
    log.nodeLabel,
    log.nodeType,
    log.timestamp,
    log.status,
    log.message,
    JSON.stringify(log.details || {})
  );
}

/**
 * Ejecuta automáticamente un ciclo seguro de pasos vencidos en campañas lineales activas
 * leyendo leads y secuencias directamente desde SQLite sin depender del navegador.
 */
export async function executeLinearCampaignsCronTick(
  scopedWorkspaceId?: string
): Promise<LinearCampaignsCronResult> {
  if (globalCampaignCron.__inhubCampaignCronRunning) {
    return {
      ok: true,
      skippedBecauseBusy: true,
      workspacesProcessed: 0,
      executedSteps: 0,
      completedLeads: 0,
      errors: [],
    };
  }

  if (!unipile.isConfigured() || unipile.isSandboxMode()) {
    return {
      ok: true,
      skippedSandboxOrUnconfigured: true,
      workspacesProcessed: 0,
      executedSteps: 0,
      completedLeads: 0,
      errors: [],
    };
  }

  globalCampaignCron.__inhubCampaignCronRunning = true;
  try {
    const db = getSocialSellingDb();
    const now = Date.now();
    const nowIso = new Date(now).toISOString();
    const today = nowIso.slice(0, 10);

    const campaignRows = scopedWorkspaceId
      ? (db
          .prepare(
            "SELECT id, workspace_id, name, code, status, metadata_json FROM linear_campaigns WHERE workspace_id = ? AND status = 'active'"
          )
          .all(scopedWorkspaceId) as Array<{
          id: string;
          workspace_id: string;
          name: string;
          code: string;
          status: string;
          metadata_json: string;
        }>)
      : (db
          .prepare(
            "SELECT id, workspace_id, name, code, status, metadata_json FROM linear_campaigns WHERE status = 'active'"
          )
          .all() as Array<{
          id: string;
          workspace_id: string;
          name: string;
          code: string;
          status: string;
          metadata_json: string;
        }>);

    if (campaignRows.length === 0) {
      return {
        ok: true,
        workspacesProcessed: 0,
        executedSteps: 0,
        completedLeads: 0,
        errors: [],
      };
    }

    const liveByRemoteId = new Map<string, any>();
    try {
      const res = await unipile.listAccounts();
      for (const acc of res.items || []) {
        if (acc?.id) {
          liveByRemoteId.set(cleanRemoteAccountId(acc.id), acc);
        }
      }
    } catch (err) {
      console.warn("[Campaign Cron] Error listando cuentas en Unipile:", err);
      return {
        ok: false,
        workspacesProcessed: 0,
        executedSteps: 0,
        completedLeads: 0,
        errors: [
          {
            workspaceId: scopedWorkspaceId || "all",
            leadId: "-",
            error: err instanceof Error ? err.message : "Error consultando Unipile",
          },
        ],
      };
    }

    const campaignsByWs = new Map<string, LinearSequenceCampaign[]>();
    for (const row of campaignRows) {
      let parsed: Partial<LinearSequenceCampaign> = {};
      try {
        parsed = row.metadata_json ? JSON.parse(row.metadata_json) : {};
      } catch {
        parsed = {};
      }
      if (!Array.isArray(parsed.steps) || parsed.steps.length === 0) continue;

      const campaign: LinearSequenceCampaign = {
        ...(parsed as LinearSequenceCampaign),
        id: row.id,
        name: parsed.name || row.name,
        code: (parsed.code || row.code) as LinearSequenceCampaign["code"],
        status: "active",
      };

      const ws = row.workspace_id || "default";
      const list = campaignsByWs.get(ws) || [];
      list.push(campaign);
      campaignsByWs.set(ws, list);
    }

    const accountStepsUsed = new Map<string, number>();
    let totalExecuted = 0;
    let totalCompleted = 0;
    let totalWithdrawn = 0;
    const errors: Array<{ workspaceId: string; leadId: string; error: string }> = [];

    for (const [ws, campaigns] of campaignsByWs.entries()) {
      if (totalExecuted >= MAX_TOTAL_STEPS_PER_TICK) break;

      if (ws !== "default") {
        const subRow = db
          .prepare("SELECT subscription_status FROM saas_subscribers WHERE id = ?")
          .get(ws) as { subscription_status?: string } | undefined;
        if (subRow?.subscription_status === "canceled") continue;
      }

      const registryWs = resolveRegistryWorkspaceId(db, ws);
      const healthyAccounts = getHealthyWorkspaceAccounts(ws, liveByRemoteId);
      if (healthyAccounts.length === 0) continue;

      // Higiene automática: retirar invitaciones pendientes >14 días (no bloqueante)
      try {
        const withdrawRes = await withdrawStaleInvitationsForWorkspace(
          ws,
          healthyAccounts,
          DEFAULT_MAX_INVITE_AGE_DAYS
        );
        totalWithdrawn += withdrawRes.withdrawn;
      } catch {}
      const healthyById = new Map(healthyAccounts.map((a) => [a.remoteId, a]));
      const defaultAccInfo = resolveWorkspaceAccountForCampaign(ws, liveByRemoteId) || healthyAccounts[0];
      const hydratedAccounts = new Set<string>();
      const valuePropCache = new Map<string, ReturnType<typeof getWorkspaceValueProposition>>();
      const getScopedValueProp = (accountId: string, campaignId: string) => {
        const cacheKey = `${campaignId}:${accountId}`;
        let cached = valuePropCache.get(cacheKey);
        if (!cached) {
          cached = getWorkspaceValueProposition(db, ws, { accountId, campaignId });
          valuePropCache.set(cacheKey, cached);
        }
        return cached;
      };

      const listRows = db
        .prepare("SELECT id, assigned_campaign, signal_level FROM crm_lead_lists WHERE workspace_id = ?")
        .all(ws) as Array<{ id: string; assigned_campaign: string | null; signal_level: string }>;

      const leadRows = db
        .prepare(
          "SELECT * FROM crm_leads_360 WHERE workspace_id = ? AND sequence_status = 'in_progress' ORDER BY updated_at ASC LIMIT 40"
        )
        .all(ws) as Array<{
        id: string;
        list_id: string | null;
        full_name: string;
        linkedin_url: string | null;
        stage: string;
        sequence_status: string;
        language: string | null;
        metadata_json: string;
      }>;

      for (const leadRow of leadRows) {
        if (totalExecuted >= MAX_TOTAL_STEPS_PER_TICK) break;

        let leadMeta: Record<string, any> = {};
        try {
          leadMeta = leadRow.metadata_json ? JSON.parse(leadRow.metadata_json) : {};
        } catch {
          leadMeta = {};
        }

        const personKey = canonicalPersonKey(leadRow.linkedin_url, leadMeta.providerId, leadRow.id);

        if (leadMeta.hasReplied || leadRow.stage === "active_conversation") {
          if (personKey) {
            markProspectStatus(db, registryWs, {
              personKey,
              fullName: leadRow.full_name,
              linkedinUrl: leadRow.linkedin_url,
              providerId: leadMeta.providerId,
              status: "in_pipeline",
            });
          }
          continue;
        }

        // Selección multi-slot respetando el dueño del registro (1 persona = 1 solo slot)
        const existingRecord = personKey ? getProspectRecord(db, registryWs, personKey) : undefined;
        let accInfo = defaultAccInfo;
        if (existingRecord?.owner_account_id) {
          const ownerClean = cleanRemoteAccountId(existingRecord.owner_account_id);
          const ownerHealthy = healthyById.get(ownerClean);
          if (!ownerHealthy) {
            // El slot dueño no está sano: nunca derivar a otro slot
            continue;
          }
          accInfo = ownerHealthy;
        } else {
          const preferredRaw = leadMeta.accountId || leadMeta.assignedAccountId;
          const preferredClean = cleanRemoteAccountId(preferredRaw);
          if (preferredClean && healthyById.has(preferredClean)) {
            accInfo = healthyById.get(preferredClean)!;
          }
        }

        const usedForAcc = accountStepsUsed.get(accInfo.remoteId) || 0;
        if (usedForAcc >= MAX_STEPS_PER_ACCOUNT_PER_TICK) continue;

        if (!hydratedAccounts.has(accInfo.remoteId)) {
          hydratedAccounts.add(accInfo.remoteId);
          const pacingRow = db
            .prepare(
              "SELECT invitations_sent, dms_sent, profiles_visited FROM campaign_daily_pacing_v2 WHERE account_id = ? AND action_date = ?"
            )
            .get(accInfo.remoteId, today) as
            | { invitations_sent: number; dms_sent: number; profiles_visited: number }
            | undefined;
          if (pacingRow) {
            hydrateAccountDailyPacing(accInfo.remoteId, {
              invitationsSent: pacingRow.invitations_sent,
              dmsSent: pacingRow.dms_sent,
              profilesVisited: pacingRow.profiles_visited,
            });
          }
        }

        // Emparejar campaña activa de este workspace
        const parentList = listRows.find((l) => l.id === leadRow.list_id);
        const matchedCampaign =
          campaigns.find((c) => c.targetListId && c.targetListId === leadRow.list_id) ||
          campaigns.find(
            (c) =>
              (parentList?.assigned_campaign &&
                (parentList.assigned_campaign === c.id || parentList.assigned_campaign === c.name)) ||
              (leadMeta.activeCampaignName && leadMeta.activeCampaignName === c.name)
          ) ||
          campaigns.find((c) =>
            leadMeta.signalLevel === "level_1" ? c.code === "02_lead_magnet" : c.code === "01_lists"
          ) ||
          campaigns[0];

        if (!matchedCampaign) continue;
        if (matchedCampaign.workingHoursOnly && !isWithinAccountWorkingSchedule(accInfo.meta)) {
          continue;
        }

        const currentStepIndex = Math.max(0, Number(leadMeta.currentStepIndex || 0));
        if (currentStepIndex >= matchedCampaign.steps.length) {
          db.prepare(
            "UPDATE crm_leads_360 SET sequence_status = 'completed', updated_at = ? WHERE id = ? AND workspace_id = ?"
          ).run(nowIso, leadRow.id, ws);
          totalCompleted++;
          continue;
        }

        const nextStepAtStr = leadMeta.nextStepAtIso || leadMeta.nextStepAt;
        if (nextStepAtStr && currentStepIndex > 0) {
          const dueAt = new Date(nextStepAtStr).getTime();
          if (Number.isFinite(dueAt) && dueAt > now) {
            continue;
          }
        }

        const currentStep = matchedCampaign.steps[currentStepIndex];
        const productKey = normalizeProductKey(matchedCampaign.productName);
        const stepLockId = currentStep?.id || `step-${currentStepIndex}`;

        if (personKey) {
          const eligibility =
            currentStepIndex === 0
              ? claimProspectForCampaign(db, {
                  workspaceId: registryWs,
                  personKey,
                  fullName: leadRow.full_name,
                  linkedinUrl: leadRow.linkedin_url,
                  providerId: leadMeta.providerId,
                  accountId: accInfo.remoteId,
                  userId: leadMeta.ownerUserId || null,
                  campaignId: matchedCampaign.id,
                  productKey,
                })
              : evaluateProspectEligibility(db, {
                  workspaceId: registryWs,
                  personKey,
                  accountId: accInfo.remoteId,
                  campaignId: matchedCampaign.id,
                  productKey,
                });

          if (!eligibility.allowed) {
            const timeline = Array.isArray(leadMeta.timeline) ? leadMeta.timeline : [];
            timeline.unshift({
              id: `tl-shield-${Date.now()}`,
              timestamp: nowIso,
              title: "Bloqueado por Escudo Anti-Colisión",
              detail: `Bloqueado por Escudo Anti-Colisión: ${eligibility.label}`,
              type: "crm",
            });
            leadMeta.sequenceStatus = "paused";
            leadMeta.collisionBlocked = {
              reason: eligibility.reason,
              label: eligibility.label,
              at: nowIso,
            };
            leadMeta.timeline = timeline;
            db.prepare(
              "UPDATE crm_leads_360 SET sequence_status = 'paused', updated_at = ?, metadata_json = ? WHERE id = ? AND workspace_id = ?"
            ).run(nowIso, JSON.stringify(leadMeta), leadRow.id, ws);
            try {
              createNotification(db, {
                workspaceId: ws,
                targetAccountId: accInfo.remoteId,
                category: "shield_alert",
                severity: "info",
                title: "Escudo Anti-Colisión activado",
                message: `${leadRow.full_name} pausado (${eligibility.label}).`,
                actionUrl: "/campaigns",
                entityKey: `shield:${leadRow.id}:${eligibility.reason}`,
              });
            } catch {}
            continue;
          }

          const locked = acquireStepLock(db, {
            workspaceId: registryWs,
            personKey,
            campaignId: matchedCampaign.id,
            stepId: stepLockId,
            accountId: accInfo.remoteId,
          });
          if (!locked) {
            continue;
          }
        }

        const leadState: LeadCampaignState = {
          leadId: leadRow.id,
          leadName: leadRow.full_name,
          linkedinUrl: leadRow.linkedin_url || "",
          providerId: leadMeta.providerId,
          chatId: leadMeta.chatId,
          company: leadMeta.company,
          topic: leadMeta.signalSource,
          connectionDegree: leadMeta.hasAcceptedInvite ? "1st" : "2nd",
          hasAcceptedInvite: Boolean(leadMeta.hasAcceptedInvite),
          hasReplied: Boolean(leadMeta.hasReplied),
          currentNodeId: currentStep?.id || `step-${currentStepIndex + 1}`,
          state: "in_progress",
          history: Array.isArray(leadMeta.stepHistory) ? leadMeta.stepHistory : [],
          language: ((leadRow.language || leadMeta.language || "es") as "en" | "es" | "pt"),
          sourceAuthorName: leadMeta.sourceAuthorName,
          leadCommentText: leadMeta.leadCommentText,
          workspaceId: ws,
          sourcePostId: leadMeta.sourcePostId,
          sourceCommentId: leadMeta.sourceCommentId,
          ...(() => {
            const vp = getScopedValueProp(accInfo.remoteId, matchedCampaign.id);
            return {
              companyName: vp.companyName,
              valueProposition: vp.hasCustomValueProp ? vp.valueProposition : undefined,
            };
          })(),
        };

        try {
          const stepRes = await executeLinearSequenceStepForLead({
            campaign: matchedCampaign,
            stepIndex: currentStepIndex,
            leadState,
            accountId: accInfo.remoteId,
            dryRun: false,
          });

          persistLogAndPacing(ws, accInfo.remoteId, stepRes.log);

          if (!stepRes.success) {
            if (personKey) {
              releaseStepLock(db, {
                workspaceId: registryWs,
                personKey,
                campaignId: matchedCampaign.id,
                stepId: stepLockId,
              });
            }
            if (stepRes.log.status === "delayed" && stepRes.log.details?.waitingConnectionAcceptance) {
              const retryAt = new Date(Date.now() + 86_400_000).toISOString();
              leadMeta.nextStepAtIso = retryAt;
              leadMeta.nextStepAt = retryAt;
              db.prepare(
                "UPDATE crm_leads_360 SET metadata_json = ?, updated_at = ? WHERE id = ? AND workspace_id = ?"
              ).run(JSON.stringify(leadMeta), nowIso, leadRow.id, ws);
            }
            if (stepRes.log.status === "rate_limited") {
              accountStepsUsed.set(accInfo.remoteId, MAX_STEPS_PER_ACCOUNT_PER_TICK);
              try {
                createNotification(db, {
                  workspaceId: ws,
                  targetAccountId: accInfo.remoteId,
                  category: "shield_alert",
                  severity: "info",
                  title: "Límite diario seguro alcanzado",
                  message: "Tu cuenta alcanzó su tope seguro de acciones hoy y reanudará mañana.",
                  actionUrl: "/linkedin-accounts",
                  entityKey: `pacing:${accInfo.remoteId}:${today}`,
                });
              } catch {}
            }
            continue;
          }

          totalExecuted++;
          accountStepsUsed.set(accInfo.remoteId, usedForAcc + 1);

          const isDone = stepRes.isSequenceCompleted;
          if (personKey) {
            touchProspect(db, registryWs, personKey);
            if (isDone) {
              markSequenceFinished(db, registryWs, personKey);
            }
          }
          const nextStep = !isDone ? matchedCampaign.steps[stepRes.nextStepIndex] : undefined;
          const delayDays = Math.max(0, Number(nextStep?.delayDaysBefore || 0));
          // Mínimo 15 minutos entre pasos consecutivos del mismo lead para ritmo humano natural
          const nextDelayMs = delayDays > 0 ? delayDays * 86_400_000 : 15 * 60_000;
          const nextStepAtIso = isDone ? undefined : new Date(Date.now() + nextDelayMs).toISOString();

          const timeline = Array.isArray(leadMeta.timeline) ? leadMeta.timeline : [];
          timeline.unshift({
            id: `tl-${Date.now()}`,
            timestamp: nowIso,
            title: currentStep?.title || `Paso ${currentStepIndex + 1}`,
            detail: stepRes.log.message,
            type: "dm",
          });

          const nextStage =
            leadRow.stage === "lead_captured" ? "in_sequence" : leadRow.stage;

          leadMeta.currentStepIndex = isDone ? matchedCampaign.steps.length : stepRes.nextStepIndex;
          leadMeta.nextStepAtIso = nextStepAtIso;
          leadMeta.nextStepAt = nextStepAtIso;
          leadMeta.stepHistory = stepRes.newState.history;
          if (stepRes.newState.avatarUrl) {
            leadMeta.avatarUrl = stepRes.newState.avatarUrl;
          }
          if (stepRes.newState.providerId && !leadMeta.providerId) {
            leadMeta.providerId = stepRes.newState.providerId;
          }
          if (stepRes.log.details?.invitationId) {
            leadMeta.invitationId = String(stepRes.log.details.invitationId);
          }
          if (stepRes.log.details?.invitationSentAt) {
            leadMeta.invitationSentAt = String(stepRes.log.details.invitationSentAt);
          }
          leadMeta.sequenceStatus = isDone ? "completed" : "in_progress";
          leadMeta.stage = nextStage;
          leadMeta.lastActivityAt = nowIso;
          leadMeta.timeline = timeline;

          db.prepare(
            `UPDATE crm_leads_360
             SET stage = ?,
                 sequence_status = ?,
                 updated_at = ?,
                 metadata_json = ?
             WHERE id = ? AND workspace_id = ?`
          ).run(
            nextStage,
            isDone ? "completed" : "in_progress",
            nowIso,
            JSON.stringify(leadMeta),
            leadRow.id,
            ws
          );

          if (isDone) totalCompleted++;
        } catch (err) {
          if (personKey) {
            releaseStepLock(db, {
              workspaceId: registryWs,
              personKey,
              campaignId: matchedCampaign.id,
              stepId: stepLockId,
            });
          }
          errors.push({
            workspaceId: ws,
            leadId: leadRow.id,
            error: err instanceof Error ? err.message : String(err),
          });
        }
      }
    }

    return {
      ok: true,
      workspacesProcessed: campaignsByWs.size,
      executedSteps: totalExecuted,
      completedLeads: totalCompleted,
      withdrawnInvitations: totalWithdrawn,
      errors,
    };
  } finally {
    globalCampaignCron.__inhubCampaignCronRunning = false;
  }
}
