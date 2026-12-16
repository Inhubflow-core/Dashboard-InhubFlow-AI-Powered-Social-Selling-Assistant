import "server-only";
import {
  callGeminiMultimodal,
  resolveActiveLinkedInAccount,
  toSdrScopedKey,
} from "@/lib/bot/agent-helpers";
import { isResendConfigured, sendResendEmail } from "@/lib/email/resend";
import { createNotification } from "@/lib/notifications/service";
import { getSocialSellingDb } from "@/lib/persistence/db";
import {
  applyProductProfileToSdr,
  resolveSdrProductContext,
} from "@/lib/sdr/product-resolver";
import { INITIAL_KNOWLEDGE_SOURCES } from "@/lib/sdr/knowledge-data";
import { runSdrDecision, type SdrSimulationOutput } from "@/lib/sdr/simulation-engine";
import { DEFAULT_SDR_CONFIG } from "@/lib/sdr/store";
import type {
  KnowledgeSource,
  SdrActionType,
  SdrAgentConfig,
  SdrDecisionLog,
  SdrIntent,
  SdrPendingAction,
  SdrRiskLevel,
} from "@/lib/sdr/types";
import type { SupportedLanguage } from "@/lib/signals/language-detector";
import { unipile } from "@/lib/unipile/client";

export type SdrStateKey = "config" | "knowledge" | "pending" | "logs" | "products";

export function readSdrStateKey<T>(workspaceId: string, key: SdrStateKey, fallback: T): T {
  const ws = (workspaceId || "default").trim() || "default";
  try {
    const db = getSocialSellingDb();
    const scopedKey = toSdrScopedKey(ws, key);
    const row = db
      .prepare("SELECT payload_json FROM sdr_state_v2 WHERE key = ? AND workspace_id = ?")
      .get(scopedKey, ws) as { payload_json?: string } | undefined;
    if (!row?.payload_json) return fallback;
    return JSON.parse(row.payload_json) as T;
  } catch {
    return fallback;
  }
}

export function writeSdrStateKey(workspaceId: string, key: SdrStateKey, data: unknown): void {
  const ws = (workspaceId || "default").trim() || "default";
  const db = getSocialSellingDb();
  const scopedKey = toSdrScopedKey(ws, key);
  db.prepare(
    `INSERT INTO sdr_state_v2 (key, workspace_id, updated_at, payload_json)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET
       updated_at = excluded.updated_at,
       payload_json = excluded.payload_json
     WHERE sdr_state_v2.workspace_id = excluded.workspace_id`
  ).run(scopedKey, ws, new Date().toISOString(), JSON.stringify(data));
}

export interface ConversationTurn {
  sender: string;
  text: string;
  timestamp?: string;
}

export interface ProspectJourneyContext {
  lastSequenceStep: "connect" | "dm1" | "dm2" | "dm3" | "unknown";
  stage?: string;
  signalSource?: string;
  signalSnippet?: string;
  leadCommentText?: string;
  sourceAuthorName?: string;
  warmupStepsCompleted: string[];
  lastOutboundSummary?: string;
}

export interface SdrAutonomousEvaluationInput {
  workspaceId: string;
  inboundText: string;
  conversationHistory?: ConversationTurn[];
  senderName?: string;
  senderCompany?: string;
  senderHeadline?: string;
  senderLocation?: string;
  senderLinkedinUrl?: string;
  senderProviderId?: string;
  journeyContext?: ProspectJourneyContext | null;
  activeProductName?: string;
  config: SdrAgentConfig;
  knowledgeSources: KnowledgeSource[];
}

function normalizeUrlSlug(url?: string | null): string {
  const raw = String(url || "").trim().toLowerCase();
  const match = raw.match(/linkedin\.com\/in\/([^/?#&]+)/i);
  return match?.[1] ? match[1] : raw.replace(/\/+$/, "");
}

/**
 * Construye el expediente completo del recorrido del prospecto en Campañas y Signal Radar
 * desde `crm_leads_360` para que Inhub SDR IA sepa en qué DM respondió y qué calentamiento hubo.
 */
export function resolveProspectJourneyContext(
  workspaceId: string,
  hints: { senderName?: string; linkedinUrl?: string; providerId?: string }
): ProspectJourneyContext | null {
  try {
    const db = getSocialSellingDb();
    const rows = db
      .prepare(
        "SELECT full_name, linkedin_url, stage, metadata_json FROM crm_leads_360 WHERE workspace_id = ? ORDER BY updated_at DESC LIMIT 300"
      )
      .all(workspaceId) as Array<{
      full_name: string;
      linkedin_url: string | null;
      stage: string;
      metadata_json: string;
    }>;

    const targetSlug = normalizeUrlSlug(hints.linkedinUrl);
    const targetName = (hints.senderName || "").trim().toLowerCase();
    const targetPid = (hints.providerId || "").trim();

    let matchedRow: (typeof rows)[number] | undefined;
    for (const r of rows) {
      let meta: Record<string, any> = {};
      try {
        meta = r.metadata_json ? JSON.parse(r.metadata_json) : {};
      } catch {
        meta = {};
      }
      if (targetPid && meta.providerId === targetPid) {
        matchedRow = r;
        break;
      }
      if (targetSlug && normalizeUrlSlug(r.linkedin_url) === targetSlug) {
        matchedRow = r;
        break;
      }
      if (targetName && (r.full_name || "").trim().toLowerCase() === targetName) {
        matchedRow = r;
        break;
      }
    }

    if (!matchedRow) return null;

    let meta: Record<string, any> = {};
    try {
      meta = matchedRow.metadata_json ? JSON.parse(matchedRow.metadata_json) : {};
    } catch {
      meta = {};
    }

    const stepHistory: string[] = Array.isArray(meta.stepHistory)
      ? meta.stepHistory.map((s: unknown) => String(s))
      : [];
    const timeline: Array<{ title?: string; detail?: string }> = Array.isArray(meta.timeline)
      ? meta.timeline
      : [];

    const warmupStepsCompleted: string[] = [];
    const allLabels = [
      ...stepHistory,
      ...timeline.map((t) => `${t.title || ""} ${t.detail || ""}`),
    ]
      .join(" | ")
      .toLowerCase();

    if (allLabels.includes("visit") || allLabels.includes("visitar")) {
      warmupStepsCompleted.push("Visita al perfil");
    }
    if (allLabels.includes("like") || allLabels.includes("comentario")) {
      warmupStepsCompleted.push("Like/Comentario en post propio");
    }
    if (allLabels.includes("reply") || allLabels.includes("respuesta a su comentario")) {
      warmupStepsCompleted.push("Reply a su comentario");
    }
    if (allLabels.includes("connect") || allLabels.includes("conectar")) {
      warmupStepsCompleted.push("Seguir + Conectar");
    }

    let lastSequenceStep: ProspectJourneyContext["lastSequenceStep"] = "unknown";
    const lastHist = (stepHistory[stepHistory.length - 1] || "").toLowerCase();
    const latestTimelineTitle = (timeline[0]?.title || "").toLowerCase();
    const stepProbe = `${lastHist} ${latestTimelineTitle}`;

    if (stepProbe.includes("06") || stepProbe.includes("dm 03") || stepProbe.includes("value_prop")) {
      lastSequenceStep = "dm3";
    } else if (stepProbe.includes("05") || stepProbe.includes("dm 02") || stepProbe.includes("followup")) {
      lastSequenceStep = "dm2";
    } else if (stepProbe.includes("04") || stepProbe.includes("dm 01") || stepProbe.includes("icebreaker")) {
      lastSequenceStep = "dm1";
    } else if (stepProbe.includes("03") || stepProbe.includes("connect") || stepProbe.includes("conectar")) {
      lastSequenceStep = "connect";
    } else if (typeof meta.currentStepIndex === "number") {
      if (meta.currentStepIndex >= 6) lastSequenceStep = "dm3";
      else if (meta.currentStepIndex === 5) lastSequenceStep = "dm2";
      else if (meta.currentStepIndex === 4) lastSequenceStep = "dm1";
      else if (meta.currentStepIndex >= 3) lastSequenceStep = "connect";
    }

    return {
      lastSequenceStep,
      stage: matchedRow.stage,
      signalSource: typeof meta.signalSource === "string" ? meta.signalSource : undefined,
      signalSnippet: typeof meta.signalSnippet === "string" ? meta.signalSnippet : undefined,
      leadCommentText: typeof meta.leadCommentText === "string" ? meta.leadCommentText : undefined,
      sourceAuthorName: typeof meta.sourceAuthorName === "string" ? meta.sourceAuthorName : undefined,
      warmupStepsCompleted,
      lastOutboundSummary: timeline[0]?.detail ? String(timeline[0].detail).slice(0, 160) : undefined,
    };
  } catch {
    return null;
  }
}

export interface SdrAutonomousEvaluationOutput extends SdrSimulationOutput {
  modeUsed: "ai_structured" | "deterministic" | "safe_handoff_fallback";
  suggestedPipelineStage?: "qualified" | "meeting_booked" | "not_interested";
}

const VALID_INTENTS = new Set<SdrIntent>([
  "interested",
  "meeting_request",
  "pricing_question",
  "product_question",
  "objection",
  "integration_question",
  "proposal_request",
  "not_interested",
  "unsubscribe",
  "human_requested",
  "referral",
  "ooo",
  "ambiguous",
  "hostile_or_legal",
]);

const VALID_ACTIONS = new Set<SdrActionType>([
  "answer",
  "ask_clarification",
  "offer_slots",
  "create_proposal",
  "stop_outreach",
  "handoff",
  "no_action",
]);

const VALID_RISKS = new Set<SdrRiskLevel>(["low", "medium", "high"]);

function isCustomKnowledgePresent(sources: KnowledgeSource[]): boolean {
  const defaultIds = new Set(["kb-01", "kb-02", "kb-03", "kb-04", "kb-05"]);
  return sources.some(
    (d) =>
      d &&
      d.status === "approved" &&
      (String(d.id || "").startsWith("kb-copilot-") ||
        String(d.id || "").startsWith("kb-custom-") ||
        !defaultIds.has(String(d.id || "")))
  );
}

function buildSafeNeutralFallback(
  base: SdrSimulationOutput,
  hasCustomKnowledge: boolean,
  senderName?: string
): SdrAutonomousEvaluationOutput {
  if (!hasCustomKnowledge) {
    return {
      ...base,
      modeUsed: "deterministic",
    };
  }

  const firstName = senderName ? senderName.trim().split(/\s+/)[0] : "";
  const greeting = firstName ? `${firstName}` : "";
  let replyDraft = `Hola${greeting ? ` ${greeting}` : ""}, muchas gracias por tu mensaje. Estoy revisando tu consulta con nuestro equipo para darte una respuesta precisa a la brevedad.`;
  if (base.detectedLanguage === "en") {
    replyDraft = `Hi${greeting ? ` ${greeting}` : ""}, thank you for your message. I am reviewing your inquiry with our team so we can get back to you with an accurate response shortly.`;
  } else if (base.detectedLanguage === "pt") {
    replyDraft = `Olá${greeting ? ` ${greeting}` : ""}, muito obrigado pela sua mensagem. Estou revisando sua consulta com nossa equipe para responder com precisão em breve.`;
  }

  return {
    ...base,
    confidence: 0.65,
    requiresHuman: true,
    recommendedAction: "handoff",
    reasonCode: "safe_handoff_no_hallucination",
    reasoningSummary:
      "El modelo de IA no estuvo disponible temporalmente y el workspace tiene conocimiento personalizado; se escala a humano para evitar respuestas genéricas.",
    replyDraft,
    modeUsed: "safe_handoff_fallback",
  };
}

/**
 * Evalúa un mensaje entrante de LinkedIn usando Gemini con salida JSON estructurada,
 * historial completo de la conversación, RAG del cliente y los 2 caminos de conversión.
 */
export async function evaluateSdrDecisionWithGemini(
  input: SdrAutonomousEvaluationInput
): Promise<SdrAutonomousEvaluationOutput> {
  const start = Date.now();
  const baseDecision = runSdrDecision({
    inboundText: input.inboundText,
    senderName: input.senderName,
    senderCompany: input.senderCompany,
    senderHeadline: input.senderHeadline,
    senderLocation: input.senderLocation,
    config: input.config,
    knowledgeSources: input.knowledgeSources,
  });

  // Guardrails críticos inmediatos (legal/hostil y opt-out)
  if (baseDecision.intent === "hostile_or_legal" || baseDecision.intent === "unsubscribe") {
    return {
      ...baseDecision,
      modeUsed: "deterministic",
    };
  }

  const approvedDocs = input.knowledgeSources.filter((k) => k && k.status === "approved");
  const hasCustom = isCustomKnowledgePresent(approvedDocs);

  const docsText = approvedDocs
    .slice(0, 8)
    .map((k) => `### [${k.category.toUpperCase()}] ${k.title}\n${k.content.trim()}`)
    .join("\n\n")
    .slice(0, 12000);

  const historyLines = (input.conversationHistory || [])
    .slice(-10)
    .map((m) => `- ${m.sender === "me" || m.sender === "sdr_ai" ? "Nosotros (SDR)" : input.senderName || "Prospecto"}: ${m.text}`)
    .join("\n");

  const goalType = input.config.conversionGoalType || "send_landing_demo";
  const targetUrl = (input.config.targetUrl || input.config.bookingLink || "").trim();
  const bookingUrl = (input.config.bookingLink || input.config.targetUrl || "").trim();

  const conversionRules =
    goalType === "schedule_meeting"
      ? `OBJETIVO DE CONVERSIÓN ACTIVO: AGENDAR REUNIÓN COMERCIAL (sin calendario interno).
- ${bookingUrl ? `El cliente configuró su propio enlace de agenda externa: ${bookingUrl}. Cuando el prospecto esté listo o pida reunión, invítalo a elegir día y hora en ese enlace o coordina por mensaje.` : "El cliente no configuró enlace externo de calendario. Propón 2 opciones de días/horarios hábiles conversacionales (ej. mañana por la tarde o pasado por la mañana) para coordinar por DM."}
- Si el prospecto ya confirmó explícitamente un día/hora o agendó en el enlace, devuelve "suggestedPipelineStage": "meeting_booked".`
      : `OBJETIVO DE CONVERSIÓN ACTIVO: ENVIAR LINK DE CONVERSIÓN (${goalType === "send_landing_demo" ? "Landing / Video Demo" : "Enlace Personalizado"}).
- PROHIBIDO proponer reuniones, videollamadas o llamadas telefónicas.
- Responde dudas y objeciones con claridad y, cuando haya interés, dirige al prospecto al enlace oficial: ${targetUrl || "(solicita al equipo el enlace si falta)"}
- Texto CTA sugerido: ${input.config.ctaPitchText || "Te comparto el enlace directo para que puedas evaluarlo:"}`;

  const journey =
    input.journeyContext !== undefined
      ? input.journeyContext
      : resolveProspectJourneyContext(input.workspaceId, {
          senderName: input.senderName,
          linkedinUrl: input.senderLinkedinUrl,
          providerId: input.senderProviderId,
        });

  let journeyStageGuidance = "";
  if (journey?.lastSequenceStep === "dm1" || journey?.lastSequenceStep === "connect") {
    journeyStageGuidance =
      "ETAPA ACTUAL DEL EMBUDO: El prospecto respondió al DM 1 (reconexión cálida sin preguntas). NO lances el pitch ni el link de agenda todavía (a menos que pida reunión o info explícitamente). Responde de forma humana a lo que dijo y haz la transición suave hacia una PREGUNTA DE DIAGNÓSTICO (objetivo de DM 2) para saber si tiene el dolor que resolvemos.";
  } else if (journey?.lastSequenceStep === "dm2") {
    journeyStageGuidance =
      "ETAPA ACTUAL DEL EMBUDO: El prospecto respondió a la fase de DIAGNÓSTICO (DM 2). Valida su respuesta sobre el reto/dolor; si falta claridad haz 1 pregunta breve más, y si confirma el dolor enlázalo con nuestra Propuesta de Valor + CTA suave (objetivo de DM 3: ofrecer VSL/presentación/página de producto o proponer reunión de 15 min).";
  } else if (journey?.lastSequenceStep === "dm3") {
    journeyStageGuidance =
      "ETAPA ACTUAL DEL EMBUDO: El prospecto respondió tras la Propuesta de Valor (DM 3). Resuelve objeciones/dudas, comparte el enlace o recurso solicitado de la Base de Conocimiento, o propone horarios concretos para agendar.";
  }

  const systemPrompt = `Eres un motor de decisión SDR B2B en LinkedIn de máxima precisión.
${input.config.systemPrompt || ""}

CONTEXTO DE LA EMPRESA CLIENTE:
${input.config.companyContext || "Empresa B2B"}
${
  input.activeProductName
    ? `\nPRODUCTO / OFERTA ACTIVA PARA ESTE PROSPECTO: ${input.activeProductName}
- Responde EXCLUSIVAMENTE sobre esta oferta y su enlace de conversión; no menciones otros productos de la empresa salvo que el prospecto pregunte explícitamente.\n`
    : ""
}
INSTRUCCIONES PERSONALIZADAS:
${input.config.customInstructions || "Sé conciso, ejecutivo y natural."}

${conversionRules}

${journeyStageGuidance ? `CONDUCCIÓN POR ETAPA DE SECUENCIA:\n${journeyStageGuidance}\n` : ""}
BASE DE CONOCIMIENTO APROBADA (ÚNICA FUENTE DE VERDAD):
${docsText || "Sin documentos adicionales aprobados."}

REGLAS ESTRICTAS DE SALIDA (JSON):
1. Analiza el último mensaje entrante considerando el historial de conversación.
2. Responde en el idioma del prospecto (es, en o pt).
3. NUNCA inventes precios, funcionalidades ni enlaces fuera de la Base de Conocimiento o de la configuración.
4. Si el prospecto pide hablar con una persona real, solicita descuento especial fuera de tabla, hay queja seria o no tienes certeza (>=0.80) con los documentos aprobados, marca "requiresHuman": true y "recommendedAction": "handoff".
5. El campo "replyDraft" debe sonar 100% humano, natural para DM de LinkedIn (máximo 4-5 líneas), usando el nombre de pila del prospecto si está disponible.
6. Devuelve ÚNICAMENTE un objeto JSON válido con estas claves exactas:
{
  "intent": "interested | meeting_request | pricing_question | product_question | objection | integration_question | proposal_request | not_interested | unsubscribe | human_requested | referral | ooo | ambiguous | hostile_or_legal",
  "confidence": 0.92,
  "riskLevel": "low | medium | high",
  "recommendedAction": "answer | ask_clarification | offer_slots | create_proposal | stop_outreach | handoff | no_action",
  "requiresHuman": false,
  "reasonCode": "codigo_corto_snake_case",
  "reasoningSummary": "Explicación breve en español de por qué se tomó esta decisión",
  "replyDraft": "Texto listo para enviar al prospecto en LinkedIn",
  "citations": ["Título del documento usado"],
  "detectedLanguage": "es | en | pt",
  "suggestedPipelineStage": "qualified | meeting_booked | not_interested | null"
}`;

  const journeyBlock = journey
    ? `\nEXPEDIENTE Y RECORRIDO DEL PROSPECTO:
- Último paso alcanzado en secuencia: ${journey.lastSequenceStep.toUpperCase()}
- Señal de origen: ${journey.signalSource || "N/A"}
- Comentario previo del prospecto: ${journey.leadCommentText ? `"${journey.leadCommentText.slice(0, 260)}"` : "N/A"}
- Calentamiento previo completado: ${journey.warmupStepsCompleted.length > 0 ? journey.warmupStepsCompleted.join(", ") : "N/A"}`
    : "";

  const userPrompt = `PERFIL DEL PROSPECTO:
- Nombre: ${input.senderName || "Prospecto"}
- Empresa: ${input.senderCompany || "No especificada"}
- Cargo/Titular: ${input.senderHeadline || "No especificado"}
- Ubicación: ${input.senderLocation || "No especificada"}${journeyBlock}

HISTORIAL PREVIO DEL CHAT:
${historyLines || "(Sin mensajes previos)"}

ÚLTIMO MENSAJE ENTRANTE A EVALUAR:
"${input.inboundText}"`;

  const aiRes = await callGeminiMultimodal({
    systemPrompt,
    turns: [{ role: "user", parts: [{ text: userPrompt }] }],
    temperature: 0.45,
    maxOutputTokens: 1200,
    jsonMode: true,
    preferFast: false,
  });

  if (!aiRes.ok || !aiRes.text) {
    return buildSafeNeutralFallback(baseDecision, hasCustom, input.senderName);
  }

  try {
    const cleanedJson = aiRes.text
      .replace(/^```json\s*/i, "")
      .replace(/^```\s*/i, "")
      .replace(/\s*```$/i, "")
      .trim();
    const parsed = JSON.parse(cleanedJson) as Record<string, unknown>;

    const rawIntent = String(parsed.intent || baseDecision.intent);
    const intent: SdrIntent = VALID_INTENTS.has(rawIntent as SdrIntent)
      ? (rawIntent as SdrIntent)
      : baseDecision.intent;

    const rawAction = String(parsed.recommendedAction || baseDecision.recommendedAction);
    const recommendedAction: SdrActionType = VALID_ACTIONS.has(rawAction as SdrActionType)
      ? (rawAction as SdrActionType)
      : baseDecision.recommendedAction;

    const rawRisk = String(parsed.riskLevel || baseDecision.riskLevel);
    const riskLevel: SdrRiskLevel = VALID_RISKS.has(rawRisk as SdrRiskLevel)
      ? (rawRisk as SdrRiskLevel)
      : baseDecision.riskLevel;

    const rawConf = Number(parsed.confidence);
    const confidence = Number.isFinite(rawConf)
      ? Math.max(0.1, Math.min(0.99, rawConf))
      : baseDecision.confidence;

    const replyDraft = typeof parsed.replyDraft === "string" && parsed.replyDraft.trim().length > 4
      ? parsed.replyDraft.trim()
      : baseDecision.replyDraft;

    const rawLang = String(parsed.detectedLanguage || baseDecision.detectedLanguage);
    const detectedLanguage: SupportedLanguage =
      rawLang === "en" || rawLang === "pt" || rawLang === "es"
        ? rawLang
        : baseDecision.detectedLanguage;

    const requiresHuman =
      typeof parsed.requiresHuman === "boolean"
        ? parsed.requiresHuman
        : intent === "human_requested" || riskLevel === "high";

    const citations = Array.isArray(parsed.citations)
      ? parsed.citations.map((c) => String(c)).filter(Boolean).slice(0, 5)
      : baseDecision.citations;

    const rawStage = String(parsed.suggestedPipelineStage || "");
    const suggestedPipelineStage =
      rawStage === "qualified" || rawStage === "meeting_booked" || rawStage === "not_interested"
        ? rawStage
        : undefined;

    return {
      intent,
      confidence,
      riskLevel,
      recommendedAction,
      requiresHuman,
      reasonCode: typeof parsed.reasonCode === "string" && parsed.reasonCode ? parsed.reasonCode : "ai_structured_decision",
      reasoningSummary:
        typeof parsed.reasoningSummary === "string" && parsed.reasoningSummary
          ? parsed.reasoningSummary
          : baseDecision.reasoningSummary,
      replyDraft,
      citations,
      latencyMs: Math.max(120, Date.now() - start),
      model: aiRes.modelUsed || input.config.model,
      detectedLanguage,
      modeUsed: "ai_structured",
      suggestedPipelineStage,
    };
  } catch (err) {
    console.warn("[SDR Engine] Error parseando JSON de Gemini:", err);
    return buildSafeNeutralFallback(baseDecision, hasCustom, input.senderName);
  }
}

/**
 * Envía una respuesta real a LinkedIn vía Unipile y sincroniza el historial en inbox_conversations_v2.
 */
export async function dispatchSdrReplyToLinkedIn(params: {
  workspaceId: string;
  accountId?: string;
  chatId?: string;
  conversationId?: string;
  leadName: string;
  text: string;
}): Promise<{
  ok: boolean;
  sentToLinkedIn: boolean;
  chatId?: string;
  error?: string;
}> {
  const ws = (params.workspaceId || "default").trim() || "default";
  const text = params.text.trim();
  if (!text) return { ok: false, sentToLinkedIn: false, error: "Mensaje vacío." };

  const db = getSocialSellingDb();
  let targetAccountId = (params.accountId || "").replace(/^acc-li-/, "").trim();
  if (!targetAccountId) {
    const active = await resolveActiveLinkedInAccount(ws);
    targetAccountId = active.accountId || "";
  }

  let resolvedChatId =
    params.chatId && !params.chatId.startsWith("conv-") ? params.chatId.trim() : "";

  // Buscar conversación en inbox_conversations_v2 para resolver unipile_chat_id y actualizar mensajes
  const convRows = db
    .prepare(
      "SELECT id, lead_name, unipile_chat_id, metadata_json FROM inbox_conversations_v2 WHERE workspace_id = ? ORDER BY updated_at DESC LIMIT 80"
    )
    .all(ws) as Array<{
    id: string;
    lead_name: string;
    unipile_chat_id?: string | null;
    metadata_json?: string | null;
  }>;

  const cleanLeadName = params.leadName.trim().toLowerCase();
  const convMatch = convRows.find(
    (r) =>
      (params.conversationId && r.id === params.conversationId) ||
      (params.chatId && (r.id === params.chatId || r.unipile_chat_id === params.chatId)) ||
      (cleanLeadName && r.lead_name.trim().toLowerCase() === cleanLeadName)
  );

  if (!resolvedChatId && convMatch?.unipile_chat_id && !convMatch.unipile_chat_id.startsWith("conv-")) {
    resolvedChatId = convMatch.unipile_chat_id;
  }

  // Si aún falta chatId real y Unipile está activo, buscar en chats recientes de Unipile por nombre
  if (!resolvedChatId && targetAccountId && unipile.isConfigured() && !unipile.isSandboxMode()) {
    try {
      const chatsRes = await unipile.listChats(targetAccountId, 30);
      const chats = Array.isArray(chatsRes) ? chatsRes : chatsRes.items || [];
      for (const chat of chats) {
        if (chat.name && cleanLeadName && chat.name.toLowerCase().includes(cleanLeadName)) {
          resolvedChatId = chat.id;
          break;
        }
      }
    } catch (err) {
      console.warn("[SDR Dispatch] Error buscando chat en Unipile:", err);
    }
  }

  let sentToLinkedIn = false;
  let sendError: string | undefined;

  if (resolvedChatId && unipile.isConfigured()) {
    try {
      await unipile.sendMessage({
        chat_id: resolvedChatId,
        text,
      });
      sentToLinkedIn = true;
    } catch (err) {
      sendError = err instanceof Error ? err.message : String(err);
      console.warn("[SDR Dispatch] Error enviando DM vía Unipile:", sendError);
    }
  } else if (!unipile.isConfigured()) {
    sendError = "Unipile no configurado en el servidor.";
  } else if (!resolvedChatId) {
    sendError = "No se encontró chat_id de Unipile para esta conversación.";
  }

  // Actualizar conversación en Inbox SQLite aunque el envío externo haya sido diferido
  if (convMatch) {
    const nowIso = new Date().toISOString();
    let meta: Record<string, any> = {};
    try {
      meta = convMatch.metadata_json ? JSON.parse(convMatch.metadata_json) : {};
    } catch {}
    const messages = Array.isArray(meta.messages) ? meta.messages : [];
    messages.push({
      id: `msg-sdr-${Date.now()}`,
      sender: "me",
      senderId: "sdr_ai",
      senderName: "InhubFlow SDR IA",
      isSender: true,
      text,
      timestamp: nowIso,
    });
    meta.messages = messages;
    meta.lastMessage = text;
    meta.lastMessageAt = nowIso;
    meta.lastMessageTime = nowIso;
    meta.unread = false;
    if (resolvedChatId) meta.unipileChatId = resolvedChatId;

    db.prepare(
      `UPDATE inbox_conversations_v2
       SET unipile_chat_id = COALESCE(?, unipile_chat_id),
           unread = 0,
           updated_at = ?,
           metadata_json = ?
       WHERE id = ? AND workspace_id = ?`
    ).run(resolvedChatId || null, nowIso, JSON.stringify(meta), convMatch.id, ws);
  }

  return {
    ok: true,
    sentToLinkedIn,
    chatId: resolvedChatId || undefined,
    error: sendError,
  };
}

function countTrailingAutoTurns(history: ConversationTurn[]): number {
  let count = 0;
  for (let i = history.length - 1; i >= 0; i--) {
    const s = String(history[i]?.sender || "").toLowerCase();
    if (s === "me" || s === "sdr_ai" || s === "outbound") {
      count++;
    } else {
      break;
    }
  }
  return count;
}

/**
 * Procesa un mensaje entrante real desde el webhook de Unipile usando la configuración SDR del workspace.
 */
export async function processInboundMessageWithSdr(params: {
  workspaceId: string;
  accountId?: string;
  accountName?: string;
  chatId?: string;
  conversationId?: string;
  leadId?: string;
  senderName: string;
  senderHeadline?: string;
  senderCompany?: string;
  senderLocation?: string;
  inboundText: string;
  conversationHistory?: ConversationTurn[];
}): Promise<{
  handled: boolean;
  skipped?: boolean;
  reason?: string;
  status?: SdrDecisionLog["status"];
  sentToLinkedIn?: boolean;
}> {
  const ws = (params.workspaceId || "default").trim() || "default";
  const inboundText = params.inboundText.trim();
  if (!inboundText) {
    return { handled: false, skipped: true, reason: "empty_message" };
  }

  const storedConfig = readSdrStateKey<Partial<SdrAgentConfig>>(ws, "config", {});
  const config: SdrAgentConfig = {
    ...DEFAULT_SDR_CONFIG,
    ...storedConfig,
  };

  if (config.mode === "off") {
    return { handled: false, skipped: true, reason: "mode_off" };
  }

  const storedKnowledge = readSdrStateKey<KnowledgeSource[]>(ws, "knowledge", INITIAL_KNOWLEDGE_SOURCES);
  const baseKnowledge = Array.isArray(storedKnowledge) && storedKnowledge.length > 0
    ? storedKnowledge
    : INITIAL_KNOWLEDGE_SOURCES;

  const db = getSocialSellingDb();
  const resolvedProduct = resolveSdrProductContext(db, ws, {
    accountId: params.accountId,
    leadId: params.leadId,
  });
  const scoped = applyProductProfileToSdr(
    config,
    baseKnowledge,
    resolvedProduct?.product || null
  );

  const history = params.conversationHistory || [];
  const decision = await evaluateSdrDecisionWithGemini({
    workspaceId: ws,
    inboundText,
    conversationHistory: history,
    senderName: params.senderName,
    senderCompany: params.senderCompany,
    senderHeadline: params.senderHeadline,
    senderLocation: params.senderLocation,
    activeProductName: scoped.activeProductName,
    config: scoped.config,
    knowledgeSources: scoped.knowledgeSources,
  });

  // Aplicar guardrails del workspace
  let requiresHuman = decision.requiresHuman;
  let reasonCode = decision.reasonCode;

  const threshold = typeof config.confidenceThreshold === "number" ? config.confidenceThreshold : 0.85;
  if (decision.confidence < threshold || decision.riskLevel === "high") {
    requiresHuman = true;
    if (decision.confidence < threshold) reasonCode = "below_confidence_threshold";
  }

  const maxTurns = typeof config.maxAutoTurns === "number" && config.maxAutoTurns > 0 ? config.maxAutoTurns : 3;
  const sdrTurns = history.filter((h) => {
    const s = String(h.sender || "").toLowerCase();
    return s === "me" || s === "sdr_ai" || s === "outbound";
  }).length;
  if (sdrTurns >= maxTurns) {
    requiresHuman = true;
    reasonCode = "max_auto_turns_reached";
  }

  const nowIso = new Date().toISOString();

  // Efectos en CRM Leads 360°
  if (params.leadId) {
    try {
      if (decision.intent === "unsubscribe") {
        db.prepare(
          "UPDATE crm_leads_360 SET sequence_status = 'unsubscribed', updated_at = ? WHERE id = ? AND workspace_id = ?"
        ).run(nowIso, params.leadId, ws);
      } else if (decision.suggestedPipelineStage === "meeting_booked") {
        db.prepare(
          "UPDATE crm_leads_360 SET stage = 'meeting_booked', updated_at = ? WHERE id = ? AND workspace_id = ?"
        ).run(nowIso, params.leadId, ws);
      } else if (decision.suggestedPipelineStage === "qualified") {
        db.prepare(
          "UPDATE crm_leads_360 SET stage = 'qualified', updated_at = ? WHERE id = ? AND workspace_id = ?"
        ).run(nowIso, params.leadId, ws);
      }
    } catch (err) {
      console.warn("[SDR Engine] Error actualizando CRM lead:", err);
    }
  }

  const threadId = params.chatId || params.conversationId || `conv-${params.senderName.toLowerCase().replace(/\s+/g, "-")}`;
  const logs = readSdrStateKey<SdrDecisionLog[]>(ws, "logs", []);

  const appendLog = (status: SdrDecisionLog["status"]) => {
    const newLog: SdrDecisionLog = {
      id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: nowIso,
      prospectName: params.senderName,
      accountId: params.accountId || "acc-main",
      inboundText: inboundText.slice(0, 500),
      intent: decision.intent,
      confidence: decision.confidence,
      riskLevel: decision.riskLevel,
      action: requiresHuman ? "handoff" : decision.recommendedAction,
      tokensUsed: 420,
      latencyMs: decision.latencyMs,
      status,
    };
    writeSdrStateKey(ws, "logs", [newLog, ...(Array.isArray(logs) ? logs : [])].slice(0, 50));
  };

  // Modo Sombra (Shadow): solo auditar
  if (config.mode === "shadow") {
    appendLog("shadow_logged");
    return { handled: true, status: "shadow_logged" };
  }

  // Modo Piloto Automático (auto): responder en LinkedIn si pasa todos los guardrails
  if (config.mode === "auto" && !requiresHuman && decision.recommendedAction !== "no_action" && decision.replyDraft) {
    const dispatchRes = await dispatchSdrReplyToLinkedIn({
      workspaceId: ws,
      accountId: params.accountId,
      chatId: params.chatId,
      conversationId: params.conversationId,
      leadName: params.senderName,
      text: decision.replyDraft,
    });

    if (dispatchRes.sentToLinkedIn || unipile.isSandboxMode()) {
      appendLog("executed");

      createNotification(db, {
        workspaceId: ws,
        targetAccountId: params.accountId,
        category: "inbox_message",
        severity: decision.suggestedPipelineStage === "meeting_booked" ? "success" : "info",
        title:
          decision.suggestedPipelineStage === "meeting_booked"
            ? `Reunión/Objetivo avanzado con ${params.senderName}`
            : `SDR IA respondió a ${params.senderName}`,
        message: decision.replyDraft.slice(0, 140),
        actionUrl: `/inbox?leadName=${encodeURIComponent(params.senderName)}`,
        entityKey: `sdr-auto:${threadId}:${inboundText.slice(0, 24)}`,
      });

      return {
        handled: true,
        status: "executed",
        sentToLinkedIn: dispatchRes.sentToLinkedIn,
      };
    }

    // Si Unipile falló o faltó chatId, no mentir marcando executed: encolar para aprobación manual
    reasonCode = dispatchRes.error || "linkedin_dispatch_failed";
  }

  // Modo Copiloto / Aprobación o Handoff obligatorio
  const pendingList = readSdrStateKey<SdrPendingAction[]>(ws, "pending", []);
  const safePending = Array.isArray(pendingList) ? pendingList : [];
  const alreadyExists = safePending.some(
    (p) =>
      p &&
      p.status === "pending" &&
      p.threadId === threadId &&
      p.lastInboundMessage.trim() === inboundText
  );

  if (!alreadyExists) {
    const newAction: SdrPendingAction = {
      id: `act-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      threadId,
      accountId: params.accountId || "acc-main",
      accountName: params.accountName || "LinkedIn",
      prospectName: params.senderName,
      prospectTitle: params.senderHeadline || "Profesional B2B",
      prospectCompany: params.senderCompany || "Empresa B2B",
      lastInboundMessage: inboundText,
      intent: decision.intent,
      confidence: decision.confidence,
      riskLevel: decision.riskLevel,
      suggestedReply: decision.replyDraft,
      citations: decision.citations,
      createdAt: nowIso,
      status: requiresHuman ? "handed_off" : "pending",
    };
    writeSdrStateKey(ws, "pending", [newAction, ...safePending].slice(0, 60));
  }

  const logStatus: SdrDecisionLog["status"] = requiresHuman ? "handed_off" : "queued_for_approval";
  appendLog(logStatus);

  if (requiresHuman) {
    createNotification(db, {
      workspaceId: ws,
      targetAccountId: params.accountId,
      category: "sdr_handoff",
      severity: "urgent",
      title: `Handoff IA → Humano: ${params.senderName}`,
      message: `Motivo: ${reasonCode}. Mensaje: ${inboundText.slice(0, 110)}`,
      actionUrl: `/inbox?leadName=${encodeURIComponent(params.senderName)}`,
      entityKey: `handoff:${threadId}:${inboundText.slice(0, 24)}`,
    });

    if (config.handoffEmail && config.handoffEmail.includes("@") && isResendConfigured()) {
      void sendResendEmail({
        to: config.handoffEmail.trim(),
        subject: `[InhubFlow SDR] Handoff requerido: ${params.senderName}`,
        html: `<p>El Asistente SDR IA ha escalado una conversación que requiere atención humana.</p>
               <p><strong>Prospecto:</strong> ${params.senderName}${params.senderCompany ? ` (${params.senderCompany})` : ""}</p>
               <p><strong>Motivo:</strong> ${reasonCode}</p>
               <p><strong>Último mensaje:</strong></p>
               <blockquote>${inboundText}</blockquote>
               <p><strong>Borrador sugerido:</strong></p>
               <p>${decision.replyDraft}</p>`,
        text: `Handoff requerido para ${params.senderName} (${reasonCode}). Mensaje: ${inboundText}`,
      }).catch((err) => console.warn("[SDR Engine] Error enviando email handoff:", err));
    }
  } else {
    createNotification(db, {
      workspaceId: ws,
      targetAccountId: params.accountId,
      category: "sdr_approval",
      severity: "high",
      title: `Respuesta SDR lista para aprobar: ${params.senderName}`,
      message: inboundText.slice(0, 130),
      actionUrl: "/sdr",
      entityKey: `approval:${threadId}:${inboundText.slice(0, 24)}`,
    });
  }

  return {
    handled: true,
    status: logStatus,
  };
}
