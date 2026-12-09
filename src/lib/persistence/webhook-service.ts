import "server-only";
import { randomUUID } from "node:crypto";
import { getSocialSellingDb } from "./db";
import { createDemoLead, DEMO_WORKSPACE_ID, recordDemoMessage } from "./demo-seed";
import { invalidateAccountsCache } from "@/lib/unipile/accounts-cache";
import type { UnipileWebhookPayload } from "@/lib/unipile/types";
import {
  canonicalPersonKey,
  markProspectStatus,
  resolveRegistryWorkspaceId,
} from "@/lib/prospects/registry";
import { createNotification } from "@/lib/notifications/service";
import { processInboundMessageWithSdr } from "@/lib/sdr/autonomous-engine";

type JsonRecord = Record<string, unknown>;

function getObject(value: unknown): JsonRecord {
  return value && typeof value === "object" ? (value as JsonRecord) : {};
}

function getString(...values: unknown[]): string {
  for (const value of values) if (typeof value === "string" && value.trim()) return value.trim();
  return "";
}

function payloadEventId(payload: UnipileWebhookPayload): string | null {
  const data = getObject(payload.data);
  return getString(payload.event_id, data.event_id, data.id, payload.message_id, data.message_id) || null;
}

function resolveWorkspaceForRemoteAccount(remoteAccountId: string): string {
  if (!remoteAccountId) return "default";
  try {
    const db = getSocialSellingDb();
    const cleanId = remoteAccountId.replace(/^acc-li-/, "").trim();
    const row = db
      .prepare(
        "SELECT workspace_id FROM linkedin_accounts_v2 WHERE unipile_account_id = ? OR id = ? OR id = ? LIMIT 1"
      )
      .get(cleanId, remoteAccountId, `acc-li-${cleanId}`) as { workspace_id?: string } | undefined;
    if (row?.workspace_id) return row.workspace_id;
  } catch {
    // fallback
  }
  return "default";
}

function syncProductionAccountStatus(
  remoteAccountId: string,
  newStatus: string,
  nowIso: string
): void {
  if (!remoteAccountId || !newStatus) return;
  try {
    const db = getSocialSellingDb();
    const cleanId = remoteAccountId.replace(/^acc-li-/, "").trim();
    const rows = db
      .prepare(
        "SELECT id, workspace_id, name, payload_json FROM linkedin_accounts_v2 WHERE unipile_account_id = ? OR id = ? OR id = ?"
      )
      .all(cleanId, remoteAccountId, `acc-li-${cleanId}`) as Array<{
      id: string;
      workspace_id: string;
      name: string;
      payload_json: string;
    }>;

    const isDownStatus = ["CREDENTIALS", "DISCONNECTED", "CHECKPOINT", "STOPPED", "ERROR"].includes(
      newStatus.toUpperCase()
    );

    for (const row of rows) {
      let parsed: Record<string, unknown> = {};
      try {
        parsed = row.payload_json ? JSON.parse(row.payload_json) : {};
      } catch {
        parsed = {};
      }
      parsed.status = newStatus;
      parsed.lastSyncAt = `Actualizado vía webhook (${nowIso})`;
      db.prepare(
        "UPDATE linkedin_accounts_v2 SET status = ?, updated_at = ?, payload_json = ? WHERE id = ?"
      ).run(newStatus, nowIso, JSON.stringify(parsed), row.id);

      if (isDownStatus) {
        createNotification(db, {
          workspaceId: row.workspace_id || "default",
          targetAccountId: cleanId,
          category: "account_disconnected",
          severity: "urgent",
          title: `Cuenta LinkedIn desconectada: ${row.name || "Slot"}`,
          message: `Tu cuenta requiere reconexión (${newStatus}) para continuar con las campañas.`,
          actionUrl: "/linkedin-accounts",
          entityKey: `acc-down:${cleanId}:${newStatus}`,
        });
      }
    }
    invalidateAccountsCache();
  } catch (err) {
    console.warn("[Webhook Persistence] Error actualizando estado de cuenta:", err);
  }
}

function findLeadRowInWorkspace(
  workspaceId: string,
  params: { providerId?: string; profileUrl?: string; name?: string }
): { id: string; full_name: string; stage: string; sequence_status: string; metadata_json: string; linkedin_url: string | null } | null {
  const db = getSocialSellingDb();
  const rows = db
    .prepare(
      "SELECT id, full_name, stage, sequence_status, metadata_json, linkedin_url FROM crm_leads_360 WHERE workspace_id = ?"
    )
    .all(workspaceId) as Array<{
    id: string;
    full_name: string;
    stage: string;
    sequence_status: string;
    metadata_json: string;
    linkedin_url: string | null;
  }>;

  const cleanUrl = (params.profileUrl || "").trim().toLowerCase().replace(/\/+$/, "");
  const cleanName = (params.name || "").trim().toLowerCase();
  const cleanPid = (params.providerId || "").trim();

  for (const r of rows) {
    let meta: Record<string, unknown> = {};
    try {
      meta = r.metadata_json ? JSON.parse(r.metadata_json) : {};
    } catch {
      meta = {};
    }
    if (cleanPid && meta.providerId === cleanPid) return r;
    const rowUrl = (r.linkedin_url || "").trim().toLowerCase().replace(/\/+$/, "");
    if (cleanUrl && rowUrl && (rowUrl === cleanUrl || rowUrl.includes(cleanUrl) || cleanUrl.includes(rowUrl))) {
      return r;
    }
    if (cleanName && r.full_name.trim().toLowerCase() === cleanName) {
      return r;
    }
  }
  return null;
}

function handleProductionInboundMessage(
  workspaceId: string,
  payload: UnipileWebhookPayload,
  nowIso: string
) {
  const db = getSocialSellingDb();
  const data = getObject(payload.data);
  const sender = getObject(payload.sender || data.sender);

  const isSender =
    payload.is_sender !== undefined
      ? Boolean(payload.is_sender)
      : data.is_sender !== undefined
      ? Boolean(data.is_sender)
      : false;
  if (isSender) return;

  const senderName =
    getString(sender.attendee_name, sender.name, data.sender_name) || "Contacto de LinkedIn";
  const senderId = getString(sender.attendee_provider_id, sender.provider_id, data.sender_id);
  const profileUrl = getString(
    sender.attendee_profile_url,
    sender.profile_url,
    data.sender_profile_url
  );
  const body = getString(payload.message, data.message, data.text);
  const messageId = getString(payload.message_id, data.message_id, data.id) || `msg-${Date.now()}`;
  const chatId = getString(payload.chat_id, data.chat_id);
  const sentAt = getString(payload.timestamp, data.timestamp) || nowIso;

  // 1. Stop on Reply automático sobre crm_leads_360 del workspace
  const matchedLead = findLeadRowInWorkspace(workspaceId, {
    providerId: senderId,
    profileUrl,
    name: senderName,
  });

  if (matchedLead) {
    let meta: Record<string, any> = {};
    try {
      meta = matchedLead.metadata_json ? JSON.parse(matchedLead.metadata_json) : {};
    } catch {
      meta = {};
    }
    const timeline = Array.isArray(meta.timeline) ? meta.timeline : [];
    timeline.unshift({
      id: `tl-${Date.now()}`,
      timestamp: sentAt,
      title: "Respuesta recibida en LinkedIn (Stop on Reply)",
      detail: body.slice(0, 180) || "El prospecto respondió por mensaje directo.",
      type: "reply",
    });
    meta.stage = "active_conversation";
    meta.sequenceStatus = "replied";
    meta.hasReplied = true;
    meta.lastActivityAt = sentAt;
    meta.timeline = timeline;
    if (chatId) meta.chatId = chatId;
    if (senderId) meta.providerId = senderId;

    db.prepare(
      `UPDATE crm_leads_360
       SET stage = 'active_conversation',
           sequence_status = 'replied',
           updated_at = ?,
           metadata_json = ?
       WHERE id = ? AND workspace_id = ?`
    ).run(nowIso, JSON.stringify(meta), matchedLead.id, workspaceId);
  }

  const replyPersonKey = canonicalPersonKey(
    profileUrl || matchedLead?.linkedin_url,
    senderId,
    matchedLead?.id
  );
  if (replyPersonKey) {
    const registryWs = resolveRegistryWorkspaceId(db, workspaceId);
    markProspectStatus(db, registryWs, {
      personKey: replyPersonKey,
      fullName: matchedLead?.full_name || senderName,
      linkedinUrl: profileUrl || matchedLead?.linkedin_url,
      providerId: senderId || undefined,
      status: "in_pipeline",
    });
  }

  createNotification(db, {
    workspaceId,
    targetAccountId: getString(payload.account_id, data.account_id) || undefined,
    category: "inbox_message",
    severity: "high",
    title: `Nuevo mensaje de ${senderName}`,
    message: (body || "Nuevo mensaje directo en LinkedIn").slice(0, 140),
    actionUrl: `/inbox?leadName=${encodeURIComponent(senderName)}`,
    entityKey: `msg:${messageId}`,
  });

  // 2. Actualizar o crear conversación en inbox_conversations_v2 del workspace
  const convRows = db
    .prepare("SELECT id, metadata_json FROM inbox_conversations_v2 WHERE workspace_id = ?")
    .all(workspaceId) as Array<{ id: string; metadata_json: string }>;

  let existingConv: { id: string; metadata_json: string } | undefined;
  for (const row of convRows) {
    try {
      const m = JSON.parse(row.metadata_json);
      if (
        (chatId && m.unipileChatId === chatId) ||
        (matchedLead && m.leadId === matchedLead.id) ||
        m.leadName?.trim().toLowerCase() === senderName.trim().toLowerCase()
      ) {
        existingConv = row;
        break;
      }
    } catch {}
  }

  const incomingMsgObj = {
    id: messageId,
    sender: "lead",
    senderId: "lead",
    senderName,
    isSender: false,
    text: body,
    timestamp: sentAt,
  };

  if (existingConv) {
    let meta: Record<string, any> = {};
    try {
      meta = JSON.parse(existingConv.metadata_json);
    } catch {
      meta = {};
    }
    const messages = Array.isArray(meta.messages) ? meta.messages : [];
    if (!messages.some((m: any) => m?.id === messageId)) {
      messages.push(incomingMsgObj);
    }
    meta.unread = true;
    meta.lastMessage = body;
    meta.lastMessageAt = sentAt;
    meta.crmStageId = "active_conversation";
    if (chatId) meta.unipileChatId = chatId;
    const inboundAccId = getString(payload.account_id, data.account_id);
    if (inboundAccId && !meta.accountId) meta.accountId = inboundAccId;
    meta.messages = messages;

    db.prepare(
      `UPDATE inbox_conversations_v2
       SET unipile_chat_id = COALESCE(?, unipile_chat_id),
           crm_stage_id = 'active_conversation',
           unread = 1,
           updated_at = ?,
           metadata_json = ?
       WHERE id = ? AND workspace_id = ?`
    ).run(chatId || null, nowIso, JSON.stringify(meta), existingConv.id, workspaceId);
  } else if (body) {
    const newConvId = chatId ? `conv-${chatId}` : `conv-${randomUUID()}`;
    const inboundAccId = getString(payload.account_id, data.account_id);
    const initials =
      senderName
        .split(/\s+/)
        .map((p) => p[0] || "")
        .join("")
        .slice(0, 2)
        .toUpperCase() || "LI";
    let matchedMeta: Record<string, any> = {};
    if (matchedLead?.metadata_json) {
      try {
        matchedMeta = JSON.parse(matchedLead.metadata_json);
      } catch {}
    }
    const newConvMeta = {
      id: newConvId,
      leadId: matchedLead?.id || "",
      leadName: senderName,
      leadTitle: String(matchedMeta.headline || matchedMeta.title || "Profesional B2B"),
      company: String(matchedMeta.company || ""),
      avatarInitials: initials,
      campaignSource: String(matchedMeta.listName || matchedMeta.activeCampaignName || "LinkedIn Inbound"),
      unipileChatId: chatId || undefined,
      ...(inboundAccId ? { accountId: inboundAccId } : {}),
      crmStage: "4. Conversacion Activa / Interesado",
      crmStageId: "active_conversation",
      unread: true,
      lastMessage: body,
      lastMessageAt: sentAt,
      lastMessageTime: sentAt,
      linkedinUrl: profileUrl || undefined,
      aiSuggestions: [],
      messages: [incomingMsgObj],
    };

    db.prepare(
      `INSERT OR IGNORE INTO inbox_conversations_v2 (
        id, workspace_id, lead_id, lead_name, unipile_chat_id, crm_stage_id, unread, updated_at, metadata_json
      ) VALUES (?, ?, ?, ?, ?, 'active_conversation', 1, ?, ?)`
    ).run(
      newConvId,
      workspaceId,
      matchedLead?.id || "",
      senderName,
      chatId || null,
      nowIso,
      JSON.stringify(newConvMeta)
    );
  }

  // 3. Disparar motor SDR IA autónomo / copiloto en segundo plano (sin bloquear HTTP 200 de Unipile)
  if (body) {
    let leadMeta: Record<string, any> = {};
    if (matchedLead?.metadata_json) {
      try {
        leadMeta = JSON.parse(matchedLead.metadata_json);
      } catch {}
    }

    let historyTurns: Array<{ sender: string; text: string; timestamp?: string }> = [];
    if (existingConv) {
      try {
        const existingMeta = JSON.parse(existingConv.metadata_json);
        if (Array.isArray(existingMeta.messages)) {
          historyTurns = existingMeta.messages.slice(-10).map((m: any) => ({
            sender: String(m?.sender || "lead"),
            text: String(m?.text || m?.body || ""),
            timestamp: typeof m?.timestamp === "string" ? m.timestamp : undefined,
          }));
        }
      } catch {}
    } else {
      historyTurns = [{ sender: "lead", text: body, timestamp: sentAt }];
    }

    const inboundAccId = getString(payload.account_id, data.account_id);
    void processInboundMessageWithSdr({
      workspaceId,
      accountId: inboundAccId || undefined,
      chatId: chatId || undefined,
      conversationId: existingConv?.id || (chatId ? `conv-${chatId}` : undefined),
      leadId: matchedLead?.id,
      senderName: matchedLead?.full_name || senderName,
      senderHeadline: typeof leadMeta.headline === "string" ? leadMeta.headline : undefined,
      senderCompany: typeof leadMeta.company === "string" ? leadMeta.company : undefined,
      senderLocation: typeof leadMeta.location === "string" ? leadMeta.location : undefined,
      inboundText: body,
      conversationHistory: historyTurns,
    }).catch((err) => console.warn("[Webhook SDR] Error procesando mensaje entrante:", err));
  }
}

function handleProductionAcceptedInvitation(
  workspaceId: string,
  payload: UnipileWebhookPayload,
  nowIso: string
) {
  const db = getSocialSellingDb();
  const data = getObject(payload.data);
  const providerId = getString(
    payload.user_provider_id,
    data.user_provider_id,
    data.provider_id,
    data.user_id
  );
  const profileUrl = getString(payload.user_profile_url, data.user_profile_url, data.profile_url);
  const name = getString(payload.sender?.name, data.sender_name);

  const matched = findLeadRowInWorkspace(workspaceId, { providerId, profileUrl, name });
  if (!matched) return;

  let meta: Record<string, any> = {};
  try {
    meta = matched.metadata_json ? JSON.parse(matched.metadata_json) : {};
  } catch {
    meta = {};
  }

  const nextStage =
    matched.stage === "lead_captured" || matched.stage === "in_sequence"
      ? "connected_material_sent"
      : matched.stage;

  const timeline = Array.isArray(meta.timeline) ? meta.timeline : [];
  timeline.unshift({
    id: `tl-${Date.now()}`,
    timestamp: nowIso,
    title: "Invitación aceptada en LinkedIn",
    detail: "El prospecto ahora es contacto de 1er grado.",
    type: "connection",
  });

  meta.stage = nextStage;
  meta.hasAcceptedInvite = true;
  meta.connectionDegree = "1st";
  meta.lastActivityAt = nowIso;
  meta.timeline = timeline;
  if (providerId) meta.providerId = providerId;

  db.prepare(
    `UPDATE crm_leads_360
     SET stage = ?,
         updated_at = ?,
         metadata_json = ?
     WHERE id = ? AND workspace_id = ?`
  ).run(nextStage, nowIso, JSON.stringify(meta), matched.id, workspaceId);

  createNotification(db, {
    workspaceId,
    category: "lead_signal",
    severity: "success",
    title: `${matched.full_name} aceptó tu invitación`,
    message: "Ahora es contacto de 1er grado y puede recibir tus mensajes.",
    actionUrl: "/leads",
    entityKey: `accept:${matched.id}`,
  });
}

function handleProductionCommentReceived(
  workspaceId: string,
  payload: UnipileWebhookPayload,
  nowIso: string
) {
  const db = getSocialSellingDb();
  const data = getObject(payload.data);
  const sender = getObject(payload.sender || data.sender);
  const commentText = getString(payload.message, data.text, data.message);
  if (!commentText) return;

  const authorName =
    getString(sender.attendee_name, sender.name, data.sender_name) || "Comentarista LinkedIn";
  const authorHeadline =
    getString(sender.headline as string, data.headline) || "Profesional B2B";
  const authorId = getString(sender.attendee_provider_id, sender.provider_id, data.sender_id);
  const profileUrl = getString(
    sender.attendee_profile_url,
    sender.profile_url,
    data.sender_profile_url
  );
  const postId = getString(payload.post_id, data.post_id);

  // Verificar si el post en viral_posts tiene keyword personalizada
  let customKeyword = "";
  let postTitle = getString(payload.post_title as string) || "Publicación LinkedIn";
  if (postId) {
    try {
      const postRow = db
        .prepare(
          "SELECT title, lead_magnet_keyword FROM viral_posts WHERE workspace_id = ? AND (linkedin_post_id = ? OR id = ?) LIMIT 1"
        )
        .get(workspaceId, postId, postId) as
        | { title?: string; lead_magnet_keyword?: string }
        | undefined;
      if (postRow) {
        if (postRow.title) postTitle = postRow.title;
        if (postRow.lead_magnet_keyword) customKeyword = postRow.lead_magnet_keyword.trim();
      }
    } catch {}
  }

  const matchedKeyword = customKeyword
    ? commentText.toLowerCase().includes(customKeyword.toLowerCase())
    : /(SISTEMA|INFO|GUIA|QUIERO|INTERESA)/i.test(commentText);

  if (!matchedKeyword) return;

  const existing = findLeadRowInWorkspace(workspaceId, {
    providerId: authorId,
    profileUrl,
    name: authorName,
  });

  if (existing) {
    let meta: Record<string, any> = {};
    try {
      meta = existing.metadata_json ? JSON.parse(existing.metadata_json) : {};
    } catch {}
    const timeline = Array.isArray(meta.timeline) ? meta.timeline : [];
    timeline.unshift({
      id: `tl-${Date.now()}`,
      timestamp: nowIso,
      title: `Comentó keyword en post (${customKeyword || "Signal Radar"})`,
      detail: commentText.slice(0, 180),
      type: "signal",
    });
    meta.timeline = timeline;
    meta.lastActivityAt = nowIso;
    if (authorId && !meta.providerId) meta.providerId = authorId;
    db.prepare("UPDATE crm_leads_360 SET updated_at = ?, metadata_json = ? WHERE id = ? AND workspace_id = ?").run(
      nowIso,
      JSON.stringify(meta),
      existing.id,
      workspaceId
    );
  } else {
    const leadId = `lead-sig-${randomUUID()}`;
    const meta = {
      id: leadId,
      fullName: authorName,
      title: authorHeadline,
      headline: authorHeadline,
      linkedinUrl: profileUrl || "",
      providerId: authorId || undefined,
      signalLevel: "level_1",
      signalSource: `Post: ${postTitle}`,
      commentText: commentText.slice(0, 300),
      keywordMatched: customKeyword || "SISTEMA",
      stage: "lead_captured",
      sequenceStatus: "pending",
      intentScore: 88,
      createdAt: nowIso,
      timeline: [
        {
          id: `tl-${Date.now()}`,
          timestamp: nowIso,
          title: `Captado por comentario (${customKeyword || "Signal Radar"})`,
          detail: commentText.slice(0, 180),
          type: "signal",
        },
      ],
    };
    db.prepare(
      `INSERT INTO crm_leads_360 (
        id, workspace_id, full_name, linkedin_url, stage, sequence_status, intent_score, language, created_at, updated_at, metadata_json
      ) VALUES (?, ?, ?, ?, 'lead_captured', 'pending', 88, 'es', ?, ?, ?)`
    ).run(leadId, workspaceId, authorName, profileUrl || null, nowIso, nowIso, JSON.stringify(meta));
  }

  const pKey = canonicalPersonKey(profileUrl, authorId, existing?.id);
  if (pKey) {
    const registryWs = resolveRegistryWorkspaceId(db, workspaceId);
    markProspectStatus(db, registryWs, {
      personKey: pKey,
      fullName: authorName,
      linkedinUrl: profileUrl || undefined,
      providerId: authorId || undefined,
      status: "in_pipeline",
    });
  }

  createNotification(db, {
    workspaceId,
    category: "lead_signal",
    severity: "high",
    title: `Lead captado en post: ${authorName}`,
    message: `"${commentText.slice(0, 110)}"`,
    actionUrl: "/leads",
    entityKey: `comment:${postId || "post"}:${authorId || authorName}`,
  });
}

export function persistUnipileEvent(payload: UnipileWebhookPayload, result: JsonRecord) {
  const db = getSocialSellingDb();
  const event = getString(payload.event) || "unknown";
  const externalEventId = payloadEventId(payload);
  const eventId = `webhook-${randomUUID()}`;

  if (process.env.INHUBFLOW_DEMO_PERSISTENCE === "true") {
    const insert = db
      .prepare(
        `INSERT OR IGNORE INTO webhook_events
        (id, workspace_id, provider, external_event_id, event_type, payload_json, result_json, status, processed_at)
        VALUES (?, ?, 'unipile', ?, ?, ?, ?, 'processed', datetime('now'))`
      )
      .run(
        eventId,
        DEMO_WORKSPACE_ID,
        externalEventId,
        event,
        JSON.stringify(payload),
        JSON.stringify(result)
      );
    if (!insert.changes) return { persisted: true, duplicate: true };

    const accountId = getString(payload.account_id, getObject(payload.data).account_id);
    if (accountId && accountId !== "demo-unipile-account") {
      db.prepare(
        "UPDATE webhook_events SET status = 'ignored', error_message = 'Account is not part of the demo workspace' WHERE id = ?"
      ).run(eventId);
      return { persisted: true, duplicate: false };
    }

    const data = getObject(payload.data);
    const sender = getObject(payload.sender || data.sender);
    const senderName =
      getString(sender.attendee_name, sender.name, data.sender_name) || "Contacto de demostracion";
    const senderId = getString(sender.attendee_provider_id, sender.provider_id, data.sender_id);
    const profileUrl = getString(
      sender.attendee_profile_url,
      sender.profile_url,
      data.sender_profile_url
    );
    const eventType = event.toLowerCase();

    if (eventType === "comment_received" || eventType === "new_comment_received") {
      const comment = getString(payload.message, data.text, data.message);
      if (/(SISTEMA|INFO|GUIA|QUIERO|INTERESA)/i.test(comment)) {
        createDemoLead(db, {
          name: senderName,
          headline: getString(sender.headline, data.headline),
          profileUrl,
          providerId: senderId || undefined,
          source: "comment",
        });
      }
    }

    if (eventType === "message_received" || eventType === "chat_updated") {
      const body = getString(payload.message, data.message, data.text);
      const messageId = getString(payload.message_id, data.message_id, data.id);
      const chatId = getString(payload.chat_id, data.chat_id);
      if (body && messageId && chatId) {
        const { leadId, conversationId } = createDemoLead(db, {
          name: senderName,
          profileUrl,
          providerId: senderId || undefined,
          source: "message",
        });
        if (conversationId) {
          recordDemoMessage(db, {
            conversationId,
            externalMessageId: messageId,
            direction: "inbound",
            senderName,
            body,
            sentAt: getString(payload.timestamp, data.timestamp) || new Date().toISOString(),
          });
          db.prepare(
            "UPDATE conversations SET external_chat_id = ? WHERE id = ? AND workspace_id = ?"
          ).run(chatId, conversationId, DEMO_WORKSPACE_ID);
        }
        db.prepare("UPDATE leads SET stage = 'conversation' WHERE id = ? AND workspace_id = ?").run(
          leadId,
          DEMO_WORKSPACE_ID
        );
      }
    }

    return { persisted: true, duplicate: false };
  }

  // Persistencia Multi-Tenant en Producción Real
  const data = getObject(payload.data);
  const remoteAccountId = getString(
    payload.AccountStatus?.account_id,
    payload.account_id,
    data.account_id
  );
  const workspaceId = resolveWorkspaceForRemoteAccount(remoteAccountId);
  const nowIso = new Date().toISOString();

  const insert = db
    .prepare(
      `INSERT OR IGNORE INTO webhook_events
      (id, workspace_id, provider, external_event_id, event_type, payload_json, result_json, status, processed_at)
      VALUES (?, ?, 'unipile', ?, ?, ?, ?, 'processed', datetime('now'))`
    )
    .run(
      eventId,
      workspaceId,
      externalEventId,
      event,
      JSON.stringify(payload),
      JSON.stringify(result)
    );
  if (!insert.changes) return { persisted: true, duplicate: true };

  const eventType = event.toLowerCase();
  const accountStatusUpdated = result.accountStatusUpdated as
    | { accountId?: string; status?: string }
    | undefined;

  if (accountStatusUpdated?.status) {
    syncProductionAccountStatus(
      accountStatusUpdated.accountId || remoteAccountId,
      accountStatusUpdated.status,
      nowIso
    );
  } else if (eventType === "message_received" || eventType === "chat_updated") {
    handleProductionInboundMessage(workspaceId, payload, nowIso);
  } else if (eventType === "invitation_accepted" || eventType === "new_relation") {
    handleProductionAcceptedInvitation(workspaceId, payload, nowIso);
  } else if (eventType === "comment_received" || eventType === "new_comment_received") {
    handleProductionCommentReceived(workspaceId, payload, nowIso);
  }

  return { persisted: true, duplicate: false, workspaceId };
}

export function listDemoInbox() {
  const db = getSocialSellingDb();
  return db
    .prepare(
      `SELECT c.id, c.external_chat_id AS chatId, c.last_message AS lastMessage,
        c.last_message_at AS lastMessageAt, c.unread, l.id AS leadId, l.full_name AS leadName,
        l.headline, l.stage
      FROM conversations c LEFT JOIN leads l ON l.id = c.lead_id
      WHERE c.workspace_id = ? ORDER BY c.last_message_at DESC`
    )
    .all(DEMO_WORKSPACE_ID);
}

export function listDemoLeads() {
  return getSocialSellingDb()
    .prepare(
      `SELECT id, full_name AS fullName, headline, profile_url AS profileUrl,
        source, stage, created_at AS createdAt FROM leads WHERE workspace_id = ? ORDER BY created_at DESC`
    )
    .all(DEMO_WORKSPACE_ID);
}

export function listDemoMessages(conversationId: string) {
  return getSocialSellingDb()
    .prepare(
      `SELECT id, external_message_id AS externalMessageId,
        direction, sender_name AS senderName, body, sent_at AS sentAt
      FROM conversation_messages WHERE workspace_id = ? AND conversation_id = ? ORDER BY sent_at ASC`
    )
    .all(DEMO_WORKSPACE_ID, conversationId);
}

export function createDemoInboundMessage(input: {
  senderName: string;
  message: string;
  providerId: string;
  chatId: string;
  messageId: string;
}) {
  const db = getSocialSellingDb();
  const { leadId, conversationId } = createDemoLead(db, {
    name: input.senderName,
    providerId: input.providerId,
    source: "message",
  });
  if (!conversationId) throw new Error("No se pudo crear la conversacion de demostracion");
  db.prepare("UPDATE conversations SET external_chat_id = ? WHERE id = ? AND workspace_id = ?").run(
    input.chatId,
    conversationId,
    DEMO_WORKSPACE_ID
  );
  recordDemoMessage(db, {
    conversationId,
    externalMessageId: input.messageId,
    direction: "inbound",
    senderName: input.senderName,
    body: input.message,
    sentAt: new Date().toISOString(),
  });
  db.prepare("UPDATE leads SET stage = 'conversation' WHERE id = ? AND workspace_id = ?").run(
    leadId,
    DEMO_WORKSPACE_ID
  );
  return { leadId, conversationId };
}

export function advanceDemoLeadForAcceptedInvitation(input: {
  name: string;
  providerId: string;
  profileUrl?: string;
}) {
  if (process.env.INHUBFLOW_DEMO_PERSISTENCE !== "true") return { updated: false };
  const db = getSocialSellingDb();
  const lead = db
    .prepare("SELECT id FROM leads WHERE workspace_id = ? AND provider_id = ?")
    .get(DEMO_WORKSPACE_ID, input.providerId) as { id: string } | undefined;
  if (!lead) return { updated: false };
  db.prepare(
    "UPDATE leads SET stage = 'connected', updated_at = datetime('now') WHERE workspace_id = ? AND id = ?"
  ).run(DEMO_WORKSPACE_ID, lead.id);
  return { updated: true, leadId: lead.id };
}

export function getDemoWebhookEvents(limit = 50) {
  return getSocialSellingDb()
    .prepare(
      `SELECT id, event_type AS event, external_event_id AS externalEventId,
        status, attempts, received_at AS receivedAt, processed_at AS processedAt, error_message AS error
      FROM webhook_events WHERE workspace_id = ? ORDER BY received_at DESC LIMIT ?`
    )
    .all(DEMO_WORKSPACE_ID, limit);
}

export function clearDemoPersistence() {
  const db = getSocialSellingDb();
  db.transaction(() => {
    db.prepare("DELETE FROM webhook_events WHERE workspace_id = ?").run(DEMO_WORKSPACE_ID);
    db.prepare("DELETE FROM conversation_messages WHERE workspace_id = ?").run(DEMO_WORKSPACE_ID);
    db.prepare("DELETE FROM conversations WHERE workspace_id = ?").run(DEMO_WORKSPACE_ID);
    db.prepare("DELETE FROM leads WHERE workspace_id = ?").run(DEMO_WORKSPACE_ID);
  })();
}
