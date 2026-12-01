import { NextRequest, NextResponse } from "next/server";
import { requireSuperAdmin } from "@/lib/auth/session";
import { listDemoInbox } from "@/lib/persistence/webhook-service";

export const runtime = "nodejs";

export async function GET(req: NextRequest) {
  if (process.env.INHUBFLOW_DEMO_PERSISTENCE !== "true" || process.env.NODE_ENV === "production") {
    return NextResponse.json({ error: "Persistencia demo deshabilitada." }, { status: 404 });
  }
  const auth = await requireSuperAdmin(req);
  if (!auth.ok) return auth.response;
  return NextResponse.json({ ok: true, conversations: listDemoInbox() });
}
