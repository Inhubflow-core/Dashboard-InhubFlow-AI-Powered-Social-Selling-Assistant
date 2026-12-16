"use client";

import { defaultCampaignEdges, defaultCampaignNodes } from "./templates";
import type { CampaignWorkflow, LinearSequenceCampaign, SequenceStepItem } from "./types";

const WORKFLOW_KEY = "inhubflow_active_campaign";
const LINEAR_CAMPAIGNS_KEY = "inhubflow_linear_campaigns";

export const initialWorkflow: CampaignWorkflow = {
  id: "wf-01",
  name: "Secuencia Lead Magnet InhubFlow (Nivel 1 - SISTEMA)",
  description: "Captura de leads por comentarios en post propio, entrega de PDF y follow-up multietapa.",
  status: "active",
  dailyInvitationLimit: 25,
  dailyDmLimit: 40,
  jitterMinMinutes: 3,
  jitterMaxMinutes: 12,
  stopOnReply: true,
  nodesJson: JSON.stringify(defaultCampaignNodes),
  edgesJson: JSON.stringify(defaultCampaignEdges),
  createdAt: "2026-10-06T10:00:00.000Z",
  updatedAt: "2026-10-07T12:00:00.000Z",
};

export const defaultListsSequenceSteps: SequenceStepItem[] = [
  {
    id: "step-lists-01",
    order: 1,
    type: "visit",
    title: "Visitar Perfil",
    description: "Visita el perfil en LinkedIn para figurar en notificaciones del prospecto.",
    delayDaysBefore: 0,
  },
  {
    id: "step-lists-02",
    order: 2,
    type: "like_comment",
    title: "Like + Comentario + Reply",
    description: "Da Like y comenta su post reciente, y/o responde a su comentario con IA.",
    delayDaysBefore: 1,
    commentTemplate: "Gran perspectiva {{first_name}}, totalmente alineado con este enfoque.",
    useAiComment: true,
  },
  {
    id: "step-lists-03",
    order: 3,
    type: "connect",
    title: "Seguir + Conectar",
    description: "Acción 2-en-1: sigue el perfil y envía solicitud de conexión con nota previa.",
    delayDaysBefore: 1,
    connectNote: "Hola {{first_name}}, vi tu actividad sobre {{topic}} y me pareció muy interesante. Me encantaría conectar por aquí.",
  },
  {
    id: "step-lists-04",
    order: 4,
    type: "message_icebreaker",
    title: "Mensaje DM 01 'Icebreakers'",
    description: "Mensaje inicial contextualizado desde el monitor inteligente de Signal Radar.",
    delayDaysBefore: 1,
    isInheritedFromMonitor: true,
    messageTemplate: "Hola {{first_name}}, vi tu interacción en la publicación sobre {{topic}} de {{author_name}} y me pareció un punto clave. ¿Cómo lo están abordando en {{company}}?",
  },
  {
    id: "step-lists-05",
    order: 5,
    type: "message_followup",
    title: "Mensaje DM 02 'Follow-up'",
    description: "Seguimiento consultivo y profundización en el reto comercial o dolor inicial.",
    delayDaysBefore: 1,
    messageTemplate: "Hola {{first_name}}, te comparto este caso breve sobre cómo resolver {{topic}} sin quemar tu dominio ni depender de prospección invasiva. ¿Te hace sentido?",
  },
  {
    id: "step-lists-06",
    order: 6,
    type: "message_value_prop",
    title: "Mensaje DM 03 'Value Prop'",
    description: "Mensaje final con la Propuesta de valor y llamada a la acción.",
    delayDaysBefore: 1,
    messageTemplate: "Hola {{first_name}}, si estás evaluando optimizar este trimestre el pipeline de {{company}}, me encantaría compartirte una demo rápida de 15 min de nuestro sistema. ¿Cómo ves tu agenda este jueves?",
  },
];

export const defaultLeadMagnetSequenceSteps: SequenceStepItem[] = [
  {
    id: "step-magnet-01",
    order: 1,
    type: "connect_message",
    title: "Seguir + Conectar",
    description: "Sigue el perfil y envía solicitud de conexión para entregar el lead magnet.",
    delayDaysBefore: 0,
    isInheritedFromMonitor: true,
    connectNote: "Hola {{first_name}}, vi que comentaste {{keyword}} en mi post. Te estoy solicitando conectar contigo para entregarte el recurso por mensaje privado.",
  },
  {
    id: "step-magnet-02",
    order: 2,
    type: "message_icebreaker",
    title: "Mensaje DM 01 'Icebreakers'",
    description: "Entrega del material prometido (PDF o enlace oficial del recurso).",
    delayDaysBefore: 1,
    isInheritedFromMonitor: true,
    messageTemplate: "Hola {{first_name}}, aquí tienes el material que te ofrecí sobre el sistema de prospección B2B: {{attached_resource}}. Espero que te sea de gran utilidad.",
    attachedResource: "Framework-Prospeccion-B2B-InhubFlow.pdf",
    attachmentType: "document",
    attachmentName: "Framework-Prospeccion-B2B-InhubFlow.pdf",
  },
  {
    id: "step-magnet-03",
    order: 3,
    type: "message_followup",
    title: "Mensaje DM 02 'Follow-up'",
    description: "Verificación de lectura y apertura de conversación consultiva.",
    delayDaysBefore: 1,
    messageTemplate: "Hola {{first_name}}, ¿pudiste revisar el documento? Quería saber qué parte del sistema te llamó más la atención para aplicarlo en {{company}}.",
  },
  {
    id: "step-magnet-04",
    order: 4,
    type: "message_value_prop",
    title: "Mensaje DM 03 'Value Prop'",
    description: "Propuesta de auditoría personalizada o sesión de diagnóstico.",
    delayDaysBefore: 1,
    messageTemplate: "Hola {{first_name}}, si quieres que auditemos juntos cómo aterrizar este sistema directamente en {{company}}, podemos agendar una sesión de 15 minutos esta semana. ¿Tienes un hueco libre?",
  },
];

export const defaultDirectContactSequenceSteps: SequenceStepItem[] = [
  {
    id: "step-direct-01",
    order: 1,
    type: "connect",
    title: "Seguir + Conectar",
    description: "Sigue el perfil y envía solicitud de conexión inmediata sin calentamiento.",
    delayDaysBefore: 0,
    connectNote: "Hola {{first_name}}, fue un gusto conocerte. Me encantaría que estemos conectados por aquí.",
  },
  {
    id: "step-direct-02",
    order: 2,
    type: "message_icebreaker",
    title: "Mensaje DM 01 'Icebreakers'",
    description: "Se envía inmediatamente al aceptar la conexión con contexto real.",
    delayDaysBefore: 0,
    messageTemplate: "Hola {{first_name}}, un gusto conectar por aquí. Retomando nuestra conversación, quedo atento para seguir en contacto.",
  },
  {
    id: "step-direct-03",
    order: 3,
    type: "message_followup",
    title: "Mensaje DM 02 'Follow-up'",
    description: "Seguimiento consultivo y profundización en el reto comercial o dolor inicial.",
    delayDaysBefore: 1,
    messageTemplate: "Hola {{first_name}}, ¿cómo va todo por {{company}}? Quería compartirte brevemente cómo estamos ayudando a equipos similares a escalar reuniones en LinkedIn sin spam.",
  },
  {
    id: "step-direct-04",
    order: 4,
    type: "message_value_prop",
    title: "Mensaje DM 03 'Value Prop'",
    description: "Mensaje final con la Propuesta de valor y llamada a la acción.",
    delayDaysBefore: 1,
    messageTemplate: "Hola {{first_name}}, si te hace sentido verlo aplicado a {{company}}, podemos agendar una charla rápida de 15 minutos esta semana. ¿Cómo ves tu agenda?",
  },
];

export const initialLinearCampaigns: LinearSequenceCampaign[] = [
  {
    id: "seq-lead-lists",
    name: "01. Secuencia: Listas de Leads",
    code: "01_lists",
    triggerTitle: "Activador: Entrar en la lista",
    triggerDescription: "Se dispara cuando un prospecto entra a una lista inteligente de Signal Radar.",
    status: "active",
    steps: defaultListsSequenceSteps,
    dailyLimits: {
      maxVisitsPerDay: 20,
      maxConnectionsPerDay: 20,
      maxMessagesPerDay: 20,
    },
    stopOnReply: true,
    workingHoursOnly: true,
    createdAt: "2026-10-18T10:00:00.000Z",
    updatedAt: "2026-10-21T14:30:00.000Z",
  },
  {
    id: "seq-lead-magnet",
    name: "02. Secuencia: Lead Magnet",
    code: "02_lead_magnet",
    triggerTitle: "Activador: Entrar en la lista",
    triggerDescription: "Se dispara cuando el prospecto comenta la palabra clave en tu post fijado.",
    status: "active",
    steps: defaultLeadMagnetSequenceSteps,
    dailyLimits: {
      maxVisitsPerDay: 20,
      maxConnectionsPerDay: 20,
      maxMessagesPerDay: 20,
    },
    stopOnReply: true,
    workingHoursOnly: true,
    createdAt: "2026-10-19T10:00:00.000Z",
    updatedAt: "2026-10-21T14:30:00.000Z",
  },
  {
    id: "seq-direct-contact",
    name: "03. Secuencia: Contacto Directo",
    code: "03_direct_contact",
    triggerTitle: "Activador: Contacto Directo / Evento",
    triggerDescription: "Conecta al instante sin calentamiento previo y envía DM 1 al aceptar.",
    status: "active",
    steps: defaultDirectContactSequenceSteps,
    dailyLimits: {
      maxVisitsPerDay: 20,
      maxConnectionsPerDay: 20,
      maxMessagesPerDay: 20,
    },
    stopOnReply: true,
    workingHoursOnly: true,
    createdAt: "2026-10-20T10:00:00.000Z",
    updatedAt: "2026-10-21T14:30:00.000Z",
  },
];

export function sanitizeUnipileText(text?: string | null): string {
  if (!text) return "";
  return text
    .replace(/mediante\s+Unipile/gi, "")
    .replace(/a\s+través\s+de\s+Unipile/gi, "")
    .replace(/vía\s+Unipile/gi, "")
    .replace(/por\s+Unipile/gi, "")
    .replace(/con\s+Unipile/gi, "")
    .replace(/Unipile/gi, "LinkedIn")
    .replace(/\s{2,}/g, " ")
    .trim();
}

export function sanitizeSequenceStep(step: SequenceStepItem): SequenceStepItem {
  let title = sanitizeUnipileText(step.title);
  if (title === "Solicitar Conexión" || title === "Solicitar Conexión + Mensaje") {
    title = "Seguir + Conectar";
  } else if (title === "Like + Comentar" || title === "Dar Like y Comentar" || title === "Like + Comentario") {
    title = "Like + Comentario + Reply";
  }

  let description = sanitizeUnipileText(step.description);
  // Normalización estricta a máximo 77 caracteres para descripciones (contando espacios)
  if (description.includes("figurar en las notificaciones del prospecto y generar visibilidad previa") || (step.type === "visit" && description.length > 77)) {
    description = "Visita el perfil en LinkedIn para figurar en notificaciones del prospecto.";
  } else if (description.includes("publicación más reciente del prospecto con una reacción de Like") || (step.type === "like_comment" && description.length > 77)) {
    description = "Interactúa con la publicación más reciente con un Like y Comentario de valor.";
  } else if (
    description.includes("solicitud de conexión con nota contextual para crear el primer puente") ||
    description.includes("Sigue el perfil en LinkedIn y envía solicitud de conexión") ||
    description.includes("indicando el motivo de entrega del material") ||
    ((step.type === "connect" || step.type === "connect_message") && description.length > 77)
  ) {
    description = "Acción 2-en-1: sigue el perfil y envía solicitud de conexión con nota previa.";
  } else if (description.includes("Mensaje inicial contextualizado directamente desde el monitor") || (step.type === "message_icebreaker" && description.length > 77)) {
    description = "Mensaje inicial contextualizado desde el monitor inteligente de Signal Radar.";
  } else if (description.includes("reto comercial o dolor detectado") || (step.type === "message_followup" && description.length > 77)) {
    description = "Seguimiento consultivo y profundización en el reto comercial o dolor inicial.";
  } else if (
    description.includes("llamado suave a la acción para agendar una sesión") ||
    description.includes("Propuesta de valor definitiva") ||
    (step.type === "message_value_prop" && description.length > 77)
  ) {
    description = "Mensaje final con la Propuesta de valor y llamada a la acción.";
  } else if (description.length > 77) {
    description = description.slice(0, 77);
  }

  return {
    ...step,
    title,
    description,
    messageTemplate: step.messageTemplate ? sanitizeUnipileText(step.messageTemplate) : step.messageTemplate,
    commentTemplate: step.commentTemplate ? sanitizeUnipileText(step.commentTemplate) : step.commentTemplate,
    connectNote: step.connectNote ? sanitizeUnipileText(step.connectNote) : step.connectNote,
  };
}

export function sanitizeLinearCampaign(campaign: LinearSequenceCampaign): LinearSequenceCampaign {
  const sanitizedName = sanitizeUnipileText(campaign.name)
    .replace(/\s*\(Palabra Clave SISTEMA\)/gi, "")
    .trim();

  let sanitizedTriggerDesc = sanitizeUnipileText(campaign.triggerDescription)
    .replace(/\s*\(Competencia,\s*Grupos\s*o\s*Globales\)/gi, "")
    .trim();

  if (sanitizedTriggerDesc.includes("Se dispara automáticamente cuando un prospecto entra en una lista inteligente")) {
    sanitizedTriggerDesc = "Se dispara cuando un prospecto entra a una lista inteligente de Signal Radar.";
  } else if (sanitizedTriggerDesc.includes("Se dispara cuando el prospecto comenta la palabra clave")) {
    sanitizedTriggerDesc = "Se dispara cuando el prospecto comenta la palabra clave en tu post fijado.";
  } else if (sanitizedTriggerDesc.length > 77) {
    sanitizedTriggerDesc = sanitizedTriggerDesc.slice(0, 77);
  }

  const steps = Array.isArray(campaign.steps)
    ? campaign.steps.map((s, idx) => {
        const clean = sanitizeSequenceStep(s);
        if (idx === 0) {
          return { ...clean, delayDaysBefore: 0 };
        }
        // Retardo por defecto unificado en 1 día si proviene de plantillas iniciales con 2 o 3 días
        if (clean.delayDaysBefore > 1 && (clean.id.startsWith("step-lists-") || clean.id.startsWith("step-magnet-"))) {
          return { ...clean, delayDaysBefore: 1 };
        }
        return clean;
      })
    : [];

  return {
    ...campaign,
    name: sanitizedName,
    triggerTitle: sanitizeUnipileText(campaign.triggerTitle),
    triggerDescription: sanitizedTriggerDesc,
    steps,
  };
}

export function getStoredLinearCampaigns(): LinearSequenceCampaign[] {
  if (typeof window === "undefined") return initialLinearCampaigns;
  try {
    const raw = localStorage.getItem(LINEAR_CAMPAIGNS_KEY);
    if (!raw) {
      localStorage.setItem(LINEAR_CAMPAIGNS_KEY, JSON.stringify(initialLinearCampaigns));
      return initialLinearCampaigns;
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      localStorage.setItem(LINEAR_CAMPAIGNS_KEY, JSON.stringify(initialLinearCampaigns));
      return initialLinearCampaigns;
    }
    if (parsed.length === 0) return [];
    const sanitized = parsed.map(sanitizeLinearCampaign);
    // Si el usuario tiene las plantillas base 01/02 pero aún no tiene el 3er modelo 03_direct_contact, incluirlo
    const hasBaseTemplates = sanitized.some((c) => c.id === "seq-lead-lists" || c.id === "seq-lead-magnet");
    const hasDirectContact = sanitized.some((c) => c.id === "seq-direct-contact" || c.code === "03_direct_contact");
    if (hasBaseTemplates && !hasDirectContact) {
      const directTemplate = initialLinearCampaigns.find((c) => c.id === "seq-direct-contact");
      if (directTemplate) {
        sanitized.push(directTemplate);
        try {
          localStorage.setItem(LINEAR_CAMPAIGNS_KEY, JSON.stringify(sanitized));
        } catch {}
      }
    }
    if (
      /unipile/i.test(raw) ||
      /Palabra Clave SISTEMA/i.test(raw) ||
      /Competencia,\s*Grupos\s*o\s*Globales/i.test(raw) ||
      /Solicitar Conexión/i.test(raw) ||
      /Like \+ Comentar/i.test(raw) ||
      /Dar Like y Comentar/i.test(raw) ||
      raw.includes('"delayDaysBefore":2') ||
      raw.includes('"delayDaysBefore":3') ||
      raw.includes("figurar en las notificaciones del prospecto y generar visibilidad previa") ||
      raw.includes("reacción de Like y un comentario de valor") ||
      raw.includes("primer puente de confianza profesional") ||
      raw.includes("reto comercial o dolor detectado") ||
      raw.includes("Propuesta de valor definitiva") ||
      raw.includes("Se dispara automáticamente cuando un prospecto entra en una lista inteligente")
    ) {
      try {
        localStorage.setItem(LINEAR_CAMPAIGNS_KEY, JSON.stringify(sanitized));
      } catch {}
    }
    return sanitized;
  } catch {
    return initialLinearCampaigns;
  }
}

export function saveStoredLinearCampaigns(campaigns: LinearSequenceCampaign[]): void {
  if (typeof window === "undefined") return;
  try {
    const sanitized = campaigns.map(sanitizeLinearCampaign);
    localStorage.setItem(LINEAR_CAMPAIGNS_KEY, JSON.stringify(sanitized));
    if (typeof fetch === "function") {
      fetch("/api/campaigns", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ campaigns: sanitized }),
      }).catch(() => {});
    }
  } catch {}
}

export function getStoredWorkflow(): CampaignWorkflow {
  if (typeof window === "undefined") return initialWorkflow;
  try {
    const raw = localStorage.getItem(WORKFLOW_KEY);
    if (!raw) {
      localStorage.setItem(WORKFLOW_KEY, JSON.stringify(initialWorkflow));
      return initialWorkflow;
    }
    if (/unipile/i.test(raw)) {
      const sanitizedRaw = raw
        .replace(/mediante\s+Unipile/gi, "")
        .replace(/a\s+través\s+de\s+Unipile/gi, "")
        .replace(/vía\s+Unipile/gi, "")
        .replace(/por\s+Unipile/gi, "")
        .replace(/con\s+Unipile/gi, "")
        .replace(/Unipile/gi, "LinkedIn");
      try {
        localStorage.setItem(WORKFLOW_KEY, sanitizedRaw);
      } catch {}
      return JSON.parse(sanitizedRaw);
    }
    return JSON.parse(raw);
  } catch {
    return initialWorkflow;
  }
}

export function saveStoredWorkflow(wf: CampaignWorkflow): void {
  if (typeof window === "undefined") return;
  try {
    const sanitized = {
      ...wf,
      name: sanitizeUnipileText(wf.name),
      description: sanitizeUnipileText(wf.description),
      nodesJson: wf.nodesJson ? wf.nodesJson.replace(/mediante\s+Unipile/gi, "").replace(/Unipile/gi, "LinkedIn API") : wf.nodesJson,
    };
    localStorage.setItem(WORKFLOW_KEY, JSON.stringify(sanitized));
  } catch {}
}
