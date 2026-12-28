import { requireAuth } from "@/lib/auth/session";
import { unipile } from "@/lib/unipile/client";
import { resolveWorkspaceUnipileAccountId } from "@/lib/unipile/workspace-account";
import { NextResponse } from "next/server";

export async function POST(req: Request) {
  const auth = await requireAuth(req);
  if (!auth.ok) return auth.response;

  try {
    const body = await req.json().catch(() => ({}));
    const { text, attachments, firstComment } = body;
    const requestedAccountId = typeof body.account_id === "string" ? body.account_id : undefined;

    if (!text || typeof text !== "string" || !text.trim()) {
      return NextResponse.json(
        { error: "El cuerpo del post (texto) es obligatorio para publicar en LinkedIn." },
        { status: 400 }
      );
    }

    const resolved = resolveWorkspaceUnipileAccountId(auth, requestedAccountId, {
      allowScannerFallback: false,
    });
    if (!resolved.ok || !resolved.accountId) {
      return NextResponse.json(
        { error: resolved.error || "No hay una cuenta de LinkedIn conectada y activa (OK) para publicar." },
        { status: resolved.forbidden ? 403 : 400 }
      );
    }
    const targetAccountId = resolved.accountId;

    // Despachar publicación a LinkedIn a través de Unipile
    const result = await unipile.createPost({
      account_id: targetAccountId,
      text: text.trim(),
      attachments,
    });

    const postId = result.post_id || result.id || `up_post_${Date.now()}`;

    let firstCommentPublished = false;
    if (typeof firstComment === "string" && firstComment.trim()) {
      try {
        await unipile.commentOnPost({
          account_id: targetAccountId,
          post_id: postId,
          text: firstComment.trim(),
        });
        firstCommentPublished = true;
      } catch (fcErr) {
        console.warn("[Publish Post API] Error publicando primer comentario:", fcErr);
      }
    }

    return NextResponse.json({
      success: true,
      postId,
      firstCommentPublished,
      accountId: targetAccountId,
      accountName: "LinkedIn",
      publishedAt: new Date().toISOString(),
      message: "Publicación emitida exitosamente en LinkedIn.",
    });
  } catch (error: any) {
    console.error("[Publish Post API] Error:", error);
    const errBody = error?.body;
    let detailMessage = error.message;
    if (errBody) {
      try {
        const parsed = JSON.parse(errBody);
        detailMessage = parsed.detail || parsed.message || parsed.title || detailMessage;
      } catch {}
    }
    return NextResponse.json(
      { error: detailMessage || "Error al emitir publicación en LinkedIn a través del motor InhubFlow." },
      { status: error?.status || 500 }
    );
  }
}
