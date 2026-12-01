import "server-only";
import { getSocialSellingDb } from "@/lib/persistence/db";

export interface StoredAgentMessage {
  id: string;
  sender: "user" | "bot";
  text: string;
  cards?: Array<{ type: string; data: Record<string, unknown> }>;
  attachmentName?: string;
  attachmentSize?: string;
  timestamp: string;
  createdAt: number;
}

export interface StoredAgentSession {
  id: string;
  title: string;
  locale: string;
  createdAt: number;
  updatedAt: number;
  messages: StoredAgentMessage[];
}

const MAX_SESSIONS_PER_USER = 30;
const MAX_MESSAGES_PER_SESSION = 80;

export function listAgentSessions(
  workspaceId: string,
  userId: string
): StoredAgentSession[] {
  const db = getSocialSellingDb();
  const sessionRows = db
    .prepare(
      `SELECT id, title, locale, created_at, updated_at
       FROM agent_sessions_v1
       WHERE workspace_id = ? AND user_id = ?
       ORDER BY updated_at DESC
       LIMIT ?`
    )
    .all(workspaceId, userId, MAX_SESSIONS_PER_USER) as Array<{
    id: string;
    title: string;
    locale: string;
    created_at: number;
    updated_at: number;
  }>;

  const msgStmt = db.prepare(
    `SELECT id, sender, text, cards_json, meta_json, created_at
     FROM agent_messages_v1
     WHERE session_id = ?
     ORDER BY created_at ASC
     LIMIT ?`
  );

  return sessionRows.map((s) => {
    const msgRows = msgStmt.all(s.id, MAX_MESSAGES_PER_SESSION) as Array<{
      id: string;
      sender: "user" | "bot";
      text: string;
      cards_json: string | null;
      meta_json: string | null;
      created_at: number;
    }>;

    const messages: StoredAgentMessage[] = msgRows.map((m) => {
      let cards: Array<{ type: string; data: Record<string, unknown> }> | undefined;
      let meta: Record<string, unknown> = {};
      if (m.cards_json) {
        try {
          const parsed = JSON.parse(m.cards_json);
          if (Array.isArray(parsed)) cards = parsed;
        } catch {}
      }
      if (m.meta_json) {
        try {
          meta = JSON.parse(m.meta_json);
        } catch {}
      }
      return {
        id: m.id,
        sender: m.sender,
        text: m.text,
        cards,
        attachmentName: typeof meta.attachmentName === "string" ? meta.attachmentName : undefined,
        attachmentSize: typeof meta.attachmentSize === "string" ? meta.attachmentSize : undefined,
        timestamp:
          typeof meta.timestamp === "string"
            ? meta.timestamp
            : new Date(m.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
        createdAt: m.created_at,
      };
    });

    return {
      id: s.id,
      title: s.title,
      locale: s.locale,
      createdAt: s.created_at,
      updatedAt: s.updated_at,
      messages,
    };
  });
}

export function upsertAgentSessionMessage(params: {
  sessionId: string;
  workspaceId: string;
  userId: string;
  locale: string;
  titleHint?: string;
  message: {
    id: string;
    sender: "user" | "bot";
    text: string;
    cards?: unknown[];
    attachmentName?: string;
    attachmentSize?: string;
    timestamp?: string;
  };
}): void {
  const db = getSocialSellingDb();
  const now = Date.now();
  const existing = db
    .prepare("SELECT id, title FROM agent_sessions_v1 WHERE id = ? AND workspace_id = ? AND user_id = ?")
    .get(params.sessionId, params.workspaceId, params.userId) as
    | { id: string; title: string }
    | undefined;

  if (!existing) {
    const cleanTitle = (params.titleHint || params.message.text || "Nueva conversación")
      .trim()
      .replace(/\s+/g, " ")
      .slice(0, 52);
    db.prepare(
      `INSERT INTO agent_sessions_v1 (id, workspace_id, user_id, title, locale, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(
      params.sessionId,
      params.workspaceId,
      params.userId,
      cleanTitle || "Nueva conversación",
      params.locale,
      now,
      now
    );
  } else {
    db.prepare("UPDATE agent_sessions_v1 SET updated_at = ? WHERE id = ?").run(now, params.sessionId);
  }

  const meta = {
    attachmentName: params.message.attachmentName,
    attachmentSize: params.message.attachmentSize,
    timestamp:
      params.message.timestamp ||
      new Date(now).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
  };

  db.prepare(
    `INSERT OR REPLACE INTO agent_messages_v1
     (id, session_id, workspace_id, sender, text, cards_json, meta_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    params.message.id,
    params.sessionId,
    params.workspaceId,
    params.message.sender,
    params.message.text || "",
    params.message.cards && params.message.cards.length > 0
      ? JSON.stringify(params.message.cards)
      : null,
    JSON.stringify(meta),
    now
  );
}

export function getSessionHistoryForModel(
  sessionId: string,
  workspaceId: string,
  userId: string,
  limit = 24
): Array<{ sender: "user" | "bot"; text: string }> {
  const db = getSocialSellingDb();
  const owner = db
    .prepare("SELECT id FROM agent_sessions_v1 WHERE id = ? AND workspace_id = ? AND user_id = ?")
    .get(sessionId, workspaceId, userId);
  if (!owner) return [];

  const rows = db
    .prepare(
      `SELECT sender, text, cards_json
       FROM agent_messages_v1
       WHERE session_id = ?
       ORDER BY created_at DESC
       LIMIT ?`
    )
    .all(sessionId, limit) as Array<{
    sender: "user" | "bot";
    text: string;
    cards_json: string | null;
  }>;

  return rows.reverse().map((r) => {
    let extra = "";
    if (r.cards_json) {
      try {
        const cards = JSON.parse(r.cards_json) as Array<{ type?: string; data?: Record<string, any> }>;
        extra = cards
          .map((c) => {
            if (c?.type === "approval" && c.data?.approval?.preview) {
              return `[Borrador ${String(c.data.approval.type || "post")}]: ${String(
                c.data.approval.preview
              ).slice(0, 700)}`;
            }
            if (c?.type === "profile_verify" && Array.isArray(c.data?.candidates) && c.data.candidates[0]) {
              const p = c.data.candidates[0];
              return `[Perfil mostrado]: ${p.name} - ${p.headline}`;
            }
            return "";
          })
          .filter(Boolean)
          .join("\n");
      } catch {}
    }
    return {
      sender: r.sender,
      text: [r.text, extra].filter(Boolean).join("\n"),
    };
  });
}

export function deleteAgentSession(
  sessionId: string,
  workspaceId: string,
  userId: string
): boolean {
  const db = getSocialSellingDb();
  const info = db
    .prepare("DELETE FROM agent_sessions_v1 WHERE id = ? AND workspace_id = ? AND user_id = ?")
    .run(sessionId, workspaceId, userId);
  return info.changes > 0;
}
