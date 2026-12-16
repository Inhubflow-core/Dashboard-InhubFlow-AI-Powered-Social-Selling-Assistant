import "server-only";
import {
  resolveActiveLinkedInAccount,
  toSdrScopedKey,
  type ApprovalActionPayload,
} from "@/lib/bot/agent-helpers";
import type { BotLocale } from "@/lib/bot/i18n";
import { getSocialSellingDb } from "@/lib/persistence/db";
import { getPlanConfig } from "@/lib/saas/plans";
import { getSaasSubscriberById } from "@/lib/saas/subscribers-db";
import {
  dispatchSdrReplyToLinkedIn,
  readSdrStateKey,
  writeSdrStateKey,
} from "@/lib/sdr/autonomous-engine";
import { DEFAULT_SDR_CONFIG } from "@/lib/sdr/store";
import type { KnowledgeSource, SdrAgentConfig, SdrDecisionLog } from "@/lib/sdr/types";
import { unipile } from "@/lib/unipile/client";
import type { AgentToolContext, AgentToolExecutionResult } from "./tools";

export const EXTENDED_TOOL_LABELS: Record<string, { es: string; en: string; pt: string }> = {
  read_inbox_conversation: {
    es: "Leyendo mensajes de la conversación en Smart Inbox...",
    en: "Reading conversation messages in Smart Inbox...",
    pt: "Lendo mensagens da conversa no Smart Inbox...",
  },
  prepare_inbox_reply: {
    es: "Preparando respuesta de DM para tu aprobación...",
    en: "Preparing DM reply for your approval...",
    pt: "Preparando resposta de DM para sua aprovação...",
  },
  list_pending_sdr_drafts: {
    es: "Consultando borradores pendientes del Asistente SDR IA...",
    en: "Checking pending AI SDR drafts...",
    pt: "Consultando rascunhos pendentes do Assistente SDR IA...",
  },
  decide_sdr_draft: {
    es: "Procesando tu decisión sobre el borrador SDR...",
    en: "Processing your decision on the SDR draft...",
    pt: "Processando sua decisão sobre o rascunho SDR...",
  },
  set_sdr_mode: {
    es: "Actualizando modo del Asistente SDR IA...",
    en: "Updating AI SDR operating mode...",
    pt: "Atualizando modo do Assistente SDR IA...",
  },
  update_viral_post: {
    es: "Actualizando publicación en tu calendario...",
    en: "Updating post in your calendar...",
    pt: "Atualizando publicação no seu calendário...",
  },
  delete_viral_post: {
    es: "Eliminando borrador/publicación...",
    en: "Deleting draft/post...",
    pt: "Excluindo rascunho/publicação...",
  },
  prepare_carousel_draft: {
    es: "Diseñando estructura de carrusel PDF diapositiva por diapositiva...",
    en: "Designing PDF carousel slide-by-slide structure...",
    pt: "Criando estrutura de carrossel PDF slide por slide...",
  },
  scan_signal_radar_live: {
    es: "Escaneando LinkedIn en vivo con Signal Radar...",
    en: "Scanning LinkedIn live with Signal Radar...",
    pt: "Escaneando LinkedIn ao vivo com Signal Radar...",
  },
  delete_signal_monitor: {
    es: "Eliminando monitor de Signal Radar...",
    en: "Deleting Signal Radar monitor...",
    pt: "Excluindo monitor do Signal Radar...",
  },
  list_lead_lists: {
    es: "Consultando tus listas inteligentes de leads...",
    en: "Checking your smart lead lists...",
    pt: "Consultando suas listas inteligentes de leads...",
  },
  create_lead_list: {
    es: "Creando nueva lista inteligente de leads...",
    en: "Creating new smart lead list...",
    pt: "Criando nova lista inteligente de leads...",
  },
  assign_list_to_campaign: {
    es: "Asignando lista de leads a la campaña...",
    en: "Assigning lead list to campaign...",
    pt: "Atribuindo lista de leads à campanha...",
  },
  delete_campaign: {
    es: "Eliminando campaña de prospección...",
    en: "Deleting outreach campaign...",
    pt: "Excluindo campanha de prospecção...",
  },
  get_account_limits_and_plan: {
    es: "Consultando límites de seguridad, plan y equipo...",
    en: "Checking safety limits, plan, and team...",
    pt: "Consultando limites de segurança, plano e equipe...",
  },
  update_account_safety_limits: {
    es: "Actualizando límites diarios de seguridad anti-baneo...",
    en: "Updating daily anti-ban safety limits...",
    pt: "Atualizando limites diários de segurança...",
  },
  create_support_ticket: {
    es: "Registrando tu ticket de soporte técnico...",
    en: "Creating your support ticket...",
    pt: "Registrando seu ticket de suporte técnico...",
  },
  save_user_memory: {
    es: "Guardando tu preferencia en memoria...",
    en: "Saving your preference to memory...",
    pt: "Salvando sua preferência na memória...",
  },
  delete_user_memory: {
    es: "Actualizando tus preferencias guardadas...",
    en: "Updating your saved preferences...",
    pt: "Atualizando suas preferências salvas...",
  },
  enroll_verified_person_in_campaign: {
    es: "Guardando prospecto en CRM e inscribiéndolo en la campaña...",
    en: "Saving prospect to CRM and enrolling in campaign...",
    pt: "Salvando prospect no CRM e inscrevendo na campanha...",
  },
  update_sdr_config: {
    es: "Actualizando configuración y objetivo de conversión del SDR IA...",
    en: "Updating AI SDR settings and conversion goal...",
    pt: "Atualizando configuração e meta de conversão do SDR IA...",
  },
  delete_knowledge_document: {
    es: "Eliminando documento de tu Base de Conocimiento...",
    en: "Removing document from your Knowledge Base...",
    pt: "Removendo documento da sua Base de Conhecimento...",
  },
  audit_my_linkedin_profile: {
    es: "Auditando tu perfil real de LinkedIn y publicaciones recientes...",
    en: "Auditing your live LinkedIn profile and recent posts...",
    pt: "Auditando seu perfil real do LinkedIn e publicações recentes...",
  },
  list_notifications: {
    es: "Consultando tus alertas y notificaciones recientes...",
    en: "Checking your recent alerts and notifications...",
    pt: "Consultando seus alertas e notificações recentes...",
  },
};

export interface CreateFullCampaignInput {
  workspaceId: string;
  name: string;
  sequenceType?: "standard" | "express";
  icebreaker?: string;
  dm2?: string;
  dm3?: string;
  connectNote?: string;
  linkedListName?: string;
}

/**
 * Crea una campaña lineal (6 pasos estándar o 2 pasos Express de contacto directo)
 * vinculada automáticamente a una lista de leads en crm_lead_lists (aislada por workspace_id).
 */
export function createFullLinearCampaignInDb(input: CreateFullCampaignInput): {
  id: string;
  name: string;
  code: string;
  status: string;
  sequenceType: "standard" | "express";
  leadsCount: number;
  linkedListId: string;
  linkedListName: string;
} {
  const db = getSocialSellingDb();
  const wsId = (input.workspaceId || "default").trim() || "default";
  const name = input.name.trim() || "Campaña de Prospección Segura";
  const sequenceType: "standard" | "express" =
    input.sequenceType === "express" ? "express" : "standard";
  const now = new Date().toISOString();
  const id = `camp-bot-${Date.now()}`;
  const code = sequenceType === "express" ? "03_direct_contact" : `CAMP-${String(Date.now()).slice(-4)}`;

  const targetListName = (input.linkedListName || name).trim();
  const existingLists = db
    .prepare("SELECT id, name, leads_count FROM crm_lead_lists WHERE workspace_id = ? LIMIT 60")
    .all(wsId) as Array<{ id: string; name: string; leads_count: number }>;

  let listMatch = existingLists.find(
    (l) => l.name.trim().toLowerCase() === targetListName.toLowerCase()
  );
  let linkedListId = listMatch?.id || "";
  let linkedListName = listMatch?.name || targetListName;
  let initialLeadsCount = Number(listMatch?.leads_count || 0);

  if (!linkedListId) {
    linkedListId = `list-bot-${Date.now()}`;
    linkedListName = targetListName;
    initialLeadsCount = 0;
    db.prepare(
      `INSERT INTO crm_lead_lists (id, workspace_id, name, signal_level, leads_count, assigned_campaign, created_at, updated_at, metadata_json)
       VALUES (?, ?, ?, 'level_3', 0, ?, ?, ?, ?)`
    ).run(
      linkedListId,
      wsId,
      linkedListName,
      name,
      now,
      now,
      JSON.stringify({ source: "inhub_agent", campaignId: id })
    );
  } else {
    db.prepare(
      "UPDATE crm_lead_lists SET assigned_campaign = ?, updated_at = ? WHERE id = ? AND workspace_id = ?"
    ).run(name, now, linkedListId, wsId);
  }

  const dm1 =
    (input.icebreaker || "").trim() ||
    "Hola {{first_name}}, fue un gusto conectar contigo. Me encantaría seguir en contacto por aquí.";
  const dm2 =
    (input.dm2 || "").trim() ||
    "Hola {{first_name}}, retomando nuestra charla, te comparto brevemente cómo ayudamos a equipos como el de {{company}} a generar reuniones calificadas en LinkedIn sin spam. ¿Te hace sentido revisarlo?";
  const dm3 =
    (input.dm3 || "").trim() ||
    "Hola {{first_name}}, ¿cómo ves tu agenda esta semana para una conversación rápida de 15 minutos y ver si esto aporta valor a {{company}}?";
  const connectNote =
    (input.connectNote || "").trim() ||
    "Hola {{first_name}}, me encantaría conectar por aquí y mantenernos en contacto.";

  const steps =
    sequenceType === "express"
      ? [
          {
            id: `step-direct-${Date.now()}-1`,
            order: 1,
            type: "connect",
            title: "Seguir + Conectar",
            description: "Sigue el perfil y envía solicitud de conexión inmediata sin calentamiento.",
            delayDaysBefore: 0,
            connectNote,
          },
          {
            id: `step-direct-${Date.now()}-2`,
            order: 2,
            type: "message_icebreaker",
            title: "Mensaje DM 01 'Icebreakers'",
            description: "Se envía inmediatamente al aceptar la conexión con contexto real.",
            delayDaysBefore: 0,
            messageTemplate: dm1,
          },
          {
            id: `step-direct-${Date.now()}-3`,
            order: 3,
            type: "message_followup",
            title: "Mensaje DM 02 'Follow-up'",
            description: "Seguimiento consultivo y profundización en el reto comercial o dolor inicial.",
            delayDaysBefore: 1,
            messageTemplate: dm2,
          },
          {
            id: `step-direct-${Date.now()}-4`,
            order: 4,
            type: "message_value_prop",
            title: "Mensaje DM 03 'Value Prop'",
            description: "Mensaje final con la Propuesta de valor y llamada a la acción.",
            delayDaysBefore: 1,
            messageTemplate: dm3,
          },
        ]
      : [
          {
            id: `step-${Date.now()}-1`,
            order: 1,
            type: "visit",
            title: "Visitar Perfil",
            description: "Visita el perfil en LinkedIn para figurar en notificaciones del prospecto.",
            delayDaysBefore: 0,
          },
          {
            id: `step-${Date.now()}-2`,
            order: 2,
            type: "like_comment",
            title: "Like + Comentario + Reply",
            description: "Interactúa con la publicación más reciente con un Like y Comentario de valor.",
            delayDaysBefore: 1,
            commentTemplate: "Gran perspectiva {{first_name}}, totalmente alineado con este enfoque.",
            useAiComment: true,
          },
          {
            id: `step-${Date.now()}-3`,
            order: 3,
            type: "connect",
            title: "Seguir + Conectar",
            description: "Sigue el perfil y envía solicitud de conexión personalizada.",
            delayDaysBefore: 1,
            connectNote,
          },
          {
            id: `step-${Date.now()}-4`,
            order: 4,
            type: "message_icebreaker",
            title: "Mensaje DM 01 'Icebreakers'",
            description: "Primer mensaje contextualizado de apertura.",
            delayDaysBefore: 1,
            messageTemplate: dm1,
          },
          {
            id: `step-${Date.now()}-5`,
            order: 5,
            type: "message_followup",
            title: "Mensaje DM 02 'Follow-up'",
            description: "Seguimiento consultivo con propuesta de valor.",
            delayDaysBefore: 2,
            messageTemplate: dm2,
          },
          {
            id: `step-${Date.now()}-6`,
            order: 6,
            type: "message_value_prop",
            title: "Mensaje DM 03 'Value Prop'",
            description: "Cierre suave con invitación a reunión (Stop on Reply activo).",
            delayDaysBefore: 2,
            messageTemplate: dm3,
          },
        ];

  const metadata = {
    name,
    code,
    status: "active",
    sequenceType,
    source: "inhub_agent",
    linkedListId,
    linkedListName,
    icebreaker: dm1,
    dm2,
    dm3,
    connectNote,
    stopOnReply: true,
    dailyLimit: 20,
    leadsCount: initialLeadsCount,
    steps,
  };

  db.prepare(
    `INSERT INTO linear_campaigns (id, workspace_id, name, code, status, created_at, updated_at, metadata_json)
     VALUES (?, ?, ?, ?, 'active', ?, ?, ?)`
  ).run(id, wsId, name, code, now, now, JSON.stringify(metadata));

  return {
    id,
    name,
    code,
    status: "active",
    sequenceType,
    leadsCount: initialLeadsCount,
    linkedListId,
    linkedListName,
  };
}

export interface UserMemoryItem {
  id: string;
  fact: string;
  updatedAt: string;
}

function memoryDbKey(workspaceId: string, userId: string): string {
  return `agent_memory:${workspaceId}:${userId}`;
}

export function getUserMemoryItems(workspaceId: string, userId: string): UserMemoryItem[] {
  try {
    const db = getSocialSellingDb();
    const row = db
      .prepare("SELECT payload_json FROM workspace_settings_v2 WHERE key = ?")
      .get(memoryDbKey(workspaceId, userId)) as { payload_json?: string } | undefined;
    if (!row?.payload_json) return [];
    const parsed = JSON.parse(row.payload_json);
    return Array.isArray(parsed) ? (parsed as UserMemoryItem[]) : [];
  } catch {
    return [];
  }
}

export function getUserMemorySummary(workspaceId: string, userId: string): string {
  const items = getUserMemoryItems(workspaceId, userId);
  if (items.length === 0) return "Sin preferencias personales guardadas todavía.";
  return items.map((i) => `- ${i.fact}`).join("\n");
}

export const EXTENDED_GEMINI_DECLARATIONS = [
  {
    name: "read_inbox_conversation",
    description:
      "Lee los mensajes recientes de una conversación específica del Smart Inbox buscando por nombre del prospecto o ID de conversación.",
    parameters: {
      type: "OBJECT",
      properties: {
        leadNameOrChatId: {
          type: "STRING",
          description: "Nombre completo o parcial del prospecto, o ID de la conversación.",
        },
      },
      required: ["leadNameOrChatId"],
    },
  },
  {
    name: "prepare_inbox_reply",
    description:
      "Prepara una tarjeta de aprobación (Human-in-the-Loop) con un borrador de mensaje directo para responder a un prospecto del Smart Inbox.",
    parameters: {
      type: "OBJECT",
      properties: {
        recipientName: {
          type: "STRING",
          description: "Nombre del prospecto destinatario.",
        },
        messageText: {
          type: "STRING",
          description: "Texto sugerido de respuesta directa.",
        },
        recipientProviderId: {
          type: "STRING",
          description: "Opcional: provider_id del destinatario si se conoce.",
        },
      },
      required: ["recipientName", "messageText"],
    },
  },
  {
    name: "list_pending_sdr_drafts",
    description:
      "Lista los borradores de respuesta generados por el Asistente SDR IA que están esperando aprobación humana.",
    parameters: { type: "OBJECT", properties: {} },
  },
  {
    name: "decide_sdr_draft",
    description:
      "Aprueba o rechaza un borrador pendiente del Asistente SDR IA por su ID o nombre del lead (opcionalmente con texto editado).",
    parameters: {
      type: "OBJECT",
      properties: {
        draftIdOrLeadName: {
          type: "STRING",
          description: "ID del borrador SDR o nombre del prospecto.",
        },
        decision: {
          type: "STRING",
          description: "'approve' para aprobar/marcar enviado o 'reject' para descartar.",
        },
        editedReply: {
          type: "STRING",
          description: "Opcional: texto modificado si el usuario pidió ajustar el borrador antes de aprobar.",
        },
      },
      required: ["draftIdOrLeadName", "decision"],
    },
  },
  {
    name: "set_sdr_mode",
    description:
      "Cambia el modo de operación del Asistente SDR IA entre 'copilot' (borradores para aprobación en 1 clic), 'auto' (piloto automático 24/7), 'shadow' (observación silenciosa) o 'off' (pausado).",
    parameters: {
      type: "OBJECT",
      properties: {
        mode: {
          type: "STRING",
          description: "Modo deseado: 'copilot', 'auto', 'shadow' o 'off'.",
        },
      },
      required: ["mode"],
    },
  },
  {
    name: "update_viral_post",
    description:
      "Edita un post o borrador existente (título, contenido, fecha programada, palabra clave de Lead Magnet, Auto-DM o Auto-Like).",
    parameters: {
      type: "OBJECT",
      properties: {
        postIdOrTitle: {
          type: "STRING",
          description: "ID o título parcial del post a editar.",
        },
        title: { type: "STRING", description: "Nuevo título opcional." },
        content: { type: "STRING", description: "Nuevo contenido opcional." },
        scheduledAt: { type: "STRING", description: "Nueva fecha/hora ISO opcional para reprogramar." },
        leadMagnetKeyword: {
          type: "STRING",
          description: "Palabra clave CTA del Lead Magnet (ej. 'SISTEMA', 'GUIA').",
        },
        autoDmEnabled: { type: "BOOLEAN", description: "Activar o desactivar Auto-DM al comentar." },
        autoDmMessage: {
          type: "STRING",
          description: "Mensaje automático de DM con el recurso del Lead Magnet.",
        },
        autoLikeComment: { type: "BOOLEAN", description: "Dar Auto-Like a los comentarios." },
      },
      required: ["postIdOrTitle"],
    },
  },
  {
    name: "delete_viral_post",
    description:
      "Elimina un borrador o publicación programada (no elimina publicaciones ya emitidas en LinkedIn salvo que se confirme).",
    parameters: {
      type: "OBJECT",
      properties: {
        postIdOrTitle: {
          type: "STRING",
          description: "ID o título parcial del post a eliminar.",
        },
      },
      required: ["postIdOrTitle"],
    },
  },
  {
    name: "prepare_carousel_draft",
    description:
      "Crea y guarda un borrador de Carrusel PDF diapositiva por diapositiva en Viral Posts (con portada, slides de contenido y CTA final) y devuelve vista previa.",
    parameters: {
      type: "OBJECT",
      properties: {
        title: { type: "STRING", description: "Título del carrusel." },
        caption: { type: "STRING", description: "Texto acompañante (copy) del post en LinkedIn." },
        slides: {
          type: "ARRAY",
          description: "Lista de diapositivas (cada una con título y texto breve).",
          items: {
            type: "OBJECT",
            properties: {
              heading: { type: "STRING" },
              body: { type: "STRING" },
            },
          },
        },
        leadMagnetKeyword: {
          type: "STRING",
          description: "Opcional: palabra clave CTA de Lead Magnet.",
        },
      },
      required: ["title", "caption", "slides"],
    },
  },
  {
    name: "scan_signal_radar_live",
    description:
      "Ejecuta un escaneo en vivo en LinkedIn vía Unipile buscando publicaciones recientes por palabra clave o competidor para detectar prospectos con intención de compra.",
    parameters: {
      type: "OBJECT",
      properties: {
        keywords: {
          type: "STRING",
          description: "Palabras clave, tema o nombre del competidor a escanear.",
        },
        saveAsMonitor: {
          type: "BOOLEAN",
          description: "Si true, también guarda y activa un monitor en Signal Radar.",
        },
      },
      required: ["keywords"],
    },
  },
  {
    name: "delete_signal_monitor",
    description: "Elimina un monitor de Signal Radar por su ID o título.",
    parameters: {
      type: "OBJECT",
      properties: {
        signalIdOrTitle: {
          type: "STRING",
          description: "ID o título del monitor a eliminar.",
        },
      },
      required: ["signalIdOrTitle"],
    },
  },
  {
    name: "list_lead_lists",
    description: "Lista todas las listas inteligentes de leads del workspace con su conteo y campaña asignada.",
    parameters: { type: "OBJECT", properties: {} },
  },
  {
    name: "create_lead_list",
    description:
      "Crea una nueva lista inteligente de leads en el CRM (opcionalmente asignando leads filtrados por etapa o intent_score mínimo).",
    parameters: {
      type: "OBJECT",
      properties: {
        name: { type: "STRING", description: "Nombre de la nueva lista de leads." },
        signalLevel: {
          type: "STRING",
          description: "Origen: 'level_1', 'level_2', 'level_3' o 'level_4'.",
        },
        minScore: {
          type: "NUMBER",
          description: "Opcional: agregar automáticamente leads del CRM con intent_score >= minScore.",
        },
      },
      required: ["name"],
    },
  },
  {
    name: "assign_list_to_campaign",
    description: "Asigna una lista inteligente de leads existente a una campaña lineal de prospección.",
    parameters: {
      type: "OBJECT",
      properties: {
        listIdOrName: { type: "STRING", description: "ID o nombre de la lista de leads." },
        campaignIdOrName: { type: "STRING", description: "ID, código o nombre de la campaña." },
      },
      required: ["listIdOrName", "campaignIdOrName"],
    },
  },
  {
    name: "delete_campaign",
    description: "Elimina una campaña lineal de prospección por ID, código o nombre.",
    parameters: {
      type: "OBJECT",
      properties: {
        campaignIdOrName: { type: "STRING", description: "ID, código o nombre de la campaña." },
      },
      required: ["campaignIdOrName"],
    },
  },
  {
    name: "get_account_limits_and_plan",
    description:
      "Consulta el plan contratado, slots de LinkedIn usados/disponibles, límites diarios de seguridad (invitaciones, DMs, visitas, horario laboral) y miembros del equipo.",
    parameters: { type: "OBJECT", properties: {} },
  },
  {
    name: "update_account_safety_limits",
    description:
      "Actualiza los límites diarios seguros de prospección (máx. 20 invitaciones, máx. 20 DMs, máx. 20 visitas) y el horario laboral (Lun–Vie) para proteger la cuenta de LinkedIn.",
    parameters: {
      type: "OBJECT",
      properties: {
        dailyInvitations: { type: "NUMBER", description: "Invitaciones diarias (entre 1 y 20)." },
        dailyMessages: { type: "NUMBER", description: "Mensajes diarios (entre 1 y 20)." },
        dailyVisits: { type: "NUMBER", description: "Visitas diarias (entre 1 y 20)." },
        workStartHour: { type: "NUMBER", description: "Hora inicio (0-23, ej. 9)." },
        workEndHour: { type: "NUMBER", description: "Hora fin (1-23, ej. 18)." },
      },
    },
  },
  {
    name: "create_support_ticket",
    description:
      "Crea un ticket oficial de soporte técnico en la plataforma cuando el usuario reporta un error, problema de cuenta o solicitud de ayuda.",
    parameters: {
      type: "OBJECT",
      properties: {
        subject: { type: "STRING", description: "Asunto claro del ticket." },
        description: { type: "STRING", description: "Descripción detallada del problema o solicitud." },
        category: {
          type: "STRING",
          description: "Categoría: 'technical', 'billing', 'linkedin_account' o 'general'.",
        },
        priority: { type: "STRING", description: "Prioridad: 'low', 'medium' o 'high'." },
      },
      required: ["subject", "description"],
    },
  },
  {
    name: "save_user_memory",
    description:
      "Guarda una preferencia, estilo personal o meta comercial del usuario para recordarla automáticamente en todas las futuras conversaciones (ej. estilo de redacción, meta de reuniones, formato preferido).",
    parameters: {
      type: "OBJECT",
      properties: {
        fact: {
          type: "STRING",
          description: "Preferencia u objetivo conciso del usuario a recordar entre sesiones.",
        },
      },
      required: ["fact"],
    },
  },
  {
    name: "delete_user_memory",
    description: "Elimina una preferencia guardada de la memoria entre sesiones cuando el usuario pida olvidarla.",
    parameters: {
      type: "OBJECT",
      properties: {
        query: {
          type: "STRING",
          description: "Texto o palabra clave de la preferencia a olvidar.",
        },
      },
      required: ["query"],
    },
  },
  {
    name: "enroll_verified_person_in_campaign",
    description:
      "Guarda a una persona YA VERIFICADA en LinkedIn dentro del CRM Leads 360°, la agrega a la lista vinculada y la inscribe en una campaña/secuencia activa (o crea la campaña de 6 pasos con DM1, DM2 y DM3 si aún no existe). Usar DESPUÉS de que el usuario confirmó la identidad del perfil.",
    parameters: {
      type: "OBJECT",
      properties: {
        personName: { type: "STRING", description: "Nombre completo del prospecto verificado." },
        headline: { type: "STRING", description: "Cargo / titular de LinkedIn del prospecto." },
        company: { type: "STRING", description: "Empresa del prospecto." },
        providerId: { type: "STRING", description: "providerId de LinkedIn/Unipile si está disponible." },
        profileUrl: { type: "STRING", description: "URL del perfil de LinkedIn." },
        pictureUrl: { type: "STRING", description: "URL de la foto de perfil." },
        campaignNameOrId: {
          type: "STRING",
          description: "Nombre o ID de la campaña destino (ej. 'Evento Marketing B2B' o 'Express · Javier Velázquez'). Si no existe, se crea automáticamente.",
        },
        sequenceType: {
          type: "STRING",
          description:
            "'standard' (6 pasos: visita -> like+comentar -> conectar -> DM1 -> DM2 -> DM3) o 'express' (contacto directo inmediato: si es 1er grado prepara DM inmediato; si es 2°/3° grado inicia Seguir+Conectar día 0 -> DM inmediato apenas acepte).",
        },
        networkDistance: {
          type: "STRING",
          description: "Grado de conexión devuelto por search_linkedin_person: 'FIRST_DEGREE', 'SECOND_DEGREE', 'THIRD_DEGREE' o 'UNKNOWN'.",
        },
        listName: {
          type: "STRING",
          description: "Nombre opcional de la lista de leads donde agrupar al prospecto.",
        },
        icebreaker: { type: "STRING", description: "DM 1 (Icebreaker) si se crea una campaña nueva." },
        dm2: { type: "STRING", description: "DM 2 (Seguimiento / propuesta de valor) si se crea una campaña nueva." },
        dm3: { type: "STRING", description: "DM 3 (Cierre / invitación a llamada) si se crea una campaña nueva." },
        networkingNote: {
          type: "STRING",
          description: "Contexto de dónde se conocieron o motivo del contacto (ej. 'Evento Marketing B2B en el break').",
        },
      },
      required: ["personName", "campaignNameOrId"],
    },
  },
  {
    name: "update_sdr_config",
    description:
      "Actualiza la configuración operativa del Asistente SDR IA: objetivo final de conversión ('send_landing_demo', 'schedule_meeting' o 'custom_link'), URL destino/agenda, pitch CTA, umbral de confianza, máximo de turnos autónomos, email de handoff o instrucciones.",
    parameters: {
      type: "OBJECT",
      properties: {
        conversionGoalType: {
          type: "STRING",
          description: "'send_landing_demo' (enviar link landing/video), 'schedule_meeting' (agendar reunión con link propio o DM) o 'custom_link'.",
        },
        targetUrl: { type: "STRING", description: "URL de destino (landing, video o enlace)." },
        bookingLink: { type: "STRING", description: "URL del calendario propio del cliente (Cal.com, Calendly, etc.)." },
        targetUrlTitle: { type: "STRING", description: "Título descriptivo del enlace." },
        ctaPitchText: { type: "STRING", description: "Frase previa al enlace CTA." },
        confidenceThreshold: { type: "NUMBER", description: "Umbral mínimo de confianza entre 0.5 y 0.99 (ej. 0.85)." },
        maxAutoTurns: { type: "NUMBER", description: "Máximo de turnos automáticos consecutivos (ej. 3)." },
        handoffEmail: { type: "STRING", description: "Email para recibir alertas urgentes de handoff." },
        companyContext: { type: "STRING", description: "Resumen oficial de la empresa." },
        customInstructions: { type: "STRING", description: "Reglas personalizadas para el SDR IA." },
      },
    },
  },
  {
    name: "delete_knowledge_document",
    description:
      "Elimina un documento de la Base de Conocimiento (RAG) del Asistente SDR IA por su ID o título.",
    parameters: {
      type: "OBJECT",
      properties: {
        docIdOrTitle: {
          type: "STRING",
          description: "ID exacto o título parcial del documento a eliminar.",
        },
      },
      required: ["docIdOrTitle"],
    },
  },
  {
    name: "audit_my_linkedin_profile",
    description:
      "Lee los datos reales de la cuenta de LinkedIn activa del usuario (titular, perfil público vía Unipile si está disponible, y sus últimas publicaciones registradas) para realizar una auditoría experta de marca personal y posicionamiento.",
    parameters: { type: "OBJECT", properties: {} },
  },
  {
    name: "list_notifications",
    description:
      "Consulta las notificaciones y alertas más recientes del workspace (borradores SDR pendientes, handoffs urgentes, mensajes del inbox y alertas de cuenta).",
    parameters: {
      type: "OBJECT",
      properties: {
        onlyUnread: {
          type: "BOOLEAN",
          description: "Opcional: si es true, filtra solo las notificaciones no leídas.",
        },
      },
    },
  },
];

export async function executeExtendedAgentTool(
  name: string,
  args: Record<string, unknown>,
  ctx: AgentToolContext
): Promise<AgentToolExecutionResult | null> {
  const db = getSocialSellingDb();
  const wsId = ctx.workspaceId;

  switch (name) {
    case "read_inbox_conversation": {
      const q = String(args.leadNameOrChatId || "").trim().toLowerCase();
      if (!q) return { result: { ok: false, error: "Indica el nombre del prospecto o ID del chat." } };

      const rows = db
        .prepare(
          "SELECT id, lead_name, crm_stage_id, unread, updated_at, metadata_json FROM inbox_conversations_v2 WHERE workspace_id = ? ORDER BY updated_at DESC LIMIT 40"
        )
        .all(wsId) as Array<{
        id: string;
        lead_name: string;
        crm_stage_id?: string;
        unread: number;
        updated_at: string;
        metadata_json?: string;
      }>;

      const match = rows.find(
        (r) => r.id.toLowerCase() === q || r.lead_name.toLowerCase().includes(q)
      );
      if (!match) {
        return {
          result: {
            ok: false,
            error: `No encontré ninguna conversación en el Inbox para "${args.leadNameOrChatId}".`,
            recentChats: rows.slice(0, 6).map((r) => ({ id: r.id, leadName: r.lead_name, unread: r.unread })),
          },
        };
      }

      let meta: Record<string, any> = {};
      try {
        meta = match.metadata_json ? JSON.parse(match.metadata_json) : {};
      } catch {}

      let messages: Array<{ sender: string; text: string; timestamp?: string }> = [];
      if (Array.isArray(meta.messages)) {
        messages = meta.messages.slice(-12).map((m: any) => ({
          sender: m.sender || m.direction || "prospect",
          text: String(m.text || m.body || m.content || ""),
          timestamp: m.timestamp || m.sentAt,
        }));
      }

      if (messages.length === 0) {
        try {
          const msgRows = db
            .prepare(
              "SELECT direction, sender_name, body, sent_at FROM conversation_messages WHERE workspace_id = ? AND conversation_id = ? ORDER BY sent_at DESC LIMIT 12"
            )
            .all(wsId, match.id) as Array<{
            direction: string;
            sender_name?: string;
            body: string;
            sent_at: string;
          }>;
          messages = msgRows.reverse().map((m) => ({
            sender: m.sender_name || m.direction,
            text: m.body,
            timestamp: m.sent_at,
          }));
        } catch {}
      }

      return {
        result: {
          ok: true,
          conversation: {
            id: match.id,
            leadName: match.lead_name,
            stage: match.crm_stage_id || meta.stage || "engaged",
            unread: match.unread,
            providerId: meta.providerId || meta.attendeeProviderId || undefined,
            lastMessage: meta.lastMessage || meta.snippet || "",
            messages,
          },
        },
        emotion: "talking",
      };
    }

    case "prepare_inbox_reply": {
      const recipientName = String(args.recipientName || "").trim();
      const messageText = String(args.messageText || "").trim();
      const recipientProviderId =
        typeof args.recipientProviderId === "string" ? args.recipientProviderId.trim() : undefined;

      if (!recipientName || !messageText) {
        return { result: { ok: false, error: "Falta el destinatario o el texto del mensaje." } };
      }

      const approval: ApprovalActionPayload = {
        type: "message",
        preview: messageText,
        targetName: recipientName,
        targetProviderId: recipientProviderId,
      };

      return {
        result: {
          ok: true,
          status: "awaiting_human_approval",
          recipientName,
          note: "Tarjeta de aprobación de mensaje directo mostrada. El usuario puede editarla o pulsar Enviar mensaje (o confirmar por voz).",
        },
        cards: [{ type: "approval", data: { approval } }],
        emotion: "excited",
      };
    }

    case "list_pending_sdr_drafts": {
      let drafts: Array<Record<string, any>> = [];
      try {
        const pendingKey = toSdrScopedKey(wsId, "pending");
        const row = db
          .prepare("SELECT payload_json FROM sdr_state_v2 WHERE key = ? AND workspace_id = ?")
          .get(pendingKey, wsId) as { payload_json?: string } | undefined;
        if (row?.payload_json) {
          const parsed = JSON.parse(row.payload_json);
          if (Array.isArray(parsed)) {
            drafts = parsed.filter((d) => d && d.status === "pending");
          }
        }
      } catch {}

      const formattedDrafts = drafts.slice(0, 10).map((d) => ({
        id: String(d.id || ""),
        leadName: String(d.leadName || d.prospectName || "Prospecto"),
        inboundMessage: String(d.inboundMessage || d.lastInboundMessage || d.lastMessage || "").slice(0, 220),
        suggestedReply: String(d.suggestedReply || d.draftReply || d.reply || "").slice(0, 400),
        confidence: d.confidence,
        createdAt: d.createdAt,
      }));

      return {
        result: {
          count: drafts.length,
          drafts: formattedDrafts,
        },
        cards: formattedDrafts.length > 0 ? [{ type: "sdr_drafts", data: { drafts: formattedDrafts } }] : undefined,
        emotion: "talking",
      };
    }

    case "decide_sdr_draft": {
      const q = String(args.draftIdOrLeadName || "").trim().toLowerCase();
      const decision = args.decision === "reject" ? "rejected" : "approved";
      const editedReply = typeof args.editedReply === "string" ? args.editedReply.trim() : "";

      const pendingKey = toSdrScopedKey(wsId, "pending");
      const row = db
        .prepare("SELECT payload_json FROM sdr_state_v2 WHERE key = ? AND workspace_id = ?")
        .get(pendingKey, wsId) as { payload_json?: string } | undefined;
      let list: Array<Record<string, any>> = [];
      if (row?.payload_json) {
        try {
          const parsed = JSON.parse(row.payload_json);
          if (Array.isArray(parsed)) list = parsed;
        } catch {}
      }

      const idx = list.findIndex(
        (d) =>
          d &&
          d.status === "pending" &&
          (String(d.id || "").toLowerCase() === q ||
            String(d.leadName || d.prospectName || "").toLowerCase().includes(q))
      );

      if (idx === -1) {
        return {
          result: {
            ok: false,
            error: `No encontré ningún borrador SDR pendiente que coincida con "${args.draftIdOrLeadName}".`,
          },
        };
      }

      const target = list[idx];
      const finalReply = editedReply || String(target.suggestedReply || target.draftReply || target.reply || "");
      list[idx] = {
        ...target,
        status: decision,
        suggestedReply: finalReply,
        decidedAt: new Date().toISOString(),
        decidedBy: "inhub_agent",
      };

      db.prepare(
        `INSERT INTO sdr_state_v2 (key, workspace_id, updated_at, payload_json)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET updated_at = excluded.updated_at, payload_json = excluded.payload_json
         WHERE sdr_state_v2.workspace_id = excluded.workspace_id`
      ).run(pendingKey, wsId, new Date().toISOString(), JSON.stringify(list));

      let sentToLinkedIn = false;
      let dispatchError: string | undefined;

      if (decision === "approved" && finalReply) {
        const dispatch = await dispatchSdrReplyToLinkedIn({
          workspaceId: wsId,
          accountId: typeof target.accountId === "string" ? target.accountId : undefined,
          chatId: typeof target.threadId === "string" ? target.threadId : undefined,
          leadName: String(target.prospectName || target.leadName || "Prospecto"),
          text: finalReply,
        });
        sentToLinkedIn = dispatch.sentToLinkedIn;
        dispatchError = dispatch.error;

        // Registrar en logs de decisiones SDR
        const logs = readSdrStateKey<SdrDecisionLog[]>(wsId, "logs", []);
        const newLog: SdrDecisionLog = {
          id: `log-${Date.now()}`,
          timestamp: new Date().toISOString(),
          prospectName: String(target.prospectName || target.leadName || "Prospecto"),
          accountId: String(target.accountId || "acc-main"),
          inboundText: String(target.lastInboundMessage || target.inboundMessage || ""),
          intent: target.intent || "interested",
          confidence: Number(target.confidence || 0.92),
          riskLevel: target.riskLevel || "low",
          action: target.intent === "meeting_request" ? "offer_slots" : "answer",
          tokensUsed: 380,
          latencyMs: 180,
          status: "executed",
        };
        writeSdrStateKey(wsId, "logs", [newLog, ...(Array.isArray(logs) ? logs : [])].slice(0, 50));
      }

      return {
        result: {
          ok: true,
          decision,
          draftId: target.id,
          leadName: target.leadName || target.prospectName,
          finalReply,
          sentToLinkedIn,
          dispatchError,
        },
        emotion: decision === "approved" ? "happy" : "idle",
      };
    }

    case "set_sdr_mode": {
      const rawMode = String(args.mode || "copilot").toLowerCase().trim();
      const normalizedMode: SdrAgentConfig["mode"] =
        rawMode === "autopilot" || rawMode === "auto"
          ? "auto"
          : rawMode === "shadow"
            ? "shadow"
            : rawMode === "off" || rawMode === "paused"
              ? "off"
              : "copilot";

      const existingCfg = readSdrStateKey<Partial<SdrAgentConfig>>(wsId, "config", {});
      const updatedCfg = {
        ...DEFAULT_SDR_CONFIG,
        ...existingCfg,
        mode: normalizedMode,
      };
      writeSdrStateKey(wsId, "config", updatedCfg);

      const modeNotes: Record<SdrAgentConfig["mode"], string> = {
        auto: "Asistente SDR IA cambiado a Piloto Automático (respuestas autónomas 24/7).",
        copilot: "Asistente SDR IA cambiado a Modo Copiloto (borradores para aprobación en 1 clic).",
        approval: "Asistente SDR IA cambiado a Modo Supervisión.",
        shadow: "Asistente SDR IA cambiado a Modo Sombra (evalúa y audita sin enviar mensajes).",
        off: "Asistente SDR IA pausado (no procesará ni responderá mensajes).",
      };

      return {
        result: {
          ok: true,
          mode: normalizedMode,
          note: modeNotes[normalizedMode],
        },
        emotion: "happy",
      };
    }

    case "update_viral_post": {
      const q = String(args.postIdOrTitle || "").trim().toLowerCase();
      const rows = db
        .prepare("SELECT * FROM viral_posts WHERE workspace_id = ? ORDER BY created_at DESC LIMIT 30")
        .all(wsId) as Array<Record<string, any>>;

      const match = rows.find(
        (r) => String(r.id).toLowerCase() === q || String(r.title || "").toLowerCase().includes(q)
      );
      if (!match) {
        return { result: { ok: false, error: `No encontré ninguna publicación que coincida con "${args.postIdOrTitle}".` } };
      }

      const nextTitle = typeof args.title === "string" && args.title.trim() ? args.title.trim() : match.title;
      const nextContent = typeof args.content === "string" && args.content.trim() ? args.content.trim() : match.content;
      const nextScheduled =
        typeof args.scheduledAt === "string" && args.scheduledAt.trim()
          ? args.scheduledAt.trim()
          : match.scheduled_at;
      const nextStatus =
        typeof args.scheduledAt === "string" && args.scheduledAt.trim() && match.status === "draft"
          ? "scheduled"
          : match.status;
      const nextKeyword =
        typeof args.leadMagnetKeyword === "string" && args.leadMagnetKeyword.trim()
          ? args.leadMagnetKeyword.trim().toUpperCase()
          : match.lead_magnet_keyword;
      const nextAutoDm =
        typeof args.autoDmEnabled === "boolean" ? (args.autoDmEnabled ? 1 : 0) : match.auto_dm_enabled;
      const nextAutoDmMsg =
        typeof args.autoDmMessage === "string" ? args.autoDmMessage.trim() : match.auto_dm_message;
      const nextAutoLike =
        typeof args.autoLikeComment === "boolean"
          ? args.autoLikeComment
            ? 1
            : 0
          : match.auto_like_comment;

      db.prepare(
        `UPDATE viral_posts
         SET title = ?, content = ?, scheduled_at = ?, status = ?,
             lead_magnet_keyword = ?, auto_dm_enabled = ?, auto_dm_message = ?, auto_like_comment = ?
         WHERE id = ? AND workspace_id = ?`
      ).run(
        nextTitle,
        nextContent,
        nextScheduled,
        nextStatus,
        nextKeyword,
        nextAutoDm,
        nextAutoDmMsg,
        nextAutoLike,
        match.id,
        wsId
      );

      return {
        result: {
          ok: true,
          updated: {
            id: match.id,
            title: nextTitle,
            status: nextStatus,
            scheduledAt: nextScheduled,
            leadMagnetKeyword: nextKeyword,
            autoDmEnabled: Boolean(nextAutoDm),
            autoLikeComment: Boolean(nextAutoLike),
          },
        },
        emotion: "happy",
      };
    }

    case "delete_viral_post": {
      const q = String(args.postIdOrTitle || "").trim().toLowerCase();
      const rows = db
        .prepare("SELECT id, title, status FROM viral_posts WHERE workspace_id = ? ORDER BY created_at DESC LIMIT 30")
        .all(wsId) as Array<{ id: string; title: string; status: string }>;

      const match = rows.find(
        (r) => r.id.toLowerCase() === q || r.title.toLowerCase().includes(q)
      );
      if (!match) {
        return { result: { ok: false, error: `No encontré ninguna publicación que coincida con "${args.postIdOrTitle}".` } };
      }

      db.prepare("DELETE FROM viral_posts WHERE id = ? AND workspace_id = ?").run(match.id, wsId);
      return {
        result: { ok: true, deleted: match },
        emotion: "talking",
      };
    }

    case "prepare_carousel_draft": {
      const title = String(args.title || "Carrusel LinkedIn").trim().slice(0, 70);
      const caption = String(args.caption || "").trim();
      const slides = Array.isArray(args.slides) ? args.slides : [];
      const keyword =
        typeof args.leadMagnetKeyword === "string" && args.leadMagnetKeyword.trim()
          ? args.leadMagnetKeyword.trim().toUpperCase()
          : "SISTEMA";
      const id = `carousel-${Date.now()}`;
      const now = new Date().toISOString();

      db.prepare(
        `INSERT INTO viral_posts (
          id, workspace_id, title, format, content, status, target_language, created_at,
          lead_magnet_keyword, auto_dm_enabled, auto_dm_message, auto_like_comment, metadata_json
        ) VALUES (?, ?, ?, 'carousel', ?, 'draft', ?, ?, ?, 0, '', 1, ?)`
      ).run(
        id,
        wsId,
        title,
        caption,
        ctx.locale,
        now,
        keyword,
        JSON.stringify({ source: "inhub_agent", slides })
      );

      return {
        result: {
          ok: true,
          carouselId: id,
          title,
          slidesCount: slides.length,
          status: "draft",
          note: "Borrador de carrusel guardado en Viral Posts. El usuario puede verlo o diseñarlo en el Editor Visual desde el computador.",
        },
        cards: [
          {
            type: "carousel_draft",
            data: { id, title, caption, slides, leadMagnetKeyword: keyword, createdAt: now },
          },
        ],
        emotion: "excited",
      };
    }

    case "scan_signal_radar_live": {
      const keywords = String(args.keywords || "").trim();
      const saveAsMonitor = Boolean(args.saveAsMonitor);
      if (!keywords) return { result: { ok: false, error: "Indica las palabras clave o competidor a escanear." } };

      const { accountId } = await resolveActiveLinkedInAccount(wsId);
      let foundPosts: Array<{ author: string; text: string; likes: number; comments: number }> = [];

      if (accountId && unipile.isConfigured() && !unipile.isSandboxMode()) {
        try {
          const res = await unipile.searchLinkedIn({
            account_id: accountId,
            category: "posts",
            keywords: keywords.slice(0, 70),
            limit: 8,
          });
          foundPosts = ((res.items || []) as Array<Record<string, any>>).map((p) => ({
            author: String(p.author?.name || p.author_name || "Profesional LinkedIn"),
            text: String(p.text || "").slice(0, 220),
            likes: Number(p.reaction_counter || 0),
            comments: Number(p.comment_counter || 0),
          }));
        } catch (err) {
          return {
            result: {
              ok: false,
              error: err instanceof Error ? err.message : "Error escaneando LinkedIn en vivo.",
            },
          };
        }
      }

      let createdMonitor: Record<string, unknown> | undefined;
      if (saveAsMonitor) {
        const id = `sig-live-${Date.now()}`;
        const now = new Date().toISOString();
        db.prepare(
          `INSERT INTO signal_monitors (id, workspace_id, level, title, status, leads_count, last_scan_at_iso, created_at, updated_at, metadata_json)
           VALUES (?, ?, 'level_3', ?, 'active', ?, ?, ?, ?, ?)`
        ).run(
          id,
          wsId,
          keywords,
          foundPosts.length,
          now,
          now,
          now,
          JSON.stringify({ source: "inhub_agent_live_scan", keywords })
        );
        createdMonitor = { id, title: keywords, level: "level_3", status: "active" };
      }

      return {
        result: {
          ok: true,
          keywords,
          liveAccountConnected: Boolean(accountId),
          postsFound: foundPosts.length,
          highlights: foundPosts.slice(0, 5),
          createdMonitor,
        },
        emotion: foundPosts.length > 0 ? "excited" : "talking",
      };
    }

    case "delete_signal_monitor": {
      const q = String(args.signalIdOrTitle || "").trim().toLowerCase();
      const rows = db
        .prepare("SELECT id, title FROM signal_monitors WHERE workspace_id = ? LIMIT 40")
        .all(wsId) as Array<{ id: string; title: string }>;
      const match = rows.find(
        (r) => r.id.toLowerCase() === q || r.title.toLowerCase().includes(q)
      );
      if (!match) {
        return { result: { ok: false, error: `No encontré monitor "${args.signalIdOrTitle}".` } };
      }
      db.prepare("DELETE FROM signal_monitors WHERE id = ? AND workspace_id = ?").run(match.id, wsId);
      return { result: { ok: true, deleted: match }, emotion: "talking" };
    }

    case "list_lead_lists": {
      const rows = db
        .prepare(
          "SELECT id, name, signal_level, leads_count, assigned_campaign, created_at FROM crm_lead_lists WHERE workspace_id = ? ORDER BY updated_at DESC LIMIT 20"
        )
        .all(wsId) as Array<Record<string, any>>;

      return {
        result: {
          count: rows.length,
          lists: rows.map((r) => ({
            id: r.id,
            name: r.name,
            signalLevel: r.signal_level,
            leadsCount: Number(r.leads_count || 0),
            assignedCampaign: r.assigned_campaign || null,
          })),
        },
        emotion: "talking",
      };
    }

    case "create_lead_list": {
      const name = String(args.name || "").trim();
      if (!name) return { result: { ok: false, error: "Indica el nombre de la nueva lista." } };
      const signalLevel = ["level_1", "level_2", "level_3", "level_4"].includes(String(args.signalLevel))
        ? String(args.signalLevel)
        : "level_3";
      const minScore = Number(args.minScore || 0);
      const id = `list-bot-${Date.now()}`;
      const now = new Date().toISOString();

      let addedLeads = 0;
      if (minScore > 0) {
        const res = db
          .prepare("UPDATE crm_leads_360 SET list_id = ? WHERE workspace_id = ? AND intent_score >= ?")
          .run(id, wsId, minScore);
        addedLeads = Number(res.changes || 0);
      }

      db.prepare(
        `INSERT INTO crm_lead_lists (id, workspace_id, name, signal_level, leads_count, created_at, updated_at, metadata_json)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(id, wsId, name, signalLevel, addedLeads, now, now, JSON.stringify({ source: "inhub_agent" }));

      return {
        result: { ok: true, list: { id, name, signalLevel, leadsCount: addedLeads } },
        emotion: "happy",
      };
    }

    case "assign_list_to_campaign": {
      const listQ = String(args.listIdOrName || "").trim().toLowerCase();
      const campQ = String(args.campaignIdOrName || "").trim().toLowerCase();

      const lists = db
        .prepare("SELECT id, name FROM crm_lead_lists WHERE workspace_id = ? LIMIT 40")
        .all(wsId) as Array<{ id: string; name: string }>;
      const listMatch = lists.find(
        (l) => l.id.toLowerCase() === listQ || l.name.toLowerCase().includes(listQ)
      );
      if (!listMatch) {
        return { result: { ok: false, error: `No encontré la lista "${args.listIdOrName}".` } };
      }

      const camps = db
        .prepare("SELECT id, name, code, metadata_json FROM linear_campaigns WHERE workspace_id = ? LIMIT 40")
        .all(wsId) as Array<{ id: string; name: string; code: string; metadata_json?: string }>;
      const campMatch = camps.find(
        (c) =>
          c.id.toLowerCase() === campQ ||
          c.code.toLowerCase() === campQ ||
          c.name.toLowerCase().includes(campQ)
      );
      if (!campMatch) {
        return { result: { ok: false, error: `No encontré la campaña "${args.campaignIdOrName}".` } };
      }

      const now = new Date().toISOString();
      db.prepare(
        "UPDATE crm_lead_lists SET assigned_campaign = ?, updated_at = ? WHERE id = ? AND workspace_id = ?"
      ).run(campMatch.id, now, listMatch.id, wsId);

      let meta: Record<string, unknown> = {};
      try {
        if (campMatch.metadata_json) meta = JSON.parse(campMatch.metadata_json);
      } catch {}
      meta.linkedListId = listMatch.id;
      meta.linkedListName = listMatch.name;
      db.prepare(
        "UPDATE linear_campaigns SET metadata_json = ?, updated_at = ? WHERE id = ? AND workspace_id = ?"
      ).run(JSON.stringify(meta), now, campMatch.id, wsId);

      return {
        result: {
          ok: true,
          assigned: { listId: listMatch.id, listName: listMatch.name, campaignId: campMatch.id, campaignName: campMatch.name },
        },
        emotion: "happy",
      };
    }

    case "delete_campaign": {
      const q = String(args.campaignIdOrName || "").trim().toLowerCase();
      const rows = db
        .prepare("SELECT id, name, code FROM linear_campaigns WHERE workspace_id = ? LIMIT 40")
        .all(wsId) as Array<{ id: string; name: string; code: string }>;
      const match = rows.find(
        (c) =>
          c.id.toLowerCase() === q ||
          c.code.toLowerCase() === q ||
          c.name.toLowerCase().includes(q)
      );
      if (!match) {
        return { result: { ok: false, error: `No encontré la campaña "${args.campaignIdOrName}".` } };
      }
      db.prepare("DELETE FROM linear_campaigns WHERE id = ? AND workspace_id = ?").run(match.id, wsId);
      return { result: { ok: true, deleted: match }, emotion: "talking" };
    }

    case "get_account_limits_and_plan": {
      const user = getSaasSubscriberById(ctx.userId);
      const planCfg = getPlanConfig(user?.planTier || "starter");
      let teamCount = 0;
      let accountsCount = 0;
      let savedLimits: Record<string, unknown> = {
        dailyInvitations: 20,
        dailyMessages: 20,
        dailyVisits: 20,
        workStartHour: 9,
        workEndHour: 18,
      };

      try {
        teamCount = Number(
          (
            db
              .prepare("SELECT COUNT(*) as c FROM team_members_v2 WHERE workspace_id = ?")
              .get(wsId) as { c: number }
          )?.c || 0
        );
      } catch {}
      try {
        accountsCount = Number(
          (
            db
              .prepare("SELECT COUNT(*) as c FROM linkedin_accounts_v2 WHERE workspace_id = ?")
              .get(wsId) as { c: number }
          )?.c || 0
        );
      } catch {}
      try {
        const row = db
          .prepare("SELECT payload_json FROM workspace_settings_v2 WHERE key = ?")
          .get(`safety_limits:${wsId}`) as { payload_json?: string } | undefined;
        if (row?.payload_json) {
          savedLimits = { ...savedLimits, ...JSON.parse(row.payload_json) };
        }
      } catch {}

      return {
        result: {
          plan: {
            tier: user?.planTier || "starter",
            name: planCfg.name,
            status: user?.subscriptionStatus || "active",
            slotsLimit: user?.slotsLimit ?? planCfg.slots,
            accountsConnected: accountsCount,
            teamMembers: teamCount,
          },
          safetyLimits: savedLimits,
        },
        emotion: "talking",
      };
    }

    case "update_account_safety_limits": {
      const clamp = (val: unknown, fallback: number, min: number, max: number) => {
        const n = Number(val);
        return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : fallback;
      };

      let current = {
        dailyInvitations: 20,
        dailyMessages: 20,
        dailyVisits: 20,
        workStartHour: 9,
        workEndHour: 18,
      };
      try {
        const row = db
          .prepare("SELECT payload_json FROM workspace_settings_v2 WHERE key = ?")
          .get(`safety_limits:${wsId}`) as { payload_json?: string } | undefined;
        if (row?.payload_json) current = { ...current, ...JSON.parse(row.payload_json) };
      } catch {}

      const next = {
        dailyInvitations: clamp(args.dailyInvitations, current.dailyInvitations, 1, 20),
        dailyMessages: clamp(args.dailyMessages, current.dailyMessages, 1, 20),
        dailyVisits: clamp(args.dailyVisits, current.dailyVisits, 1, 20),
        workStartHour: clamp(args.workStartHour, current.workStartHour, 0, 22),
        workEndHour: clamp(args.workEndHour, current.workEndHour, 1, 23),
      };
      if (next.workEndHour <= next.workStartHour) {
        next.workEndHour = Math.min(23, next.workStartHour + 1);
      }

      const now = new Date().toISOString();
      db.prepare(
        "INSERT OR REPLACE INTO workspace_settings_v2 (key, updated_at, payload_json) VALUES (?, ?, ?)"
      ).run(`safety_limits:${wsId}`, now, JSON.stringify(next));

      return {
        result: {
          ok: true,
          safetyLimits: next,
          note: "Límites diarios seguros actualizados (siempre dentro del tope anti-baneo de máx. 20 acciones/día).",
        },
        emotion: "happy",
      };
    }

    case "create_support_ticket": {
      const subject = String(args.subject || "").trim();
      const description = String(args.description || "").trim();
      if (!subject || !description) {
        return { result: { ok: false, error: "Indica el asunto y la descripción del problema." } };
      }
      const category = ["technical", "billing", "linkedin_account", "general"].includes(
        String(args.category)
      )
        ? String(args.category)
        : "technical";
      const priority = ["low", "medium", "high"].includes(String(args.priority))
        ? String(args.priority)
        : "medium";
      const user = getSaasSubscriberById(ctx.userId);
      const id = `tkt-${Date.now()}`;
      const now = new Date().toISOString();

      db.prepare(
        `INSERT INTO support_tickets_v2 (
          id, workspace_id, user_id, user_email, user_name, subject, category, priority,
          status, description, last_reply, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, '', ?, ?)`
      ).run(
        id,
        wsId,
        ctx.userId,
        user?.email || "",
        user?.name || "Usuario",
        subject,
        category,
        priority,
        description,
        now,
        now
      );

      return {
        result: {
          ok: true,
          ticket: { id, subject, category, priority, status: "open" },
        },
        emotion: "happy",
      };
    }

    case "save_user_memory": {
      const fact = String(args.fact || "").trim().slice(0, 280);
      if (!fact) return { result: { ok: false, error: "Indica la preferencia a recordar." } };
      const existing = getUserMemoryItems(wsId, ctx.userId);
      const now = new Date().toISOString();
      const filtered = existing.filter((i) => i.fact.toLowerCase() !== fact.toLowerCase());
      const next: UserMemoryItem[] = [
        { id: `mem-${Date.now()}`, fact, updatedAt: now },
        ...filtered,
      ].slice(0, 15);
      db.prepare(
        "INSERT OR REPLACE INTO workspace_settings_v2 (key, updated_at, payload_json) VALUES (?, ?, ?)"
      ).run(memoryDbKey(wsId, ctx.userId), now, JSON.stringify(next));
      return {
        result: { ok: true, saved: fact, totalMemories: next.length },
        emotion: "happy",
      };
    }

    case "delete_user_memory": {
      const q = String(args.query || "").trim().toLowerCase();
      if (!q) return { result: { ok: false, error: "Indica qué preferencia olvidar." } };
      const existing = getUserMemoryItems(wsId, ctx.userId);
      const next = existing.filter((i) => !i.fact.toLowerCase().includes(q));
      const removed = existing.length - next.length;
      db.prepare(
        "INSERT OR REPLACE INTO workspace_settings_v2 (key, updated_at, payload_json) VALUES (?, ?, ?)"
      ).run(memoryDbKey(wsId, ctx.userId), new Date().toISOString(), JSON.stringify(next));
      return {
        result: { ok: true, removedCount: removed, remaining: next.length },
        emotion: "idle",
      };
    }

    case "enroll_verified_person_in_campaign": {
      const personName = String(args.personName || "").trim();
      const campaignQuery = String(args.campaignNameOrId || "").trim();
      if (!personName || !campaignQuery) {
        return {
          result: { ok: false, error: "Se requiere el nombre del prospecto y la campaña destino." },
        };
      }

      const now = new Date().toISOString();
      const headline = String(args.headline || "").trim();
      const company = String(args.company || "").trim();
      const providerId = String(args.providerId || "").trim();
      const profileUrl = String(args.profileUrl || "").trim();
      const pictureUrl = String(args.pictureUrl || "").trim();
      const networkingNote = String(args.networkingNote || "").trim();
      const requestedListName = String(args.listName || "").trim();
      const sequenceType: "standard" | "express" =
        args.sequenceType === "express" ? "express" : "standard";
      const networkDistance = String(args.networkDistance || "").toUpperCase();
      const isFirstDegree = networkDistance === "FIRST_DEGREE";
      const dm1Text = typeof args.icebreaker === "string" ? args.icebreaker.trim() : "";

      // 1. Buscar si la campaña ya existe en este workspace
      const camps = db
        .prepare("SELECT id, name, code, status, metadata_json FROM linear_campaigns WHERE workspace_id = ? LIMIT 60")
        .all(wsId) as Array<{ id: string; name: string; code: string; status: string; metadata_json?: string }>;

      const qLower = campaignQuery.toLowerCase();
      let campMatch = camps.find(
        (c) =>
          c.id.toLowerCase() === qLower ||
          c.code.toLowerCase() === qLower ||
          c.name.toLowerCase() === qLower ||
          c.name.toLowerCase().includes(qLower)
      );

      let campaignId = "";
      let campaignName = "";
      let linkedListId = "";
      let linkedListName = "";
      let createdNewCampaign = false;

      if (!campMatch) {
        const created = createFullLinearCampaignInDb({
          workspaceId: wsId,
          name: campaignQuery,
          sequenceType,
          linkedListName: requestedListName || campaignQuery,
          icebreaker: dm1Text || undefined,
          dm2: typeof args.dm2 === "string" ? args.dm2 : undefined,
          dm3: typeof args.dm3 === "string" ? args.dm3 : undefined,
        });
        campaignId = created.id;
        campaignName = created.name;
        linkedListId = created.linkedListId;
        linkedListName = created.linkedListName;
        createdNewCampaign = true;
      } else {
        campaignId = campMatch.id;
        campaignName = campMatch.name;
        let meta: Record<string, any> = {};
        try {
          meta = campMatch.metadata_json ? JSON.parse(campMatch.metadata_json) : {};
        } catch {}
        linkedListId = String(meta.linkedListId || "").trim();
        linkedListName = String(meta.linkedListName || requestedListName || campaignName).trim();

        if (!linkedListId) {
          const lists = db
            .prepare("SELECT id, name FROM crm_lead_lists WHERE workspace_id = ? LIMIT 60")
            .all(wsId) as Array<{ id: string; name: string }>;
          const foundList = lists.find(
            (l) => l.name.toLowerCase() === linkedListName.toLowerCase()
          );
          if (foundList) {
            linkedListId = foundList.id;
            linkedListName = foundList.name;
          } else {
            linkedListId = `list-bot-${Date.now()}`;
            db.prepare(
              `INSERT INTO crm_lead_lists (id, workspace_id, name, signal_level, leads_count, assigned_campaign, created_at, updated_at, metadata_json)
               VALUES (?, ?, ?, 'level_3', 0, ?, ?, ?, ?)`
            ).run(
              linkedListId,
              wsId,
              linkedListName,
              campaignName,
              now,
              now,
              JSON.stringify({ source: "inhub_agent", campaignId })
            );
          }
          meta.linkedListId = linkedListId;
          meta.linkedListName = linkedListName;
          db.prepare(
            "UPDATE linear_campaigns SET metadata_json = ?, updated_at = ? WHERE id = ? AND workspace_id = ?"
          ).run(JSON.stringify(meta), now, campaignId, wsId);
        }
      }

      // 2. Insertar o actualizar el lead en crm_leads_360 vinculado a la lista y campaña
      const existingLeads = db
        .prepare("SELECT id, full_name, linkedin_url, metadata_json FROM crm_leads_360 WHERE workspace_id = ? LIMIT 200")
        .all(wsId) as Array<{ id: string; full_name: string; linkedin_url?: string; metadata_json?: string }>;

      const existingLead = existingLeads.find(
        (l) =>
          (profileUrl && l.linkedin_url && l.linkedin_url.toLowerCase() === profileUrl.toLowerCase()) ||
          l.full_name.trim().toLowerCase() === personName.toLowerCase()
      );

      const leadId = existingLead?.id || `lead-bot-${Date.now()}`;
      let leadMeta: Record<string, any> = {};
      if (existingLead?.metadata_json) {
        try {
          leadMeta = JSON.parse(existingLead.metadata_json);
        } catch {}
      }

      const mergedLeadMeta = {
        ...leadMeta,
        headline: headline || leadMeta.headline || "",
        title: headline || leadMeta.title || "",
        company: company || leadMeta.company || "",
        providerId: providerId || leadMeta.providerId || undefined,
        pictureUrl: pictureUrl || leadMeta.pictureUrl || undefined,
        source: "networking_bot",
        networkingNote: networkingNote || leadMeta.networkingNote || undefined,
        assignedCampaignId: campaignId,
        assignedCampaignName: campaignName,
        enrolledAt: now,
      };

      if (existingLead) {
        db.prepare(
          `UPDATE crm_leads_360
           SET list_id = ?, linkedin_url = COALESCE(NULLIF(?, ''), linkedin_url),
               stage = 'lead_captured', sequence_status = 'in_progress', intent_score = 92,
               updated_at = ?, metadata_json = ?
           WHERE id = ? AND workspace_id = ?`
        ).run(linkedListId, profileUrl, now, JSON.stringify(mergedLeadMeta), leadId, wsId);
      } else {
        db.prepare(
          `INSERT INTO crm_leads_360 (
            id, workspace_id, list_id, full_name, linkedin_url, stage, sequence_status, intent_score, language, created_at, updated_at, metadata_json
          ) VALUES (?, ?, ?, ?, ?, 'lead_captured', 'in_progress', 92, ?, ?, ?, ?)`
        ).run(
          leadId,
          wsId,
          linkedListId,
          personName,
          profileUrl || null,
          ctx.locale,
          now,
          now,
          JSON.stringify(mergedLeadMeta)
        );
      }

      // 3. Recalcular leads_count en la lista y en la campaña
      const listCountRow = db
        .prepare("SELECT COUNT(*) as c FROM crm_leads_360 WHERE workspace_id = ? AND list_id = ?")
        .get(wsId, linkedListId) as { c: number } | undefined;
      const newCount = Number(listCountRow?.c || 1);

      db.prepare(
        "UPDATE crm_lead_lists SET leads_count = ?, assigned_campaign = ?, updated_at = ? WHERE id = ? AND workspace_id = ?"
      ).run(newCount, campaignName, now, linkedListId, wsId);

      const campRow = db
        .prepare("SELECT metadata_json FROM linear_campaigns WHERE id = ? AND workspace_id = ?")
        .get(campaignId, wsId) as { metadata_json?: string } | undefined;
      let campMeta: Record<string, any> = {};
      if (campRow?.metadata_json) {
        try {
          campMeta = JSON.parse(campRow.metadata_json);
        } catch {}
      }
      campMeta.leadsCount = newCount;
      campMeta.linkedListId = linkedListId;
      campMeta.linkedListName = linkedListName;
      db.prepare(
        "UPDATE linear_campaigns SET metadata_json = ?, status = 'active', updated_at = ? WHERE id = ? AND workspace_id = ?"
      ).run(JSON.stringify(campMeta), now, campaignId, wsId);

      // Si es Modo Express y YA son 1er grado, preparar también tarjeta de DM inmediato para envío en 1 toque
      const immediateApproval: ApprovalActionPayload | undefined =
        sequenceType === "express" && isFirstDegree && dm1Text
          ? {
              type: "message",
              preview: dm1Text,
              targetName: personName,
              targetHeadline: headline || undefined,
              targetProviderId: providerId || undefined,
              targetProfileUrl: profileUrl || undefined,
              networkDistance: "FIRST_DEGREE",
            }
          : undefined;

      return {
        result: {
          ok: true,
          sequenceType,
          isFirstDegree,
          lead: { id: leadId, name: personName, headline, company },
          campaign: {
            id: campaignId,
            name: campaignName,
            createdNew: createdNewCampaign,
            status: "active",
            leadsCount: newCount,
          },
          list: { id: linkedListId, name: linkedListName, leadsCount: newCount },
          note: immediateApproval
            ? "Prospecto guardado en CRM y lista. Como ya es 1er grado, se mostró tarjeta de DM inmediato lista para enviar en 1 toque."
            : sequenceType === "express"
              ? "Prospecto guardado en CRM y lista e inscrito en Secuencia Express (Seguir+Conectar inmediato -> DM automático apenas acepte, sin días de calentamiento)."
              : "Prospecto guardado en CRM Leads 360°, agregado a la lista e inscrito en la campaña activa (secuencia de 6 pasos con Stop on Reply).",
        },
        cards: immediateApproval ? [{ type: "approval", data: { approval: immediateApproval } }] : undefined,
        emotion: "excited",
      };
    }

    case "update_sdr_config": {
      const existing = readSdrStateKey<Partial<SdrAgentConfig>>(wsId, "config", {});
      const next: SdrAgentConfig = {
        ...DEFAULT_SDR_CONFIG,
        ...existing,
      };

      if (
        args.conversionGoalType === "send_landing_demo" ||
        args.conversionGoalType === "schedule_meeting" ||
        args.conversionGoalType === "custom_link"
      ) {
        next.conversionGoalType = args.conversionGoalType;
      }
      if (typeof args.targetUrl === "string" && args.targetUrl.trim()) {
        next.targetUrl = args.targetUrl.trim();
      }
      if (typeof args.bookingLink === "string" && args.bookingLink.trim()) {
        next.bookingLink = args.bookingLink.trim();
      }
      if (typeof args.targetUrlTitle === "string" && args.targetUrlTitle.trim()) {
        next.targetUrlTitle = args.targetUrlTitle.trim();
      }
      if (typeof args.ctaPitchText === "string" && args.ctaPitchText.trim()) {
        next.ctaPitchText = args.ctaPitchText.trim();
      }
      if (typeof args.confidenceThreshold === "number" && Number.isFinite(args.confidenceThreshold)) {
        next.confidenceThreshold = Math.max(0.5, Math.min(0.99, args.confidenceThreshold));
      }
      if (typeof args.maxAutoTurns === "number" && Number.isFinite(args.maxAutoTurns)) {
        next.maxAutoTurns = Math.max(1, Math.min(10, Math.round(args.maxAutoTurns)));
      }
      if (typeof args.handoffEmail === "string" && args.handoffEmail.includes("@")) {
        next.handoffEmail = args.handoffEmail.trim();
      }
      if (typeof args.companyContext === "string" && args.companyContext.trim()) {
        next.companyContext = args.companyContext.trim();
      }
      if (typeof args.customInstructions === "string" && args.customInstructions.trim()) {
        next.customInstructions = args.customInstructions.trim();
      }

      writeSdrStateKey(wsId, "config", next);
      return {
        result: {
          ok: true,
          config: {
            mode: next.mode,
            conversionGoalType: next.conversionGoalType,
            targetUrl: next.targetUrl,
            bookingLink: next.bookingLink,
            confidenceThreshold: next.confidenceThreshold,
            maxAutoTurns: next.maxAutoTurns,
            handoffEmail: next.handoffEmail,
          },
        },
        emotion: "happy",
      };
    }

    case "delete_knowledge_document": {
      const q = String(args.docIdOrTitle || "").trim().toLowerCase();
      if (!q) return { result: { ok: false, error: "Indica el ID o título del documento a eliminar." } };
      const docs = readSdrStateKey<KnowledgeSource[]>(wsId, "knowledge", []);
      const safeDocs = Array.isArray(docs) ? docs : [];
      const target = safeDocs.find(
        (d) =>
          String(d.id || "").toLowerCase() === q ||
          String(d.title || "").toLowerCase().includes(q)
      );
      if (!target) {
        return {
          result: {
            ok: false,
            error: `No encontré ningún documento en tu Base de Conocimiento que coincida con "${args.docIdOrTitle}".`,
          },
        };
      }
      const updated = safeDocs.filter((d) => d.id !== target.id);
      writeSdrStateKey(wsId, "knowledge", updated);
      return {
        result: {
          ok: true,
          deleted: { id: target.id, title: target.title, category: target.category },
          remainingCount: updated.length,
        },
        emotion: "talking",
      };
    }

    case "audit_my_linkedin_profile": {
      const active = await resolveActiveLinkedInAccount(wsId);
      const accountRow = active.accountId
        ? (db
            .prepare(
              "SELECT id, name, status, payload_json FROM linkedin_accounts_v2 WHERE workspace_id = ? ORDER BY updated_at DESC LIMIT 1"
            )
            .get(wsId) as { id: string; name: string; status: string; payload_json?: string } | undefined)
        : undefined;

      let accMeta: Record<string, unknown> = {};
      if (accountRow?.payload_json) {
        try {
          accMeta = JSON.parse(accountRow.payload_json);
        } catch {}
      }

      let liveProfile: Record<string, unknown> | null = null;
      const publicId =
        typeof accMeta.publicIdentifier === "string"
          ? accMeta.publicIdentifier
          : typeof accMeta.username === "string"
            ? accMeta.username
            : "";

      if (active.accountId && publicId && unipile.isConfigured() && !unipile.isSandboxMode()) {
        try {
          const prof = await unipile.resolveProfile(publicId, active.accountId);
          liveProfile = {
            name: [prof.first_name, prof.last_name].filter(Boolean).join(" ").trim() || active.accountName,
            headline: prof.headline || null,
            location: prof.location || null,
            summary: (prof as unknown as Record<string, unknown>).summary || null,
            followers: (prof as unknown as Record<string, unknown>).follower_count || null,
            connections: (prof as unknown as Record<string, unknown>).connections_count || null,
          };
        } catch {}
      }

      const recentPosts = db
        .prepare(
          "SELECT title, format, status, published_at, scheduled_at, content FROM viral_posts WHERE workspace_id = ? ORDER BY created_at DESC LIMIT 6"
        )
        .all(wsId) as Array<{
        title: string;
        format: string;
        status: string;
        published_at?: string;
        scheduled_at?: string;
        content: string;
      }>;

      return {
        result: {
          ok: true,
          accountConnected: Boolean(active.accountId),
          accountName: active.accountName,
          liveProfile: liveProfile || {
            name: active.accountName,
            headline: accMeta.headline || null,
            note: "Perfil extendido no disponible directamente vía API; usa estos datos + la Base de Conocimiento y últimas publicaciones para auditar.",
          },
          recentPosts: recentPosts.map((p) => ({
            title: p.title,
            format: p.format,
            status: p.status,
            preview: String(p.content || "").slice(0, 220),
          })),
        },
        emotion: "thinking",
      };
    }

    case "list_notifications": {
      const onlyUnread = Boolean(args.onlyUnread);
      const sql = onlyUnread
        ? "SELECT id, category, severity, title, message, action_url, is_read, created_at FROM workspace_notifications_v1 WHERE workspace_id = ? AND is_read = 0 ORDER BY created_at DESC LIMIT 15"
        : "SELECT id, category, severity, title, message, action_url, is_read, created_at FROM workspace_notifications_v1 WHERE workspace_id = ? ORDER BY created_at DESC LIMIT 15";

      const rows = db.prepare(sql).all(wsId) as Array<{
        id: string;
        category: string;
        severity: string;
        title: string;
        message: string;
        action_url?: string;
        is_read: number;
        created_at: string;
      }>;

      return {
        result: {
          count: rows.length,
          unreadCount: rows.filter((r) => !r.is_read).length,
          notifications: rows.map((r) => ({
            id: r.id,
            category: r.category,
            severity: r.severity,
            title: r.title,
            message: r.message,
            actionUrl: r.action_url,
            isRead: Boolean(r.is_read),
            createdAt: r.created_at,
          })),
        },
        emotion: "talking",
      };
    }

    default:
      return null;
  }
}

export function getExtendedToolLabel(toolName: string, locale: BotLocale): string | null {
  const entry = EXTENDED_TOOL_LABELS[toolName];
  if (!entry) return null;
  if (locale === "en") return entry.en;
  if (locale === "pt-BR") return entry.pt;
  return entry.es;
}
