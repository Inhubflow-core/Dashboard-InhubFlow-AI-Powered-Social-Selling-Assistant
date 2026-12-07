import { requireAuth } from "@/lib/auth/session";
import { NextRequest, NextResponse } from "next/server";
import { runSdrDecision, type SdrSimulationOutput } from "@/lib/sdr/simulation-engine";
import type { KnowledgeSource, SdrAgentConfig } from "@/lib/sdr/types";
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
    const config = body.config as SdrAgentConfig;
    const knowledgeSources = (Array.isArray(body.knowledgeSources) ? body.knowledgeSources : []) as KnowledgeSource[];

    if (!inboundText || !config) {
      return NextResponse.json(
        { ok: false, error: "Se requiere 'inboundText' y 'config'." },
        { status: 400 }
      );
    }

    // Motor base determinista (siempre garantiza clasificación, guardrails legales y fallback inmediato)
    const baseDecision: SdrSimulationOutput = runSdrDecision({
      inboundText,
      senderName,
      senderCompany,
      config,
      knowledgeSources,
    });

    const notifySdrEvent = (decision: SdrSimulationOutput) => {
      if (body?.dryRun) return;
      try {
        const db = getSocialSellingDb();
        if (decision.requiresHuman) {
          createNotification(db, {
            workspaceId: auth.workspaceId,
            targetUserId: auth.effectiveUser.id,
            category: "sdr_handoff",
            severity: "urgent",
            title: `Handoff IA → Humano: ${senderName || "Prospecto"}`,
            message: inboundText.slice(0, 140),
            actionUrl: senderName ? `/inbox?leadName=${encodeURIComponent(senderName)}` : "/sdr",
            entityKey: `handoff:${senderName || "lead"}`,
          });
        } else if (config.mode === "copilot") {
          createNotification(db, {
            workspaceId: auth.workspaceId,
            targetUserId: auth.effectiveUser.id,
            category: "sdr_approval",
            severity: "high",
            title: "Respuesta SDR lista para aprobar",
            message: `${senderName || "Prospecto"}: ${inboundText.slice(0, 110)}`,
            actionUrl: "/sdr",
            entityKey: `approval:${senderName || "lead"}`,
          });
        }
      } catch (notifErr) {
        console.warn("[api/sdr/decide] Error creando notificación:", notifErr);
      }
    };

    const apiKey = (process.env.GEMINI_API_KEY || "").trim();
    if (!apiKey || baseDecision.requiresHuman || baseDecision.intent === "unsubscribe") {
      notifySdrEvent(baseDecision);
      return NextResponse.json({
        ok: true,
        mode: "deterministic",
        decision: baseDecision,
      });
    }

    try {
      const start = Date.now();
      const approvedDocs = knowledgeSources
        .filter((k) => k.status === "approved")
        .slice(0, 6)
        .map((k) => `[${k.title} (${k.category})]:\n${k.content}`)
        .join("\n\n");

      const prompt = `
${config.systemPrompt}

CONTEXTO DE LA EMPRESA:
${config.companyContext}

INSTRUCCIONES ADICIONALES:
${config.customInstructions}

OBJETIVO DE CONVERSIÓN (${config.conversionGoalType}):
URL objetivo: ${config.targetUrl || config.bookingLink || ""}

DOCUMENTOS APROBADOS DE CONOCIMIENTO:
${approvedDocs || "Sin documentos adicionales."}

MENSAJE ENTRANTE DEL PROSPECTO (${senderName || "Prospecto"}, ${senderCompany || "Empresa B2B"}):
"${inboundText}"

INSTRUCCIÓN DE SALIDA:
Responde en el idioma del prospecto (${baseDecision.detectedLanguage}), de forma ejecutiva, concisa y natural para LinkedIn (máximo 4 líneas). No inventes precios ni funcionalidades fuera de los documentos aprobados. Devuelve únicamente el texto de respuesta al prospecto.
      `.trim();

      const candidateModels = [
        "gemini-3.1-flash-lite",
        "gemini-3-flash-preview",
        "gemini-flash-lite-latest",
        "gemini-3.5-flash-lite",
      ];

      for (const model of candidateModels) {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 6500);
        try {
          const res = await fetch(
            `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`,
            {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                contents: [{ parts: [{ text: prompt }] }],
              }),
              signal: controller.signal,
            }
          );
          clearTimeout(timeout);

          if (res.ok) {
            const json = await res.json();
            const aiReply = json?.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
            if (aiReply && aiReply.length > 10) {
              const aiDecision: SdrSimulationOutput = {
                ...baseDecision,
                replyDraft: aiReply,
                latencyMs: Math.max(120, Date.now() - start),
                model,
              };
              notifySdrEvent(aiDecision);
              return NextResponse.json({
                ok: true,
                mode: "ai_grounded",
                decision: aiDecision,
              });
            }
          }
        } catch {
          clearTimeout(timeout);
        }
      }
    } catch (aiErr) {
      console.warn("[api/sdr/decide] Fallback a motor determinista:", aiErr);
    }

    notifySdrEvent(baseDecision);
    return NextResponse.json({
      ok: true,
      mode: "deterministic_fallback",
      decision: baseDecision,
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Error en decisión SDR";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
