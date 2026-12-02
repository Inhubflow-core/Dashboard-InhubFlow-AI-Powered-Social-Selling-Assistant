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
  let resolvedLinkedInAvatar: string | undefined;
  try {
    const db = getSocialSellingDb();
    const row = db
      .prepare("SELECT payload_json FROM workspace_settings_v2 WHERE key = 'global_reset_at'")
      .get() as { payload_json?: string } | undefined;
    if (row?.payload_json) {
      const parsed = JSON.parse(row.payload_json);
      if (typeof parsed?.resetAt === "string") globalResetAt = parsed.resetAt;
    }

    // Resolver la foto real de LinkedIn conectada en el workspace si el usuario no tiene avatar propio
    const accRows = db
      .prepare(
        "SELECT payload_json FROM linkedin_accounts_v2 WHERE workspace_id = ? ORDER BY updated_at DESC LIMIT 5"
      )
      .all(ctx.workspaceId) as Array<{ payload_json?: string }>;
    for (const acc of accRows) {
      if (!acc.payload_json) continue;
      try {
        const p = JSON.parse(acc.payload_json);
        const pic = p?.profilePictureUrl || p?.avatarUrl || p?.pictureUrl;
        if (typeof pic === "string" && pic.trim() && !pic.includes("/images/user/owner.")) {
          resolvedLinkedInAvatar = pic.trim();
          break;
        }
      } catch {}
    }
  } catch {}

  const cleanAvatar = (url?: string) =>
    url && !url.includes("/images/user/owner.") ? url : undefined;

  const actingUser = {
    ...ctx.effectiveUser,
    avatarUrl: cleanAvatar(ctx.effectiveUser.avatarUrl) || resolvedLinkedInAvatar,
  };
  const sessionUser = {
    ...ctx.sessionUser,
    avatarUrl:
      cleanAvatar(ctx.sessionUser.avatarUrl) ||
      (ctx.sessionUser.id === ctx.effectiveUser.id ? resolvedLinkedInAvatar : undefined),
  };

  return NextResponse.json({
    authenticated: true,
    user: sessionUser,
    actingUser,
    workspaceId: ctx.workspaceId,
    globalResetAt,
  });
}
