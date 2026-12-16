import { requireAuth } from "@/lib/auth/session";
import { NextRequest, NextResponse } from "next/server";
import { unipile } from "@/lib/unipile/client";
import { resolveWorkspaceUnipileAccountId } from "@/lib/unipile/workspace-account";
import { getSocialSellingDb } from "@/lib/persistence/db";
import {
  extractUnipilePictureUrl,
  lookupCachedAvatarUrl,
  scheduleAvatarCaching,
} from "@/lib/leads/avatar-cache";
import {
  filterProtectedProspects,
  getProtectedUrlSet,
  resolveRegistryWorkspaceId,
} from "@/lib/prospects/registry";
import {
  getAccountDailyHarvest,
  getPendingQueueCount,
  getPostCursor,
  getWorkspaceHarvestStatus,
  HARVEST_PAGE_SIZE,
  incrementAccountDailyHarvest,
  orderPostsRoundRobin,
  QUEUE_FULL_THRESHOLD,
  savePostCursor,
} from "@/lib/signals/harvest-budget";

function extractIdentifier(url: string): string {
  try {
    const parsed = new URL(url);
    const parts = parsed.pathname.split("/").filter(Boolean);
    return parts.at(-1) || url;
  } catch {
    return url.trim();
  }
}

function isRelevantInteraction(type: Array<"likes" | "comments">, interaction: "likes" | "comments") {
  return type.includes(interaction);
}

function isAccountHealthy(acc: any): boolean {
  if (!acc) return false;
  if (acc.status === "OK" || acc.status === "CONNECTED") return true;
  if (Array.isArray(acc.sources) && acc.sources.some((s: any) => s.status === "OK" || s.status === "CONNECTED")) return true;
  return false;
}

import {
  extractCompanyFromHeadline,
  isAuthorEmployeeOrAffiliate,
  normalizeText,
} from "@/lib/signals/employee-filter";
import { detectLeadLanguage } from "@/lib/signals/language-detector";

export async function POST(req: NextRequest) {
  const auth = await requireAuth(req);
  if (!auth.ok) return auth.response;

  try {
    const body = await req.json();
    let accountId = String(body.accountId || "").replace(/^acc-li-/, "").trim();
    const competitorUrl = String(body.competitorUrl || "").trim();
    const competitorName = String(body.competitorName || "").trim();
    const interactionTypes = Array.isArray(body.interactionTypes)
      ? body.interactionTypes.filter((value: unknown): value is "likes" | "comments" => value === "likes" || value === "comments")
      : ["comments"];
    const limit = Math.min(10, Math.max(1, Number(body.limit) || 10));
    const batchLimit = Math.min(100, Math.max(10, Number(body.batchLimit) || 50));
    const monitorId = String(body.monitorId || competitorUrl || "default").trim();
    const isAutoMode = body.isSilent === true || body.autoMode === true;
    const minCommentThreshold = Math.max(0, Number(body.minCommentThreshold) || 0);
    const excludeAuthorEmployees = body.excludeAuthorEmployees !== false;

    const rawKeywords = Array.isArray(body.keywordsFilter)
      ? body.keywordsFilter
      : typeof body.keywordsFilter === "string"
      ? body.keywordsFilter.split(",")
      : [];
    const keywordsFilter = rawKeywords
      .map((k: string) => normalizeText(String(k || "").trim()))
      .filter(Boolean);

    if (!unipile.isConfigured()) {
      return NextResponse.json({ items: [], source: "unavailable", reason: "unipile_not_configured" }, { status: 503 });
    }

    const resolvedAcc = resolveWorkspaceUnipileAccountId(auth, accountId || undefined, {
      allowScannerFallback: true,
    });
    if (resolvedAcc.forbidden) {
      return NextResponse.json({ error: resolvedAcc.error || "Acceso denegado a la cuenta." }, { status: 403 });
    }
    accountId = resolvedAcc.accountId || "";

    if (!accountId || !competitorUrl) {
      return NextResponse.json({ error: "accountId y competitorUrl son obligatorios" }, { status: 400 });
    }

    const db = getSocialSellingDb();
    const budget = getAccountDailyHarvest(db, auth.workspaceId, accountId);
    const pendingInQueue = getPendingQueueCount(db, auth.workspaceId);

    if (isAutoMode && (pendingInQueue >= QUEUE_FULL_THRESHOLD || budget.remaining <= 0)) {
      return NextResponse.json({
        items: [],
        pausedByBudget: true,
        pauseReason: pendingInQueue >= QUEUE_FULL_THRESHOLD ? "queue_full" : "daily_budget_reached",
        leadsExtractedCount: 0,
        harvestStatus: getWorkspaceHarvestStatus(db, auth.workspaceId),
        source: "budget_guard",
      });
    }

    const effectiveBatchLimit = isAutoMode
      ? Math.min(batchLimit, Math.max(10, budget.remaining))
      : Math.min(batchLimit, Math.max(10, budget.remaining || 25));

    let identifier = extractIdentifier(competitorUrl);
    const isCompany = !competitorUrl.includes("/in/");

    // Unipile requiere ID numérico para posts de empresas (ej. 1441 para Google o 97885580 para Adapta).
    // Si el identificador extraído de la URL es texto, lo enriquecemos primero con getCompanyProfile con timeout protegido.
    if (isCompany && !/^\d+$/.test(identifier)) {
      try {
        const compPromise = unipile.getCompanyProfile({ account_id: accountId, identifier });
        const timeoutComp = new Promise<any>((resolve) => setTimeout(() => resolve(null), 3000));
        const compProfile = await Promise.race([compPromise, timeoutComp]);
        if (compProfile?.id && /^\d+$/.test(String(compProfile.id))) {
          identifier = String(compProfile.id);
        }
      } catch (e) {
        console.warn("[CompetitorsScan] No se pudo resolver ID numérico de empresa:", e);
      }
    } else if (!isCompany) {
      // Para perfiles personales, resolver provider_id interno para evitar error 422 invalid_recipient
      try {
        const userPromise = unipile.resolveProfile(identifier, accountId);
        const timeoutUser = new Promise<any>((resolve) => setTimeout(() => resolve(null), 3000));
        const userProfile = await Promise.race([userPromise, timeoutUser]);
        if (userProfile?.provider_id) {
          identifier = userProfile.provider_id;
        }
      } catch (e) {
        console.warn("[CompetitorsScan] No se pudo resolver provider_id para perfil personal:", e);
      }
    }

    let posts: any[] = [];
    try {
      if (!isCompany || /^\d+$/.test(identifier)) {
        const postsPromise = unipile.getUserPosts({
          account_id: accountId,
          identifier,
          limit,
          is_company: isCompany,
        });
        const timeoutPosts = new Promise<any>((_, reject) =>
          setTimeout(() => reject(new Error("Timeout obteniendo posts de usuario")), 8000)
        );
        posts = await Promise.race([postsPromise, timeoutPosts]);
      } else {
        // Si no se obtuvo ID numérico de empresa, buscar posts relacionados con la empresa en LinkedIn
        const searchPromise = unipile.searchLinkedIn({
          account_id: accountId,
          category: "posts",
          keywords: competitorName || identifier,
          limit: Math.min(limit, 6),
        });
        const timeoutSearch = new Promise<any>((_, reject) =>
          setTimeout(() => reject(new Error("Timeout en búsqueda")), 8000)
        );
        const searchRes = await Promise.race([searchPromise, timeoutSearch]);
        posts = Array.isArray(searchRes?.items) ? searchRes.items : [];
      }
    } catch (postsErr: any) {
      console.warn("[CompetitorsScan] Búsqueda directa no disponible, intentando búsqueda por palabra clave:", postsErr?.message || postsErr);
      try {
        const fallbackSearchPromise = unipile.searchLinkedIn({
          account_id: accountId,
          category: "posts",
          keywords: competitorName || identifier,
          limit: Math.min(limit, 5),
        });
        const timeoutFallback = new Promise<any>((resolve) => setTimeout(() => resolve({ items: [] }), 6000));
        const fallbackSearch = await Promise.race([fallbackSearchPromise, timeoutFallback]);
        posts = Array.isArray(fallbackSearch?.items) ? fallbackSearch.items : [];
      } catch {}
    }

    if (!posts || posts.length === 0) {
      return NextResponse.json({
        items: [],
        scannedPosts: [],
        source: "unipile_live",
        message: `No se encontraron publicaciones recientes para "${competitorName}" en LinkedIn.`,
      });
    }

    // Si se especificaron palabras clave, filtrar publicaciones que contengan alguno de los términos (sin acentos/mayúsculas)
    let matchingPosts = keywordsFilter.length > 0
      ? posts.filter((post) => {
          const text = normalizeText(String(post.text || ""));
          return keywordsFilter.some((kw: string) => text.includes(kw));
        })
      : posts;

    if (keywordsFilter.length > 0 && matchingPosts.length === 0) {
      return NextResponse.json({
        items: [],
        postsScanned: 0,
        scannedPosts: [],
        leadsExtractedCount: 0,
        harvestStatus: getWorkspaceHarvestStatus(db, auth.workspaceId),
        source: "unipile_live",
        message: `Ninguna publicación reciente de "${competitorName}" coincide con las palabras clave filtradas.`,
      });
    }

    // Si se especificó umbral mínimo de comentarios (tracción mínima), respetar estrictamente el umbral
    if (minCommentThreshold > 0) {
      matchingPosts = matchingPosts.filter((post) => {
        const comments = Number(post.comments_count ?? post.commentsCount ?? (post as any).comments ?? post.num_comments ?? 0);
        return comments >= minCommentThreshold;
      });
      if (matchingPosts.length === 0) {
        return NextResponse.json({
          items: [],
          postsScanned: 0,
          scannedPosts: [],
          leadsExtractedCount: 0,
          harvestStatus: getWorkspaceHarvestStatus(db, auth.workspaceId),
          source: "unipile_live",
          message: `Ninguna publicación reciente de "${competitorName}" alcanza el mínimo de ${minCommentThreshold} comentarios.`,
        });
      }
    }

    const postsToProcess = matchingPosts;
    const registryWs = resolveRegistryWorkspaceId(db, auth.workspaceId);
    const protectedUrls = getProtectedUrlSet(db, registryWs);

    // Rotación Round-Robin sobre todos los posts no agotados (prioriza nunca cosechados y luego los más antiguos)
    const rotatedPosts = orderPostsRoundRobin(
      db,
      auth.workspaceId,
      monitorId,
      postsToProcess,
      (p) => String(p.id || p.post_id || "")
    );
    const maxPostsToInspect = Math.min(rotatedPosts.length, limit);

    // Preparar entidades del autor y competidor para el filtro anti-engagement interno
    const rawEntities = [competitorName, identifier];
    const targetEntitiesSet = new Set<string>();
    for (const ent of rawEntities) {
      if (!ent || typeof ent !== "string" || ent.trim().length < 2) continue;
      const clean = ent.trim();
      targetEntitiesSet.add(clean);
      targetEntitiesSet.add(clean.replace(/\s+/g, ""));
      targetEntitiesSet.add(clean.replace(/[\-_]/g, " "));
      targetEntitiesSet.add(clean.replace(/[\-_]/g, ""));
    }
    const targetEntities = Array.from(targetEntitiesSet);

    let excludedEmployeesCount = 0;
    const leadMap = new Map<string, Record<string, unknown>>();
    const actuallyScannedPosts: any[] = [];

    const wantsComments = isRelevantInteraction(interactionTypes, "comments");
    const wantsLikes = isRelevantInteraction(interactionTypes, "likes");

    const isProtectedUrl = (url: string) => {
      if (!url) return false;
      const norm = url.trim().toLowerCase().replace(/\/+$/, "");
      if (protectedUrls.has(norm)) return true;
      const slugMatch = norm.match(/linkedin\.com\/in\/([^/?#&]+)/i);
      return slugMatch ? protectedUrls.has(`https://www.linkedin.com/in/${slugMatch[1]}`) : false;
    };

    for (let pIdx = 0; pIdx < maxPostsToInspect; pIdx++) {
      if (leadMap.size >= effectiveBatchLimit) break;

      const post = rotatedPosts[pIdx];
      if (pIdx > 0) {
        await new Promise((resolve) => setTimeout(resolve, 250 + Math.floor(Math.random() * 200)));
      }

      const postAuthorName = post?.author?.name || "";
      const currentTargets = [...targetEntities, postAuthorName].filter(
        (t): t is string => typeof t === "string" && t.trim().length >= 2
      );

      let cItems: any[] = [];
      let rItems: any[] = [];

      if (post.comments_items || post.reactions_items) {
        cItems = post.comments_items || [];
        rItems = post.reactions_items || [];
        actuallyScannedPosts.push(post);
      } else {
        const postIdStr = String(post.id || post.post_id || "").trim();
        const savedCursor = getPostCursor(db, auth.workspaceId, monitorId, postIdStr);
        if (savedCursor?.exhausted) continue;

        let nextCommentsCursor: string | null = savedCursor?.commentsCursor || null;
        let nextReactionsCursor: string | null = savedCursor?.reactionsCursor || null;
        let commentsQueried = false;
        let reactionsQueried = false;

        const commentsExhaustedAlready =
          !wantsComments || (Boolean(savedCursor) && !savedCursor?.commentsCursor);
        const reactionsExhaustedAlready =
          !wantsLikes || (Boolean(savedCursor) && !savedCursor?.reactionsCursor);

        if (wantsComments && !commentsExhaustedAlready && leadMap.size < effectiveBatchLimit) {
          const remainingNeeded = effectiveBatchLimit - leadMap.size;
          const pageLimit = Math.min(HARVEST_PAGE_SIZE, Math.max(10, remainingNeeded));
          const commentsRes = await unipile
            .getPostComments(post.id, accountId, pageLimit, savedCursor?.commentsCursor || undefined)
            .catch(() => ({ items: [], cursor: null }));
          cItems = commentsRes.items || [];
          nextCommentsCursor = commentsRes.cursor || null;
          commentsQueried = true;
        }

        // Procesar comentarios inmediatamente antes de decidir si hace falta pedir reacciones
        for (const comment of cItems) {
          if (leadMap.size >= effectiveBatchLimit) break;
          const author = comment.author;
          if (!author?.id || leadMap.has(author.id)) continue;

          const fullName =
            author.name ||
            [author.first_name, author.last_name].filter(Boolean).join(" ") ||
            "Miembro de LinkedIn";
          const headline = author.headline || "";
          const effectiveCompany = extractCompanyFromHeadline(headline) || "";

          if (excludeAuthorEmployees) {
            const isEmployee = isAuthorEmployeeOrAffiliate(
              { fullName, headline, company: effectiveCompany },
              currentTargets
            );
            if (isEmployee) {
              excludedEmployeesCount++;
              continue;
            }
          }

          const commentText = comment.text || "";
          const authorLinkedinUrl =
            author.profile_url ||
            (author.public_identifier ? `https://www.linkedin.com/in/${author.public_identifier}` : "");
          if (isProtectedUrl(authorLinkedinUrl)) continue;

          const detectedCommentLang = detectLeadLanguage({
            fullName,
            headline,
            location: "",
            linkedinUrl: authorLinkedinUrl,
            signalSnippet: commentText,
            competitorName,
          });

          leadMap.set(author.id, {
            providerId: author.id,
            fullName,
            headline: headline || "Profesional en LinkedIn",
            company: effectiveCompany,
            location: "",
            linkedinUrl: authorLinkedinUrl,
            avatarUrl:
              lookupCachedAvatarUrl(db, { linkedinUrl: authorLinkedinUrl, providerId: author.id }) ||
              extractUnipilePictureUrl(author, (comment as any).author_details) ||
              undefined,
            signalSnippet: `Comentó en el post de ${competitorName || "la cuenta monitorizada"}: “${commentText}”`,
            signalType: "comment",
            intentLevel: "medium_high",
            intentScore: 90,
            sourcePostId: post.id,
            sourceCommentId: comment.id || undefined,
            leadCommentText: commentText,
            language: detectedCommentLang,
          });
        }

        if (wantsLikes && !reactionsExhaustedAlready && leadMap.size < effectiveBatchLimit) {
          const remainingNeeded = effectiveBatchLimit - leadMap.size;
          const pageLimit = Math.min(HARVEST_PAGE_SIZE, Math.max(10, remainingNeeded));
          const reactionsRes = await unipile
            .getPostReactions(post.id, accountId, pageLimit, savedCursor?.reactionsCursor || undefined)
            .catch(() => ({ items: [], cursor: null }));
          rItems = reactionsRes.items || [];
          nextReactionsCursor = reactionsRes.cursor || null;
          reactionsQueried = true;
        }

        for (const reaction of rItems) {
          if (leadMap.size >= effectiveBatchLimit) break;
          const author = reaction.author;
          if (!author?.id || leadMap.has(author.id)) continue;

          const fullName = author.name || "Miembro de LinkedIn";
          const headline = author.headline || "";
          const effectiveCompany = extractCompanyFromHeadline(headline) || "";

          if (excludeAuthorEmployees) {
            const isEmployee = isAuthorEmployeeOrAffiliate(
              { fullName, headline, company: effectiveCompany },
              currentTargets
            );
            if (isEmployee) {
              excludedEmployeesCount++;
              continue;
            }
          }

          const reactionLinkedinUrl =
            author.profile_url ||
            (author.public_identifier ? `https://www.linkedin.com/in/${author.public_identifier}` : "");
          if (isProtectedUrl(reactionLinkedinUrl)) continue;

          const detectedReactionLang = detectLeadLanguage({
            fullName,
            headline,
            location: "",
            linkedinUrl: reactionLinkedinUrl,
            competitorName,
          });

          leadMap.set(author.id, {
            providerId: author.id,
            fullName,
            headline: headline || "Profesional en LinkedIn",
            company: effectiveCompany,
            location: "",
            linkedinUrl: reactionLinkedinUrl,
            avatarUrl:
              lookupCachedAvatarUrl(db, { linkedinUrl: reactionLinkedinUrl, providerId: author.id }) ||
              extractUnipilePictureUrl(author, (reaction as any).author_details) ||
              undefined,
            signalSnippet: `Reaccionó al post de ${competitorName || "la cuenta monitorizada"}`,
            signalType: "reaction",
            intentLevel: "medium",
            intentScore: 80,
            sourcePostId: post.id,
            language: detectedReactionLang,
          });
        }

        const totalAvailable = Math.max(
          Number(post.comments_count ?? post.num_comments ?? 0) +
            Number(post.reactions_count ?? post.num_likes ?? 0),
          cItems.length + rItems.length
        );
        const commentsDone = !wantsComments || (commentsQueried && !nextCommentsCursor) || commentsExhaustedAlready;
        const reactionsDone = !wantsLikes || (reactionsQueried && !nextReactionsCursor) || reactionsExhaustedAlready;
        const isExhausted =
          commentsDone &&
          reactionsDone &&
          (cItems.length > 0 || rItems.length > 0 || Boolean(savedCursor));

        savePostCursor(db, {
          workspaceId: auth.workspaceId,
          monitorId,
          postId: postIdStr,
          postLabel: String(post.text || competitorName || "").slice(0, 120),
          commentsCursor: nextCommentsCursor,
          reactionsCursor: nextReactionsCursor,
          totalAvailable,
          newlyHarvested: cItems.length + rItems.length,
          exhausted: isExhausted,
        });

        actuallyScannedPosts.push(post);
        continue;
      }

      // Procesar comentarios/reacciones embebidos (respaldo verificado)
      for (const comment of cItems) {
        if (leadMap.size >= effectiveBatchLimit) break;
        const author = comment.author;
        if (!author?.id || leadMap.has(author.id)) continue;
        const fullName =
          author.name ||
          [author.first_name, author.last_name].filter(Boolean).join(" ") ||
          "Miembro de LinkedIn";
        const headline = author.headline || "";
        const effectiveCompany = extractCompanyFromHeadline(headline) || "";
        if (
          excludeAuthorEmployees &&
          isAuthorEmployeeOrAffiliate({ fullName, headline, company: effectiveCompany }, currentTargets)
        ) {
          excludedEmployeesCount++;
          continue;
        }
        const authorLinkedinUrl =
          author.profile_url ||
          (author.public_identifier ? `https://www.linkedin.com/in/${author.public_identifier}` : "");
        if (isProtectedUrl(authorLinkedinUrl)) continue;
        leadMap.set(author.id, {
          providerId: author.id,
          fullName,
          headline: headline || "Profesional en LinkedIn",
          company: effectiveCompany,
          location: "",
          linkedinUrl: authorLinkedinUrl,
          avatarUrl:
            lookupCachedAvatarUrl(db, { linkedinUrl: authorLinkedinUrl, providerId: author.id }) ||
            extractUnipilePictureUrl(author, (comment as any).author_details) ||
            undefined,
          signalSnippet: `Comentó en el post de ${competitorName || "la cuenta monitorizada"}: “${comment.text || ""}”`,
          signalType: "comment",
          intentLevel: "medium_high",
          intentScore: 90,
          sourcePostId: post.id,
          sourceCommentId: comment.id || undefined,
          leadCommentText: comment.text || "",
          language: detectLeadLanguage({
            fullName,
            headline,
            location: "",
            linkedinUrl: authorLinkedinUrl,
            signalSnippet: comment.text || "",
            competitorName,
          }),
        });
      }
      for (const reaction of rItems) {
        if (leadMap.size >= effectiveBatchLimit) break;
        const author = reaction.author;
        if (!author?.id || leadMap.has(author.id)) continue;
        const fullName = author.name || "Miembro de LinkedIn";
        const headline = author.headline || "";
        const effectiveCompany = extractCompanyFromHeadline(headline) || "";
        if (
          excludeAuthorEmployees &&
          isAuthorEmployeeOrAffiliate({ fullName, headline, company: effectiveCompany }, currentTargets)
        ) {
          excludedEmployeesCount++;
          continue;
        }
        const reactionLinkedinUrl =
          author.profile_url ||
          (author.public_identifier ? `https://www.linkedin.com/in/${author.public_identifier}` : "");
        if (isProtectedUrl(reactionLinkedinUrl)) continue;
        leadMap.set(author.id, {
          providerId: author.id,
          fullName,
          headline: headline || "Profesional en LinkedIn",
          company: effectiveCompany,
          location: "",
          linkedinUrl: reactionLinkedinUrl,
          avatarUrl:
            lookupCachedAvatarUrl(db, { linkedinUrl: reactionLinkedinUrl, providerId: author.id }) ||
            extractUnipilePictureUrl(author, (reaction as any).author_details) ||
            undefined,
          signalSnippet: `Reaccionó al post de ${competitorName || "la cuenta monitorizada"}`,
          signalType: "reaction",
          intentLevel: "medium",
          intentScore: 80,
          sourcePostId: post.id,
          language: detectLeadLanguage({
            fullName,
            headline,
            location: "",
            linkedinUrl: reactionLinkedinUrl,
            competitorName,
          }),
        });
      }
    }

    // No inyectar leads ficticios si no hubo interacciones reales en las publicaciones vivas

    const fallbackFeedUrl = isCompany
      ? `${competitorUrl.replace(/\/$/, "")}/posts/`
      : `${competitorUrl.replace(/\/$/, "")}/recent-activity/all/`;

    const scannedPosts = actuallyScannedPosts.map((post: any) => {
      const postId = String(post.id || post.post_id || "").trim();
      let directPostUrl = "";
      if (postId) {
        if (postId.startsWith("urn:li:activity:")) {
          directPostUrl = `https://www.linkedin.com/feed/update/${postId}/`;
        } else if (/^\d+$/.test(postId)) {
          directPostUrl = `https://www.linkedin.com/feed/update/urn:li:activity:${postId}/`;
        } else if (postId.startsWith("urn:li:")) {
          directPostUrl = `https://www.linkedin.com/feed/update/${postId}/`;
        }
      }

      let postUrl =
        post.share_url ||
        post.url ||
        directPostUrl ||
        fallbackFeedUrl;

      if (typeof postUrl === "string") {
        postUrl = postUrl.replace(/\/detail\/recent-activity\/shares\/?/, "/recent-activity/all/");
      }
      const rawText = String(post.text || post.commentary || "").trim();
      const text = rawText || "Publicación auditada en LinkedIn";
      return {
        id: postId || `post-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        url: postUrl,
        text: text.length > 150 ? text.slice(0, 150) + "..." : text,
        authorName: competitorName,
        reactionsCount: Number(post.reactions_count ?? post.reaction_counter ?? post.num_likes ?? 0),
        commentsCount: Number(post.comments_count ?? post.comment_counter ?? post.num_comments ?? 0),
        scannedAt: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
      };
    });

    const filtered = filterProtectedProspects(db, registryWs, Array.from(leadMap.values()));
    const finalKept = filtered.kept.slice(0, effectiveBatchLimit);
    scheduleAvatarCaching(
      finalKept
        .filter(
          (item) =>
            typeof item.avatarUrl === "string" &&
            item.avatarUrl.length > 0 &&
            !item.avatarUrl.startsWith("/api/avatars/")
        )
        .map((item) => ({
          linkedinUrl: typeof item.linkedinUrl === "string" ? item.linkedinUrl : null,
          providerId: typeof item.providerId === "string" ? item.providerId : null,
          sourceUrl: item.avatarUrl as string,
        }))
    );
    if (finalKept.length > 0) {
      incrementAccountDailyHarvest(db, auth.workspaceId, accountId, finalKept.length);
    }

    return NextResponse.json({
      items: finalKept,
      postsScanned: actuallyScannedPosts.length,
      scannedPosts,
      excludedEmployeesCount,
      skippedProtectedCount: filtered.skipped,
      batchLimit: effectiveBatchLimit,
      leadsExtractedCount: finalKept.length,
      rotationMode: "round_robin",
      harvestStatus: getWorkspaceHarvestStatus(db, auth.workspaceId),
      source: "unipile_live",
    });
  } catch (error) {
    console.error("[CompetitorsScan] Error en auditoría real:", error);
    return NextResponse.json({ items: [], source: "error", reason: "competitor_scan_failed" }, { status: 502 });
  }
}
