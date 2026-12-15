import { NextRequest, NextResponse } from "next/server";
import { resolvePublicOrigin } from "@/lib/auth/activation-token";
import { processNormalizedBillingEvent } from "@/lib/billing/event-processor";
import { getBillingProvider, listRegisteredBillingProviders } from "@/lib/billing/registry";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ provider: string }> }
) {
  const { provider: providerParam } = await context.params;
  const providerId = String(providerParam || "").trim().toLowerCase();
  const adapter = getBillingProvider(providerId);

  if (!adapter) {
    return NextResponse.json(
      {
        ok: false,
        errorCode: "PROVIDER_NOT_REGISTERED",
        error: `El proveedor de pagos '${providerId}' aún no está registrado en el servidor.`,
        registeredProviders: listRegisteredBillingProviders(),
      },
      { status: 501 }
    );
  }

  try {
    const normalizedEvent = await adapter.parseAndVerifyWebhook(req);
    if (!normalizedEvent) {
      return NextResponse.json({
        ok: true,
        ignored: true,
        provider: providerId,
      });
    }

    const origin = resolvePublicOrigin(req);
    const result = await processNormalizedBillingEvent(normalizedEvent, origin);
    return NextResponse.json({
      provider: providerId,
      ...result,
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Error procesando webhook de facturación.";
    return NextResponse.json({ ok: false, error: message }, { status: 400 });
  }
}

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ provider: string }> }
) {
  const { provider: providerParam } = await context.params;
  const providerId = String(providerParam || "").trim().toLowerCase();
  const adapter = getBillingProvider(providerId);

  return NextResponse.json({
    ok: true,
    endpoint: `/api/webhooks/billing/${providerId}`,
    providerRegistered: Boolean(adapter),
    registeredProviders: listRegisteredBillingProviders(),
    timestamp: new Date().toISOString(),
  });
}
