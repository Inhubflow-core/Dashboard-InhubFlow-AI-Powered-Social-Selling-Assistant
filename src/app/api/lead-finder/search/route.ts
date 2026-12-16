import crypto from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { requireSuperAdmin } from "@/lib/auth/session";
import { getSocialSellingDb } from "@/lib/persistence/db";
import {
  getCandidateProfileKeys,
  lookupCachedAvatarsBatch,
} from "@/lib/leads/avatar-cache";
import {
  getProtectedUrlSet,
  resolveRegistryWorkspaceId,
} from "@/lib/prospects/registry";
import {
  searchLinkedInWithXRay,
  XRaySearchError,
  type LeadFinderProfile,
} from "@/lib/lead-finder/xray";
import {
  computeLeadFinderIcpScore,
  type LeadIcpCriteriaInput,
} from "@/lib/lead-finder/icp-score";
import type { Lead360Item, LeadListGroup } from "@/lib/leads/types";

function getExistingLinkedInUrls(workspaceId: string): Set<string> {
  const db = getSocialSellingDb();
  const rows = db
    .prepare("SELECT linkedin_url FROM crm_leads_360 WHERE workspace_id = ? AND linkedin_url IS NOT NULL")
    .all(workspaceId) as Array<{ linkedin_url: string }>;

  const set = new Set<string>();
  for (const row of rows) {
    const clean = (row.linkedin_url || "").trim().toLowerCase().replace(/\/+$/, "");
    if (!clean) continue;
    set.add(clean);
    const match = clean.match(/linkedin\.com\/in\/([^/?#&]+)/i);
    if (match) {
      set.add(`https://www.linkedin.com/in/${match[1]}`.toLowerCase());
    }
  }
  return set;
}

function saveLeadFinderResultsToSqlite(params: {
  workspaceId: string;
  listName: string;
  description: string;
  keywords: string[];
  profiles: LeadFinderProfile[];
  searchCriteria: LeadIcpCriteriaInput;
}): {
  list: LeadListGroup;
  leads: Lead360Item[];
  importedCount: number;
  updatedCount: number;
  sortedProfiles: LeadFinderProfile[];
} {
  const db = getSocialSellingDb();
  const nowIso = new Date().toISOString();
  const listId = `list-lf-${Date.now()}-${crypto.randomBytes(2).toString("hex")}`;

  const listObj: LeadListGroup = {
    id: listId,
    name: params.listName,
    description: params.description,
    signalSource: "Lead Finder (Búsqueda Inteligente)",
    signalLevel: "lead_finder",
    leadsCount: params.profiles.length,
    assignedCampaign: "",
    createdAt: nowIso,
    keywords: params.keywords,
  };

  const existingRows = db
    .prepare("SELECT id, linkedin_url FROM crm_leads_360 WHERE workspace_id = ?")
    .all(params.workspaceId) as Array<{ id: string; linkedin_url: string }>;

  const existingByUrl = new Map<string, string>();
  for (const r of existingRows) {
    const norm = (r.linkedin_url || "").trim().toLowerCase().replace(/\/+$/, "");
    if (norm) existingByUrl.set(norm, r.id);
  }

  const upsertListStmt = db.prepare(`
    INSERT INTO crm_lead_lists (
      id, workspace_id, name, signal_level, leads_count, assigned_campaign, created_at, updated_at, metadata_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      name = excluded.name,
      signal_level = excluded.signal_level,
      leads_count = excluded.leads_count,
      updated_at = excluded.updated_at,
      metadata_json = excluded.metadata_json
  `);

  const upsertLeadStmt = db.prepare(`
    INSERT INTO crm_leads_360 (
      id, workspace_id, list_id, full_name, linkedin_url, stage, sequence_status, intent_score, language, created_at, updated_at, metadata_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      list_id = excluded.list_id,
      full_name = excluded.full_name,
      linkedin_url = excluded.linkedin_url,
      intent_score = excluded.intent_score,
      updated_at = excluded.updated_at,
      metadata_json = excluded.metadata_json
    WHERE crm_leads_360.workspace_id = excluded.workspace_id
  `);

  let importedCount = 0;
  let updatedCount = 0;
  const savedLeads: Lead360Item[] = [];
  const scoredProfiles = params.profiles
    .map((p) => ({
      profile: p,
      icpScore: computeLeadFinderIcpScore(p, params.searchCriteria),
    }))
    .sort((a, b) => b.icpScore - a.icpScore);

  const avatarCacheMap = lookupCachedAvatarsBatch(
    db,
    scoredProfiles.map(({ profile: p }) => ({ linkedinUrl: p.linkedinUrl }))
  );

  const tx = db.transaction(() => {
    upsertListStmt.run(
      listObj.id,
      params.workspaceId,
      listObj.name,
      listObj.signalLevel,
      listObj.leadsCount,
      "",
      nowIso,
      nowIso,
      JSON.stringify({ ...listObj, searchCriteria: params.searchCriteria })
    );

    for (const { profile: p, icpScore } of scoredProfiles) {
      const normUrl = p.linkedinUrl.trim().toLowerCase().replace(/\/+$/, "");
      const existingId = existingByUrl.get(normUrl);
      const leadId =
        existingId ||
        `lead-lf-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`;

      if (existingId) {
        updatedCount += 1;
      } else {
        importedCount += 1;
        existingByUrl.set(normUrl, leadId);
      }

      const leadObj: Lead360Item = {
        id: leadId,
        fullName: p.fullName,
        firstName: p.firstName || p.fullName.split(" ")[0] || "Prospecto",
        lastName: p.lastName || p.fullName.split(" ").slice(1).join(" ") || "",
        title: p.title || "Profesional en LinkedIn",
        company: p.company || "",
        location: p.location || "",
        email: p.email || undefined,
        phone: p.phone || undefined,
        linkedinUrl: p.linkedinUrl,
        avatarUrl:
          getCandidateProfileKeys({ linkedinUrl: p.linkedinUrl })
            .map((k) => avatarCacheMap.get(k))
            .find(Boolean) ||
          p.profileImageUrl ||
          undefined,
        signalSource: "Lead Finder (Búsqueda Inteligente)",
        signalLevel: "lead_finder",
        intentScore: icpScore,
        stage: "lead_captured",
        sequenceStatus: "in_progress",
        listId: listObj.id,
        listName: listObj.name,
        activeCampaignName: "",
        timeline: [
          {
            id: `tl-${Date.now()}-${crypto.randomBytes(2).toString("hex")}`,
            timestamp: nowIso,
            title: "Captado mediante Lead Finder",
            detail: p.summary?.slice(0, 180) || params.description,
            type: "signal",
          },
        ],
        createdAt: nowIso,
        lastActivityAt: nowIso,
        language: p.language,
      };

      upsertLeadStmt.run(
        leadObj.id,
        params.workspaceId,
        leadObj.listId,
        leadObj.fullName,
        leadObj.linkedinUrl,
        leadObj.stage,
        leadObj.sequenceStatus,
        leadObj.intentScore,
        leadObj.language || "es",
        nowIso,
        nowIso,
        JSON.stringify({ ...leadObj, icpScoreVersion: 2 })
      );

      savedLeads.push(leadObj);
    }
  });

  tx();

  return {
    list: listObj,
    leads: savedLeads,
    importedCount,
    updatedCount,
    sortedProfiles: scoredProfiles.map((s) => s.profile),
  };
}

export async function POST(req: NextRequest) {
  const auth = await requireSuperAdmin(req);
  if (!auth.ok) return auth.response;

  const body = await req.json().catch(() => ({}));
  const title = String(body?.title || "").trim();
  const country = String(body?.country || "").trim();
  const city = String(body?.city || "").trim();
  const location = String(body?.location || "").trim();
  const company = String(body?.company || "").trim();
  const keywords = String(body?.keywords || "").trim();
  const strictTitle = body?.strictTitle !== false;
  const excludeExisting = body?.excludeExisting !== false;
  const showSimilarJobs = body?.showSimilarJobs !== false;
  const stream = body?.stream !== false;
  const numericLimit = Math.min(Math.max(parseInt(String(body?.limit ?? 25), 10) || 25, 5), 250);

  const effectiveLocation = location || [city, country].filter(Boolean).join(", ");
  if (!title && !effectiveLocation && !company && !keywords) {
    return NextResponse.json(
      { ok: false, error: "Ingresa al menos un criterio de búsqueda (Cargo, Ubicación, Empresa o Palabras clave)." },
      { status: 400 }
    );
  }

  const parts = [title, effectiveLocation, company].filter(Boolean);
  const cleanListName =
    String(body?.listName || "").trim() ||
    `[Lead Finder] ${parts.length > 0 ? parts.join(" · ") : "Búsqueda Inteligente"} (${new Date().toLocaleDateString("es-ES", {
      month: "short",
      year: "numeric",
    })})`;

  const keywordList = [title, company, keywords].filter(Boolean);
  const existingUrls = excludeExisting ? getExistingLinkedInUrls(auth.workspaceId) : undefined;
  const db = getSocialSellingDb();
  const protectedUrls = getProtectedUrlSet(db, resolveRegistryWorkspaceId(db, auth.workspaceId));
  const skipStats = { protectedSkipped: 0 };

  if (!stream) {
    try {
      const profiles = await searchLinkedInWithXRay({
        title,
        location: effectiveLocation,
        country,
        city,
        company,
        keywords,
        limit: numericLimit,
        strictTitle,
        excludeExisting,
        showSimilarJobs,
        existingUrls,
        protectedUrls,
        skipStats,
      });

      const saved =
        profiles.length > 0
          ? saveLeadFinderResultsToSqlite({
              workspaceId: auth.workspaceId,
              listName: cleanListName,
              description: `Búsqueda inteligente Lead Finder: ${parts.join(" | ")}`,
              keywords: keywordList,
              profiles,
              searchCriteria: { title, company, city, country },
            })
          : null;

      return NextResponse.json({
        ok: true,
        totalFound: profiles.length,
        skippedProtectedCount: skipStats.protectedSkipped,
        listId: saved?.list.id || "",
        listName: saved?.list.name || cleanListName,
        importedCount: saved?.importedCount || 0,
        updatedCount: saved?.updatedCount || 0,
        list: saved?.list || null,
        leads: saved?.leads || [],
        profiles: saved?.sortedProfiles || profiles,
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Error en Lead Finder.";
      const code = err instanceof XRaySearchError ? err.code : "provider_error";
      return NextResponse.json({ ok: false, error: message, code }, { status: 500 });
    }
  }

  const encoder = new TextEncoder();
  const readable = new ReadableStream({
    async start(controller) {
      const send = (event: string, data: unknown) => {
        try {
          controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        } catch {
          // client closed stream
        }
      };

      send("init", {
        message: "Conectado al motor X-Ray LinkedIn Search...",
        limit: numericLimit,
        listName: cleanListName,
      });

      try {
        const profiles = await searchLinkedInWithXRay(
          {
            title,
            location: effectiveLocation,
            country,
            city,
            company,
            keywords,
            limit: numericLimit,
            strictTitle,
            excludeExisting,
            showSimilarJobs,
            existingUrls,
            protectedUrls,
            skipStats,
          },
          (progress) => {
            send("progress", progress);
            if (progress.currentLead) {
              send("lead", progress.currentLead);
            }
          }
        );

        send("saving", {
          message: `Guardando ${profiles.length} prospectos en la lista "${cleanListName}"...`,
          totalFound: profiles.length,
        });

        const saved =
          profiles.length > 0
            ? saveLeadFinderResultsToSqlite({
                workspaceId: auth.workspaceId,
                listName: cleanListName,
                description: `Búsqueda inteligente Lead Finder: ${parts.join(" | ")}`,
                keywords: keywordList,
                profiles,
                searchCriteria: { title, company, city, country },
              })
            : null;

        send("complete", {
          ok: true,
          listId: saved?.list.id || "",
          listName: saved?.list.name || cleanListName,
          importedCount: saved?.importedCount || 0,
          updatedCount: saved?.updatedCount || 0,
          skippedProtectedCount: skipStats.protectedSkipped,
          totalFound: profiles.length,
          list: saved?.list || null,
          leads: saved?.leads || [],
          profiles: saved?.sortedProfiles || profiles,
        });
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : "Error durante la búsqueda en Lead Finder.";
        const code = err instanceof XRaySearchError ? err.code : "provider_error";
        send("error", { error: message, code });
      } finally {
        try {
          controller.close();
        } catch {}
      }
    },
  });

  return new NextResponse(readable, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
