"use client";

import React from "react";
import { useTranslations } from "next-intl";

interface LeadScoreBadgeProps {
  score: number;
  signalLevel?: "level_1" | "level_2" | "level_3" | "level_4" | "lead_finder" | string;
  showDetail?: boolean;
  size?: "sm" | "md";
  className?: string;
}

export function LeadScoreBadge({
  score,
  signalLevel,
  showDetail = true,
  size = "md",
  className = "",
}: LeadScoreBadgeProps) {
  const t = useTranslations("leads");
  const rawScore = Number(score) || 80;
  // Migración automática de scores históricos (70 -> 80)
  const normalizedScore = signalLevel === "lead_finder" ? rawScore : rawScore === 70 ? 80 : rawScore;

  // Clasificación oficial:
  // Si signalLevel === "lead_finder": Score ICP (60-98) -> ICP Exacto / ICP Alto / ICP Medio
  // Si Signal Radar: 100 Lead Magnet, 90 Comentó, 80 Reacción
  let badgeConfig = {
    badgeClass: "bg-blue-50 text-blue-800 border-blue-200 dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-800/60 shadow-2xs",
    medal: "🥈",
    label: t("badgeReactionLabel"),
    title: t("badgeReactionTooltip"),
  };

  if (signalLevel === "lead_finder") {
    if (normalizedScore >= 90) {
      badgeConfig = {
        badgeClass: "bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800/60 shadow-2xs",
        medal: "🎯",
        label: "ICP Exacto",
        title: "Coincidencia exacta de cargo, industria y ubicación con tu ICP",
      };
    } else if (normalizedScore >= 80) {
      badgeConfig = {
        badgeClass: "bg-blue-50 text-blue-800 border-blue-200 dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-800/60 shadow-2xs",
        medal: "🎯",
        label: "ICP Alto",
        title: "Alta afinidad con los criterios de tu búsqueda Lead Finder",
      };
    } else {
      badgeConfig = {
        badgeClass: "bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800/60 shadow-2xs",
        medal: "🎯",
        label: "ICP Medio",
        title: "Afinidad parcial con los criterios de búsqueda Lead Finder",
      };
    }
  } else if (normalizedScore >= 100) {
    badgeConfig = {
      badgeClass: "bg-purple-50 text-purple-800 border-purple-200 dark:bg-purple-950/50 dark:text-purple-300 dark:border-purple-800/60 shadow-2xs",
      medal: "🔥",
      label: "Lead Magnet",
      title: t("badgeKeywordTooltip"),
    };
  } else if (normalizedScore >= 90) {
    badgeConfig = {
      badgeClass: "bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800/60 shadow-2xs",
      medal: "🥇",
      label: t("badgeCommentLabel"),
      title: t("badgeCommentTooltip"),
    };
  }

  const isSmall = size === "sm";

  return (
    <span
      className={`inline-flex items-center gap-1 font-semibold border rounded-lg cursor-help transition select-none ${badgeConfig.badgeClass} ${
        isSmall ? "px-1.5 py-0.5 text-xs" : "px-2.5 py-1 text-xs"
      } ${className}`}
      title={badgeConfig.title}
    >
      <span className={isSmall ? "text-xs" : "text-sm"}>{badgeConfig.medal}</span>
      <span className={`font-bold ${isSmall ? "text-xs" : "text-sm"}`}>{normalizedScore}</span>
      {showDetail && (
        <>
          <span className="opacity-40">•</span>
          <span className={`font-medium ${isSmall ? "text-[10px]" : "text-xs"} tracking-tight`}>{badgeConfig.label}</span>
        </>
      )}
    </span>
  );
}

export default LeadScoreBadge;
