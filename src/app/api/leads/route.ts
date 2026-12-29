import { requireAuth } from "@/lib/auth/session";
import {
  getMemberScopeContext,
  matchesMemberScope,
  stampMemberOwnership,
} from "@/lib/auth/member-scope";
import { getSocialSellingDb } from "@/lib/persistence/db";
import {
  extractUnipilePictureUrl,
  getCandidateProfileKeys,
  lookupCachedAvatarsBatch,
  scheduleAvatarCaching,
  type AvatarCacheJobItem,
} from "@/lib/leads/avatar-cache";
import { recalculateLegacyLeadFinderScores } from "@/lib/lead-finder/recalculate-scores";
import {
  filterProtectedProspects,
  resolveRegistryWorkspaceId,
  syncRegistryFromLead,
} from "@/lib/prospects/registry";
import type { Lead360Item, LeadListGroup } from "@/lib/leads/types";
import { NextRequest, NextResponse } from "next/server";

function rowToLead(row: any): Lead360Item {
  let metadata: Record<string, any> = {};
  try {
    metadata = row.metadata_json ? JSON.parse(row.metadata_json) : {};
  } catch {
    metadata = {};
  }
  return {
    ...metadata,
    id: row.id,
    listId: metadata.listId ?? row.list_id ?? "",
    fullName: metadata.fullName ?? row.full_name,
    linkedinUrl: metadata.linkedinUrl ?? row.linkedin_url ?? "",
    stage: (metadata.stage ?? row.stage ?? "lead_captured") as Lead360Item["stage"],
    sequenceStatus: (metadata.sequenceStatus ?? row.sequence_status ?? "in_progress") as Lead360Item["sequenceStatus"],
    intentScore: Number(metadata.intentScore ?? row.intent_score ?? 80),
    language: metadata.language ?? row.language ?? undefined,
    createdAt: metadata.createdAt ?? row.created_at,
  } as Lead360Item;
}

function rowToList(row: any): LeadListGroup {
  let metadata: Record<string, any> = {};
  try {
    metadata = row.metadata_json ? JSON.parse(row.metadata_json) : {};
  } catch {
    metadata = {};
  }
  return {
    ...metadata,
    id: row.id,
    name: metadata.name ?? row.name,
    signalLevel: (metadata.signalLevel ?? row.signal_level ?? "level_1") as LeadListGroup["signalLevel"],
    leadsCount: Number(metadata.leadsCount ?? row.leads_count ?? 0),
    assignedCampaign: metadata.assignedCampaign ?? row.assigned_campaign ?? "",
    createdAt: metadata.createdAt ?? row.created_at,
  } as LeadListGroup;
}

export async function GET(req: NextRequest) {
  const auth = await requireAuth(req);
  if (!auth.ok) return auth.response;

  try {
    const { searchParams } = new URL(req.url);
    const listId = searchParams.get("listId");
    const db = getSocialSellingDb();
    try {
      recalculateLegacyLeadFinderScores(db, auth.workspaceId);
    } catch (recalcErr) {
      console.warn("[Leads API GET] Error recalculando scores ICP legacy:", recalcErr);
    }
    const scope = getMemberScopeContext(db, auth);

    const listRows = db
      .prepare("SELECT * FROM crm_lead_lists WHERE workspace_id = ? ORDER BY updated_at DESC")
      .all(auth.workspaceId);
    const leadRows = listId
      ? db
          .prepare(
            "SELECT * FROM crm_leads_360 WHERE workspace_id = ? AND list_id = ? ORDER BY updated_at DESC"
          )
          .all(auth.workspaceId, listId)
      : db
          .prepare("SELECT * FROM crm_leads_360 WHERE workspace_id = ? ORDER BY updated_at DESC")
          .all(auth.workspaceId);

    const lists = listRows
      .map(rowToList)
      .filter((l) => matchesMemberScope(l as unknown as Record<string, unknown>, scope));
    const leads = leadRows
      .map(rowToLead)
      .filter((l) => matchesMemberScope(l as unknown as Record<string, unknown>, scope));

    const avatarCacheMap = lookupCachedAvatarsBatch(
      db,
      leads.map((l) => ({
        linkedinUrl: l.linkedinUrl,
        providerId: (l as unknown as { providerId?: string }).providerId,
      }))
    );
    const cacheJobs: AvatarCacheJobItem[] = [];
    for (const lead of leads) {
      const providerId = (lead as unknown as { providerId?: string }).providerId;
      const keys = getCandidateProfileKeys({ linkedinUrl: lead.linkedinUrl, providerId });
      const cachedUrl = keys.map((k) => avatarCacheMap.get(k)).find(Boolean);
      if (cachedUrl) {
        lead.avatarUrl = cachedUrl;
      } else {
        const externalUrl = extractUnipilePictureUrl({ avatarUrl: lead.avatarUrl });
        if (externalUrl && !externalUrl.startsWith("/api/avatars/")) {
          cacheJobs.push({
            workspaceId: auth.workspaceId,
            leadId: lead.id,
            linkedinUrl: lead.linkedinUrl,
            providerId,
            sourceUrl: externalUrl,
          });
        }
      }
    }
    if (cacheJobs.length > 0) {
      scheduleAvatarCaching(cacheJobs);
    }

    return NextResponse.json({
      ok: true,
      lists,
      leads,
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Error al consultar leads";
    console.error("[Leads API GET] Error:", error);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireAuth(req);
  if (!auth.ok) return auth.response;

  try {
    const body = await req.json().catch(() => ({}));
    const incomingLists: LeadListGroup[] = Array.isArray(body.lists)
      ? body.lists
      : body.list
      ? [body.list]
      : [];
    const incomingLeads: Lead360Item[] = Array.isArray(body.leads)
      ? body.leads
      : body.lead
      ? [body.lead]
      : [];

    if (incomingLists.length === 0 && incomingLeads.length === 0) {
      return NextResponse.json(
        { ok: false, error: "Se requiere 'leads' o 'lists' para sincronizar." },
        { status: 400 }
      );
    }

    const db = getSocialSellingDb();
    const scope = getMemberScopeContext(db, auth);
    const nowIso = new Date().toISOString();

    const upsertList = db.prepare(`
      INSERT INTO crm_lead_lists (
        id, workspace_id, name, signal_level, leads_count, assigned_campaign, created_at, updated_at, metadata_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        signal_level = excluded.signal_level,
        leads_count = excluded.leads_count,
        assigned_campaign = excluded.assigned_campaign,
        updated_at = excluded.updated_at,
        metadata_json = excluded.metadata_json
      WHERE crm_lead_lists.workspace_id = excluded.workspace_id
    `);

    const upsertLead = db.prepare(`
      INSERT INTO crm_leads_360 (
        id, workspace_id, list_id, full_name, linkedin_url, stage, sequence_status, intent_score, language, created_at, updated_at, metadata_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        list_id = excluded.list_id,
        full_name = excluded.full_name,
        linkedin_url = excluded.linkedin_url,
        stage = excluded.stage,
        sequence_status = excluded.sequence_status,
        intent_score = excluded.intent_score,
        language = excluded.language,
        updated_at = excluded.updated_at,
        metadata_json = excluded.metadata_json
      WHERE crm_leads_360.workspace_id = excluded.workspace_id
    `);

    let syncedLists = 0;
    let syncedLeads = 0;
    let skippedProtected = 0;
    let skippedDuplicates = 0;
    const skippedLeadIds: string[] = [];
    const registryWs = resolveRegistryWorkspaceId(db, auth.workspaceId);

    const normalizeLinkedinKey = (raw?: string | null): string => {
      if (!raw || typeof raw !== "string") return "";
      const cleaned = raw.trim().toLowerCase().split("?")[0].replace(/\/+$/, "");
      if (!cleaned) return "";
      const match = cleaned.match(/linkedin\.com\/in\/([^/]+)/i);
      return match ? `in:${match[1]}` : cleaned;
    };
    const normalizeProviderKey = (raw?: string | null): string => {
      if (!raw || typeof raw !== "string") return "";
      const cleaned = raw.trim().toLowerCase();
      return cleaned ? `pid:${cleaned}` : "";
    };

    const existingLeadRows = db
      .prepare("SELECT id, linkedin_url, metadata_json FROM crm_leads_360 WHERE workspace_id = ?")
      .all(auth.workspaceId) as Array<{
      id: string;
      linkedin_url: string | null;
      metadata_json: string | null;
    }>;
    const existingLeadIds = new Set(existingLeadRows.map((r) => r.id));
    const existingProfileKeys = new Set<string>();
    for (const r of existingLeadRows) {
      const urlKey = normalizeLinkedinKey(r.linkedin_url);
      if (urlKey) existingProfileKeys.add(urlKey);
      if (r.metadata_json) {
        try {
          const parsed = JSON.parse(r.metadata_json) as { linkedinUrl?: string; providerId?: string };
          const metaUrlKey = normalizeLinkedinKey(parsed.linkedinUrl);
          if (metaUrlKey) existingProfileKeys.add(metaUrlKey);
          const pidKey = normalizeProviderKey(parsed.providerId);
          if (pidKey) existingProfileKeys.add(pidKey);
        } catch {
          // ignore malformed metadata
        }
      }
    }
    const postAvatarCacheMap = lookupCachedAvatarsBatch(
      db,
      incomingLeads.map((l) => ({
        linkedinUrl: l?.linkedinUrl,
        providerId: (l as unknown as { providerId?: string })?.providerId,
      }))
    );
    const postCacheJobs: AvatarCacheJobItem[] = [];

    const tx = db.transaction(() => {
      for (const rawLg of incomingLists) {
        if (!rawLg || typeof rawLg.id !== "string" || !rawLg.id.trim()) continue;
        const lg = stampMemberOwnership(
          rawLg as unknown as Record<string, unknown>,
          scope
        ) as unknown as LeadListGroup;
        upsertList.run(
          lg.id.trim(),
          auth.workspaceId,
          lg.name || "Lista Inteligente",
          lg.signalLevel || "level_1",
          Number(lg.leadsCount || 0),
          lg.assignedCampaign || "",
          lg.createdAt || nowIso,
          nowIso,
          JSON.stringify(lg)
        );
        syncedLists += 1;
      }

      for (const rawLead of incomingLeads) {
        if (!rawLead || typeof rawLead.id !== "string" || !rawLead.id.trim()) continue;
        const trimmedId = rawLead.id.trim();
        const isNewLead = !existingLeadIds.has(trimmedId);
        const incomingUrlKey = normalizeLinkedinKey(rawLead.linkedinUrl);
        const incomingPidKey = normalizeProviderKey(
          (rawLead as unknown as { providerId?: string }).providerId
        );
        if (isNewLead) {
          if (
            (incomingUrlKey && existingProfileKeys.has(incomingUrlKey)) ||
            (incomingPidKey && existingProfileKeys.has(incomingPidKey))
          ) {
            skippedDuplicates += 1;
            skippedLeadIds.push(trimmedId);
            continue;
          }
          const check = filterProtectedProspects(db, registryWs, [
            {
              linkedinUrl: rawLead.linkedinUrl,
              providerId: (rawLead as unknown as { providerId?: string }).providerId,
            },
          ]);
          if (check.skipped > 0) {
            skippedProtected += 1;
            skippedLeadIds.push(trimmedId);
            continue;
          }
        }
        const lead = stampMemberOwnership(
          rawLead as unknown as Record<string, unknown>,
          scope
        ) as unknown as Lead360Item;
        const leadProviderId = (lead as unknown as { providerId?: string }).providerId;
        const candidateKeys = getCandidateProfileKeys({
          linkedinUrl: lead.linkedinUrl,
          providerId: leadProviderId,
        });
        const cachedAvatar = candidateKeys.map((k) => postAvatarCacheMap.get(k)).find(Boolean);
        if (cachedAvatar) {
          lead.avatarUrl = cachedAvatar;
        } else {
          const validExternal = extractUnipilePictureUrl({ avatarUrl: lead.avatarUrl });
          if (validExternal && !validExternal.startsWith("/api/avatars/")) {
            lead.avatarUrl = validExternal;
            postCacheJobs.push({
              workspaceId: auth.workspaceId,
              leadId: trimmedId,
              linkedinUrl: lead.linkedinUrl,
              providerId: leadProviderId,
              sourceUrl: validExternal,
            });
          } else {
            lead.avatarUrl = undefined;
          }
        }
        upsertLead.run(
          trimmedId,
          auth.workspaceId,
          lead.listId || "",
          lead.fullName || "Contacto",
          lead.linkedinUrl || "",
          lead.stage || "lead_captured",
          lead.sequenceStatus || "in_progress",
          Number(lead.intentScore || 80),
          lead.language || null,
          lead.createdAt || nowIso,
          nowIso,
          JSON.stringify(lead)
        );
        existingLeadIds.add(trimmedId);
        if (incomingUrlKey) existingProfileKeys.add(incomingUrlKey);
        if (incomingPidKey) existingProfileKeys.add(incomingPidKey);
        syncRegistryFromLead(db, registryWs, {
          id: trimmedId,
          fullName: lead.fullName,
          linkedinUrl: lead.linkedinUrl,
          stage: lead.stage,
          sequenceStatus: lead.sequenceStatus,
          hasReplied: (lead as unknown as { hasReplied?: boolean }).hasReplied,
          doNotContact: (lead as unknown as { doNotContact?: boolean }).doNotContact,
          providerId: (lead as unknown as { providerId?: string }).providerId,
        });
        syncedLeads += 1;
      }
    });

    tx();

    if (postCacheJobs.length > 0) {
      scheduleAvatarCaching(postCacheJobs);
    }

    return NextResponse.json({
      ok: true,
      syncedLists,
      syncedLeads,
      skippedProtected,
      skippedDuplicates,
      skippedLeadIds,
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Error al guardar leads";
    console.error("[Leads API POST] Error:", error);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  const auth = await requireAuth(req);
  if (!auth.ok) return auth.response;

  try {
    const { searchParams } = new URL(req.url);
    const body = await req.json().catch(() => ({}));
    const leadId = searchParams.get("leadId") || body.leadId;
    const listId = searchParams.get("listId") || body.listId;

    if (!leadId && !listId) {
      return NextResponse.json(
        { ok: false, error: "Se requiere 'leadId' o 'listId'." },
        { status: 400 }
      );
    }

    const db = getSocialSellingDb();
    const scope = getMemberScopeContext(db, auth);
    let deletedCount = 0;

    if (leadId) {
      const targetLeadId = String(leadId).trim();
      if (scope.scoped) {
        const existingLead = db
          .prepare("SELECT metadata_json FROM crm_leads_360 WHERE id = ? AND workspace_id = ?")
          .get(targetLeadId, auth.workspaceId) as { metadata_json?: string | null } | undefined;
        if (existingLead) {
          let meta: Record<string, unknown> = {};
          try {
            meta = existingLead.metadata_json ? JSON.parse(existingLead.metadata_json) : {};
          } catch {
            meta = {};
          }
          if (!matchesMemberScope(meta, scope)) {
            return NextResponse.json(
              { ok: false, error: "No autorizado para eliminar este lead." },
              { status: 403 }
            );
          }
        }
      }
      const info = db
        .prepare("DELETE FROM crm_leads_360 WHERE id = ? AND workspace_id = ?")
        .run(targetLeadId, auth.workspaceId);
      deletedCount += info.changes;
    }

    if (listId) {
      const targetListId = String(listId).trim();
      if (scope.scoped) {
        const existingList = db
          .prepare("SELECT metadata_json FROM crm_lead_lists WHERE id = ? AND workspace_id = ?")
          .get(targetListId, auth.workspaceId) as { metadata_json?: string | null } | undefined;
        if (existingList) {
          let meta: Record<string, unknown> = {};
          try {
            meta = existingList.metadata_json ? JSON.parse(existingList.metadata_json) : {};
          } catch {
            meta = {};
          }
          if (!matchesMemberScope(meta, scope)) {
            return NextResponse.json(
              { ok: false, error: "No autorizado para eliminar esta lista." },
              { status: 403 }
            );
          }
        }
      }
      const tx = db.transaction((idToDelete: string) => {
        const lInfo = db
          .prepare("DELETE FROM crm_lead_lists WHERE id = ? AND workspace_id = ?")
          .run(idToDelete, auth.workspaceId);
        const cInfo = db
          .prepare("DELETE FROM crm_leads_360 WHERE list_id = ? AND workspace_id = ?")
          .run(idToDelete, auth.workspaceId);
        return lInfo.changes + cInfo.changes;
      });
      deletedCount += tx(targetListId);
    }

    return NextResponse.json({ ok: true, deletedCount });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Error al eliminar en SQLite";
    console.error("[Leads API DELETE] Error:", error);
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
