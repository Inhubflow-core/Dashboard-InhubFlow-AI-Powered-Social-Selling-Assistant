import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth/session";
import { deleteAgentSession, listAgentSessions } from "@/lib/agent/sessions-store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const auth = await requireAuth(req);
  if (!auth.ok) return auth.response;

  try {
    const sessions = listAgentSessions(auth.workspaceId, auth.effectiveUser.id);
    return NextResponse.json({ ok: true, sessions });
  } catch (err) {
    console.error("[API /agent/sessions GET] Error:", err);
    return NextResponse.json({ ok: false, sessions: [] }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest) {
  const auth = await requireAuth(req);
  if (!auth.ok) return auth.response;

  const sessionId = req.nextUrl.searchParams.get("id")?.trim();
  if (!sessionId) {
    return NextResponse.json({ ok: false, error: "Missing session id" }, { status: 400 });
  }

  try {
    const deleted = deleteAgentSession(sessionId, auth.workspaceId, auth.effectiveUser.id);
    return NextResponse.json({ ok: true, deleted });
  } catch (err) {
    console.error("[API /agent/sessions DELETE] Error:", err);
    return NextResponse.json({ ok: false, error: "Failed to delete session" }, { status: 500 });
  }
}
