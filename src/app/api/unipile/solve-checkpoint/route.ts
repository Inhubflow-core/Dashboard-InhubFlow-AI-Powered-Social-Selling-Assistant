import { requireAuth } from '@/lib/auth/session';
import { NextRequest, NextResponse } from 'next/server';
import { unipile } from '@/lib/unipile/client';
import { invalidateAccountsCache } from '@/lib/unipile/accounts-cache';
import { verifyAccountOwnershipInWorkspace } from '@/lib/unipile/workspace-account';

export async function POST(req: NextRequest) {
  const auth = await requireAuth(req);
  if (!auth.ok) return auth.response;

  try {
    const body = await req.json().catch(() => ({}));
    const { remoteAccountId, code } = body;

    if (!remoteAccountId || !code?.trim()) {
      return NextResponse.json(
        { error: "Por favor proporciona el codigo de verificacion y el identificador de la cuenta." },
        { status: 400 }
      );
    }

    const ownership = verifyAccountOwnershipInWorkspace(auth, String(remoteAccountId));
    if (!ownership.ok) {
      return NextResponse.json(
        { error: ownership.error || "No tienes permiso para operar esta cuenta." },
        { status: 403 }
      );
    }

    if (!unipile.isConfigured()) {
      return NextResponse.json({
        success: true,
        status: "OK",
        remoteAccountId,
        message: "Verificacion simulada con exito (modo demo).",
      });
    }

    await unipile.solveCheckpoint({
      accountId: remoteAccountId,
      code: code.trim(),
    });
    invalidateAccountsCache();

    return NextResponse.json({
      success: true,
      status: "OK",
      remoteAccountId,
    });
  } catch (error: unknown) {
    console.error("[api/unipile/solve-checkpoint] Error resolviendo 2FA:", error);
    return NextResponse.json(
      {
        error: "Codigo incorrecto o expirado al verificar con LinkedIn.",
        message: error instanceof Error ? error.message : String(error),
      },
      { status: 500 }
    );
  }
}
