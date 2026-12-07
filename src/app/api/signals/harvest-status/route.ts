import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth/session";
import { getSocialSellingDb } from "@/lib/persistence/db";
import { getWorkspaceHarvestStatus } from "@/lib/signals/harvest-budget";

export async function GET(req: NextRequest) {
  const auth = await requireAuth(req);
  if (!auth.ok) return auth.response;

  try {
    const db = getSocialSellingDb();
    const status = getWorkspaceHarvestStatus(db, auth.workspaceId);
    return NextResponse.json({ ok: true, status });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Error consultando estado de cosecha";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
