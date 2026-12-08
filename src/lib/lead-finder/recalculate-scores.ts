import type Database from "better-sqlite3";
import {
  computeLeadFinderIcpScore,
  inferLeadFinderCriteriaFromList,
  type LeadIcpCriteriaInput,
} from "./icp-score";

interface LegacyLeadRow {
  id: string;
  list_id: string | null;
  intent_score: number;
  metadata_json: string | null;
}

interface ListRow {
  id: string;
  name: string | null;
  metadata_json: string | null;
}

/**
 * Recalcula de forma idempotente el Score ICP real (60-98) para los leads de Lead Finder
 * que quedaron con la puntuación por defecto (85) antes de la implementación del scoring real.
 */
export function recalculateLegacyLeadFinderScores(
  db: Database.Database,
  workspaceId: string,
  options?: { force?: boolean }
): { inspectedCount: number; updatedCount: number } {
  const force = Boolean(options?.force);

  const leadRows = (
    force
      ? db
          .prepare(
            "SELECT id, list_id, intent_score, metadata_json FROM crm_leads_360 WHERE workspace_id = ?"
          )
          .all(workspaceId)
      : db
          .prepare(
            "SELECT id, list_id, intent_score, metadata_json FROM crm_leads_360 WHERE workspace_id = ? AND intent_score = 85"
          )
          .all(workspaceId)
  ) as LegacyLeadRow[];

  if (leadRows.length === 0) {
    return { inspectedCount: 0, updatedCount: 0 };
  }

  const candidates: Array<{ row: LegacyLeadRow; meta: Record<string, any> }> = [];
  for (const row of leadRows) {
    let meta: Record<string, any> = {};
    try {
      meta = row.metadata_json ? JSON.parse(row.metadata_json) : {};
    } catch {
      meta = {};
    }

    const isLeadFinder =
      meta.signalLevel === "lead_finder" ||
      String(meta.signalSource || "")
        .toLowerCase()
        .includes("lead finder") ||
      row.id.startsWith("lead-lf-");

    if (!isLeadFinder) continue;
    if (!force && Number(meta.icpScoreVersion || 0) >= 2) continue;

    candidates.push({ row, meta });
  }

  if (candidates.length === 0) {
    return { inspectedCount: 0, updatedCount: 0 };
  }

  const listRows = db
    .prepare("SELECT id, name, metadata_json FROM crm_lead_lists WHERE workspace_id = ?")
    .all(workspaceId) as ListRow[];

  const criteriaByListId = new Map<string, LeadIcpCriteriaInput>();
  for (const lr of listRows) {
    let listMeta: Record<string, any> = {};
    try {
      listMeta = lr.metadata_json ? JSON.parse(lr.metadata_json) : {};
    } catch {
      listMeta = {};
    }
    criteriaByListId.set(
      lr.id,
      inferLeadFinderCriteriaFromList({
        name: listMeta.name ?? lr.name ?? undefined,
        description: listMeta.description,
        keywords: listMeta.keywords,
        searchCriteria: listMeta.searchCriteria,
      })
    );
  }

  const updateStmt = db.prepare(`
    UPDATE crm_leads_360
    SET intent_score = ?, metadata_json = ?, updated_at = ?
    WHERE id = ? AND workspace_id = ?
  `);

  const nowIso = new Date().toISOString();
  let updatedCount = 0;

  const tx = db.transaction(() => {
    for (const { row, meta } of candidates) {
      const listId = String(row.list_id || meta.listId || "").trim();
      const criteria =
        (listId ? criteriaByListId.get(listId) : undefined) ||
        inferLeadFinderCriteriaFromList({
          name: meta.listName,
          description: Array.isArray(meta.timeline) ? meta.timeline[0]?.detail : undefined,
        });

      const newScore = computeLeadFinderIcpScore(
        {
          title: meta.title,
          company: meta.company,
          location: meta.location,
          summary: Array.isArray(meta.timeline) ? meta.timeline[0]?.detail : undefined,
          email: meta.email,
          phone: meta.phone,
        },
        criteria
      );

      const nextMeta = {
        ...meta,
        intentScore: newScore,
        icpScoreVersion: 2,
      };

      updateStmt.run(newScore, JSON.stringify(nextMeta), nowIso, row.id, workspaceId);
      updatedCount += 1;
    }
  });

  tx();

  return {
    inspectedCount: candidates.length,
    updatedCount,
  };
}
