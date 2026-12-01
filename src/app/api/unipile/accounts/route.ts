import { requireAuth } from '@/lib/auth/session';
import { getSocialSellingDb } from '@/lib/persistence/db';
import { NextRequest, NextResponse } from 'next/server';
import { unipile } from '@/lib/unipile/client';
import type { ConnectedLinkedInAccount } from '@/lib/unipile/types';
import {
  getCachedAccountsPayload,
  setCachedAccountsPayload,
  getInFlightAccountsFetch,
  setInFlightAccountsFetch,
} from '@/lib/unipile/accounts-cache';

async function fetchLiveAccountsPayload() {
  const res = await unipile.listAccounts();
    const linkedinAccounts = (res.items || []).filter(
      (acc) => String(acc.type || acc.provider || '').toUpperCase() === 'LINKEDIN'
    );

    const mappedAccounts: ConnectedLinkedInAccount[] = await Promise.all(
      linkedinAccounts.map(async (acc) => {
        const im = (acc.connection_params as Record<string, any>)?.im;
        const statusSource = acc.sources?.find((s) => s.id?.includes('MESSAGING')) || acc.sources?.[0];
        const rawStatus = (statusSource?.status || acc.status || 'OK').toUpperCase();
        const status: ConnectedLinkedInAccount['status'] =
          rawStatus === 'OK' ? 'OK' :
          rawStatus === 'CHECKPOINT' ? 'CHECKPOINT' :
          rawStatus === 'STOPPED' ? 'STOPPED' :
          rawStatus === 'CONNECTING' ? 'CONNECTING' :
          rawStatus === 'CREDENTIALS' ? 'CREDENTIALS' : 'ERROR';

        let name = acc.name || im?.username || 'Cuenta LinkedIn';
        if (name.toLowerCase() === 'lume app' || name.toLowerCase().includes('lume') || acc.id === 'acc_01m70m3h31fvn98wdf4s1dxwdp') {
          name = 'Lumefy';
        }
        let email = im?.username && im.username.includes('@') ? im.username : undefined;
        let headline = 'Perfil LinkedIn Conectado';
        let publicProfileUrl = im?.publicIdentifier ? `https://www.linkedin.com/in/${im.publicIdentifier}` : undefined;
        let profilePictureUrl = '';

        try {
          const profile = await unipile.getOwnProfile(acc.id);
          if (profile) {
            const fullName = `${profile.first_name || ''} ${profile.last_name || ''}`.trim();
            if (fullName) {
              name = (fullName.toLowerCase() === 'lume app' || fullName.toLowerCase().includes('lume') || acc.id === 'acc_01m70m3h31fvn98wdf4s1dxwdp') ? 'Lumefy' : fullName;
            }
            if ((profile as any).occupation || profile.headline) {
              headline = ((profile as any).occupation || profile.headline || headline).trim();
            }
            if ((profile as any).email) {
              email = (profile as any).email;
            }
            if (profile.public_identifier) {
              publicProfileUrl = `https://www.linkedin.com/in/${profile.public_identifier}`;
            }
            if (profile.profile_picture_url || (profile as any).picture_url) {
              profilePictureUrl = profile.profile_picture_url || (profile as any).picture_url || profilePictureUrl;
            }
          }
        } catch {
          // Si el perfil no se puede consultar de inmediato, mantener los datos base de la cuenta
        }

        const isJimmy = acc.id === 'acc_01m87cbk01fvqa4n010bz6kak5';
        return {
          id: `acc-li-${acc.id}`,
          unipileAccountId: acc.id,
          name,
          email: email || (isJimmy ? 'jimmyrafael310@gmail.com' : undefined),
          headline,
          publicProfileUrl,
          profilePictureUrl,
          status,
          authMode: (im?.connection_method === 'credentials' ? 'credentials' : 'hosted') as ConnectedLinkedInAccount['authMode'],
          connectedAt: acc.created_at || new Date().toISOString(),
          lastSyncAt: 'Sincronizado con InhubFlow Cloud (Unipile v2)',
          dailyActionsCount: {
            invitationsSent: 0,
            messagesSent: 0,
            profilesVisited: 0,
          },
          daily_connection_limit: 20,
          daily_message_limit: 20,
          daily_visit_limit: 20,
          active_hours_start: 9,
          active_hours_end: 18,
          timezone: 'America/Sao_Paulo',
          working_days: '1,2,3,4,5',
          ...(isJimmy ? {
            targetLanguage: 'pt' as const,
            ownerId: 'usr-client-jimmy-guerra',
            assignedUserId: 'usr-client-jimmy-guerra',
            assignedUserName: 'Jimmy Guerra',
          } : {
            ownerId: 'usr-client-roberto-agencia',
          }),
        };
      })
    );

    // Deduplicación inteligente por identidad: Si Unipile reporta múltiples cuentas para la misma persona/perfil
    // (por ejemplo, una sesión vieja caída en STOPPED/CREDENTIALS y una nueva reconectada en OK),
    // priorizar la que esté en OK y descartar/purgar la zombi obsoleta.
    const norm = (s?: string) => (s || "").trim().toLowerCase().replace(/[^a-z0-9]/g, "");
    const deduplicatedAccounts: ConnectedLinkedInAccount[] = [];

    for (const acc of mappedAccounts) {
      const accEmail = acc.email?.trim().toLowerCase();
      const accNormName = norm(acc.name);

      const existingIndex = deduplicatedAccounts.findIndex((d) => {
        const dEmail = d.email?.trim().toLowerCase();
        const dNormName = norm(d.name);
        if (accEmail && dEmail && accEmail === dEmail) return true;
        if (accNormName && dNormName && accNormName === dNormName) return true;
        return false;
      });

      if (existingIndex === -1) {
        deduplicatedAccounts.push(acc);
      } else {
        const existing = deduplicatedAccounts[existingIndex];
        // Si la nueva está OK y la existente no, reemplazarla y purgar la cuenta huérfana de Unipile
        if (acc.status === 'OK' && existing.status !== 'OK') {
          if (!existing.unipileAccountId.startsWith('demo-')) {
            unipile.deleteAccount(existing.unipileAccountId).catch(() => {});
          }
          deduplicatedAccounts[existingIndex] = acc;
        } else if (existing.status === 'OK' && acc.status !== 'OK') {
          // La existente ya está OK, purgar la que llegó con error
          if (!acc.unipileAccountId.startsWith('demo-')) {
            unipile.deleteAccount(acc.unipileAccountId).catch(() => {});
          }
        } else {
          // Si ambas tienen el mismo estado, conservar la más reciente
          const accTime = new Date(acc.connectedAt).getTime() || 0;
          const existTime = new Date(existing.connectedAt).getTime() || 0;
          if (accTime >= existTime) {
            deduplicatedAccounts[existingIndex] = acc;
          }
        }
      }
    }

    // Ordenar de forma determinista para que la cuenta principal de Roberto OrSe siempre encabece el listado
    const isRoberto = (a: any) => {
      const name = (a.name || '').toLowerCase();
      const email = (a.email || (a.connection_params as any)?.im?.username || '').toLowerCase();
      return name.includes('roberto') || email.includes('inhubflow');
    };

    linkedinAccounts.sort((a, b) => (isRoberto(b) ? 1 : 0) - (isRoberto(a) ? 1 : 0));
    deduplicatedAccounts.sort((a, b) => (isRoberto(b) ? 1 : 0) - (isRoberto(a) ? 1 : 0));

    return {
      configured: true,
      items: linkedinAccounts,
      accounts: deduplicatedAccounts,
    };
}

type LiveAccountsPayload = Awaited<ReturnType<typeof fetchLiveAccountsPayload>>;

function scopeLivePayloadForAuth(
  payload: LiveAccountsPayload,
  auth: Extract<Awaited<ReturnType<typeof requireAuth>>, { ok: true }>
): LiveAccountsPayload {
  const isUnscopedSuperAdmin =
    auth.isSuperAdmin && auth.effectiveUser.id === auth.sessionUser.id;
  if (isUnscopedSuperAdmin) return payload;

  const allowedIds = new Set<string>();
  const allowedRemoteIds = new Set<string>();
  try {
    const db = getSocialSellingDb();
    const rows = db
      .prepare("SELECT id, unipile_account_id FROM linkedin_accounts_v2 WHERE workspace_id = ?")
      .all(auth.workspaceId) as Array<{ id: string; unipile_account_id: string | null }>;
    for (const r of rows) {
      if (r.id) allowedIds.add(r.id);
      if (r.unipile_account_id) allowedRemoteIds.add(r.unipile_account_id);
    }
  } catch {
    // ignore db error
  }

  let scopedAccounts = (payload.accounts || []).filter(
    (acc) =>
      allowedIds.has(acc.id) ||
      allowedRemoteIds.has(acc.unipileAccountId) ||
      acc.ownerId === auth.workspaceId
  );

  if (!auth.isSuperAdmin && auth.effectiveUser.role === "member") {
    const assignedId = auth.effectiveUser.assignedAccountId;
    scopedAccounts = scopedAccounts.filter(
      (acc) =>
        acc.assignedUserId === auth.effectiveUser.id ||
        (assignedId && (acc.id === assignedId || acc.unipileAccountId === assignedId))
    );
  }

  const visibleRemoteIds = new Set(scopedAccounts.map((a) => a.unipileAccountId));
  const scopedItems = (payload.items || []).filter((item) => visibleRemoteIds.has(item.id));

  return {
    ...payload,
    items: scopedItems,
    accounts: scopedAccounts,
  };
}

export async function GET(req: NextRequest) {
  const auth = await requireAuth(req);
  if (!auth.ok) return auth.response;

  try {
    if (!unipile.isConfigured()) {
      return NextResponse.json({
        configured: false,
        items: [],
        accounts: [],
      });
    }

    const forceRefresh = req.nextUrl.searchParams.get('refresh') === '1';
    const cached = (!forceRefresh ? getCachedAccountsPayload() : null) as LiveAccountsPayload | null;
    if (cached) {
      return NextResponse.json(scopeLivePayloadForAuth(cached, auth));
    }

    let inFlight = getInFlightAccountsFetch() as Promise<LiveAccountsPayload> | null;
    if (!inFlight) {
      inFlight = fetchLiveAccountsPayload().finally(() => {
        setInFlightAccountsFetch(null);
      });
      setInFlightAccountsFetch(inFlight);
    }

    const payload = await inFlight;
    setCachedAccountsPayload(payload);

    return NextResponse.json(scopeLivePayloadForAuth(payload, auth));
  } catch (error: unknown) {
    console.error('[api/unipile/accounts] Error listando cuentas:', error);
    return NextResponse.json(
      {
        configured: false,
        error: 'No se pudieron consultar las cuentas de LinkedIn (Credenciales inactivas o expiradas)',
        message: error instanceof Error ? error.message : String(error),
        accounts: [],
        items: [],
      },
      { status: 200 }
    );
  }
}
