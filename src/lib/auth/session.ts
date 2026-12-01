import "server-only";
import crypto from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import type { SaaSUser } from "@/lib/saas/types";
import { getSaasSubscriberById } from "@/lib/saas/subscribers-db";
import { getSocialSellingDb } from "@/lib/persistence/db";
import {
  SESSION_COOKIE_NAME,
  signSessionToken,
  verifySessionToken,
} from "./token";

const SHORT_SESSION_SECONDS = 60 * 60 * 24; // 24 hours
const LONG_SESSION_SECONDS = 60 * 60 * 24 * 30; // 30 days

function isHttpsRequest(req?: NextRequest | Request): boolean {
  if (!req) return process.env.NODE_ENV === "production";
  const forwardedProto = req.headers.get("x-forwarded-proto");
  if (forwardedProto) return forwardedProto.split(",")[0].trim() === "https";
  if ("nextUrl" in req && req.nextUrl) {
    return req.nextUrl.protocol === "https:";
  }
  try {
    return new URL(req.url).protocol === "https:";
  } catch {
    return process.env.NODE_ENV === "production";
  }
}

function readCookieFromRequest(req: NextRequest | Request, name: string): string | undefined {
  if ("cookies" in req && req.cookies && typeof req.cookies.get === "function") {
    return req.cookies.get(name)?.value;
  }
  const cookieHeader = req.headers.get("cookie");
  if (!cookieHeader) return undefined;
  for (const part of cookieHeader.split(";")) {
    const eqIdx = part.indexOf("=");
    if (eqIdx === -1) continue;
    const key = part.slice(0, eqIdx).trim();
    if (key === name) {
      try {
        return decodeURIComponent(part.slice(eqIdx + 1).trim());
      } catch {
        return part.slice(eqIdx + 1).trim();
      }
    }
  }
  return undefined;
}

export function resolveOwnerWorkspaceForUser(user: SaaSUser): string {
  if (user.role === "super_admin") {
    return "default";
  }
  if (user.role === "member") {
    if (user.ownerId && user.ownerId.trim()) {
      return user.ownerId.trim();
    }
    try {
      const db = getSocialSellingDb();
      const rows = db
        .prepare("SELECT workspace_id, email, id FROM team_members_v2")
        .all() as Array<{ workspace_id: string; email: string; id: string }>;
      const match = rows.find(
        (r) =>
          r.id === user.id ||
          (r.email && user.email && r.email.trim().toLowerCase() === user.email.trim().toLowerCase())
      );
      if (match?.workspace_id && match.workspace_id.trim()) {
        return match.workspace_id.trim();
      }
    } catch {
      // fallback below
    }
  }
  return user.id;
}

export async function attachSessionCookie(
  res: NextResponse,
  user: SaaSUser,
  keepLoggedIn: boolean,
  req?: NextRequest | Request,
  actingUserId?: string
): Promise<void> {
  const ttlSeconds = keepLoggedIn ? LONG_SESSION_SECONDS : SHORT_SESSION_SECONDS;
  const token = await signSessionToken(
    {
      userId: user.id,
      email: user.email,
      role: user.role,
      ...(user.role === "super_admin" && actingUserId && actingUserId !== user.id
        ? { actingUserId }
        : {}),
    },
    ttlSeconds
  );

  res.cookies.set(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure: isHttpsRequest(req),
    maxAge: ttlSeconds,
  });
}

export function clearSessionCookie(res: NextResponse): void {
  res.cookies.set(SESSION_COOKIE_NAME, "", {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
}

export async function getAuthenticatedUserFromRequest(
  req: NextRequest | Request
): Promise<SaaSUser | null> {
  const rawToken = readCookieFromRequest(req, SESSION_COOKIE_NAME);
  const payload = await verifySessionToken(rawToken);
  if (!payload) return null;
  return getSaasSubscriberById(payload.userId);
}

export interface AuthenticatedSessionContext {
  sessionUser: SaaSUser;
  effectiveUser: SaaSUser;
  workspaceId: string;
  isSuperAdmin: boolean;
}

export async function getSessionContext(
  req: NextRequest | Request,
  requestedWorkspaceId?: string | null
): Promise<AuthenticatedSessionContext | null> {
  const rawToken = readCookieFromRequest(req, SESSION_COOKIE_NAME);
  const payload = await verifySessionToken(rawToken);
  if (!payload) return null;

  const sessionUser = getSaasSubscriberById(payload.userId);
  if (!sessionUser) return null;

  const isSuperAdmin = sessionUser.role === "super_admin";
  let effectiveUser: SaaSUser = sessionUser;

  if (isSuperAdmin && payload.actingUserId && payload.actingUserId !== sessionUser.id) {
    const acting = getSaasSubscriberById(payload.actingUserId);
    if (acting) {
      effectiveUser = acting;
    }
  }

  let workspaceId = resolveOwnerWorkspaceForUser(effectiveUser);
  if (isSuperAdmin && requestedWorkspaceId && requestedWorkspaceId.trim()) {
    const cleanReqWs = requestedWorkspaceId.trim();
    workspaceId = cleanReqWs === "workspace_default" ? "default" : cleanReqWs;
  }

  return {
    sessionUser,
    effectiveUser,
    workspaceId,
    isSuperAdmin,
  };
}

export type AuthGuardResult =
  | ({ ok: true } & AuthenticatedSessionContext)
  | { ok: false; response: NextResponse };

export async function requireAuth(
  req: NextRequest | Request,
  requestedWorkspaceId?: string | null
): Promise<AuthGuardResult> {
  const headerWs = req.headers.get("x-inhubflow-workspace-id");
  const ctx = await getSessionContext(req, requestedWorkspaceId ?? headerWs);
  if (!ctx) {
    return {
      ok: false,
      response: NextResponse.json(
        { ok: false, error: "Sesión requerida. Inicia sesión para continuar." },
        { status: 401 }
      ),
    };
  }
  return { ok: true, ...ctx };
}

export async function requireSuperAdmin(
  req: NextRequest | Request,
  requestedWorkspaceId?: string | null
): Promise<AuthGuardResult> {
  const auth = await requireAuth(req, requestedWorkspaceId);
  if (!auth.ok) return auth;
  if (!auth.isSuperAdmin) {
    return {
      ok: false,
      response: NextResponse.json(
        { ok: false, error: "Acceso restringido a Super Administrador." },
        { status: 403 }
      ),
    };
  }
  return auth;
}

export async function requireAdminOrSuperAdmin(
  req: NextRequest | Request,
  requestedWorkspaceId?: string | null
): Promise<AuthGuardResult> {
  const auth = await requireAuth(req, requestedWorkspaceId);
  if (!auth.ok) return auth;
  if (!auth.isSuperAdmin && auth.effectiveUser.role === "member") {
    return {
      ok: false,
      response: NextResponse.json(
        { ok: false, error: "Permisos de administrador requeridos para esta acción." },
        { status: 403 }
      ),
    };
  }
  return auth;
}

export async function requireCronOrAuth(
  req: NextRequest | Request,
  requestedWorkspaceId?: string | null
): Promise<
  | ({ ok: true; isCron: true; workspaceId: string | null })
  | ({ ok: true; isCron: false } & AuthenticatedSessionContext)
  | { ok: false; response: NextResponse }
> {
  const cronSecret = process.env.CRON_SECRET?.trim() || "";
  const authHeader = req.headers.get("authorization") || "";
  if (cronSecret && authHeader.startsWith("Bearer ")) {
    const provided = authHeader.slice(7).trim();
    const a = Buffer.from(provided);
    const b = Buffer.from(cronSecret);
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
      return {
        ok: true,
        isCron: true,
        workspaceId: requestedWorkspaceId?.trim() || null,
      };
    }
  }

  const auth = await requireAuth(req, requestedWorkspaceId);
  if (!auth.ok) return auth;
  return {
    ok: true,
    isCron: false,
    sessionUser: auth.sessionUser,
    effectiveUser: auth.effectiveUser,
    workspaceId: auth.workspaceId,
    isSuperAdmin: auth.isSuperAdmin,
  };
}
