import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth/session";
import { getSocialSellingDb } from "@/lib/persistence/db";
import { resolveWorkspaceUnipileAccountId } from "@/lib/unipile/workspace-account";
import { generateValueCommentSuggestions } from "@/lib/ai/post-comment-generator";
import {
  getAccountDailyValueComments,
  getCommentedPostKeys,
  getWorkspaceValueProposition,
} from "@/lib/ai/workspace-value-prop";

export async function GET(req: NextRequest) {
  const auth = await requireAuth(req);
  if (!auth.ok) return auth.response;

  try {
    const { searchParams } = new URL(req.url);
    const rawAccountId = searchParams.get("accountId")?.trim() || undefined;
    const db = getSocialSellingDb();
    const resolvedAcc = resolveWorkspaceUnipileAccountId(auth, rawAccountId, {
      allowScannerFallback: false,
    });
    const cleanAccId = resolvedAcc.accountId || rawAccountId?.replace(/^acc-li-/, "") || "default";
    const dailyQuota = getAccountDailyValueComments(db, auth.workspaceId, cleanAccId);
    const commentedPostKeys = getCommentedPostKeys(db, auth.workspaceId, cleanAccId);

    return NextResponse.json({
      ok: true,
      commentedPostKeys,
      dailyCommentsUsed: dailyQuota.used,
      dailyCommentsLimit: dailyQuota.limit,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Error consultando historial de comentarios";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireAuth(req);
  if (!auth.ok) return auth.response;

  try {
    const body = await req.json().catch(() => ({}));
    const postText = typeof body.postText === "string" ? body.postText.trim() : "";
    const authorName = typeof body.authorName === "string" ? body.authorName.trim() : undefined;
    const topic = typeof body.topic === "string" ? body.topic.trim() : undefined;
    const customFocus = typeof body.customFocus === "string" ? body.customFocus.trim() : undefined;
    const rawAccountId = typeof body.accountId === "string" ? body.accountId.trim() : undefined;

    if (!postText || postText.length < 10) {
      return NextResponse.json(
        { ok: false, error: "Se requiere el texto del post (mínimo 10 caracteres) para generar comentarios." },
        { status: 400 }
      );
    }

    const db = getSocialSellingDb();
    const resolvedAcc = resolveWorkspaceUnipileAccountId(auth, rawAccountId, {
      allowScannerFallback: false,
    });
    const cleanAccId = resolvedAcc.accountId || rawAccountId?.replace(/^acc-li-/, "") || "default";
    const valueProp = getWorkspaceValueProposition(db, auth.workspaceId, {
      accountId: cleanAccId,
    });
    const dailyQuota = getAccountDailyValueComments(db, auth.workspaceId, cleanAccId);

    const suggestions = await generateValueCommentSuggestions({
      postText,
      authorName,
      topic,
      companyName: valueProp.companyName,
      valueProposition: valueProp.valueProposition,
      customFocus,
    });

    return NextResponse.json({
      ok: true,
      suggestions,
      companyName: valueProp.companyName,
      hasCustomValueProp: valueProp.hasCustomValueProp,
      valuePropPreview: valueProp.valueProposition.slice(0, 220),
      dailyCommentsUsed: dailyQuota.used,
      dailyCommentsLimit: dailyQuota.limit,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Error generando comentarios de valor";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
