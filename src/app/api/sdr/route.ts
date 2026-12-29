import { requireAuth } from "@/lib/auth/session";
import { getSocialSellingDb } from "@/lib/persistence/db";
import { NextRequest, NextResponse } from "next/server";

const ALLOWED_KEYS = new Set(["config", "knowledge", "pending", "logs", "products"]);

function toScopedKey(workspaceId: string, logicalKey: string): string {
  return workspaceId === "default" ? logicalKey : `${workspaceId}:${logicalKey}`;
}

function toLogicalKey(workspaceId: string, dbKey: string): string {
  const prefix = `${workspaceId}:`;
  return dbKey.startsWith(prefix) ? dbKey.slice(prefix.length) : dbKey;
}

export async function GET(req: NextRequest) {
  const auth = await requireAuth(req);
  if (!auth.ok) return auth.response;

  try {
    const { searchParams } = new URL(req.url);
    const key = searchParams.get("key");
    const db = getSocialSellingDb();

    if (key) {
      if (!ALLOWED_KEYS.has(key)) {
        return NextResponse.json({ ok: false, error: "Clave SDR inválida." }, { status: 400 });
      }
      const scopedKey = toScopedKey(auth.workspaceId, key);
      const row = db
        .prepare("SELECT payload_json FROM sdr_state_v2 WHERE key = ? AND workspace_id = ?")
        .get(scopedKey, auth.workspaceId) as { payload_json: string } | undefined;
      return NextResponse.json({
        ok: true,
        key,
        data: row ? JSON.parse(row.payload_json) : null,
      });
    }

    const rows = db
      .prepare("SELECT key, payload_json FROM sdr_state_v2 WHERE workspace_id = ?")
      .all(auth.workspaceId) as Array<{
      key: string;
      payload_json: string;
    }>;
    const state: Record<string, unknown> = {};
    for (const r of rows) {
      const logical = toLogicalKey(auth.workspaceId, r.key);
      if (!ALLOWED_KEYS.has(logical)) continue;
      try {
        state[logical] = JSON.parse(r.payload_json);
      } catch {
        state[logical] = null;
      }
    }
    return NextResponse.json({ ok: true, state });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Error al consultar estado SDR";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireAuth(req);
  if (!auth.ok) return auth.response;

  try {
    const body = await req.json().catch(() => ({}));
    const key = String(body.key || "");
    if (!ALLOWED_KEYS.has(key) || body.data === undefined) {
      return NextResponse.json(
        { ok: false, error: "Se requiere 'key' (config|knowledge|pending|logs|products) y 'data'." },
        { status: 400 }
      );
    }

    const db = getSocialSellingDb();
    const scopedKey = toScopedKey(auth.workspaceId, key);
    db.prepare(`
      INSERT INTO sdr_state_v2 (key, workspace_id, updated_at, payload_json)
      VALUES (?, ?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET
        updated_at = excluded.updated_at,
        payload_json = excluded.payload_json
      WHERE sdr_state_v2.workspace_id = excluded.workspace_id
    `).run(scopedKey, auth.workspaceId, new Date().toISOString(), JSON.stringify(body.data));

    return NextResponse.json({ ok: true, key });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Error al guardar estado SDR";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
