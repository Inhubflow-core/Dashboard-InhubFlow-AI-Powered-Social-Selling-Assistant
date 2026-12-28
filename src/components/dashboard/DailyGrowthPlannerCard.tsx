"use client";

import React, { useEffect, useMemo, useState } from "react";
import { Link } from "@/i18n/navigation";
import { ArrowRight, CheckCircle2, Circle, Flame } from "lucide-react";

interface DailyGrowthPlannerCardProps {
  queuedPosts: number;
  signalsCount: number;
}

interface StreakState {
  completedByDate: Record<string, string[]>;
}

const STORAGE_KEY = "inhubflow_daily_growth_streak_v1";

const DAILY_TASKS = [
  {
    id: "post",
    title: "Publicar o agendar 1 post de autoridad",
    href: "/viral-posts?tab=create",
    cta: "Crear post",
  },
  {
    id: "signals",
    title: "Revisar señales de intención activas",
    href: "/signals",
    cta: "Ver señales",
  },
  {
    id: "comments",
    title: "Dejar 3 comentarios de valor en tu nicho",
    href: "/signals",
    cta: "Comentar",
  },
  {
    id: "inbox",
    title: "Responder conversaciones abiertas en Inbox",
    href: "/inbox",
    cta: "Abrir Inbox",
  },
];

function formatDateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function loadState(): StreakState {
  if (typeof window === "undefined") return { completedByDate: {} };
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    if (parsed && typeof parsed.completedByDate === "object") {
      return parsed as StreakState;
    }
  } catch {}
  return { completedByDate: {} };
}

export default function DailyGrowthPlannerCard({
  queuedPosts,
  signalsCount,
}: DailyGrowthPlannerCardProps) {
  const todayKey = useMemo(() => formatDateKey(new Date()), []);
  const [state, setState] = useState<StreakState>({ completedByDate: {} });

  useEffect(() => {
    setState(loadState());
  }, []);

  const todayDone = state.completedByDate[todayKey] || [];
  const completedCount = todayDone.length;
  const pct = Math.round((completedCount / DAILY_TASKS.length) * 100);

  const toggleTask = (taskId: string) => {
    setState((prev) => {
      const current = prev.completedByDate[todayKey] || [];
      const nextToday = current.includes(taskId)
        ? current.filter((id) => id !== taskId)
        : [...current, taskId];
      const nextState: StreakState = {
        completedByDate: {
          ...prev.completedByDate,
          [todayKey]: nextToday,
        },
      };
      if (typeof window !== "undefined") {
        try {
          localStorage.setItem(STORAGE_KEY, JSON.stringify(nextState));
        } catch {}
      }
      return nextState;
    });
  };

  const streakDays = useMemo(() => {
    let count = 0;
    const cursor = new Date();
    for (let i = 0; i < 60; i++) {
      const key = formatDateKey(cursor);
      const done = state.completedByDate[key] || [];
      if (done.length >= DAILY_TASKS.length) {
        count++;
      } else if (i === 0) {
        // Hoy aún puede completarse sin romper la racha de ayer
      } else {
        break;
      }
      cursor.setDate(cursor.getDate() - 1);
    }
    return count;
  }, [state.completedByDate]);

  const last7Days = useMemo(() => {
    const out: Array<{ label: string; key: string; complete: boolean; isToday: boolean }> = [];
    const labels = ["D", "L", "M", "X", "J", "V", "S"];
    for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const key = formatDateKey(d);
      const done = state.completedByDate[key] || [];
      out.push({
        label: labels[d.getDay()],
        key,
        complete: done.length >= DAILY_TASKS.length,
        isToday: i === 0,
      });
    }
    return out;
  }, [state.completedByDate]);

  return (
    <div className="rounded-lg border border-gray-300 bg-white p-5 shadow-theme-xs dark:border-gray-800 dark:bg-gray-900">
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <h3 className="text-sm font-bold text-gray-900 dark:text-white">
              Plan Diario de Social Selling
            </h3>
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-bold text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
              <Flame className="h-3.5 w-3.5" />
              Racha: {streakDays} {streakDays === 1 ? "día" : "días"}
            </span>
          </div>
          <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
            Completa tus 4 hábitos diarios para mantener tu visibilidad y flujo de reuniones en LinkedIn.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <div className="flex items-center gap-1">
            {last7Days.map((day) => (
              <div
                key={day.key}
                title={day.key}
                className={`flex h-7 w-7 items-center justify-center rounded-full text-[10px] font-bold transition ${
                  day.complete
                    ? "bg-emerald-500 text-white"
                    : day.isToday
                    ? "border-2 border-brand-500 bg-brand-50 text-brand-700 dark:bg-brand-950/40 dark:text-brand-300"
                    : "bg-gray-100 text-gray-500 dark:bg-gray-800 dark:text-gray-400"
                }`}
              >
                {day.label}
              </div>
            ))}
          </div>
          <span className="text-xs font-bold text-gray-700 dark:text-gray-200 tabular-nums">
            {completedCount}/{DAILY_TASKS.length} hoy
          </span>
        </div>
      </div>

      <div className="mb-4 h-1.5 w-full overflow-hidden rounded-full bg-gray-100 dark:bg-gray-800">
        <div
          className="h-full rounded-full bg-emerald-500 transition-all duration-300"
          style={{ width: `${pct}%` }}
        />
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {DAILY_TASKS.map((task) => {
          const checked = todayDone.includes(task.id);
          const hint =
            task.id === "post" && queuedPosts > 0
              ? `${queuedPosts} en cola`
              : task.id === "signals" && signalsCount > 0
              ? `${signalsCount} detectadas`
              : null;

          return (
            <div
              key={task.id}
              className={`flex flex-col justify-between rounded-lg border p-3 transition ${
                checked
                  ? "border-emerald-300 bg-emerald-50/60 dark:border-emerald-800/70 dark:bg-emerald-950/20"
                  : "border-gray-200 bg-gray-50/60 hover:border-brand-400 dark:border-gray-800 dark:bg-gray-800/40"
              }`}
            >
              <button
                type="button"
                onClick={() => toggleTask(task.id)}
                className="flex items-start gap-2 text-left"
              >
                {checked ? (
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                ) : (
                  <Circle className="mt-0.5 h-4 w-4 shrink-0 text-gray-400" />
                )}
                <div>
                  <p
                    className={`text-xs font-semibold leading-snug ${
                      checked
                        ? "text-emerald-900 line-through dark:text-emerald-200"
                        : "text-gray-800 dark:text-gray-100"
                    }`}
                  >
                    {task.title}
                  </p>
                  {hint && (
                    <span className="mt-1 inline-block text-[10px] font-medium text-brand-600 dark:text-brand-400">
                      {hint}
                    </span>
                  )}
                </div>
              </button>
              <Link
                href={task.href}
                className="mt-2.5 inline-flex items-center gap-1 self-end text-[11px] font-semibold text-brand-600 hover:underline dark:text-brand-400"
              >
                {task.cta}
                <ArrowRight className="h-3 w-3" />
              </Link>
            </div>
          );
        })}
      </div>
    </div>
  );
}
