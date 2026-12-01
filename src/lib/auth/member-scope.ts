import "server-only";
import type Database from "better-sqlite3";
import type { AuthenticatedSessionContext } from "./session";

function normalizeAccId(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw.trim().replace(/^acc-li-/, "");
}

export function isScopedMember(
  auth: Pick<AuthenticatedSessionContext, "isSuperAdmin" | "effectiveUser">
): boolean {
  return !auth.isSuperAdmin && auth.effectiveUser.role === "member";
}

export interface MemberScopeContext {
  scoped: boolean;
  userId: string;
  primaryAccountId: string | null;
  aliases: Set<string>;
}

export function getMemberScopeContext(
  db: Database.Database,
  auth: Pick<AuthenticatedSessionContext, "isSuperAdmin" | "effectiveUser" | "workspaceId">
): MemberScopeContext {
  const scoped = isScopedMember(auth);
  const aliases = new Set<string>();
  const primaryAccountId = auth.effectiveUser.assignedAccountId || null;

  if (!scoped) {
    return {
      scoped: false,
      userId: auth.effectiveUser.id,
      primaryAccountId,
      aliases,
    };
  }

  if (primaryAccountId) {
    aliases.add(primaryAccountId);
    aliases.add(normalizeAccId(primaryAccountId));
  }

  const accRows = db
    .prepare(
      "SELECT id, unipile_account_id, payload_json FROM linkedin_accounts_v2 WHERE workspace_id = ?"
    )
    .all(auth.workspaceId) as Array<{
    id: string;
    unipile_account_id: string | null;
    payload_json: string;
  }>;

  for (const row of accRows) {
    let assignedUserId = "";
    try {
      const parsed = JSON.parse(row.payload_json) as { assignedUserId?: string };
      assignedUserId = parsed.assignedUserId || "";
    } catch {
      assignedUserId = "";
    }

    const rowNorm = normalizeAccId(row.id);
    const uniNorm = normalizeAccId(row.unipile_account_id);
    const matchesAssigned =
      assignedUserId === auth.effectiveUser.id ||
      (primaryAccountId &&
        (row.id === primaryAccountId ||
          rowNorm === normalizeAccId(primaryAccountId) ||
          row.unipile_account_id === primaryAccountId ||
          uniNorm === normalizeAccId(primaryAccountId)));

    if (matchesAssigned) {
      aliases.add(row.id);
      if (rowNorm) aliases.add(rowNorm);
      if (row.unipile_account_id) aliases.add(row.unipile_account_id);
      if (uniNorm) aliases.add(uniNorm);
    }
  }

  return {
    scoped: true,
    userId: auth.effectiveUser.id,
    primaryAccountId,
    aliases,
  };
}

export function matchesMemberScope(
  item: Record<string, unknown>,
  ctx: MemberScopeContext
): boolean {
  if (!ctx.scoped) return true;

  const ownerUserId = typeof item.ownerUserId === "string" ? item.ownerUserId : "";
  const assignedUserId = typeof item.assignedUserId === "string" ? item.assignedUserId : "";
  if (ownerUserId === ctx.userId || assignedUserId === ctx.userId) {
    return true;
  }

  const candidates = [
    item.accountId,
    item.unipileAccountId,
    item.assignedAccountId,
  ];

  for (const c of candidates) {
    if (typeof c === "string" && c.trim()) {
      if (ctx.aliases.has(c.trim()) || ctx.aliases.has(normalizeAccId(c))) {
        return true;
      }
    }
  }

  return false;
}

export function stampMemberOwnership<T extends Record<string, unknown>>(
  item: T,
  ctx: MemberScopeContext
): T {
  if (!ctx.scoped) return item;
  return {
    ...item,
    ownerUserId:
      typeof item.ownerUserId === "string" && item.ownerUserId.trim()
        ? item.ownerUserId
        : ctx.userId,
    ...(ctx.primaryAccountId && !item.accountId
      ? { accountId: ctx.primaryAccountId }
      : {}),
  };
}

export function isAccountAllowedForAuth(
  db: Database.Database,
  auth: Pick<AuthenticatedSessionContext, "isSuperAdmin" | "effectiveUser" | "workspaceId">,
  targetAccountId: string
): boolean {
  if (auth.isSuperAdmin) return true;
  const clean = targetAccountId.trim();
  const norm = normalizeAccId(clean);

  if (auth.effectiveUser.role === "member") {
    const ctx = getMemberScopeContext(db, auth);
    return ctx.aliases.has(clean) || ctx.aliases.has(norm);
  }

  const rows = db
    .prepare(
      "SELECT id, unipile_account_id FROM linkedin_accounts_v2 WHERE workspace_id = ?"
    )
    .all(auth.workspaceId) as Array<{ id: string; unipile_account_id: string | null }>;

  return rows.some(
    (r) =>
      r.id === clean ||
      normalizeAccId(r.id) === norm ||
      r.unipile_account_id === clean ||
      normalizeAccId(r.unipile_account_id) === norm
  );
}
