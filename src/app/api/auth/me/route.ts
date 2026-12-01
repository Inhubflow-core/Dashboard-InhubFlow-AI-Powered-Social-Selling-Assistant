import { NextRequest, NextResponse } from "next/server";
import {
  clearSessionCookie,
  getSessionContext,
} from "@/lib/auth/session";
import { getSocialSellingDb } from "@/lib/persistence/db";

export async function GET(req: NextRequest) {
  const ctx = await getSessionContext(req);
  if (!ctx) {
    const res = NextResponse.json(
      { authenticated: false, user: null, actingUser: null },
      { status: 401 }
    );
    clearSessionCookie(res);
    return res;
  }

  let globalResetAt: string | null = null;
  try {
    const db = getSocialSellingDb();
    const row = db
      .prepare("SELECT payload_json FROM workspace_settings_v2 WHERE key = 'global_reset_at'")
      .get() as { payload_json?: string } | undefined;
    if (row?.payload_json) {
      const parsed = JSON.parse(row.payload_json);
      if (typeof parsed?.resetAt === "string") globalResetAt = parsed.resetAt;
    }
  } catch {}

  return NextResponse.json({
    authenticated: true,
    user: ctx.sessionUser,
    actingUser: ctx.effectiveUser,
    workspaceId: ctx.workspaceId,
    globalResetAt,
  });
}
