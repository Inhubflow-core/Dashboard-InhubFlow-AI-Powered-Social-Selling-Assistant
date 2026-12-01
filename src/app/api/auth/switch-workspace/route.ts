import { NextRequest, NextResponse } from "next/server";
import {
  attachSessionCookie,
  requireSuperAdmin,
} from "@/lib/auth/session";
import { getSaasSubscriberById } from "@/lib/saas/subscribers-db";

export async function POST(req: NextRequest) {
  const auth = await requireSuperAdmin(req);
  if (!auth.ok) return auth.response;

  const body = await req.json().catch(() => ({}));
  const targetUserId =
    typeof body?.targetUserId === "string" ? body.targetUserId.trim() : "";

  if (!targetUserId || targetUserId === auth.sessionUser.id) {
    const res = NextResponse.json({
      success: true,
      actingUser: auth.sessionUser,
    });
    await attachSessionCookie(res, auth.sessionUser, true, req, undefined);
    return res;
  }

  const targetUser = getSaasSubscriberById(targetUserId);
  if (!targetUser) {
    return NextResponse.json(
      { ok: false, error: "Suscriptor objetivo no encontrado." },
      { status: 404 }
    );
  }

  const res = NextResponse.json({
    success: true,
    actingUser: targetUser,
  });
  await attachSessionCookie(res, auth.sessionUser, true, req, targetUser.id);
  return res;
}
