import { requireAuth, requireCronOrAuth } from "@/lib/auth/session";
import { NextRequest, NextResponse } from "next/server";
import {
  executeCampaignStepForLead,
  executeLinearSequenceStepForLead,
  executeAllLinearSequenceStepsForLead,
  getCampaignExecutionLogs,
  clearCampaignExecutionLogs,
  getAccountDailyPacing,
  hydrateAccountDailyPacing,
  type CampaignExecutionLog,
  type LeadCampaignState,
} from "@/lib/campaigns/runner";
import { getStoredWorkflow } from "@/lib/campaigns/store";
import type { LinearSequenceCampaign } from "@/lib/campaigns/types";
import { getSocialSellingDb } from "@/lib/persistence/db";
import { getWorkspaceValueProposition } from "@/lib/ai/workspace-value-prop";
import {
  extractUnipilePictureUrl,
  scheduleAvatarCaching,
} from "@/lib/leads/avatar-cache";
import { unipile } from "@/lib/unipile/client";
import { resolveWorkspaceUnipileAccountId } from "@/lib/unipile/workspace-account";
import {
  acquireStepLock,
  canonicalPersonKey,
  claimProspectForCampaign,
  evaluateProspectEligibility,
  hasAnyStepLock,
  markSequenceFinished,
  normalizeProductKey,
  releaseStepLock,
  resolveRegistryWorkspaceId,
  touchProspect,
} from "@/lib/prospects/registry";

function persistExecutionLogs(logs: CampaignExecutionLog[], workspaceId = "default") {
  if (!logs || logs.length === 0) return;
  try {
    const db = getSocialSellingDb();
    const stmt = db.prepare(`
      INSERT OR REPLACE INTO campaign_execution_logs_v2 (
        id, workspace_id, campaign_id, lead_id, lead_name, node_id, node_label, node_type, timestamp, status, message, details_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const tx = db.transaction((items: CampaignExecutionLog[]) => {
      for (const l of items) {
        stmt.run(
          l.id,
          workspaceId,
          l.campaignId,
          l.leadId,
          l.leadName,
          l.nodeId,
          l.nodeLabel,
          l.nodeType,
          l.timestamp,
          l.status,
          l.message,
          JSON.stringify(l.details || {})
        );
      }
    });
    tx(logs);
  } catch (err) {
    console.warn("[api/campaigns/run] Error persistiendo logs en SQLite:", err);
  }
}

function hydratePacingFromDb(accountId: string) {
  try {
    const db = getSocialSellingDb();
    const today = new Date().toISOString().slice(0, 10);
    const row = db
      .prepare(
        "SELECT invitations_sent, dms_sent, profiles_visited FROM campaign_daily_pacing_v2 WHERE account_id = ? AND action_date = ?"
      )
      .get(accountId, today) as
      | { invitations_sent: number; dms_sent: number; profiles_visited: number }
      | undefined;

    if (row) {
      hydrateAccountDailyPacing(accountId, {
        invitationsSent: row.invitations_sent,
        dmsSent: row.dms_sent,
        profilesVisited: row.profiles_visited,
      });
    }
  } catch (err) {
    console.warn("[api/campaigns/run] Error hidratando pacing desde SQLite:", err);
  }
}

function persistPacingToDb(accountId: string) {
  try {
    const db = getSocialSellingDb();
    const pacing = getAccountDailyPacing(accountId);
    db.prepare(`
      INSERT OR REPLACE INTO campaign_daily_pacing_v2 (
        account_id, action_date, invitations_sent, dms_sent, profiles_visited
      ) VALUES (?, ?, ?, ?, ?)
    `).run(
      accountId,
      pacing.date,
      pacing.invitationsSent,
      pacing.dmsSent,
      pacing.profilesVisited
    );
  } catch (err) {
    console.warn("[api/campaigns/run] Error guardando pacing en SQLite:", err);
  }
}

function persistEnrichedLeadAvatar(
  workspaceId: string,
  linkedinUrl?: string | null,
  avatarUrl?: string | null,
  providerId?: string | null
) {
  if (!linkedinUrl || (!avatarUrl && !providerId)) return;
  try {
    const db = getSocialSellingDb();
    const targetNorm = linkedinUrl.trim().toLowerCase().replace(/\/+$/, "");
    const rows = db
      .prepare("SELECT id, linkedin_url, metadata_json FROM crm_leads_360 WHERE workspace_id = ?")
      .all(workspaceId) as Array<{ id: string; linkedin_url: string | null; metadata_json: string }>;

    const matched = rows.find(
      (r) => (r.linkedin_url || "").trim().toLowerCase().replace(/\/+$/, "") === targetNorm
    );
    if (!matched) return;

    let meta: Record<string, any> = {};
    try {
      meta = matched.metadata_json ? JSON.parse(matched.metadata_json) : {};
    } catch {
      meta = {};
    }
    const normalizedAvatar = extractUnipilePictureUrl({ avatarUrl });
    let changed = false;
    if (normalizedAvatar && meta.avatarUrl !== normalizedAvatar) {
      meta.avatarUrl = normalizedAvatar;
      changed = true;
    }
    if (providerId && !meta.providerId) {
      meta.providerId = providerId;
      changed = true;
    }
    if (normalizedAvatar && !normalizedAvatar.startsWith("/api/avatars/")) {
      scheduleAvatarCaching([
        {
          workspaceId,
          leadId: matched.id,
          linkedinUrl,
          providerId,
          sourceUrl: normalizedAvatar,
        },
      ]);
    }
    if (!changed) return;

    db.prepare("UPDATE crm_leads_360 SET metadata_json = ?, updated_at = ? WHERE id = ? AND workspace_id = ?").run(
      JSON.stringify(meta),
      new Date().toISOString(),
      matched.id,
      workspaceId
    );
  } catch (err) {
    console.warn("[api/campaigns/run] Error persistiendo avatarUrl enriquecido:", err);
  }
}

function getPersistedLogs(limit = 50, workspaceId = "default"): CampaignExecutionLog[] {
  try {
    const db = getSocialSellingDb();
    const rows = db
      .prepare(
        "SELECT * FROM campaign_execution_logs_v2 WHERE workspace_id = ? ORDER BY timestamp DESC LIMIT ?"
      )
      .all(workspaceId, limit) as any[];
    if (rows.length > 0) {
      return rows.map((r) => {
        let details: Record<string, unknown> | undefined;
        try {
          details = r.details_json ? JSON.parse(r.details_json) : undefined;
        } catch {
          details = undefined;
        }
        return {
          id: r.id,
          campaignId: r.campaign_id,
          leadId: r.lead_id,
          leadName: r.lead_name,
          nodeId: r.node_id,
          nodeLabel: r.node_label,
          nodeType: r.node_type,
          timestamp: r.timestamp,
          status: r.status,
          message: r.message,
          details,
        };
      });
    }
  } catch (err) {
    console.warn("[api/campaigns/run] Error leyendo logs desde SQLite:", err);
  }
  return getCampaignExecutionLogs(limit);
}

export async function POST(req: NextRequest) {
  const auth = await requireCronOrAuth(req);
  if (!auth.ok) return auth.response;
  const activeWs = auth.workspaceId || "default";

  try {
    const body = await req.json().catch(() => ({}));

    let wsCompanyName: string | undefined;
    let wsValueProp: string | undefined;
    try {
      const vp = getWorkspaceValueProposition(getSocialSellingDb(), activeWs, {
        accountId: typeof body.accountId === "string" ? body.accountId : undefined,
        campaignId: typeof body.campaignId === "string" ? body.campaignId : undefined,
      });
      wsCompanyName = vp.companyName;
      if (vp.hasCustomValueProp) {
        wsValueProp = vp.valueProposition;
      }
    } catch {
      // Ignorar si no hay DB disponible
    }

    const isFirstDegree = body.connectionDegree === "1st";
    const sampleLead: LeadCampaignState = {
      leadId: body.leadId || `lead-sim-${Date.now()}`,
      leadName: body.leadName || "Prospecto de Prueba",
      linkedinUrl: body.linkedinUrl || "",
      connectionDegree: body.connectionDegree || "2nd",
      hasAcceptedInvite: body.hasAcceptedInvite ?? isFirstDegree,
      hasReplied: body.hasReplied || false,
      currentNodeId: body.currentNodeId || "node-tr-01",
      state: "in_progress",
      history: body.history || [],
      language: body.language || "es",
      company: body.company,
      topic: body.topic,
      keyword: body.keyword,
      sourceAuthorName: body.sourceAuthorName,
      leadCommentText: body.leadCommentText,
      workspaceId: activeWs,
      sourcePostId: body.sourcePostId,
      sourceCommentId: body.sourceCommentId,
      companyName: wsCompanyName,
      valueProposition: wsValueProp,
      providerId: body.providerId,
      chatId: body.chatId,
    };

    let resolvedAccountId = "";
    if (!body.dryRun) {
      if (!auth.isCron) {
        const resolvedAcc = resolveWorkspaceUnipileAccountId(
          auth,
          typeof body.accountId === "string" ? body.accountId : undefined,
          { allowScannerFallback: false }
        );
        if (resolvedAcc.forbidden) {
          return NextResponse.json(
            { ok: false, error: resolvedAcc.error || "No tienes permiso para operar esta cuenta." },
            { status: 403 }
          );
        }
        resolvedAccountId = resolvedAcc.accountId || "";
      } else if (typeof body.accountId === "string" && body.accountId.trim()) {
        resolvedAccountId = body.accountId.replace(/^acc-li-/, "").trim();
      }
    } else if (typeof body.accountId === "string") {
      resolvedAccountId = body.accountId.replace(/^acc-li-/, "").trim();
    }

    if (!resolvedAccountId) {
      resolvedAccountId = "sandbox-account";
    }

    hydratePacingFromDb(resolvedAccountId);

    // Caso 1: Se envía la campaña lineal activa
    if (body.campaign) {
      const campaign = body.campaign as LinearSequenceCampaign;
      const stepIndex = typeof body.stepIndex === "number" ? body.stepIndex : 0;
      const isDryRun = body.dryRun ?? false;
      const personKey = !isDryRun
        ? canonicalPersonKey(body.linkedinUrl, body.providerId, null)
        : null;
      const db = personKey ? getSocialSellingDb() : null;
      const registryWs = db ? resolveRegistryWorkspaceId(db, activeWs) : activeWs;
      const productKey = normalizeProductKey(campaign.productName);

      if (body.runAll === true) {
        if (personKey && db) {
          const eligibility = claimProspectForCampaign(db, {
            workspaceId: registryWs,
            personKey,
            fullName: sampleLead.leadName,
            linkedinUrl: sampleLead.linkedinUrl,
            providerId: sampleLead.providerId,
            accountId: resolvedAccountId,
            userId: auth.isCron ? null : auth.effectiveUser.id,
            campaignId: campaign.id,
            productKey,
          });
          if (!eligibility.allowed) {
            return NextResponse.json(
              { ok: false, blocked: true, reason: eligibility.reason, label: eligibility.label },
              { status: 409 }
            );
          }
          if (
            hasAnyStepLock(db, registryWs, personKey, campaign.id) ||
            !acquireStepLock(db, {
              workspaceId: registryWs,
              personKey,
              campaignId: campaign.id,
              stepId: "__run_all__",
              accountId: resolvedAccountId,
            })
          ) {
            return NextResponse.json(
              {
                ok: false,
                blocked: true,
                reason: "step_locked",
                label: "Paso ya ejecutado o en curso",
              },
              { status: 409 }
            );
          }
        }

        const result = await executeAllLinearSequenceStepsForLead({
          campaign,
          leadState: sampleLead,
          accountId: resolvedAccountId,
          dryRun: isDryRun,
        });

        if (personKey && db) {
          if (!result.success) {
            releaseStepLock(db, {
              workspaceId: registryWs,
              personKey,
              campaignId: campaign.id,
              stepId: "__run_all__",
            });
          } else {
            touchProspect(db, registryWs, personKey);
            markSequenceFinished(db, registryWs, personKey);
            persistEnrichedLeadAvatar(
              activeWs,
              sampleLead.linkedinUrl,
              result.finalState?.avatarUrl,
              result.finalState?.providerId
            );
          }
        }

        persistPacingToDb(resolvedAccountId);
        persistExecutionLogs(result.logs, activeWs);

        return NextResponse.json({
          ok: true,
          mode: "linear_all",
          dryRun: isDryRun,
          result,
          logs: getPersistedLogs(50, activeWs),
          timestamp: new Date().toISOString(),
        });
      }

      const stepId = campaign.steps?.[stepIndex]?.id || `step-${stepIndex}`;
      if (personKey && db) {
        const eligibility =
          stepIndex === 0
            ? claimProspectForCampaign(db, {
                workspaceId: registryWs,
                personKey,
                fullName: sampleLead.leadName,
                linkedinUrl: sampleLead.linkedinUrl,
                providerId: sampleLead.providerId,
                accountId: resolvedAccountId,
                userId: auth.isCron ? null : auth.effectiveUser.id,
                campaignId: campaign.id,
                productKey,
              })
            : evaluateProspectEligibility(db, {
                workspaceId: registryWs,
                personKey,
                accountId: resolvedAccountId,
                campaignId: campaign.id,
                productKey,
              });

        if (!eligibility.allowed) {
          return NextResponse.json(
            { ok: false, blocked: true, reason: eligibility.reason, label: eligibility.label },
            { status: 409 }
          );
        }

        const locked = acquireStepLock(db, {
          workspaceId: registryWs,
          personKey,
          campaignId: campaign.id,
          stepId,
          accountId: resolvedAccountId,
        });
        if (!locked) {
          return NextResponse.json(
            {
              ok: false,
              blocked: true,
              reason: "step_locked",
              label: "Paso ya ejecutado o en curso",
            },
            { status: 409 }
          );
        }
      }

      const result = await executeLinearSequenceStepForLead({
        campaign,
        stepIndex,
        leadState: sampleLead,
        accountId: resolvedAccountId,
        dryRun: isDryRun,
      });

      if (personKey && db) {
        if (!result.success) {
          releaseStepLock(db, {
            workspaceId: registryWs,
            personKey,
            campaignId: campaign.id,
            stepId,
          });
        } else {
          touchProspect(db, registryWs, personKey);
          if (result.isSequenceCompleted) {
            markSequenceFinished(db, registryWs, personKey);
          }
          persistEnrichedLeadAvatar(
            activeWs,
            sampleLead.linkedinUrl,
            result.newState?.avatarUrl,
            result.newState?.providerId
          );
        }
      }

      persistPacingToDb(resolvedAccountId);
      if (result.log) persistExecutionLogs([result.log], activeWs);

      return NextResponse.json({
        ok: true,
        mode: "linear_step",
        dryRun: isDryRun,
        result,
        logs: getPersistedLogs(50, activeWs),
        timestamp: new Date().toISOString(),
      });
    }

    // Caso 2: Compatibilidad de workflow clásico
    const workflow = getStoredWorkflow();
    const result = await executeCampaignStepForLead({
      workflow,
      leadState: sampleLead,
      accountId: resolvedAccountId,
    });

    persistPacingToDb(resolvedAccountId);
    if (result.log) persistExecutionLogs([result.log], activeWs);

    return NextResponse.json({
      ok: true,
      mode: "classic_workflow",
      result,
      logs: getPersistedLogs(50, activeWs),
      timestamp: new Date().toISOString(),
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Error al ejecutar paso de campaña";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

export async function GET(req: NextRequest) {
  const auth = await requireAuth(req);
  if (!auth.ok) return auth.response;

  const logs = getPersistedLogs(50, auth.workspaceId);
  return NextResponse.json({
    ok: true,
    count: logs.length,
    logs,
    timestamp: new Date().toISOString(),
  });
}

export async function DELETE(req: NextRequest) {
  const auth = await requireAuth(req);
  if (!auth.ok) return auth.response;

  clearCampaignExecutionLogs();
  try {
    const db = getSocialSellingDb();
    db.prepare("DELETE FROM campaign_execution_logs_v2 WHERE workspace_id = ?").run(auth.workspaceId);
  } catch {}
  return NextResponse.json({
    ok: true,
    message: "Historial de logs limpiado exitosamente.",
    timestamp: new Date().toISOString(),
  });
}
