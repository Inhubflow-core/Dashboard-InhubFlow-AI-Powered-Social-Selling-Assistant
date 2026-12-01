import { NextRequest, NextResponse } from "next/server";
import {
  clearSessionCookie,
  getSessionContext,
} from "@/lib/auth/session";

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

  return NextResponse.json({
    authenticated: true,
    user: ctx.sessionUser,
    actingUser: ctx.effectiveUser,
    workspaceId: ctx.workspaceId,
  });
}
