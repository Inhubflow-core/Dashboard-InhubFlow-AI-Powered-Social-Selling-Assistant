import { requireAuth } from '@/lib/auth/session';
import { getMemberScopeContext, isAccountAllowedForAuth, matchesMemberScope } from '@/lib/auth/member-scope';
import { getSocialSellingDb } from '@/lib/persistence/db';
import { NextRequest, NextResponse } from 'next/server';
import { unipile } from '@/lib/unipile/client';

// Cache en memoria para resolución rápida de chats por (accountId + leadName)
const chatResolutionCache = new Map<string, string>();

export async function POST(req: NextRequest) {
  const auth = await requireAuth(req);
  if (!auth.ok) return auth.response;

  try {
    const body = await req.json();
    const { chatId, text, accountId, attendeesIds, leadName, leadId } = body;

    if (!text || !text.trim()) {
      return NextResponse.json({ error: 'El texto del mensaje es obligatorio' }, { status: 400 });
    }

    let targetChatId = chatId;
    let targetAccountId = typeof accountId === 'string' && accountId.trim() ? accountId.trim() : undefined;
    if (targetAccountId && targetAccountId.startsWith('acc-li-')) {
      targetAccountId = targetAccountId.replace(/^acc-li-/, '').trim() || undefined;
    }

    const db = getSocialSellingDb();
    const memberScope = getMemberScopeContext(db, auth);
    if (targetAccountId && !isAccountAllowedForAuth(db, auth, targetAccountId)) {
      return NextResponse.json(
        { ok: false, error: 'No tienes permiso para operar esta cuenta de LinkedIn.' },
        { status: 403 }
      );
    }

    if (!targetAccountId && memberScope.scoped) {
      if (!memberScope.primaryAccountId) {
        return NextResponse.json(
          { ok: false, error: 'Tu usuario aún no tiene una cuenta de LinkedIn asignada.' },
          { status: 403 }
        );
      }
      targetAccountId = memberScope.primaryAccountId.replace(/^acc-li-/, '').trim();
    }

    if (!targetAccountId) {
      try {
        const accounts = await unipile.listAccounts();
        const accList = Array.isArray(accounts) ? accounts : ((accounts as any).items || []);
        const scopedAcc = accList.find((a: any) =>
          a?.id && isAccountAllowedForAuth(db, auth, String(a.id))
        );
        if (scopedAcc) targetAccountId = scopedAcc.id;
      } catch (err) {
        console.warn('[api/unipile/messages] Error buscando cuenta Unipile:', err);
      }
    }

    if (!targetAccountId && unipile.isSandboxMode()) {
      targetAccountId = 'sandbox-account';
    }

    // Si el chatId es un ID sintético interno (ej. 'conv-lead-roberto-orse') o falta:
    if (!targetChatId || targetChatId.startsWith('conv-')) {
      const cacheKey = `${targetAccountId || 'default'}:${(leadName || '').toLowerCase().trim()}`;
      if (chatResolutionCache.has(cacheKey)) {
        targetChatId = chatResolutionCache.get(cacheKey)!;
      } else if (targetAccountId && leadName) {
        try {
          // Listar los chats de la cuenta
          const chatsRes = await unipile.listChats(targetAccountId, 50);
          const chats = Array.isArray(chatsRes) ? chatsRes : (chatsRes.items || []);
          const normalizedTarget = leadName.toLowerCase().trim();

          for (const chat of chats) {
            // A. Coincidencia directa en el título/nombre del chat si existe
            if (chat.name && chat.name.toLowerCase().includes(normalizedTarget)) {
              targetChatId = chat.id;
              chatResolutionCache.set(cacheKey, chat.id);
              break;
            }

            // B. Coincidencia en los asistentes (attendees) del chat
            try {
              const attRes = await unipile.listChatAttendees(chat.id);
              const attendees = Array.isArray(attRes) ? attRes : ((attRes as any).items || []);
              const match = attendees.find((att: any) =>
                att.name && (
                  att.name.toLowerCase().includes(normalizedTarget) ||
                  normalizedTarget.includes(att.name.toLowerCase())
                )
              );
              if (match) {
                targetChatId = chat.id;
                chatResolutionCache.set(cacheKey, chat.id);
                break;
              }
            } catch {
              // Continuar revisando siguientes chats
            }
          }
        } catch (err) {
          console.warn('[api/unipile/messages] Error en búsqueda de chats en Unipile:', err);
        }
      }
    }

    // Si se logró resolver un targetChatId real de Unipile:
    if (targetChatId && !targetChatId.startsWith('conv-')) {
      try {
        const response = await unipile.sendMessage({
          chat_id: targetChatId,
          text: text.trim(),
        });
        return NextResponse.json({
          ok: true,
          type: 'message_sent',
          chatId: targetChatId,
          response,
          mode: unipile.isSandboxMode() ? 'sandbox' : 'live',
        });
      } catch (sendErr: unknown) {
        console.warn(`[api/unipile/messages] Error enviando a chatId ${targetChatId}:`, sendErr instanceof Error ? sendErr.message : sendErr);
        // Continuar abajo si hay alternativa de startChat
      }
    }

    // Si no hay chatId pero hay attendeesIds y targetAccountId, iniciar nuevo chat
    if (targetAccountId && attendeesIds && attendeesIds.length > 0) {
      const response = await unipile.startChat({
        account_id: targetAccountId,
        attendees_ids: attendeesIds,
        text: text.trim(),
      });
      return NextResponse.json({
        ok: true,
        type: 'chat_started',
        chatId: response.chat_id,
        response,
        mode: unipile.isSandboxMode() ? 'sandbox' : 'live',
      });
    }

    if (unipile.isSandboxMode()) {
      const fallbackAttendee = (attendeesIds && attendeesIds[0]) || leadId || leadName || 'sandbox-attendee';
      const response = await unipile.startChat({
        account_id: targetAccountId || 'sandbox-account',
        attendees_ids: attendeesIds?.length ? attendeesIds : [String(fallbackAttendee)],
        text: text.trim(),
      });
      return NextResponse.json({
        ok: true,
        type: 'chat_started',
        chatId: response.chat_id,
        response,
        mode: 'sandbox',
      });
    }

    return NextResponse.json({
      ok: false,
      error: 'No se pudo encontrar o resolver un chat activo de LinkedIn para este destinatario.',
      attemptedChatId: chatId,
    }, { status: 400 });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Error al enviar mensaje';
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

export async function GET(req: NextRequest) {
  const auth = await requireAuth(req);
  if (!auth.ok) return auth.response;

  try {
    const { searchParams } = new URL(req.url);
    const chatId = searchParams.get('chatId');
    const accountId = searchParams.get('accountId');

    if (chatId) {
      const db = getSocialSellingDb();
      const memberScope = getMemberScopeContext(db, auth);
      let isAllowed = unipile.isSandboxMode();

      if (!isAllowed) {
        const convRow = db
          .prepare(
            `SELECT metadata_json FROM inbox_conversations_v2
             WHERE workspace_id = ? AND (unipile_chat_id = ? OR id = ?)
             LIMIT 1`
          )
          .get(auth.workspaceId, chatId, chatId) as { metadata_json?: string } | undefined;

        if (convRow) {
          let meta: Record<string, unknown> = {};
          try {
            meta = convRow.metadata_json ? JSON.parse(convRow.metadata_json) : {};
          } catch {
            meta = {};
          }
          isAllowed = matchesMemberScope(meta, memberScope);
        } else {
          try {
            const accounts = await unipile.listAccounts();
            const accList = Array.isArray(accounts) ? accounts : ((accounts as any).items || []);
            const allowedAccounts = accList.filter(
              (a: any) => a?.id && isAccountAllowedForAuth(db, auth, String(a.id))
            );
            for (const acc of allowedAccounts) {
              try {
                const chatsRes = await unipile.listChats(String(acc.id), 50);
                const chats = Array.isArray(chatsRes) ? chatsRes : (chatsRes.items || []);
                if (chats.some((c: any) => String(c?.id) === chatId)) {
                  isAllowed = true;
                  break;
                }
              } catch {
                // Continuar revisando siguientes cuentas permitidas
              }
            }
          } catch (err) {
            console.warn('[api/unipile/messages] Error validando propiedad de chatId:', err);
          }
        }
      }

      if (!isAllowed) {
        return NextResponse.json(
          { ok: false, error: 'No tienes permiso para consultar mensajes de este chat.' },
          { status: 403 }
        );
      }

      const messages = await unipile.listMessages(chatId);
      return NextResponse.json({ ok: true, data: messages });
    }

    if (accountId) {
      const db = getSocialSellingDb();
      if (!isAccountAllowedForAuth(db, auth, accountId)) {
        return NextResponse.json(
          { ok: false, error: 'No tienes permiso para consultar chats de esta cuenta.' },
          { status: 403 }
        );
      }
      const chats = await unipile.listChats(accountId);
      return NextResponse.json({ ok: true, data: chats });
    }

    return NextResponse.json({ error: 'Especifica chatId o accountId' }, { status: 400 });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Error al consultar mensajes';
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
