import { NextRequest, NextResponse } from "next/server";
import { requireAdminOrSuperAdmin } from "@/lib/auth/session";
import { listBillingInvoicesByWorkspace } from "@/lib/billing/billing-db";
import {
  getSaasSubscriberByEmail,
  getSaasSubscriberById,
  updateSaasSubscriber,
} from "@/lib/saas/subscribers-db";

export async function GET(req: NextRequest) {
  const auth = await requireAdminOrSuperAdmin(req);
  if (!auth.ok) return auth.response;

  try {
    const subscriber =
      getSaasSubscriberById(auth.workspaceId) ||
      getSaasSubscriberByEmail(auth.effectiveUser.email) ||
      auth.effectiveUser;

    const invoices = listBillingInvoicesByWorkspace(auth.workspaceId);

    return NextResponse.json({
      ok: true,
      profile: {
        id: subscriber.id,
        email: subscriber.email,
        companyName: subscriber.companyName || "",
        billingName: subscriber.billingName || "",
        taxId: subscriber.taxId || "",
        billingAddress: subscriber.billingAddress || "",
        country: subscriber.country || "",
        phone: subscriber.phone || "",
        paymentMethodLabel: subscriber.paymentMethodLabel || null,
        paymentMethodExp: subscriber.paymentMethodExp || null,
        billingProvider: subscriber.billingProvider || "manual",
        nextBillingDate: subscriber.nextBillingDate || null,
        cancelAtPeriodEnd: Boolean(subscriber.cancelAtPeriodEnd),
      },
      invoices,
    });
  } catch (error: unknown) {
    return NextResponse.json(
      {
        ok: false,
        error: error instanceof Error ? error.message : "Error cargando perfil de facturación.",
      },
      { status: 500 }
    );
  }
}

export async function PATCH(req: NextRequest) {
  const auth = await requireAdminOrSuperAdmin(req);
  if (!auth.ok) return auth.response;

  try {
    const body = await req.json().catch(() => ({}));
    const subscriber =
      getSaasSubscriberById(auth.workspaceId) ||
      getSaasSubscriberByEmail(auth.effectiveUser.email) ||
      auth.effectiveUser;

    const updated = updateSaasSubscriber(subscriber.id, {
      ...(typeof body.billingName === "string" ? { billingName: body.billingName } : {}),
      ...(typeof body.taxId === "string" ? { taxId: body.taxId } : {}),
      ...(typeof body.billingAddress === "string" ? { billingAddress: body.billingAddress } : {}),
      ...(typeof body.country === "string" ? { country: body.country } : {}),
      ...(typeof body.phone === "string" ? { phone: body.phone } : {}),
    });

    if (!updated) {
      return NextResponse.json(
        { ok: false, error: "Suscriptor no encontrado." },
        { status: 404 }
      );
    }

    return NextResponse.json({
      ok: true,
      profile: {
        id: updated.id,
        email: updated.email,
        companyName: updated.companyName || "",
        billingName: updated.billingName || "",
        taxId: updated.taxId || "",
        billingAddress: updated.billingAddress || "",
        country: updated.country || "",
        phone: updated.phone || "",
        paymentMethodLabel: updated.paymentMethodLabel || null,
        paymentMethodExp: updated.paymentMethodExp || null,
        billingProvider: updated.billingProvider || "manual",
        nextBillingDate: updated.nextBillingDate || null,
        cancelAtPeriodEnd: Boolean(updated.cancelAtPeriodEnd),
      },
    });
  } catch (error: unknown) {
    return NextResponse.json(
      {
        ok: false,
        error: error instanceof Error ? error.message : "Error actualizando datos fiscales.",
      },
      { status: 500 }
    );
  }
}
