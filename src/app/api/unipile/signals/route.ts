import { requireAuth } from '@/lib/auth/session';
import { NextRequest, NextResponse } from 'next/server';
import { unipile } from '@/lib/unipile/client';
import { resolveWorkspaceUnipileAccountId } from '@/lib/unipile/workspace-account';
import { getSocialSellingDb } from '@/lib/persistence/db';
import {
  getPostCursor,
  HARVEST_PAGE_SIZE,
  savePostCursor,
} from '@/lib/signals/harvest-budget';
import {
  getAccountDailyValueComments,
  incrementAccountDailyValueComments,
  recordCommentedPost,
} from '@/lib/ai/workspace-value-prop';
import {
  extractUnipilePictureUrl,
  lookupCachedAvatarUrl,
  scheduleAvatarCaching,
} from '@/lib/leads/avatar-cache';
import {
  filterProtectedProspects,
  resolveRegistryWorkspaceId,
} from '@/lib/prospects/registry';

export function extractLinkedInActivityUrn(input: string): string {
  if (!input || typeof input !== 'string') return '';
  const trimmed = input.trim();

  // 1. Si contiene urn:li:activity:\d+
  const urnMatch = trimmed.match(/urn:li:activity:(\d+)/i);
  if (urnMatch) return `urn:li:activity:${urnMatch[1]}`;

  // 2. Si contiene activity-\d+ o activity:(\d+)
  const activityMatch = trimmed.match(/activity-([0-9]{10,25})/i);
  if (activityMatch) return `urn:li:activity:${activityMatch[1]}`;

  // 3. Si contiene urn:li:share:\d+
  const shareMatch = trimmed.match(/urn:li:share:(\d+)/i);
  if (shareMatch) return `urn:li:share:${shareMatch[1]}`;

  // 4. Si contiene urn:li:ugcPost:\d+
  const ugcMatch = trimmed.match(/urn:li:ugcPost:(\d+)/i);
  if (ugcMatch) return `urn:li:ugcPost:${ugcMatch[1]}`;

  // 5. Si es puramente un número largo (ID numérico)
  const numMatch = trimmed.match(/^([0-9]{10,25})$/);
  if (numMatch) return `urn:li:activity:${numMatch[1]}`;

  // 6. Si ya tiene formato urn:li:
  if (trimmed.startsWith('urn:li:')) return trimmed;

  return trimmed;
}

export async function POST(req: NextRequest) {
  const auth = await requireAuth(req);
  if (!auth.ok) return auth.response;

  try {
    const body = await req.json();
    let { action, accountId, postId: rawPostId, text, reactionType } = body;

    if (!rawPostId) {
      return NextResponse.json({ error: 'postId es obligatorio' }, { status: 400 });
    }

    const resolved = resolveWorkspaceUnipileAccountId(
      auth,
      typeof accountId === 'string' ? accountId : undefined,
      { allowScannerFallback: false }
    );
    if (!resolved.ok || !resolved.accountId) {
      return NextResponse.json(
        { error: resolved.error || 'No se encontro una cuenta activa de LinkedIn conectada' },
        { status: resolved.forbidden ? 403 : 400 }
      );
    }
    const cleanAccountId = resolved.accountId;

    const postId = extractLinkedInActivityUrn(rawPostId);

    if (action === 'react') {
      const result = await unipile.reactToPost({
        account_id: cleanAccountId,
        post_id: postId,
        reaction_type: reactionType || 'like',
      });
      return NextResponse.json({
        ok: true,
        action: 'react',
        result,
        mode: unipile.isSandboxMode() ? 'sandbox' : 'live',
      });
    }

    if (action === 'comment') {
      if (!text || !text.trim()) {
        return NextResponse.json({ error: 'El texto del comentario es obligatorio' }, { status: 400 });
      }
      const isValueAssistant = body.source === 'value_comment_assistant';
      const db = getSocialSellingDb();
      if (isValueAssistant) {
        const quota = getAccountDailyValueComments(db, auth.workspaceId, cleanAccountId);
        if (quota.remaining <= 0) {
          return NextResponse.json(
            {
              ok: false,
              error: `Alcanzaste el límite seguro de ${quota.limit} comentarios de valor hoy para proteger tu cuenta de LinkedIn.`,
              dailyCommentsUsed: quota.used,
              dailyCommentsLimit: quota.limit,
            },
            { status: 429 }
          );
        }
      }
      const result = await unipile.commentOnPost({
        account_id: cleanAccountId,
        post_id: postId,
        text: text.trim(),
      });
      const updatedQuota = isValueAssistant
        ? incrementAccountDailyValueComments(db, auth.workspaceId, cleanAccountId)
        : null;
      const commentedPostKey = isValueAssistant
        ? recordCommentedPost(db, {
            workspaceId: auth.workspaceId,
            accountId: cleanAccountId,
            postIdOrUrl: postId,
            postUrl: typeof body.postUrl === 'string' ? body.postUrl : String(rawPostId),
            commentText: text.trim(),
          })
        : '';
      return NextResponse.json({
        ok: true,
        action: 'comment',
        result,
        ...(updatedQuota
          ? {
              dailyCommentsUsed: updatedQuota.used,
              dailyCommentsLimit: updatedQuota.limit,
              commentedPostKey,
            }
          : {}),
        mode: unipile.isSandboxMode() ? 'sandbox' : 'live',
      });
    }

    return NextResponse.json({ error: 'Accion no valida (usa react o comment)' }, { status: 400 });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Error al interactuar con el post';
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

export async function GET(req: NextRequest) {
  const auth = await requireAuth(req);
  if (!auth.ok) return auth.response;

  try {
    const { searchParams } = new URL(req.url);
    const rawPostId = searchParams.get('postId');
    const rawLimit = Number(searchParams.get('limit'));
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(rawLimit, 100) : 50;
    const useCursor = searchParams.get('useCursor') === 'true';
    const monitorId = (searchParams.get('monitorId') || 'my-posts').trim();

    if (!rawPostId) {
      return NextResponse.json({ error: 'Especifica el postId' }, { status: 400 });
    }

    const resolved = resolveWorkspaceUnipileAccountId(auth, searchParams.get('accountId'), {
      allowScannerFallback: true,
    });
    if (!resolved.ok || !resolved.accountId) {
      return NextResponse.json(
        { error: resolved.error || 'No se encontro una cuenta activa de LinkedIn conectada' },
        { status: resolved.forbidden ? 403 : 400 }
      );
    }
    const cleanAccountId = resolved.accountId;

    const postId = extractLinkedInActivityUrn(rawPostId);
    const db = getSocialSellingDb();
    const savedCursor = useCursor
      ? getPostCursor(db, auth.workspaceId, monitorId, postId)
      : null;
    const pageLimit = useCursor ? Math.min(HARVEST_PAGE_SIZE, limit) : limit;

    if (useCursor && savedCursor?.exhausted) {
      return NextResponse.json({
        ok: true,
        postId,
        post: null,
        totalCommentsCount: 0,
        skippedProtectedCount: 0,
        comments: [],
        reactions: [],
        exhausted: true,
        commentsCursor: null,
        reactionsCursor: null,
        mode: unipile.isSandboxMode() ? 'sandbox' : 'live',
      });
    }

    const [commentsResult, reactionsResult, postResult] = await Promise.allSettled([
      unipile.getPostComments(
        postId,
        cleanAccountId,
        pageLimit,
        useCursor ? savedCursor?.commentsCursor || undefined : undefined
      ),
      unipile.getPostReactions(
        postId,
        cleanAccountId,
        pageLimit,
        useCursor ? savedCursor?.reactionsCursor || undefined : undefined
      ),
      unipile.getPost(postId, cleanAccountId),
    ]);

    const rawComments = commentsResult.status === 'fulfilled' ? commentsResult.value.items || [] : [];
    const nextCommentsCursor =
      commentsResult.status === 'fulfilled' ? commentsResult.value.cursor || null : null;
    const avatarJobs: Array<{ linkedinUrl?: string; providerId?: string; sourceUrl?: string }> = [];

    const mappedComments = rawComments.map((c: any) => {
      const authorStr = typeof c.author === 'string' ? c.author : (c.author?.name || '');
      const details = c.author_details || {};
      const authorObj = typeof c.author === 'object' && c.author !== null ? c.author : {};

      const name =
        authorStr ||
        details.name ||
        authorObj.name ||
        [details.first_name || authorObj.first_name, details.last_name || authorObj.last_name].filter(Boolean).join(' ') ||
        'Decisor en LinkedIn';

      const headline =
        details.headline ||
        authorObj.headline ||
        details.title ||
        authorObj.title ||
        'Profesional B2B en LinkedIn';

      const profileUrl =
        details.profile_url ||
        authorObj.profile_url ||
        details.linkedin_url ||
        authorObj.linkedin_url ||
        (details.public_identifier
          ? `https://www.linkedin.com/in/${details.public_identifier}`
          : authorObj.public_identifier
          ? `https://www.linkedin.com/in/${authorObj.public_identifier}`
          : '');

      const authorId = details.id || authorObj.id || (typeof c.author === 'string' ? c.author : '') || `author-${Math.random()}`;
      const rawAvatar = extractUnipilePictureUrl(details, authorObj);
      if (rawAvatar && !rawAvatar.startsWith('/api/avatars/')) {
        avatarJobs.push({ linkedinUrl: profileUrl, providerId: authorId, sourceUrl: rawAvatar });
      }
      const avatarUrl =
        lookupCachedAvatarUrl(db, { linkedinUrl: profileUrl, providerId: authorId }) ||
        rawAvatar ||
        undefined;

      return {
        ...c,
        author: {
          id: authorId,
          name,
          headline,
          profile_url: profileUrl,
          picture_url: avatarUrl,
          profile_picture_url: avatarUrl,
          public_identifier:
            details.public_identifier ||
            authorObj.public_identifier ||
            (profileUrl ? profileUrl.split('/in/')[1]?.replace(/\/$/, '') : undefined),
          ...authorObj,
          ...details,
        },
      };
    });

    const registryWs = resolveRegistryWorkspaceId(db, auth.workspaceId);
    const commentCandidates = mappedComments.map((c: any) => ({
      ...c,
      linkedinUrl: c?.author?.profile_url || '',
      providerId: c?.author?.id || undefined,
    }));
    const filteredComments = filterProtectedProspects(db, registryWs, commentCandidates);
    const normalizedComments = filteredComments.kept;

    const rawReactions = reactionsResult.status === 'fulfilled' ? reactionsResult.value.items || [] : [];
    const nextReactionsCursor =
      reactionsResult.status === 'fulfilled' ? reactionsResult.value.cursor || null : null;
    const reactions = rawReactions.map((r: any) => {
      const rAuthor = r?.author || {};
      const rDetails = r?.author_details || {};
      const rProfileUrl =
        rAuthor.profile_url ||
        rDetails.profile_url ||
        (rAuthor.public_identifier ? `https://www.linkedin.com/in/${rAuthor.public_identifier}` : '');
      const rawReactionPic = extractUnipilePictureUrl(rAuthor, rDetails);
      if (rawReactionPic && !rawReactionPic.startsWith('/api/avatars/')) {
        avatarJobs.push({ linkedinUrl: rProfileUrl, providerId: rAuthor.id, sourceUrl: rawReactionPic });
      }
      const resolvedReactionPic =
        lookupCachedAvatarUrl(db, { linkedinUrl: rProfileUrl, providerId: rAuthor.id }) ||
        rawReactionPic ||
        undefined;
      return {
        ...r,
        author: {
          ...rAuthor,
          picture_url: resolvedReactionPic,
          profile_picture_url: resolvedReactionPic,
        },
      };
    });

    if (avatarJobs.length > 0) {
      scheduleAvatarCaching(avatarJobs);
    }
    const postDetails = postResult.status === 'fulfilled' ? postResult.value : null;

    if (useCursor) {
      const totalAvailable = Math.max(
        Number((postDetails as any)?.comment_counter ?? (postDetails as any)?.comments_count ?? 0) +
          Number((postDetails as any)?.reaction_counter ?? (postDetails as any)?.reactions_count ?? 0),
        rawComments.length + rawReactions.length
      );
      const isExhausted =
        !nextCommentsCursor &&
        !nextReactionsCursor &&
        (rawComments.length > 0 || rawReactions.length > 0 || Boolean(savedCursor));
      savePostCursor(db, {
        workspaceId: auth.workspaceId,
        monitorId,
        postId,
        postLabel: String((postDetails as any)?.text || rawPostId).slice(0, 120),
        commentsCursor: nextCommentsCursor,
        reactionsCursor: nextReactionsCursor,
        totalAvailable,
        newlyHarvested: rawComments.length + rawReactions.length,
        exhausted: isExhausted,
      });
    }

    return NextResponse.json({
      ok: true,
      postId,
      post: postDetails,
      totalCommentsCount: mappedComments.length,
      skippedProtectedCount: filteredComments.skipped,
      comments: normalizedComments.slice(0, limit),
      reactions,
      ...(useCursor
        ? {
            exhausted:
              !nextCommentsCursor &&
              !nextReactionsCursor &&
              (rawComments.length > 0 || rawReactions.length > 0 || Boolean(savedCursor)),
            commentsCursor: nextCommentsCursor,
            reactionsCursor: nextReactionsCursor,
          }
        : {}),
      mode: unipile.isSandboxMode() ? 'sandbox' : 'live',
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Error al obtener datos del post';
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
