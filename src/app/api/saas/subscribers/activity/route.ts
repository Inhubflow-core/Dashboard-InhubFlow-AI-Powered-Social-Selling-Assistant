import { NextRequest, NextResponse } from "next/server";
import { requireSuperAdmin } from "@/lib/auth/session";
import {
  createBillingInvoice,
  listBillingInvoicesByWorkspace,
  listEmailLogsForSubscriber,
  listWorkspaceTeamAndAccounts,
} from "@/lib/billing/billing-db";
import { getSaasSubscriberById } from "@/lib/saas/subscribers-db";

export async function GET(req: NextRequest) {
  const auth = await requireSuperAdmin(req);
  if (!auth.ok) return auth.response;

  try {
    const { searchParams } = new URL(req.url);
    const userId = String(searchParams.get("userId") || "").trim();
    if (!userId) {
      return NextResponse.json(
        { ok: false, error: "El parámetro userId es obligatorio." },
        { status: 400 }
      );
    }

    const subscriber = getSaasSubscriberById(userId);
    if (!subscriber) {
      return NextResponse.json(
        { ok: false, error: "Suscriptor no encontrado." },
        { status: 404 }
      );
    }

    const workspaceId = subscriber.role === "super_admin" ? "default" : subscriber.id;
    const invoices = listBillingInvoicesByWorkspace(workspaceId);
    const emailLogs = listEmailLogsForSubscriber(workspaceId, subscriber.email);
    const { teamMembers, linkedinAccounts } = listWorkspaceTeamAndAccounts(workspaceId);

    return NextResponse.json({
      ok: true,
      invoices,
      emailLogs,
      teamMembers,
      linkedinAccounts,
    });
  } catch (error: unknown) {
    return NextResponse.json(
      {
        ok: false,
        error: error instanceof Error ? error.message : "Error consultando actividad del suscriptor.",
      },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireSuperAdmin(req);
  if (!auth.ok) return auth.response;

  try {
    const body = await req.json().catch(() => ({}));
    const action = String(body?.action || "create_invoice").trim();
    if (action !== "create_invoice") {
      return NextResponse.json(
        { ok: false, error: "Acción no válida." },
        { status: 400 }
      );
    }

    const userId = String(body?.userId || "").trim();
    const subscriber = userId ? getSaasSubscriberById(userId) : null;
    if (!subscriber) {
      return NextResponse.json(
        { ok: false, error: "Suscriptor no encontrado." },
        { status: 404 }
      );
    }

    const amountUsd = Number(body?.amountUsd ?? 0);
    if (!Number.isFinite(amountUsd) || amountUsd < 0) {
      return NextResponse.json(
        { ok: false, error: "Monto inválido." },
        { status: 400 }
      );
    }

    const workspaceId = subscriber.role === "super_admin" ? "default" : subscriber.id;
    const invoice = createBillingInvoice({
      workspaceId,
      provider: typeof body?.provider === "string" && body.provider.trim()
        ? body.provider.trim()
        : subscriber.billingProvider || "manual",
      amountCents: Math.round(amountUsd * 100),
      currency: typeof body?.currency === "string" ? body.currency : "USD",
      status: typeof body?.status === "string" ? body.status : "paid",
      description:
        typeof body?.description === "string" && body.description.trim()
          ? body.description.trim()
          : `Suscripción ${subscriber.planTier.toUpperCase()}`,
      invoicePdfUrl: typeof body?.invoicePdfUrl === "string" && body.invoicePdfUrl.trim()
        ? body.invoicePdfUrl.trim()
        : null,
      paidAt: typeof body?.paidAt === "string" && body.paidAt.trim()
        ? body.paidAt.trim()
        : new Date().toISOString(),
    });

    return NextResponse.json({
      ok: true,
      invoice,
    });
  } catch (error: unknown) {
    return NextResponse.json(
      {
        ok: false,
        error: error instanceof Error ? error.message : "Error registrando factura manual.",
      },
      { status: 500 }
    );
  }
}
