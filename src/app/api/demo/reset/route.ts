import { NextRequest, NextResponse } from "next/server";
import { requireSuperAdmin } from "@/lib/auth/session";
import { clearDemoPersistence } from "@/lib/persistence/webhook-service";
import { getSocialSellingDb } from "@/lib/persistence/db";
import { seedDemoWorkspace } from "@/lib/persistence/demo-seed";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  if (process.env.INHUBFLOW_DEMO_PERSISTENCE !== "true" || process.env.NODE_ENV === "production") {
    return NextResponse.json({ error: "Reset demo solo disponible explicitamente en desarrollo." }, { status: 404 });
  }
  const auth = await requireSuperAdmin(req);
  if (!auth.ok) return auth.response;
  clearDemoPersistence();
  seedDemoWorkspace(getSocialSellingDb());
  return NextResponse.json({ ok: true, message: "Datos persistentes demo reiniciados." });
}
