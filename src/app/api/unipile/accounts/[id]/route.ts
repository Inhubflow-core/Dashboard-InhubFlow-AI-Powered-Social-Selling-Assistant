import { requireAdminOrSuperAdmin, requireAuth } from '@/lib/auth/session';
import { getSocialSellingDb } from '@/lib/persistence/db';
import { NextRequest, NextResponse } from 'next/server';
import { unipile } from '@/lib/unipile/client';
import { invalidateAccountsCache } from '@/lib/unipile/accounts-cache';

function canAccessRemoteAccount(workspaceId: string, remoteId: string, isUnscopedSuperAdmin: boolean): boolean {
  if (isUnscopedSuperAdmin) return true;
  try {
    const db = getSocialSellingDb();
    const row = db
      .prepare(
        "SELECT 1 FROM linkedin_accounts_v2 WHERE workspace_id = ? AND (unipile_account_id = ? OR id = ? OR id = ?) LIMIT 1"
      )
      .get(workspaceId, remoteId, remoteId, `acc-li-${remoteId}`);
    return Boolean(row);
  } catch {
    return false;
  }
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth(req);
  if (!auth.ok) return auth.response;

  try {
    const rawId = (await params).id;
    const id = rawId.startsWith('acc-li-') ? rawId.replace('acc-li-', '') : rawId;
    const isUnscopedSuperAdmin = auth.isSuperAdmin && auth.effectiveUser.id === auth.sessionUser.id;
    if (!canAccessRemoteAccount(auth.workspaceId, id, isUnscopedSuperAdmin)) {
      return NextResponse.json({ error: 'No tienes permiso sobre esta cuenta.' }, { status: 403 });
    }
    if (!unipile.isConfigured()) {
      return NextResponse.json({ id, status: 'OK', mock: true });
    }

    const account = await unipile.getAccount(id);
    return NextResponse.json(account);
  } catch (error: unknown) {
    return NextResponse.json(
      {
        error: 'No se pudo obtener el detalle de la cuenta',
        message: error instanceof Error ? error.message : String(error),
      },
      { status: 500 }
    );
  }
}

export async function DELETE(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAdminOrSuperAdmin(req);
  if (!auth.ok) return auth.response;

  try {
    const rawId = (await params).id;
    const id = rawId.startsWith('acc-li-') ? rawId.replace('acc-li-', '') : rawId;
    const isUnscopedSuperAdmin = auth.isSuperAdmin && auth.effectiveUser.id === auth.sessionUser.id;
    if (!canAccessRemoteAccount(auth.workspaceId, id, isUnscopedSuperAdmin)) {
      return NextResponse.json({ error: 'No tienes permiso para desconectar esta cuenta.' }, { status: 403 });
    }
    invalidateAccountsCache();
    if (!unipile.isConfigured()) {
      return NextResponse.json({ success: true, mock: true });
    }

    const res = await unipile.deleteAccount(id);
    invalidateAccountsCache();
    return NextResponse.json(res);
  } catch (error: unknown) {
    return NextResponse.json(
      {
        error: 'No se pudo desconectar la cuenta de LinkedIn',
        message: error instanceof Error ? error.message : String(error),
      },
      { status: 500 }
    );
  }
}
