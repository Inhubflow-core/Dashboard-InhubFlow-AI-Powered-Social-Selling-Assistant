import "server-only";
import type Database from "better-sqlite3";
import type { AuthenticatedSessionContext } from "@/lib/auth/session";
import { getSaasSubscriberById } from "./subscribers-db";

export interface WorkspacePlanLimits {
  slotsLimit: number;
  maxTeamMembers: number;
  isUnlimited: boolean;
}

export function getWorkspacePlanLimits(
  workspaceId: string,
  auth?: Pick<AuthenticatedSessionContext, "isSuperAdmin" | "effectiveUser">
): WorkspacePlanLimits {
  if (auth?.isSuperAdmin && auth.effectiveUser.role === "super_admin") {
    return { slotsLimit: 999, maxTeamMembers: 999, isUnlimited: true };
  }

  const owner = getSaasSubscriberById(workspaceId);
  const rawSlots =
    owner?.slotsLimit ??
    (auth?.effectiveUser.slotsLimit ? auth.effectiveUser.slotsLimit : 1);
  const slotsLimit = Math.max(1, Number(rawSlots) || 1);

  return {
    slotsLimit,
    maxTeamMembers: Math.max(0, slotsLimit - 1),
    isUnlimited: owner?.role === "super_admin",
  };
}

export function checkNewAccountSlotAvailable(
  db: Database.Database,
  workspaceId: string,
  auth?: Pick<AuthenticatedSessionContext, "isSuperAdmin" | "effectiveUser">,
  existingAccountIds: string[] = []
): { ok: true } | { ok: false; currentCount: number; slotsLimit: number } {
  const limits = getWorkspacePlanLimits(workspaceId, auth);
  if (limits.isUnlimited) return { ok: true };

  const rows = db
    .prepare("SELECT id, unipile_account_id FROM linkedin_accounts_v2 WHERE workspace_id = ?")
    .all(workspaceId) as Array<{ id: string; unipile_account_id: string | null }>;

  const alreadyExists = existingAccountIds.some(
    (candidate) =>
      Boolean(candidate) &&
      rows.some((r) => r.id === candidate || r.unipile_account_id === candidate)
  );
  if (alreadyExists) {
    return { ok: true };
  }

  if (rows.length >= limits.slotsLimit) {
    return { ok: false, currentCount: rows.length, slotsLimit: limits.slotsLimit };
  }

  return { ok: true };
}
