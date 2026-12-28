import { getSocialSellingDb } from "@/lib/persistence/db";
import { unipile } from "@/lib/unipile/client";
import { createNotification } from "@/lib/notifications/service";

export interface SchedulablePost {
  id: string;
  workspaceId?: string;
  title?: string;
  format?: string;
  content: string;
  targetAccountId?: string;
  scheduledAt?: string;
  carouselPdfUrl?: string;
  coverImage?: string;
  mediaUrl?: string;
  leadMagnetKeyword?: string;
  autoDmEnabled?: boolean;
  autoDmMessage?: string;
  autoLikeComment?: boolean;
  firstComment?: string;
}

export interface ScheduledDispatchResult {
  ok: boolean;
  processed: number;
  published: Array<{ id: string; linkedinPostId: string; publishedAt: string; workspaceId: string }>;
  failed: Array<{ id: string; error: string; workspaceId?: string }>;
  skippedBecauseBusy?: boolean;
}

const globalScheduler = globalThis as typeof globalThis & {
  __inhubViralSchedulerStarted?: boolean;
  __inhubScheduledDispatchRunning?: boolean;
  __inhubSchedulerTickCount?: number;
};

function isAccountHealthy(acc: any): boolean {
  if (!acc) return false;
  const st = String(acc.status || "").toUpperCase();
  if (st === "OK" || st === "CONNECTED") return true;
  if (
    Array.isArray(acc.sources) &&
    acc.sources.some((s: any) => {
      const sSt = String(s?.status || "").toUpperCase();
      return sSt === "OK" || sSt === "CONNECTED";
    })
  ) {
    return true;
  }
  return false;
}

function cleanUnipileId(id?: string | null): string {
  return (id || "").replace(/^acc-li-/, "").trim();
}

/**
 * Resuelve una cuenta de LinkedIn saludable estrictamente dentro del workspace dueño del post.
 * Nunca cae a la cuenta de otro cliente multi-tenant.
 */
function resolveWorkspaceHealthyAccountId(
  workspaceId: string,
  requestedAccountId: string | undefined,
  liveAccounts: any[]
): string {
  const db = getSocialSellingDb();
  const ws = workspaceId || "default";
  const wsRows = db
    .prepare(
      "SELECT id, unipile_account_id, status FROM linkedin_accounts_v2 WHERE workspace_id = ? ORDER BY updated_at DESC"
    )
    .all(ws) as Array<{ id: string; unipile_account_id: string | null; status: string }>;

  const liveByRemoteId = new Map<string, any>();
  for (const acc of liveAccounts) {
    if (acc?.id) {
      liveByRemoteId.set(cleanUnipileId(acc.id), acc);
    }
  }

  const allowedRemoteIds = new Set(
    wsRows
      .map((r) => cleanUnipileId(r.unipile_account_id || r.id))
      .filter(Boolean)
  );

  const cleanRequested = cleanUnipileId(requestedAccountId);
  if (cleanRequested) {
    const belongsToWs =
      allowedRemoteIds.size > 0
        ? allowedRemoteIds.has(cleanRequested)
        : ws === "default";
    if (belongsToWs) {
      const liveAcc = liveByRemoteId.get(cleanRequested);
      if (liveAcc && isAccountHealthy(liveAcc)) {
        return cleanRequested;
      }
    }
  }

  // Fallback seguro: otra cuenta saludable del mismo workspace
  for (const row of wsRows) {
    const remoteId = cleanUnipileId(row.unipile_account_id || row.id);
    if (!remoteId) continue;
    const liveAcc = liveByRemoteId.get(remoteId);
    if (liveAcc && isAccountHealthy(liveAcc)) {
      return remoteId;
    }
  }

  // Solo si es workspace raíz sin filas aún en linkedin_accounts_v2
  if (ws === "default" && wsRows.length === 0) {
    const healthyRoot = liveAccounts.find(isAccountHealthy);
    if (healthyRoot?.id) return cleanUnipileId(healthyRoot.id);
  }

  return "";
}

function buildPostAttachments(post: SchedulablePost) {
  if (post.format === "carousel" && post.carouselPdfUrl) {
    return [
      {
        content: post.carouselPdfUrl,
        filename: "carrusel.pdf",
        content_type: "application/pdf",
      },
    ];
  }

  const imageSrc = post.coverImage || post.mediaUrl;
  if (imageSrc && (imageSrc.startsWith("data:") || imageSrc.startsWith("http://") || imageSrc.startsWith("https://"))) {
    return [
      {
        content: imageSrc,
        filename: "post-cover.png",
        content_type: "image/png",
      },
    ];
  }

  return undefined;
}

/**
 * Ejecuta el despacho de publicaciones programadas cuya fecha y hora (`scheduledAt`) ya venció.
 * Protegido por lock en memoria y aislamiento estricto por workspace_id.
 */
export async function executeScheduledDispatch(
  clientDuePosts: SchedulablePost[] = [],
  scopedWorkspaceId?: string
): Promise<ScheduledDispatchResult> {
  if (globalScheduler.__inhubScheduledDispatchRunning) {
    return {
      ok: true,
      processed: 0,
      published: [],
      failed: [],
      skippedBecauseBusy: true,
    };
  }

  globalScheduler.__inhubScheduledDispatchRunning = true;
  try {
    const nowIso = new Date().toISOString();
    const db = getSocialSellingDb();

    const dbDueRows = scopedWorkspaceId
      ? (db
          .prepare(
            `SELECT * FROM viral_posts
             WHERE workspace_id = ?
               AND status = 'scheduled'
               AND scheduled_at IS NOT NULL
               AND scheduled_at <= ?`
          )
          .all(scopedWorkspaceId, nowIso) as any[])
      : (db
          .prepare(
            `SELECT * FROM viral_posts
             WHERE status = 'scheduled'
               AND scheduled_at IS NOT NULL
               AND scheduled_at <= ?`
          )
          .all(nowIso) as any[]);

    const mergedById = new Map<string, SchedulablePost & { _metadata?: Record<string, any> }>();

    for (const row of dbDueRows) {
      let metadata: Record<string, any> = {};
      try {
        metadata = row.metadata_json ? JSON.parse(row.metadata_json) : {};
      } catch {
        metadata = {};
      }
      mergedById.set(row.id, {
        id: row.id,
        workspaceId: row.workspace_id || "default",
        title: row.title,
        format: row.format,
        content: row.content,
        targetAccountId: row.target_account_id || undefined,
        scheduledAt: row.scheduled_at,
        carouselPdfUrl: metadata.carouselPdfUrl,
        coverImage: metadata.coverImage,
        mediaUrl: metadata.mediaUrl,
        leadMagnetKeyword: row.lead_magnet_keyword || metadata.leadMagnetKeyword,
        autoDmEnabled: Boolean(row.auto_dm_enabled ?? metadata.autoDmEnabled),
        autoDmMessage: row.auto_dm_message || metadata.autoDmMessage,
        autoLikeComment: Boolean(row.auto_like_comment ?? metadata.autoLikeComment),
        firstComment: typeof metadata.firstComment === "string" ? metadata.firstComment : undefined,
        _metadata: metadata,
      });
    }

    for (const post of clientDuePosts) {
      if (!post || !post.id || !post.content?.trim()) continue;
      if (post.scheduledAt && post.scheduledAt > nowIso) continue;
      const existingRow = db
        .prepare("SELECT status, workspace_id FROM viral_posts WHERE id = ?")
        .get(post.id) as { status?: string; workspace_id?: string } | undefined;
      if (existingRow?.status === "published") continue;

      const postWs = scopedWorkspaceId || existingRow?.workspace_id || post.workspaceId || "default";
      if (scopedWorkspaceId && existingRow?.workspace_id && existingRow.workspace_id !== scopedWorkspaceId) {
        continue;
      }

      const prev = mergedById.get(post.id);
      mergedById.set(post.id, {
        ...(prev || {}),
        ...post,
        workspaceId: postWs,
      });
    }

    const postsToRun = Array.from(mergedById.values());
    if (postsToRun.length === 0) {
      return { ok: true, processed: 0, published: [], failed: [] };
    }

    if (!unipile.isConfigured()) {
      return {
        ok: true,
        processed: postsToRun.length,
        published: [],
        failed: postsToRun.map((p) => ({
          id: p.id,
          workspaceId: p.workspaceId,
          error: "Unipile no configurado en este entorno.",
        })),
      };
    }

    let liveAccounts: any[] = [];
    try {
      const res = await unipile.listAccounts();
      liveAccounts = res.items || [];
    } catch (err) {
      console.warn("[Run Scheduled Posts] Error consultando cuentas Unipile:", err);
    }

    const checkStatusStmt = db.prepare("SELECT status, metadata_json FROM viral_posts WHERE id = ?");
    const updatePublishedStmt = db.prepare(`
      UPDATE viral_posts
      SET status = 'published',
          published_at = ?,
          linkedin_post_id = ?,
          post_url = COALESCE(?, post_url)
      WHERE id = ?
    `);
    const updateErrorStmt = db.prepare(`
      UPDATE viral_posts
      SET metadata_json = ?
      WHERE id = ?
    `);
    const updateFailedStmt = db.prepare(`
      UPDATE viral_posts
      SET status = 'failed',
          metadata_json = ?
      WHERE id = ?
    `);

    const published: Array<{ id: string; linkedinPostId: string; publishedAt: string; workspaceId: string }> = [];
    const failed: Array<{ id: string; error: string; workspaceId?: string }> = [];

    for (const post of postsToRun) {
      const postWs = post.workspaceId || "default";
      try {
        const currentRow = checkStatusStmt.get(post.id) as
          | { status?: string; metadata_json?: string }
          | undefined;
        if (currentRow?.status === "published") continue;

        if (!post.content || !post.content.trim()) {
          failed.push({ id: post.id, workspaceId: postWs, error: "Contenido vacío" });
          continue;
        }

        if (postWs !== "default") {
          const subRow = db
            .prepare("SELECT subscription_status FROM saas_subscribers WHERE id = ?")
            .get(postWs) as { subscription_status?: string } | undefined;
          if (subRow?.subscription_status === "canceled") {
            failed.push({
              id: post.id,
              workspaceId: postWs,
              error: "Suscripción cancelada; despacho programado omitido.",
            });
            continue;
          }
        }

        const accountId = resolveWorkspaceHealthyAccountId(postWs, post.targetAccountId, liveAccounts);
        if (!accountId) {
          failed.push({
            id: post.id,
            workspaceId: postWs,
            error: "No hay una cuenta de LinkedIn conectada (OK) en este workspace.",
          });
          continue;
        }

        const attachments = buildPostAttachments(post);
        const result = await unipile.createPost({
          account_id: accountId,
          text: post.content.trim(),
          attachments,
        });

        const linkedinPostId = result.post_id || result.id || `up_post_${Date.now()}`;
        const postUrl =
          (result as any).post_url ||
          (String(linkedinPostId).startsWith("urn:li:")
            ? `https://www.linkedin.com/feed/update/${linkedinPostId}/`
            : null);
        const publishedAt = new Date().toISOString();

        updatePublishedStmt.run(publishedAt, linkedinPostId, postUrl, post.id);
        published.push({ id: post.id, linkedinPostId, publishedAt, workspaceId: postWs });

        // Primer comentario automático (Boost de alcance) si fue configurado
        if (post.firstComment && post.firstComment.trim()) {
          try {
            await unipile.commentOnPost({
              account_id: accountId,
              post_id: linkedinPostId,
              text: post.firstComment.trim(),
            });
          } catch (fcErr) {
            console.warn(`[Run Scheduled Posts] Error publicando primer comentario para ${post.id}:`, fcErr);
          }
        }

        // Activar monitor Signal Radar Nivel 1 en SQLite si el post tiene Lead Magnet / Auto-DM
        try {
          if (post.leadMagnetKeyword || post.autoDmEnabled) {
            const monitorId = `mon-l1-${post.id}`;
            const monitorMeta = {
              id: monitorId,
              level: "level_1",
              postId: post.id,
              originPostId: post.id,
              originPostStatus: "published",
              linkedinPostId,
              postTitle: post.title || "Post Programado",
              postUrl: postUrl || "",
              keyword: (post.leadMagnetKeyword || "SISTEMA").trim().toUpperCase(),
              autoDmEnabled: Boolean(post.autoDmEnabled),
              autoDmMessage: post.autoDmMessage || "",
              nonConnectedNoteTemplate: post.autoDmMessage || "",
              publicReplyTemplate: "Te lo acabo de enviar por privado, revisa tus mensajes",
              attachedPdfName: "Guia_Oficial_Social_Selling.pdf",
              autoLikeComment: Boolean(post.autoLikeComment),
              scannedCommentsCount: 0,
              leadsCapturedCount: 0,
              status: "active",
            };
            db.prepare(
              `INSERT INTO signal_monitors (id, workspace_id, level, title, status, leads_count, created_at, updated_at, metadata_json)
               VALUES (?, ?, 'level_1', ?, 'active', 0, ?, ?, ?)
               ON CONFLICT(id) DO UPDATE SET
                 status = 'active',
                 updated_at = excluded.updated_at,
                 metadata_json = excluded.metadata_json`
            ).run(
              monitorId,
              postWs,
              post.title || "Post Programado",
              publishedAt,
              publishedAt,
              JSON.stringify(monitorMeta)
            );
          }
        } catch (sigErr) {
          console.warn(`[Run Scheduled Posts] Error activando monitor Nivel 1 para ${post.id}:`, sigErr);
        }
        try {
          createNotification(db, {
            workspaceId: postWs,
            category: "post_published",
            severity: "success",
            title: "Post publicado en LinkedIn",
            message: (post.title || post.content || "Publicación programada").slice(0, 120),
            actionUrl: "/viral-posts/calendar",
            entityKey: `post-ok:${post.id}`,
          });
        } catch {}
      } catch (err: any) {
        const errMsg = err?.message || "Error desconocido al publicar";
        console.error(`[Run Scheduled Posts] Error publicando ${post.id}:`, err);
        try {
          const existingErrRow = checkStatusStmt.get(post.id) as { metadata_json?: string } | undefined;
          let meta: Record<string, any> = post._metadata ? { ...post._metadata } : {};
          if (existingErrRow?.metadata_json) {
            try {
              meta = { ...JSON.parse(existingErrRow.metadata_json), ...meta };
            } catch {}
          }
          const nextAttempts = (Number(meta.dispatchAttempts) || 0) + 1;
          meta = {
            ...meta,
            dispatchAttempts: nextAttempts,
            lastDispatchError: errMsg,
            lastDispatchAt: new Date().toISOString(),
          };
          if (nextAttempts >= 3) {
            updateFailedStmt.run(JSON.stringify(meta), post.id);
          } else {
            updateErrorStmt.run(JSON.stringify(meta), post.id);
          }
        } catch {}
        try {
          createNotification(db, {
            workspaceId: postWs,
            category: "post_published",
            severity: "urgent",
            title: "Error al publicar post programado",
            message: `${post.title || "Post"} — ${errMsg.slice(0, 100)}`,
            actionUrl: "/viral-posts/calendar",
            entityKey: `post-err:${post.id}`,
          });
        } catch {}
        failed.push({ id: post.id, workspaceId: postWs, error: errMsg });
      }
    }

    return {
      ok: true,
      processed: postsToRun.length,
      published,
      failed,
    };
  } finally {
    globalScheduler.__inhubScheduledDispatchRunning = false;
  }
}

/**
 * Inicia el scheduler autónomo 24/7 en el servidor Node.js (ideal para Coolify / Docker / VPS).
 * Revisa cada 2 minutos publicaciones programadas y cada 10 minutos secuencias lineales pendientes.
 */
export function startViralPostsScheduler(): void {
  if (globalScheduler.__inhubViralSchedulerStarted) return;
  if (process.env.ENABLE_SERVER_CRON === "false") return;
  globalScheduler.__inhubViralSchedulerStarted = true;
  globalScheduler.__inhubSchedulerTickCount = 0;

  const INTERVAL_MS = 2 * 60 * 1000;
  const INITIAL_DELAY_MS = 15 * 1000;

  const tick = async () => {
    const cycle = (globalScheduler.__inhubSchedulerTickCount =
      (globalScheduler.__inhubSchedulerTickCount || 0) + 1);

    try {
      const result = await executeScheduledDispatch([]);
      if (result.published.length > 0) {
        console.log(
          `[Server Cron] Publicados automáticamente ${result.published.length} post(s) programados.`
        );
      }
    } catch (err) {
      console.warn("[Server Cron] Error en despacho de posts programados:", err);
    }

    // Cada 5 ciclos (~10 minutos), avanzar un paso de campañas lineales vencidas
    if (cycle % 5 === 1) {
      try {
        const { executeLinearCampaignsCronTick } = await import("@/lib/campaigns/cron-worker");
        const campResult = await executeLinearCampaignsCronTick();
        if (campResult.executedSteps > 0) {
          console.log(
            `[Server Cron] Campañas lineales: ${campResult.executedSteps} acción(es) ejecutadas en ${campResult.workspacesProcessed} workspace(s).`
          );
        }
      } catch (err) {
        console.warn("[Server Cron] Error en worker de campañas lineales:", err);
      }
    }

    // Cada 15 ciclos (~30 minutos), cosechar monitores activos de Signal Radar en Round-Robin
    if (cycle % 15 === 2) {
      try {
        const { executeSignalRadarCronTick } = await import("@/lib/signals/cron-harvest-worker");
        const sigResult = await executeSignalRadarCronTick();
        if (sigResult.leadsHarvested > 0) {
          console.log(
            `[Server Cron] Signal Radar: ${sigResult.leadsHarvested} lead(s) cosechados en ${sigResult.monitorsScanned} monitor(es).`
          );
        }
      } catch (err) {
        console.warn("[Server Cron] Error en worker autónomo de Signal Radar:", err);
      }
    }
  };

  setTimeout(() => {
    void tick();
    const timer = setInterval(() => {
      void tick();
    }, INTERVAL_MS);
    if (typeof timer.unref === "function") {
      timer.unref();
    }
  }, INITIAL_DELAY_MS);

  console.log("[Server Cron] Scheduler autónomo 24/7 activado (posts cada 2m, campañas cada 10m, signal radar cada 30m).");
}
