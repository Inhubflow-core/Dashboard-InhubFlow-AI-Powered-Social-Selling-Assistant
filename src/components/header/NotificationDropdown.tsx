"use client";

import { useRouter } from "@/i18n/navigation";
import { cn } from "@/utils";
import {
  AlertTriangle,
  Bell,
  Bot,
  CalendarCheck,
  CheckCheck,
  Flame,
  MessageSquare,
  Shield,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Dropdown } from "../ui/dropdown/Dropdown";

type NotificationCategory =
  | "sdr_handoff"
  | "inbox_message"
  | "account_disconnected"
  | "sdr_approval"
  | "lead_signal"
  | "post_published"
  | "shield_alert";

type NotificationSeverity = "urgent" | "high" | "info" | "success";

interface NotificationItem {
  id: string;
  category: NotificationCategory;
  severity: NotificationSeverity;
  title: string;
  message: string;
  actionUrl: string | null;
  isRead: boolean;
  createdAt: string;
}

const SOUND_PREF_KEY = "inhubflow_notif_sound";

function playNotificationChime() {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const tone = (freq: number, startOffset: number, duration: number) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, now + startOffset);
      gain.gain.setValueAtTime(0.001, now + startOffset);
      gain.gain.exponentialRampToValueAtTime(0.08, now + startOffset + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + startOffset + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + startOffset);
      osc.stop(now + startOffset + duration + 0.02);
    };

    tone(880, 0, 0.14);
    tone(1174.66, 0.13, 0.18);
    setTimeout(() => {
      ctx.close().catch(() => {});
    }, 500);
  } catch {
    // Autoplay bloqueado o AudioContext no disponible
  }
}

function formatRelativeTime(iso: string): string {
  const ts = new Date(iso).getTime();
  if (!Number.isFinite(ts)) return "";
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return "Ahora";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `Hace ${diffMin}m`;
  const diffH = Math.floor(diffMin / 60);
  if (diffH < 24) return `Hace ${diffH}h`;
  const diffD = Math.floor(diffH / 24);
  return `Hace ${diffD}d`;
}

function getCategoryVisual(category: NotificationCategory, severity: NotificationSeverity) {
  switch (category) {
    case "sdr_handoff":
    case "account_disconnected":
      return {
        icon: <AlertTriangle className="size-4" />,
        bg: "bg-red-50 text-red-600 dark:bg-red-950/60 dark:text-red-400",
      };
    case "inbox_message":
      return {
        icon: <MessageSquare className="size-4" />,
        bg: "bg-blue-50 text-blue-600 dark:bg-blue-950/60 dark:text-blue-400",
      };
    case "sdr_approval":
      return {
        icon: <Bot className="size-4" />,
        bg: "bg-amber-50 text-amber-600 dark:bg-amber-950/60 dark:text-amber-400",
      };
    case "lead_signal":
      return {
        icon: <Flame className="size-4" />,
        bg: "bg-emerald-50 text-emerald-600 dark:bg-emerald-950/60 dark:text-emerald-400",
      };
    case "post_published":
      return {
        icon: <CalendarCheck className="size-4" />,
        bg:
          severity === "urgent"
            ? "bg-red-50 text-red-600 dark:bg-red-950/60 dark:text-red-400"
            : "bg-brand-50 text-brand-600 dark:bg-brand-950/60 dark:text-brand-400",
      };
    case "shield_alert":
    default:
      return {
        icon: <Shield className="size-4" />,
        bg: "bg-indigo-50 text-indigo-600 dark:bg-indigo-950/60 dark:text-indigo-400",
      };
  }
}

export default function NotificationDropdown() {
  const router = useRouter();
  const [isOpen, setIsOpen] = useState(false);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [urgentUnreadCount, setUrgentUnreadCount] = useState(0);
  const [filter, setFilter] = useState<"all" | "unread" | "urgent">("all");
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [isShaking, setIsShaking] = useState(false);

  const seenIdsRef = useRef<Set<string>>(new Set());
  const initialLoadDoneRef = useRef(false);
  const soundEnabledRef = useRef(soundEnabled);

  useEffect(() => {
    soundEnabledRef.current = soundEnabled;
  }, [soundEnabled]);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(SOUND_PREF_KEY);
      if (saved === "false") setSoundEnabled(false);
    } catch {}
  }, []);

  const toggleSound = () => {
    setSoundEnabled((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(SOUND_PREF_KEY, String(next));
      } catch {}
      return next;
    });
  };

  const fetchNotifications = useCallback(async () => {
    try {
      const res = await fetch("/api/notifications", { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      if (!data?.ok || !Array.isArray(data.notifications)) return;

      const list: NotificationItem[] = data.notifications;
      const hasNewAlert = list.some(
        (n) =>
          !n.isRead &&
          (n.severity === "urgent" || n.severity === "high") &&
          !seenIdsRef.current.has(n.id)
      );

      for (const n of list) seenIdsRef.current.add(n.id);

      if (initialLoadDoneRef.current && hasNewAlert) {
        setIsShaking(true);
        if (soundEnabledRef.current) {
          playNotificationChime();
        }
        setTimeout(() => setIsShaking(false), 4000);
      }
      initialLoadDoneRef.current = true;

      setNotifications(list);
      setUnreadCount(Number(data.unreadCount || 0));
      setUrgentUnreadCount(Number(data.urgentUnreadCount || 0));
    } catch {
      // Silenciar errores puntuales de polling
    }
  }, []);

  useEffect(() => {
    fetchNotifications();
    const interval = setInterval(fetchNotifications, 20_000);
    const onRefresh = () => {
      void fetchNotifications();
    };
    window.addEventListener("inhubflow:notifications-refresh", onRefresh);
    return () => {
      clearInterval(interval);
      window.removeEventListener("inhubflow:notifications-refresh", onRefresh);
    };
  }, [fetchNotifications]);

  const filteredNotifications = useMemo(() => {
    if (filter === "unread") return notifications.filter((n) => !n.isRead);
    if (filter === "urgent") {
      return notifications.filter((n) => n.severity === "urgent" || n.severity === "high");
    }
    return notifications;
  }, [notifications, filter]);

  const handleMarkAllRead = async () => {
    try {
      await fetch("/api/notifications", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "mark_all_read" }),
      });
      setNotifications((prev) => prev.map((n) => ({ ...n, isRead: true })));
      setUnreadCount(0);
      setUrgentUnreadCount(0);
    } catch {}
  };

  const handleItemClick = async (item: NotificationItem) => {
    if (!item.isRead) {
      setNotifications((prev) =>
        prev.map((n) => (n.id === item.id ? { ...n, isRead: true } : n))
      );
      setUnreadCount((c) => Math.max(0, c - 1));
      if (item.severity === "urgent" || item.severity === "high") {
        setUrgentUnreadCount((c) => Math.max(0, c - 1));
      }
      fetch("/api/notifications", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: item.id }),
      }).catch(() => {});
    }
    setIsOpen(false);
    if (item.actionUrl) {
      router.push(item.actionUrl as any);
    }
  };

  const handleDelete = async (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    const removed = notifications.find((n) => n.id === id);
    setNotifications((prev) => prev.filter((n) => n.id !== id));
    if (removed && !removed.isRead) {
      setUnreadCount((c) => Math.max(0, c - 1));
      if (removed.severity === "urgent" || removed.severity === "high") {
        setUrgentUnreadCount((c) => Math.max(0, c - 1));
      }
    }
    fetch(`/api/notifications?id=${encodeURIComponent(id)}`, { method: "DELETE" }).catch(() => {});
  };

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => {
          setIsOpen((o) => !o);
          setIsShaking(false);
        }}
        aria-label="Centro de Notificaciones"
        className={cn(
          "dropdown-toggle relative flex h-11 w-11 items-center justify-center rounded-lg border bg-white text-gray-500 transition-colors hover:bg-gray-100 hover:text-gray-700 dark:bg-gray-900 dark:text-gray-400 dark:hover:bg-gray-800 dark:hover:text-white",
          isShaking
            ? "animate-bounce border-red-400 text-red-600 dark:border-red-600 dark:text-red-400"
            : "border-gray-200 dark:border-gray-800"
        )}
      >
        {unreadCount > 0 && (
          <span
            className={cn(
              "absolute -top-1.5 -right-1.5 z-10 flex min-w-[20px] h-5 items-center justify-center rounded-full px-1 text-[10px] font-bold text-white shadow-xs",
              urgentUnreadCount > 0 ? "bg-red-500" : "bg-[#0099ff]"
            )}
          >
            {unreadCount > 99 ? "99+" : unreadCount}
          </span>
        )}
        <Bell className="size-5" />
      </button>

      <Dropdown
        isOpen={isOpen}
        onClose={() => setIsOpen(false)}
        className="absolute -left-13.5 mt-4.25 flex max-h-[500px] w-[360px] flex-col rounded-lg border border-gray-300 bg-white p-3 shadow-theme-lg sm:w-[400px] xl:right-0 xl:left-auto dark:border-gray-800 dark:bg-gray-dark"
      >
        <div className="mb-2 flex items-center justify-between border-b border-gray-200 pb-2.5 dark:border-gray-700">
          <div className="flex items-center gap-2">
            <h5 className="text-sm font-semibold text-gray-800 dark:text-gray-100">
              Notificaciones
            </h5>
            {unreadCount > 0 && (
              <span className="rounded-full bg-gray-100 px-2 py-0.5 text-[11px] font-semibold text-gray-700 dark:bg-gray-800 dark:text-gray-300">
                {unreadCount} sin leer
              </span>
            )}
          </div>
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={toggleSound}
              title={soundEnabled ? "Silenciar sonido de alertas" : "Activar sonido de alertas"}
              className="rounded-md p-1.5 text-gray-500 hover:bg-gray-100 hover:text-gray-700 dark:text-gray-400 dark:hover:bg-gray-800 dark:hover:text-gray-200"
            >
              {soundEnabled ? <Volume2 className="size-4" /> : <VolumeX className="size-4 text-gray-400" />}
            </button>
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={handleMarkAllRead}
                title="Marcar todas como leídas"
                className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-brand-600 hover:bg-brand-50 dark:text-brand-400 dark:hover:bg-brand-950/30"
              >
                <CheckCheck className="size-3.5" />
                <span>Leídas</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setIsOpen(false)}
              className="rounded-md p-1 text-gray-400 hover:bg-gray-100 hover:text-gray-600 dark:hover:bg-gray-800"
            >
              <X className="size-4" />
            </button>
          </div>
        </div>

        {/* Filtros rápidos */}
        <div className="mb-2 flex gap-1.5">
          {(
            [
              { id: "all", label: "Todas" },
              { id: "unread", label: "No leídas" },
              { id: "urgent", label: "Urgentes" },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilter(tab.id)}
              className={cn(
                "rounded-md px-2.5 py-1 text-xs font-medium transition",
                filter === tab.id
                  ? "bg-brand-50 text-brand-700 dark:bg-brand-950/50 dark:text-brand-300"
                  : "text-gray-500 hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-gray-800"
              )}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <ul className="custom-scrollbar flex flex-1 flex-col gap-1 overflow-y-auto pr-0.5">
          {filteredNotifications.length === 0 ? (
            <li className="flex flex-col items-center justify-center py-10 text-center">
              <Bell className="mb-2 size-8 text-gray-300 dark:text-gray-700" />
              <p className="text-xs font-semibold text-gray-700 dark:text-gray-300">
                Todo al día
              </p>
              <p className="mt-0.5 text-xs text-gray-400">
                No tienes notificaciones pendientes.
              </p>
            </li>
          ) : (
            filteredNotifications.map((item) => {
              const vis = getCategoryVisual(item.category, item.severity);
              return (
                <li
                  key={item.id}
                  onClick={() => handleItemClick(item)}
                  className={cn(
                    "group relative flex cursor-pointer items-start gap-3 rounded-lg border p-2.5 transition",
                    item.isRead
                      ? "border-transparent hover:bg-gray-50 dark:hover:bg-white/5"
                      : "border-brand-100 bg-brand-25/40 hover:bg-brand-50/50 dark:border-brand-900/40 dark:bg-brand-950/20"
                  )}
                >
                  <div
                    className={cn(
                      "flex size-9 shrink-0 items-center justify-center rounded-lg",
                      vis.bg
                    )}
                  >
                    {vis.icon}
                  </div>
                  <div className="min-w-0 flex-1 pr-4">
                    <div className="flex items-center gap-1.5">
                      {!item.isRead && (
                        <span
                          className={cn(
                            "size-1.5 shrink-0 rounded-full",
                            item.severity === "urgent" ? "bg-red-500" : "bg-[#0099ff]"
                          )}
                        />
                      )}
                      <p className="truncate text-xs font-semibold text-gray-900 dark:text-white">
                        {item.title}
                      </p>
                    </div>
                    <p className="mt-0.5 line-clamp-2 text-xs text-gray-500 dark:text-gray-400">
                      {item.message}
                    </p>
                    <span className="mt-1 block text-[11px] text-gray-400">
                      {formatRelativeTime(item.createdAt)}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => handleDelete(e, item.id)}
                    title="Eliminar notificación"
                    className="absolute top-2 right-2 rounded p-1 text-gray-400 opacity-0 transition hover:bg-gray-200/70 hover:text-gray-600 group-hover:opacity-100 dark:hover:bg-gray-700"
                  >
                    <X className="size-3.5" />
                  </button>
                </li>
              );
            })
          )}
        </ul>
      </Dropdown>
    </div>
  );
}
