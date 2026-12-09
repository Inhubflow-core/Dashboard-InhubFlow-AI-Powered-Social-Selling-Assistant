import { requireAuth } from '@/lib/auth/session';
import { getSocialSellingDb } from '@/lib/persistence/db';
import { checkNewAccountSlotAvailable } from '@/lib/saas/limits';
import { NextRequest, NextResponse } from 'next/server';
import { unipile } from '@/lib/unipile/client';
import { verifyAccountOwnershipInWorkspace } from '@/lib/unipile/workspace-account';

export async function POST(req: NextRequest) {
  const auth = await requireAuth(req);
  if (!auth.ok) return auth.response;

  try {
    const body = await req.json().catch(() => ({}));
    const { name, successUrl, failureUrl, reconnectAccountId } = body;

    const host = req.headers.get('host') || 'localhost:3000';
    const proto = req.headers.get('x-forwarded-proto') || 'https';
    const baseUrl = `${proto}://${host}`;

    if (!unipile.isConfigured()) {
      // Si aún no está configurado con claves en .env, devolvemos enlace simulado seguro para pruebas de interfaz
      return NextResponse.json({
        mock: true,
        url: `https://auth.inhubflow.com/hosted/linkedin-connect?account=${encodeURIComponent(name || 'linkedin-account')}&redirect=${encodeURIComponent(successUrl || `${baseUrl}/linkedin-accounts?status=success`)}`,
        message: 'Modo demostración activo: configura las credenciales de enlace en variables de entorno para conexiones en producción.',
      });
    }

    const isV2Acc =
      typeof reconnectAccountId === 'string' &&
      reconnectAccountId.startsWith('acc_') &&
      !reconnectAccountId.startsWith('demo-') &&
      !reconnectAccountId.startsWith('up_acc_');

    if (isV2Acc && typeof reconnectAccountId === 'string') {
      const ownership = verifyAccountOwnershipInWorkspace(auth, reconnectAccountId);
      if (!ownership.ok) {
        return NextResponse.json(
          { ok: false, error: ownership.error || 'No tienes permiso para reconectar esta cuenta.' },
          { status: 403 }
        );
      }
    }

    if (!isV2Acc) {
      const slotCheck = checkNewAccountSlotAvailable(
        getSocialSellingDb(),
        auth.workspaceId,
        auth,
        typeof reconnectAccountId === 'string' ? [reconnectAccountId] : []
      );
      if (!slotCheck.ok) {
        return NextResponse.json(
          {
            ok: false,
            errorCode: 'SLOTS_LIMIT_REACHED',
            error: `Límite de ${slotCheck.slotsLimit} cuenta(s) conectada(s) alcanzado en tu plan.`,
          },
          { status: 403 }
        );
      }
    }

    const type = isV2Acc ? 'reconnect' : 'create';
    const response = await unipile.getHostedAuthLink({
      type,
      reconnect_account: isV2Acc ? reconnectAccountId : undefined,
      providers: ['linkedin'],
      name: name || undefined,
      success_redirect_url: successUrl || `${baseUrl}/auth/linkedin-callback?status=success`,
      failure_redirect_url: failureUrl || `${baseUrl}/auth/linkedin-callback?status=error`,
      notify_url: `${baseUrl}/api/unipile/webhook`,
    });

    return NextResponse.json({
      url: response.url,
      provider: 'LINKEDIN',
    });
  } catch (error: unknown) {
    console.error('[api/unipile/hosted-link] Error generando enlace Hosted Auth:', error);
    return NextResponse.json(
      {
        error: 'No se pudo generar el enlace seguro de conexion con LinkedIn',
        message: error instanceof Error ? error.message : String(error),
      },
      { status: 500 }
    );
  }
}
