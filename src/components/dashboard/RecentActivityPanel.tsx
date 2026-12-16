"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";

type ActivityCategory =
  | "campaigns"
  | "sdr"
  | "signals"
  | "comments"
  | "posts"
  | "system";

type FilterKey = "all" | ActivityCategory;

interface AccountOption {
  id: string;
  name: string;
  status: string;
}

interface LiveActivityItem {
  id: string;
  category: ActivityCategory;
  actor: "assistant" | "platform";
  status: "success" | "pending" | "warning" | "error" | "info";
  title: string;
  detail: string;
  timestamp: string;
  actionUrl?: string;
  accountId?: string;
  accountName?: string;
}

interface ActivityApiResponse {
  ok: boolean;
  updatedAt?: string;
  accounts?: AccountOption[];
  isMemberScoped?: boolean;
  activeAccountId?: string;
  counts?: Record<FilterKey, number>;
  items?: LiveActivityItem[];
}

const FILTER_KEYS: FilterKey[] = [
  "all",
  "campaigns",
  "sdr",
  "signals",
  "comments",
  "posts",
  "system",
];

const STATUS_DOT_CLASS: Record<LiveActivityItem["status"], string> = {
  success: "bg-emerald-500",
  pending: "bg-amber-500",
  warning: "bg-orange-500",
  error: "bg-rose-500",
  info: "bg-sky-500",
};

const CATEGORY_BADGE_CLASS: Record<ActivityCategory, string> = {
  campaigns:
    "bg-indigo-50 text-indigo-700 border-indigo-200 dark:bg-indigo-950/60 dark:text-indigo-300 dark:border-indigo-800",
  sdr: "bg-violet-50 text-violet-700 border-violet-200 dark:bg-violet-950/60 dark:text-violet-300 dark:border-violet-800",
  signals:
    "bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/60 dark:text-sky-300 dark:border-sky-800",
  comments:
    "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800",
  posts:
    "bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800",
  system:
    "bg-gray-100 text-gray-700 border-gray-200 dark:bg-gray-800 dark:text-gray-300 dark:border-gray-700",
};

export default function RecentActivityPanel() {
  const t = useTranslations("dashboard.recentActivity");
  const locale = useLocale();

  const [items, setItems] = useState<LiveActivityItem[]>([]);
  const [accounts, setAccounts] = useState<AccountOption[]>([]);
  const [selectedAccountId, setSelectedAccountId] = useState<string>("all");
  const [isMemberScoped, setIsMemberScoped] = useState<boolean>(false);
  const [counts, setCounts] = useState<Record<FilterKey, number>>({
    all: 0,
    campaigns: 0,
    sdr: 0,
    signals: 0,
    comments: 0,
    posts: 0,
    system: 0,
  });
  const [activeFilter, setActiveFilter] = useState<FilterKey>("all");
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [lastUpdated, setLastUpdated] = useState<string>("");

  const fetchActivity = useCallback(
    async (isManual = false, accountIdOverride?: string) => {
      if (isManual) setRefreshing(true);
      const targetAccount = accountIdOverride ?? selectedAccountId;
      const accountQuery =
        targetAccount && targetAccount !== "all"
          ? `&accountId=${encodeURIComponent(targetAccount)}`
          : "";
      try {
        const res = await fetch(`/api/dashboard/activity?limit=50${accountQuery}`, {
          cache: "no-store",
        });
        if (!res.ok) return;
        const data = (await res.json()) as ActivityApiResponse;
        if (data.ok) {
          setItems(Array.isArray(data.items) ? data.items : []);
          if (Array.isArray(data.accounts)) setAccounts(data.accounts);
          setIsMemberScoped(Boolean(data.isMemberScoped));
          if (data.counts) setCounts(data.counts);
          if (data.updatedAt) setLastUpdated(data.updatedAt);
        }
      } catch {
        // silent retry on next interval
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [selectedAccountId]
  );

  useEffect(() => {
    fetchActivity(false);
    const interval = setInterval(() => {
      fetchActivity(false);
    }, 30000);
    return () => clearInterval(interval);
  }, [fetchActivity]);

  const dateTimeFormatter = useMemo(
    () =>
      new Intl.DateTimeFormat(locale, {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      }),
    [locale]
  );

  const timeOnlyFormatter = useMemo(
    () =>
      new Intl.DateTimeFormat(locale, {
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
      }),
    [locale]
  );

  const formatExactDateTime = (iso: string): string => {
    const ms = Date.parse(iso);
    if (!Number.isFinite(ms)) return "—";
    return dateTimeFormatter.format(new Date(ms));
  };

  const formatRelativeTime = (iso: string): string => {
    const ms = Date.parse(iso);
    if (!Number.isFinite(ms)) return "";
    const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
    if (diffSec < 60) return t("justNow");
    const diffMin = Math.floor(diffSec / 60);
    if (diffMin < 60) return t("minutesAgo", { count: diffMin });
    const diffHours = Math.floor(diffMin / 60);
    if (diffHours < 24) return t("hoursAgo", { count: diffHours });
    const diffDays = Math.floor(diffHours / 24);
    return t("daysAgo", { count: diffDays });
  };

  const filteredItems = useMemo(() => {
    if (activeFilter === "all") return items;
    return items.filter((item) => item.category === activeFilter);
  }, [items, activeFilter]);

  return (
    <section className="rounded-lg border border-gray-300 bg-white p-5 shadow-theme-xs dark:border-gray-800 dark:bg-gray-900">
      {/* Cabecera */}
      <div className="flex flex-col gap-3 border-b border-gray-200 pb-4 dark:border-gray-800 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2.5">
            <h3 className="text-sm font-bold text-gray-900 dark:text-white">
              {t("title")}
            </h3>
            <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-500" />
              {t("liveBadge")}
            </span>
          </div>
          <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
            {t("subtitle")}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 self-start sm:self-auto">
          {!isMemberScoped && accounts.length > 1 && (
            <select
              aria-label={t("accountFilterLabel")}
              value={selectedAccountId}
              onChange={(e) => {
                const next = e.target.value;
                setSelectedAccountId(next);
                fetchActivity(true, next);
              }}
              className="rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-xs font-medium text-gray-700 focus:border-brand-500 focus:outline-none dark:border-gray-700 dark:bg-gray-800 dark:text-gray-200"
            >
              <option value="all">{t("allAccounts", { count: accounts.length })}</option>
              {accounts.map((acc) => (
                <option key={acc.id} value={acc.id}>
                  {acc.name}
                </option>
              ))}
            </select>
          )}

          {isMemberScoped && accounts.length > 0 && (
            <span className="inline-flex items-center rounded-lg border border-cyan-200 bg-cyan-50 px-2.5 py-1 text-[11px] font-semibold text-cyan-800 dark:border-cyan-800 dark:bg-cyan-950/60 dark:text-cyan-300">
              {t("myAccountBadge", { name: accounts[0].name })}
            </span>
          )}

          {lastUpdated && (
            <span className="text-[11px] text-gray-500 dark:text-gray-400">
              {t("lastUpdated", {
                time: timeOnlyFormatter.format(new Date(lastUpdated)),
              })}
            </span>
          )}
          <button
            type="button"
            onClick={() => fetchActivity(true)}
            disabled={refreshing}
            className="inline-flex items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-semibold text-gray-700 transition hover:bg-gray-50 disabled:opacity-60 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-200 dark:hover:bg-gray-700"
          >
            <svg
              className={`h-3.5 w-3.5 ${refreshing ? "animate-spin" : ""}`}
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8" />
              <path d="M21 3v5h-5" />
            </svg>
            {t("refresh")}
          </button>
        </div>
      </div>

      {/* Filtros por módulo */}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        {FILTER_KEYS.map((key) => {
          const isActive = activeFilter === key;
          const count = counts[key] ?? 0;
          return (
            <button
              key={key}
              type="button"
              onClick={() => setActiveFilter(key)}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition ${
                isActive
                  ? "border-brand-600 bg-brand-50 text-brand-700 dark:border-brand-500 dark:bg-brand-950/60 dark:text-brand-300"
                  : "border-gray-200 bg-gray-50 text-gray-600 hover:bg-gray-100 dark:border-gray-800 dark:bg-gray-800/50 dark:text-gray-300 dark:hover:bg-gray-800"
              }`}
            >
              <span>{t(`filters.${key}`)}</span>
              <span
                className={`rounded-full px-1.5 py-0.2 text-[10px] font-semibold ${
                  isActive
                    ? "bg-brand-600 text-white dark:bg-brand-500"
                    : "bg-gray-200 text-gray-700 dark:bg-gray-700 dark:text-gray-300"
                }`}
              >
                {count}
              </span>
            </button>
          );
        })}
      </div>

      {/* Lista cronológica */}
      <div className="mt-4">
        {loading ? (
          <div className="space-y-3 py-2">
            {[1, 2, 3, 4].map((row) => (
              <div
                key={row}
                className="flex animate-pulse items-center justify-between gap-4 rounded-lg border border-gray-100 p-3 dark:border-gray-800"
              >
                <div className="space-y-2 flex-1">
                  <div className="h-3 w-1/3 rounded bg-gray-200 dark:bg-gray-800" />
                  <div className="h-3 w-2/3 rounded bg-gray-100 dark:bg-gray-800/60" />
                </div>
                <div className="h-3 w-24 rounded bg-gray-200 dark:bg-gray-800" />
              </div>
            ))}
          </div>
        ) : filteredItems.length === 0 ? (
          <div className="rounded-lg border border-dashed border-gray-200 bg-gray-50/50 p-8 text-center dark:border-gray-800 dark:bg-gray-800/20">
            <p className="text-sm font-semibold text-gray-800 dark:text-gray-200">
              {t("emptyTitle")}
            </p>
            <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
              {t("emptyDesc")}
            </p>
          </div>
        ) : (
          <div className="max-h-[420px] divide-y divide-gray-100 overflow-y-auto pr-1 dark:divide-gray-800">
            {filteredItems.map((item) => (
              <div
                key={item.id}
                className="flex flex-col gap-2 py-3 transition hover:bg-gray-50/70 dark:hover:bg-gray-800/30 sm:flex-row sm:items-center sm:justify-between sm:px-2 rounded-md"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`h-2 w-2 shrink-0 rounded-full ${STATUS_DOT_CLASS[item.status]}`}
                      title={t(`status.${item.status}`)}
                    />
                    <span
                      className={`inline-flex items-center rounded border px-2 py-0.5 text-[10px] font-semibold ${
                        item.actor === "assistant"
                          ? "border-brand-200 bg-brand-50 text-brand-700 dark:border-brand-800 dark:bg-brand-950/60 dark:text-brand-300"
                          : "border-gray-200 bg-gray-100 text-gray-700 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-300"
                      }`}
                    >
                      {t(`actors.${item.actor}`)}
                    </span>
                    <span
                      className={`inline-flex items-center rounded border px-2 py-0.5 text-[10px] font-semibold ${CATEGORY_BADGE_CLASS[item.category]}`}
                    >
                      {t(`filters.${item.category}`)}
                    </span>
                    {item.accountName && (
                      <span className="inline-flex items-center gap-1 rounded border border-cyan-200 bg-cyan-50 px-2 py-0.5 text-[10px] font-semibold text-cyan-800 dark:border-cyan-800 dark:bg-cyan-950/60 dark:text-cyan-300">
                        <svg
                          className="h-2.5 w-2.5 shrink-0"
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2.2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        >
                          <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
                          <circle cx="12" cy="7" r="4" />
                        </svg>
                        {item.accountName}
                      </span>
                    )}
                    <span className="truncate text-xs font-semibold text-gray-900 dark:text-white">
                      {item.title}
                    </span>
                  </div>
                  <p className="line-clamp-2 pl-4 text-xs text-gray-600 dark:text-gray-300">
                    {item.detail}
                  </p>
                </div>

                <div className="flex shrink-0 items-center justify-between gap-3 pl-4 sm:justify-end sm:pl-0">
                  <div className="text-left sm:text-right">
                    <div className="text-xs font-medium tabular-nums text-gray-800 dark:text-gray-200">
                      {formatExactDateTime(item.timestamp)}
                    </div>
                    <div className="text-[11px] text-gray-500 dark:text-gray-400">
                      {formatRelativeTime(item.timestamp)}
                    </div>
                  </div>
                  {item.actionUrl && (
                    <Link
                      href={item.actionUrl}
                      title={t("openModule")}
                      className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-gray-200 text-xs font-semibold text-gray-600 transition hover:border-brand-500 hover:text-brand-600 dark:border-gray-700 dark:text-gray-300 dark:hover:border-brand-400 dark:hover:text-brand-400"
                    >
                      &rarr;
                    </Link>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
