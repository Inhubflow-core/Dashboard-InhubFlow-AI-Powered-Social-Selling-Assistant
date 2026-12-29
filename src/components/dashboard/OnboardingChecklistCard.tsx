"use client";

import React, { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import {
  ArrowRight,
  CheckCircle2,
  Circle,
  Link2,
  PenSquare,
  Radio,
  Sparkles,
  UserCheck,
  X,
} from "lucide-react";
import { getStoredCreatedPosts } from "@/lib/viral-posts/store";

interface OnboardingChecklistCardProps {
  connectedAccounts: number;
  signalsCount: number;
  totalLeads: number;
  queuedPosts: number;
  userId?: string;
}

function hasOptimizedProfileOrVoice(): boolean {
  if (typeof window === "undefined") return false;
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key) continue;
      if (key.startsWith("inhubflow_profile_optimizer_v1_")) {
        const raw = localStorage.getItem(key);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed?.result) return true;
        }
      }
      if (key.startsWith("inhubflow_author_voice_dna_v1")) {
        const raw = localStorage.getItem(key);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed?.enabled || parsed?.toneSummary || (Array.isArray(parsed?.personalStories) && parsed.personalStories.length > 0)) {
            return true;
          }
        }
      }
    }
  } catch {}
  return false;
}

function hasActiveSignalMonitor(): boolean {
  if (typeof window === "undefined") return false;
  const keys = [
    "inhubflow_signals_l1",
    "inhubflow_signals_l2",
    "inhubflow_signals_l3",
    "inhubflow_global_signals_monitors",
  ];
  try {
    for (const k of keys) {
      const raw = localStorage.getItem(k);
      if (!raw) continue;
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) return true;
    }
  } catch {}
  return false;
}

export default function OnboardingChecklistCard({
  connectedAccounts,
  signalsCount,
  totalLeads,
  queuedPosts,
  userId,
}: OnboardingChecklistCardProps) {
  const t = useTranslations("dashboard");
  const dismissKey = `inhubflow_onboarding_dismissed_v1_${userId || "default"}`;

  const [mounted, setMounted] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [profileDone, setProfileDone] = useState(false);
  const [monitorDone, setMonitorDone] = useState(false);
  const [postDone, setPostDone] = useState(false);

  useEffect(() => {
    setMounted(true);
    try {
      if (localStorage.getItem(dismissKey) === "1") {
        setDismissed(true);
      }
    } catch {}
    const refreshLocal = () => {
      setProfileDone(hasOptimizedProfileOrVoice());
      setMonitorDone(hasActiveSignalMonitor());
      try {
        setPostDone(getStoredCreatedPosts().length > 0);
      } catch {
        setPostDone(false);
      }
    };
    refreshLocal();
    window.addEventListener("storage", refreshLocal);
    window.addEventListener("focus", refreshLocal);
    return () => {
      window.removeEventListener("storage", refreshLocal);
      window.removeEventListener("focus", refreshLocal);
    };
  }, [dismissKey]);

  if (!mounted || dismissed) return null;

  const steps = [
    {
      id: "connect",
      done: connectedAccounts > 0,
      title: t("onboarding.step1Title"),
      desc: t("onboarding.step1Desc"),
      cta: t("onboarding.step1Cta"),
      href: "/linkedin-accounts",
      icon: Link2,
    },
    {
      id: "profile",
      done: profileDone,
      title: t("onboarding.step2Title"),
      desc: t("onboarding.step2Desc"),
      cta: t("onboarding.step2Cta"),
      href: "/linkedin-accounts",
      icon: UserCheck,
    },
    {
      id: "monitor",
      done: signalsCount > 0 || totalLeads > 0 || monitorDone,
      title: t("onboarding.step3Title"),
      desc: t("onboarding.step3Desc"),
      cta: t("onboarding.step3Cta"),
      href: "/signals/my-posts",
      icon: Radio,
    },
    {
      id: "post",
      done: queuedPosts > 0 || postDone,
      title: t("onboarding.step4Title"),
      desc: t("onboarding.step4Desc"),
      cta: t("onboarding.step4Cta"),
      href: "/viral-posts?tab=create",
      icon: PenSquare,
    },
  ];

  const completed = steps.filter((s) => s.done).length;
  const pct = Math.round((completed / steps.length) * 100);
  const allDone = completed === steps.length;

  const handleDismiss = () => {
    setDismissed(true);
    try {
      localStorage.setItem(dismissKey, "1");
    } catch {}
  };

  return (
    <div
      className={`rounded-lg border p-5 shadow-theme-xs transition ${
        allDone
          ? "border-emerald-300 bg-emerald-50/60 dark:border-emerald-800/70 dark:bg-emerald-950/20"
          : "border-[#0099ff]/30 bg-gradient-to-br from-[#0099ff]/5 via-white to-white dark:border-[#0099ff]/30 dark:from-[#0099ff]/10 dark:via-gray-900 dark:to-gray-900"
      }`}
    >
      <div className="mb-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex h-6 w-6 items-center justify-center rounded-md bg-[#0099ff]/15 text-[#0099ff]">
              <Sparkles className="h-3.5 w-3.5" />
            </span>
            <h3 className="text-sm font-bold text-gray-900 dark:text-white">
              {allDone ? t("onboarding.completedTitle") : t("onboarding.title")}
            </h3>
            <span
              className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold tabular-nums ${
                allDone
                  ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300"
                  : "bg-[#0099ff]/15 text-[#0077cc] dark:text-sky-300"
              }`}
            >
              {t("onboarding.progressLabel", { completed, total: steps.length })}
            </span>
          </div>
          <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
            {allDone ? t("onboarding.completedSubtitle") : t("onboarding.subtitle")}
          </p>
        </div>

        <button
          type="button"
          onClick={handleDismiss}
          className="inline-flex items-center gap-1 self-start rounded-lg border border-gray-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-gray-500 transition hover:bg-gray-50 hover:text-gray-700 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-400 dark:hover:text-gray-200 sm:self-center cursor-pointer"
        >
          <X className="h-3 w-3" />
          <span>{t("onboarding.dismiss")}</span>
        </button>
      </div>

      <div className="mb-4 h-1.5 w-full overflow-hidden rounded-full bg-gray-200/80 dark:bg-gray-800">
        <div
          className={`h-full rounded-full transition-all duration-500 ${
            allDone ? "bg-emerald-500" : "bg-[#0099ff]"
          }`}
          style={{ width: `${pct}%` }}
        />
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {steps.map((step, idx) => {
          const StepIcon = step.icon;
          return (
            <div
              key={step.id}
              className={`flex flex-col justify-between rounded-lg border p-3.5 transition ${
                step.done
                  ? "border-emerald-300/80 bg-white/80 dark:border-emerald-800/60 dark:bg-emerald-950/20"
                  : "border-gray-200 bg-white hover:border-[#0099ff]/60 dark:border-gray-800 dark:bg-gray-800/50"
              }`}
            >
              <div>
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-gray-400">
                    <StepIcon className={`h-3.5 w-3.5 ${step.done ? "text-emerald-600 dark:text-emerald-400" : "text-[#0099ff]"}`} />
                    {t("onboarding.stepBadge", { num: idx + 1 })}
                  </span>
                  {step.done ? (
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                  ) : (
                    <Circle className="h-4 w-4 shrink-0 text-gray-300 dark:text-gray-600" />
                  )}
                </div>
                <p
                  className={`text-xs font-bold leading-snug ${
                    step.done
                      ? "text-emerald-900 line-through dark:text-emerald-200"
                      : "text-gray-900 dark:text-white"
                  }`}
                >
                  {step.title}
                </p>
                <p className="mt-1 text-[11px] leading-snug text-gray-500 dark:text-gray-400">
                  {step.desc}
                </p>
              </div>

              <Link
                href={step.href}
                className={`mt-3 inline-flex items-center gap-1 self-start text-[11px] font-semibold hover:underline ${
                  step.done
                    ? "text-emerald-700 dark:text-emerald-400"
                    : "text-[#0099ff] dark:text-sky-400"
                }`}
              >
                <span>{step.done ? t("onboarding.reviewCta") : step.cta}</span>
                <ArrowRight className="h-3 w-3" />
              </Link>
            </div>
          );
        })}
      </div>
    </div>
  );
}
