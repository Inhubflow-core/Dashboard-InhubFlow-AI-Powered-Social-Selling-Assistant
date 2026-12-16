import "server-only";
import crypto from "node:crypto";
import type Database from "better-sqlite3";
import { getSocialSellingDb } from "@/lib/persistence/db";
import { unipile } from "@/lib/unipile/client";
import {
  extractUnipilePictureUrl,
  getCandidateProfileKeys,
  lookupCachedAvatarsBatch,
  scheduleAvatarCaching,
} from "@/lib/leads/avatar-cache";
import {
  filterProtectedProspects,
  resolveRegistryWorkspaceId,
  syncRegistryFromLead,
} from "@/lib/prospects/registry";
import {
  extractCompanyFromHeadline,
  isAuthorEmployeeOrAffiliate,
  normalizeText,
} from "@/lib/signals/employee-filter";
import { detectLeadLanguage } from "@/lib/signals/language-detector";
import {
  getAccountDailyHarvest,
  getPendingQueueCount,
  getPostCursor,
  HARVEST_PAGE_SIZE,
  incrementAccountDailyHarvest,
  orderPostsRoundRobin,
  QUEUE_FULL_THRESHOLD,
  savePostCursor,
} from "@/lib/signals/harvest-budget";
import {
  isExcludedCorporateAuthor,
  isFreelanceOrServiceSpam,
  isJobRelatedPost,
} from "@/lib/viral-posts/filters";

const MONITOR_COOLDOWN_MS = 4 * 60 * 60 * 1000; // 4 horas entre escaneos automáticos del mismo monitor

const globalSignalWorker = globalThis as typeof globalThis & {
  __inhubSignalRadarCronRunning?: boolean;
};

export interface SignalRadarCronResult {
  ok: boolean;
  workspacesProcessed: number;
  monitorsScanned: number;
  leadsHarvested: number;
  skippedQueueFull: number;
  skippedBudget: number;
  skippedNoAccount: number;
  skippedBecauseBusy?: boolean;
  skippedUnipileNotConfigured?: boolean;
}

interface SignalMonitorRow {
  id: string;
  workspace_id: string;
  level: string;
  title: string;
  status: string;
  leads_count: number;
  last_scan_at: string | null;
  last_scan_at_iso: string | null;
  metadata_json: string;
}

interface HarvestCandidateLead {
  providerId?: string;
  fullName: string;
  headline: string;
  company?: string;
  location?: string;
  linkedinUrl: string;
  avatarUrl?: string;
  signalSnippet: string;
  signalType: string;
  intentLevel: string;
  intentScore: number;
  sourcePostId?: string;
  sourceCommentId?: string;
  leadCommentText?: string;
  sourcePostUrl?: string;
  sourcePostTitle?: string;
  sourceAuthorName?: string;
  language?: string;
}

function extractActivityUrn(input: string): string {
  const trimmed = String(input || "").trim();
  if (!trimmed) return "";
  const urnMatch = trimmed.match(/urn:li:activity:(\d+)/i);
  if (urnMatch) return `urn:li:activity:${urnMatch[1]}`;
  const actMatch = trimmed.match(/activity-([0-9]{10,25})/i);
  if (actMatch) return `urn:li:activity:${actMatch[1]}`;
  const shareMatch = trimmed.match(/urn:li:share:(\d+)/i);
  if (shareMatch) return `urn:li:share:${shareMatch[1]}`;
  const ugcMatch = trimmed.match(/urn:li:ugcPost:(\d+)/i);
  if (ugcMatch) return `urn:li:ugcPost:${ugcMatch[1]}`;
  const numMatch = trimmed.match(/^([0-9]{10,25})$/);
  if (numMatch) return `urn:li:activity:${numMatch[1]}`;
  return trimmed;
}

function extractIdentifierFromUrl(url: string): string {
  try {
    const parsed = new URL(url);
    const parts = parsed.pathname.split("/").filter(Boolean);
    return parts.at(-1) || url;
  } catch {
    return url.trim();
  }
}

function normalizeUrlKey(url?: string | null): string {
  const raw = String(url || "").trim().toLowerCase().replace(/\/+$/, "");
  if (!raw) return "";
  const match = raw.match(/linkedin\.com\/in\/([^/?#&]+)/i);
  return match?.[1] ? `https://www.linkedin.com/in/${match[1]}` : raw;
}

function resolveWorkspaceAccountId(db: Database.Database, workspaceId: string): string | null {
  const row = db
    .prepare(
      `SELECT id, unipile_account_id
       FROM linkedin_accounts_v2
       WHERE workspace_id = ? AND UPPER(status) IN ('OK', 'CONNECTED')
       ORDER BY updated_at DESC
       LIMIT 1`
    )
    .get(workspaceId) as { id: string; unipile_account_id: string | null } | undefined;

  if (row) {
    const clean = (row.unipile_account_id || row.id || "").replace(/^acc-li-/, "").trim();
    if (clean) return clean;
  }

  const scannerId = process.env.UNIPILE_SCANNER_ACCOUNT_ID?.trim();
  return scannerId || null;
}

function isWorkspaceSuspendedOrCancelled(db: Database.Database, workspaceId: string): boolean {
  try {
    const sub = db
      .prepare(
        `SELECT status FROM saas_subscribers
         WHERE workspace_id = ?
         ORDER BY updated_at DESC
         LIMIT 1`
      )
      .get(workspaceId) as { status: string } | undefined;
    if (!sub) return false;
    const st = String(sub.status || "").toLowerCase();
    return st === "cancelled" || st === "canceled" || st === "suspended";
  } catch {
    return false;
  }
}

function persistHarvestedLeadsToCrm(
  db: Database.Database,
  params: {
    workspaceId: string;
    monitor: SignalMonitorRow;
    meta: Record<string, any>;
    candidates: HarvestCandidateLead[];
    signalLevel: "level_1" | "level_2" | "level_4";
    signalSourceLabel: string;
    listId: string;
    listName: string;
  }
): number {
  const { workspaceId, monitor, meta, candidates, signalLevel, signalSourceLabel, listId, listName } = params;
  const nowIso = new Date().toISOString();
  const timeLabel = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

  let insertedCount = 0;

  if (candidates.length > 0) {
    const registryWs = resolveRegistryWorkspaceId(db, workspaceId);
    const filtered = filterProtectedProspects(
      db,
      registryWs,
      candidates.map((c) => ({ ...c }))
    );
    const allowed = filtered.kept as unknown as HarvestCandidateLead[];

    if (allowed.length > 0) {
      // Asegurar existencia de la lista en crm_lead_lists
      const existingList = db
        .prepare("SELECT id FROM crm_lead_lists WHERE id = ? AND workspace_id = ?")
        .get(listId, workspaceId) as { id: string } | undefined;

      if (!existingList) {
        const listMeta = {
          id: listId,
          name: listName,
          signalSource: signalSourceLabel,
          signalLevel,
          leadsCount: 0,
          assignedCampaign: "",
          createdAt: nowIso,
        };
        db.prepare(
          `INSERT INTO crm_lead_lists (
             id, workspace_id, name, signal_level, leads_count, assigned_campaign, created_at, updated_at, metadata_json
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(listId, workspaceId, listName, signalLevel, 0, "", nowIso, nowIso, JSON.stringify(listMeta));
      }

      const existingRows = db
        .prepare("SELECT linkedin_url FROM crm_leads_360 WHERE workspace_id = ? AND linkedin_url IS NOT NULL")
        .all(workspaceId) as Array<{ linkedin_url: string }>;
      const existingUrls = new Set(existingRows.map((r) => normalizeUrlKey(r.linkedin_url)).filter(Boolean));

      const avatarCacheMap = lookupCachedAvatarsBatch(
        db,
        allowed.map((c) => ({ linkedinUrl: c.linkedinUrl, providerId: c.providerId }))
      );

      const insertStmt = db.prepare(
        `INSERT INTO crm_leads_360 (
           id, workspace_id, list_id, full_name, linkedin_url, stage, sequence_status, intent_score, language, created_at, updated_at, metadata_json
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );

      const avatarJobs: Array<{ workspaceId: string; leadId: string; linkedinUrl: string; providerId?: string; sourceUrl: string }> = [];

      db.transaction(() => {
        for (const lead of allowed) {
          const urlKey = normalizeUrlKey(lead.linkedinUrl);
          if (urlKey && existingUrls.has(urlKey)) continue;
          if (urlKey) existingUrls.add(urlKey);

          const leadId = `lead-cron-${Date.now()}-${crypto.randomBytes(3).toString("hex")}`;
          const candidateKeys = getCandidateProfileKeys({
            linkedinUrl: lead.linkedinUrl,
            providerId: lead.providerId,
          });
          const cachedAvatar = candidateKeys.map((k) => avatarCacheMap.get(k)).find(Boolean);
          const resolvedAvatar = cachedAvatar || lead.avatarUrl || undefined;

          const nameParts = lead.fullName.trim().split(/\s+/);
          const firstName = nameParts[0] || "Contacto";
          const lastName = nameParts.slice(1).join(" ");

          const leadMetadata = {
            id: leadId,
            fullName: lead.fullName,
            firstName,
            lastName,
            title: lead.headline || "Profesional en LinkedIn",
            company: lead.company || extractCompanyFromHeadline(lead.headline || "") || "",
            location: lead.location || "",
            linkedinUrl: lead.linkedinUrl,
            avatarUrl: resolvedAvatar,
            providerId: lead.providerId,
            signalSource: signalSourceLabel,
            signalLevel,
            signalSnippet: lead.signalSnippet,
            signalType: lead.signalType,
            intentScore: lead.intentScore,
            stage: "lead_captured",
            sequenceStatus: "in_progress",
            listId,
            listName,
            sourcePostId: lead.sourcePostId,
            sourceCommentId: lead.sourceCommentId,
            leadCommentText: lead.leadCommentText,
            sourcePostUrl: lead.sourcePostUrl,
            sourcePostTitle: lead.sourcePostTitle,
            sourceAuthorName: lead.sourceAuthorName,
            language: lead.language || "es",
            createdAt: nowIso,
          };

          insertStmt.run(
            leadId,
            workspaceId,
            listId,
            lead.fullName,
            lead.linkedinUrl || "",
            "lead_captured",
            "in_progress",
            lead.intentScore,
            lead.language || "es",
            nowIso,
            nowIso,
            JSON.stringify(leadMetadata)
          );

          syncRegistryFromLead(db, registryWs, {
            id: leadId,
            fullName: lead.fullName,
            linkedinUrl: lead.linkedinUrl,
            stage: "lead_captured",
            sequenceStatus: "in_progress",
            providerId: lead.providerId,
          });

          if (!cachedAvatar && resolvedAvatar && !resolvedAvatar.startsWith("/api/avatars/")) {
            avatarJobs.push({
              workspaceId,
              leadId,
              linkedinUrl: lead.linkedinUrl,
              providerId: lead.providerId,
              sourceUrl: resolvedAvatar,
            });
          }

          insertedCount++;
        }

        if (insertedCount > 0) {
          const countRow = db
            .prepare("SELECT COUNT(*) AS total FROM crm_leads_360 WHERE workspace_id = ? AND list_id = ?")
            .get(workspaceId, listId) as { total: number } | undefined;
          const totalInList = Number(countRow?.total || 0);
          db.prepare("UPDATE crm_lead_lists SET leads_count = ?, updated_at = ? WHERE id = ? AND workspace_id = ?").run(
            totalInList,
            nowIso,
            listId,
            workspaceId
          );
        }
      })();

      if (avatarJobs.length > 0) {
        scheduleAvatarCaching(avatarJobs);
      }
    }
  }

  // Actualizar timestamp y conteo del monitor en signal_monitors
  const nextTotalLeads = Number(monitor.leads_count || 0) + insertedCount;
  const updatedMeta = {
    ...meta,
    lastScanAt: timeLabel,
    lastScanAtIso: nowIso,
    leadsCapturedCount: signalLevel === "level_1" ? nextTotalLeads : meta.leadsCapturedCount,
    leadsIdentifiedCount: signalLevel !== "level_1" ? nextTotalLeads : meta.leadsIdentifiedCount,
  };
  db.prepare(
    `UPDATE signal_monitors
     SET leads_count = ?, last_scan_at = ?, last_scan_at_iso = ?, updated_at = ?, metadata_json = ?
     WHERE id = ? AND workspace_id = ?`
  ).run(nextTotalLeads, timeLabel, nowIso, nowIso, JSON.stringify(updatedMeta), monitor.id, workspaceId);

  return insertedCount;
}

async function harvestLevel1Monitor(
  db: Database.Database,
  workspaceId: string,
  accountId: string,
  monitor: SignalMonitorRow,
  meta: Record<string, any>,
  batchCap: number
): Promise<number> {
  const postUrl = String(meta.postUrl || "").trim();
  const postId = extractActivityUrn(postUrl);
  if (!postId) {
    return persistHarvestedLeadsToCrm(db, {
      workspaceId,
      monitor,
      meta,
      candidates: [],
      signalLevel: "level_1",
      signalSourceLabel: `Mis Posts: ${monitor.title}`,
      listId: `list-sig-n1-${monitor.id}`,
      listName: `[Signal N1] ${monitor.title}`,
    });
  }

  const savedCursor = getPostCursor(db, workspaceId, monitor.id, postId);
  if (savedCursor?.exhausted) {
    return persistHarvestedLeadsToCrm(db, {
      workspaceId,
      monitor,
      meta,
      candidates: [],
      signalLevel: "level_1",
      signalSourceLabel: `Mis Posts: ${monitor.title}`,
      listId: `list-sig-n1-${monitor.id}`,
      listName: `[Signal N1] ${monitor.title}`,
    });
  }

  const res = await unipile
    .getPostComments(postId, accountId, Math.min(HARVEST_PAGE_SIZE, batchCap), savedCursor?.commentsCursor || undefined)
    .catch(() => ({ items: [], cursor: null }));

  const rawComments = Array.isArray(res?.items) ? res.items : [];
  const nextCursor = res?.cursor || null;
  const kwRaw = normalizeText(String(meta.keyword || ""));
  const keywords = kwRaw
    .split(/[,;]+/)
    .map((k) => k.trim())
    .filter(Boolean);

  const candidates: HarvestCandidateLead[] = [];
  for (const c of rawComments as any[]) {
    if (candidates.length >= batchCap) break;
    const text = String(c.text || "");
    if (keywords.length > 0 && !keywords.some((k) => normalizeText(text).includes(k))) {
      continue;
    }
    const details = c.author_details || {};
    const authorObj = typeof c.author === "object" && c.author !== null ? c.author : {};
    const fullName =
      (typeof c.author === "string" ? c.author.trim() : "") ||
      details.name ||
      authorObj.name ||
      [details.first_name || authorObj.first_name, details.last_name || authorObj.last_name].filter(Boolean).join(" ") ||
      "Contacto en LinkedIn";
    const headline = details.headline || authorObj.headline || "";
    const linkedinUrl =
      details.profile_url ||
      authorObj.profile_url ||
      (details.public_identifier
        ? `https://www.linkedin.com/in/${details.public_identifier}`
        : authorObj.public_identifier
        ? `https://www.linkedin.com/in/${authorObj.public_identifier}`
        : "");

    if (!linkedinUrl) continue;

    candidates.push({
      providerId: details.id || authorObj.id,
      fullName,
      headline,
      linkedinUrl,
      avatarUrl: extractUnipilePictureUrl(details, authorObj),
      signalSnippet: `Comentó "${text.slice(0, 120)}" en tu publicación`,
      signalType: "comment",
      intentLevel: "high",
      intentScore: 95,
      sourcePostId: postId,
      sourceCommentId: c.id || undefined,
      leadCommentText: text,
      sourcePostUrl: postUrl,
      sourcePostTitle: monitor.title,
      language: detectLeadLanguage({ fullName, headline, linkedinUrl, signalSnippet: text }),
    });
  }

  savePostCursor(db, {
    workspaceId,
    monitorId: monitor.id,
    postId,
    postLabel: monitor.title.slice(0, 120),
    commentsCursor: nextCursor,
    reactionsCursor: savedCursor?.reactionsCursor || null,
    totalAvailable: Math.max(savedCursor?.totalAvailable || 0, rawComments.length),
    newlyHarvested: rawComments.length,
    exhausted: !nextCursor && (rawComments.length > 0 || Boolean(savedCursor)),
  });

  return persistHarvestedLeadsToCrm(db, {
    workspaceId,
    monitor,
    meta,
    candidates,
    signalLevel: "level_1",
    signalSourceLabel: `Mis Posts: ${monitor.title}`,
    listId: `list-sig-n1-${monitor.id}`,
    listName: `[Signal N1] ${monitor.title}`,
  });
}

async function harvestLevel2Monitor(
  db: Database.Database,
  workspaceId: string,
  accountId: string,
  monitor: SignalMonitorRow,
  meta: Record<string, any>,
  batchCap: number
): Promise<number> {
  const competitorUrl = String(meta.competitorUrl || "").trim();
  const competitorName = String(meta.competitorName || monitor.title || "Competidor").trim();
  if (!competitorUrl) return 0;

  let identifier = extractIdentifierFromUrl(competitorUrl);
  const isCompany = !competitorUrl.includes("/in/");

  if (isCompany && !/^\d+$/.test(identifier)) {
    const compProfile = await unipile.getCompanyProfile({ account_id: accountId, identifier }).catch(() => null);
    if (compProfile && /^\d+$/.test(String((compProfile as any).id || ""))) {
      identifier = String((compProfile as any).id);
    }
  } else if (!isCompany) {
    const userProfile = await unipile.resolveProfile(identifier, accountId).catch(() => null);
    if (userProfile?.provider_id) {
      identifier = userProfile.provider_id;
    }
  }

  let posts: any[] = [];
  try {
    const postsRes: any = await unipile.getUserPosts({ account_id: accountId, identifier, limit: 10 });
    posts = Array.isArray(postsRes) ? postsRes : Array.isArray(postsRes?.items) ? postsRes.items : [];
  } catch {
    posts = [];
  }

  if (posts.length === 0) {
    const searchRes = await unipile
      .searchLinkedIn({ account_id: accountId, category: "posts", keywords: competitorName || identifier, limit: 10 })
      .catch(() => ({ items: [] }));
    posts = Array.isArray(searchRes?.items) ? searchRes.items : [];
  }

  const rawKeywords = Array.isArray(meta.keywordsFilter)
    ? meta.keywordsFilter
    : typeof meta.keywordsFilter === "string"
    ? meta.keywordsFilter.split(",")
    : [];
  const keywordsFilter = rawKeywords.map((k: string) => normalizeText(String(k || "").trim())).filter(Boolean);
  const minComments = Math.max(0, Number(meta.minCommentThreshold) || 0);
  const excludeEmployees = meta.excludeAuthorEmployees !== false;
  const interactionTypes: string[] = Array.isArray(meta.interactionTypes) ? meta.interactionTypes : ["comments"];
  const wantsComments = interactionTypes.includes("comments");
  const wantsLikes = interactionTypes.includes("likes");

  let matchingPosts =
    keywordsFilter.length > 0
      ? posts.filter((p) => keywordsFilter.some((kw) => normalizeText(String(p.text || "")).includes(kw)))
      : posts;

  if (minComments > 0) {
    matchingPosts = matchingPosts.filter(
      (p) => Number(p.comments_count ?? p.comment_counter ?? p.num_comments ?? 0) >= minComments
    );
  }

  const rotatedPosts = orderPostsRoundRobin(
    db,
    workspaceId,
    monitor.id,
    matchingPosts,
    (p) => String(p.id || p.post_id || "")
  );

  const candidatesMap = new Map<string, HarvestCandidateLead>();
  const targetEntities = [competitorName, identifier].filter((x) => x && x.length >= 2);

  for (let i = 0; i < Math.min(rotatedPosts.length, 4); i++) {
    if (candidatesMap.size >= batchCap) break;
    const post = rotatedPosts[i];
    if (i > 0) await new Promise((r) => setTimeout(r, 300));

    const postIdStr = String(post.id || post.post_id || "").trim();
    if (!postIdStr) continue;
    const savedCursor = getPostCursor(db, workspaceId, monitor.id, postIdStr);
    if (savedCursor?.exhausted) continue;

    let nextCommentsCursor: string | null = savedCursor?.commentsCursor || null;
    let nextReactionsCursor: string | null = savedCursor?.reactionsCursor || null;
    let commentsQueried = false;
    let reactionsQueried = false;
    let cItems: any[] = [];
    let rItems: any[] = [];

    const commentsDoneAlready = !wantsComments || (Boolean(savedCursor) && !savedCursor?.commentsCursor);
    const reactionsDoneAlready = !wantsLikes || (Boolean(savedCursor) && !savedCursor?.reactionsCursor);

    if (wantsComments && !commentsDoneAlready && candidatesMap.size < batchCap) {
      const cRes = await unipile
        .getPostComments(post.id, accountId, Math.min(HARVEST_PAGE_SIZE, batchCap - candidatesMap.size), savedCursor?.commentsCursor || undefined)
        .catch(() => ({ items: [], cursor: null }));
      cItems = cRes.items || [];
      nextCommentsCursor = cRes.cursor || null;
      commentsQueried = true;

      for (const comment of cItems) {
        if (candidatesMap.size >= batchCap) break;
        const author = comment.author;
        if (!author?.id || candidatesMap.has(author.id)) continue;
        const fullName = author.name || [author.first_name, author.last_name].filter(Boolean).join(" ") || "Miembro de LinkedIn";
        const headline = author.headline || "";
        if (excludeEmployees && isAuthorEmployeeOrAffiliate({ fullName, headline }, targetEntities)) continue;
        const linkedinUrl = author.profile_url || (author.public_identifier ? `https://www.linkedin.com/in/${author.public_identifier}` : "");
        if (!linkedinUrl) continue;

        candidatesMap.set(author.id, {
          providerId: author.id,
          fullName,
          headline,
          linkedinUrl,
          avatarUrl: extractUnipilePictureUrl(author, comment.author_details),
          signalSnippet: `Comentó en post de ${competitorName}: "${String(comment.text || "").slice(0, 110)}"`,
          signalType: "comment",
          intentLevel: "medium_high",
          intentScore: 90,
          sourcePostId: postIdStr,
          sourceCommentId: comment.id || undefined,
          leadCommentText: String(comment.text || ""),
          sourceAuthorName: competitorName,
          language: detectLeadLanguage({ fullName, headline, linkedinUrl, competitorName }),
        });
      }
    }

    if (wantsLikes && !reactionsDoneAlready && candidatesMap.size < batchCap) {
      const rRes = await unipile
        .getPostReactions(post.id, accountId, Math.min(HARVEST_PAGE_SIZE, batchCap - candidatesMap.size), savedCursor?.reactionsCursor || undefined)
        .catch(() => ({ items: [], cursor: null }));
      rItems = rRes.items || [];
      nextReactionsCursor = rRes.cursor || null;
      reactionsQueried = true;

      for (const reaction of rItems) {
        if (candidatesMap.size >= batchCap) break;
        const author = reaction.author;
        if (!author?.id || candidatesMap.has(author.id)) continue;
        const fullName = author.name || "Miembro de LinkedIn";
        const headline = author.headline || "";
        if (excludeEmployees && isAuthorEmployeeOrAffiliate({ fullName, headline }, targetEntities)) continue;
        const linkedinUrl = author.profile_url || (author.public_identifier ? `https://www.linkedin.com/in/${author.public_identifier}` : "");
        if (!linkedinUrl) continue;

        candidatesMap.set(author.id, {
          providerId: author.id,
          fullName,
          headline,
          linkedinUrl,
          avatarUrl: extractUnipilePictureUrl(author, reaction.author_details),
          signalSnippet: `Reaccionó al post de ${competitorName}`,
          signalType: "reaction",
          intentLevel: "medium",
          intentScore: 80,
          sourcePostId: postIdStr,
          sourceAuthorName: competitorName,
          language: detectLeadLanguage({ fullName, headline, linkedinUrl, competitorName }),
        });
      }
    }

    const totalAvailable = Math.max(
      Number(post.comments_count ?? post.num_comments ?? 0) + Number(post.reactions_count ?? post.num_likes ?? 0),
      cItems.length + rItems.length
    );
    const isExhausted =
      (!wantsComments || (commentsQueried && !nextCommentsCursor) || commentsDoneAlready) &&
      (!wantsLikes || (reactionsQueried && !nextReactionsCursor) || reactionsDoneAlready) &&
      (cItems.length > 0 || rItems.length > 0 || Boolean(savedCursor));

    savePostCursor(db, {
      workspaceId,
      monitorId: monitor.id,
      postId: postIdStr,
      postLabel: String(post.text || competitorName).slice(0, 120),
      commentsCursor: nextCommentsCursor,
      reactionsCursor: nextReactionsCursor,
      totalAvailable,
      newlyHarvested: cItems.length + rItems.length,
      exhausted: isExhausted,
    });
  }

  return persistHarvestedLeadsToCrm(db, {
    workspaceId,
    monitor,
    meta,
    candidates: Array.from(candidatesMap.values()),
    signalLevel: "level_2",
    signalSourceLabel: `Competencia: ${competitorName}`,
    listId: `list-sig-n2-${monitor.id}`,
    listName: `[Signal N2] ${competitorName}`,
  });
}

async function harvestLevel3GlobalMonitor(
  db: Database.Database,
  workspaceId: string,
  accountId: string,
  monitor: SignalMonitorRow,
  meta: Record<string, any>,
  batchCap: number
): Promise<number> {
  const searchQuery = String(meta.searchQuery || monitor.title || "").trim();
  if (!searchQuery) return 0;

  const primaryTerm = searchQuery.split(/[,;]+/)[0]?.trim() || searchQuery;
  const minReactions = Math.max(5, Number(meta.minPostReactions) || 15);
  const timePeriod = String(meta.timePeriod || "past_week");
  const datePosted =
    timePeriod === "past_24h" ? "PAST_24H" : timePeriod === "past_week" ? "PAST_WEEK" : "PAST_MONTH";

  const searchRes = await unipile
    .searchLinkedIn({
      account_id: accountId,
      category: "posts",
      keywords: primaryTerm,
      date_posted: datePosted,
      limit: 15,
    } as any)
    .catch(() => ({ items: [] }));

  const rawPosts: any[] = Array.isArray(searchRes?.items) ? (searchRes.items as any[]) : [];
  const qualified: any[] = rawPosts
    .filter((post: any) => {
      const text = String(post.text || "").trim();
      if (text.length < 35) return false;
      const authorName = typeof post.author === "object" ? post.author?.name || "" : String(post.author || "");
      const authorHeadline = typeof post.author === "object" ? post.author?.headline || "" : "";
      const authorPubId = typeof post.author === "object" ? post.author?.public_identifier || "" : "";
      if (isJobRelatedPost(text, authorHeadline)) return false;
      if (isFreelanceOrServiceSpam(text, authorHeadline)) return false;
      if (isExcludedCorporateAuthor(authorName, authorPubId)) return false;

      const comments = Number(post.comment_counter ?? post.comments_count ?? 0);
      const reactions = Number(post.reaction_counter ?? post.reactions_count ?? 0);
      return comments >= minReactions || reactions + comments * 2 >= minReactions * 2;
    })
    .sort((a: any, b: any) => {
      const ac = Number(a.comment_counter ?? a.comments_count ?? 0);
      const bc = Number(b.comment_counter ?? b.comments_count ?? 0);
      return bc - ac;
    });

  const globalMonitorId = `global:${normalizeText(primaryTerm).slice(0, 60)}`;
  const resolvePostId = (p: any) =>
    String(
      p.social_id ||
        (p.id && String(p.id).startsWith("urn:") ? p.id : p.id ? `urn:li:ugcPost:${p.id}` : p.share_url || "")
    );

  const rotated = orderPostsRoundRobin(db, workspaceId, globalMonitorId, qualified, resolvePostId);
  const candidatesMap = new Map<string, HarvestCandidateLead>();

  for (let i = 0; i < Math.min(rotated.length, 4); i++) {
    if (candidatesMap.size >= batchCap) break;
    const post = rotated[i];
    if (i > 0) await new Promise((r) => setTimeout(r, 300));

    const postId = resolvePostId(post);
    if (!postId) continue;
    const savedCursor = getPostCursor(db, workspaceId, globalMonitorId, postId);
    if (savedCursor?.exhausted) continue;

    const cRes = await unipile
      .getPostComments(postId, accountId, Math.min(HARVEST_PAGE_SIZE, batchCap - candidatesMap.size), savedCursor?.commentsCursor || undefined)
      .catch(() => ({ items: [], cursor: null }));
    const cItems = cRes.items || [];
    const nextCursor = cRes.cursor || null;

    const postAuthorName = typeof post.author === "string" ? post.author : post.author?.name || "";
    const targetEntities = [postAuthorName].filter(Boolean);

    for (const c of cItems as any[]) {
      if (candidatesMap.size >= batchCap) break;
      const details = c.author_details || {};
      const authorObj = typeof c.author === "object" && c.author !== null ? c.author : {};
      const authorId = details.id || authorObj.id || c.author_id;
      if (!authorId || candidatesMap.has(authorId)) continue;

      const fullName =
        (typeof c.author === "string" ? c.author.trim() : "") ||
        details.name ||
        authorObj.name ||
        "Decisor en LinkedIn";
      const headline = details.headline || authorObj.headline || "";
      if (targetEntities.length > 0 && isAuthorEmployeeOrAffiliate({ fullName, headline }, targetEntities)) {
        continue;
      }

      const linkedinUrl =
        details.profile_url ||
        authorObj.profile_url ||
        (details.public_identifier
          ? `https://www.linkedin.com/in/${details.public_identifier}`
          : authorObj.public_identifier
          ? `https://www.linkedin.com/in/${authorObj.public_identifier}`
          : "");
      if (!linkedinUrl) continue;

      candidatesMap.set(authorId, {
        providerId: authorId,
        fullName,
        headline,
        linkedinUrl,
        avatarUrl: extractUnipilePictureUrl(details, authorObj),
        signalSnippet: `Comentó sobre ${primaryTerm}: "${String(c.text || "").slice(0, 110)}"`,
        signalType: "comment",
        intentLevel: "medium_high",
        intentScore: 90,
        sourcePostId: postId,
        sourceCommentId: c.id || undefined,
        leadCommentText: String(c.text || ""),
        sourcePostUrl: post.share_url,
        sourcePostTitle: String(post.text || primaryTerm).slice(0, 100),
        sourceAuthorName: postAuthorName || "Autor en LinkedIn",
        language: detectLeadLanguage({ fullName, headline, linkedinUrl, signalSnippet: String(c.text || "") }),
      });
    }

    savePostCursor(db, {
      workspaceId,
      monitorId: globalMonitorId,
      postId,
      postLabel: String(post.text || primaryTerm).slice(0, 120),
      commentsCursor: nextCursor,
      reactionsCursor: savedCursor?.reactionsCursor || null,
      totalAvailable: Math.max(Number(post.comment_counter ?? post.comments_count ?? 0), cItems.length),
      newlyHarvested: cItems.length,
      exhausted: !nextCursor && (cItems.length > 0 || Boolean(savedCursor)),
    });
  }

  return persistHarvestedLeadsToCrm(db, {
    workspaceId,
    monitor,
    meta,
    candidates: Array.from(candidatesMap.values()),
    signalLevel: "level_4",
    signalSourceLabel: `Global: ${primaryTerm}`,
    listId: `list-sig-n4-${monitor.id}`,
    listName: `[Signal N4] ${primaryTerm}`,
  });
}

/**
 * Ejecuta un ciclo autónomo de cosecha progresiva Round-Robin en Signal Radar
 * para todos los workspaces activos, sin requerir que el navegador esté abierto.
 */
export async function executeSignalRadarCronTick(
  scopedWorkspaceId?: string
): Promise<SignalRadarCronResult> {
  if (globalSignalWorker.__inhubSignalRadarCronRunning) {
    return {
      ok: true,
      workspacesProcessed: 0,
      monitorsScanned: 0,
      leadsHarvested: 0,
      skippedQueueFull: 0,
      skippedBudget: 0,
      skippedNoAccount: 0,
      skippedBecauseBusy: true,
    };
  }

  if (!unipile.isConfigured()) {
    return {
      ok: true,
      workspacesProcessed: 0,
      monitorsScanned: 0,
      leadsHarvested: 0,
      skippedQueueFull: 0,
      skippedBudget: 0,
      skippedNoAccount: 0,
      skippedUnipileNotConfigured: true,
    };
  }

  globalSignalWorker.__inhubSignalRadarCronRunning = true;

  const result: SignalRadarCronResult = {
    ok: true,
    workspacesProcessed: 0,
    monitorsScanned: 0,
    leadsHarvested: 0,
    skippedQueueFull: 0,
    skippedBudget: 0,
    skippedNoAccount: 0,
  };

  try {
    const db = getSocialSellingDb();
    const wsRows = scopedWorkspaceId
      ? [{ workspace_id: scopedWorkspaceId }]
      : (db
          .prepare(
            `SELECT DISTINCT workspace_id
             FROM signal_monitors
             WHERE status = 'active' AND level IN ('level_1', 'level_2', 'level_4')`
          )
          .all() as Array<{ workspace_id: string }>);

    const nowMs = Date.now();

    for (const { workspace_id: ws } of wsRows) {
      if (!ws || isWorkspaceSuspendedOrCancelled(db, ws)) continue;

      if (getPendingQueueCount(db, ws) >= QUEUE_FULL_THRESHOLD) {
        result.skippedQueueFull++;
        continue;
      }

      const accountId = resolveWorkspaceAccountId(db, ws);
      if (!accountId) {
        result.skippedNoAccount++;
        continue;
      }

      const budget = getAccountDailyHarvest(db, ws, accountId);
      if (budget.remaining <= 0) {
        result.skippedBudget++;
        continue;
      }

      const monitors = db
        .prepare(
          `SELECT id, workspace_id, level, title, status, leads_count, last_scan_at, last_scan_at_iso, metadata_json
           FROM signal_monitors
           WHERE workspace_id = ? AND status = 'active' AND level IN ('level_1', 'level_2', 'level_4')
           ORDER BY COALESCE(last_scan_at_iso, '') ASC`
        )
        .all(ws) as SignalMonitorRow[];

      // Elegir el primer monitor que cumplió el cooldown de 4 horas
      const eligible = monitors.find((m) => {
        let meta: Record<string, any> = {};
        try {
          meta = m.metadata_json ? JSON.parse(m.metadata_json) : {};
        } catch {
          meta = {};
        }
        if (meta.scanFrequency === "manual") return false;
        const lastIso = m.last_scan_at_iso || meta.lastScanAtIso;
        if (!lastIso) return true;
        const lastMs = Date.parse(String(lastIso));
        return !Number.isFinite(lastMs) || nowMs - lastMs >= MONITOR_COOLDOWN_MS;
      });

      if (!eligible) continue;

      let meta: Record<string, any> = {};
      try {
        meta = eligible.metadata_json ? JSON.parse(eligible.metadata_json) : {};
      } catch {
        meta = {};
      }

      const batchCap = Math.min(HARVEST_PAGE_SIZE, budget.remaining);
      let harvested = 0;

      try {
        if (eligible.level === "level_1") {
          harvested = await harvestLevel1Monitor(db, ws, accountId, eligible, meta, batchCap);
        } else if (eligible.level === "level_2") {
          harvested = await harvestLevel2Monitor(db, ws, accountId, eligible, meta, batchCap);
        } else if (eligible.level === "level_4") {
          harvested = await harvestLevel3GlobalMonitor(db, ws, accountId, eligible, meta, batchCap);
        }

        if (harvested > 0) {
          incrementAccountDailyHarvest(db, ws, accountId, harvested);
        }

        result.workspacesProcessed++;
        result.monitorsScanned++;
        result.leadsHarvested += harvested;
      } catch (err) {
        console.warn(`[SignalRadar Cron] Error cosechando monitor ${eligible.id} (ws=${ws}):`, err);
      }
    }
  } finally {
    globalSignalWorker.__inhubSignalRadarCronRunning = false;
  }

  return result;
}
