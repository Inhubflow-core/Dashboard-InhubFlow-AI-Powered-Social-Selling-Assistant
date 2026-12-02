import type { BotLocale } from "@/lib/bot/i18n";
import { getSocialSellingDb } from "@/lib/persistence/db";
import { INITIAL_KNOWLEDGE_SOURCES } from "@/lib/sdr/knowledge-data";
import type { KnowledgeSource, SdrAgentConfig } from "@/lib/sdr/types";
import { unipile } from "@/lib/unipile/client";
import { getStoredAccounts } from "@/lib/unipile/store";
import type { UnipilePostItem, UnipileProfile, UnipileSearchPerson } from "@/lib/unipile/types";

export interface VerifiedPersonCandidate {
  providerId: string;
  publicIdentifier?: string;
  name: string;
  headline: string;
  company?: string;
  location?: string;
  pictureUrl?: string;
  profileUrl?: string;
  networkDistance: "FIRST_DEGREE" | "SECOND_DEGREE" | "THIRD_DEGREE" | "OUT_OF_NETWORK" | "UNKNOWN";
  pendingInvitation?: boolean;
}

export interface ApprovalActionPayload {
  type: "post" | "connection" | "comment" | "message";
  preview: string;
  title?: string;
  targetName?: string;
  targetHeadline?: string;
  targetProviderId?: string;
  targetPublicIdentifier?: string;
  targetProfileUrl?: string;
  targetPostId?: string;
  targetPostSnippet?: string;
  networkDistance?: string;
  scheduledAt?: string;
}

export function toSdrScopedKey(workspaceId: string, logicalKey: string): string {
  const ws = (workspaceId || "default").trim() || "default";
  return ws === "default" ? logicalKey : `${ws}:${logicalKey}`;
}

/**
 * Lee los documentos aprobados de la Base de Conocimiento y la configuración completa
 * del Asistente SDR IA (SQLite sdr_state_v2) aislados por workspace_id.
 */
export function getApprovedKnowledgeContext(workspaceId = "default"): {
  hasCustomKnowledge: boolean;
  companyName: string | null;
  contextText: string;
  sdrConfig: Partial<SdrAgentConfig> | null;
  sdrConfigSummary: string;
} {
  const ws = (workspaceId || "default").trim() || "default";
  let docs: KnowledgeSource[] = [];
  let sdrConfig: Partial<SdrAgentConfig> | null = null;

  try {
    const db = getSocialSellingDb();
    const kbKey = toSdrScopedKey(ws, "knowledge");
    const kbRow = db
      .prepare("SELECT payload_json FROM sdr_state_v2 WHERE key = ? AND workspace_id = ?")
      .get(kbKey, ws) as { payload_json: string } | undefined;

    if (kbRow?.payload_json) {
      const parsed = JSON.parse(kbRow.payload_json);
      if (Array.isArray(parsed)) {
        docs = parsed;
      }
    }

    const cfgKey = toSdrScopedKey(ws, "config");
    const cfgRow = db
      .prepare("SELECT payload_json FROM sdr_state_v2 WHERE key = ? AND workspace_id = ?")
      .get(cfgKey, ws) as { payload_json: string } | undefined;

    if (cfgRow?.payload_json) {
      const parsedCfg = JSON.parse(cfgRow.payload_json);
      if (parsedCfg && typeof parsedCfg === "object") {
        sdrConfig = parsedCfg as Partial<SdrAgentConfig>;
      }
    }
  } catch {}

  const approved = docs.filter((d) => d && d.status === "approved");
  const customDocs = approved.filter(
    (d) =>
      String(d.id || "").startsWith("kb-copilot-") ||
      String(d.id || "").startsWith("kb-custom-") ||
      !["kb-01", "kb-02", "kb-03", "kb-04", "kb-05"].includes(String(d.id || ""))
  );

  const effectiveDocs = approved.length > 0 ? approved : INITIAL_KNOWLEDGE_SOURCES;
  let companyName: string | null = null;
  const companyDoc = customDocs.find((d) => d.category === "company") || customDocs[0];
  if (companyDoc?.title) {
    const m = companyDoc.title.match(/:\s*(.+)$/);
    companyName = m ? m[1].trim() : companyDoc.title;
  }

  const contextText = effectiveDocs
    .map(
      (d) =>
        `### [${(d.category || "COMPANY").toUpperCase()}] ${d.title}\n${String(d.content || "").trim()}`
    )
    .join("\n\n")
    .slice(0, 14000);

  const cfgLines: string[] = [];
  if (sdrConfig) {
    if (sdrConfig.mode) cfgLines.push(`- Modo SDR activo: ${sdrConfig.mode}`);
    if (typeof sdrConfig.confidenceThreshold === "number") {
      cfgLines.push(`- Umbral de confianza mínimo: ${Math.round(sdrConfig.confidenceThreshold * 100)}%`);
    }
    if (sdrConfig.conversionGoalType) {
      cfgLines.push(`- Objetivo de conversión: ${sdrConfig.conversionGoalType}`);
    }
    const effectiveLink = (sdrConfig.bookingLink || sdrConfig.targetUrl || "").trim();
    if (effectiveLink) {
      cfgLines.push(
        `- Enlace oficial de agenda/conversión (${sdrConfig.targetUrlTitle || "CTA"}): ${effectiveLink}`
      );
    }
    if (sdrConfig.ctaPitchText && sdrConfig.ctaPitchText.trim()) {
      cfgLines.push(`- Pitch / CTA configurado: ${sdrConfig.ctaPitchText.trim()}`);
    }
    if (sdrConfig.handoffEmail && sdrConfig.handoffEmail.trim()) {
      cfgLines.push(`- Email de escalamiento humano (Handoff): ${sdrConfig.handoffEmail.trim()}`);
    }
    if (sdrConfig.companyContext && sdrConfig.companyContext.trim()) {
      cfgLines.push(`- Contexto de empresa SDR: ${sdrConfig.companyContext.trim().slice(0, 1200)}`);
    }
    if (sdrConfig.customInstructions && sdrConfig.customInstructions.trim()) {
      cfgLines.push(`- Instrucciones personalizadas del SDR: ${sdrConfig.customInstructions.trim().slice(0, 1200)}`);
    }
  }

  return {
    hasCustomKnowledge: customDocs.length > 0 || Boolean(sdrConfig?.companyContext || sdrConfig?.customInstructions),
    companyName,
    contextText,
    sdrConfig,
    sdrConfigSummary: cfgLines.length > 0 ? cfgLines.join("\n") : "Configuración SDR por defecto (aún sin personalizar).",
  };
}

function isAccountHealthy(acc: { status?: string; sources?: Array<{ status?: string }> }): boolean {
  if (!acc) return false;
  const st = String(acc.status || "").toUpperCase();
  if (st === "OK" || st === "CONNECTED" || st === "ACTIVE" || st === "RUNNING") return true;
  if (
    Array.isArray(acc.sources) &&
    acc.sources.some((s) => {
      const sst = String(s?.status || "").toUpperCase();
      return sst === "OK" || sst === "CONNECTED" || sst === "RUNNING";
    })
  ) {
    return true;
  }
  return false;
}

function cleanUnipileId(id?: string): string {
  return (id || "").replace(/^acc-li-/, "").trim();
}

/**
 * Resuelve la cuenta de LinkedIn activa aislada estrictamente por workspace_id.
 */
export async function resolveActiveLinkedInAccount(workspaceId?: string): Promise<{
  accountId: string | null;
  accountName: string;
  isSandbox: boolean;
}> {
  const scopedWs = (workspaceId || "").trim();

  // 1. Priorizar siempre las cuentas pertenecientes al workspace_id del usuario
  try {
    const db = getSocialSellingDb();
    const rows = scopedWs
      ? (db
          .prepare(
            "SELECT id, name, status, payload_json FROM linkedin_accounts_v2 WHERE workspace_id = ? ORDER BY updated_at DESC"
          )
          .all(scopedWs) as Array<{ id: string; name: string; status: string; payload_json: string }>)
      : (db
          .prepare("SELECT id, name, status, payload_json FROM linkedin_accounts_v2 ORDER BY updated_at DESC")
          .all() as Array<{ id: string; name: string; status: string; payload_json: string }>);

    for (const r of rows) {
      let unipileId = r.id;
      let status = r.status;
      try {
        const p = JSON.parse(r.payload_json);
        if (p?.unipileAccountId) unipileId = String(p.unipileAccountId);
        if (p?.status) status = String(p.status);
      } catch {}
      if (isAccountHealthy({ status })) {
        return {
          accountId: cleanUnipileId(unipileId),
          accountName: r.name || "LinkedIn",
          isSandbox: unipile.isSandboxMode(),
        };
      }
    }

    // Si es un workspace de cliente específico (no default) y no tiene cuenta activa en BD, NO filtrar cuentas ajenas de Unipile
    if (scopedWs && scopedWs !== "default") {
      return {
        accountId: null,
        accountName: "LinkedIn",
        isSandbox: unipile.isSandboxMode(),
      };
    }
  } catch {}

  // 2. Fallback a Unipile directo solo para workspace default o contexto sin scope
  if (unipile.isConfigured()) {
    try {
      const res = await unipile.listAccounts();
      const linkedinAccounts = (res.items || []).filter(
        (a) => String(a.type || a.provider || "LINKEDIN").toUpperCase() === "LINKEDIN"
      );
      const healthy = linkedinAccounts.find(isAccountHealthy) || linkedinAccounts[0];
      if (healthy?.id) {
        return {
          accountId: cleanUnipileId(healthy.id),
          accountName: healthy.name || "LinkedIn",
          isSandbox: false,
        };
      }
    } catch (err) {
      console.warn("[Bot Agent] Error listando cuentas Unipile:", err);
    }
  }

  const stored = getStoredAccounts();
  const healthyStored = stored.find((a) => a.status === "OK") || stored[0];
  if (healthyStored) {
    return {
      accountId: cleanUnipileId(healthyStored.unipileAccountId || healthyStored.id),
      accountName: healthyStored.name || "LinkedIn",
      isSandbox: unipile.isSandboxMode(),
    };
  }

  return {
    accountId: null,
    accountName: "LinkedIn",
    isSandbox: unipile.isSandboxMode(),
  };
}

export function getCandidateGeminiModels(preferFast = false): string[] {
  const configured = (process.env.GEMINI_MODEL || "").trim();
  const fallbacks = (process.env.GEMINI_FALLBACK_MODELS || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  // Modelos verificados con baja latencia y disponibilidad estable primero
  const ordered = preferFast
    ? [
        "gemini-3.1-flash-lite",
        "gemini-flash-lite-latest",
        "gemini-3.5-flash-lite",
        "gemini-3-flash-preview",
        configured,
        ...fallbacks,
      ]
    : [
        "gemini-3-flash-preview",
        "gemini-3.1-flash-lite",
        "gemini-flash-lite-latest",
        "gemini-3.5-flash-lite",
        configured,
        ...fallbacks,
      ];

  // Excluir modelos deprecados que retornan 404 para claves nuevas
  const deprecated = new Set(["gemini-2.5-flash", "gemini-2.5-flash-lite", "gemini-2.0-flash"]);
  return Array.from(new Set(ordered.filter((m) => Boolean(m) && !deprecated.has(m))));
}

export interface GeminiPart {
  text?: string;
  inline_data?: {
    mime_type: string;
    data: string;
  };
}

export interface GeminiTurn {
  role: "user" | "model";
  parts: GeminiPart[];
}

/**
 * Invoca Google Gemini (texto y/o visión multimodal con inline_data) con failover rápido.
 */
export async function callGeminiMultimodal(params: {
  systemPrompt: string;
  turns: GeminiTurn[];
  temperature?: number;
  maxOutputTokens?: number;
  jsonMode?: boolean;
  preferFast?: boolean;
}): Promise<{ ok: boolean; text: string; modelUsed?: string }> {
  const geminiKey = (
    process.env.GEMINI_API_KEY ||
    process.env.GOOGLE_GENERATIVE_AI_API_KEY ||
    process.env.GOOGLE_API_KEY ||
    ""
  ).trim();

  if (!geminiKey) {
    return { ok: false, text: "" };
  }

  const hasImage = params.turns.some((t) => t.parts.some((p) => Boolean(p.inline_data)));
  const perModelTimeoutMs = hasImage ? 14000 : params.preferFast ? 6000 : 11000;
  const candidateModels = getCandidateGeminiModels(params.preferFast);

  for (const model of candidateModels) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), perModelTimeoutMs);
      const generationConfig: Record<string, unknown> = {
        temperature: params.temperature ?? 0.65,
        maxOutputTokens: Math.max(2048, params.maxOutputTokens ?? 2048),
      };
      if (params.jsonMode) {
        generationConfig.responseMimeType = "application/json";
      }

      const resp = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${geminiKey}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            system_instruction: { parts: [{ text: params.systemPrompt }] },
            contents: params.turns,
            generationConfig,
          }),
          signal: controller.signal,
        }
      );
      clearTimeout(timeout);

      if (resp.ok) {
        const data = await resp.json();
        const aiText = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
        if (aiText) {
          return { ok: true, text: aiText, modelUsed: model };
        }
      }
    } catch {
      // Try next fallback model immediately
    }
  }

  return { ok: false, text: "" };
}

function normalizeNetworkDistance(
  raw?: string | null,
  isRelationship?: boolean
): VerifiedPersonCandidate["networkDistance"] {
  if (isRelationship) return "FIRST_DEGREE";
  const val = String(raw || "").toUpperCase();
  if (val.includes("FIRST") || val === "1" || val === "1ST") return "FIRST_DEGREE";
  if (val.includes("SECOND") || val === "2" || val === "2ND") return "SECOND_DEGREE";
  if (val.includes("THIRD") || val === "3" || val === "3RD") return "THIRD_DEGREE";
  if (val.includes("OUT")) return "OUT_OF_NETWORK";
  return "UNKNOWN";
}

function proxyLinkedInImage(url?: string | null): string | undefined {
  if (!url || typeof url !== "string") return undefined;
  const trimmed = url.trim();
  if (!trimmed.startsWith("http")) return undefined;
  return `/api/proxy-image?url=${encodeURIComponent(trimmed)}`;
}

/**
 * Busca personas en LinkedIn vía Unipile y devuelve candidatos con foto de perfil
 * y nivel de conexión para verificación humana antes de actuar.
 */
export async function searchLinkedInPeopleForVerification(
  query: string
): Promise<{
  ok: boolean;
  accountId: string | null;
  candidates: VerifiedPersonCandidate[];
  error?: string;
}> {
  const { accountId } = await resolveActiveLinkedInAccount();
  if (!accountId) {
    return {
      ok: false,
      accountId: null,
      candidates: [],
      error: "No tienes una cuenta de LinkedIn conectada y activa en este momento.",
    };
  }

  // Si pasaron URL directa de LinkedIn (/in/slug), resolver directo
  const urlMatch = query.match(/linkedin\.com\/in\/([a-zA-Z0-9_-]+)/i);
  if (urlMatch?.[1] && unipile.isConfigured()) {
    try {
      const profile: UnipileProfile = await unipile.resolveProfile(urlMatch[1], accountId);
      const fullName =
        [profile.first_name, profile.last_name].filter(Boolean).join(" ").trim() ||
        urlMatch[1];
      return {
        ok: true,
        accountId,
        candidates: [
          {
            providerId: profile.provider_id || profile.member_urn || urlMatch[1],
            publicIdentifier: profile.public_identifier || urlMatch[1],
            name: fullName,
            headline: profile.headline || "Profesional en LinkedIn",
            company: profile.work_experience?.[0]?.company || undefined,
            location: profile.location || undefined,
            pictureUrl: proxyLinkedInImage(
              profile.profile_picture_url_large || profile.profile_picture_url || profile.picture_url
            ),
            profileUrl:
              profile.public_profile_url ||
              profile.profile_url ||
              `https://www.linkedin.com/in/${urlMatch[1]}/`,
            networkDistance: normalizeNetworkDistance(
              profile.network_distance,
              profile.is_relationship
            ),
            pendingInvitation: profile.invitation?.status === "PENDING",
          },
        ],
      };
    } catch {}
  }

  // Búsqueda estándar en Unipile (si no está configurado, revisar leads locales en CRM)
  if (unipile.isConfigured()) {
    try {
      let searchRes = await unipile.searchLinkedIn({
        account_id: accountId,
        category: "people",
        keywords: query,
        limit: 5,
      });

      let rawPeople = (searchRes.items || []) as Array<
        UnipileSearchPerson & {
          display_name?: string;
          public_picture_url?: string;
          public_picture_url_large?: string;
        }
      >;

      // Si "Nombre Empresa" no devolvió resultados exactos, reintentar solo con las primeras 2 palabras (Nombre Apellido)
      if (rawPeople.length === 0) {
        const tokens = query.trim().split(/\s+/).filter(Boolean);
        if (tokens.length > 2) {
          searchRes = await unipile.searchLinkedIn({
            account_id: accountId,
            category: "people",
            keywords: tokens.slice(0, 2).join(" "),
            limit: 5,
          });
          rawPeople = (searchRes.items || []) as typeof rawPeople;
        }
      }

      const candidates: VerifiedPersonCandidate[] = [];

      for (const p of rawPeople.slice(0, 4)) {
        const resolvedName =
          p?.name || p?.display_name || [p?.first_name, p?.last_name].filter(Boolean).join(" ").trim();
        if (!p || !resolvedName) continue;
        const name = resolvedName;
        let picture = p.profile_picture_url || p.public_picture_url_large || p.public_picture_url;
        let networkDistance = normalizeNetworkDistance(p.network_distance);
        let headline = p.headline || "Profesional en LinkedIn";
        let location = p.location;
        let company = p.current_positions?.[0]?.company || undefined;
        const identifier = p.public_identifier || p.id;

        // Enriquecer primer candidato si falta foto o grado de conexión
        if (candidates.length === 0 && identifier && (networkDistance === "UNKNOWN" || !picture)) {
          try {
            const prof = await Promise.race([
              unipile.resolveProfile(identifier, accountId),
              new Promise<null>((resolve) => setTimeout(() => resolve(null), 2800)),
            ]);
            if (prof) {
              picture =
                prof.profile_picture_url_large || prof.profile_picture_url || prof.picture_url || picture;
              networkDistance = normalizeNetworkDistance(prof.network_distance, prof.is_relationship);
              headline = prof.headline || headline;
              location = prof.location || location;
              company = prof.work_experience?.[0]?.company || company;
            }
          } catch {}
        }

        candidates.push({
          providerId: p.id || p.member_urn || identifier,
          publicIdentifier: p.public_identifier,
          name,
          headline,
          company,
          location,
          pictureUrl: proxyLinkedInImage(picture),
          profileUrl:
            p.public_profile_url ||
            p.profile_url ||
            (p.public_identifier ? `https://www.linkedin.com/in/${p.public_identifier}/` : undefined),
          networkDistance,
          pendingInvitation: Boolean(p.pending_invitation),
        });
      }

      if (candidates.length > 0) {
        return { ok: true, accountId, candidates };
      }
    } catch (err) {
      console.warn("[Bot Agent] Error en searchLinkedIn people:", err);
    }
  }

  // Fallback: buscar en CRM local si no devolvió resultados en vivo
  try {
    const db = getSocialSellingDb();
    const tokens = query
      .toLowerCase()
      .split(/\s+/)
      .filter((t) => t.length > 1);
    const rows = db
      .prepare("SELECT * FROM crm_leads_360 ORDER BY created_at DESC LIMIT 40")
      .all() as Array<{
      id: string;
      full_name: string;
      linkedin_url?: string;
      stage?: string;
      metadata_json?: string;
    }>;

    const matched: VerifiedPersonCandidate[] = [];
    for (const r of rows) {
      let meta: Record<string, unknown> = {};
      try {
        meta = r.metadata_json ? JSON.parse(r.metadata_json) : {};
      } catch {}
      const haystack = `${r.full_name} ${String(meta.headline || "")} ${String(meta.company || "")}`.toLowerCase();
      if (tokens.some((t) => haystack.includes(t))) {
        const isConnected = r.stage === "connected" || r.stage === "engaged" || r.stage === "meeting_booked";
        matched.push({
          providerId: String(meta.providerId || r.id),
          publicIdentifier: String(meta.publicIdentifier || "") || undefined,
          name: r.full_name,
          headline: String(meta.headline || meta.title || "Contacto en CRM InhubFlow"),
          company: meta.company ? String(meta.company) : undefined,
          location: meta.location ? String(meta.location) : undefined,
          pictureUrl: proxyLinkedInImage(meta.avatarUrl ? String(meta.avatarUrl) : undefined),
          profileUrl: r.linkedin_url || undefined,
          networkDistance: isConnected ? "FIRST_DEGREE" : "SECOND_DEGREE",
        });
      }
    }
    if (matched.length > 0) {
      return { ok: true, accountId, candidates: matched.slice(0, 4) };
    }
  } catch {}

  return {
    ok: true,
    accountId,
    candidates: [],
  };
}

/**
 * Obtiene la publicación más reciente de un perfil de LinkedIn vía Unipile.
 */
export async function getLatestPostOfPerson(
  identifier: string,
  accountId: string
): Promise<UnipilePostItem | null> {
  try {
    const posts = await unipile.getUserPosts({
      account_id: accountId,
      identifier,
      limit: 3,
    });
    return posts[0] || null;
  } catch {
    return null;
  }
}

/**
 * Ejecuta en LinkedIn / SQLite una acción previamente aprobada por el usuario.
 */
export async function executeApprovedAction(
  approval: ApprovalActionPayload,
  scheduledAtOverride?: string,
  locale: BotLocale = "es",
  workspaceId = "default"
): Promise<{
  ok: boolean;
  message: string;
  details?: Record<string, unknown>;
}> {
  const ws = (workspaceId || "default").trim() || "default";
  const { accountId, accountName } = await resolveActiveLinkedInAccount(ws);
  const db = getSocialSellingDb();
  const effectiveSchedule = scheduledAtOverride || approval.scheduledAt;

  const t = (es: string, en: string, pt: string) =>
    locale === "en" ? en : locale === "pt-BR" ? pt : es;

  // 1. PUBLICAR O PROGRAMAR POST
  if (approval.type === "post") {
    const text = (approval.preview || "").trim();
    if (!text) {
      return {
        ok: false,
        message: t(
          "El contenido del post está vacío.",
          "The post content is empty.",
          "O conteúdo do post está vazio."
        ),
      };
    }

    const id = `post-${Date.now()}`;
    const now = new Date().toISOString();
    const title = approval.title || text.split("\n")[0]?.slice(0, 60) || "LinkedIn Post";

    if (effectiveSchedule) {
      const metadataPayload = {
        source: "inhub_bot",
        metrics: { likes: 0, comments: 0, impressions: 0, leadsCaptured: 0 },
      };
      db.prepare(
        `INSERT INTO viral_posts (
          id, workspace_id, title, format, content, status, scheduled_at, target_account_id,
          target_language, created_at, lead_magnet_keyword, auto_dm_enabled, auto_dm_message, auto_like_comment, metadata_json
        ) VALUES (?, ?, ?, 'text', ?, 'scheduled', ?, ?, ?, ?, 'SISTEMA', 0, '', 0, ?)`
      ).run(
        id,
        ws,
        title,
        text,
        effectiveSchedule,
        accountId || null,
        locale,
        now,
        JSON.stringify(metadataPayload)
      );

      const formattedDate = new Date(effectiveSchedule).toLocaleString(
        locale === "en" ? "en-US" : locale === "pt-BR" ? "pt-BR" : "es-ES",
        { dateStyle: "medium", timeStyle: "short" }
      );

      return {
        ok: true,
        message: t(
          `Publicación **programada** en tu calendario editorial para el **${formattedDate}**.`,
          `Post **scheduled** in your editorial calendar for **${formattedDate}**.`,
          `Publicação **agendada** no seu calendário editorial para **${formattedDate}**.`
        ),
        details: { id, status: "scheduled", scheduledAt: effectiveSchedule, title, content: text },
      };
    }

    if (!accountId) {
      return {
        ok: false,
        message: t(
          "No hay ninguna cuenta de LinkedIn conectada y activa para publicar.",
          "There is no active connected LinkedIn account to publish.",
          "Não há nenhuma conta do LinkedIn conectada e ativa para publicar."
        ),
      };
    }

    const result = await unipile.createPost({
      account_id: accountId,
      text,
    });
    const linkedinPostId = String(result.post_id || result.id || `up_post_${Date.now()}`);
    let rawShareUrl =
      typeof result.share_url === "string"
        ? result.share_url
        : typeof result.url === "string"
          ? result.url
          : "";

    const isSyntheticId =
      linkedinPostId.startsWith("up_post_") || linkedinPostId.startsWith("post_sim_");

    // Si Unipile solo devolvió el ID del post, consultar el post para obtener su share_url oficial en LinkedIn
    if (!rawShareUrl && linkedinPostId && !isSyntheticId && !unipile.isSandboxMode()) {
      try {
        const fetched = await unipile.getPost(linkedinPostId, accountId);
        if (fetched) {
          if (typeof fetched.share_url === "string" && fetched.share_url.startsWith("http")) {
            rawShareUrl = fetched.share_url;
          } else if (typeof (fetched as Record<string, unknown>).url === "string") {
            rawShareUrl = String((fetched as Record<string, unknown>).url);
          }
        }
      } catch {}
    }

    let postUrl = rawShareUrl.startsWith("http") ? rawShareUrl : "";
    if (!postUrl && linkedinPostId && !isSyntheticId) {
      if (linkedinPostId.startsWith("urn:li:")) {
        postUrl = `https://www.linkedin.com/feed/update/${linkedinPostId}/`;
      } else if (/^\d+$/.test(linkedinPostId)) {
        postUrl = `https://www.linkedin.com/feed/update/urn:li:activity:${linkedinPostId}/`;
      } else if (linkedinPostId.length > 6) {
        postUrl = `https://www.linkedin.com/feed/update/urn:li:share:${linkedinPostId}/`;
      }
    }

    const metadataPayload = {
      source: "inhub_bot",
      postUrl: postUrl || undefined,
      metrics: { likes: 0, comments: 0, impressions: 0, leadsCaptured: 0 },
    };

    db.prepare(
      `INSERT INTO viral_posts (
        id, workspace_id, title, format, content, status, published_at, linkedin_post_id, post_url, target_account_id,
        target_language, created_at, lead_magnet_keyword, auto_dm_enabled, auto_dm_message, auto_like_comment, metadata_json
      ) VALUES (?, ?, ?, 'text', ?, 'published', ?, ?, ?, ?, ?, ?, 'SISTEMA', 0, '', 0, ?)`
    ).run(
      id,
      ws,
      title,
      text,
      now,
      linkedinPostId,
      postUrl || null,
      accountId,
      locale,
      now,
      JSON.stringify(metadataPayload)
    );

    const linkSuffix = postUrl
      ? `\n\n🔗 ${t("Ver publicación en LinkedIn:", "View post on LinkedIn:", "Ver publicação no LinkedIn:")} ${postUrl}`
      : "";

    return {
      ok: true,
      message:
        t(
          `Publicación **emitida en vivo en LinkedIn** desde la cuenta **${accountName}**.`,
          `Post **published live on LinkedIn** from account **${accountName}**.`,
          `Publicação **enviada ao vivo no LinkedIn** pela conta **${accountName}**.`
        ) + linkSuffix,
      details: {
        id,
        linkedinPostId,
        postUrl: postUrl || undefined,
        status: "published",
        title,
        content: text,
        publishedAt: now,
        accountId,
      },
    };
  }

  if (!accountId) {
    return {
      ok: false,
      message: t(
        "No hay una cuenta de LinkedIn activa conectada para ejecutar esta acción.",
        "There is no active LinkedIn account connected to execute this action.",
        "Não há uma conta do LinkedIn ativa conectada para executar esta ação."
      ),
    };
  }

  // 2. SOLICITUD DE CONEXIÓN
  if (approval.type === "connection") {
    if (!approval.targetProviderId) {
      return {
        ok: false,
        message: t(
          "Falta identificar el perfil del destinatario antes de enviar la invitación.",
          "The recipient profile must be identified before sending the invitation.",
          "É necessário identificar o perfil do destinatário antes de enviar o convite."
        ),
      };
    }
    const res = await unipile.sendInvitation({
      account_id: accountId,
      provider_id: approval.targetProviderId,
      message: approval.preview?.slice(0, 290) || undefined,
    });

    const target = approval.targetName || t("el prospecto", "the prospect", "o prospect");
    return {
      ok: true,
      message: t(
        `Solicitud de conexión enviada a **${target}** vía **${accountName}**.`,
        `Connection request sent to **${target}** via **${accountName}**.`,
        `Solicitação de conexão enviada para **${target}** via **${accountName}**.`
      ),
      details: { invitationId: res.invitation_id, status: res.status || "sent" },
    };
  }

  // 3. COMENTARIO EN POST
  if (approval.type === "comment") {
    if (!approval.targetPostId) {
      return {
        ok: false,
        message: t(
          "No se encontró el ID de la publicación a comentar.",
          "Could not find the post ID to comment on.",
          "Não foi possível encontrar o ID da publicação para comentar."
        ),
      };
    }
    const res = await unipile.commentOnPost({
      account_id: accountId,
      post_id: approval.targetPostId,
      text: approval.preview.trim(),
    });

    const target = approval.targetName || t("el prospecto", "the prospect", "o prospect");
    return {
      ok: true,
      message: t(
        `Comentario publicado en la última publicación de **${target}**.`,
        `Comment published on **${target}**'s latest post.`,
        `Comentário publicado na última publicação de **${target}**.`
      ),
      details: { commentId: res.comment_id || res.id },
    };
  }

  // 4. MENSAJE DIRECTO / PROPUESTA
  if (approval.type === "message") {
    const text = (approval.preview || "").trim();
    if (!text) {
      return {
        ok: false,
        message: t(
          "El texto del mensaje está vacío.",
          "The message text is empty.",
          "O texto da mensagem está vazio."
        ),
      };
    }

    let existingChatId: string | null = null;
    if (approval.targetName || approval.targetProviderId) {
      try {
        const chats = await unipile.listChats(accountId, 40);
        const normName = (approval.targetName || "").toLowerCase().trim();
        for (const c of chats.items || []) {
          if (
            (approval.targetProviderId && c.attendee_provider_id === approval.targetProviderId) ||
            (normName && c.name && c.name.toLowerCase().includes(normName))
          ) {
            existingChatId = c.id;
            break;
          }
        }
      } catch {}
    }

    const target = approval.targetName || t("el prospecto", "the prospect", "o prospect");

    if (existingChatId) {
      const sent = await unipile.sendMessage({
        chat_id: existingChatId,
        text,
      });
      return {
        ok: true,
        message: t(
          `Mensaje enviado a **${target}** en su chat de LinkedIn.`,
          `Message sent to **${target}** in LinkedIn chat.`,
          `Mensagem enviada para **${target}** no chat do LinkedIn.`
        ),
        details: { chatId: existingChatId, messageId: sent.message_id },
      };
    }

    if (!approval.targetProviderId) {
      return {
        ok: false,
        message: t(
          "Falta el ID del perfil en LinkedIn para iniciar el chat.",
          "Missing LinkedIn profile ID to start the chat.",
          "Falta o ID do perfil no LinkedIn para iniciar o chat."
        ),
      };
    }

    const started = await unipile.startChat({
      account_id: accountId,
      attendees_ids: [approval.targetProviderId],
      text,
    });
    return {
      ok: true,
      message: t(
        `Mensaje / propuesta enviado a **${target}** en LinkedIn.`,
        `Message / proposal sent to **${target}** on LinkedIn.`,
        `Mensagem / proposta enviada para **${target}** no LinkedIn.`
      ),
      details: { chatId: started.chat_id, messageId: started.message_id },
    };
  }

  return {
    ok: false,
    message: t("Tipo de acción no soportado.", "Unsupported action type.", "Tipo de ação não suportado."),
  };
}
