import { NextRequest } from "next/server";
import { requireAuth } from "@/lib/auth/session";
import {
  executeApprovedAction,
  getApprovedKnowledgeContext,
  resolveActiveLinkedInAccount,
  type ApprovalActionPayload,
} from "@/lib/bot/agent-helpers";
import { BOT_UI_LABELS, getBotLocale, type BotLocale } from "@/lib/bot/i18n";
import { runInhubAgentStream, type AgentStreamEvent } from "@/lib/agent/gemini-agent";
import {
  getSessionHistoryForModel,
  upsertAgentSessionMessage,
} from "@/lib/agent/sessions-store";
import { buildAgentSystemPrompt } from "@/lib/agent/system-prompt";
import { getDashboardPresenceSnapshot } from "@/lib/agent/tools";
import { getUserMemorySummary } from "@/lib/agent/tools-extended";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function t(locale: BotLocale, es: string, en: string, pt: string): string {
  if (locale === "en") return en;
  if (locale === "pt-BR") return pt;
  return es;
}

export async function POST(req: NextRequest) {
  const auth = await requireAuth(req);
  if (!auth.ok) return auth.response;

  const body = await req.json().catch(() => ({}));
  const locale = getBotLocale(typeof body.locale === "string" ? body.locale : undefined);
  const voiceMode = Boolean(body.voiceMode);
  const ui = BOT_UI_LABELS[locale];
  const message = String(body.message || "").trim();
  const sessionId = typeof body.sessionId === "string" && body.sessionId.trim()
    ? body.sessionId.trim()
    : `session-${Date.now()}`;
  const dashboardUserId =
    typeof body.userId === "string" && body.userId.trim()
      ? body.userId.trim()
      : auth.effectiveUser.id;
  const payload = (body.payload || {}) as Record<string, unknown>;
  const fileBase64 =
    typeof body.fileBase64 === "string"
      ? body.fileBase64
      : typeof body.imageBase64 === "string"
        ? body.imageBase64
        : undefined;
  const fileMimeType =
    typeof body.fileMimeType === "string"
      ? body.fileMimeType
      : typeof body.imageMimeType === "string"
        ? body.imageMimeType
        : undefined;
  const fileName = typeof body.fileName === "string" ? body.fileName : undefined;
  const clientHistory = Array.isArray(body.history)
    ? (body.history as Array<{ sender?: "user" | "bot"; text?: string }>)
    : [];

  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    async start(controller) {
      const sendEvent = (event: Record<string, unknown>) => {
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(event)}\n\n`));
        } catch {}
      };

      try {
        // Persistir turno del usuario en SQLite
        const userMsgId =
          typeof body.userMessageId === "string" && body.userMessageId.trim()
            ? body.userMessageId.trim()
            : `user-${Date.now()}`;
        if (message || fileName) {
          try {
            upsertAgentSessionMessage({
              sessionId,
              workspaceId: auth.workspaceId,
              userId: auth.effectiveUser.id,
              locale,
              titleHint: message || fileName,
              message: {
                id: userMsgId,
                sender: "user",
                text: message,
                attachmentName: fileName,
              },
            });
          } catch (err) {
            console.warn("[Agent Chat] Error saving user message:", err);
          }
        }

        // 1. Aprobación directa por voz/texto de un borrador pendiente en pantalla
        const lower = message.toLowerCase();
        const pendingApprovalWrap = payload?.pendingApproval as
          | { messageId?: string; cardIdx?: number; approval?: ApprovalActionPayload }
          | undefined;

        if (
          !fileBase64 &&
          pendingApprovalWrap?.approval &&
          !/^(c[oó]mo|qu[eé]|por qu[eé]|cu[aá]ndo|how |what |why |when |como |o que )/i.test(lower) &&
          /\b(aprueb[ao]|aprobad[oa]|apru[eé]bal[oa]|pub[líi]cal[oa]|m[aá]ndal[oa] a publicar|publicar(lo|la)?|publica(r)? ahora|publica eso|dale adelante|s[ií],?\s*(publica|env[ií]a|aprueba|manda)|est[aá] aprobad[oa]|ag[eé]ndal[oa]|approve|publish( it| now)?|go ahead and publish|aprovad[oa]|pode publicar|publica agora|agende)\b/i.test(
            lower
          )
        ) {
          sendEvent({
            type: "status",
            text: t(
              locale,
              "Ejecutando tu acción aprobada en LinkedIn...",
              "Executing your approved LinkedIn action...",
              "Executando sua ação aprovada no LinkedIn..."
            ),
          });
          const wantSchedule = /\b(ag[eé]ndal|program|schedule|agende|ma[ñn]ana|tomorrow|amanh[aã])\b/i.test(lower);
          const pendingApp = pendingApprovalWrap.approval;
          let scheduleIso = pendingApp.scheduledAt;
          if (wantSchedule && !scheduleIso) {
            scheduleIso = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();
          }

          const execRes = await executeApprovedAction(
            pendingApp,
            wantSchedule ? scheduleIso : undefined,
            locale,
            auth.workspaceId
          );
          const isPostAction = pendingApp.type === "post" && execRes.ok;
          const details = (execRes.details || {}) as Record<string, unknown>;
          const postCardData = isPostAction
            ? {
                id: details.id,
                title: details.title || pendingApp.title || "LinkedIn Post",
                content: details.content || pendingApp.preview,
                status: details.status || (wantSchedule ? "scheduled" : "published"),
                scheduledAt: details.scheduledAt,
                publishedAt: details.publishedAt,
                linkedinPostId: details.linkedinPostId,
                postUrl: details.postUrl,
                targetAccountId: details.accountId,
                format: "text",
                leadMagnetKeyword: "SISTEMA",
                createdAt: new Date().toISOString(),
              }
            : undefined;

          const reply = execRes.ok
            ? `✅ **${t(locale, "Listo.", "Done.", "Pronto.")}** ${execRes.message}`
            : `⚠️ ${t(
                locale,
                "No pude completar la acción:",
                "Could not complete the action:",
                "Não consegui concluir a ação:"
              )} ${execRes.message}`;

          const cards = postCardData ? [{ type: "post", data: postCardData }] : [];
          const botMsgId = `bot-${Date.now()}`;
          try {
            upsertAgentSessionMessage({
              sessionId,
              workspaceId: auth.workspaceId,
              userId: auth.effectiveUser.id,
              locale,
              message: { id: botMsgId, sender: "bot", text: reply, cards },
            });
          } catch {}

          sendEvent({ type: "delta", text: reply });
          sendEvent({
            type: "done",
            ok: execRes.ok,
            sessionId,
            messageId: botMsgId,
            reply,
            spokenText: execRes.ok
              ? t(
                  locale,
                  "Acción aprobada y ejecutada con éxito.",
                  "Action approved and executed successfully.",
                  "Ação aprovada e executada com sucesso."
                )
              : t(
                  locale,
                  "No se pudo completar la acción.",
                  "Could not complete the action.",
                  "Não foi possível concluir a ação."
                ),
            emotion: execRes.ok ? "happy" : "thinking",
            cards,
            syncedPost: postCardData,
            executedApproval:
              execRes.ok && pendingApprovalWrap.messageId !== undefined
                ? {
                    messageId: String(pendingApprovalWrap.messageId),
                    cardIdx: Number(pendingApprovalWrap.cardIdx || 0),
                    status: wantSchedule ? "scheduled" : "approved",
                  }
                : undefined,
            quickActions: ui.quickActions,
          });
          controller.close();
          return;
        }

        // 2. Contexto en vivo liviano para el System Prompt (datos profundos se consultan vía tools)
        const kb = getApprovedKnowledgeContext(auth.workspaceId);
        const activeAccount = await resolveActiveLinkedInAccount(auth.workspaceId);
        const { presence, ageSeconds, ageLabel } = getDashboardPresenceSnapshot(dashboardUserId);

        const linkedinStatusSummary = activeAccount.accountId
          ? `CONECTADA Y ACTIVA (${activeAccount.accountName})`
          : "DESCONECTADA (sin cuenta de LinkedIn activa)";
        const presenceSummary = presence
          ? `${presence.moduleLabel} (${presence.fullPath}, ${ageSeconds !== null && ageSeconds <= 180 ? "en vivo" : "reciente"} hace ${ageLabel || "poco"})`
          : "Sin pestaña del dashboard activa detectada";

        const userName =
          auth.effectiveUser.name ||
          (activeAccount.accountName ? activeAccount.accountName.trim().split(/\s+/)[0] : "") ||
          "Usuario";

        const userMemorySummary = getUserMemorySummary(auth.workspaceId, auth.effectiveUser.id);

        const systemPrompt = buildAgentSystemPrompt({
          locale,
          userName,
          companyName: kb.companyName || auth.effectiveUser.companyName || null,
          hasCustomKnowledge: kb.hasCustomKnowledge,
          kbContext: kb.contextText,
          sdrConfigSummary: kb.sdrConfigSummary,
          userMemorySummary,
          linkedinStatusSummary,
          presenceSummary,
          voiceMode,
        });

        // 3. Combinar historial persistido en SQLite (si existe) con fallback del cliente
        let modelHistory = getSessionHistoryForModel(
          sessionId,
          auth.workspaceId,
          auth.effectiveUser.id,
          24
        );
        // Remover el último mensaje si ya es el mensaje actual recién insertado
        if (
          modelHistory.length > 0 &&
          modelHistory[modelHistory.length - 1].sender === "user" &&
          modelHistory[modelHistory.length - 1].text.trim() === message
        ) {
          modelHistory = modelHistory.slice(0, -1);
        }
        if (modelHistory.length === 0 && clientHistory.length > 0) {
          modelHistory = clientHistory
            .filter((h) => h && typeof h.text === "string" && h.text.trim())
            .map((h) => ({
              sender: h.sender === "user" ? ("user" as const) : ("bot" as const),
              text: String(h.text),
            }));
        }

        // 4. Ejecutar el motor agéntico con Function Calling + Streaming
        const result = await runInhubAgentStream({
          systemPrompt,
          history: modelHistory,
          userMessage: message,
          attachment:
            fileBase64 && fileMimeType
              ? { base64: fileBase64, mimeType: fileMimeType, fileName }
              : undefined,
          toolCtx: {
            workspaceId: auth.workspaceId,
            userId: auth.effectiveUser.id,
            locale,
            dashboardUserId,
          },
          emit: (evt: AgentStreamEvent) => {
            sendEvent(evt as unknown as Record<string, unknown>);
          },
        });

        const botMsgId = `bot-${Date.now()}`;
        try {
          upsertAgentSessionMessage({
            sessionId,
            workspaceId: auth.workspaceId,
            userId: auth.effectiveUser.id,
            locale,
            message: {
              id: botMsgId,
              sender: "bot",
              text: result.reply,
              cards: result.cards,
            },
          });
        } catch (err) {
          console.warn("[Agent Chat] Error saving bot message:", err);
        }

        sendEvent({
          type: "done",
          ok: true,
          sessionId,
          messageId: botMsgId,
          reply: result.reply,
          spokenText: result.spokenText,
          emotion: result.emotion,
          cards: result.cards,
          modelUsed: result.modelUsed,
          quickActions: ui.quickActions,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Agent stream error";
        console.error("[API /agent/chat] Error:", err);
        sendEvent({ type: "error", reply: msg, ok: false });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
