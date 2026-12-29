import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth/session";
import { getSocialSellingDb } from "@/lib/persistence/db";

type HabitId = "post" | "signals" | "comments" | "inbox";

interface HabitTaskState {
  done: boolean;
  autoDone: boolean;
  count: number;
  target: number;
}

interface DailyHabitsRow {
  workspace_id: string;
  habit_date: string;
  post_done: number;
  signals_done: number;
  comments_done: number;
  inbox_done: number;
  manual_overrides_json: string;
  updated_at: string;
}

const VALID_HABITS: HabitId[] = ["post", "signals", "comments", "inbox"];
const TARGETS: Record<HabitId, number> = {
  post: 1,
  signals: 1,
  comments: 3,
  inbox: 1,
};

function ensureDailyHabitsSchema(db: ReturnType<typeof getSocialSellingDb>): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS daily_growth_habits_v1 (
      workspace_id TEXT NOT NULL,
      habit_date TEXT NOT NULL,
      post_done INTEGER NOT NULL DEFAULT 0,
      signals_done INTEGER NOT NULL DEFAULT 0,
      comments_done INTEGER NOT NULL DEFAULT 0,
      inbox_done INTEGER NOT NULL DEFAULT 0,
      manual_overrides_json TEXT NOT NULL DEFAULT '{}',
      updated_at TEXT NOT NULL,
      PRIMARY KEY (workspace_id, habit_date)
    );
  `);
}

function normalizeDateKey(raw?: string | null): string {
  const s = String(raw || "").trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  return new Date().toISOString().slice(0, 10);
}

function shiftDateKey(dateKey: string, deltaDays: number): string {
  const [y, m, d] = dateKey.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return dt.toISOString().slice(0, 10);
}

function computeAutomaticCounts(
  db: ReturnType<typeof getSocialSellingDb>,
  workspaceId: string,
  dateKey: string
): Record<HabitId, number> {
  let post = 0;
  let signals = 0;
  let comments = 0;
  let inbox = 0;

  try {
    const row = db
      .prepare(
        `SELECT COUNT(*) AS total FROM viral_posts
         WHERE workspace_id = ?
           AND status IN ('published', 'scheduled')
           AND (substr(COALESCE(published_at, ''), 1, 10) = ?
                OR substr(COALESCE(scheduled_at, ''), 1, 10) = ?
                OR substr(COALESCE(created_at, ''), 1, 10) = ?)`
      )
      .get(workspaceId, dateKey, dateKey, dateKey) as { total: number } | undefined;
    post = Number(row?.total || 0);
  } catch {}

  try {
    const monRow = db
      .prepare(
        `SELECT COUNT(*) AS total FROM signal_monitors
         WHERE workspace_id = ?
           AND (substr(COALESCE(last_scan_at_iso, ''), 1, 10) = ?
                OR substr(COALESCE(updated_at, ''), 1, 10) = ?)`
      )
      .get(workspaceId, dateKey, dateKey) as { total: number } | undefined;
    const leadRow = db
      .prepare(
        `SELECT COUNT(*) AS total FROM crm_leads_360
         WHERE workspace_id = ?
           AND substr(COALESCE(created_at, ''), 1, 10) = ?`
      )
      .get(workspaceId, dateKey) as { total: number } | undefined;
    signals = Number(monRow?.total || 0) + Number(leadRow?.total || 0);
  } catch {}

  try {
    const dailyRow = db
      .prepare(
        `SELECT COALESCE(SUM(comments_count), 0) AS total FROM account_daily_value_comments_v1
         WHERE workspace_id = ? AND action_date = ?`
      )
      .get(workspaceId, dateKey) as { total: number } | undefined;
    const commentedRow = db
      .prepare(
        `SELECT COUNT(*) AS total FROM value_commented_posts_v1
         WHERE workspace_id = ? AND substr(COALESCE(commented_at, ''), 1, 10) = ?`
      )
      .get(workspaceId, dateKey) as { total: number } | undefined;
    const campCommentRow = db
      .prepare(
        `SELECT COUNT(*) AS total FROM campaign_execution_logs_v2
         WHERE workspace_id = ?
           AND substr(COALESCE(timestamp, ''), 1, 10) = ?
           AND lower(COALESCE(node_type, '')) LIKE '%comment%'
           AND lower(COALESCE(status, '')) NOT IN ('error', 'failed')`
      )
      .get(workspaceId, dateKey) as { total: number } | undefined;
    comments =
      Math.max(Number(dailyRow?.total || 0), Number(commentedRow?.total || 0)) +
      Number(campCommentRow?.total || 0);
  } catch {}

  try {
    const inboxRow = db
      .prepare(
        `SELECT COUNT(*) AS total FROM inbox_conversations_v2
         WHERE workspace_id = ? AND substr(COALESCE(updated_at, ''), 1, 10) = ?`
      )
      .get(workspaceId, dateKey) as { total: number } | undefined;
    const campDmRow = db
      .prepare(
        `SELECT COUNT(*) AS total FROM campaign_execution_logs_v2
         WHERE workspace_id = ?
           AND substr(COALESCE(timestamp, ''), 1, 10) = ?
           AND (lower(COALESCE(node_type, '')) LIKE '%dm%'
                OR lower(COALESCE(node_type, '')) LIKE '%message%')
           AND lower(COALESCE(status, '')) NOT IN ('error', 'failed')`
      )
      .get(workspaceId, dateKey) as { total: number } | undefined;
    inbox = Number(inboxRow?.total || 0) + Number(campDmRow?.total || 0);
  } catch {}

  return { post, signals, comments, inbox };
}

function buildPayload(
  db: ReturnType<typeof getSocialSellingDb>,
  workspaceId: string,
  dateKey: string,
  manualOverridePatch?: { taskId: HabitId; done: boolean }
) {
  ensureDailyHabitsSchema(db);
  const existing = db
    .prepare("SELECT * FROM daily_growth_habits_v1 WHERE workspace_id = ? AND habit_date = ?")
    .get(workspaceId, dateKey) as DailyHabitsRow | undefined;

  let overrides: Partial<Record<HabitId, boolean>> = {};
  if (existing?.manual_overrides_json) {
    try {
      const parsed = JSON.parse(existing.manual_overrides_json);
      if (parsed && typeof parsed === "object") overrides = parsed;
    } catch {}
  }

  if (manualOverridePatch) {
    overrides[manualOverridePatch.taskId] = manualOverridePatch.done;
  }

  const counts = computeAutomaticCounts(db, workspaceId, dateKey);
  const tasks: Record<HabitId, HabitTaskState> = {
    post: {
      count: counts.post,
      target: TARGETS.post,
      autoDone: counts.post >= TARGETS.post,
      done: typeof overrides.post === "boolean" ? overrides.post : counts.post >= TARGETS.post,
    },
    signals: {
      count: counts.signals,
      target: TARGETS.signals,
      autoDone: counts.signals >= TARGETS.signals,
      done:
        typeof overrides.signals === "boolean"
          ? overrides.signals
          : counts.signals >= TARGETS.signals,
    },
    comments: {
      count: counts.comments,
      target: TARGETS.comments,
      autoDone: counts.comments >= TARGETS.comments,
      done:
        typeof overrides.comments === "boolean"
          ? overrides.comments
          : counts.comments >= TARGETS.comments,
    },
    inbox: {
      count: counts.inbox,
      target: TARGETS.inbox,
      autoDone: counts.inbox >= TARGETS.inbox,
      done: typeof overrides.inbox === "boolean" ? overrides.inbox : counts.inbox >= TARGETS.inbox,
    },
  };

  db.prepare(
    `INSERT INTO daily_growth_habits_v1 (
       workspace_id, habit_date, post_done, signals_done, comments_done, inbox_done, manual_overrides_json, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(workspace_id, habit_date) DO UPDATE SET
       post_done = excluded.post_done,
       signals_done = excluded.signals_done,
       comments_done = excluded.comments_done,
       inbox_done = excluded.inbox_done,
       manual_overrides_json = excluded.manual_overrides_json,
       updated_at = excluded.updated_at`
  ).run(
    workspaceId,
    dateKey,
    tasks.post.done ? 1 : 0,
    tasks.signals.done ? 1 : 0,
    tasks.comments.done ? 1 : 0,
    tasks.inbox.done ? 1 : 0,
    JSON.stringify(overrides),
    new Date().toISOString()
  );

  const historyRows = db
    .prepare(
      `SELECT habit_date, post_done, signals_done, comments_done, inbox_done
       FROM daily_growth_habits_v1
       WHERE workspace_id = ?
       ORDER BY habit_date DESC
       LIMIT 60`
    )
    .all(workspaceId) as Array<{
      habit_date: string;
      post_done: number;
      signals_done: number;
      comments_done: number;
      inbox_done: number;
    }>;

  const completeByDate = new Map<string, boolean>();
  for (const r of historyRows) {
    completeByDate.set(
      r.habit_date,
      Boolean(r.post_done && r.signals_done && r.comments_done && r.inbox_done)
    );
  }

  let streakDays = 0;
  for (let i = 0; i < 60; i++) {
    const key = shiftDateKey(dateKey, -i);
    if (completeByDate.get(key)) {
      streakDays++;
    } else if (i === 0) {
      // Hoy aún puede completarse sin romper la racha de ayer
    } else {
      break;
    }
  }

  const last7Days: Array<{ dateKey: string; complete: boolean }> = [];
  for (let i = 6; i >= 0; i--) {
    const key = shiftDateKey(dateKey, -i);
    last7Days.push({
      dateKey: key,
      complete: Boolean(completeByDate.get(key)),
    });
  }

  return {
    ok: true,
    dateKey,
    tasks,
    streakDays,
    last7Days,
  };
}

export async function GET(req: NextRequest) {
  const auth = await requireAuth(req);
  if (!auth.ok) return auth.response;

  try {
    const db = getSocialSellingDb();
    const dateKey = normalizeDateKey(req.nextUrl.searchParams.get("date"));
    return NextResponse.json(buildPayload(db, auth.workspaceId, dateKey));
  } catch (err) {
    console.error("[daily-habits GET] Error:", err);
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "Error cargando hábitos diarios" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireAuth(req);
  if (!auth.ok) return auth.response;

  try {
    const body = await req.json().catch(() => ({}));
    const taskId = String(body?.taskId || "") as HabitId;
    if (!VALID_HABITS.includes(taskId)) {
      return NextResponse.json({ ok: false, error: "taskId inválido" }, { status: 400 });
    }
    const done = Boolean(body?.done);
    const dateKey = normalizeDateKey(body?.date);
    const db = getSocialSellingDb();
    return NextResponse.json(buildPayload(db, auth.workspaceId, dateKey, { taskId, done }));
  } catch (err) {
    console.error("[daily-habits POST] Error:", err);
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "Error actualizando hábito diario" },
      { status: 500 }
    );
  }
}
