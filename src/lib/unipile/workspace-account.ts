import "server-only";
import { isAccountAllowedForAuth } from "@/lib/auth/member-scope";
import type { AuthenticatedSessionContext } from "@/lib/auth/session";
import { getSocialSellingDb } from "@/lib/persistence/db";
import { unipile } from "@/lib/unipile/client";

export interface ResolveWorkspaceUnipileAccountResult {
  ok: boolean;
  accountId: string | null;
  forbidden?: boolean;
  isScannerFallback?: boolean;
  error?: string;
}

function cleanUnipileId(id?: string | null): string {
  return String(id || "").trim().replace(/^acc-li-/, "");
}

function isHealthyStatus(rawStatus?: string | null, payloadJson?: string | null): boolean {
  const check = (val?: string | null) => {
    const s = String(val || "").toUpperCase();
    return s === "OK" || s === "CONNECTED" || s === "ACTIVE" || s === "RUNNING";
  };
  if (check(rawStatus)) return true;
  if (payloadJson) {
    try {
      const parsed = JSON.parse(payloadJson) as {
        status?: string;
        sources?: Array<{ status?: string }>;
      };
      if (check(parsed?.status)) return true;
      if (Array.isArray(parsed?.sources) && parsed.sources.some((s) => check(s?.status))) {
        return true;
      }
    } catch {}
  }
  return false;
}

/**
 * Resuelve y valida una cuenta de LinkedIn/Unipile estrictamente aislada por workspace_id
 * y permisos de operador (member scope). Nunca hace fallback a cuentas de otros tenants.
 */
export function resolveWorkspaceUnipileAccountId(
  auth: Pick<AuthenticatedSessionContext, "workspaceId" | "isSuperAdmin" | "effectiveUser">,
  requestedAccountId?: string | null,
  options?: { allowScannerFallback?: boolean }
): ResolveWorkspaceUnipileAccountResult {
  const db = getSocialSellingDb();
  const ws = (auth.workspaceId || "default").trim() || "default";
  const cleanRequested = cleanUnipileId(requestedAccountId);

  if (cleanRequested) {
    if (!isAccountAllowedForAuth(db, auth, cleanRequested)) {
      return {
        ok: false,
        forbidden: true,
        accountId: null,
        error: "No tienes permiso para operar esta cuenta de LinkedIn.",
      };
    }

    // Verificar pertenencia al workspace actual (excepto superadmin en workspace default)
    if (!(auth.isSuperAdmin && ws === "default")) {
      const match = db
        .prepare(
          `SELECT workspace_id FROM linkedin_accounts_v2
           WHERE unipile_account_id = ? OR id = ? OR id = ?
           LIMIT 1`
        )
        .get(cleanRequested, cleanRequested, `acc-li-${cleanRequested}`) as
        | { workspace_id?: string }
        | undefined;

      if (match && match.workspace_id && match.workspace_id !== ws) {
        return {
          ok: false,
          forbidden: true,
          accountId: null,
          error: "La cuenta de LinkedIn no pertenece a este workspace.",
        };
      }
    }

    return {
      ok: true,
      accountId: cleanRequested,
    };
  }

  // Sin requestedAccountId: buscar la primera cuenta saludable del workspace permitida al usuario
  const rows = db
    .prepare(
      `SELECT id, unipile_account_id, status, payload_json
       FROM linkedin_accounts_v2
       WHERE workspace_id = ?
       ORDER BY updated_at DESC`
    )
    .all(ws) as Array<{
    id: string;
    unipile_account_id: string | null;
    status: string | null;
    payload_json: string | null;
  }>;

  for (const row of rows) {
    const candidateId = cleanUnipileId(row.unipile_account_id || row.id);
    if (!candidateId) continue;
    if (!isAccountAllowedForAuth(db, auth, candidateId)) continue;
    if (isHealthyStatus(row.status, row.payload_json)) {
      return {
        ok: true,
        accountId: candidateId,
      };
    }
  }

  // Fallback opcional al scanner global de sistema (solo para lecturas/escaneos públicos de LinkedIn)
  if (options?.allowScannerFallback) {
    const scannerId = cleanUnipileId(process.env.UNIPILE_SCANNER_ACCOUNT_ID);
    if (scannerId) {
      return {
        ok: true,
        accountId: scannerId,
        isScannerFallback: true,
      };
    }
  }

  if (unipile.isSandboxMode()) {
    return {
      ok: true,
      accountId: "sandbox-account",
    };
  }

  return {
    ok: false,
    accountId: null,
    error: "No hay una cuenta de LinkedIn conectada y activa en este workspace.",
  };
}

/**
 * Verifica si una cuenta remota de Unipile pertenece al workspace autenticado
 * (o si aún no está registrada en BD para permitir vinculación nueva).
 */
export function verifyAccountOwnershipInWorkspace(
  auth: Pick<AuthenticatedSessionContext, "workspaceId" | "isSuperAdmin" | "effectiveUser">,
  accountId: string
): { ok: boolean; error?: string } {
  const db = getSocialSellingDb();
  const cleanId = cleanUnipileId(accountId);
  if (!cleanId) return { ok: true };

  if (!isAccountAllowedForAuth(db, auth, cleanId)) {
    return {
      ok: false,
      error: "No tienes permiso para operar esta cuenta de LinkedIn.",
    };
  }

  if (auth.isSuperAdmin && auth.workspaceId === "default") {
    return { ok: true };
  }

  const row = db
    .prepare(
      `SELECT workspace_id FROM linkedin_accounts_v2
       WHERE unipile_account_id = ? OR id = ? OR id = ?
       LIMIT 1`
    )
    .get(cleanId, cleanId, `acc-li-${cleanId}`) as { workspace_id?: string } | undefined;

  if (row && row.workspace_id && row.workspace_id !== auth.workspaceId) {
    return {
      ok: false,
      error: "La cuenta de LinkedIn pertenece a otro workspace.",
    };
  }

  return { ok: true };
}
