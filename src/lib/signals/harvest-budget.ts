import "server-only";
import type Database from "better-sqlite3";
import { getEffectiveDailyLimit } from "@/lib/campaigns/weekly-pacing";

export const DEFAULT_DAILY_HARVEST_LIMIT = 50;
export const QUEUE_FULL_THRESHOLD = 50;
export const DEFAULT_DAILY_PROSPECT_LIMIT = 20;
export const HARVEST_PAGE_SIZE = 25;

export interface WorkspaceHarvestStatus {
  monitoredPostsCount: number;
  totalPotentialLeads: number;
  totalHarvestedFromPosts: number;
  pendingToHarvest: number;
  harvestedToday: number;
  dailyHarvestLimit: number;
  queueReadyCount: number;
  inSequenceCount: number;
  prospectedToday: number;
  dailyProspectLimit: number;
  queuePausedByBuffer: boolean;
}

function cleanAcc(id?: string | null): string {
  return (id || "").trim().replace(/^acc-li-/, "");
}

export function getAccountDailyHarvest(
  db: Database.Database,
  workspaceId: string,
  accountId: string,
  today: string = new Date().toISOString().slice(0, 10)
): { leadsHarvested: number; dailyLimit: number; remaining: number } {
  const cleanId = cleanAcc(accountId) || "default";
  const row = db
    .prepare(
      `SELECT leads_harvested, daily_limit FROM account_daily_harvest_v1
       WHERE workspace_id = ? AND account_id = ? AND action_date = ?`
    )
    .get(workspaceId, cleanId, today) as
    | { leads_harvested: number; daily_limit: number }
    | undefined;

  const harvested = row?.leads_harvested || 0;
  const limit = row?.daily_limit || DEFAULT_DAILY_HARVEST_LIMIT;
  return {
    leadsHarvested: harvested,
    dailyLimit: limit,
    remaining: Math.max(0, limit - harvested),
  };
}

export function incrementAccountDailyHarvest(
  db: Database.Database,
  workspaceId: string,
  accountId: string,
  count: number,
  dailyLimit: number = DEFAULT_DAILY_HARVEST_LIMIT
): void {
  if (count <= 0) return;
  const cleanId = cleanAcc(accountId) || "default";
  const nowIso = new Date().toISOString();
  const today = nowIso.slice(0, 10);

  db.prepare(
    `INSERT INTO account_daily_harvest_v1 (
       workspace_id, account_id, action_date, leads_harvested, daily_limit, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(workspace_id, account_id, action_date) DO UPDATE SET
       leads_harvested = account_daily_harvest_v1.leads_harvested + excluded.leads_harvested,
       updated_at = excluded.updated_at`
  ).run(workspaceId, cleanId, today, count, dailyLimit, nowIso);
}

export function getPendingQueueCount(db: Database.Database, workspaceId: string): number {
  const row = db
    .prepare(
      "SELECT COUNT(*) AS total FROM crm_leads_360 WHERE workspace_id = ? AND stage = 'lead_captured'"
    )
    .get(workspaceId) as { total: number } | undefined;
  return Number(row?.total || 0);
}

export function getPostCursor(
  db: Database.Database,
  workspaceId: string,
  monitorId: string,
  postId: string
): {
  commentsCursor: string | null;
  reactionsCursor: string | null;
  totalAvailable: number;
  harvestedCount: number;
  exhausted: boolean;
  lastHarvestAt: string | null;
} | null {
  const row = db
    .prepare(
      `SELECT comments_cursor, reactions_cursor, total_available, harvested_count, exhausted, last_harvest_at
       FROM post_harvest_cursors_v1
       WHERE workspace_id = ? AND monitor_id = ? AND post_id = ?`
    )
    .get(workspaceId, monitorId, postId) as
    | {
        comments_cursor: string | null;
        reactions_cursor: string | null;
        total_available: number;
        harvested_count: number;
        exhausted: number;
        last_harvest_at: string | null;
      }
    | undefined;

  if (!row) return null;
  return {
    commentsCursor: row.comments_cursor || null,
    reactionsCursor: row.reactions_cursor || null,
    totalAvailable: Number(row.total_available || 0),
    harvestedCount: Number(row.harvested_count || 0),
    exhausted: Boolean(row.exhausted),
    lastHarvestAt: row.last_harvest_at || null,
  };
}

/**
 * Ordena posts en modo rotativo (Round-Robin):
 * 1. Excluye posts ya agotados (exhausted = 1).
 * 2. Prioriza posts nunca cosechados.
 * 3. Ordena los ya cosechados por `last_harvest_at ASC` (el que lleva más tiempo esperando turno va primero).
 */
export function orderPostsRoundRobin<T>(
  db: Database.Database,
  workspaceId: string,
  monitorId: string,
  posts: T[],
  getPostId: (post: T) => string
): T[] {
  if (posts.length === 0) return [];

  const rows = db
    .prepare(
      `SELECT post_id, exhausted, last_harvest_at
       FROM post_harvest_cursors_v1
       WHERE workspace_id = ? AND monitor_id = ?`
    )
    .all(workspaceId, monitorId) as Array<{
    post_id: string;
    exhausted: number;
    last_harvest_at: string | null;
  }>;

  const cursorMap = new Map<string, { exhausted: boolean; lastHarvestAt: string | null }>();
  for (const r of rows) {
    cursorMap.set(r.post_id, {
      exhausted: Boolean(r.exhausted),
      lastHarvestAt: r.last_harvest_at || null,
    });
  }

  return posts
    .map((post, idx) => {
      const id = getPostId(post);
      const cursor = id ? cursorMap.get(id) : undefined;
      return { post, idx, cursor };
    })
    .filter((entry) => !entry.cursor?.exhausted)
    .sort((a, b) => {
      const aTime = a.cursor?.lastHarvestAt || null;
      const bTime = b.cursor?.lastHarvestAt || null;
      if (!aTime && bTime) return -1;
      if (aTime && !bTime) return 1;
      if (aTime && bTime && aTime !== bTime) {
        return aTime < bTime ? -1 : 1;
      }
      return a.idx - b.idx;
    })
    .map((entry) => entry.post);
}

export function savePostCursor(
  db: Database.Database,
  params: {
    workspaceId: string;
    monitorId: string;
    postId: string;
    postLabel?: string | null;
    commentsCursor?: string | null;
    reactionsCursor?: string | null;
    totalAvailable: number;
    newlyHarvested: number;
    exhausted: boolean;
  }
): void {
  const nowIso = new Date().toISOString();
  db.prepare(
    `INSERT INTO post_harvest_cursors_v1 (
       workspace_id, monitor_id, post_id, post_label, comments_cursor, reactions_cursor,
       total_available, harvested_count, exhausted, last_harvest_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(workspace_id, monitor_id, post_id) DO UPDATE SET
       post_label = COALESCE(excluded.post_label, post_harvest_cursors_v1.post_label),
       comments_cursor = excluded.comments_cursor,
       reactions_cursor = excluded.reactions_cursor,
       total_available = MAX(post_harvest_cursors_v1.total_available, excluded.total_available),
       harvested_count = post_harvest_cursors_v1.harvested_count + excluded.harvested_count,
       exhausted = excluded.exhausted,
       last_harvest_at = excluded.last_harvest_at`
  ).run(
    params.workspaceId,
    params.monitorId,
    params.postId,
    params.postLabel || null,
    params.commentsCursor || null,
    params.reactionsCursor || null,
    Math.max(0, params.totalAvailable),
    Math.max(0, params.newlyHarvested),
    params.exhausted ? 1 : 0,
    nowIso
  );
}

export function getWorkspaceHarvestStatus(
  db: Database.Database,
  workspaceId: string
): WorkspaceHarvestStatus {
  const today = new Date().toISOString().slice(0, 10);

  const postStats = db
    .prepare(
      `SELECT
         COUNT(*) AS posts_count,
         COALESCE(SUM(total_available), 0) AS total_potential,
         COALESCE(SUM(harvested_count), 0) AS total_harvested,
         COALESCE(SUM(CASE WHEN exhausted = 0 AND total_available > harvested_count THEN total_available - harvested_count ELSE 0 END), 0) AS pending_harvest
       FROM post_harvest_cursors_v1
       WHERE workspace_id = ?`
    )
    .get(workspaceId) as
    | {
        posts_count: number;
        total_potential: number;
        total_harvested: number;
        pending_harvest: number;
      }
    | undefined;

  const accRows = db
    .prepare("SELECT id, unipile_account_id, status FROM linkedin_accounts_v2 WHERE workspace_id = ?")
    .all(workspaceId) as Array<{ id: string; unipile_account_id: string | null; status: string }>;

  const healthyAccounts = accRows.filter((a) => {
    const st = String(a.status || "").toUpperCase();
    return st === "OK" || st === "CONNECTED";
  });
  const activeAccountsCount = Math.max(1, healthyAccounts.length || accRows.length);

  const harvestTodayRow = db
    .prepare(
      `SELECT COALESCE(SUM(leads_harvested), 0) AS total
       FROM account_daily_harvest_v1
       WHERE workspace_id = ? AND action_date = ?`
    )
    .get(workspaceId, today) as { total: number } | undefined;

  const queueReadyCount = getPendingQueueCount(db, workspaceId);

  const inSeqRow = db
    .prepare(
      `SELECT COUNT(*) AS total FROM crm_leads_360
       WHERE workspace_id = ? AND sequence_status = 'in_progress' AND stage = 'in_sequence'`
    )
    .get(workspaceId) as { total: number } | undefined;

  let prospectedToday = 0;
  const cleanIds = Array.from(
    new Set(accRows.map((a) => cleanAcc(a.unipile_account_id || a.id)).filter(Boolean))
  );
  if (cleanIds.length > 0) {
    const placeholders = cleanIds.map(() => "?").join(", ");
    const pacingRow = db
      .prepare(
        `SELECT COALESCE(SUM(invitations_sent + dms_sent + profiles_visited), 0) AS total
         FROM campaign_daily_pacing_v2
         WHERE action_date = ? AND account_id IN (${placeholders})`
      )
      .get(today, ...cleanIds) as { total: number } | undefined;
    prospectedToday = Number(pacingRow?.total || 0);
  }

  const activeAccountIds = (healthyAccounts.length > 0 ? healthyAccounts : accRows)
    .map((a) => cleanAcc(a.unipile_account_id || a.id))
    .filter(Boolean);

  const dailyProspectLimit =
    activeAccountIds.length > 0
      ? activeAccountIds.reduce(
          (sum, accId) =>
            sum +
            getEffectiveDailyLimit({
              accountId: accId,
              actionType: "connections",
              baseDailyLimit: DEFAULT_DAILY_PROSPECT_LIMIT,
            }),
          0
        )
      : getEffectiveDailyLimit({
          accountId: workspaceId,
          actionType: "connections",
          baseDailyLimit: DEFAULT_DAILY_PROSPECT_LIMIT,
        });

  return {
    monitoredPostsCount: Number(postStats?.posts_count || 0),
    totalPotentialLeads: Number(postStats?.total_potential || 0),
    totalHarvestedFromPosts: Number(postStats?.total_harvested || 0),
    pendingToHarvest: Number(postStats?.pending_harvest || 0),
    harvestedToday: Number(harvestTodayRow?.total || 0),
    dailyHarvestLimit: Math.max(DEFAULT_DAILY_HARVEST_LIMIT, activeAccountsCount * DEFAULT_DAILY_HARVEST_LIMIT),
    queueReadyCount,
    inSequenceCount: Number(inSeqRow?.total || 0),
    prospectedToday,
    dailyProspectLimit,
    queuePausedByBuffer: queueReadyCount >= QUEUE_FULL_THRESHOLD,
  };
}
