"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import { ArrowRight, CheckCircle2, Circle, Flame, Zap } from "lucide-react";

type HabitId = "post" | "signals" | "comments" | "inbox";

interface HabitTaskState {
  done: boolean;
  autoDone: boolean;
  count: number;
  target: number;
}

interface DailyHabitsPayload {
  dateKey: string;
  tasks: Record<HabitId, HabitTaskState>;
  streakDays: number;
  last7Days: Array<{ dateKey: string; complete: boolean }>;
}

interface DailyGrowthPlannerCardProps {
  queuedPosts: number;
  signalsCount: number;
}

function formatDateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

const DEFAULT_TASKS: Record<HabitId, HabitTaskState> = {
  post: { done: false, autoDone: false, count: 0, target: 1 },
  signals: { done: false, autoDone: false, count: 0, target: 1 },
  comments: { done: false, autoDone: false, count: 0, target: 3 },
  inbox: { done: false, autoDone: false, count: 0, target: 1 },
};

export default function DailyGrowthPlannerCard({
  queuedPosts,
  signalsCount,
}: DailyGrowthPlannerCardProps) {
  const t = useTranslations("dashboard.dailyPlanner");
  const dayLetters = useMemo(
    () => [
      t("daySun"),
      t("dayMon"),
      t("dayTue"),
      t("dayWed"),
      t("dayThu"),
      t("dayFri"),
      t("daySat"),
    ],
    [t]
  );
  const dailyTasks = useMemo<
    Array<{ id: HabitId; title: string; href: string; cta: string }>
  >(
    () => [
      {
        id: "post",
        title: t("taskPostTitle"),
        href: "/viral-posts?tab=create",
        cta: t("taskPostCta"),
      },
      {
        id: "signals",
        title: t("taskSignalsTitle"),
        href: "/signals",
        cta: t("taskSignalsCta"),
      },
      {
        id: "comments",
        title: t("taskCommentsTitle"),
        href: "/signals",
        cta: t("taskCommentsCta"),
      },
      {
        id: "inbox",
        title: t("taskInboxTitle"),
        href: "/inbox",
        cta: t("taskInboxCta"),
      },
    ],
    [t]
  );
  const getDayLetter = (dateKey: string): string => {
    const [y, m, d] = dateKey.split("-").map(Number);
    const dt = new Date(y, m - 1, d);
    return dayLetters[dt.getDay()];
  };
  const todayKey = useMemo(() => formatDateKey(new Date()), []);
  const [data, setData] = useState<DailyHabitsPayload>(() => ({
    dateKey: todayKey,
    tasks: DEFAULT_TASKS,
    streakDays: 0,
    last7Days: [],
  }));

  const fetchHabits = useCallback(async () => {
    try {
      const res = await fetch(`/api/dashboard/daily-habits?date=${encodeURIComponent(todayKey)}`, {
        cache: "no-store",
      });
      if (!res.ok) return;
      const json = await res.json();
      if (json?.ok && json?.tasks) {
        setData({
          dateKey: json.dateKey,
          tasks: json.tasks,
          streakDays: Number(json.streakDays || 0),
          last7Days: Array.isArray(json.last7Days) ? json.last7Days : [],
        });
      }
    } catch {}
  }, [todayKey]);

  useEffect(() => {
    void fetchHabits();
    const onFocus = () => void fetchHabits();
    const onVis = () => {
      if (document.visibilityState === "visible") void fetchHabits();
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVis);
    const interval = setInterval(() => void fetchHabits(), 45000);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVis);
      clearInterval(interval);
    };
  }, [fetchHabits]);

  const toggleTask = async (taskId: HabitId) => {
    const current = data.tasks[taskId];
    const nextDone = !current.done;
    setData((prev) => ({
      ...prev,
      tasks: {
        ...prev.tasks,
        [taskId]: { ...prev.tasks[taskId], done: nextDone },
      },
    }));
    try {
      const res = await fetch("/api/dashboard/daily-habits", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ date: todayKey, taskId, done: nextDone }),
      });
      if (!res.ok) return;
      const json = await res.json();
      if (json?.ok && json?.tasks) {
        setData({
          dateKey: json.dateKey,
          tasks: json.tasks,
          streakDays: Number(json.streakDays || 0),
          last7Days: Array.isArray(json.last7Days) ? json.last7Days : [],
        });
      }
    } catch {}
  };

  const completedCount = dailyTasks.filter((task) => data.tasks[task.id]?.done).length;
  const pct = Math.round((completedCount / dailyTasks.length) * 100);

  const daysToRender =
    data.last7Days.length === 7
      ? data.last7Days
      : Array.from({ length: 7 }, (_, idx) => {
          const d = new Date();
          d.setDate(d.getDate() - (6 - idx));
          return { dateKey: formatDateKey(d), complete: false };
        });

  return (
    <div className="rounded-lg border border-gray-300 bg-white p-5 shadow-theme-xs dark:border-gray-800 dark:bg-gray-900">
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-bold text-gray-900 dark:text-white">
              {t("title")}
            </h3>
            <span className="inline-flex items-center gap-1 rounded-full bg-blue-50 px-2 py-0.5 text-[11px] font-bold text-[#0077cc] dark:bg-blue-950/60 dark:text-blue-300">
              <Zap className="h-3 w-3" />
              {t("autoBadge")}
            </span>
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-bold text-amber-800 dark:bg-amber-950/60 dark:text-amber-300">
              <Flame className="h-3.5 w-3.5" />
              {t("streakLabel", { count: data.streakDays })}
            </span>
          </div>
          <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
            {t("subtitle")}
          </p>
        </div>

        <div className="flex items-center gap-3">
          <div className="flex items-center gap-1">
            {daysToRender.map((day) => {
              const isToday = day.dateKey === todayKey;
              return (
                <div
                  key={day.dateKey}
                  title={day.dateKey}
                  className={`flex h-7 w-7 items-center justify-center rounded-full text-[10px] font-bold transition ${
                    day.complete
                      ? "bg-emerald-500 text-white"
                      : isToday
                      ? "border-2 border-brand-500 bg-brand-50 text-brand-700 dark:bg-brand-950/40 dark:text-brand-300"
                      : "bg-gray-100 text-gray-500 dark:bg-gray-800 dark:text-gray-400"
                  }`}
                >
                  {getDayLetter(day.dateKey)}
                </div>
              );
            })}
          </div>
          <span className="text-xs font-bold text-gray-700 dark:text-gray-200 tabular-nums">
            {t("todayProgress", { completed: completedCount, total: dailyTasks.length })}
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
        {dailyTasks.map((task) => {
          const st = data.tasks[task.id] || DEFAULT_TASKS[task.id];
          const checked = st.done;
          const progressText =
            st.count > 0
              ? t("autoCountToday", { count: Math.min(st.count, st.target), target: st.target })
              : task.id === "post" && queuedPosts > 0
              ? t("queuedPosts", { count: queuedPosts })
              : task.id === "signals" && signalsCount > 0
              ? t("signalsDetected", { count: signalsCount })
              : t("zeroCountToday", { target: st.target });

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
                onClick={() => void toggleTask(task.id)}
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
                  <span
                    className={`mt-1 inline-block text-[10px] font-semibold ${
                      st.autoDone
                        ? "text-emerald-700 dark:text-emerald-400"
                        : "text-brand-600 dark:text-brand-400"
                    }`}
                  >
                    {progressText}
                  </span>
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
