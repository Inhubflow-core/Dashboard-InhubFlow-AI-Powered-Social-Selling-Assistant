import "server-only";
import { randomUUID } from "node:crypto";
import type Database from "better-sqlite3";
import type { AuthenticatedSessionContext } from "@/lib/auth/session";
import { getMemberScopeContext } from "@/lib/auth/member-scope";

export type NotificationCategory =
  | "sdr_handoff"
  | "inbox_message"
  | "account_disconnected"
  | "sdr_approval"
  | "lead_signal"
  | "post_published"
  | "shield_alert";

export type NotificationSeverity = "urgent" | "high" | "info" | "success";

export interface WorkspaceNotification {
  id: string;
  workspaceId: string;
  targetUserId: string | null;
  targetAccountId: string | null;
  category: NotificationCategory;
  severity: NotificationSeverity;
  title: string;
  message: string;
  actionUrl: string | null;
  entityKey: string | null;
  isRead: boolean;
  createdAt: string;
}

const VALID_CATEGORIES = new Set<NotificationCategory>([
  "sdr_handoff",
  "inbox_message",
  "account_disconnected",
  "sdr_approval",
  "lead_signal",
  "post_published",
  "shield_alert",
]);

export function isValidNotificationCategory(val: string): val is NotificationCategory {
  return VALID_CATEGORIES.has(val as NotificationCategory);
}

function normalizeAccId(raw?: string | null): string {
  return (raw || "").trim().replace(/^acc-li-/, "");
}

function rowToNotification(row: any): WorkspaceNotification {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    targetUserId: row.target_user_id || null,
    targetAccountId: row.target_account_id || null,
    category: row.category as NotificationCategory,
    severity: (row.severity || "info") as NotificationSeverity,
    title: row.title,
    message: row.message,
    actionUrl: row.action_url || null,
    entityKey: row.entity_key || null,
    isRead: Boolean(row.is_read),
    createdAt: row.created_at,
  };
}

export function createNotification(
  db: Database.Database,
  params: {
    workspaceId: string;
    targetUserId?: string | null;
    targetAccountId?: string | null;
    category: NotificationCategory;
    severity?: NotificationSeverity;
    title: string;
    message: string;
    actionUrl?: string | null;
    entityKey?: string | null;
  }
): WorkspaceNotification | null {
  const ws = (params.workspaceId || "default").trim();
  const cleanAcc = params.targetAccountId ? normalizeAccId(params.targetAccountId) : null;
  const now = new Date();
  const nowIso = now.toISOString();

  if (params.entityKey) {
    const cutoffIso = new Date(now.getTime() - 120_000).toISOString();
    const recent = db
      .prepare(
        `SELECT id FROM workspace_notifications_v1
         WHERE workspace_id = ? AND category = ? AND entity_key = ? AND created_at >= ?
         LIMIT 1`
      )
      .get(ws, params.category, params.entityKey, cutoffIso);
    if (recent) return null;
  }

  const id = `notif-${randomUUID()}`;
  const severity: NotificationSeverity = params.severity || "info";

  db.prepare(
    `INSERT INTO workspace_notifications_v1 (
       id, workspace_id, target_user_id, target_account_id, category, severity,
       title, message, action_url, entity_key, is_read, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)`
  ).run(
    id,
    ws,
    params.targetUserId || null,
    cleanAcc,
    params.category,
    severity,
    params.title.slice(0, 160),
    params.message.slice(0, 320),
    params.actionUrl || null,
    params.entityKey || null,
    nowIso
  );

  // Mantener máximo las últimas 150 notificaciones por workspace
  db.prepare(
    `DELETE FROM workspace_notifications_v1
     WHERE workspace_id = ?
       AND id NOT IN (
         SELECT id FROM workspace_notifications_v1
         WHERE workspace_id = ?
         ORDER BY created_at DESC
         LIMIT 150
       )`
  ).run(ws, ws);

  return {
    id,
    workspaceId: ws,
    targetUserId: params.targetUserId || null,
    targetAccountId: cleanAcc,
    category: params.category,
    severity,
    title: params.title,
    message: params.message,
    actionUrl: params.actionUrl || null,
    entityKey: params.entityKey || null,
    isRead: false,
    createdAt: nowIso,
  };
}

function isRowVisibleForAuth(
  row: any,
  auth: Pick<AuthenticatedSessionContext, "isSuperAdmin" | "effectiveUser">,
  memberAliases: Set<string> | null
): boolean {
  if (auth.isSuperAdmin || auth.effectiveUser.role !== "member") return true;
  if (row.target_user_id && row.target_user_id === auth.effectiveUser.id) return true;
  if (row.target_account_id && memberAliases) {
    const raw = String(row.target_account_id).trim();
    const norm = normalizeAccId(raw);
    if (memberAliases.has(raw) || memberAliases.has(norm)) return true;
  }
  if (!row.target_user_id && !row.target_account_id) return true;
  return false;
}

export function listNotificationsForAuth(
  db: Database.Database,
  auth: Pick<AuthenticatedSessionContext, "isSuperAdmin" | "effectiveUser" | "workspaceId">,
  limit = 40
): {
  notifications: WorkspaceNotification[];
  unreadCount: number;
  urgentUnreadCount: number;
} {
  const rows = db
    .prepare(
      `SELECT * FROM workspace_notifications_v1
       WHERE workspace_id = ?
       ORDER BY created_at DESC
       LIMIT ?`
    )
    .all(auth.workspaceId, limit * 2) as any[];

  const isMember = !auth.isSuperAdmin && auth.effectiveUser.role === "member";
  const scope = isMember ? getMemberScopeContext(db, auth) : null;

  const visible = rows
    .filter((r) => isRowVisibleForAuth(r, auth, scope?.aliases || null))
    .slice(0, limit)
    .map(rowToNotification);

  let unreadCount = 0;
  let urgentUnreadCount = 0;
  for (const n of visible) {
    if (!n.isRead) {
      unreadCount += 1;
      if (n.severity === "urgent" || n.severity === "high") {
        urgentUnreadCount += 1;
      }
    }
  }

  return { notifications: visible, unreadCount, urgentUnreadCount };
}

export function markNotificationsRead(
  db: Database.Database,
  auth: Pick<AuthenticatedSessionContext, "isSuperAdmin" | "effectiveUser" | "workspaceId">,
  ids?: string[]
): number {
  if (ids && ids.length > 0) {
    const stmt = db.prepare(
      "UPDATE workspace_notifications_v1 SET is_read = 1 WHERE workspace_id = ? AND id = ?"
    );
    let updated = 0;
    const tx = db.transaction(() => {
      for (const id of ids) {
        if (typeof id === "string" && id.trim()) {
          updated += stmt.run(auth.workspaceId, id.trim()).changes;
        }
      }
    });
    tx();
    return updated;
  }

  const { notifications } = listNotificationsForAuth(db, auth, 150);
  const unreadIds = notifications.filter((n) => !n.isRead).map((n) => n.id);
  if (unreadIds.length === 0) return 0;

  const stmt = db.prepare(
    "UPDATE workspace_notifications_v1 SET is_read = 1 WHERE workspace_id = ? AND id = ?"
  );
  let updated = 0;
  const tx = db.transaction(() => {
    for (const id of unreadIds) {
      updated += stmt.run(auth.workspaceId, id).changes;
    }
  });
  tx();
  return updated;
}

export function deleteNotification(
  db: Database.Database,
  auth: Pick<AuthenticatedSessionContext, "workspaceId">,
  id: string
): boolean {
  const res = db
    .prepare("DELETE FROM workspace_notifications_v1 WHERE workspace_id = ? AND id = ?")
    .run(auth.workspaceId, id.trim());
  return res.changes > 0;
}
