import { requireAuth } from "@/lib/auth/session";
import { unipile } from "@/lib/unipile/client";
import { extractUnipilePostMedia } from "@/lib/unipile/post-media";
import { resolveWorkspaceUnipileAccountId } from "@/lib/unipile/workspace-account";
import { NextRequest, NextResponse } from "next/server";

const isAccountHealthy = (acc: any) => {
  if (!acc) return false;
  const st = String(acc.status || "").toLowerCase();
  if (st === "ok" || st === "connected" || st === "running") return true;
  return (
    Array.isArray(acc.sources) &&
    acc.sources.some((s: any) => {
      const sSt = String(s?.status || "").toLowerCase();
      return sSt === "ok" || sSt === "connected" || sSt === "running";
    })
  );
};

/**
 * Consulta el detalle de un post específico en Unipile para recuperar URLs completas
 * de PDF/documento o diapositivas que la búsqueda general no siempre incluye.
 */
export async function POST(req: NextRequest) {
  const auth = await requireAuth(req);
  if (!auth.ok) return auth.response;

  try {
    const body = await req.json();
    const postId = typeof body?.postId === "string" ? body.postId.trim() : "";
    const socialId = typeof body?.socialId === "string" ? body.socialId.trim() : "";
    const requestedAccountId = typeof body?.accountId === "string" ? body.accountId.trim() : "";

    if (!postId && !socialId) {
      return NextResponse.json({ error: "postId requerido" }, { status: 400 });
    }

    const resolvedAcc = resolveWorkspaceUnipileAccountId(auth, requestedAccountId || undefined, {
      allowScannerFallback: true,
    });
    if (resolvedAcc.forbidden) {
      return NextResponse.json(
        { success: false, error: resolvedAcc.error || "Acceso denegado a la cuenta." },
        { status: 403 }
      );
    }
    const targetAccountId = resolvedAcc.accountId || "";

    if (!targetAccountId) {
      return NextResponse.json(
        { success: false, documentUrl: null, mediaUrl: null, mediaUrls: [] },
        { status: 200 }
      );
    }

    let rawPost = postId ? await unipile.getPost(postId, targetAccountId) : null;
    if (!rawPost && socialId && socialId !== postId) {
      rawPost = await unipile.getPost(socialId, targetAccountId);
    }

    if (!rawPost) {
      return NextResponse.json(
        { success: false, documentUrl: null, mediaUrl: null, mediaUrls: [] },
        { status: 200 }
      );
    }

    const extracted = extractUnipilePostMedia(rawPost);
    return NextResponse.json({
      success: Boolean(extracted.documentUrl || extracted.mediaUrls.length > 0),
      ...extracted,
    });
  } catch (error: any) {
    console.warn("[Posts Detail] Error obteniendo detalle:", error?.message || error);
    return NextResponse.json(
      { success: false, documentUrl: null, mediaUrl: null, mediaUrls: [] },
      { status: 200 }
    );
  }
}
