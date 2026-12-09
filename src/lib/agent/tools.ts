import "server-only";
import {
  getApprovedKnowledgeContext,
  resolveActiveLinkedInAccount,
  searchLinkedInPeopleForVerification,
  toSdrScopedKey,
  type ApprovalActionPayload,
} from "@/lib/bot/agent-helpers";
import type { DashboardPresencePayload } from "@/lib/bot/dashboard-presence";
import type { BotLocale } from "@/lib/bot/i18n";
import { getSocialSellingDb } from "@/lib/persistence/db";
import { INITIAL_KNOWLEDGE_SOURCES } from "@/lib/sdr/knowledge-data";
import type { KnowledgeSource } from "@/lib/sdr/types";
import { unipile } from "@/lib/unipile/client";
import { getNicheViralPosts } from "@/lib/viral-posts/niche-search";
import {
  EXTENDED_GEMINI_DECLARATIONS,
  executeExtendedAgentTool,
  getExtendedToolLabel,
} from "./tools-extended";

export interface AgentCard {
  type:
    | "summary"
    | "campaigns"
    | "post"
    | "leads"
    | "accounts"
    | "profile_verify"
    | "approval"
    | "signals"
    | "inbox"
    | "pipeline"
    | "campaign_draft"
    | "sdr_drafts"
    | "carousel_draft";
  data: Record<string, unknown>;
}

export interface AgentToolContext {
  workspaceId: string;
  userId: string;
  locale: BotLocale;
  dashboardUserId?: string;
}

export interface AgentToolExecutionResult {
  result: Record<string, unknown>;
  cards?: AgentCard[];
  emotion?: "idle" | "talking" | "thinking" | "happy" | "excited";
}

/**
 * Etiqueta humana mostrada al usuario en el UI mientras se ejecuta una herramienta.
 */
export function getToolProgressLabel(toolName: string, locale: BotLocale): string {
  const map: Record<string, { es: string; en: string; pt: string }> = {
    get_platform_summary: {
      es: "Consultando métricas en vivo de tu plataforma...",
      en: "Checking your live platform metrics...",
      pt: "Consultando métricas ao vivo da sua plataforma...",
    },
    list_viral_posts: {
      es: "Revisando tus publicaciones y enlaces en LinkedIn...",
      en: "Checking your LinkedIn posts and links...",
      pt: "Revisando suas publicações e links no LinkedIn...",
    },
    search_viral_inspiration: {
      es: "Buscando posts virales con mayor tracción...",
      en: "Searching top-performing viral posts...",
      pt: "Buscando posts virais com maior tração...",
    },
    prepare_post_draft: {
      es: "Preparando tarjeta de borrador para tu aprobación...",
      en: "Preparing draft card for your approval...",
      pt: "Preparando cartão de rascunho para sua aprovação...",
    },
    list_campaigns: {
      es: "Revisando tus campañas de prospección...",
      en: "Checking your outreach campaigns...",
      pt: "Verificando suas campanhas de prospecção...",
    },
    toggle_campaign_status: {
      es: "Actualizando el estado de la campaña...",
      en: "Updating campaign status...",
      pt: "Atualizando o status da campanha...",
    },
    prepare_campaign_draft: {
      es: "Diseñando propuesta de campaña segura...",
      en: "Drafting safe outreach campaign...",
      pt: "Preparando proposta de campanha segura...",
    },
    list_signal_monitors: {
      es: "Consultando tus monitores de Signal Radar...",
      en: "Checking your Signal Radar monitors...",
      pt: "Consultando seus monitores do Signal Radar...",
    },
    toggle_signal_monitor: {
      es: "Actualizando monitor de Signal Radar...",
      en: "Updating Signal Radar monitor...",
      pt: "Atualizando monitor do Signal Radar...",
    },
    create_signal_monitor: {
      es: "Activando nuevo monitor en Signal Radar...",
      en: "Activating new Signal Radar monitor...",
      pt: "Ativando novo monitor no Signal Radar...",
    },
    search_crm_leads: {
      es: "Buscando prospectos en tu CRM Leads 360°...",
      en: "Searching prospects in your CRM Leads 360°...",
      pt: "Buscando prospects no seu CRM Leads 360°...",
    },
    get_pipeline_overview: {
      es: "Analizando tu Pipeline CRM...",
      en: "Analyzing your CRM Pipeline...",
      pt: "Analisando seu Pipeline CRM...",
    },
    move_lead_pipeline_stage: {
      es: "Actualizando etapa del lead en el Pipeline...",
      en: "Moving lead to new Pipeline stage...",
      pt: "Atualizando etapa do lead no Pipeline...",
    },
    get_inbox_overview: {
      es: "Revisando tu Smart Inbox y borradores SDR...",
      en: "Checking your Smart Inbox and SDR drafts...",
      pt: "Revisando seu Smart Inbox e rascunhos SDR...",
    },
    get_linkedin_accounts: {
      es: "Verificando estado de tus cuentas de LinkedIn...",
      en: "Checking your LinkedIn accounts status...",
      pt: "Verificando o status das suas contas do LinkedIn...",
    },
    get_knowledge_base: {
      es: "Consultando tu Base de Conocimiento...",
      en: "Reading your Knowledge Base...",
      pt: "Consultando sua Base de Conhecimento...",
    },
    save_knowledge_document: {
      es: "Guardando información en tu Base de Conocimiento...",
      en: "Saving information to your Knowledge Base...",
      pt: "Salvando informações na sua Base de Conhecimento...",
    },
    search_linkedin_person: {
      es: "Buscando perfil en LinkedIn para verificar identidad...",
      en: "Searching LinkedIn profile to verify identity...",
      pt: "Buscando perfil no LinkedIn para verificar identidade...",
    },
    get_dashboard_presence: {
      es: "Detectando en qué pantalla del Dashboard estás...",
      en: "Checking which Dashboard screen you are viewing...",
      pt: "Verificando em qual tela do Dashboard você está...",
    },
  };
  const entry = map[toolName];
  if (!entry) {
    const extLabel = getExtendedToolLabel(toolName, locale);
    if (extLabel) return extLabel;
    return locale === "en"
      ? "Working on your request..."
      : locale === "pt-BR"
        ? "Processando sua solicitação..."
        : "Ejecutando acción en tu plataforma...";
  }
  if (locale === "en") return entry.en;
  if (locale === "pt-BR") return entry.pt;
  return entry.es;
}

/**
 * Declaraciones oficiales de Function Calling para Google Gemini API.
 */
export const AGENT_GEMINI_TOOLS = [
  {
    function_declarations: [
      {
        name: "get_platform_summary",
        description:
          "Obtiene un resumen ejecutivo en tiempo real del workspace: cuentas LinkedIn activas, leads CRM, leads calificados, posts (borrador/programados/publicados), monitores Signal Radar, campañas activas y pacing diario.",
        parameters: { type: "OBJECT", properties: {} },
      },
      {
        name: "list_viral_posts",
        description:
          "Lista las publicaciones de LinkedIn registradas en el dashboard (publicadas, programadas y borradores) incluyendo títulos, fechas y URLs públicas reales.",
        parameters: {
          type: "OBJECT",
          properties: {
            status: {
              type: "STRING",
              description: "Opcional: filtrar por 'published', 'scheduled', 'draft' o 'all'.",
            },
            limit: {
              type: "NUMBER",
              description: "Número máximo de posts a devolver (default 10).",
            },
          },
        },
      },
      {
        name: "search_viral_inspiration",
        description:
          "Busca publicaciones virales de LinkedIn en un tema o nicho específico para analizar ganchos, estructura y modelar contenido de autoridad.",
        parameters: {
          type: "OBJECT",
          properties: {
            topic: {
              type: "STRING",
              description: "Tema, industria o palabras clave a buscar.",
            },
          },
          required: ["topic"],
        },
      },
      {
        name: "prepare_post_draft",
        description:
          "Crea una tarjeta interactiva de aprobación (Human-in-the-Loop) con un borrador completo de publicación de LinkedIn listo para que el usuario edite, agende o publique. Úsalo SIEMPRE que el usuario pida redactar, modelar, reescribir o agendar un post.",
        parameters: {
          type: "OBJECT",
          properties: {
            title: {
              type: "STRING",
              description: "Título corto y descriptivo del post (máx 55 caracteres).",
            },
            content: {
              type: "STRING",
              description:
                "Texto completo y listo para publicar en LinkedIn, con gancho fuerte de 2 líneas, espaciado escaneable y CTA claro.",
            },
            scheduledAt: {
              type: "STRING",
              description:
                "Fecha y hora ISO 8601 opcional si el usuario pidió agendarlo (ej. 2026-12-03T10:00:00Z).",
            },
          },
          required: ["title", "content"],
        },
      },
      {
        name: "list_campaigns",
        description:
          "Lista todas las campañas de secuencias lineales de prospección del workspace con su estado (active/paused), código y cantidad de leads.",
        parameters: { type: "OBJECT", properties: {} },
      },
      {
        name: "toggle_campaign_status",
        description: "Activa o pausa una campaña de prospección existente por su ID o nombre.",
        parameters: {
          type: "OBJECT",
          properties: {
            campaignIdOrName: {
              type: "STRING",
              description: "ID, código o nombre de la campaña.",
            },
            targetStatus: {
              type: "STRING",
              description: "Estado deseado: 'active' o 'paused'.",
            },
          },
          required: ["campaignIdOrName", "targetStatus"],
        },
      },
      {
        name: "prepare_campaign_draft",
        description:
          "Muestra una tarjeta interactiva para que el usuario revise, edite y confirme la creación de una campaña lineal completa de 6 pasos (Visitar perfil -> Like+Comentar -> Seguir+Conectar -> DM 1 Icebreaker -> DM 2 Follow-up -> DM 3 Propuesta de Valor) vinculada a una lista de leads.",
        parameters: {
          type: "OBJECT",
          properties: {
            name: {
              type: "STRING",
              description: "Nombre descriptivo de la campaña (ej. 'Evento Marketing B2B' o 'Express · Javier Velázquez').",
            },
            sequenceType: {
              type: "STRING",
              description:
                "'standard' (6 pasos: visita -> like+comentar -> conectar -> DM1 -> DM2 -> DM3) o 'express' (2 pasos inmediatos: Seguir+Conectar día 0 -> DM inmediato apenas acepte, ideal para contactos calientes o networking cara a cara).",
            },
            linkedListName: {
              type: "STRING",
              description: "Nombre de la lista de leads vinculada (si no existe, se crea automáticamente).",
            },
            icebreaker: {
              type: "STRING",
              description:
                "Plantilla de DM 1 (Icebreaker) humano y contextualizado (puede usar {{first_name}} y {{company}}).",
            },
            dm2: {
              type: "STRING",
              description: "Plantilla de DM 2 (Follow-up consultivo / propuesta de valor).",
            },
            dm3: {
              type: "STRING",
              description: "Plantilla de DM 3 (Cierre suave / invitación a reunión con Stop on Reply).",
            },
            connectNote: {
              type: "STRING",
              description: "Nota corta opcional de solicitud de conexión.",
            },
          },
          required: ["name", "icebreaker"],
        },
      },
      {
        name: "list_signal_monitors",
        description:
          "Lista los monitores configurados en Signal Radar (Niveles 1 a 4), su estado y leads captados.",
        parameters: { type: "OBJECT", properties: {} },
      },
      {
        name: "toggle_signal_monitor",
        description: "Activa o pausa un monitor existente de Signal Radar por su ID o título.",
        parameters: {
          type: "OBJECT",
          properties: {
            signalIdOrTitle: {
              type: "STRING",
              description: "ID o título del monitor de señal.",
            },
            targetStatus: {
              type: "STRING",
              description: "Estado deseado: 'active' o 'paused'.",
            },
          },
          required: ["signalIdOrTitle", "targetStatus"],
        },
      },
      {
        name: "create_signal_monitor",
        description:
          "Crea y activa un nuevo monitor en Signal Radar para capturar prospectos con intención de compra.",
        parameters: {
          type: "OBJECT",
          properties: {
            title: {
              type: "STRING",
              description: "Título o palabra clave principal del monitor.",
            },
            level: {
              type: "STRING",
              description:
                "Nivel del radar: 'level_1' (Mis Posts), 'level_2' (Competidores), 'level_3' (Radar Global keywords) o 'level_4' (Grupos). Por defecto 'level_3'.",
            },
          },
          required: ["title"],
        },
      },
      {
        name: "search_crm_leads",
        description:
          "Busca y lista prospectos en el CRM Leads 360° filtrando opcionalmente por texto (nombre, cargo, empresa), etapa o puntaje mínimo de intención.",
        parameters: {
          type: "OBJECT",
          properties: {
            query: {
              type: "STRING",
              description: "Texto opcional para filtrar por nombre, titular o empresa.",
            },
            stage: {
              type: "STRING",
              description: "Etapa opcional del pipeline.",
            },
            minScore: {
              type: "NUMBER",
              description: "Puntaje mínimo de intención (0-100).",
            },
            limit: {
              type: "NUMBER",
              description: "Máximo de resultados (default 12).",
            },
          },
        },
      },
      {
        name: "get_pipeline_overview",
        description:
          "Obtiene el estado del Pipeline CRM Kanban: distribución de leads por etapa y las oportunidades con mayor intent_score.",
        parameters: { type: "OBJECT", properties: {} },
      },
      {
        name: "move_lead_pipeline_stage",
        description:
          "Mueve un prospecto específico a una nueva etapa del Pipeline CRM (ej: 'lead_captured', 'connected', 'engaged', 'qualified', 'meeting_booked', 'proposal', 'won', 'lost').",
        parameters: {
          type: "OBJECT",
          properties: {
            leadIdOrName: {
              type: "STRING",
              description: "ID o nombre completo/parcial del lead.",
            },
            newStage: {
              type: "STRING",
              description: "Nueva etapa de destino.",
            },
          },
          required: ["leadIdOrName", "newStage"],
        },
      },
      {
        name: "get_inbox_overview",
        description:
          "Consulta el Smart Inbox Unificado: total de conversaciones, mensajes sin leer, últimos chats y cantidad de borradores del SDR IA pendientes de aprobación.",
        parameters: { type: "OBJECT", properties: {} },
      },
      {
        name: "get_linkedin_accounts",
        description:
          "Consulta en tiempo real todas las cuentas de LinkedIn conectadas al workspace y su estado de salud (OK/CONNECTED/ERROR).",
        parameters: { type: "OBJECT", properties: {} },
      },
      {
        name: "get_knowledge_base",
        description:
          "Lee los documentos actuales de la Base de Conocimiento (RAG) del negocio: perfil de empresa, productos, precios, objeciones y link de agenda.",
        parameters: { type: "OBJECT", properties: {} },
      },
      {
        name: "save_knowledge_document",
        description:
          "Guarda o actualiza información oficial de la empresa del usuario en la Base de Conocimiento (RAG) aprobada (nombre de empresa, servicios, propuesta de valor, ICP, precios, objeciones o link de agenda).",
        parameters: {
          type: "OBJECT",
          properties: {
            title: {
              type: "STRING",
              description: "Título claro del documento (ej. 'Perfil Oficial de la Empresa: Acme').",
            },
            category: {
              type: "STRING",
              description:
                "Categoría: 'company', 'product', 'pricing', 'objections', 'case_study' o 'booking'.",
            },
            content: {
              type: "STRING",
              description: "Contenido detallado y estructurado a guardar.",
            },
          },
          required: ["title", "category", "content"],
        },
      },
      {
        name: "search_linkedin_person",
        description:
          "Busca a UNA persona específica por nombre/empresa o URL de LinkedIn vía Unipile y genera una tarjeta de verificación visual con su foto y grado de conexión para que el usuario confirme identidad antes de enviar mensaje, conexión o comentar su post.",
        parameters: {
          type: "OBJECT",
          properties: {
            personQuery: {
              type: "STRING",
              description: "Nombre completo + empresa o URL de LinkedIn de la persona.",
            },
            intendedAction: {
              type: "STRING",
              description: "Acción prevista: 'campaign', 'message', 'connection', 'comment', 'proposal' o 'auto'. Usa 'campaign' cuando el usuario quiera agregar a la persona a una campaña o secuencia.",
            },
            userContext: {
              type: "STRING",
              description: "Contexto o motivo por el cual el usuario quiere contactar/comentar.",
            },
          },
          required: ["personQuery"],
        },
      },
      {
        name: "get_dashboard_presence",
        description:
          "Consulta en qué página o módulo del Dashboard web está posicionado el usuario actualmente.",
        parameters: { type: "OBJECT", properties: {} },
      },
      ...EXTENDED_GEMINI_DECLARATIONS,
    ],
  },
];

function wsFilter(tableAlias = ""): { clause: string; params: (ws: string) => unknown[] } {
  const col = tableAlias ? `${tableAlias}.workspace_id` : "workspace_id";
  return {
    clause: `${col} = ?`,
    params: (ws: string) => [ws],
  };
}

function getPlatformSummaryScoped(workspaceId: string) {
  const db = getSocialSellingDb();
  const ws = wsFilter();
  const count = (table: string, extraWhere = "") => {
    try {
      const where = extraWhere ? `${ws.clause} AND (${extraWhere})` : ws.clause;
      const r = db
        .prepare(`SELECT COUNT(*) as c FROM ${table} WHERE ${where}`)
        .get(...ws.params(workspaceId)) as { c: number } | undefined;
      return Number(r?.c || 0);
    } catch {
      return 0;
    }
  };

  const totalLeads = count("crm_leads_360");
  const qualifiedLeads = count("crm_leads_360", "intent_score >= 80");
  const viralPostsDraft = count("viral_posts", "status = 'draft'");
  const viralPostsScheduled = count("viral_posts", "status = 'scheduled'");
  const viralPostsPublished = count("viral_posts", "status = 'published'");
  const activeMonitors = count("signal_monitors", "status = 'active'");
  const totalMonitors = count("signal_monitors");
  const activeCampaigns = count("linear_campaigns", "status = 'active'");
  const totalCampaigns = count("linear_campaigns");

  let accountsCount = 0;
  let activeAccounts = 0;
  try {
    const accs = db
      .prepare(`SELECT status FROM linkedin_accounts_v2 WHERE ${ws.clause}`)
      .all(...ws.params(workspaceId)) as Array<{ status: string }>;
    accountsCount = accs.length;
    activeAccounts = accs.filter((a) =>
      ["OK", "CONNECTED", "active", "ACTIVE", "RUNNING"].includes(String(a.status || ""))
    ).length;
  } catch {
    accountsCount = count("linkedin_accounts");
    activeAccounts = count("linkedin_accounts", "status = 'OK' OR status = 'CONNECTED'");
  }

  const today = new Date().toISOString().split("T")[0];
  let todayDms = 0;
  let todayInvites = 0;
  try {
    const pacing = db
      .prepare(
        `SELECT SUM(dms_sent) as d, SUM(invitations_sent) as i FROM campaign_daily_pacing_v2 WHERE action_date = ?`
      )
      .get(today) as { d?: number; i?: number } | undefined;
    todayDms = Number(pacing?.d || 0);
    todayInvites = Number(pacing?.i || 0);
  } catch {}

  return {
    accounts: { total: accountsCount, active: activeAccounts },
    leads: { total: totalLeads, qualified: qualifiedLeads },
    posts: { draft: viralPostsDraft, scheduled: viralPostsScheduled, published: viralPostsPublished },
    signals: { active: activeMonitors, total: totalMonitors },
    campaigns: { active: activeCampaigns, total: totalCampaigns },
    pacingToday: { dms: todayDms, invites: todayInvites },
  };
}

function getCampaignsScoped(workspaceId: string) {
  const db = getSocialSellingDb();
  const ws = wsFilter();
  try {
    const rows = db
      .prepare(`SELECT * FROM linear_campaigns WHERE ${ws.clause} ORDER BY updated_at DESC LIMIT 15`)
      .all(...ws.params(workspaceId)) as Array<{
      id: string;
      name: string;
      code: string;
      status: string;
      metadata_json?: string;
    }>;
    return rows.map((r) => {
      let meta: Record<string, unknown> = {};
      try {
        meta = r.metadata_json ? JSON.parse(r.metadata_json) : {};
      } catch {}
      return {
        id: r.id,
        name: String(meta.name || r.name),
        code: String(meta.code || r.code),
        status: String(meta.status || r.status || "active"),
        leadsCount: Number(meta.leadsCount || 0),
      };
    });
  } catch {
    return [];
  }
}

function getSignalsScoped(workspaceId: string) {
  const db = getSocialSellingDb();
  const ws = wsFilter();
  try {
    const rows = db
      .prepare(
        `SELECT id, level, title, status, leads_count, updated_at FROM signal_monitors WHERE ${ws.clause} ORDER BY updated_at DESC LIMIT 15`
      )
      .all(...ws.params(workspaceId)) as Array<{
      id: string;
      level: string;
      title: string;
      status: string;
      leads_count: number;
    }>;
    return rows.map((r) => ({
      id: r.id,
      level: r.level,
      title: r.title,
      status: r.status || "active",
      leadsCount: Number(r.leads_count || 0),
    }));
  } catch {
    return [];
  }
}

export function getDashboardPresenceSnapshot(userId?: string): {
  presence: DashboardPresencePayload | null;
  ageSeconds: number | null;
  ageLabel: string;
} {
  try {
    const db = getSocialSellingDb();
    const readByKey = (key: string): DashboardPresencePayload | null => {
      const row = db
        .prepare("SELECT payload_json FROM workspace_settings_v2 WHERE key = ?")
        .get(key) as { payload_json?: string } | undefined;
      if (!row?.payload_json) return null;
      const parsed = JSON.parse(row.payload_json) as DashboardPresencePayload;
      return parsed?.pathname ? parsed : null;
    };
    const presence = (userId ? readByKey(`presence:${userId}`) : null) || readByKey("presence:latest");
    if (!presence) return { presence: null, ageSeconds: null, ageLabel: "" };
    const updatedMs = new Date(presence.updatedAt).getTime();
    const ageSeconds = Number.isNaN(updatedMs)
      ? null
      : Math.max(0, Math.floor((Date.now() - updatedMs) / 1000));
    const ageLabel =
      ageSeconds === null
        ? ""
        : ageSeconds < 60
          ? `${ageSeconds}s`
          : ageSeconds < 3600
            ? `${Math.floor(ageSeconds / 60)} min`
            : `${Math.floor(ageSeconds / 3600)} h`;
    return { presence, ageSeconds, ageLabel };
  } catch {
    return { presence: null, ageSeconds: null, ageLabel: "" };
  }
}

export async function executeAgentTool(
  name: string,
  args: Record<string, unknown>,
  ctx: AgentToolContext
): Promise<AgentToolExecutionResult> {
  const db = getSocialSellingDb();
  const ws = wsFilter();

  switch (name) {
    case "get_platform_summary": {
      const snap = getPlatformSummaryScoped(ctx.workspaceId);
      return {
        result: snap,
        cards: [{ type: "summary", data: snap }],
        emotion: "talking",
      };
    }

    case "list_viral_posts": {
      const status = typeof args.status === "string" ? args.status.toLowerCase() : "all";
      const limit = Math.min(20, Math.max(1, Number(args.limit || 10)));
      const whereStatus =
        status === "published" || status === "scheduled" || status === "draft"
          ? ` AND status = '${status}'`
          : "";
      const rows = db
        .prepare(
          `SELECT * FROM viral_posts WHERE ${ws.clause}${whereStatus} ORDER BY COALESCE(published_at, scheduled_at, created_at) DESC LIMIT ?`
        )
        .all(...ws.params(ctx.workspaceId), limit) as Array<Record<string, any>>;

      const posts = rows.map((r) => {
        let meta: Record<string, unknown> = {};
        try {
          meta = r.metadata_json ? JSON.parse(String(r.metadata_json)) : {};
        } catch {}
        const linkedinPostId = r.linkedin_post_id ? String(r.linkedin_post_id) : undefined;
        let postUrl =
          (typeof r.post_url === "string" && r.post_url.startsWith("http") ? r.post_url : "") ||
          (typeof meta.postUrl === "string" && meta.postUrl.startsWith("http")
            ? String(meta.postUrl)
            : "");
        if (
          !postUrl &&
          linkedinPostId &&
          !linkedinPostId.startsWith("up_post_") &&
          !linkedinPostId.startsWith("post_sim_")
        ) {
          if (linkedinPostId.startsWith("urn:li:")) {
            postUrl = `https://www.linkedin.com/feed/update/${linkedinPostId}/`;
          } else if (/^\d+$/.test(linkedinPostId)) {
            postUrl = `https://www.linkedin.com/feed/update/urn:li:activity:${linkedinPostId}/`;
          }
        }
        return {
          id: String(r.id),
          title: String(r.title || "LinkedIn Post"),
          content: String(r.content || ""),
          format: String(r.format || "text"),
          status: String(r.status || "draft"),
          scheduledAt: r.scheduled_at ? String(r.scheduled_at) : undefined,
          publishedAt: r.published_at ? String(r.published_at) : undefined,
          createdAt: r.created_at ? String(r.created_at) : undefined,
          linkedinPostId,
          postUrl: postUrl || undefined,
        };
      });

      return {
        result: {
          total: posts.length,
          published: posts.filter((p) => p.status === "published").length,
          scheduled: posts.filter((p) => p.status === "scheduled").length,
          draft: posts.filter((p) => p.status === "draft").length,
          posts: posts.map((p) => ({
            id: p.id,
            title: p.title,
            status: p.status,
            scheduledAt: p.scheduledAt,
            publishedAt: p.publishedAt,
            postUrl: p.postUrl,
            snippet: p.content.slice(0, 180),
          })),
        },
        cards: posts.slice(0, 4).map((p) => ({ type: "post" as const, data: p })),
        emotion: "talking",
      };
    }

    case "search_viral_inspiration": {
      const topic = String(args.topic || "Social Selling B2B").trim();
      const { accountId } = await resolveActiveLinkedInAccount();
      let items: Array<{ text: string; likes: number; comments: number }> = [];

      if (accountId && unipile.isConfigured() && !unipile.isSandboxMode()) {
        try {
          const res = await unipile.searchLinkedIn({
            account_id: accountId,
            category: "posts",
            keywords: topic.slice(0, 60),
            limit: 10,
          });
          items = ((res.items || []) as Array<Record<string, any>>)
            .filter((p) => typeof p.text === "string" && p.text.trim().length > 40)
            .map((p) => ({
              text: String(p.text).slice(0, 500),
              likes: Number(p.reaction_counter || 0),
              comments: Number(p.comment_counter || 0),
            }))
            .sort((a, b) => b.likes + b.comments * 3 - (a.likes + a.comments * 3))
            .slice(0, 5);
        } catch {}
      }

      if (items.length === 0) {
        items = getNicheViralPosts(topic, "latam_us", "ALL")
          .slice(0, 5)
          .map((p) => ({
            text: p.fullContent.slice(0, 500),
            likes: p.likes,
            comments: p.comments,
          }));
      }

      return {
        result: { topic, count: items.length, topPosts: items },
        emotion: "thinking",
      };
    }

    case "prepare_post_draft": {
      const title = String(args.title || "Post de LinkedIn").trim().slice(0, 65);
      const content = String(args.content || "").trim();
      const scheduledAt =
        typeof args.scheduledAt === "string" && args.scheduledAt.trim()
          ? args.scheduledAt.trim()
          : undefined;
      const approval: ApprovalActionPayload = {
        type: "post",
        title,
        preview: content,
        scheduledAt,
      };
      return {
        result: {
          status: "awaiting_human_approval",
          title,
          scheduledAt: scheduledAt || null,
          note: "Tarjeta de aprobación mostrada en pantalla. El post NO se ha publicado todavía; el usuario puede editarlo, agendarlo o pulsar Publicar ahora (o decir 'publícalo').",
        },
        cards: [{ type: "approval", data: { approval } }],
        emotion: "excited",
      };
    }

    case "list_campaigns": {
      const campaigns = getCampaignsScoped(ctx.workspaceId);
      return {
        result: {
          total: campaigns.length,
          active: campaigns.filter((c) => c.status === "active").length,
          campaigns,
        },
        cards: campaigns.length > 0 ? [{ type: "campaigns", data: { campaigns } }] : [],
        emotion: "talking",
      };
    }

    case "toggle_campaign_status": {
      const query = String(args.campaignIdOrName || "").trim().toLowerCase();
      const targetStatus = args.targetStatus === "paused" ? "paused" : "active";
      const all = getCampaignsScoped(ctx.workspaceId);
      const match = all.find(
        (c) =>
          c.id.toLowerCase() === query ||
          c.code.toLowerCase() === query ||
          c.name.toLowerCase().includes(query)
      );
      if (!match) {
        return { result: { ok: false, error: `No se encontró ninguna campaña que coincida con "${args.campaignIdOrName}".`, available: all } };
      }
      const row = db
        .prepare("SELECT metadata_json FROM linear_campaigns WHERE id = ?")
        .get(match.id) as { metadata_json?: string } | undefined;
      let meta: Record<string, unknown> = {};
      try {
        if (row?.metadata_json) meta = JSON.parse(row.metadata_json);
      } catch {}
      meta.status = targetStatus;
      db.prepare(
        "UPDATE linear_campaigns SET status = ?, updated_at = ?, metadata_json = ? WHERE id = ? AND workspace_id = ?"
      ).run(targetStatus, new Date().toISOString(), JSON.stringify(meta), match.id, ctx.workspaceId);
      const updated = getCampaignsScoped(ctx.workspaceId);
      return {
        result: { ok: true, campaign: { ...match, status: targetStatus } },
        cards: [{ type: "campaigns", data: { campaigns: updated } }],
        emotion: "happy",
      };
    }

    case "prepare_campaign_draft": {
      const name = String(args.name || "Campaña de Prospección Segura").trim();
      const sequenceType = args.sequenceType === "express" ? "express" : "standard";
      const linkedListName = String(args.linkedListName || name).trim();
      const icebreaker = String(args.icebreaker || "").trim();
      const dm2 = String(args.dm2 || "").trim();
      const dm3 = String(args.dm3 || "").trim();
      const connectNote = String(args.connectNote || "").trim();
      return {
        result: {
          status: "awaiting_confirmation",
          name,
          sequenceType,
          linkedListName,
          icebreaker,
          dm2,
          dm3,
          note:
            sequenceType === "express"
              ? "Tarjeta de campaña Express (2 pasos inmediatos: Seguir+Conectar día 0 -> DM inmediato al aceptar + lista vinculada) mostrada al usuario."
              : "Tarjeta de borrador de campaña completa (6 pasos: Visita -> Like+Comentar -> Seguir+Conectar -> DM1 -> DM2 -> DM3 + lista vinculada) mostrada al usuario para confirmar y activar.",
        },
        cards: [
          {
            type: "campaign_draft",
            data: { name, sequenceType, linkedListName, icebreaker, dm2, dm3, connectNote },
          },
        ],
        emotion: "excited",
      };
    }

    case "list_signal_monitors": {
      const signals = getSignalsScoped(ctx.workspaceId);
      return {
        result: {
          total: signals.length,
          active: signals.filter((s) => s.status === "active").length,
          signals,
        },
        cards: [{ type: "signals", data: { signals } }],
        emotion: "talking",
      };
    }

    case "toggle_signal_monitor": {
      const query = String(args.signalIdOrTitle || "").trim().toLowerCase();
      const targetStatus = args.targetStatus === "paused" ? "paused" : "active";
      const all = getSignalsScoped(ctx.workspaceId);
      const match = all.find(
        (s) => s.id.toLowerCase() === query || s.title.toLowerCase().includes(query)
      );
      if (!match) {
        return { result: { ok: false, error: `No se encontró monitor "${args.signalIdOrTitle}".`, available: all } };
      }
      db.prepare("UPDATE signal_monitors SET status = ?, updated_at = ? WHERE id = ? AND workspace_id = ?").run(
        targetStatus,
        new Date().toISOString(),
        match.id,
        ctx.workspaceId
      );
      const updated = getSignalsScoped(ctx.workspaceId);
      return {
        result: { ok: true, monitor: { ...match, status: targetStatus } },
        cards: [{ type: "signals", data: { signals: updated } }],
        emotion: "happy",
      };
    }

    case "create_signal_monitor": {
      const title = String(args.title || "").trim();
      const level = ["level_1", "level_2", "level_3", "level_4"].includes(String(args.level))
        ? String(args.level)
        : "level_3";
      const id = `sig-bot-${Date.now()}`;
      const now = new Date().toISOString();
      db.prepare(
        `INSERT INTO signal_monitors (id, workspace_id, level, title, status, leads_count, created_at, updated_at, metadata_json)
         VALUES (?, ?, ?, ?, 'active', 0, ?, ?, ?)`
      ).run(id, ctx.workspaceId, level, title, now, now, JSON.stringify({ source: "inhub_agent" }));
      const signals = getSignalsScoped(ctx.workspaceId);
      return {
        result: { ok: true, created: { id, level, title, status: "active" } },
        cards: [{ type: "signals", data: { signals } }],
        emotion: "excited",
      };
    }

    case "search_crm_leads": {
      const q = typeof args.query === "string" ? args.query.trim().toLowerCase() : "";
      const stage = typeof args.stage === "string" ? args.stage.trim().toLowerCase() : "";
      const minScore = Number(args.minScore || 0);
      const limit = Math.min(20, Math.max(1, Number(args.limit || 12)));

      const rows = db
        .prepare(
          `SELECT * FROM crm_leads_360 WHERE ${ws.clause} ORDER BY intent_score DESC, created_at DESC LIMIT 100`
        )
        .all(...ws.params(ctx.workspaceId)) as Array<{
        id: string;
        full_name: string;
        stage: string;
        intent_score: number;
        linkedin_url?: string;
        metadata_json?: string;
      }>;

      const leads = rows
        .map((r) => {
          let meta: Record<string, unknown> = {};
          try {
            meta = r.metadata_json ? JSON.parse(r.metadata_json) : {};
          } catch {}
          return {
            id: r.id,
            name: r.full_name,
            headline: String(meta.headline || meta.title || "B2B Decision Maker"),
            company: meta.company ? String(meta.company) : undefined,
            stage: r.stage,
            score: Number(r.intent_score || 0),
            profileUrl: r.linkedin_url || "#",
          };
        })
        .filter((l) => {
          if (minScore > 0 && l.score < minScore) return false;
          if (stage && l.stage.toLowerCase() !== stage) return false;
          if (q) {
            const hay = `${l.name} ${l.headline} ${l.company || ""} ${l.stage}`.toLowerCase();
            if (!hay.includes(q)) return false;
          }
          return true;
        })
        .slice(0, limit);

      return {
        result: { count: leads.length, leads },
        cards: leads.length > 0 ? [{ type: "leads", data: { leads } }] : [],
        emotion: "talking",
      };
    }

    case "get_pipeline_overview": {
      const stageRows = db
        .prepare(
          `SELECT stage, COUNT(*) as count FROM crm_leads_360 WHERE ${ws.clause} GROUP BY stage ORDER BY count DESC`
        )
        .all(...ws.params(ctx.workspaceId)) as Array<{ stage: string; count: number }>;
      const topRows = db
        .prepare(
          `SELECT id, full_name, stage, intent_score, metadata_json FROM crm_leads_360 WHERE ${ws.clause} ORDER BY intent_score DESC, created_at DESC LIMIT 6`
        )
        .all(...ws.params(ctx.workspaceId)) as Array<{
        id: string;
        full_name: string;
        stage: string;
        intent_score: number;
        metadata_json?: string;
      }>;

      const total = stageRows.reduce((acc, s) => acc + Number(s.count || 0), 0);
      const stages = stageRows.map((s) => ({
        stage: s.stage || "lead_captured",
        count: Number(s.count || 0),
      }));
      const topLeads = topRows.map((r) => {
        let meta: Record<string, unknown> = {};
        try {
          meta = r.metadata_json ? JSON.parse(r.metadata_json) : {};
        } catch {}
        return {
          id: r.id,
          name: r.full_name,
          headline: String(meta.headline || meta.title || "B2B Prospect"),
          stage: r.stage,
          score: Number(r.intent_score || 0),
        };
      });
      const pipeline = { total, stages, topLeads };
      return {
        result: pipeline,
        cards: [{ type: "pipeline", data: pipeline }],
        emotion: "talking",
      };
    }

    case "move_lead_pipeline_stage": {
      const q = String(args.leadIdOrName || "").trim().toLowerCase();
      const newStage = String(args.newStage || "").trim();
      if (!q || !newStage) {
        return { result: { ok: false, error: "Falta indicar el lead y la etapa de destino." } };
      }
      const rows = db
        .prepare(`SELECT id, full_name, stage FROM crm_leads_360 WHERE ${ws.clause} LIMIT 200`)
        .all(...ws.params(ctx.workspaceId)) as Array<{ id: string; full_name: string; stage: string }>;
      const match = rows.find(
        (r) => r.id.toLowerCase() === q || r.full_name.toLowerCase().includes(q)
      );
      if (!match) {
        return { result: { ok: false, error: `No encontré ningún lead que coincida con "${args.leadIdOrName}".` } };
      }
      db.prepare("UPDATE crm_leads_360 SET stage = ? WHERE id = ? AND workspace_id = ?").run(
        newStage,
        match.id,
        ctx.workspaceId
      );
      return {
        result: {
          ok: true,
          lead: { id: match.id, name: match.full_name, previousStage: match.stage, newStage },
        },
        emotion: "happy",
      };
    }

    case "get_inbox_overview": {
      try {
        const rows = db
          .prepare(
            `SELECT id, lead_name, crm_stage_id, unread, updated_at, metadata_json FROM inbox_conversations_v2 WHERE ${ws.clause} ORDER BY updated_at DESC LIMIT 8`
          )
          .all(...ws.params(ctx.workspaceId)) as Array<{
          id: string;
          lead_name: string;
          crm_stage_id?: string;
          unread: number;
          updated_at: string;
          metadata_json?: string;
        }>;
        const totalRow = db
          .prepare(`SELECT COUNT(*) as c FROM inbox_conversations_v2 WHERE ${ws.clause}`)
          .get(...ws.params(ctx.workspaceId)) as { c: number } | undefined;
        const unreadRow = db
          .prepare(`SELECT COUNT(*) as c FROM inbox_conversations_v2 WHERE ${ws.clause} AND unread > 0`)
          .get(...ws.params(ctx.workspaceId)) as { c: number } | undefined;

        let pendingSdrDrafts = 0;
        try {
          const pendingKey = toSdrScopedKey(ctx.workspaceId, "pending");
          const pendingRow = db
            .prepare("SELECT payload_json FROM sdr_state_v2 WHERE key = ? AND workspace_id = ?")
            .get(pendingKey, ctx.workspaceId) as { payload_json: string } | undefined;
          if (pendingRow?.payload_json) {
            const list = JSON.parse(pendingRow.payload_json);
            if (Array.isArray(list)) {
              pendingSdrDrafts = list.filter((i) => i?.status === "pending").length;
            }
          }
        } catch {}

        const conversations = rows.map((r) => {
          let meta: Record<string, unknown> = {};
          try {
            meta = r.metadata_json ? JSON.parse(r.metadata_json) : {};
          } catch {}
          return {
            id: r.id,
            leadName: r.lead_name,
            stage: r.crm_stage_id || String(meta.stage || "engaged"),
            unread: Number(r.unread || 0),
            lastMessage: String(meta.lastMessage || meta.last_message || meta.snippet || ""),
            updatedAt: r.updated_at,
          };
        });
        const inbox = {
          total: Number(totalRow?.c || 0),
          unreadCount: Number(unreadRow?.c || 0),
          pendingSdrDrafts,
          conversations,
        };
        return {
          result: inbox,
          cards: [{ type: "inbox", data: inbox }],
          emotion: "talking",
        };
      } catch {
        return { result: { total: 0, unreadCount: 0, pendingSdrDrafts: 0, conversations: [] } };
      }
    }

    case "get_linkedin_accounts": {
      const snap = getPlatformSummaryScoped(ctx.workspaceId);
      const active = await resolveActiveLinkedInAccount(ctx.workspaceId);
      return {
        result: {
          activeAccount: active.accountId ? { id: active.accountId, name: active.accountName } : null,
          summary: snap.accounts,
        },
        cards: [{ type: "accounts", data: snap.accounts }],
        emotion: active.accountId ? "talking" : "thinking",
      };
    }

    case "get_knowledge_base": {
      const kb = getApprovedKnowledgeContext(ctx.workspaceId);
      return {
        result: {
          hasCustomKnowledge: kb.hasCustomKnowledge,
          companyName: kb.companyName,
          sdrConfigSummary: kb.sdrConfigSummary,
          content: kb.contextText.slice(0, 10000),
        },
        emotion: "talking",
      };
    }

    case "save_knowledge_document": {
      const title = String(args.title || "Perfil Oficial de la Empresa").trim();
      const rawCat = String(args.category || "company").trim();
      const allowedCats = ["company", "value_prop", "pricing", "objections", "faqs"];
      const category = (allowedCats.includes(rawCat) ? rawCat : "company") as KnowledgeSource["category"];
      const content = String(args.content || "").trim();
      if (!content) {
        return { result: { ok: false, error: "El contenido no puede estar vacío." } };
      }

      const scopedKbKey = toSdrScopedKey(ctx.workspaceId, "knowledge");
      const row = db
        .prepare("SELECT payload_json FROM sdr_state_v2 WHERE key = ? AND workspace_id = ?")
        .get(scopedKbKey, ctx.workspaceId) as { payload_json: string } | undefined;
      let docs: KnowledgeSource[] = [];
      if (row?.payload_json) {
        try {
          const parsed = JSON.parse(row.payload_json);
          if (Array.isArray(parsed)) docs = parsed;
        } catch {}
      }
      if (docs.length === 0) docs = [...INITIAL_KNOWLEDGE_SOURCES];

      const now = new Date().toISOString();
      const docId =
        category === "company" ? "kb-copilot-company" : `kb-custom-${category}-${Date.now()}`;
      const newDoc: KnowledgeSource = {
        id: docId,
        title,
        category,
        status: "approved",
        updatedAt: now,
        content,
      };
      const updated = [
        newDoc,
        ...docs.filter((d) => d && d.id !== docId && d.title.toLowerCase() !== title.toLowerCase()),
      ];
      db.prepare(
        `INSERT INTO sdr_state_v2 (key, workspace_id, updated_at, payload_json)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET
           updated_at = excluded.updated_at,
           payload_json = excluded.payload_json
         WHERE sdr_state_v2.workspace_id = excluded.workspace_id`
      ).run(scopedKbKey, ctx.workspaceId, now, JSON.stringify(updated));

      return {
        result: {
          ok: true,
          savedDocument: { id: docId, title, category },
          note: "Guardado y aprobado en la Base de Conocimiento (RAG) de este workspace.",
        },
        emotion: "happy",
      };
    }

    case "search_linkedin_person": {
      const personQuery = String(args.personQuery || "").trim();
      const intendedAction = String(args.intendedAction || "auto");
      const userContext = String(args.userContext || "");
      const searchRes = await searchLinkedInPeopleForVerification(personQuery);
      if (!searchRes.ok) {
        return { result: { ok: false, error: searchRes.error || "No hay cuenta LinkedIn activa." } };
      }
      if (searchRes.candidates.length === 0) {
        return {
          result: {
            ok: true,
            found: 0,
            note: `No se encontraron coincidencias para "${personQuery}". Sugiere al usuario dar nombre + empresa o pegar la URL de LinkedIn.`,
          },
          emotion: "thinking",
        };
      }
      return {
        result: {
          ok: true,
          found: searchRes.candidates.length,
          topCandidate: {
            name: searchRes.candidates[0].name,
            headline: searchRes.candidates[0].headline,
            networkDistance: searchRes.candidates[0].networkDistance,
          },
          note: "Se mostró la tarjeta de verificación con foto y grado de conexión. Pide al usuario que confirme en la tarjeta si es la persona correcta antes de actuar.",
        },
        cards: [
          {
            type: "profile_verify",
            data: {
              candidates: searchRes.candidates,
              intendedAction,
              userContext,
            },
          },
        ],
        emotion: "talking",
      };
    }

    case "get_dashboard_presence": {
      const { presence, ageSeconds, ageLabel } = getDashboardPresenceSnapshot(
        ctx.dashboardUserId || ctx.userId
      );
      if (!presence) {
        return {
          result: { active: false, note: "No se detecta ninguna pestaña del Dashboard abierta recientemente." },
        };
      }
      return {
        result: {
          active: true,
          isLive: ageSeconds !== null && ageSeconds <= 180,
          ageLabel,
          moduleKey: presence.moduleKey,
          moduleLabel: presence.moduleLabel,
          fullPath: presence.fullPath,
          moduleDescription: presence.moduleDescription,
        },
      };
    }

    default: {
      const extResult = await executeExtendedAgentTool(name, args, ctx);
      if (extResult) return extResult;
      return { result: { ok: false, error: `Herramienta desconocida: ${name}` } };
    }
  }
}
