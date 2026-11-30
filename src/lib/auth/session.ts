import "server-only";
import type { NextRequest, NextResponse } from "next/server";
import type { SaaSUser } from "@/lib/saas/types";
import { getSaasSubscriberById } from "@/lib/saas/subscribers-db";
import {
  SESSION_COOKIE_NAME,
  signSessionToken,
  verifySessionToken,
} from "./token";

const SHORT_SESSION_SECONDS = 60 * 60 * 24; // 24 hours
const LONG_SESSION_SECONDS = 60 * 60 * 24 * 30; // 30 days

function isHttpsRequest(req?: NextRequest): boolean {
  if (!req) return process.env.NODE_ENV === "production";
  const forwardedProto = req.headers.get("x-forwarded-proto");
  if (forwardedProto) return forwardedProto.split(",")[0].trim() === "https";
  return req.nextUrl.protocol === "https:";
}

export async function attachSessionCookie(
  res: NextResponse,
  user: SaaSUser,
  keepLoggedIn: boolean,
  req?: NextRequest
): Promise<void> {
  const ttlSeconds = keepLoggedIn ? LONG_SESSION_SECONDS : SHORT_SESSION_SECONDS;
  const token = await signSessionToken(
    {
      userId: user.id,
      email: user.email,
      role: user.role,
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
  req: NextRequest
): Promise<SaaSUser | null> {
  const rawToken = req.cookies.get(SESSION_COOKIE_NAME)?.value;
  const payload = await verifySessionToken(rawToken);
  if (!payload) return null;
  return getSaasSubscriberById(payload.userId);
}
