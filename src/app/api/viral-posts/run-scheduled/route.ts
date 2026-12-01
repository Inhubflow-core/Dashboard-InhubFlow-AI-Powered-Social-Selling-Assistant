import { requireCronOrAuth } from "@/lib/auth/session";
import { executeScheduledDispatch, type SchedulablePost } from "@/lib/viral-posts/scheduler";
import { NextRequest, NextResponse } from "next/server";

export async function GET(req: NextRequest) {
  const auth = await requireCronOrAuth(req);
  if (!auth.ok) return auth.response;

  try {
    const scopedWs = auth.isCron ? undefined : auth.isSuperAdmin && auth.effectiveUser.id === auth.sessionUser.id ? undefined : auth.workspaceId;
    const result = await executeScheduledDispatch([], scopedWs);
    return NextResponse.json(result);
  } catch (error: any) {
    console.error("[Run Scheduled Posts GET] Error:", error);
    return NextResponse.json(
      { ok: false, error: error.message || "Error al ejecutar publicaciones programadas." },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireCronOrAuth(req);
  if (!auth.ok) return auth.response;

  try {
    const body = await req.json().catch(() => ({}));
    const duePosts: SchedulablePost[] = Array.isArray(body.duePosts) ? body.duePosts : [];
    const scopedWs = auth.isCron ? undefined : auth.isSuperAdmin && auth.effectiveUser.id === auth.sessionUser.id ? undefined : auth.workspaceId;
    const result = await executeScheduledDispatch(duePosts, scopedWs);
    return NextResponse.json(result);
  } catch (error: any) {
    console.error("[Run Scheduled Posts POST] Error:", error);
    return NextResponse.json(
      { ok: false, error: error.message || "Error al ejecutar publicaciones programadas." },
      { status: 500 }
    );
  }
}
