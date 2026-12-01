import { NextRequest, NextResponse } from "next/server";
import { requireCronOrAuth } from "@/lib/auth/session";
import { executeScheduledDispatch } from "@/lib/viral-posts/scheduler";
import { executeLinearCampaignsCronTick } from "@/lib/campaigns/cron-worker";

async function handleCronTick(req: NextRequest) {
  const auth = await requireCronOrAuth(req);
  if (!auth.ok) return auth.response;

  const startedAt = Date.now();
  const only = req.nextUrl.searchParams.get("only")?.trim();
  const scopedWs = auth.isCron
    ? undefined
    : auth.isSuperAdmin && auth.effectiveUser.id === auth.sessionUser.id
    ? undefined
    : auth.workspaceId;

  const runPosts = !only || only === "posts" || only === "all";
  const runCampaigns = !only || only === "campaigns" || only === "all";

  const postsResult = runPosts ? await executeScheduledDispatch([], scopedWs) : null;
  const campaignsResult = runCampaigns ? await executeLinearCampaignsCronTick(scopedWs) : null;

  return NextResponse.json({
    ok: true,
    durationMs: Date.now() - startedAt,
    timestamp: new Date().toISOString(),
    posts: postsResult,
    campaigns: campaignsResult,
  });
}

export async function GET(req: NextRequest) {
  return handleCronTick(req);
}

export async function POST(req: NextRequest) {
  return handleCronTick(req);
}
