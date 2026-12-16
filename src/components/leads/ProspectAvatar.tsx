"use client";

import { useEffect, useState } from "react";

export interface ProspectAvatarProps {
  imageUrl?: string | null;
  name?: string | null;
  size?: "xs" | "sm" | "md" | "lg" | "xl";
  className?: string;
  badge?: "online" | null;
}

export function getProspectInitials(name?: string | null): string {
  if (!name || !name.trim()) return "??";
  const parts = name.trim().split(/\s+/);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return (parts[0][0] + parts[1][0]).toUpperCase();
}

export function getProspectAvatarColor(name?: string | null): string {
  if (!name) return "bg-brand-500/15 text-brand-600 dark:text-brand-400 border-brand-500/30";
  const colors = [
    "bg-blue-500/15 text-blue-600 dark:text-blue-400 border-blue-500/30",
    "bg-indigo-500/15 text-indigo-600 dark:text-indigo-400 border-indigo-500/30",
    "bg-purple-500/15 text-purple-600 dark:text-purple-400 border-purple-500/30",
    "bg-teal-500/15 text-teal-600 dark:text-teal-400 border-teal-500/30",
    "bg-amber-500/15 text-amber-600 dark:text-amber-400 border-amber-500/30",
    "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border-emerald-500/30",
  ];
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = name.charCodeAt(i) + ((hash << 5) - hash);
  }
  return colors[Math.abs(hash) % colors.length];
}

export default function ProspectAvatar({
  imageUrl,
  name,
  size = "md",
  className = "",
  badge = null,
}: ProspectAvatarProps) {
  const [hasError, setHasError] = useState(false);

  useEffect(() => {
    setHasError(false);
  }, [imageUrl]);

  // Si la URL es de Unsplash (foto fake antigua), descartarla
  const isFakeStockUrl = typeof imageUrl === "string" && imageUrl.includes("unsplash.com");
  const rawCleanUrl = isFakeStockUrl ? null : imageUrl;
  const basePath = (process.env.NEXT_PUBLIC_BASE_PATH || "").replace(/\/$/, "");
  const cleanUrl =
    rawCleanUrl &&
    basePath &&
    rawCleanUrl.startsWith("/api/avatars/") &&
    !rawCleanUrl.startsWith(`${basePath}/`)
      ? `${basePath}${rawCleanUrl}`
      : rawCleanUrl;
  const showImage = Boolean(cleanUrl && !hasError);

  const sizeClasses = {
    xs: "w-6 h-6 text-xs",
    sm: "w-7 h-7 text-xs",
    md: "w-9 h-9 text-xs",
    lg: "w-11 h-11 text-sm",
    xl: "w-14 h-14 text-base",
  }[size];

  return (
    <div className={`relative shrink-0 inline-flex items-center justify-center ${className}`}>
      {showImage ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={cleanUrl!}
          alt={name || "Prospecto"}
          referrerPolicy="no-referrer"
          className={`${sizeClasses} rounded-full object-cover border border-gray-300 dark:border-gray-700 shadow-xs bg-gray-100 dark:bg-gray-800`}
          onError={() => setHasError(true)}
          loading="lazy"
        />
      ) : (
        <div
          className={`${sizeClasses} rounded-full flex items-center justify-center font-bold border shadow-xs select-none ${getProspectAvatarColor(
            name
          )}`}
        >
          {getProspectInitials(name)}
        </div>
      )}

      {badge === "online" && (
        <span className="absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full bg-emerald-500 ring-2 ring-white dark:ring-gray-900" />
      )}
    </div>
  );
}
