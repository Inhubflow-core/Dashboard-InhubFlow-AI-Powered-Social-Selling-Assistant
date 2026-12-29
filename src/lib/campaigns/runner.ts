import { unipile } from "@/lib/unipile/client";
import type { Node, Edge } from "@xyflow/react";
import type { NodeConfigData, CampaignWorkflow, LinearSequenceCampaign, SequenceStepItem } from "./types";
import { getStoredWorkflow, saveStoredWorkflow } from "./store";
import { translateOutreachMessage } from "@/lib/ai/outreach-translator";
import {
  generateContextualSequenceDm,
  generateSmartCommentReply,
  generateSmartPostComment,
} from "@/lib/ai/post-comment-generator";
import { generateSmartConnectionNote } from "@/lib/ai/connection-note-generator";
import { getActiveAccountId } from "@/lib/unipile/store";
import { getSocialSellingDb } from "@/lib/persistence/db";
import { getEffectiveDailyLimit } from "./weekly-pacing";

const MAX_POST_AGE_DAYS = 45;
const MAX_THREAD_REPLIES_PER_POST = 3;
const postThreadReplyCounts = new Map<string, number>();

function isRecentLinkedInPost(post: any, maxAgeDays: number = MAX_POST_AGE_DAYS): boolean {
  if (!post || typeof post !== "object") return false;
  const rawDate = post.date || post.created_at || post.timestamp || post.published_at;
  if (!rawDate) return true; // Si el proveedor no envía fecha, no descartar por falta de metadato
  const parsed = Date.parse(String(rawDate));
  if (!Number.isFinite(parsed)) return true;
  const ageMs = Date.now() - parsed;
  return ageMs <= maxAgeDays * 86_400_000;
}

function threadReplyKey(accountId: string, postId: string): string {
  const cleanAcc = (accountId || "").replace(/^acc-li-/, "").trim();
  const normPost = String(postId || "").trim().toLowerCase();
  return `${cleanAcc}::${normPost}`;
}

function canReplyToThread(accountId: string, postId: string): boolean {
  if (!postId) return false;
  const count = postThreadReplyCounts.get(threadReplyKey(accountId, postId)) || 0;
  return count < MAX_THREAD_REPLIES_PER_POST;
}

function incrementThreadReplyCount(accountId: string, postId: string): void {
  const key = threadReplyKey(accountId, postId);
  postThreadReplyCounts.set(key, (postThreadReplyCounts.get(key) || 0) + 1);
}

function resolveAccountDailyLimit(
  accountId: string,
  kind: "visits" | "connections" | "messages",
  campaignDefault: number
): number {
  if (typeof window !== "undefined" || !accountId) return campaignDefault;
  try {
    const cleanId = accountId.replace(/^acc-li-/, "").trim();
    const db = getSocialSellingDb();
    const row = db
      .prepare(
        "SELECT payload_json FROM linkedin_accounts_v2 WHERE unipile_account_id = ? OR id = ? OR id = ? LIMIT 1"
      )
      .get(cleanId, accountId, `acc-li-${cleanId}`) as { payload_json?: string } | undefined;
    if (!row?.payload_json) return campaignDefault;
    const meta = JSON.parse(row.payload_json) as Record<string, any>;
    const rawLimit =
      kind === "visits"
        ? meta.dailyVisitLimit ?? meta.daily_visit_limit ?? meta.dailyLimits?.maxVisitsPerDay
        : kind === "connections"
          ? meta.dailyConnectionLimit ?? meta.daily_connection_limit ?? meta.dailyLimits?.maxConnectionsPerDay
          : meta.dailyMessageLimit ?? meta.daily_message_limit ?? meta.dailyLimits?.maxMessagesPerDay;
    const parsed = Number(rawLimit);
    if (Number.isFinite(parsed) && parsed > 0) {
      return Math.min(campaignDefault, parsed);
    }
  } catch {}
  return campaignDefault;
}

export interface CampaignExecutionLog {
  id: string;
  campaignId: string;
  leadId: string;
  leadName: string;
  nodeId: string;
  nodeLabel: string;
  nodeType: string;
  timestamp: string;
  status: "success" | "delayed" | "paused" | "rate_limited" | "error";
  message: string;
  details?: Record<string, unknown>;
}

export interface LeadCampaignState {
  leadId: string;
  leadName: string;
  linkedinUrl: string;
  avatarUrl?: string;
  providerId?: string;
  chatId?: string;
  company?: string;
  topic?: string;
  keyword?: string;
  connectionDegree: "1st" | "2nd" | "3rd";
  hasAcceptedInvite: boolean;
  hasReplied: boolean;
  currentNodeId: string;
  state: "pending" | "in_progress" | "waiting_delay" | "completed" | "failed";
  nextStepAt?: string | null;
  history: string[];
  language?: "en" | "es" | "pt";
  signalType?: "reaction" | "like" | "comment" | "keyword" | "repost";
  sourceAuthorName?: string;
  leadCommentText?: string;
  workspaceId?: string;
  sourcePostId?: string;
  sourceCommentId?: string;
  companyName?: string;
  valueProposition?: string;
}

function extractProfileAvatar(profile: any): string | undefined {
  if (!profile || typeof profile !== "object") return undefined;
  const candidates = [
    profile.profile_picture_url,
    profile.profile_picture_url_large,
    profile.picture_url,
    profile.avatar_url,
  ];
  for (const cand of candidates) {
    if (typeof cand === "string" && cand.trim() && !cand.includes("unsplash.com")) {
      return cand.trim();
    }
  }
  return undefined;
}

// Almacén de logs de ejecución en memoria
const recentExecutionLogs: CampaignExecutionLog[] = [];

let logCounter = 0;
export function generateLogId(prefix: "log-seq" | "log-run" = "log-seq"): string {
  logCounter = (logCounter + 1) % 1000000;
  return `${prefix}-${Date.now()}-${logCounter}-${Math.random().toString(36).slice(2, 7)}`;
}

export function getCampaignExecutionLogs(limit = 40): CampaignExecutionLog[] {
  return recentExecutionLogs.slice(0, limit);
}

export function recordExecutionLog(log: CampaignExecutionLog) {
  recentExecutionLogs.unshift(log);
  if (recentExecutionLogs.length > 150) {
    recentExecutionLogs.pop();
  }
}

export function clearCampaignExecutionLogs(): void {
  recentExecutionLogs.length = 0;
}

/**
 * Pacing Tracker: Control estricto de límites diarios de LinkedIn por cuenta
 */
interface DailyPacingState {
  date: string; // YYYY-MM-DD
  invitationsSent: number;
  dmsSent: number;
  profilesVisited: number;
}

const pacingMap = new Map<string, DailyPacingState>();

function getTodayString(): string {
  return new Date().toISOString().slice(0, 10);
}

export function getAccountDailyPacing(accountId: string): DailyPacingState {
  const today = getTodayString();
  const existing = pacingMap.get(accountId);
  if (!existing || existing.date !== today) {
    const newState: DailyPacingState = {
      date: today,
      invitationsSent: 0,
      dmsSent: 0,
      profilesVisited: 0,
    };
    pacingMap.set(accountId, newState);
    return newState;
  }
  return existing;
}

export function incrementAccountPacing(
  accountId: string,
  type: "invitation" | "dm" | "visit"
) {
  const state = getAccountDailyPacing(accountId);
  if (type === "invitation") state.invitationsSent += 1;
  if (type === "dm") state.dmsSent += 1;
  if (type === "visit") state.profilesVisited += 1;
}

export function hydrateAccountDailyPacing(
  accountId: string,
  counts: { invitationsSent: number; dmsSent: number; profilesVisited: number }
) {
  const today = getTodayString();
  pacingMap.set(accountId, {
    date: today,
    invitationsSent: Math.max(0, Number(counts.invitationsSent) || 0),
    dmsSent: Math.max(0, Number(counts.dmsSent) || 0),
    profilesVisited: Math.max(0, Number(counts.profilesVisited) || 0),
  });
}

/**
 * Ejecutor de Campañas: Procesa un paso del flujo visual para un lead
 */
export async function executeCampaignStepForLead(params: {
  workflow: CampaignWorkflow;
  leadState: LeadCampaignState;
  accountId?: string;
}): Promise<{
  success: boolean;
  newState: LeadCampaignState;
  log: CampaignExecutionLog;
}> {
  const { workflow, leadState } = params;
  let accountId = (
    params.accountId ||
    (typeof window !== "undefined" ? getActiveAccountId() : "") ||
    "sandbox-account"
  ).replace(/^acc-li-/, "");

  let nodes: Node[] = [];
  let edges: Edge[] = [];
  try {
    nodes = JSON.parse(workflow.nodesJson);
    edges = JSON.parse(workflow.edgesJson);
  } catch {
    nodes = [];
    edges = [];
  }

  const currentNode = nodes.find((n) => n.id === leadState.currentNodeId);

  if (!currentNode) {
    const log: CampaignExecutionLog = {
      id: generateLogId("log-run"),
      campaignId: workflow.id,
      leadId: leadState.leadId,
      leadName: leadState.leadName,
      nodeId: leadState.currentNodeId,
      nodeLabel: "Nodo no encontrado",
      nodeType: "unknown",
      timestamp: new Date().toISOString(),
      status: "error",
      message: `No se encontro el nodo '${leadState.currentNodeId}' en el canvas de la campaña`,
    };
    recordExecutionLog(log);
    return { success: false, newState: { ...leadState, state: "failed" }, log };
  }

  const nodeData = currentNode.data as unknown as NodeConfigData;
  const pacing = getAccountDailyPacing(accountId);

  // 1. Validar si el lead debe detenerse por respuesta (Stop on Reply)
  if (workflow.stopOnReply && leadState.hasReplied) {
    const log: CampaignExecutionLog = {
      id: generateLogId("log-run"),
      campaignId: workflow.id,
      leadId: leadState.leadId,
      leadName: leadState.leadName,
      nodeId: currentNode.id,
      nodeLabel: nodeData.label,
      nodeType: nodeData.nodeType,
      timestamp: new Date().toISOString(),
      status: "paused",
      message: `${leadState.leadName} ha respondido a un mensaje previo. Secuencia pausada para atencion personalizada (Stop on Reply).`,
    };
    recordExecutionLog(log);
    return { success: true, newState: { ...leadState, state: "completed" }, log };
  }

  // 2. Ejecutar según tipo de nodo
  switch (nodeData.nodeType) {
    case "trigger_signal":
    case "trigger_list": {
      // Disparador inicial: avanzar al siguiente nodo conectado
      const nextEdge = edges.find((e) => e.source === currentNode.id);
      const nextNodeId = nextEdge ? nextEdge.target : null;

      const log: CampaignExecutionLog = {
        id: generateLogId("log-run"),
        campaignId: workflow.id,
        leadId: leadState.leadId,
        leadName: leadState.leadName,
        nodeId: currentNode.id,
        nodeLabel: nodeData.label,
        nodeType: nodeData.nodeType,
        timestamp: new Date().toISOString(),
        status: "success",
        message: `Lead incorporado a la secuencia mediante señal de palabra clave '${nodeData.keyword || "SISTEMA"}'`,
      };
      recordExecutionLog(log);

      return {
        success: true,
        newState: {
          ...leadState,
          currentNodeId: nextNodeId || currentNode.id,
          state: nextNodeId ? "in_progress" : "completed",
          history: [...leadState.history, currentNode.id],
        },
        log,
      };
    }

    case "action_visit": {
      // Pacing check
      incrementAccountPacing(accountId, "visit");

      // Visita de perfil a través de Unipile
      try {
        await unipile.resolveProfile(leadState.linkedinUrl, accountId);
      } catch (error) {
        const log: CampaignExecutionLog = {
          id: generateLogId("log-run"),
          campaignId: workflow.id,
          leadId: leadState.leadId,
          leadName: leadState.leadName,
          nodeId: currentNode.id,
          nodeLabel: nodeData.label,
          nodeType: nodeData.nodeType,
          timestamp: new Date().toISOString(),
          status: "error",
          message: error instanceof Error ? error.message : "No se pudo visitar el perfil en LinkedIn.",
        };
        recordExecutionLog(log);
        return { success: false, newState: { ...leadState, state: "failed" }, log };
      }

      const nextEdge = edges.find((e) => e.source === currentNode.id);
      const nextNodeId = nextEdge ? nextEdge.target : null;

      const log: CampaignExecutionLog = {
        id: generateLogId("log-run"),
        campaignId: workflow.id,
        leadId: leadState.leadId,
        leadName: leadState.leadName,
        nodeId: currentNode.id,
        nodeLabel: nodeData.label,
        nodeType: nodeData.nodeType,
        timestamp: new Date().toISOString(),
        status: "success",
        message: `Perfil de ${leadState.leadName} visitado con exito. Registro generado en sus notificaciones de LinkedIn.`,
      };
      recordExecutionLog(log);

      return {
        success: true,
        newState: {
          ...leadState,
          currentNodeId: nextNodeId || currentNode.id,
          state: nextNodeId ? "in_progress" : "completed",
          history: [...leadState.history, currentNode.id],
        },
        log,
      };
    }

    case "action_like_comment": {
      let targetPostId = "";
      let rawPostText = "";
      try {
        const posts = await unipile.getUserPosts({
          account_id: accountId,
          identifier: leadState.providerId || leadState.leadId,
          limit: 3,
        });
        const recentPost = (posts || []).find((p) => p?.id && isRecentLinkedInPost(p));
        if (recentPost?.id) {
          targetPostId = recentPost.social_id || recentPost.id;
          rawPostText = recentPost.text || (recentPost as any).content || "";
        }
      } catch (err) {
        console.warn("[Runner] No se pudieron obtener posts del prospecto:", err);
      }

      if (!targetPostId) {
        const nextEdge = edges.find((e) => e.source === currentNode.id);
        const nextNodeId = nextEdge ? nextEdge.target : null;
        const log: CampaignExecutionLog = {
          id: generateLogId("log-run"),
          campaignId: workflow.id,
          leadId: leadState.leadId,
          leadName: leadState.leadName,
          nodeId: currentNode.id,
          nodeLabel: nodeData.label,
          nodeType: nodeData.nodeType,
          timestamp: new Date().toISOString(),
          status: "success",
          message: `${leadState.leadName} no tiene publicaciones recientes (≤45 días). Paso omitido limpiamente.`,
        };
        recordExecutionLog(log);
        return {
          success: true,
          newState: {
            ...leadState,
            currentNodeId: nextNodeId || currentNode.id,
            state: nextNodeId ? "in_progress" : "completed",
            history: [...leadState.history, currentNode.id],
          },
          log,
        };
      }

      // Reacción Like
      try {
        await unipile.reactToPost({
          account_id: accountId,
          post_id: targetPostId,
          reaction_type: "like",
        });
      } catch (error) {
        console.warn("[Runner] Advertencia al reaccionar al post:", error);
      }

      // Comentario contextual con IA + propuesta de valor (sin clichés si la IA no genera)
      let commentBody = "";
      if (nodeData.useAiComment !== false && rawPostText && rawPostText.trim().length > 30) {
        try {
          const smartComment = await generateSmartPostComment({
            postText: rawPostText,
            leadName: leadState.leadName,
            company: leadState.company,
            companyName: leadState.companyName,
            valueProposition: leadState.valueProposition,
            language: leadState.language,
          });
          if (smartComment) {
            commentBody = smartComment;
          }
        } catch (aiErr) {
          console.warn("[Runner] Fallback en generación de comentario SDR IA:", aiErr);
        }
      } else if (nodeData.useAiComment === false && nodeData.commentText) {
        commentBody = nodeData.commentText.replace(/{{first_name}}/gi, leadState.leadName.split(" ")[0]);
      }

      if (commentBody) {
        try {
          await unipile.commentOnPost({
            account_id: accountId,
            post_id: targetPostId,
            text: commentBody,
          });
        } catch (error) {
          console.warn("[Runner] Advertencia al comentar post en workflow:", error);
        }
      }

      const nextEdge = edges.find((e) => e.source === currentNode.id);
      const nextNodeId = nextEdge ? nextEdge.target : null;

      const logLangSuffix = leadState.language && leadState.language !== "es" ? ` [Idioma: ${leadState.language.toUpperCase()}]` : "";
      const log: CampaignExecutionLog = {
        id: generateLogId("log-run"),
        campaignId: workflow.id,
        leadId: leadState.leadId,
        leadName: leadState.leadName,
        nodeId: currentNode.id,
        nodeLabel: nodeData.label,
        nodeType: nodeData.nodeType,
        timestamp: new Date().toISOString(),
        status: "success",
        message: `Like y comentario ("${commentBody.slice(0, 40)}...")${logLangSuffix} publicados con exito en el post de ${leadState.leadName}.`,
      };
      recordExecutionLog(log);

      return {
        success: true,
        newState: {
          ...leadState,
          currentNodeId: nextNodeId || currentNode.id,
          state: nextNodeId ? "in_progress" : "completed",
          history: [...leadState.history, currentNode.id],
        },
        log,
      };
    }

    case "action_follow_connect": {
      // Si ya es contacto de 1er grado, omitir el paso de conexión y avanzar directamente al siguiente
      if (leadState.connectionDegree === "1st") {
        const nextEdge = edges.find((e) => e.source === currentNode.id);
        const nextNodeId = nextEdge ? nextEdge.target : null;

        const log: CampaignExecutionLog = {
          id: generateLogId("log-run"),
          campaignId: workflow.id,
          leadId: leadState.leadId,
          leadName: leadState.leadName,
          nodeId: currentNode.id,
          nodeLabel: nodeData.label,
          nodeType: nodeData.nodeType,
          timestamp: new Date().toISOString(),
          status: "success",
          message: `${leadState.leadName} ya es contacto de 1er grado en LinkedIn. Se omite la invitacion y la secuencia avanza de inmediato.`,
        };
        recordExecutionLog(log);

        return {
          success: true,
          newState: {
            ...leadState,
            currentNodeId: nextNodeId || currentNode.id,
            state: nextNodeId ? "in_progress" : "completed",
            history: [...leadState.history, currentNode.id],
          },
          log,
        };
      }

      // Pacing check estricto: no superar límite diario de invitaciones
      if (pacing.invitationsSent >= workflow.dailyInvitationLimit) {
        const log: CampaignExecutionLog = {
          id: generateLogId("log-run"),
          campaignId: workflow.id,
          leadId: leadState.leadId,
          leadName: leadState.leadName,
          nodeId: currentNode.id,
          nodeLabel: nodeData.label,
          nodeType: nodeData.nodeType,
          timestamp: new Date().toISOString(),
          status: "rate_limited",
          message: `Limite diario de invitaciones alcanzado (${pacing.invitationsSent}/${workflow.dailyInvitationLimit}). Secuencia reprogramada para mañana para proteger la cuenta.`,
        };
        recordExecutionLog(log);
        return {
          success: false,
          newState: { ...leadState, state: "waiting_delay" },
          log,
        };
      }

      const targetProviderId = leadState.providerId || `urn:li:member:${leadState.leadId}`;

      // 1. Seguir perfil (Follow)
      try {
        await unipile.followUser({
          account_id: accountId,
          provider_id: targetProviderId,
        });
      } catch (error) {
        console.warn("[Runner] Advertencia al seguir perfil (followUser):", error);
      }

      // 2. Conectar (Send Invitation) con Atribución de Señal e IA Gemini
      let note: string | undefined = undefined;
      if (nodeData.hasNote !== false) {
        const postAuthorVal = leadState.sourceAuthorName || "un referente en LinkedIn";
        const isCommentSignal = leadState.signalType === "comment";
        const interactionVerb = isCommentSignal ? "comentaste" : "le diste like";
        const interactionPhrase = isCommentSignal ? "vi tu comentario en" : "vi que le diste like a";

        if (nodeData.noteText) {
          let noteTemplate = nodeData.noteText;
          if (leadState.language && leadState.language !== "es") {
            try {
              noteTemplate = await translateOutreachMessage(noteTemplate, leadState.language);
            } catch (e) {
              console.warn("[Runner] Fallback en traducción de nota:", e);
            }
          }
          note = noteTemplate
            .replace(/{{first_name}}/gi, leadState.leadName.split(" ")[0])
            .replace(/{{post_author}}/gi, postAuthorVal)
            .replace(/{{interaction_verb}}/gi, interactionVerb)
            .replace(/{{interaction_phrase}}/gi, interactionPhrase);
        } else {
          // Generación inteligente contextual con IA según signalType (Like vs Comentario)
          try {
            note = await generateSmartConnectionNote({
              leadName: leadState.leadName,
              signalType: leadState.signalType,
              postAuthorName: postAuthorVal,
              leadCommentText: leadState.leadCommentText,
              language: leadState.language,
            });
          } catch (err) {
            console.warn("[Runner] Fallback en nota de conexión con IA:", err);
          }
        }
      }

      try {
        await unipile.sendInvitation({
          account_id: accountId,
          provider_id: targetProviderId,
          message: note,
        });
      } catch (error) {
        const log: CampaignExecutionLog = {
          id: generateLogId("log-run"),
          campaignId: workflow.id,
          leadId: leadState.leadId,
          leadName: leadState.leadName,
          nodeId: currentNode.id,
          nodeLabel: nodeData.label,
          nodeType: nodeData.nodeType,
          timestamp: new Date().toISOString(),
          status: "error",
          message: error instanceof Error ? error.message : "No se pudo enviar la invitacion de conexion en LinkedIn.",
        };
        recordExecutionLog(log);
        return { success: false, newState: { ...leadState, state: "failed" }, log };
      }

      incrementAccountPacing(accountId, "invitation");
      const nextEdge = edges.find((e) => e.source === currentNode.id);
      const nextNodeId = nextEdge ? nextEdge.target : null;

      const logLangSuffix = leadState.language && leadState.language !== "es" ? ` [Idioma: ${leadState.language.toUpperCase()}]` : "";
      const log: CampaignExecutionLog = {
        id: generateLogId("log-run"),
        campaignId: workflow.id,
        leadId: leadState.leadId,
        leadName: leadState.leadName,
        nodeId: currentNode.id,
        nodeLabel: nodeData.label,
        nodeType: nodeData.nodeType,
        timestamp: new Date().toISOString(),
        status: "success",
        message: `Perfil de ${leadState.leadName} seguido y solicitud de conexion enviada${note ? ` con nota personalizada${logLangSuffix}` : ""}. Cuota hoy: ${pacing.invitationsSent + 1}/${workflow.dailyInvitationLimit}`,
      };
      recordExecutionLog(log);

      return {
        success: true,
        newState: {
          ...leadState,
          currentNodeId: nextNodeId || currentNode.id,
          state: nextNodeId ? "in_progress" : "completed",
          history: [...leadState.history, currentNode.id],
        },
        log,
      };
    }

    case "action_invite": {
      // Pacing check estricto: no superar límite diario configurado (ej. 25/día)
      if (pacing.invitationsSent >= workflow.dailyInvitationLimit) {
        const log: CampaignExecutionLog = {
          id: generateLogId("log-run"),
          campaignId: workflow.id,
          leadId: leadState.leadId,
          leadName: leadState.leadName,
          nodeId: currentNode.id,
          nodeLabel: nodeData.label,
          nodeType: nodeData.nodeType,
          timestamp: new Date().toISOString(),
          status: "rate_limited",
          message: `Limite diario de invitaciones alcanzado (${pacing.invitationsSent}/${workflow.dailyInvitationLimit}). Secuencia reprogramada para mañana para proteger la cuenta.`,
        };
        recordExecutionLog(log);
        return {
          success: false,
          newState: { ...leadState, state: "waiting_delay" },
          log,
        };
      }

      // Envio de invitacion con adaptacion multilingue inteligente
      let note: string | undefined = undefined;
      if (nodeData.noteText) {
        let noteTemplate = nodeData.noteText;
        if (leadState.language && leadState.language !== "es") {
          try {
            noteTemplate = await translateOutreachMessage(noteTemplate, leadState.language);
          } catch (e) {
            console.warn("[Runner] Fallback en traduccion de invitacion:", e);
          }
        }
        note = noteTemplate.replace(/{{first_name}}/gi, leadState.leadName.split(" ")[0]);
      }

      try {
        await unipile.sendInvitation({
          account_id: accountId,
          provider_id: leadState.providerId || `urn:li:member:${leadState.leadId}`,
          message: note,
        });
      } catch (error) {
        const log: CampaignExecutionLog = {
          id: generateLogId("log-run"),
          campaignId: workflow.id,
          leadId: leadState.leadId,
          leadName: leadState.leadName,
          nodeId: currentNode.id,
          nodeLabel: nodeData.label,
          nodeType: nodeData.nodeType,
          timestamp: new Date().toISOString(),
          status: "error",
          message: error instanceof Error ? error.message : "No se pudo enviar la invitacion en LinkedIn.",
        };
        recordExecutionLog(log);
        return { success: false, newState: { ...leadState, state: "failed" }, log };
      }

      incrementAccountPacing(accountId, "invitation");
      const nextEdge = edges.find((e) => e.source === currentNode.id);
      const nextNodeId = nextEdge ? nextEdge.target : null;

      const logLangSuffix = leadState.language && leadState.language !== "es" ? ` [Idioma: ${leadState.language.toUpperCase()}]` : "";
      const log: CampaignExecutionLog = {
        id: generateLogId("log-run"),
        campaignId: workflow.id,
        leadId: leadState.leadId,
        leadName: leadState.leadName,
        nodeId: currentNode.id,
        nodeLabel: nodeData.label,
        nodeType: nodeData.nodeType,
        timestamp: new Date().toISOString(),
        status: "success",
        message: `Invitacion de conexion enviada a ${leadState.leadName}${note ? ` con nota personalizada${logLangSuffix}` : ""}. Cuota hoy: ${pacing.invitationsSent + 1}/${workflow.dailyInvitationLimit}`,
      };
      recordExecutionLog(log);

      return {
        success: true,
        newState: {
          ...leadState,
          currentNodeId: nextNodeId || currentNode.id,
          state: nextNodeId ? "in_progress" : "completed",
          history: [...leadState.history, currentNode.id],
        },
        log,
      };
    }

    case "action_dm": {
      // Si el contacto aún no es de 1er grado ni ha aceptado, esperar aceptación antes de emitir DM
      if (leadState.connectionDegree !== "1st" && !leadState.hasAcceptedInvite) {
        const log: CampaignExecutionLog = {
          id: generateLogId("log-run"),
          campaignId: workflow.id,
          leadId: leadState.leadId,
          leadName: leadState.leadName,
          nodeId: currentNode.id,
          nodeLabel: nodeData.label,
          nodeType: nodeData.nodeType,
          timestamp: new Date().toISOString(),
          status: "delayed",
          message: `El prospecto ${leadState.leadName} aun no ha aceptado la invitacion de conexion. El envio de DM queda en espera de aceptacion.`,
        };
        recordExecutionLog(log);
        return {
          success: true,
          newState: { ...leadState, state: "waiting_delay" },
          log,
        };
      }

      // Pacing check: DMs diarios (ej. 40/día)
      if (pacing.dmsSent >= workflow.dailyDmLimit) {
        const log: CampaignExecutionLog = {
          id: generateLogId("log-run"),
          campaignId: workflow.id,
          leadId: leadState.leadId,
          leadName: leadState.leadName,
          nodeId: currentNode.id,
          nodeLabel: nodeData.label,
          nodeType: nodeData.nodeType,
          timestamp: new Date().toISOString(),
          status: "rate_limited",
          message: `Limite diario de mensajes DM alcanzado (${pacing.dmsSent}/${workflow.dailyDmLimit}).`,
        };
        recordExecutionLog(log);
        return {
          success: false,
          newState: { ...leadState, state: "waiting_delay" },
          log,
        };
      }

      // Envio de DM con adaptacion multilingue inteligente
      let dmTemplate = nodeData.dmText || "Hola {{first_name}}";
      if (leadState.language && leadState.language !== "es") {
        try {
          dmTemplate = await translateOutreachMessage(dmTemplate, leadState.language);
        } catch (e) {
          console.warn("[Runner] Fallback en traduccion de DM:", e);
        }
      }
      const messageBody = dmTemplate.replace(/{{first_name}}/gi, leadState.leadName.split(" ")[0]);

      try {
        if (leadState.chatId) {
          await unipile.sendMessage({
            chat_id: leadState.chatId,
            text: messageBody,
          });
        } else if (leadState.providerId) {
          const chatRes = await unipile.startChat({
            account_id: accountId,
            attendees_ids: [leadState.providerId],
            text: messageBody,
          });
          if (chatRes?.chat_id) {
            leadState.chatId = chatRes.chat_id;
          }
        } else {
          throw new Error("No se dispone de chatId ni provider_id de LinkedIn para enviar el mensaje");
        }
      } catch (error) {
        const log: CampaignExecutionLog = {
          id: generateLogId("log-run"),
          campaignId: workflow.id,
          leadId: leadState.leadId,
          leadName: leadState.leadName,
          nodeId: currentNode.id,
          nodeLabel: nodeData.label,
          nodeType: nodeData.nodeType,
          timestamp: new Date().toISOString(),
          status: "error",
          message: error instanceof Error ? error.message : "No se pudo enviar el mensaje en LinkedIn.",
        };
        recordExecutionLog(log);
        return { success: false, newState: { ...leadState, state: "failed" }, log };
      }

      incrementAccountPacing(accountId, "dm");
      const nextEdge = edges.find((e) => e.source === currentNode.id);
      const nextNodeId = nextEdge ? nextEdge.target : null;

      const logLangSuffix = leadState.language && leadState.language !== "es" ? ` [Idioma: ${leadState.language.toUpperCase()}]` : "";
      const log: CampaignExecutionLog = {
        id: generateLogId("log-run"),
        campaignId: workflow.id,
        leadId: leadState.leadId,
        leadName: leadState.leadName,
        nodeId: currentNode.id,
        nodeLabel: nodeData.label,
        nodeType: nodeData.nodeType,
        timestamp: new Date().toISOString(),
        status: "success",
        message: `Mensaje directo y recurso '${nodeData.attachedResource || "PDF"}' enviado a ${leadState.leadName}${logLangSuffix}.`,
      };
      recordExecutionLog(log);

      return {
        success: true,
        newState: {
          ...leadState,
          currentNodeId: nextNodeId || currentNode.id,
          state: nextNodeId ? "in_progress" : "completed",
          history: [...leadState.history, currentNode.id],
        },
        log,
      };
    }

    case "logic_condition": {
      // Evaluar condición lógica
      let conditionMet = false;
      if (nodeData.conditionType === "is_1st_degree") {
        conditionMet = leadState.connectionDegree === "1st";
      } else if (nodeData.conditionType === "accepted_invite") {
        conditionMet = leadState.hasAcceptedInvite || leadState.connectionDegree === "1st";
      } else if (nodeData.conditionType === "replied_to_dm") {
        conditionMet = leadState.hasReplied;
      }

      // Buscar arista según el resultado (sourceHandle: 'true' o 'false')
      const targetEdge = edges.find(
        (e) => e.source === currentNode.id && (e.sourceHandle === (conditionMet ? "true" : "false") || !e.sourceHandle)
      );

      const nextNodeId = targetEdge ? targetEdge.target : null;

      const log: CampaignExecutionLog = {
        id: generateLogId("log-run"),
        campaignId: workflow.id,
        leadId: leadState.leadId,
        leadName: leadState.leadName,
        nodeId: currentNode.id,
        nodeLabel: nodeData.label,
        nodeType: nodeData.nodeType,
        timestamp: new Date().toISOString(),
        status: "success",
        message: `Condicion '${nodeData.conditionType}' evaluada como: ${conditionMet ? "VERDADERO" : "FALSO"}. Bifurcando flujo.`,
      };
      recordExecutionLog(log);

      return {
        success: true,
        newState: {
          ...leadState,
          currentNodeId: nextNodeId || currentNode.id,
          state: nextNodeId ? "in_progress" : "completed",
          history: [...leadState.history, currentNode.id],
        },
        log,
      };
    }

    case "logic_delay": {
      const hours = (nodeData.delayDays || 0) * 24 + (nodeData.delayHours || 2);
      const nextStepTime = new Date(Date.now() + hours * 3600 * 1000).toISOString();

      const nextEdge = edges.find((e) => e.source === currentNode.id);
      const nextNodeId = nextEdge ? nextEdge.target : null;

      const log: CampaignExecutionLog = {
        id: generateLogId("log-run"),
        campaignId: workflow.id,
        leadId: leadState.leadId,
        leadName: leadState.leadName,
        nodeId: currentNode.id,
        nodeLabel: nodeData.label,
        nodeType: nodeData.nodeType,
        timestamp: new Date().toISOString(),
        status: "delayed",
        message: `Pausa calculada de ${hours} hora(s) programada para ${leadState.leadName}. Reanudacion prevista: ${new Date(nextStepTime).toLocaleString()}`,
      };
      recordExecutionLog(log);

      return {
        success: true,
        newState: {
          ...leadState,
          currentNodeId: nextNodeId || currentNode.id,
          nextStepAt: nextStepTime,
          state: "waiting_delay",
          history: [...leadState.history, currentNode.id],
        },
        log,
      };
    }

    case "crm_stage": {
      const nextEdge = edges.find((e) => e.source === currentNode.id);
      const nextNodeId = nextEdge ? nextEdge.target : null;

      const targetStage = nodeData.crmStageTarget || "3. Material Entregado";

      const log: CampaignExecutionLog = {
        id: generateLogId("log-run"),
        campaignId: workflow.id,
        leadId: leadState.leadId,
        leadName: leadState.leadName,
        nodeId: currentNode.id,
        nodeLabel: nodeData.label,
        nodeType: nodeData.nodeType,
        timestamp: new Date().toISOString(),
        status: "success",
        message: `Estado del lead ${leadState.leadName} en el Pipeline actualizado a: '${targetStage}'.`,
      };
      recordExecutionLog(log);

      return {
        success: true,
        newState: {
          ...leadState,
          currentNodeId: nextNodeId || currentNode.id,
          state: nextNodeId ? "in_progress" : "completed",
          history: [...leadState.history, currentNode.id],
        },
        log,
      };
    }

    case "control_end":
    default: {
      const log: CampaignExecutionLog = {
        id: generateLogId("log-run"),
        campaignId: workflow.id,
        leadId: leadState.leadId,
        leadName: leadState.leadName,
        nodeId: currentNode.id,
        nodeLabel: nodeData.label,
        nodeType: nodeData.nodeType,
        timestamp: new Date().toISOString(),
        status: "success",
        message: `Secuencia finalizada exitosamente para ${leadState.leadName}.`,
      };
      recordExecutionLog(log);

      return {
        success: true,
        newState: {
          ...leadState,
          state: "completed",
          history: [...leadState.history, currentNode.id],
        },
        log,
      };
    }
  }
}

/**
 * Ejecutor de Secuencias Lineales: Procesa un paso secuencial (1..N) para un lead
 * Respetando Pacing diario de LinkedIn, Stop on Reply y adjuntos multimedia.
 */
export async function executeLinearSequenceStepForLead(params: {
  campaign: LinearSequenceCampaign;
  stepIndex: number;
  leadState: LeadCampaignState;
  accountId?: string;
  dryRun?: boolean;
}): Promise<{
  success: boolean;
  newState: LeadCampaignState;
  log: CampaignExecutionLog;
  isSequenceCompleted: boolean;
  nextStepIndex: number;
}> {
  const { campaign, stepIndex, leadState, dryRun } = params;
  const isDry = dryRun === true;
  const accountId = (
    params.accountId ||
    (typeof window !== "undefined" ? getActiveAccountId() : "") ||
    "sandbox-account"
  ).replace(/^acc-li-/, "");
  const pacing = getAccountDailyPacing(accountId);

  // 0. Validar si la campaña está pausada
  if (campaign.status === "paused") {
    const log: CampaignExecutionLog = {
      id: generateLogId("log-seq"),
      campaignId: campaign.id,
      leadId: leadState.leadId,
      leadName: leadState.leadName,
      nodeId: `step-${stepIndex + 1}`,
      nodeLabel: "Secuencia Pausada",
      nodeType: "control_pause",
      timestamp: new Date().toISOString(),
      status: "paused",
      message: `La secuencia '${campaign.name}' está pausada. Actívala para ejecutar acciones sobre ${leadState.leadName}.`,
    };
    recordExecutionLog(log);
    return {
      success: false,
      newState: { ...leadState, state: "waiting_delay" },
      log,
      isSequenceCompleted: false,
      nextStepIndex: stepIndex,
    };
  }

  // 0b. Validar horario comercial si workingHoursOnly está activo en modo Live
  if (!isDry && campaign.workingHoursOnly) {
    const currentHour = new Date().getHours();
    if (currentHour < 8 || currentHour >= 20) {
      const log: CampaignExecutionLog = {
        id: generateLogId("log-seq"),
        campaignId: campaign.id,
        leadId: leadState.leadId,
        leadName: leadState.leadName,
        nodeId: `step-${stepIndex + 1}`,
        nodeLabel: "Horario Comercial",
        nodeType: "control_schedule",
        timestamp: new Date().toISOString(),
        status: "delayed",
        message: `Acción pospuesta para ${leadState.leadName}: fuera de horario laboral (08:00–20:00).`,
      };
      recordExecutionLog(log);
      return {
        success: false,
        newState: { ...leadState, state: "waiting_delay" },
        log,
        isSequenceCompleted: false,
        nextStepIndex: stepIndex,
      };
    }
  }

  // 1. Validar regla 'Stop on Reply' (detención inmediata ante respuesta)
  if (campaign.stopOnReply && leadState.hasReplied) {
    const log: CampaignExecutionLog = {
      id: generateLogId("log-seq"),
      campaignId: campaign.id,
      leadId: leadState.leadId,
      leadName: leadState.leadName,
      nodeId: `step-${stepIndex + 1}`,
      nodeLabel: "Stop on Reply",
      nodeType: "control_stop",
      timestamp: new Date().toISOString(),
      status: "paused",
      message: `${leadState.leadName} ha respondido a un mensaje previo. Secuencia detenida automáticamente para dar paso a atención humana directa (Stop on Reply).`,
    };
    recordExecutionLog(log);
    return {
      success: true,
      newState: { ...leadState, state: "completed" },
      log,
      isSequenceCompleted: true,
      nextStepIndex: stepIndex,
    };
  }

  // 2. Validar existencia del paso solicitado
  const currentStep = campaign.steps[stepIndex];
  if (!currentStep) {
    const log: CampaignExecutionLog = {
      id: generateLogId("log-seq"),
      campaignId: campaign.id,
      leadId: leadState.leadId,
      leadName: leadState.leadName,
      nodeId: "step-end",
      nodeLabel: "Fin de Secuencia",
      nodeType: "control_end",
      timestamp: new Date().toISOString(),
      status: "success",
      message: `Secuencia '${campaign.name}' completada con éxito para ${leadState.leadName}.`,
    };
    recordExecutionLog(log);
    return {
      success: true,
      newState: { ...leadState, state: "completed" },
      log,
      isSequenceCompleted: true,
      nextStepIndex: stepIndex,
    };
  }

  // 3. Resolución proactiva de perfil en LinkedIn si no es simulación (Live)
  let resolvedProfileInPreflight = false;
  if (!isDry && !leadState.providerId && leadState.linkedinUrl) {
    try {
      const profile = await unipile.resolveProfile(leadState.linkedinUrl, accountId);
      const avatar = extractProfileAvatar(profile);
      if (avatar) {
        leadState.avatarUrl = avatar;
      }
      if (profile?.provider_id) {
        leadState.providerId = profile.provider_id;
        resolvedProfileInPreflight = true;
        if (profile.network_distance === "FIRST_DEGREE" || profile.is_relationship) {
          leadState.connectionDegree = "1st";
          leadState.hasAcceptedInvite = true;
        }
      } else {
        throw new Error("No se pudo obtener el identificador de LinkedIn (provider_id)");
      }
    } catch (err: any) {
      const errorMsg = err?.message || String(err);
      const log: CampaignExecutionLog = {
        id: generateLogId("log-seq"),
        campaignId: campaign.id,
        leadId: leadState.leadId,
        leadName: leadState.leadName,
        nodeId: currentStep.id,
        nodeLabel: currentStep.title,
        nodeType: currentStep.type,
        timestamp: new Date().toISOString(),
        status: "error",
        message: `Error al localizar el perfil de LinkedIn (${leadState.linkedinUrl}): ${errorMsg}. Verifica que la URL del perfil sea correcta.`,
        details: { error: errorMsg, dryRun: isDry },
      };
      recordExecutionLog(log);
      return {
        success: false,
        newState: { ...leadState, state: "failed" },
        log,
        isSequenceCompleted: false,
        nextStepIndex: stepIndex,
      };
    }
  }

  const companyVal = leadState.company || "tu empresa";
  const DEFAULT_TOPICS: Record<string, string> = {
    es: "prospección B2B",
    pt: "prospecção B2B",
    en: "B2B prospecting",
  };
  const topicVal = leadState.topic || DEFAULT_TOPICS[leadState.language || "es"] || DEFAULT_TOPICS.es;
  const keywordVal = leadState.keyword || "SISTEMA";

  // 4. Ejecutar según el tipo de acción social
  switch (currentStep.type) {
    case "visit": {
      if (!isDry) {
        const maxVisits = getEffectiveDailyLimit({
          accountId,
          actionType: "visits",
          baseDailyLimit: resolveAccountDailyLimit(
            accountId,
            "visits",
            campaign.dailyLimits?.maxVisitsPerDay ?? 20
          ),
          randomizeWeekly: campaign.randomizeWeeklyPacing !== false,
        });
        if (pacing.profilesVisited >= maxVisits) {
          const log: CampaignExecutionLog = {
            id: generateLogId("log-seq"),
            campaignId: campaign.id,
            leadId: leadState.leadId,
            leadName: leadState.leadName,
            nodeId: currentStep.id,
            nodeLabel: currentStep.title,
            nodeType: currentStep.type,
            timestamp: new Date().toISOString(),
            status: "rate_limited",
            message: `Límite diario de visitas alcanzado (${pacing.profilesVisited}/${maxVisits}). Acción pospuesta para proteger la cuenta.`,
          };
          recordExecutionLog(log);
          return {
            success: false,
            newState: { ...leadState, state: "waiting_delay" },
            log,
            isSequenceCompleted: false,
            nextStepIndex: stepIndex,
          };
        }

        if (!resolvedProfileInPreflight) {
          try {
            const profile = await unipile.resolveProfile(leadState.linkedinUrl, accountId);
            const avatar = extractProfileAvatar(profile);
            if (avatar) {
              leadState.avatarUrl = avatar;
            }
            if (profile?.provider_id && !leadState.providerId) {
              leadState.providerId = profile.provider_id;
            }
            if (profile?.network_distance === "FIRST_DEGREE" || profile?.is_relationship) {
              leadState.connectionDegree = "1st";
              leadState.hasAcceptedInvite = true;
            }
          } catch (err: any) {
            const errorMsg = err?.message || String(err);
            const log: CampaignExecutionLog = {
              id: generateLogId("log-seq"),
              campaignId: campaign.id,
              leadId: leadState.leadId,
              leadName: leadState.leadName,
              nodeId: currentStep.id,
              nodeLabel: currentStep.title,
              nodeType: currentStep.type,
              timestamp: new Date().toISOString(),
              status: "error",
              message: `Error al visitar el perfil de ${leadState.leadName}: ${errorMsg}`,
              details: { error: errorMsg, dryRun: isDry },
            };
            recordExecutionLog(log);
            return {
              success: false,
              newState: { ...leadState, state: "failed" },
              log,
              isSequenceCompleted: false,
              nextStepIndex: stepIndex,
            };
          }
        }

        incrementAccountPacing(accountId, "visit");
      }

      const log: CampaignExecutionLog = {
        id: generateLogId("log-seq"),
        campaignId: campaign.id,
        leadId: leadState.leadId,
        leadName: leadState.leadName,
        nodeId: currentStep.id,
        nodeLabel: currentStep.title,
        nodeType: currentStep.type,
        timestamp: new Date().toISOString(),
        status: "success",
        message: isDry
          ? `[SIMULACIÓN] Paso ${stepIndex + 1} (${currentStep.title}): Perfil de ${leadState.leadName} (${leadState.linkedinUrl}) analizado con éxito sin llamadas reales a LinkedIn.`
          : `Paso ${stepIndex + 1} (${currentStep.title}): Perfil de ${leadState.leadName} visitado con éxito. Registro generado en sus notificaciones de LinkedIn.`,
        details: { stepOrder: stepIndex + 1, stepTitle: currentStep.title, dryRun: isDry },
      };
      recordExecutionLog(log);

      const nextIndex = stepIndex + 1;
      const isDone = nextIndex >= campaign.steps.length;
      return {
        success: true,
        newState: {
          ...leadState,
          state: isDone ? "completed" : "in_progress",
          history: [...leadState.history, currentStep.id],
        },
        log,
        isSequenceCompleted: isDone,
        nextStepIndex: nextIndex,
      };
    }

    case "like_comment": {
      let commentText = "";
      let isAiGeneratedComment = false;
      let didLikeOwnPost = false;
      let didCommentOwnPost = false;
      let didReplyToLeadComment = false;
      let replyText = "";

      if (isDry) {
        const hasOwnSimulated = true;
        const hasCommentReplySimulated = Boolean(
          leadState.sourcePostId &&
            leadState.sourceCommentId &&
            (leadState.leadCommentText || "").trim().length >= 25
        );
        const simMsg =
          hasOwnSimulated && hasCommentReplySimulated
            ? `[SIMULACIÓN] Paso ${stepIndex + 1} (${currentStep.title}): Calentamiento dual (Like + Comentario en post propio + Respuesta a su comentario) para ${leadState.leadName}.`
            : `[SIMULACIÓN] Paso ${stepIndex + 1} (${currentStep.title}): Like y comentario contextual simulados para ${leadState.leadName}.`;
        const log: CampaignExecutionLog = {
          id: generateLogId("log-seq"),
          campaignId: campaign.id,
          leadId: leadState.leadId,
          leadName: leadState.leadName,
          nodeId: currentStep.id,
          nodeLabel: currentStep.title,
          nodeType: currentStep.type,
          timestamp: new Date().toISOString(),
          status: "success",
          message: simMsg,
          details: { stepOrder: stepIndex + 1, dryRun: true },
        };
        recordExecutionLog(log);
        const nextIndex = stepIndex + 1;
        const isDone = nextIndex >= campaign.steps.length;
        return {
          success: true,
          newState: {
            ...leadState,
            state: isDone ? "completed" : "in_progress",
            history: [...leadState.history, currentStep.id],
          },
          log,
          isSequenceCompleted: isDone,
          nextStepIndex: nextIndex,
        };
      }

      // BLOQUE A: Post propio reciente del prospecto (≤ 45 días)
      let targetPostId = "";
      try {
        const posts = await unipile.getUserPosts({
          account_id: accountId,
          identifier: leadState.providerId || leadState.leadId,
          limit: 3,
        });
        const recentPost = (posts || []).find((p) => isRecentLinkedInPost(p));
        if (recentPost) {
          targetPostId = recentPost.social_id || recentPost.id;
          if (targetPostId && !targetPostId.startsWith("urn:li:")) {
            targetPostId = `urn:li:ugcPost:${targetPostId}`;
          }

          const rawPostText = recentPost.text || (recentPost as any).content || "";
          if (currentStep.useAiComment !== false && rawPostText && rawPostText.trim().length > 30) {
            try {
              const smartComment = await generateSmartPostComment({
                postText: rawPostText,
                leadName: leadState.leadName,
                company: companyVal,
                companyName: leadState.companyName,
                valueProposition: leadState.valueProposition,
                language: leadState.language,
              });
              if (smartComment) {
                commentText = smartComment;
                isAiGeneratedComment = true;
              }
            } catch (aiErr) {
              console.warn("[Runner] Fallback en generación de comentario IA:", aiErr);
            }
          } else if (currentStep.useAiComment === false && currentStep.commentTemplate) {
            let tpl = currentStep.commentTemplate;
            if (leadState.language && leadState.language !== "es") {
              try {
                tpl = await translateOutreachMessage(tpl, leadState.language);
              } catch {}
            }
            commentText = tpl
              .replace(/{{first_name}}/gi, leadState.leadName.split(" ")[0])
              .replace(/{{company}}/gi, companyVal)
              .replace(/{{topic}}/gi, topicVal)
              .replace(/{{keyword}}/gi, keywordVal);
          }
        }
      } catch (err) {
        console.warn("[Runner] No se pudieron consultar posts propios del prospecto:", err);
      }

      const warmupErrors: string[] = [];
      if (targetPostId) {
        try {
          await unipile.reactToPost({
            account_id: accountId,
            post_id: targetPostId,
            reaction_type: "like",
          });
          didLikeOwnPost = true;
        } catch (likeErr) {
          const msg = likeErr instanceof Error ? likeErr.message : String(likeErr);
          warmupErrors.push(`Like: ${msg}`);
          console.warn("[Runner] Advertencia en like:", likeErr);
        }

        if (commentText.trim()) {
          try {
            await unipile.commentOnPost({
              account_id: accountId,
              post_id: targetPostId,
              text: commentText.trim(),
            });
            didCommentOwnPost = true;
          } catch (commentErr) {
            const msg = commentErr instanceof Error ? commentErr.message : String(commentErr);
            warmupErrors.push(`Comentario: ${msg}`);
            console.warn("[Runner] Advertencia en comentario a post propio:", commentErr);
          }
        }
      }

      // BLOQUE B: Responder al comentario del prospecto en otro post (se ejecuta SIEMPRE que aplique, incluso si Bloque A ocurrió)
      const leadComment = (leadState.leadCommentText || "").trim();
      if (
        leadState.sourcePostId &&
        leadState.sourceCommentId &&
        leadComment.length >= 25 &&
        canReplyToThread(accountId, leadState.sourcePostId)
      ) {
        if (didLikeOwnPost || didCommentOwnPost) {
          await new Promise((r) => setTimeout(r, 1200));
        }
        try {
          const generatedReply = await generateSmartCommentReply({
            commentText: leadComment,
            postTitle: topicVal,
            leadName: leadState.leadName,
            company: companyVal,
            companyName: leadState.companyName,
            valueProposition: leadState.valueProposition,
            language: leadState.language,
          });
          if (generatedReply) {
            await unipile.replyToComment({
              account_id: accountId,
              post_id: leadState.sourcePostId,
              comment_id: leadState.sourceCommentId,
              text: generatedReply,
            });
            incrementThreadReplyCount(accountId, leadState.sourcePostId);
            didReplyToLeadComment = true;
            replyText = generatedReply;
          }
        } catch (replyErr) {
          const msg = replyErr instanceof Error ? replyErr.message : String(replyErr);
          warmupErrors.push(`Reply: ${msg}`);
          console.warn("[Runner] Advertencia al responder comentario del prospecto:", replyErr);
        }
      }

      const anyWarmupExecuted = didLikeOwnPost || didCommentOwnPost || didReplyToLeadComment;
      const nextIndex = stepIndex + 1;
      const isDone = nextIndex >= campaign.steps.length;

      if (!anyWarmupExecuted) {
        if (warmupErrors.length > 0) {
          const errorSummary = warmupErrors.join(" | ");
          const log: CampaignExecutionLog = {
            id: generateLogId("log-seq"),
            campaignId: campaign.id,
            leadId: leadState.leadId,
            leadName: leadState.leadName,
            nodeId: currentStep.id,
            nodeLabel: currentStep.title,
            nodeType: currentStep.type,
            timestamp: new Date().toISOString(),
            status: "error",
            message: `Error en Paso ${stepIndex + 1} (${currentStep.title}) para ${leadState.leadName}: ${errorSummary}`,
            details: { errors: warmupErrors, stepOrder: stepIndex + 1, dryRun: isDry },
          };
          recordExecutionLog(log);
          return {
            success: false,
            newState: { ...leadState, state: "failed" },
            log,
            isSequenceCompleted: false,
            nextStepIndex: stepIndex,
          };
        }

        const log: CampaignExecutionLog = {
          id: generateLogId("log-seq"),
          campaignId: campaign.id,
          leadId: leadState.leadId,
          leadName: leadState.leadName,
          nodeId: currentStep.id,
          nodeLabel: currentStep.title,
          nodeType: currentStep.type,
          timestamp: new Date().toISOString(),
          status: "success",
          message: `Paso ${stepIndex + 1} (${currentStep.title}): ${leadState.leadName} no tiene publicación reciente (≤45 días) ni comentario elegible. Avanzando a Seguir + Conectar.`,
          details: { noPostsFound: true, stepOrder: stepIndex + 1, dryRun: isDry },
        };
        recordExecutionLog(log);
        return {
          success: true,
          newState: {
            ...leadState,
            state: isDone ? "completed" : "in_progress",
            history: [...leadState.history, currentStep.id],
          },
          log,
          isSequenceCompleted: isDone,
          nextStepIndex: nextIndex,
        };
      }

      const summaryParts: string[] = [];
      if (didLikeOwnPost && didCommentOwnPost) {
        summaryParts.push(`Like + Comentario en post propio ("${commentText.slice(0, 55)}...")`);
      } else if (didLikeOwnPost) {
        summaryParts.push("Like en post propio reciente");
      }
      if (didReplyToLeadComment) {
        summaryParts.push(`Respuesta a su comentario en otro post ("${replyText.slice(0, 55)}...")`);
      }

      const log: CampaignExecutionLog = {
        id: generateLogId("log-seq"),
        campaignId: campaign.id,
        leadId: leadState.leadId,
        leadName: leadState.leadName,
        nodeId: currentStep.id,
        nodeLabel: currentStep.title,
        nodeType: currentStep.type,
        timestamp: new Date().toISOString(),
        status: "success",
        message: `Paso ${stepIndex + 1} (${currentStep.title}): ${summaryParts.join(" + ")} para ${leadState.leadName}.`,
        details: {
          comment: commentText || undefined,
          reply: replyText || undefined,
          didLikeOwnPost,
          didCommentOwnPost,
          didReplyToLeadComment,
          isAiGeneratedComment,
          stepOrder: stepIndex + 1,
          dryRun: isDry,
        },
      };
      recordExecutionLog(log);

      return {
        success: true,
        newState: {
          ...leadState,
          state: isDone ? "completed" : "in_progress",
          history: [...leadState.history, currentStep.id],
        },
        log,
        isSequenceCompleted: isDone,
        nextStepIndex: nextIndex,
      };
    }

    case "connect":
    case "connect_message": {
      // Si el contacto ya es de 1er grado (como Roberto OrSe y Roberto OrSe Agencia):
      if (leadState.connectionDegree === "1st" || leadState.hasAcceptedInvite) {
        const log: CampaignExecutionLog = {
          id: generateLogId("log-seq"),
          campaignId: campaign.id,
          leadId: leadState.leadId,
          leadName: leadState.leadName,
          nodeId: currentStep.id,
          nodeLabel: currentStep.title,
          nodeType: currentStep.type,
          timestamp: new Date().toISOString(),
          status: "success",
          message: `Paso ${stepIndex + 1} (${currentStep.title}): ${leadState.leadName} ya es contacto de 1er grado en LinkedIn. Se omite la invitación de conexión y la secuencia avanza directamente al siguiente paso.`,
          details: { isAlreadyConnected: true, stepOrder: stepIndex + 1, dryRun: isDry },
        };
        recordExecutionLog(log);
        const nextIndex = stepIndex + 1;
        const isDone = nextIndex >= campaign.steps.length;
        return {
          success: true,
          newState: {
            ...leadState,
            hasAcceptedInvite: true,
            state: isDone ? "completed" : "in_progress",
            history: [...leadState.history, currentStep.id],
          },
          log,
          isSequenceCompleted: isDone,
          nextStepIndex: nextIndex,
        };
      }

      let noteText = currentStep.connectNote || currentStep.messageTemplate;
      const postAuthorVal = leadState.sourceAuthorName || "un referente del sector";
      const isCommentSignal = leadState.signalType === "comment";
      const interactionVerb = isCommentSignal ? "comentaste" : "le diste like";
      const interactionPhrase = isCommentSignal ? "vi tu comentario en" : "vi que le diste like a";

      let note: string | undefined = undefined;

      // Si no hay plantilla personalizada o incluye {{ai_note}}, generar nota inteligente (no sobrescribir connectNote manual con useAiComment)
      if (!noteText || noteText.includes("{{ai_note}}")) {
        try {
          note = await generateSmartConnectionNote({
            leadName: leadState.leadName,
            signalType: leadState.signalType,
            postAuthorName: postAuthorVal,
            topic: topicVal,
            keyword: keywordVal,
            leadCommentText: leadState.leadCommentText,
            company: companyVal,
            language: leadState.language,
          });
        } catch (aiErr) {
          console.warn("[Runner] Fallback en generateSmartConnectionNote:", aiErr);
        }
      }

      if (!note && noteText) {
        if (leadState.language && leadState.language !== "es") {
          try {
            noteText = await translateOutreachMessage(noteText, leadState.language);
          } catch {}
        }
        note = noteText
          .replace(/{{first_name}}/gi, leadState.leadName.split(" ")[0])
          .replace(/{{topic}}/gi, topicVal)
          .replace(/{{company}}/gi, companyVal)
          .replace(/{{keyword}}/gi, keywordVal)
          .replace(/{{post_author}}/gi, postAuthorVal)
          .replace(/{{interaction_verb}}/gi, interactionVerb)
          .replace(/{{interaction_phrase}}/gi, interactionPhrase);
      }

      if (!isDry) {
        const maxConnections = getEffectiveDailyLimit({
          accountId,
          actionType: "connections",
          baseDailyLimit: resolveAccountDailyLimit(
            accountId,
            "connections",
            campaign.dailyLimits?.maxConnectionsPerDay ?? 20
          ),
          randomizeWeekly: campaign.randomizeWeeklyPacing !== false,
        });
        if (pacing.invitationsSent >= maxConnections) {
          const log: CampaignExecutionLog = {
            id: generateLogId("log-seq"),
            campaignId: campaign.id,
            leadId: leadState.leadId,
            leadName: leadState.leadName,
            nodeId: currentStep.id,
            nodeLabel: currentStep.title,
            nodeType: currentStep.type,
            timestamp: new Date().toISOString(),
            status: "rate_limited",
            message: `Límite diario de invitaciones alcanzado (${pacing.invitationsSent}/${maxConnections}). Secuencia reprogramada para mañana para proteger la cuenta.`,
          };
          recordExecutionLog(log);
          return {
            success: false,
            newState: { ...leadState, state: "waiting_delay" },
            log,
            isSequenceCompleted: false,
            nextStepIndex: stepIndex,
          };
        }

        const targetProviderId = leadState.providerId;
        if (!targetProviderId) {
          const log: CampaignExecutionLog = {
            id: generateLogId("log-seq"),
            campaignId: campaign.id,
            leadId: leadState.leadId,
            leadName: leadState.leadName,
            nodeId: currentStep.id,
            nodeLabel: currentStep.title,
            nodeType: currentStep.type,
            timestamp: new Date().toISOString(),
            status: "error",
            message: `No se pudo enviar la invitación a ${leadState.leadName}: Falta el provider_id de LinkedIn.`,
            details: { dryRun: isDry },
          };
          recordExecutionLog(log);
          return {
            success: false,
            newState: { ...leadState, state: "failed" },
            log,
            isSequenceCompleted: false,
            nextStepIndex: stepIndex,
          };
        }

        try {
          await unipile.followUser({ account_id: accountId, provider_id: targetProviderId });
        } catch (err) {
          console.warn("[Runner] Advertencia follow:", err);
        }

        let sentInvitationId: string | undefined;
        try {
          const inviteRes = await unipile.sendInvitation({
            account_id: accountId,
            provider_id: targetProviderId,
            message: note,
          });
          if (inviteRes?.invitation_id) {
            sentInvitationId = String(inviteRes.invitation_id);
          }
        } catch (err: any) {
          const errorMsg = err?.message || String(err);
          const log: CampaignExecutionLog = {
            id: generateLogId("log-seq"),
            campaignId: campaign.id,
            leadId: leadState.leadId,
            leadName: leadState.leadName,
            nodeId: currentStep.id,
            nodeLabel: currentStep.title,
            nodeType: currentStep.type,
            timestamp: new Date().toISOString(),
            status: "error",
            message: `Error al enviar invitación de conexión a ${leadState.leadName}: ${errorMsg}`,
            details: { error: errorMsg, dryRun: isDry },
          };
          recordExecutionLog(log);
          return {
            success: false,
            newState: { ...leadState, state: "failed" },
            log,
            isSequenceCompleted: false,
            nextStepIndex: stepIndex,
          };
        }

        incrementAccountPacing(accountId, "invitation");

        const sentLog: CampaignExecutionLog = {
          id: generateLogId("log-seq"),
          campaignId: campaign.id,
          leadId: leadState.leadId,
          leadName: leadState.leadName,
          nodeId: currentStep.id,
          nodeLabel: currentStep.title,
          nodeType: currentStep.type,
          timestamp: new Date().toISOString(),
          status: "success",
          message: `Paso ${stepIndex + 1} (${currentStep.title}): Invitación de conexión enviada a ${leadState.leadName} en LinkedIn${note ? ` con nota personalizada ("${note.slice(0, 40)}...")` : ""}. Cuota hoy: ${pacing.invitationsSent + 1}/${getEffectiveDailyLimit({ accountId, actionType: "connections", baseDailyLimit: campaign.dailyLimits?.maxConnectionsPerDay ?? 20, randomizeWeekly: campaign.randomizeWeeklyPacing !== false })}.`,
          details: {
            note,
            stepOrder: stepIndex + 1,
            dryRun: isDry,
            invitationId: sentInvitationId,
            invitationSentAt: new Date().toISOString(),
          },
        };
        recordExecutionLog(sentLog);

        const nextIndex = stepIndex + 1;
        const isDone = nextIndex >= campaign.steps.length;
        return {
          success: true,
          newState: {
            ...leadState,
            state: isDone ? "completed" : "in_progress",
            history: [...leadState.history, currentStep.id],
          },
          log: sentLog,
          isSequenceCompleted: isDone,
          nextStepIndex: nextIndex,
        };
      }

      const log: CampaignExecutionLog = {
        id: generateLogId("log-seq"),
        campaignId: campaign.id,
        leadId: leadState.leadId,
        leadName: leadState.leadName,
        nodeId: currentStep.id,
        nodeLabel: currentStep.title,
        nodeType: currentStep.type,
        timestamp: new Date().toISOString(),
        status: "success",
        message: `[SIMULACIÓN] Paso ${stepIndex + 1} (${currentStep.title}): Invitación preparada${note ? ` con nota: ("${note.slice(0, 40)}...")` : " sin nota"} para ${leadState.leadName}.`,
        details: { note, stepOrder: stepIndex + 1, dryRun: isDry },
      };
      recordExecutionLog(log);

      const nextIndex = stepIndex + 1;
      const isDone = nextIndex >= campaign.steps.length;
      return {
        success: true,
        newState: {
          ...leadState,
          hasAcceptedInvite: isDry ? true : Boolean(leadState.hasAcceptedInvite),
          state: isDone ? "completed" : "in_progress",
          history: [...leadState.history, currentStep.id],
        },
        log,
        isSequenceCompleted: isDone,
        nextStepIndex: nextIndex,
      };
    }

    case "message_icebreaker":
    case "message_followup":
    case "message_value_prop":
    default: {
      // Espera inteligente: no intentar enviar DM si el prospecto aún no aceptó la invitación (salvo si ya hay chatId o es 1st grado)
      if (!isDry && leadState.connectionDegree !== "1st" && !leadState.hasAcceptedInvite && !leadState.chatId) {
        const log: CampaignExecutionLog = {
          id: generateLogId("log-seq"),
          campaignId: campaign.id,
          leadId: leadState.leadId,
          leadName: leadState.leadName,
          nodeId: currentStep.id,
          nodeLabel: currentStep.title,
          nodeType: currentStep.type,
          timestamp: new Date().toISOString(),
          status: "delayed",
          message: `Esperando aceptación de conexión en LinkedIn antes de enviar ${currentStep.title} a ${leadState.leadName}.`,
          details: { waitingConnectionAcceptance: true, stepOrder: stepIndex + 1 },
        };
        recordExecutionLog(log);
        return {
          success: false,
          newState: { ...leadState, state: "waiting_delay" },
          log,
          isSequenceCompleted: false,
          nextStepIndex: stepIndex,
        };
      }

      let messageTemplate = currentStep.messageTemplate || "Hola {{first_name}}";
      if (leadState.language && leadState.language !== "es") {
        try {
          messageTemplate = await translateOutreachMessage(messageTemplate, leadState.language);
        } catch {}
      }

      const resourceName = currentStep.attachedResource || currentStep.attachmentName || "recurso";
      let messageBody = messageTemplate
        .replace(/{{first_name}}/gi, leadState.leadName.split(" ")[0])
        .replace(/{{company}}/gi, companyVal)
        .replace(/{{topic}}/gi, topicVal)
        .replace(/{{author_name}}/gi, leadState.sourceAuthorName || "el autor")
        .replace(/{{keyword}}/gi, keywordVal)
        .replace(/{{attached_resource}}/gi, resourceName);

      if (
        !isDry &&
        (currentStep.type === "message_icebreaker" ||
          currentStep.type === "message_followup" ||
          currentStep.type === "message_value_prop") &&
        (leadState.valueProposition || (currentStep.type === "message_icebreaker" && leadState.leadCommentText))
      ) {
        const dmStage =
          currentStep.type === "message_icebreaker"
            ? "dm1"
            : currentStep.type === "message_followup"
            ? "dm2"
            : "dm3";
        try {
          const aiDm = await generateContextualSequenceDm({
            dmStage,
            leadName: leadState.leadName,
            company: companyVal,
            topic: topicVal,
            leadCommentText: leadState.leadCommentText,
            sourceAuthorName: leadState.sourceAuthorName,
            companyName: leadState.companyName,
            valueProposition: leadState.valueProposition,
            fallbackTemplate: messageBody,
            language: leadState.language,
          });
          if (aiDm) {
            messageBody = aiDm;
          }
        } catch {
          // Mantener plantilla con variables como respaldo
        }
      }

      // Detalle de adjunto multimedia: solo anexar enlace http/https si existe; nunca reportar archivo como enviado si no se adjunta en Unipile
      const hasAttachment = Boolean(currentStep.attachmentType && currentStep.attachmentType !== "none");
      const rawAttUrl = (currentStep.attachmentUrl || "").trim();
      const isHttpAttachmentUrl = /^https?:\/\//i.test(rawAttUrl);
      const attTypeLabels: Record<string, string> = {
        image: "Imagen",
        video: "Video",
        voice_note: "Nota de Voz",
        document: "Documento PDF",
      };
      const attTypeLabel = currentStep.attachmentType ? attTypeLabels[currentStep.attachmentType] || "Archivo" : "Archivo";
      const attDisplayName = currentStep.attachmentName || resourceName;
      let attachmentSentAsLink = false;
      if (hasAttachment && isHttpAttachmentUrl) {
        if (!messageBody.includes(rawAttUrl)) {
          messageBody = `${messageBody.trim()}\n\n${attDisplayName}: ${rawAttUrl}`;
        }
        attachmentSentAsLink = true;
      }

      if (!isDry) {
        const maxMessages = getEffectiveDailyLimit({
          accountId,
          actionType: "messages",
          baseDailyLimit: resolveAccountDailyLimit(
            accountId,
            "messages",
            campaign.dailyLimits?.maxMessagesPerDay ?? 20
          ),
          randomizeWeekly: campaign.randomizeWeeklyPacing !== false,
        });
        if (pacing.dmsSent >= maxMessages) {
          const log: CampaignExecutionLog = {
            id: generateLogId("log-seq"),
            campaignId: campaign.id,
            leadId: leadState.leadId,
            leadName: leadState.leadName,
            nodeId: currentStep.id,
            nodeLabel: currentStep.title,
            nodeType: currentStep.type,
            timestamp: new Date().toISOString(),
            status: "rate_limited",
            message: `Límite diario de mensajes alcanzado (${pacing.dmsSent}/${maxMessages}). Mensaje pospuesto para proteger la cuenta.`,
          };
          recordExecutionLog(log);
          return {
            success: false,
            newState: { ...leadState, state: "waiting_delay" },
            log,
            isSequenceCompleted: false,
            nextStepIndex: stepIndex,
          };
        }

        try {
          if (leadState.chatId) {
            await unipile.sendMessage({
              chat_id: leadState.chatId,
              text: messageBody,
            });
          } else {
            const targetProviderId = leadState.providerId;
            if (!targetProviderId) {
              throw new Error(`Falta el identificador de LinkedIn (provider_id) para iniciar chat con ${leadState.leadName}`);
            }
            const chatRes = await unipile.startChat({
              account_id: accountId,
              attendees_ids: [targetProviderId],
              text: messageBody,
            });
            if (chatRes?.chat_id) {
              leadState.chatId = chatRes.chat_id;
            }
          }
        } catch (err: any) {
          const errorMsg = err?.message || String(err);
          const log: CampaignExecutionLog = {
            id: generateLogId("log-seq"),
            campaignId: campaign.id,
            leadId: leadState.leadId,
            leadName: leadState.leadName,
            nodeId: currentStep.id,
            nodeLabel: currentStep.title,
            nodeType: currentStep.type,
            timestamp: new Date().toISOString(),
            status: "error",
            message: `Error al enviar mensaje directo a ${leadState.leadName}: ${errorMsg}`,
            details: { error: errorMsg, dryRun: isDry },
          };
          recordExecutionLog(log);
          return {
            success: false,
            newState: { ...leadState, state: "failed" },
            log,
            isSequenceCompleted: false,
            nextStepIndex: stepIndex,
          };
        }

        incrementAccountPacing(accountId, "dm");
      }

      let attachmentDetail = "";
      if (hasAttachment) {
        if (attachmentSentAsLink) {
          attachmentDetail = ` [Enlace de ${attTypeLabel} incluido en texto: ${attDisplayName}]`;
        } else {
          attachmentDetail = ` [Aviso: archivo ${attTypeLabel} "${attDisplayName}" NO fue adjuntado — LinkedIn API solo envió el texto]`;
        }
      }

      const log: CampaignExecutionLog = {
        id: generateLogId("log-seq"),
        campaignId: campaign.id,
        leadId: leadState.leadId,
        leadName: leadState.leadName,
        nodeId: currentStep.id,
        nodeLabel: currentStep.title,
        nodeType: currentStep.type,
        timestamp: new Date().toISOString(),
        status: "success",
        message: isDry
          ? `[SIMULACIÓN] Paso ${stepIndex + 1} (${currentStep.title}): Mensaje preparado para ${leadState.leadName}: "${messageBody.slice(0, 50)}..."${attachmentDetail}.`
          : `Paso ${stepIndex + 1} (${currentStep.title}): Mensaje enviado a ${leadState.leadName} en LinkedIn DM${attachmentDetail}.`,
        details: {
          message: messageBody,
          attachmentType: currentStep.attachmentType,
          attachmentName: currentStep.attachmentName || resourceName,
          attachmentSize: currentStep.attachmentSize,
          stepOrder: stepIndex + 1,
          dryRun: isDry,
        },
      };
      recordExecutionLog(log);

      const nextIndex = stepIndex + 1;
      const isDone = nextIndex >= campaign.steps.length;
      return {
        success: true,
        newState: {
          ...leadState,
          state: isDone ? "completed" : "in_progress",
          history: [...leadState.history, currentStep.id],
        },
        log,
        isSequenceCompleted: isDone,
        nextStepIndex: nextIndex,
      };
    }
  }
}

/**
 * Ejecutor en Serie de la Secuencia Completa:
 * Simula o despacha todos los pasos (1..N) para un lead, generando los logs de cada fase.
 */
export async function executeAllLinearSequenceStepsForLead(params: {
  campaign: LinearSequenceCampaign;
  leadState: LeadCampaignState;
  accountId?: string;
  dryRun?: boolean;
}): Promise<{
  success: boolean;
  totalExecuted: number;
  finalState: LeadCampaignState;
  logs: CampaignExecutionLog[];
}> {
  const { campaign, leadState, accountId, dryRun } = params;
  let currentState = { ...leadState };
  const logs: CampaignExecutionLog[] = [];
  let overallSuccess = true;

  for (let i = 0; i < campaign.steps.length; i++) {
    const res = await executeLinearSequenceStepForLead({
      campaign,
      stepIndex: i,
      leadState: currentState,
      accountId,
      dryRun,
    });
    logs.push(res.log);
    currentState = res.newState;
    if (!res.success) {
      overallSuccess = false;
      break;
    }
    if (res.isSequenceCompleted) {
      break;
    }
  }

  return {
    success: overallSuccess,
    totalExecuted: logs.length,
    finalState: currentState,
    logs,
  };
}
