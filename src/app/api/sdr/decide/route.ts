import { requireAuth } from "@/lib/auth/session";
import { NextRequest, NextResponse } from "next/server";
import {
  evaluateSdrDecisionWithGemini,
  type ConversationTurn,
} from "@/lib/sdr/autonomous-engine";
import type { KnowledgeSource, SdrAgentConfig } from "@/lib/sdr/types";
import {
  applyProductProfileToSdr,
  resolveSdrProductContext,
} from "@/lib/sdr/product-resolver";
import { getSocialSellingDb } from "@/lib/persistence/db";
import { createNotification } from "@/lib/notifications/service";

export async function POST(req: NextRequest) {
  const auth = await requireAuth(req);
  if (!auth.ok) return auth.response;

  try {
    const body = await req.json().catch(() => ({}));
    const inboundText = String(body.inboundText || "").trim();
    const senderName = typeof body.senderName === "string" ? body.senderName : undefined;
    const senderCompany = typeof body.senderCompany === "string" ? body.senderCompany : undefined;
    const senderHeadline = typeof body.senderHeadline === "string" ? body.senderHeadline : undefined;
    const senderLocation = typeof body.senderLocation === "string" ? body.senderLocation : undefined;
    const senderLinkedinUrl = typeof body.senderLinkedinUrl === "string" ? body.senderLinkedinUrl : undefined;
    const senderProviderId = typeof body.providerId === "string" ? body.providerId : undefined;
    const conversationHistory = Array.isArray(body.conversationHistory)
      ? (body.conversationHistory as ConversationTurn[])
      : undefined;
    const config = body.config as SdrAgentConfig;
    const knowledgeSources = (Array.isArray(body.knowledgeSources)
      ? body.knowledgeSources
      : []) as KnowledgeSource[];
    const accountId = typeof body.accountId === "string" ? body.accountId : undefined;
    const campaignId = typeof body.campaignId === "string" ? body.campaignId : undefined;
    const productId = typeof body.productId === "string" ? body.productId : undefined;
    const leadId = typeof body.leadId === "string" ? body.leadId : undefined;
    const threadId = typeof body.threadId === "string" ? body.threadId : undefined;

    if (!inboundText || !config) {
      return NextResponse.json(
        { ok: false, error: "Se requiere 'inboundText' y 'config'." },
        { status: 400 }
      );
    }

    const db = getSocialSellingDb();
    const resolvedProduct = resolveSdrProductContext(db, auth.workspaceId, {
      productId,
      campaignId,
      accountId,
      leadId,
    });
    const scoped = applyProductProfileToSdr(
      config,
      knowledgeSources,
      resolvedProduct?.product || null
    );

    const decision = await evaluateSdrDecisionWithGemini({
      workspaceId: auth.workspaceId,
      inboundText,
      conversationHistory,
      senderName,
      senderCompany,
      senderHeadline,
      senderLocation,
      senderLinkedinUrl,
      senderProviderId,
      activeProductName: scoped.activeProductName,
      config: scoped.config,
      knowledgeSources: scoped.knowledgeSources,
    });

    if (!body?.dryRun) {
      try {
        const entityTarget = leadId || threadId || senderName || "lead";
        if (decision.requiresHuman) {
          createNotification(db, {
            workspaceId: auth.workspaceId,
            targetUserId: auth.effectiveUser.id,
            category: "sdr_handoff",
            severity: "urgent",
            title: `Handoff IA → Humano: ${senderName || "Prospecto"}`,
            message: inboundText.slice(0, 140),
            actionUrl: leadId
              ? `/inbox?leadId=${encodeURIComponent(leadId)}`
              : senderName
              ? `/inbox?leadName=${encodeURIComponent(senderName)}`
              : "/sdr",
            entityKey: `handoff:${entityTarget}`,
          });
        } else if (scoped.config.mode === "copilot" || scoped.config.mode === "approval") {
          createNotification(db, {
            workspaceId: auth.workspaceId,
            targetUserId: auth.effectiveUser.id,
            category: "sdr_approval",
            severity: "high",
            title: "Respuesta SDR lista para aprobar",
            message: `${senderName || "Prospecto"}: ${inboundText.slice(0, 110)}`,
            actionUrl: "/sdr",
            entityKey: `approval:${entityTarget}`,
          });
        }
      } catch (notifErr) {
        console.warn("[api/sdr/decide] Error creando notificación:", notifErr);
      }
    }

    return NextResponse.json({
      ok: true,
      mode: decision.modeUsed,
      decision,
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Error en decisión SDR";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
