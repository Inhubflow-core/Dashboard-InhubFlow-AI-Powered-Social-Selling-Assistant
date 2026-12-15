import "server-only";
import crypto from "node:crypto";
import type { NextRequest } from "next/server";
import { getSocialSellingDb } from "@/lib/persistence/db";

export const WELCOME_ACTIVATION_TTL_MS = 72 * 60 * 60 * 1000; // 72 horas

export function resolvePublicOrigin(req?: NextRequest | Request): string {
  const configured = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (configured) {
    return configured.replace(/\/+$/, "");
  }
  if (req) {
    const proto = req.headers.get("x-forwarded-proto") || "https";
    const host = req.headers.get("host");
    if (host) {
      return `${proto}://${host}`;
    }
  }
  return "https://app.inhubflow.online";
}

export function createPasswordActivationToken(
  userId: string,
  email: string,
  ttlMs: number = WELCOME_ACTIVATION_TTL_MS
): { rawToken: string; expiresAt: string } {
  const rawToken = crypto.randomBytes(32).toString("hex");
  const tokenHash = crypto.createHash("sha256").update(rawToken).digest("hex");
  const now = new Date();
  const expiresAt = new Date(now.getTime() + ttlMs);

  const db = getSocialSellingDb();
  db.transaction(() => {
    db.prepare("DELETE FROM password_reset_tokens_v2 WHERE user_id = ? AND used_at IS NULL").run(
      userId
    );
    db.prepare(
      `INSERT INTO password_reset_tokens_v2 (token_hash, user_id, email, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?)`
    ).run(tokenHash, userId, email.trim().toLowerCase(), expiresAt.toISOString(), now.toISOString());
  })();

  return {
    rawToken,
    expiresAt: expiresAt.toISOString(),
  };
}
