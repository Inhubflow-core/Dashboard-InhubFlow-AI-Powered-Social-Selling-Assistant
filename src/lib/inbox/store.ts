import { getStoredLeads, markLeadAsRepliedInCampaign, updateStoredLeadStage } from "@/lib/leads/store";
import type { CrmStage, Lead360Item } from "@/lib/leads/types";
import { ChatConversation, ChatMessage } from "./types";
import { runSdrDecision } from "@/lib/sdr/simulation-engine";
import {
  addStoredDecisionLog,
  addStoredPendingAction,
  getStoredKnowledgeSources,
  getStoredSdrConfig,
} from "@/lib/sdr/store";

const STORAGE_KEY = "inhubflow_inbox_conversations";
export const INBOX_CHANGE_EVENT = "inhubflow:inbox-updated";

function getConfiguredConversionUrl(): string {
  try {
    const cfg = getStoredSdrConfig();
    return (cfg.bookingLink || cfg.targetUrl || "").trim();
  } catch {
    return "";
  }
}

/**
 * Busca si un remitente o prospecto pertenece a los leads captados/enrolados en las campañas.
 * Regla de negocio: El Inbox es exclusivamente comercial y solo admite leads provenientes de campañas.
 */
export function findCampaignLead(identifier: {
  leadId?: string;
  senderName?: string;
  senderProfileUrl?: string;
}): Lead360Item | null {
  const leads = getStoredLeads();
  if (!leads || leads.length === 0) return null;

  // 1. Coincidencia por ID exacto
  if (identifier.leadId) {
    const found = leads.find((l) => l.id === identifier.leadId);
    if (found) return found;
  }

  // 2. Coincidencia por URL de perfil de LinkedIn
  if (identifier.senderProfileUrl) {
    const cleanUrl = identifier.senderProfileUrl.toLowerCase().trim().replace(/\/$/, "");
    const found = leads.find((l) => {
      const lUrl = (l.linkedinUrl || "").toLowerCase().trim().replace(/\/$/, "");
      return lUrl && (lUrl === cleanUrl || lUrl.includes(cleanUrl) || cleanUrl.includes(lUrl));
    });
    if (found) return found;
  }

  // 3. Coincidencia por Nombre completo normalizado
  if (identifier.senderName) {
    const targetName = identifier.senderName.toLowerCase().trim();
    const found = leads.find((l) => {
      const lName = (l.fullName || "").toLowerCase().trim();
      return lName === targetName || lName.includes(targetName) || targetName.includes(lName);
    });
    if (found) return found;
  }

  return null;
}

function mapInboxStageToCrmStage(stageId: string): CrmStage {
  switch (stageId) {
    case "interested":
    case "active_conversation":
      return "active_conversation";
    case "proposal_sent":
    case "proposal_presented":
      return "proposal_presented";
    case "won":
    case "closed_won":
      return "closed_won";
    case "lead_captured":
      return "lead_captured";
    case "in_sequence":
      return "in_sequence";
    case "connected_material_sent":
      return "connected_material_sent";
    case "meeting_scheduled":
      return "meeting_scheduled";
    default:
      return "active_conversation";
  }
}

/**
 * Genera la conversación inicial legítima para prospectos que ya están activos en campañas.
 */
function getInitialCampaignConversations(): ChatConversation[] {
  const leads = getStoredLeads();
  const activeLead = leads.find(
    (l) =>
      l.sequenceStatus === "replied" ||
      l.stage === "active_conversation" ||
      (l.stage as string) === "interested"
  );

  if (!activeLead) return [];

  const initials = activeLead.fullName
    .split(" ")
    .map((n) => n[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

  const firstName = activeLead.fullName.split(" ")[0] || "contacto";
  const conversionUrl = getConfiguredConversionUrl();
  const sampleConv: ChatConversation = {
    id: `conv-${activeLead.id}`,
    leadId: activeLead.id,
    leadName: activeLead.fullName,
    leadTitle: activeLead.title || "Profesional B2B",
    company: activeLead.company || "Empresa B2B",
    location: activeLead.location || "Global",
    avatarInitials: initials,
    avatarUrl: activeLead.avatarUrl,
    campaignSource: activeLead.listName || "02. Secuencia: Lead Magnet",
    leadMagnetUsed: activeLead.signalLevel === "level_1" ? "SISTEMA" : undefined,
    crmStage: "4. Conversacion Activa / Interesado",
    crmStageId: "interested",
    unread: false,
    lastMessage: activeLead.timeline?.[0]?.detail || "Conversación iniciada desde campaña.",
    lastMessageTime: activeLead.lastActivityAt || "Reciente",
    aiSuggestions: [
      `Hola ${firstName}, ¿pudiste revisar el material que te compartí? ¿Te viene bien una breve llamada de 15 min esta semana?`,
      conversionUrl
        ? `¡Genial ${firstName}! Te comparto mi enlace de agenda para coordinar directo: ${conversionUrl}`
        : `¡Genial ${firstName}! ¿Qué día y horario te funciona mejor para una breve llamada esta semana?`,
      `Perfecto ${firstName}, quedo atento a cualquier consulta para ayudarte a implementarlo en tu equipo.`,
    ],
    messages: [
      {
        id: "msg-init-1",
        senderId: "lead",
        senderName: activeLead.fullName,
        isSender: false,
        text: activeLead.timeline?.[0]?.detail || "Hola, me interesa conocer más detalles.",
        timestamp: "Reciente",
      },
    ],
  };

  return [sampleConv];
}

export function getInboxConversations(): ChatConversation[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      const initial = getInitialCampaignConversations();
      if (initial.length > 0) {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(initial));
      }
      return initial;
    }

    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];

    // Limpiar conversaciones antiguas genéricas que no correspondan a campañas
    const clean = parsed.filter(
      (c: ChatConversation) =>
        c &&
        !/^conv-[1-3]$/.test(c.id) &&
        c.leadName !== "Contacto de LinkedIn"
    );

    if (clean.length === 0) {
      const initial = getInitialCampaignConversations();
      if (initial.length > 0) {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(initial));
        return initial;
      }
    }

    if (clean.length !== parsed.length) {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(clean));
    }
    return clean;
  } catch {
    return [];
  }
}

export function saveInboxConversations(conversations: ChatConversation[]): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(conversations));
    window.dispatchEvent(new CustomEvent(INBOX_CHANGE_EVENT));
    if (typeof fetch === "function" && conversations.length > 0) {
      fetch("/api/inbox", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ conversations }),
      }).catch(() => {});
    }
  } catch {
    // ignore
  }
}

export async function hydrateInboxFromDb(): Promise<ChatConversation[] | null> {
  if (typeof window === "undefined" || typeof fetch !== "function") return null;
  try {
    const res = await fetch("/api/inbox", { cache: "no-store" });
    if (!res.ok) return null;
    const data = await res.json();
    if (!data?.ok || !Array.isArray(data.conversations)) return null;

    const normalized: ChatConversation[] = data.conversations
      .filter((c: any) => c && typeof c.id === "string" && c.leadName !== "Contacto de LinkedIn")
      .map((c: any) => {
        const leadName = String(c.leadName || "Prospecto").trim();
        const initials =
          c.avatarInitials ||
          leadName
            .split(/\s+/)
            .map((p: string) => p[0] || "")
            .join("")
            .slice(0, 2)
            .toUpperCase() ||
          "PR";
        const rawMessages = Array.isArray(c.messages) ? c.messages : [];
        const messages: ChatMessage[] = rawMessages.map((m: any, idx: number) => {
          const senderTag = String(m?.sender || m?.senderId || "").toLowerCase();
          const isSender =
            typeof m?.isSender === "boolean"
              ? m.isSender
              : senderTag === "me" || senderTag === "sdr_ai" || senderTag === "outbound";
          return {
            id: String(m?.id || `msg-${c.id}-${idx}`),
            senderId: String(m?.senderId || (isSender ? "me" : "lead")),
            senderName: String(m?.senderName || (isSender ? "InhubFlow" : leadName)),
            isSender,
            text: String(m?.text || m?.body || ""),
            timestamp: String(m?.timestamp || m?.sentAt || c.lastMessageAt || "Reciente"),
            createdAtIso:
              typeof m?.createdAtIso === "string"
                ? m.createdAtIso
                : typeof m?.sentAt === "string" && !Number.isNaN(Date.parse(m.sentAt))
                ? m.sentAt
                : undefined,
          };
        });
        const lastMsg = messages[messages.length - 1];
        const inferredInboundIso =
          typeof c.lastInboundAtIso === "string"
            ? c.lastInboundAtIso
            : lastMsg && !lastMsg.isSender && lastMsg.createdAtIso
            ? lastMsg.createdAtIso
            : typeof c.updatedAt === "string" && !Number.isNaN(Date.parse(c.updatedAt))
            ? c.updatedAt
            : undefined;
        return {
          ...c,
          id: String(c.id),
          leadId: String(c.leadId || ""),
          leadName,
          leadTitle: String(c.leadTitle || "Profesional B2B"),
          company: String(c.company || ""),
          avatarInitials: initials,
          campaignSource: String(c.campaignSource || "LinkedIn"),
          crmStage: String(c.crmStage || "4. Conversacion Activa / Interesado"),
          crmStageId: String(c.crmStageId || "interested"),
          unread: Boolean(c.unread),
          lastMessage: String(c.lastMessage || lastMsg?.text || ""),
          lastMessageTime: String(c.lastMessageTime || c.lastMessageAt || lastMsg?.timestamp || "Reciente"),
          lastInboundAtIso: inferredInboundIso,
          aiSuggestions: Array.isArray(c.aiSuggestions) ? c.aiSuggestions : [],
          messages,
        } as ChatConversation;
      });

    localStorage.setItem(STORAGE_KEY, JSON.stringify(normalized));
    window.dispatchEvent(new CustomEvent(INBOX_CHANGE_EVENT));
    return normalized;
  } catch {
    return null;
  }
}

export function openOrCreateConversationForLead(leadNameOrId: string): {
  conversations: ChatConversation[];
  targetConvId: string | null;
} {
  const list = getInboxConversations();
  const targetLower = leadNameOrId.trim().toLowerCase();
  if (!targetLower) {
    return { conversations: list, targetConvId: list[0]?.id || null };
  }

  const existing = list.find(
    (c) =>
      c.id === leadNameOrId ||
      c.leadId === leadNameOrId ||
      c.leadName.toLowerCase().trim() === targetLower ||
      c.leadName.toLowerCase().includes(targetLower)
  );
  if (existing) {
    return { conversations: list, targetConvId: existing.id };
  }

  const crmLead = findCampaignLead({ leadId: leadNameOrId, senderName: leadNameOrId });
  if (!crmLead) {
    return { conversations: list, targetConvId: list[0]?.id || null };
  }

  const initials = crmLead.fullName
    .split(" ")
    .map((n) => n[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
  const firstName = crmLead.fullName.split(" ")[0] || "contacto";
  const conversionUrl = getConfiguredConversionUrl();

  const created: ChatConversation = {
    id: `conv-${crmLead.id}`,
    leadId: crmLead.id,
    leadName: crmLead.fullName,
    leadTitle: crmLead.title || "Profesional B2B",
    company: crmLead.company || "Empresa en LinkedIn",
    location: crmLead.location || "Remoto",
    avatarInitials: initials,
    avatarUrl: crmLead.avatarUrl,
    campaignSource: crmLead.listName || crmLead.signalSource || "Directorio CRM",
    leadMagnetUsed: crmLead.signalLevel === "level_1" ? "SISTEMA" : undefined,
    crmStage: "2. En Secuencia",
    crmStageId: crmLead.stage || "in_sequence",
    unread: false,
    lastMessage: crmLead.timeline?.[0]?.detail || "Conversación abierta desde CRM",
    lastMessageTime: "Ahora",
    messages: [],
    aiSuggestions: [
      `Hola ${firstName}, vi tu actividad reciente en LinkedIn. ¿Cómo están abordando la prospección B2B en ${crmLead.company || "tu equipo"}?`,
      `Hola ${firstName}, te comparto este recurso breve sobre nuestro sistema. ¿Te gustaría revisarlo?`,
      conversionUrl
        ? `¡Hola ${firstName}! Si te hace sentido conversar 15 min esta semana, te dejo mi agenda: ${conversionUrl}`
        : `¡Hola ${firstName}! Si te hace sentido conversar 15 min esta semana, dime qué día y hora te viene bien.`,
    ],
  };

  const updated = [created, ...list];
  saveInboxConversations(updated);
  return { conversations: updated, targetConvId: created.id };
}

/**
 * Envío de mensaje desde el Inbox por el usuario hacia el lead de la campaña.
 */
export function sendMessageToConversation(
  conversationId: string,
  text: string,
  attachment?: { name: string; type: "pdf" | "audio" | "image"; size?: string },
  senderName = "Mi Cuenta LinkedIn"
): ChatConversation[] {
  const list = getInboxConversations();
  const updated = list.map((c) => {
    if (c.id === conversationId) {
      const newMsg: ChatMessage = {
        id: "msg-" + Date.now(),
        senderId: "user",
        senderName,
        isSender: true,
        text,
        timestamp: "Ahora",
        createdAtIso: new Date().toISOString(),
        attachment,
      };

      return {
        ...c,
        unread: false,
        lastMessage: text || (attachment ? `Archivo adjunto: ${attachment.name}` : "Mensaje enviado"),
        lastMessageTime: "Ahora",
        messages: [...c.messages, newMsg],
      };
    }
    return c;
  });

  saveInboxConversations(updated);
  return updated;
}

/**
 * Registro de mensajes salientes enviados automáticamente por las campañas de Social Selling.
 * Conecta las secuencias de campaña con el Inbox unificado.
 */
export function recordOutgoingCampaignMessage(params: {
  leadId: string;
  leadName: string;
  leadTitle?: string;
  company?: string;
  location?: string;
  campaignName: string;
  leadMagnetUsed?: string;
  messageText: string;
  senderName?: string;
  attachment?: { name: string; type: "pdf" | "audio" | "image"; size?: string };
}): ChatConversation[] {
  const list = getInboxConversations();
  const existingIndex = list.findIndex(
    (c) =>
      c.leadId === params.leadId ||
      c.leadName.toLowerCase().trim() === params.leadName.toLowerCase().trim()
  );

  const newMsg: ChatMessage = {
    id: "msg-camp-" + Date.now(),
    senderId: "user",
    senderName: params.senderName || "Campaña Automatizada",
    isSender: true,
    text: params.messageText,
    timestamp: "Ahora",
    attachment: params.attachment,
  };

  if (existingIndex >= 0) {
    const existing = list[existingIndex];
    const updatedConv: ChatConversation = {
      ...existing,
      lastMessage: params.messageText,
      lastMessageTime: "Ahora",
      messages: [...existing.messages, newMsg],
    };
    const updated = [updatedConv, ...list.filter((_, idx) => idx !== existingIndex)];
    saveInboxConversations(updated);
    return updated;
  }

  const initials = params.leadName
    .split(" ")
    .map((n) => n[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

  const newConv: ChatConversation = {
    id: `conv-${params.leadId}`,
    leadId: params.leadId,
    leadName: params.leadName,
    leadTitle: params.leadTitle || "Decisor Comercial",
    company: params.company || "Empresa",
    location: params.location || "Global",
    avatarInitials: initials,
    avatarUrl: undefined,
    campaignSource: params.campaignName,
    leadMagnetUsed: params.leadMagnetUsed,
    crmStage: "2. En Secuencia",
    crmStageId: "in_sequence",
    unread: false,
    lastMessage: params.messageText,
    lastMessageTime: "Ahora",
    messages: [newMsg],
    aiSuggestions: [
      `Hola ${params.leadName.split(" ")[0]}, ¿pudiste revisar el recurso que te compartí?`,
      `Hola ${params.leadName.split(" ")[0]}, quedo a tu disposición por si tienes alguna consulta sobre cómo aplicarlo.`,
    ],
  };

  const updated = [newConv, ...list];
  saveInboxConversations(updated);
  return updated;
}

/**
 * Actualiza la etapa CRM tanto en la conversación de Inbox como en el CRM central de leads.
 */
export function updateConversationStage(
  conversationId: string,
  newStage: string,
  newStageId: string
): ChatConversation[] {
  const list = getInboxConversations();
  let targetLeadId: string | null = null;

  const updated = list.map((c) => {
    if (c.id === conversationId) {
      targetLeadId = c.leadId;
      return {
        ...c,
        crmStage: newStage,
        crmStageId: newStageId,
      };
    }
    return c;
  });

  saveInboxConversations(updated);

  // Sincronizar en el almacén de leads 360 si hay leadId asociado
  if (targetLeadId) {
    try {
      updateStoredLeadStage(targetLeadId, mapInboxStageToCrmStage(newStageId), `Cambio de etapa desde Inbox a: ${newStage}`);
    } catch (err) {
      console.warn("[Inbox] Error sincronizando etapa con LeadStore:", err);
    }
  }

  return updated;
}

export function markConversationAsRead(conversationId: string): ChatConversation[] {
  const list = getInboxConversations();
  const updated = list.map((c) => {
    if (c.id === conversationId) {
      return {
        ...c,
        unread: false,
      };
    }
    return c;
  });

  saveInboxConversations(updated);
  return updated;
}

/**
 * Procesa un mensaje entrante de LinkedIn.
 * REGLA ESTRICTA DE NEGOCIO:
 * Solo se admiten mensajes de prospectos provenientes de las campañas activas o captados por el Radar.
 * Si el remitente no pertenece a ninguna campaña, el mensaje es ignorado/descartado del Inbox comercial.
 */
export function addIncomingMessageToConversation(
  conversationIdOrLeadName: string,
  text: string,
  senderName?: string,
  senderProfileUrl?: string
): ChatConversation[] {
  const sdrConfig = getStoredSdrConfig();
  const knowledgeSources = getStoredKnowledgeSources();
  const isAutoPilot = sdrConfig.mode === "auto";
  const list = getInboxConversations();
  const existingIndex = list.findIndex(
    (c) =>
      c.id === conversationIdOrLeadName ||
      c.leadId === conversationIdOrLeadName ||
      (senderName && c.leadName.toLowerCase().trim() === senderName.toLowerCase().trim())
  );

  const nowIso = new Date().toISOString();
  const incomingMsg: ChatMessage = {
    id: "msg-in-" + Date.now(),
    senderId: "lead",
    senderName: senderName || "Prospecto de Campaña",
    isSender: false,
    text,
    timestamp: "Recién recibido",
    createdAtIso: nowIso,
  };

  // CASO 1: Conversación existente en el Inbox
  if (existingIndex >= 0) {
    const existing = list[existingIndex];
    const leadFirstName = existing.leadName.split(" ")[0] || "estimado";

    const sdrDecision = runSdrDecision({
      inboundText: text,
      senderName: existing.leadName,
      senderCompany: existing.company,
      senderHeadline: existing.leadTitle,
      senderLocation: existing.location,
      config: sdrConfig,
      knowledgeSources,
    });

    let newMessages = [...existing.messages, incomingMsg];
    let lastMsgText = text;

    // Si está en Modo Automático (Piloto Automático) y no requiere handoff, responder de inmediato
    if (isAutoPilot && !sdrDecision.requiresHuman && sdrDecision.replyDraft) {
      const autoReplyMsg: ChatMessage = {
        id: "msg-sdr-auto-" + Date.now(),
        senderId: "sdr_ai",
        senderName: "InhubFlow SDR IA (Autopilot)",
        isSender: true,
        text: sdrDecision.replyDraft,
        timestamp: "Ahora mismo (Automático)",
      };
      newMessages.push(autoReplyMsg);
      lastMsgText = sdrDecision.replyDraft;

      addStoredDecisionLog({
        id: "log-" + Date.now(),
        timestamp: new Date().toISOString(),
        prospectName: existing.leadName,
        accountId: "acc-main",
        inboundText: text,
        intent: sdrDecision.intent,
        confidence: sdrDecision.confidence,
        riskLevel: sdrDecision.riskLevel,
        action: sdrDecision.recommendedAction,
        tokensUsed: 380,
        latencyMs: sdrDecision.latencyMs,
        status: "executed",
      });
    } else {
      // Modo Copiloto: encolar para supervisión y generar sugerencias ricas
      addStoredPendingAction({
        id: "act-" + Date.now(),
        threadId: existing.id,
        accountId: "acc-main",
        accountName: "Mi Cuenta LinkedIn",
        prospectName: existing.leadName,
        prospectTitle: existing.leadTitle,
        prospectCompany: existing.company,
        lastInboundMessage: text,
        intent: sdrDecision.intent,
        confidence: sdrDecision.confidence,
        riskLevel: sdrDecision.riskLevel,
        suggestedReply: sdrDecision.replyDraft,
        citations: sdrDecision.citations,
        createdAt: new Date().toISOString(),
        status: sdrDecision.requiresHuman ? "handed_off" : "pending",
      });
    }

    const detectedLang = sdrDecision.detectedLanguage || "es";
    const conversionUrl = (sdrConfig.bookingLink || sdrConfig.targetUrl || "").trim();
    let defaultSuggestions: string[];
    if (detectedLang === "pt") {
      defaultSuggestions = [
        sdrDecision.replyDraft || `Olá ${leadFirstName}, obrigado pelo retorno! Com prazer te compartilho os detalhes solicitados.`,
        conversionUrl
          ? `Excelente ${leadFirstName}! Você pode escolher o melhor horário na minha agenda de 20 min: ${conversionUrl}`
          : `Excelente ${leadFirstName}! Qual dia e horário funcionam melhor para uma conversa rápida de 20 min?`,
        `Olá ${leadFirstName}, te envio este breve documento para você avaliar com seu time comercial.`,
      ];
    } else if (detectedLang === "en") {
      defaultSuggestions = [
        sdrDecision.replyDraft || `Hi ${leadFirstName}, thanks for replying! Happy to share the details you requested.`,
        conversionUrl
          ? `Awesome ${leadFirstName}! Feel free to pick a time on my 20-min calendar: ${conversionUrl}`
          : `Awesome ${leadFirstName}! What day and time work best for a quick 20-min chat?`,
        `Hi ${leadFirstName}, sharing this quick overview document for you and your team to review.`,
      ];
    } else {
      defaultSuggestions = [
        sdrDecision.replyDraft || `Hola ${leadFirstName}, gracias por responder. Con gusto te comparto los detalles solicitados.`,
        conversionUrl
          ? `¡Excelente ${leadFirstName}! Puedes elegir el mejor horario directamente en mi calendario de 20 min: ${conversionUrl}`
          : `¡Excelente ${leadFirstName}! ¿Qué día y horario te viene mejor para una breve llamada de 20 min?`,
        `Hola ${leadFirstName}, te comparto este breve documento para que revises con tu equipo comercial.`,
      ];
    }

    const updatedConv: ChatConversation = {
      ...existing,
      unread: !isAutoPilot,
      lastMessage: lastMsgText,
      lastMessageTime: "Recién recibido",
      lastInboundAtIso: nowIso,
      crmStage: sdrDecision.intent === "meeting_request" ? "5. Reunion Agendada" : "4. Conversacion Activa / Interesado",
      crmStageId: sdrDecision.intent === "meeting_request" ? "meeting_scheduled" : "interested",
      messages: newMessages,
      aiSuggestions: defaultSuggestions,
    };

    const updated = [updatedConv, ...list.filter((_, idx) => idx !== existingIndex)];
    saveInboxConversations(updated);

    // Regla Stop on Reply: detener la campaña y marcar como respondido en el CRM
    markLeadAsRepliedInCampaign(existing.leadId || existing.leadName, text);

    // Enriquecer respuesta de forma asíncrona con el motor SDR autónomo (/api/sdr/decide)
    void refreshConversationWithAutonomousSdr(existing.id, text);

    return updated;
  }

  // CASO 2: Nueva conversación. VALIDACIÓN ESTRICTA DE CAMPAÑAS.
  const campaignLead = findCampaignLead({
    leadId: conversationIdOrLeadName,
    senderName,
    senderProfileUrl,
  });

  if (!campaignLead) {
    // FILTRADO ESTRICTO: Si no es un lead de campaña, se rechaza
    console.warn(
      `[Inbox Comercial] Mensaje ignorado de "${senderName || conversationIdOrLeadName}": Remitente no pertenece a ninguna campaña activa de Social Selling.`
    );
    return list;
  }

  // Si pertenece a una campaña, se crea la conversación con los datos reales del lead
  const initials = campaignLead.fullName
    .split(" ")
    .map((n) => n[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

  const leadFirstName = campaignLead.fullName.split(" ")[0] || "estimado";
  const campaignSource =
    campaignLead.listName ||
    campaignLead.signalSource ||
    (campaignLead.signalLevel === "level_1"
      ? "02. Secuencia: Lead Magnet"
      : "01. Secuencia: Listas de Leads");

  const sdrDecision = runSdrDecision({
    inboundText: text,
    senderName: campaignLead.fullName,
    senderCompany: campaignLead.company,
    config: sdrConfig,
    knowledgeSources,
  });

  let newMessages = [incomingMsg];
  let lastMsgText = text;

  // Si está en Modo Automático (Piloto Automático) y no requiere handoff, responder de inmediato
  if (isAutoPilot && !sdrDecision.requiresHuman && sdrDecision.replyDraft) {
    const autoReplyMsg: ChatMessage = {
      id: "msg-sdr-auto-" + Date.now(),
      senderId: "sdr_ai",
      senderName: "InhubFlow SDR IA (Autopilot)",
      isSender: true,
      text: sdrDecision.replyDraft,
      timestamp: "Ahora mismo (Automático)",
    };
    newMessages.push(autoReplyMsg);
    lastMsgText = sdrDecision.replyDraft;

    addStoredDecisionLog({
      id: "log-" + Date.now(),
      timestamp: new Date().toISOString(),
      prospectName: campaignLead.fullName,
      accountId: "acc-main",
      inboundText: text,
      intent: sdrDecision.intent,
      confidence: sdrDecision.confidence,
      riskLevel: sdrDecision.riskLevel,
      action: sdrDecision.recommendedAction,
      tokensUsed: 380,
      latencyMs: sdrDecision.latencyMs,
      status: "executed",
    });
  } else {
    // Modo Copiloto: encolar para supervisión
    addStoredPendingAction({
      id: "act-" + Date.now(),
      threadId: `conv-${campaignLead.id}`,
      accountId: "acc-main",
      accountName: "Mi Cuenta LinkedIn",
      prospectName: campaignLead.fullName,
      prospectTitle: campaignLead.title,
      prospectCompany: campaignLead.company,
      lastInboundMessage: text,
      intent: sdrDecision.intent,
      confidence: sdrDecision.confidence,
      riskLevel: sdrDecision.riskLevel,
      suggestedReply: sdrDecision.replyDraft,
      citations: sdrDecision.citations,
      createdAt: new Date().toISOString(),
      status: sdrDecision.requiresHuman ? "handed_off" : "pending",
    });
  }

  const newLeadConversionUrl = (sdrConfig.bookingLink || sdrConfig.targetUrl || "").trim();
  const defaultSuggestions = [
    sdrDecision.replyDraft || `Hola ${leadFirstName}, gracias por contactarme. ¿Cómo podemos ayudarte con tus objetivos de prospección?`,
    newLeadConversionUrl
      ? `¡Excelente ${leadFirstName}! Puedes elegir el mejor horario directamente en mi calendario de 20 min: ${newLeadConversionUrl}`
      : `¡Excelente ${leadFirstName}! ¿Qué día y horario te viene mejor para una breve llamada de 20 min?`,
    `Hola ${leadFirstName}, te adjunto la metodología en PDF para que la evalúes con tu equipo.`,
  ];

  const newLeadConv: ChatConversation = {
    id: `conv-${campaignLead.id}`,
    leadId: campaignLead.id,
    leadName: campaignLead.fullName,
    leadTitle: campaignLead.title || "Decisor Comercial",
    company: campaignLead.company || "Empresa B2B",
    location: campaignLead.location || "Global",
    avatarInitials: initials,
    avatarUrl: campaignLead.avatarUrl,
    campaignSource,
    leadMagnetUsed: campaignLead.signalLevel === "level_1" ? "SISTEMA" : undefined,
    crmStage: sdrDecision.intent === "meeting_request" ? "5. Reunion Agendada" : "4. Conversacion Activa / Interesado",
    crmStageId: sdrDecision.intent === "meeting_request" ? "meeting_scheduled" : "interested",
    unread: !isAutoPilot,
    lastMessage: lastMsgText,
    lastMessageTime: "Recién recibido",
    lastInboundAtIso: nowIso,
    messages: newMessages,
    aiSuggestions: defaultSuggestions,
  };

  const updated = [newLeadConv, ...list];
  saveInboxConversations(updated);

  // Detener la campaña y actualizar etapa a Interesado (Stop on Reply)
  markLeadAsRepliedInCampaign(campaignLead.id, text);

  // Enriquecer respuesta de forma asíncrona con el motor SDR autónomo (/api/sdr/decide)
  void refreshConversationWithAutonomousSdr(newLeadConv.id, text);

  return updated;
}

export function getConversationSlaInfo(conv: ChatConversation): {
  level: "critical" | "warning" | "ok" | "replied";
  hoursWaiting: number;
} {
  const lastMsg = conv.messages?.[conv.messages.length - 1];
  if (lastMsg?.isSender && !conv.unread) {
    return { level: "replied", hoursWaiting: 0 };
  }

  let tsMs = NaN;
  if (conv.lastInboundAtIso) {
    tsMs = Date.parse(conv.lastInboundAtIso);
  }
  if (!Number.isFinite(tsMs) && lastMsg?.createdAtIso) {
    tsMs = Date.parse(lastMsg.createdAtIso);
  }
  if (!Number.isFinite(tsMs) && lastMsg?.timestamp && !Number.isNaN(Date.parse(lastMsg.timestamp))) {
    tsMs = Date.parse(lastMsg.timestamp);
  }

  let hoursWaiting = 0;
  if (Number.isFinite(tsMs)) {
    hoursWaiting = Math.max(0, Math.floor((Date.now() - tsMs) / 3_600_000));
  } else {
    const raw = String(conv.lastMessageTime || "").toLowerCase();
    const hMatch = raw.match(/(\d+)\s*h/);
    const dMatch = raw.match(/(\d+)\s*d/);
    if (dMatch) hoursWaiting = Number(dMatch[1]) * 24;
    else if (hMatch) hoursWaiting = Number(hMatch[1]);
  }

  if (hoursWaiting >= 24) return { level: "critical", hoursWaiting };
  if (hoursWaiting >= 4) return { level: "warning", hoursWaiting };
  return { level: "ok", hoursWaiting };
}

/**
 * Unifica el copiloto del Inbox con el motor autónomo SDR (/api/sdr/decide)
 * para reemplazar borradores locales por decisiones contextuales con IA real.
 */
export async function refreshConversationWithAutonomousSdr(
  conversationId: string,
  inboundTextOverride?: string
): Promise<{ ok: boolean; replyDraft?: string; error?: string }> {
  if (typeof window === "undefined" || typeof fetch !== "function") {
    return { ok: false, error: "unavailable" };
  }
  const list = getInboxConversations();
  const conv = list.find((c) => c.id === conversationId);
  if (!conv) return { ok: false, error: "conversation_not_found" };

  const lastInbound =
    inboundTextOverride?.trim() ||
    [...conv.messages].reverse().find((m) => !m.isSender)?.text?.trim() ||
    conv.lastMessage?.trim();
  if (!lastInbound) return { ok: false, error: "no_inbound_message" };

  try {
    const res = await fetch("/api/sdr/decide", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        inboundText: lastInbound,
        conversationHistory: conv.messages.slice(-8).map((m) => ({
          sender: m.isSender ? "me" : "lead",
          text: m.text,
          timestamp: m.createdAtIso || m.timestamp,
        })),
        senderName: conv.leadName,
        senderCompany: conv.company,
        senderHeadline: conv.leadTitle,
        senderLocation: conv.location,
        leadId: conv.leadId,
        threadId: conv.id,
        config: getStoredSdrConfig(),
        knowledgeSources: getStoredKnowledgeSources(),
        dryRun: true,
      }),
    });
    if (!res.ok) {
      return { ok: false, error: `HTTP ${res.status}` };
    }
    const data = await res.json();
    const replyDraft = data?.decision?.replyDraft?.trim();
    if (!data?.ok || !replyDraft) {
      return { ok: false, error: data?.error || "empty_reply" };
    }

    const latestList = getInboxConversations();
    const updated = latestList.map((c) => {
      if (c.id !== conversationId) return c;
      const rest = (c.aiSuggestions || []).filter((s) => s !== replyDraft).slice(0, 2);
      const isMeeting = data?.decision?.intent === "meeting_request";
      return {
        ...c,
        aiSuggestions: [replyDraft, ...rest],
        ...(isMeeting
          ? {
              crmStage: "5. Reunion Agendada",
              crmStageId: "meeting_scheduled",
            }
          : {}),
      };
    });
    saveInboxConversations(updated);
    return { ok: true, replyDraft };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "network_error",
    };
  }
}

export function setConversationUnipileChatId(convId: string, unipileChatId: string): void {
  const list = getInboxConversations();
  const updated = list.map((c) => {
    if (c.id === convId) {
      return { ...c, unipileChatId };
    }
    return c;
  });
  saveInboxConversations(updated);
}
