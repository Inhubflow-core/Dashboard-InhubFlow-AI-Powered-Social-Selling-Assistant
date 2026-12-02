"use client";

import React, { useState, useEffect, useRef, useCallback } from "react";
import { useLocale } from "next-intl";
import { InHubLiveAvatar, type InHubEmotion } from "@/components/copilot/InHubLiveAvatar";
import { MarkdownMessage } from "@/components/bot/MarkdownMessage";
import { addStoredCreatedPost } from "@/lib/viral-posts/store";
import type { CreatedPost } from "@/lib/viral-posts/types";
import type {
  ApprovalActionPayload,
  VerifiedPersonCandidate,
} from "@/lib/bot/agent-helpers";
import {
  BOT_UI_LABELS,
  getBotLocale,
  getSpeechLang,
  type BotUiLabels,
} from "@/lib/bot/i18n";
import {
  cleanTextForSpeech,
  pickBestVoice,
  splitTextIntoSpeechChunks,
  NEURAL_VOICES_BY_LOCALE,
} from "@/lib/bot/voice-engine";
import {
  Mic,
  MicOff,
  AudioLines,
  SlidersHorizontal,
  Send,
  Volume2,
  VolumeX,
  RotateCcw,
  Sparkles,
  BarChart3,
  Layers,
  FileText,
  Users,
  Globe,
  PauseCircle,
  PlayCircle,
  Paperclip,
  X,
  Check,
  Pencil,
  Calendar,
  Trash2,
  ExternalLink,
  UserCheck,
  SendHorizonal,
  MessageSquarePlus,
  UserPlus,
  Radar,
  Inbox,
  Kanban,
  Rocket,
  Plus,
  Clock,
  MessageSquare,
  Copy,
  PhoneOff,
  Sun,
  Moon,
} from "lucide-react";

interface ActionCard {
  type:
    | "summary"
    | "campaigns"
    | "post"
    | "leads"
    | "accounts"
    | "profile_verify"
    | "approval"
    | "signals"
    | "inbox"
    | "pipeline"
    | "campaign_draft"
    | "sdr_drafts"
    | "carousel_draft";
  data: Record<string, any>;
}

interface Message {
  id: string;
  sender: "user" | "bot";
  text: string;
  imagePreviewUrl?: string;
  attachmentName?: string;
  attachmentSize?: string;
  cards?: ActionCard[];
  quickActions?: string[];
  timestamp: string;
}

interface BotSession {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  messages: Message[];
}

const SESSIONS_STORAGE_KEY = "inhubbot_sessions_v1";
const ACTIVE_SESSION_STORAGE_KEY = "inhubbot_active_session_v1";
const MAX_SAVED_SESSIONS = 25;

function deriveSessionTitle(msgs: Message[], fallbackTitle: string): string {
  const firstUser = msgs.find((m) => m.sender === "user" && (m.text.trim() || m.attachmentName));
  if (!firstUser) return fallbackTitle;
  const raw = (firstUser.text || firstUser.attachmentName || fallbackTitle).trim().replace(/\s+/g, " ");
  return raw.length > 48 ? `${raw.slice(0, 48)}…` : raw;
}

function loadSavedSessions(): BotSession[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(SESSIONS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((s) => s && typeof s.id === "string" && Array.isArray(s.messages))
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))
      .slice(0, MAX_SAVED_SESSIONS);
  } catch {
    return [];
  }
}

function persistSavedSessions(sessions: BotSession[]): void {
  if (typeof window === "undefined") return;
  const trimmed = sessions.slice(0, MAX_SAVED_SESSIONS);
  try {
    window.localStorage.setItem(SESSIONS_STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // Si base64 de imágenes excede localStorage (~5 MB), preservamos todo el texto/cards limpiando previews pesados antiguos
    try {
      const lite = trimmed.map((s, idx) => ({
        ...s,
        messages: s.messages.map((m) =>
          idx === 0 || !m.imagePreviewUrl
            ? m
            : { ...m, imagePreviewUrl: undefined, attachmentName: m.attachmentName || "image" }
        ),
      }));
      window.localStorage.setItem(SESSIONS_STORAGE_KEY, JSON.stringify(lite));
    } catch {
      try {
        const textOnly = trimmed.slice(0, 12).map((s) => ({
          ...s,
          messages: s.messages.map((m) => ({ ...m, imagePreviewUrl: undefined })),
        }));
        window.localStorage.setItem(SESSIONS_STORAGE_KEY, JSON.stringify(textOnly));
      } catch {}
    }
  }
}

function renderFormattedLine(line: string): React.ReactNode {
  const tokenRegex = /(\*\*[^*]+\*\*|\[[^\]]+\]\(https?:\/\/[^\s)]+\)|https?:\/\/[^\s]+)/g;
  const parts = line.split(tokenRegex);
  return parts.map((part, pidx) => {
    if (!part) return null;
    if (part.startsWith("**") && part.endsWith("**")) {
      return (
        <strong key={pidx} className="font-semibold text-white">
          {part.slice(2, -2)}
        </strong>
      );
    }
    const mdLinkMatch = part.match(/^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/);
    if (mdLinkMatch) {
      return (
        <a
          key={pidx}
          href={mdLinkMatch[2]}
          target="_blank"
          rel="noopener noreferrer"
          className="text-[#5abaff] underline hover:text-white break-all"
        >
          {mdLinkMatch[1]}
        </a>
      );
    }
    if (/^https?:\/\//.test(part)) {
      const cleaned = part.replace(/[.,;!?)]+$/, "");
      const trail = part.slice(cleaned.length);
      return (
        <React.Fragment key={pidx}>
          <a
            href={cleaned}
            target="_blank"
            rel="noopener noreferrer"
            className="text-[#5abaff] underline hover:text-white break-all"
          >
            {cleaned}
          </a>
          {trail}
        </React.Fragment>
      );
    }
    return <span key={pidx}>{part}</span>;
  });
}

interface PendingAttachment {
  base64: string;
  mimeType: string;
  fileName: string;
  sizeLabel: string;
  isImage: boolean;
  previewUrl?: string;
}

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function readFileAsBase64(file: File): Promise<PendingAttachment> {
  if (file.type.startsWith("image/")) {
    return compressImageToBase64(file);
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read file"));
    reader.onload = () => {
      const dataUrl = String(reader.result || "");
      const [hdr, b64] = dataUrl.split(",");
      const mime = hdr?.split(":")[1]?.split(";")[0] || file.type || "application/pdf";
      resolve({
        base64: b64 || "",
        mimeType: mime,
        fileName: file.name,
        sizeLabel: formatFileSize(file.size),
        isImage: false,
      });
    };
    reader.readAsDataURL(file);
  });
}

function compressImageToBase64(file: File): Promise<PendingAttachment> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read image"));
    reader.onload = () => {
      const dataUrl = String(reader.result || "");
      const img = new Image();
      img.onload = () => {
        const maxDim = 1280;
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          if (width >= height) {
            height = Math.round((height * maxDim) / width);
            width = maxDim;
          } else {
            width = Math.round((width * maxDim) / height);
            height = maxDim;
          }
        }
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          const [, b64] = dataUrl.split(",");
          resolve({
            base64: b64 || "",
            mimeType: file.type || "image/jpeg",
            fileName: file.name,
            sizeLabel: formatFileSize(file.size),
            isImage: true,
            previewUrl: dataUrl,
          });
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        const outUrl = canvas.toDataURL("image/jpeg", 0.82);
        const [, b64] = outUrl.split(",");
        resolve({
          base64: b64 || "",
          mimeType: "image/jpeg",
          fileName: file.name,
          sizeLabel: formatFileSize(file.size),
          isImage: true,
          previewUrl: outUrl,
        });
      };
      img.onerror = () => {
        const [hdr, b64] = dataUrl.split(",");
        const mime = hdr?.split(":")[1]?.split(";")[0] || file.type || "image/jpeg";
        resolve({
          base64: b64 || "",
          mimeType: mime,
          fileName: file.name,
          sizeLabel: formatFileSize(file.size),
          isImage: true,
          previewUrl: dataUrl,
        });
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  });
}

function getNetworkBadge(distance: string | undefined, ui: BotUiLabels) {
  switch (distance) {
    case "FIRST_DEGREE":
      return {
        label: ui.degree1,
        className: "bg-emerald-500/20 text-emerald-300 border-emerald-500/30",
      };
    case "SECOND_DEGREE":
      return {
        label: ui.degree2,
        className: "bg-[#0099ff]/20 text-[#70c4ff] border-[#0099ff]/30",
      };
    case "THIRD_DEGREE":
    case "OUT_OF_NETWORK":
      return {
        label: ui.degree3,
        className: "bg-slate-500/20 text-slate-300 border-slate-500/30",
      };
    default:
      return {
        label: ui.degreeUnknown,
        className: "bg-slate-500/20 text-slate-300 border-slate-500/30",
      };
  }
}

function ProfileVerifyCard({
  candidates,
  intendedAction,
  userContext,
  disabled,
  ui,
  onConfirm,
  onReject,
}: {
  candidates: VerifiedPersonCandidate[];
  intendedAction: string;
  userContext: string;
  disabled: boolean;
  ui: BotUiLabels;
  onConfirm: (person: VerifiedPersonCandidate) => void;
  onReject: (remaining: VerifiedPersonCandidate[]) => void;
}) {
  const [acted, setActed] = useState<"confirmed" | "rejected" | null>(null);
  const [imgFailed, setImgFailed] = useState(false);

  const current = candidates[0];
  if (!current) return null;

  const remaining = candidates.slice(1);
  const badge = getNetworkBadge(current.networkDistance, ui);
  const initials = current.name
    .split(/\s+/)
    .slice(0, 2)
    .map((n) => n[0]?.toUpperCase() || "")
    .join("");

  return (
    <div
      className="p-3.5 rounded-2xl space-y-3"
      style={{
        background: "rgba(0,153,255,0.08)",
        border: "1px solid rgba(0,153,255,0.28)",
      }}
    >
      <div className="flex items-center justify-between text-[13px] font-semibold text-[#70c4ff]">
        <span className="flex items-center gap-1.5">
          <UserCheck className="w-3.5 h-3.5 text-[#0099ff]" />
          {ui.verifyTitle}
        </span>
        <span className={`px-2 py-0.5 rounded-full text-xs border ${badge.className}`}>
          {badge.label}
        </span>
      </div>

      <div className="flex items-center gap-3 p-2.5 rounded-xl bg-black/40 border border-white/8">
        {current.pictureUrl && !imgFailed ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={current.pictureUrl}
            alt={current.name}
            onError={() => setImgFailed(true)}
            className="w-14 h-14 rounded-full object-cover border-2 border-[#0099ff]/50 shrink-0"
          />
        ) : (
          <div className="w-14 h-14 rounded-full bg-[#0099ff]/25 border-2 border-[#0099ff]/40 flex items-center justify-center text-white font-bold text-base shrink-0">
            {initials || "?"}
          </div>
        )}

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <p className="text-sm font-semibold text-white truncate">{current.name}</p>
            {current.profileUrl && (
              <a
                href={current.profileUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-[#0099ff] hover:text-white shrink-0"
                title="LinkedIn"
              >
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            )}
          </div>
          <p className="text-[13px] text-slate-300 line-clamp-2 leading-snug mt-0.5">
            {current.headline}
          </p>
          {(current.company || current.location) && (
            <p className="text-[13px] text-[#5abaff] truncate mt-1">
              {[current.company, current.location].filter(Boolean).join(" · ")}
            </p>
          )}
        </div>
      </div>

      {acted ? (
        <div className="text-[13px] font-medium text-slate-300 px-1">
          {acted === "confirmed" ? ui.confirmedStatus : ui.rejectedStatus}
        </div>
      ) : (
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={disabled}
            onClick={() => {
              setActed("confirmed");
              onConfirm(current);
            }}
            className="flex-1 flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl text-[13px] font-semibold text-white transition cursor-pointer disabled:opacity-50"
            style={{ background: "linear-gradient(135deg, #0099ff, #0070cc)" }}
          >
            <Check className="w-3.5 h-3.5" />
            {ui.confirmYes}
          </button>
          <button
            type="button"
            disabled={disabled}
            onClick={() => {
              setActed("rejected");
              onReject(remaining);
            }}
            className="flex-1 flex items-center justify-center gap-1.5 py-2 px-3 rounded-xl text-[13px] font-medium text-slate-300 bg-white/8 hover:bg-white/15 border border-white/10 transition cursor-pointer disabled:opacity-50"
          >
            <X className="w-3.5 h-3.5" />
            {remaining.length > 0 ? ui.confirmSeeOther(remaining.length) : ui.confirmNo}
          </button>
        </div>
      )}

      {!acted && intendedAction && userContext && (
        <p className="text-xs text-slate-400 px-0.5">{ui.verifySafetyNote}</p>
      )}
    </div>
  );
}

function ApprovalActionCard({
  initialApproval,
  initialStatus = "pending",
  disabled,
  ui,
  onApprove,
  onSchedule,
  onDiscard,
}: {
  initialApproval: ApprovalActionPayload;
  initialStatus?: "pending" | "approved" | "scheduled" | "discarded";
  disabled: boolean;
  ui: BotUiLabels;
  onApprove: (approval: ApprovalActionPayload) => void;
  onSchedule: (approval: ApprovalActionPayload, scheduledAt: string) => void;
  onDiscard: () => void;
}) {
  const [draftText, setDraftText] = useState(initialApproval.preview);
  const [isEditing, setIsEditing] = useState(false);
  const [showScheduler, setShowScheduler] = useState(false);
  const [scheduleDate, setScheduleDate] = useState(() => {
    const d = new Date(Date.now() + 2 * 60 * 60 * 1000);
    d.setMinutes(0, 0, 0);
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:00`;
  });
  const [status, setStatus] = useState<"pending" | "approved" | "scheduled" | "discarded">(initialStatus);

  const typeMeta =
    initialApproval.type === "post"
      ? { label: ui.typePost, icon: <FileText className="w-3.5 h-3.5 text-[#0099ff]" />, cta: ui.ctaPost }
      : initialApproval.type === "connection"
        ? { label: ui.typeConnection, icon: <UserPlus className="w-3.5 h-3.5 text-[#0099ff]" />, cta: ui.ctaConnection }
        : initialApproval.type === "comment"
          ? { label: ui.typeComment, icon: <MessageSquarePlus className="w-3.5 h-3.5 text-[#0099ff]" />, cta: ui.ctaComment }
          : { label: ui.typeMessage, icon: <SendHorizonal className="w-3.5 h-3.5 text-[#0099ff]" />, cta: ui.ctaMessage };

  const currentPayload: ApprovalActionPayload = {
    ...initialApproval,
    preview: draftText,
  };

  return (
    <div
      className="p-3.5 rounded-2xl space-y-2.5"
      style={{
        background: "rgba(0,153,255,0.08)",
        border: "1px solid rgba(0,153,255,0.32)",
      }}
    >
      <div className="flex items-center justify-between gap-2 text-[13px] font-semibold text-[#70c4ff]">
        <span className="flex items-center gap-1.5">
          {typeMeta.icon}
          {typeMeta.label}
        </span>
        {initialApproval.targetName && (
          <span className="text-xs px-2 py-0.5 rounded-full bg-white/8 text-slate-200 truncate max-w-[150px]">
            {ui.forLabel} {initialApproval.targetName}
          </span>
        )}
      </div>

      {initialApproval.targetPostSnippet && (
        <div className="p-2 rounded-lg bg-black/35 border border-white/8 text-[13px] text-slate-400 italic line-clamp-2">
          {ui.originalPostLabel} “{initialApproval.targetPostSnippet}...”
        </div>
      )}

      {isEditing && status === "pending" ? (
        <div className="space-y-2">
          <textarea
            value={draftText}
            onChange={(e) => setDraftText(e.target.value)}
            rows={initialApproval.type === "post" ? 7 : 4}
            className="w-full rounded-xl p-2.5 text-[13px] text-white bg-black/60 border border-[#0099ff]/40 focus:outline-none focus:ring-1 focus:ring-[#0099ff] leading-relaxed"
          />
          <button
            type="button"
            onClick={() => setIsEditing(false)}
            className="text-[13px] font-semibold text-[#0099ff] hover:text-white cursor-pointer"
          >
            {ui.saveDraftChanges}
          </button>
        </div>
      ) : (
        <div className="p-3 rounded-xl bg-black/45 border border-white/8 text-[13px] text-slate-100 whitespace-pre-wrap leading-relaxed max-h-60 overflow-y-auto">
          {draftText}
        </div>
      )}

      {status !== "pending" ? (
        <div className="text-[13px] font-semibold pt-0.5 text-emerald-300">
          {status === "approved" && ui.statusApproved}
          {status === "scheduled" && ui.statusScheduled}
          {status === "discarded" && ui.statusDiscarded}
        </div>
      ) : (
        <div className="space-y-2 pt-0.5">
          {showScheduler && initialApproval.type === "post" && (
            <div className="flex flex-wrap items-center gap-2 p-2 rounded-xl bg-black/50 border border-[#0099ff]/25">
              <input
                type="datetime-local"
                value={scheduleDate}
                onChange={(e) => setScheduleDate(e.target.value)}
                className="flex-1 min-w-[160px] bg-transparent text-[13px] text-white focus:outline-none"
              />
              <button
                type="button"
                disabled={disabled || !scheduleDate}
                onClick={() => {
                  setStatus("scheduled");
                  onSchedule(currentPayload, new Date(scheduleDate).toISOString());
                }}
                className="px-3 py-1.5 rounded-lg text-[13px] font-semibold bg-[#0099ff] text-white cursor-pointer disabled:opacity-50"
              >
                {ui.confirmDateBtn}
              </button>
            </div>
          )}

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={disabled || !draftText.trim()}
              onClick={() => {
                setStatus("approved");
                onApprove(currentPayload);
              }}
              className="flex items-center gap-1 px-3 py-1.5 rounded-xl text-[13px] font-semibold text-white transition cursor-pointer disabled:opacity-50"
              style={{ background: "linear-gradient(135deg, #0099ff, #0070cc)" }}
            >
              <Check className="w-3.5 h-3.5" />
              {typeMeta.cta}
            </button>

            <button
              type="button"
              disabled={disabled}
              onClick={() => setIsEditing((prev) => !prev)}
              className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-[13px] font-medium text-slate-200 bg-white/8 hover:bg-white/15 border border-white/10 transition cursor-pointer"
            >
              <Pencil className="w-3 h-3" />
              {isEditing ? ui.doneEditBtn : ui.editBtn}
            </button>

            {initialApproval.type === "post" && (
              <button
                type="button"
                disabled={disabled}
                onClick={() => setShowScheduler((prev) => !prev)}
                className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-[13px] font-medium text-[#70c4ff] bg-[#0099ff]/12 hover:bg-[#0099ff]/20 border border-[#0099ff]/25 transition cursor-pointer"
              >
                <Calendar className="w-3 h-3" />
                {ui.scheduleBtn}
              </button>
            )}

            <button
              type="button"
              disabled={disabled}
              onClick={() => {
                setStatus("discarded");
                onDiscard();
              }}
              className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-[13px] font-medium text-rose-300 bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/20 transition cursor-pointer"
            >
              <Trash2 className="w-3 h-3" />
              {ui.discardBtn}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function CampaignDraftCard({
  initialName,
  initialSequenceType = "standard",
  initialLinkedListName,
  initialIcebreaker,
  initialDm2,
  initialDm3,
  initialConnectNote,
  disabled,
  ui,
  onCreate,
  onDiscard,
}: {
  initialName: string;
  initialSequenceType?: "standard" | "express";
  initialLinkedListName?: string;
  initialIcebreaker: string;
  initialDm2?: string;
  initialDm3?: string;
  initialConnectNote?: string;
  disabled: boolean;
  ui: BotUiLabels;
  onCreate: (payload: {
    name: string;
    sequenceType: "standard" | "express";
    linkedListName: string;
    icebreaker: string;
    dm2: string;
    dm3: string;
    connectNote: string;
  }) => void;
  onDiscard: () => void;
}) {
  const [name, setName] = useState(initialName);
  const [linkedListName, setLinkedListName] = useState(initialLinkedListName || initialName);
  const [icebreaker, setIcebreaker] = useState(initialIcebreaker);
  const [dm2, setDm2] = useState(initialDm2 || "");
  const [dm3, setDm3] = useState(initialDm3 || "");
  const [status, setStatus] = useState<"pending" | "created" | "discarded">("pending");

  return (
    <div
      className="p-3.5 rounded-2xl space-y-2.5"
      style={{
        background: "rgba(0,153,255,0.08)",
        border: "1px solid rgba(0,153,255,0.32)",
      }}
    >
      <div className="flex items-center justify-between gap-2 text-[13px] font-semibold text-[#70c4ff]">
        <span className="flex items-center gap-1.5">
          <Rocket className="w-3.5 h-3.5 text-[#0099ff]" />
          <span>{ui.campaignDraftTitle}</span>
        </span>
        <span className="text-xs px-2 py-0.5 rounded-full bg-[#0099ff]/20 text-[#70c4ff]">
          {initialSequenceType === "express" ? "4 pasos · Contacto Directo" : "6 pasos · Listas"}
        </span>
      </div>

      <div className="space-y-2">
        <div>
          <label className="block text-xs text-[#5abaff] mb-1">{ui.campaignNameLabel}</label>
          <input
            type="text"
            value={name}
            disabled={status !== "pending"}
            onChange={(e) => setName(e.target.value)}
            className="w-full rounded-xl px-2.5 py-2 text-[13px] text-white bg-black/50 border border-white/10 focus:outline-none focus:border-[#0099ff] disabled:opacity-70"
          />
        </div>
        <div>
          <label className="block text-xs text-[#5abaff] mb-1">Lista de Leads vinculada</label>
          <input
            type="text"
            value={linkedListName}
            disabled={status !== "pending"}
            onChange={(e) => setLinkedListName(e.target.value)}
            className="w-full rounded-xl px-2.5 py-2 text-[13px] text-white bg-black/50 border border-white/10 focus:outline-none focus:border-[#0099ff] disabled:opacity-70"
          />
        </div>
        <div>
          <label className="block text-xs text-[#5abaff] mb-1">DM 1 — {ui.campaignIcebreakerLabel}</label>
          <textarea
            rows={2}
            value={icebreaker}
            disabled={status !== "pending"}
            onChange={(e) => setIcebreaker(e.target.value)}
            className="w-full rounded-xl px-2.5 py-2 text-[13px] text-slate-100 bg-black/50 border border-white/10 focus:outline-none focus:border-[#0099ff] leading-relaxed disabled:opacity-70"
          />
        </div>
        {dm2 && (
          <div>
            <label className="block text-xs text-[#5abaff] mb-1">DM 2 — Propuesta de valor / Follow-up</label>
            <textarea
              rows={2}
              value={dm2}
              disabled={status !== "pending"}
              onChange={(e) => setDm2(e.target.value)}
              className="w-full rounded-xl px-2.5 py-2 text-[13px] text-slate-100 bg-black/50 border border-white/10 focus:outline-none focus:border-[#0099ff] leading-relaxed disabled:opacity-70"
            />
          </div>
        )}
        {dm3 && (
          <div>
            <label className="block text-xs text-[#5abaff] mb-1">DM 3 — Seguimiento / Reunión</label>
            <textarea
              rows={2}
              value={dm3}
              disabled={status !== "pending"}
              onChange={(e) => setDm3(e.target.value)}
              className="w-full rounded-xl px-2.5 py-2 text-[13px] text-slate-100 bg-black/50 border border-white/10 focus:outline-none focus:border-[#0099ff] leading-relaxed disabled:opacity-70"
            />
          </div>
        )}
      </div>

      {status !== "pending" ? (
        <div className="text-[13px] font-semibold text-emerald-300">
          {status === "created" ? ui.campaignCreatedStatus : ui.statusDiscarded}
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2 pt-0.5">
          <button
            type="button"
            disabled={disabled || !name.trim()}
            onClick={() => {
              setStatus("created");
              onCreate({
                name: name.trim(),
                sequenceType: initialSequenceType,
                linkedListName: (linkedListName || name).trim(),
                icebreaker: icebreaker.trim(),
                dm2: dm2.trim(),
                dm3: dm3.trim(),
                connectNote: (initialConnectNote || "").trim(),
              });
            }}
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-[13px] font-semibold text-white cursor-pointer disabled:opacity-50"
            style={{ background: "linear-gradient(135deg, #0099ff, #0070cc)" }}
          >
            <Check className="w-3.5 h-3.5" />
            {ui.createCampaignCta}
          </button>
          <button
            type="button"
            disabled={disabled}
            onClick={() => {
              setStatus("discarded");
              onDiscard();
            }}
            className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-[13px] font-medium text-rose-300 bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/20 cursor-pointer"
          >
            <Trash2 className="w-3 h-3" />
            {ui.discardBtn}
          </button>
        </div>
      )}
    </div>
  );
}

export default function InhubBotAppPage() {
  const rawLocale = useLocale();
  const locale = getBotLocale(rawLocale);
  const ui = BOT_UI_LABELS[locale];
  const speechLang = getSpeechLang(locale);

  const [messages, setMessages] = useState<Message[]>([]);
  const [sessions, setSessions] = useState<BotSession[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string>("");
  const [isSessionsMenuOpen, setIsSessionsMenuOpen] = useState(false);
  const [inputValue, setInputValue] = useState("");
  const [pendingAttachment, setPendingAttachment] = useState<PendingAttachment | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [isSending, setIsSending] = useState(false);
  const [agentStatus, setAgentStatus] = useState<string | null>(null);
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const [isListening, setIsListening] = useState(false);
  const [isHoldingMic, setIsHoldingMic] = useState(false);
  const [holdHint, setHoldHint] = useState<string | null>(null);
  const [voiceEnabled, setVoiceEnabled] = useState(false);
  const [liveMode, setLiveMode] = useState(false);
  const [isBotSpeaking, setIsBotSpeaking] = useState(false);
  const [isVoiceMenuOpen, setIsVoiceMenuOpen] = useState(false);
  const [botTheme, setBotTheme] = useState<"dark" | "light">("dark");
  const isLight = botTheme === "light";
  const [isAccountMenuOpen, setIsAccountMenuOpen] = useState(false);
  const [loggedUser, setLoggedUser] = useState<{
    name: string;
    email: string;
    avatarUrl?: string;
    companyName?: string;
    planTier?: string;
  } | null>(null);
  const [userAvatarFailed, setUserAvatarFailed] = useState(false);
  const [briefingChips, setBriefingChips] = useState<
    Array<{ id: string; label: string; prompt: string; tone: "info" | "warn" | "success" }>
  >([]);
  const [selectedVoiceUri, setSelectedVoiceUri] = useState<string>("");
  const [emotion, setEmotion] = useState<InHubEmotion>("idle");
  const [recognitionSupported, setRecognitionSupported] = useState(true);
  const sessionsHydratedRef = useRef(false);

  const recognitionRef = useRef<any>(null);
  const userStoppedVoiceRef = useRef(true);
  const voiceActiveRef = useRef(false);
  const isHoldingMicRef = useRef(false);
  const liveModeRef = useRef(false);
  liveModeRef.current = liveMode;
  const isSendingRef = useRef(false);
  isSendingRef.current = isSending;
  const isSpeakingRef = useRef(false);
  const currentAudioRef = useRef<HTMLAudioElement | null>(null);
  const persistentAudioRef = useRef<HTMLAudioElement | null>(null);
  const audioUnlockedRef = useRef(false);
  const speechSessionIdRef = useRef(0);
  const voicesRef = useRef<SpeechSynthesisVoice[]>([]);
  const selectedNeuralVoiceRef = useRef("");
  selectedNeuralVoiceRef.current = selectedVoiceUri;
  const neuralVoiceOptions = NEURAL_VOICES_BY_LOCALE[locale] || NEURAL_VOICES_BY_LOCALE.es;
  const voiceBaseTextRef = useRef("");
  const sessionFinalTextRef = useRef("");
  const liveVoiceTranscriptRef = useRef("");
  const pressStartedAtRef = useRef(0);
  const restartTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const releaseSendTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const liveSilenceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const liveResumeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const holdHintTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const handleSendRef = useRef<
    (
      customText?: string,
      explicitAction?: string,
      explicitPayload?: Record<string, unknown>,
      overrideAttachment?: PendingAttachment | null
    ) => Promise<void> | void
  >(() => {});
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const carouselScrollRef = useRef<HTMLDivElement | null>(null);
  const carouselTrackRef = useRef<HTMLDivElement | null>(null);
  const carouselPausedUntilRef = useRef(0);
  const carouselHoverRef = useRef(false);
  const carouselTouchRef = useRef(false);
  const carouselDragRef = useRef({
    active: false,
    startX: 0,
    startScrollLeft: 0,
    moved: false,
  });
  const messagesRef = useRef<Message[]>(messages);
  messagesRef.current = messages;

  const stopVoiceSession = useCallback(() => {
    userStoppedVoiceRef.current = true;
    voiceActiveRef.current = false;
    isHoldingMicRef.current = false;
    if (restartTimerRef.current) {
      clearTimeout(restartTimerRef.current);
      restartTimerRef.current = null;
    }
    if (releaseSendTimerRef.current) {
      clearTimeout(releaseSendTimerRef.current);
      releaseSendTimerRef.current = null;
    }
    if (liveSilenceTimerRef.current) {
      clearTimeout(liveSilenceTimerRef.current);
      liveSilenceTimerRef.current = null;
    }
    if (liveResumeTimerRef.current) {
      clearTimeout(liveResumeTimerRef.current);
      liveResumeTimerRef.current = null;
    }
    try {
      recognitionRef.current?.stop();
    } catch {}
    setIsHoldingMic(false);
    setIsListening(false);
    setEmotion("idle");
  }, []);

  const startLiveListening = useCallback(() => {
    if (
      !liveModeRef.current ||
      !recognitionRef.current ||
      isSendingRef.current ||
      isSpeakingRef.current ||
      isHoldingMicRef.current
    ) {
      return;
    }
    if (liveSilenceTimerRef.current) {
      clearTimeout(liveSilenceTimerRef.current);
      liveSilenceTimerRef.current = null;
    }
    userStoppedVoiceRef.current = false;
    voiceActiveRef.current = true;
    voiceBaseTextRef.current = "";
    sessionFinalTextRef.current = "";
    liveVoiceTranscriptRef.current = "";
    setInputValue("");
    try {
      recognitionRef.current.lang = speechLang;
      recognitionRef.current.start();
    } catch {
      // Ignore if already started
    }
  }, [speechLang]);

  // Micro WAV silencioso (44 bytes) para desbloquear reproducción en Safari iOS / Chrome Android PWA
  const SILENT_WAV_DATA_URI =
    "data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA";

  const ensurePersistentAudio = useCallback((): HTMLAudioElement | null => {
    if (typeof window === "undefined") return null;
    if (!persistentAudioRef.current) {
      const el = new Audio();
      el.setAttribute("playsinline", "true");
      el.preload = "auto";
      persistentAudioRef.current = el;
    }
    return persistentAudioRef.current;
  }, []);

  const unlockMobileAudio = useCallback(() => {
    if (audioUnlockedRef.current) return;
    const el = ensurePersistentAudio();
    if (!el) return;
    try {
      el.src = SILENT_WAV_DATA_URI;
      el.muted = true;
      const p = el.play();
      if (p && typeof p.then === "function") {
        p.then(() => {
          el.pause();
          el.currentTime = 0;
          el.muted = false;
          audioUnlockedRef.current = true;
        }).catch(() => {
          el.muted = false;
        });
      }
    } catch {}
  }, [ensurePersistentAudio]);

  const stopAllSpeech = useCallback(() => {
    speechSessionIdRef.current += 1;
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {}
    }
    if (currentAudioRef.current) {
      try {
        currentAudioRef.current.pause();
        currentAudioRef.current.onended = null;
        currentAudioRef.current.onerror = null;
      } catch {}
      currentAudioRef.current = null;
    }
    if (persistentAudioRef.current) {
      try {
        persistentAudioRef.current.pause();
        persistentAudioRef.current.onended = null;
        persistentAudioRef.current.onerror = null;
      } catch {}
    }
    isSpeakingRef.current = false;
    setIsBotSpeaking(false);
  }, []);

  const toggleLiveMode = useCallback(() => {
    if (!recognitionRef.current) return;
    unlockMobileAudio();
    if (liveModeRef.current) {
      liveModeRef.current = false;
      setLiveMode(false);
      stopAllSpeech();
      stopVoiceSession();
      return;
    }
    liveModeRef.current = true;
    setLiveMode(true);
    setVoiceEnabled(true);
    stopAllSpeech();
    startLiveListening();
  }, [startLiveListening, stopAllSpeech, stopVoiceSession, unlockMobileAudio]);

  useEffect(() => {
    try {
      const savedVoice = window.localStorage.getItem(`inhub_bot_neural_voice_${locale}`) || "";
      setSelectedVoiceUri(savedVoice);
      const savedTheme = window.localStorage.getItem("inhub_bot_theme_v1");
      if (savedTheme === "light" || savedTheme === "dark") {
        setBotTheme(savedTheme);
      }
    } catch {}
  }, [locale]);

  const toggleBotTheme = useCallback(() => {
    setBotTheme((prev) => {
      const next = prev === "dark" ? "light" : "dark";
      try {
        window.localStorage.setItem("inhub_bot_theme_v1", next);
      } catch {}
      return next;
    });
  }, []);

  useEffect(() => {
    let active = true;
    fetch("/api/auth/me")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!active || !data?.authenticated) return;
        const u = data.actingUser || data.user;
        if (!u) return;
        setUserAvatarFailed(false);
        setLoggedUser({
          name: String(u.name || u.email || "Usuario"),
          email: String(u.email || ""),
          avatarUrl: typeof u.avatarUrl === "string" && u.avatarUrl.trim() ? u.avatarUrl.trim() : undefined,
          companyName: typeof u.companyName === "string" && u.companyName.trim() ? u.companyName.trim() : undefined,
          planTier: typeof u.planTier === "string" ? u.planTier : undefined,
        });
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    fetch(`/api/agent/briefing?locale=${encodeURIComponent(locale)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!active || !data?.ok || !Array.isArray(data.chips)) return;
        setBriefingChips(data.chips);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [locale]);

  useEffect(() => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    const loadVoices = () => {
      try {
        const all = window.speechSynthesis.getVoices() || [];
        voicesRef.current = all;
      } catch {
        voicesRef.current = [];
      }
    };
    loadVoices();
    window.speechSynthesis.addEventListener?.("voiceschanged", loadVoices);
    return () => {
      window.speechSynthesis.removeEventListener?.("voiceschanged", loadVoices);
    };
  }, [speechLang]);

  const fetchNeuralAudioUrl = useCallback(
    async (chunkText: string, voiceId: string): Promise<string | null> => {
      try {
        const res = await fetch("/api/bot/tts", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text: chunkText, locale, voiceId }),
        });
        if (!res.ok) return null;
        const buf = await res.arrayBuffer();
        if (!buf.byteLength) return null;
        const blob = new Blob([buf], { type: "audio/mpeg" });
        return URL.createObjectURL(blob);
      } catch {
        return null;
      }
    },
    [locale]
  );

  const playAudioUrlOnce = useCallback(
    (url: string, sessionId: number): Promise<boolean> => {
      const audio = ensurePersistentAudio();
      if (!audio || speechSessionIdRef.current !== sessionId) {
        URL.revokeObjectURL(url);
        return Promise.resolve(false);
      }
      currentAudioRef.current = audio;
      return new Promise((resolve) => {
        const cleanup = (ok: boolean) => {
          audio.onplay = null;
          audio.onended = null;
          audio.onerror = null;
          URL.revokeObjectURL(url);
          resolve(ok);
        };
        audio.onplay = () => {
          if (speechSessionIdRef.current !== sessionId) return;
          isSpeakingRef.current = true;
          setIsBotSpeaking(true);
          setEmotion("talking");
        };
        audio.onended = () => cleanup(true);
        audio.onerror = () => cleanup(false);
        audio.muted = false;
        audio.src = url;
        audio.load();
        audio.play().catch((err) => {
          console.warn("[Inhub Voice] Audio play blocked/failed:", err);
          cleanup(false);
        });
      });
    },
    [ensurePersistentAudio]
  );

  const previewAndSelectVoice = useCallback(
    (voiceId: string) => {
      unlockMobileAudio();
      stopAllSpeech();
      setSelectedVoiceUri(voiceId);
      selectedNeuralVoiceRef.current = voiceId;
      setVoiceEnabled(true);
      try {
        if (voiceId) {
          window.localStorage.setItem(`inhub_bot_neural_voice_${locale}`, voiceId);
        } else {
          window.localStorage.removeItem(`inhub_bot_neural_voice_${locale}`);
        }
      } catch {}

      const previewVoice =
        voiceId || (neuralVoiceOptions[0]?.id ?? "en-US-BrianMultilingualNeural");
      const mySession = ++speechSessionIdRef.current;
      setEmotion("talking");
      fetchNeuralAudioUrl(ui.voiceSampleText, previewVoice)
        .then((url) => {
          if (!url || speechSessionIdRef.current !== mySession) {
            setEmotion("idle");
            return;
          }
          return playAudioUrlOnce(url, mySession).finally(() => {
            if (speechSessionIdRef.current === mySession) {
              isSpeakingRef.current = false;
              setIsBotSpeaking(false);
              setEmotion("idle");
            }
          });
        })
        .catch(() => setEmotion("idle"));

      setIsVoiceMenuOpen(false);
    },
    [
      fetchNeuralAudioUrl,
      locale,
      neuralVoiceOptions,
      playAudioUrlOnce,
      stopAllSpeech,
      ui.voiceSampleText,
      unlockMobileAudio,
    ]
  );

  const speakTextViaNeural = useCallback(
    async (text: string): Promise<boolean> => {
      const chunks = splitTextIntoSpeechChunks(text, 200);
      if (chunks.length === 0) return true;

      stopAllSpeech();
      const mySession = ++speechSessionIdRef.current;
      const voiceId =
        selectedNeuralVoiceRef.current ||
        (neuralVoiceOptions[0]?.id ?? "en-US-BrianMultilingualNeural");

      try {
        // Pre-fetch del primer bloque inmediatamente
        let nextPromise: Promise<string | null> | null = fetchNeuralAudioUrl(chunks[0], voiceId);

        for (let i = 0; i < chunks.length; i++) {
          if (speechSessionIdRef.current !== mySession) return true;

          const currentUrl = nextPromise ? await nextPromise : null;
          // Pre-fetch en paralelo del siguiente bloque mientras suena el actual
          nextPromise =
            i + 1 < chunks.length && speechSessionIdRef.current === mySession
              ? fetchNeuralAudioUrl(chunks[i + 1], voiceId)
              : null;

          if (speechSessionIdRef.current !== mySession) {
            if (currentUrl) URL.revokeObjectURL(currentUrl);
            return true;
          }

          if (!currentUrl) {
            return i > 0;
          }

          const played = await playAudioUrlOnce(currentUrl, mySession);
          if (!played) {
            return i > 0;
          }
        }

        if (speechSessionIdRef.current === mySession) {
          isSpeakingRef.current = false;
          setIsBotSpeaking(false);
          setEmotion("idle");
          if (liveModeRef.current && !isSendingRef.current) {
            if (liveResumeTimerRef.current) clearTimeout(liveResumeTimerRef.current);
            liveResumeTimerRef.current = setTimeout(() => startLiveListening(), 280);
          }
        }
        return true;
      } catch {
        return false;
      }
    },
    [fetchNeuralAudioUrl, neuralVoiceOptions, playAudioUrlOnce, startLiveListening, stopAllSpeech]
  );

  const speakText = useCallback(
    (text: string, forceSpeak = false) => {
      if (!forceSpeak && !voiceEnabled && !liveModeRef.current) return;
      const clean = cleanTextForSpeech(text);
      if (!clean) {
        if (liveModeRef.current && !isSendingRef.current) {
          liveResumeTimerRef.current = setTimeout(() => startLiveListening(), 280);
        }
        return;
      }
      // Try neural server TTS first (msedge-tts)
      setEmotion("talking");
      speakTextViaNeural(clean).then((success) => {
        if (!success) {
          // Fallback to browser speechSynthesis
          if (typeof window === "undefined" || !("speechSynthesis" in window)) {
            setEmotion("idle");
            return;
          }
          try {
            window.speechSynthesis.cancel();
            if (voicesRef.current.length === 0) voicesRef.current = window.speechSynthesis.getVoices() || [];
            const bestVoice = pickBestVoice(voicesRef.current, speechLang);
            const utterance = new SpeechSynthesisUtterance(clean);
            if (bestVoice) { utterance.voice = bestVoice; utterance.lang = bestVoice.lang || speechLang; }
            else { utterance.lang = speechLang; }
            utterance.rate = bestVoice?.name.toLowerCase().includes("natural") ? 1.02 : 1.04;
            utterance.pitch = 1.0;
            utterance.onstart = () => { isSpeakingRef.current = true; setIsBotSpeaking(true); setEmotion("talking"); };
            const done = () => {
              isSpeakingRef.current = false; setIsBotSpeaking(false); setEmotion("idle");
              if (liveModeRef.current && !isSendingRef.current) {
                if (liveResumeTimerRef.current) clearTimeout(liveResumeTimerRef.current);
                liveResumeTimerRef.current = setTimeout(() => startLiveListening(), 280);
              }
            };
            utterance.onend = done; utterance.onerror = done;
            window.speechSynthesis.speak(utterance);
          } catch { isSpeakingRef.current = false; setIsBotSpeaking(false); setEmotion("idle"); }
        }
      });
    },
    [voiceEnabled, speechLang, startLiveListening, speakTextViaNeural]
  );

  const handleSend = useCallback(
    async (
      customText?: string,
      explicitAction?: string,
      explicitPayload?: Record<string, unknown>,
      overrideAttachment?: PendingAttachment | null
    ) => {
      const textToSend = (customText !== undefined ? customText : inputValue).trim();
      const attachmentToSend =
        overrideAttachment !== undefined ? overrideAttachment : pendingAttachment;

      if (!textToSend && !explicitAction && !attachmentToSend) return;

      unlockMobileAudio();
      stopAllSpeech();
      if (voiceActiveRef.current) {
        stopVoiceSession();
      }

      const time = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
      const userMsgId = `user-${Date.now()}`;

      if (textToSend || attachmentToSend) {
        setMessages((prev) => [
          ...prev,
          {
            id: userMsgId,
            sender: "user",
            text: textToSend,
            imagePreviewUrl: attachmentToSend?.previewUrl,
            attachmentName: attachmentToSend && !attachmentToSend.isImage ? attachmentToSend.fileName : undefined,
            attachmentSize: attachmentToSend && !attachmentToSend.isImage ? attachmentToSend.sizeLabel : undefined,
            timestamp: time,
          },
        ]);
      }

      if (customText === undefined) setInputValue("");
      if (attachmentToSend) setPendingAttachment(null);
      setFileError(null);
      setIsSending(true);
      setAgentStatus(null);
      setEmotion("thinking");

      let pendingApprovalForPayload:
        | { messageId: string; cardIdx: number; approval: ApprovalActionPayload }
        | undefined;
      if (!explicitAction) {
        for (let mi = messagesRef.current.length - 1; mi >= 0; mi--) {
          const msg = messagesRef.current[mi];
          if (msg.sender !== "bot" || !msg.cards) continue;
          const ci = msg.cards.findIndex(
            (c) =>
              c.type === "approval" &&
              c.data?.approval &&
              (!c.data?.approvalStatus || c.data.approvalStatus === "pending")
          );
          if (ci !== -1) {
            pendingApprovalForPayload = {
              messageId: msg.id,
              cardIdx: ci,
              approval: msg.cards[ci].data.approval as ApprovalActionPayload,
            };
            break;
          }
        }
      }

      const mergedPayload = pendingApprovalForPayload
        ? { ...(explicitPayload || {}), pendingApproval: pendingApprovalForPayload }
        : explicitPayload;

      let dashboardUserId: string | undefined;
      try {
        const rawPres = window.localStorage.getItem("inhubflow_dashboard_presence_v1");
        if (rawPres) {
          const parsedPres = JSON.parse(rawPres);
          if (typeof parsedPres?.userId === "string" && parsedPres.userId.trim()) {
            dashboardUserId = parsedPres.userId.trim();
          }
        }
      } catch {}

      const historyPayload = messagesRef.current.slice(-20).map((m) => {
        const cardSnippets = (m.cards || [])
          .map((c) => {
            if (c.type === "approval" && c.data?.approval?.preview) {
              return `[Borrador ${String(c.data.approval.type || "post")}]: ${String(
                c.data.approval.preview
              ).slice(0, 600)}`;
            }
            if (c.type === "profile_verify" && Array.isArray(c.data?.candidates) && c.data.candidates[0]) {
              const p = c.data.candidates[0] as VerifiedPersonCandidate;
              return `[Perfil mostrado]: ${p.name} - ${p.headline}`;
            }
            return "";
          })
          .filter(Boolean)
          .join("\n");
        return {
          sender: m.sender,
          text: [m.text, cardSnippets].filter(Boolean).join("\n"),
        };
      });

      const applyFinalBotData = (data: Record<string, any>, existingBotMsgId?: string) => {
        if (
          data.executedApproval &&
          typeof data.executedApproval.messageId === "string" &&
          typeof data.executedApproval.cardIdx === "number"
        ) {
          updateApprovalCardStatus(
            data.executedApproval.messageId,
            data.executedApproval.cardIdx,
            data.executedApproval.status === "scheduled" ? "scheduled" : "approved"
          );
        }
        if (data.syncedPost && typeof data.syncedPost.id === "string") {
          try {
            addStoredCreatedPost(data.syncedPost as CreatedPost);
          } catch {}
        }

        setEmotion(data.emotion || "talking");
        const finalId = existingBotMsgId || data.messageId || `bot-${Date.now()}`;
        const botMsg: Message = {
          id: finalId,
          sender: "bot",
          text: String(data.reply || ""),
          cards: Array.isArray(data.cards) ? data.cards : [],
          quickActions: Array.isArray(data.quickActions) ? data.quickActions : ui.quickActions,
          timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
        };

        setMessages((prev) => {
          if (existingBotMsgId && prev.some((m) => m.id === existingBotMsgId)) {
            return prev.map((m) => (m.id === existingBotMsgId ? botMsg : m));
          }
          return [...prev, botMsg];
        });

        if (data.spokenText && (voiceEnabled || liveModeRef.current)) {
          speakText(String(data.spokenText));
        } else {
          setTimeout(() => setEmotion("idle"), 2200);
          if (liveModeRef.current) {
            if (liveResumeTimerRef.current) clearTimeout(liveResumeTimerRef.current);
            liveResumeTimerRef.current = setTimeout(() => {
              startLiveListening();
            }, 450);
          }
        }
      };

      try {
        // Acciones explícitas desde botones de tarjetas siguen yendo a /api/bot/command (ejecución determinística rápida)
        if (explicitAction) {
          const res = await fetch("/api/bot/command", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              message: textToSend,
              action: explicitAction,
              payload: mergedPayload,
              userId: dashboardUserId,
              fileBase64: attachmentToSend?.base64,
              fileMimeType: attachmentToSend?.mimeType,
              fileName: attachmentToSend?.fileName,
              imageBase64: attachmentToSend?.base64,
              imageMimeType: attachmentToSend?.mimeType,
              history: historyPayload,
              locale,
            }),
          });
          const data = await res.json();
          if (data.ok) {
            applyFinalBotData(data);
          } else {
            setEmotion("idle");
            setMessages((prev) => [
              ...prev,
              {
                id: `bot-err-${Date.now()}`,
                sender: "bot",
                text: data.reply || ui.genericError,
                timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
              },
            ]);
          }
        } else {
          // Conversación natural + herramientas vía Agente Gemini con Streaming SSE
          const res = await fetch("/api/agent/chat", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              message: textToSend,
              sessionId: activeSessionId,
              userMessageId: userMsgId,
              payload: mergedPayload,
              userId: dashboardUserId,
              fileBase64: attachmentToSend?.base64,
              fileMimeType: attachmentToSend?.mimeType,
              fileName: attachmentToSend?.fileName,
              history: historyPayload,
              locale,
              voiceMode: liveModeRef.current,
            }),
          });

          if (!res.ok || !res.body) {
            throw new Error("Stream unavailable");
          }

          const streamBotId = `bot-stream-${Date.now()}`;
          let createdStreamMsg = false;
          let accumulatedText = "";
          let accumulatedCards: ActionCard[] = [];
          let receivedDone = false;

          const reader = res.body.getReader();
          const decoder = new TextDecoder();
          let buffer = "";

          while (true) {
            const { value, done } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split("\n");
            buffer = lines.pop() || "";

            for (const rawLine of lines) {
              const line = rawLine.trim();
              if (!line.startsWith("data:")) continue;
              const jsonStr = line.slice(5).trim();
              if (!jsonStr) continue;
              let evt: Record<string, any>;
              try {
                evt = JSON.parse(jsonStr);
              } catch {
                continue;
              }

              if (evt.type === "status" && typeof evt.text === "string") {
                setAgentStatus(evt.text);
                setEmotion("thinking");
              } else if (evt.type === "cards" && Array.isArray(evt.cards)) {
                accumulatedCards = evt.cards;
                if (createdStreamMsg) {
                  setMessages((prev) =>
                    prev.map((m) => (m.id === streamBotId ? { ...m, cards: accumulatedCards } : m))
                  );
                }
              } else if (evt.type === "delta" && typeof evt.text === "string") {
                setAgentStatus(null);
                setEmotion("talking");
                accumulatedText += evt.text;
                if (!createdStreamMsg) {
                  createdStreamMsg = true;
                  setMessages((prev) => [
                    ...prev,
                    {
                      id: streamBotId,
                      sender: "bot",
                      text: accumulatedText,
                      cards: accumulatedCards,
                      timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
                    },
                  ]);
                } else {
                  setMessages((prev) =>
                    prev.map((m) =>
                      m.id === streamBotId
                        ? { ...m, text: accumulatedText, cards: accumulatedCards }
                        : m
                    )
                  );
                }
              } else if (evt.type === "done") {
                receivedDone = true;
                setAgentStatus(null);
                applyFinalBotData(evt, createdStreamMsg ? streamBotId : undefined);
              } else if (evt.type === "error") {
                receivedDone = true;
                setAgentStatus(null);
                setEmotion("idle");
                setMessages((prev) => [
                  ...prev,
                  {
                    id: `bot-err-${Date.now()}`,
                    sender: "bot",
                    text: evt.reply || ui.genericError,
                    timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
                  },
                ]);
              }
            }
          }

          if (!receivedDone && accumulatedText) {
            applyFinalBotData(
              { ok: true, reply: accumulatedText, cards: accumulatedCards, emotion: "talking" },
              createdStreamMsg ? streamBotId : undefined
            );
          }
        }
      } catch {
        setAgentStatus(null);
        setEmotion("idle");
        setMessages((prev) => [
          ...prev,
          {
            id: `bot-err-${Date.now()}`,
            sender: "bot",
            text: ui.connectionError,
            timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
          },
        ]);
      } finally {
        setAgentStatus(null);
        setIsSending(false);
      }
    },
    [activeSessionId, inputValue, pendingAttachment, speakText, voiceEnabled, locale, ui.quickActions, ui.genericError, ui.connectionError, stopVoiceSession, startLiveListening]
  );

  handleSendRef.current = handleSend;

  useEffect(() => {
    if (typeof window !== "undefined") {
      const SpeechRecognition =
        (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;

      if (SpeechRecognition) {
        const recognition = new SpeechRecognition();
        recognition.continuous = true;
        recognition.interimResults = true;
        recognition.maxAlternatives = 1;
        recognition.lang = speechLang;

        recognition.onstart = () => {
          setIsListening(true);
          setEmotion("thinking");
        };

        recognition.onresult = (event: any) => {
          let sessionFinal = "";
          let sessionInterim = "";
          let lastFinalChunk = "";

          for (let i = 0; i < event.results.length; i++) {
            const res = event.results[i];
            const piece = String(res?.[0]?.transcript || "").trim();
            if (!piece) continue;
            if (res.isFinal) {
              if (piece !== lastFinalChunk) {
                sessionFinal = sessionFinal ? `${sessionFinal} ${piece}` : piece;
                lastFinalChunk = piece;
              }
            } else {
              sessionInterim = sessionInterim ? `${sessionInterim} ${piece}` : piece;
            }
          }

          sessionFinalTextRef.current = sessionFinal;
          const combined = [voiceBaseTextRef.current, sessionFinal, sessionInterim]
            .filter(Boolean)
            .join(" ");
          liveVoiceTranscriptRef.current = combined;
          setInputValue(combined);

          if (liveModeRef.current && !isHoldingMicRef.current) {
            if (liveSilenceTimerRef.current) clearTimeout(liveSilenceTimerRef.current);
            if (combined.trim()) {
              // VAD adaptable: respuestas cortas envían rápido (1.15s); ideas largas dan más margen de pausa (1.75s)
              const wordCount = combined.trim().split(/\s+/).length;
              const adaptiveSilenceMs = wordCount <= 4 ? 1150 : 1750;
              liveSilenceTimerRef.current = setTimeout(() => {
                liveSilenceTimerRef.current = null;
                if (!liveModeRef.current || isHoldingMicRef.current || isSendingRef.current) return;
                const finalSpoken = liveVoiceTranscriptRef.current.trim();
                if (!finalSpoken) return;
                userStoppedVoiceRef.current = true;
                voiceActiveRef.current = false;
                try {
                  recognition.stop();
                } catch {}
                setIsListening(false);
                voiceBaseTextRef.current = "";
                sessionFinalTextRef.current = "";
                liveVoiceTranscriptRef.current = "";
                setInputValue("");
                void handleSendRef.current(finalSpoken);
              }, adaptiveSilenceMs);
            }
          }
        };

        recognition.onerror = (event: any) => {
          const err = String(event?.error || "");
          if (err === "not-allowed" || err === "service-not-allowed" || err === "audio-capture") {
            userStoppedVoiceRef.current = true;
            voiceActiveRef.current = false;
            setIsListening(false);
            setEmotion("idle");
          }
        };

        recognition.onend = () => {
          // Consolidar lo ya dictado antes de reiniciar o detener
          if (sessionFinalTextRef.current) {
            voiceBaseTextRef.current = [voiceBaseTextRef.current, sessionFinalTextRef.current]
              .filter(Boolean)
              .join(" ");
            sessionFinalTextRef.current = "";
          }

          if (!userStoppedVoiceRef.current && voiceActiveRef.current) {
            // En Android/iOS el navegador corta tras pausas breves: reanudamos sin perder el texto
            restartTimerRef.current = setTimeout(() => {
              if (!userStoppedVoiceRef.current && voiceActiveRef.current) {
                try {
                  recognition.lang = speechLang;
                  recognition.start();
                } catch {
                  userStoppedVoiceRef.current = true;
                  voiceActiveRef.current = false;
                  setIsListening(false);
                  setEmotion("idle");
                }
              }
            }, 120);
          } else {
            setIsListening(false);
            setEmotion("idle");
          }
        };

        recognitionRef.current = recognition;
      } else {
        setRecognitionSupported(false);
      }
    }

    return () => {
      userStoppedVoiceRef.current = true;
      voiceActiveRef.current = false;
      isHoldingMicRef.current = false;
      if (restartTimerRef.current) clearTimeout(restartTimerRef.current);
      if (releaseSendTimerRef.current) clearTimeout(releaseSendTimerRef.current);
      if (liveSilenceTimerRef.current) clearTimeout(liveSilenceTimerRef.current);
      if (liveResumeTimerRef.current) clearTimeout(liveResumeTimerRef.current);
      if (holdHintTimerRef.current) clearTimeout(holdHintTimerRef.current);
      try {
        recognitionRef.current?.stop();
      } catch {}
    };
  }, [speechLang]);

  useEffect(() => {
    const saved = loadSavedSessions();
    setSessions(saved);

    let savedActiveId = "";
    try {
      savedActiveId = window.localStorage.getItem(ACTIVE_SESSION_STORAGE_KEY) || "";
    } catch {}

    const activeMatch = saved.find((s) => s.id === savedActiveId && s.messages.length > 1);
    if (activeMatch) {
      setActiveSessionId(activeMatch.id);
      setMessages(activeMatch.messages);
    } else {
      const newId = `session-${Date.now()}`;
      setActiveSessionId(newId);
      try {
        window.localStorage.setItem(ACTIVE_SESSION_STORAGE_KEY, newId);
      } catch {}
      const now = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
      setMessages([
        {
          id: "welcome-msg",
          sender: "bot",
          text: ui.welcomeMessage,
          quickActions: ui.quickActions,
          timestamp: now,
        },
      ]);
    }
    sessionsHydratedRef.current = true;

    // Sincronizar historial persistente desde SQLite (multi-dispositivo)
    fetch("/api/agent/sessions")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!data?.ok || !Array.isArray(data.sessions) || data.sessions.length === 0) return;
        const remote: BotSession[] = data.sessions
          .filter((s: any) => s && typeof s.id === "string" && Array.isArray(s.messages) && s.messages.length > 0)
          .map((s: any) => ({
            id: s.id,
            title: s.title || ui.newConversationBtn,
            createdAt: Number(s.createdAt || Date.now()),
            updatedAt: Number(s.updatedAt || Date.now()),
            messages: s.messages,
          }));
        if (remote.length === 0) return;
        setSessions((prev) => {
          const mergedMap = new Map<string, BotSession>();
          for (const s of prev) mergedMap.set(s.id, s);
          for (const s of remote) {
            const existing = mergedMap.get(s.id);
            if (!existing || s.updatedAt >= existing.updatedAt) {
              mergedMap.set(s.id, s);
            }
          }
          const merged = Array.from(mergedMap.values())
            .sort((a, b) => b.updatedAt - a.updatedAt)
            .slice(0, MAX_SAVED_SESSIONS);
          persistSavedSessions(merged);
          return merged;
        });
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!sessionsHydratedRef.current) return;
    setMessages((prev) => {
      if (prev.length === 1 && prev[0]?.id?.startsWith("welcome")) {
        return [
          {
            ...prev[0],
            text: ui.welcomeMessage,
            quickActions: ui.quickActions,
          },
        ];
      }
      return prev;
    });
  }, [ui.welcomeMessage, ui.quickActions]);

  useEffect(() => {
    if (!sessionsHydratedRef.current || !activeSessionId) return;
    try {
      window.localStorage.setItem(ACTIVE_SESSION_STORAGE_KEY, activeSessionId);
    } catch {}

    const hasUserTurn = messages.some((m) => m.sender === "user");
    if (!hasUserTurn || messages.length <= 1) return;

    const nowTs = Date.now();
    setSessions((prev) => {
      const existing = prev.find((s) => s.id === activeSessionId);
      const updatedSession: BotSession = {
        id: activeSessionId,
        title: deriveSessionTitle(messages, ui.newConversationBtn),
        createdAt: existing?.createdAt || nowTs,
        updatedAt: nowTs,
        messages,
      };
      const next = [updatedSession, ...prev.filter((s) => s.id !== activeSessionId)].slice(
        0,
        MAX_SAVED_SESSIONS
      );
      persistSavedSessions(next);
      return next;
    });
  }, [messages, activeSessionId, ui.newConversationBtn]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, isSending]);

  const getCarouselSingleSetWidth = useCallback(() => {
    const track = carouselTrackRef.current;
    if (!track || track.children.length < 12) return 0;
    const first = track.children[0] as HTMLElement;
    const secondSetStart = track.children[6] as HTMLElement;
    return secondSetStart.offsetLeft - first.offsetLeft;
  }, []);

  const normalizeCarouselLoop = useCallback(() => {
    const el = carouselScrollRef.current;
    if (!el) return;
    const stepWidth = getCarouselSingleSetWidth();
    if (stepWidth <= 0) return;
    if (el.scrollLeft >= stepWidth * 2) {
      el.scrollLeft -= stepWidth;
    } else if (el.scrollLeft <= 2) {
      el.scrollLeft += stepWidth;
    }
  }, [getCarouselSingleSetWidth]);

  useEffect(() => {
    if (messages.length > 1 || isSending) return;
    const el = carouselScrollRef.current;
    if (!el) return;

    const initWidth = getCarouselSingleSetWidth();
    if (initWidth > 0 && el.scrollLeft < 4) {
      el.scrollLeft = initWidth;
    }

    let rafId = 0;
    let carry = 0;

    const tick = () => {
      const container = carouselScrollRef.current;
      if (container) {
        const stepWidth = getCarouselSingleSetWidth();
        if (stepWidth > 0) {
          if (container.scrollLeft >= stepWidth * 2) {
            container.scrollLeft -= stepWidth;
          } else if (container.scrollLeft <= 2) {
            container.scrollLeft += stepWidth;
          }

          if (
            !carouselTouchRef.current &&
            !carouselDragRef.current.active &&
            !carouselHoverRef.current &&
            Date.now() > carouselPausedUntilRef.current
          ) {
            carry += 0.6;
            const px = Math.trunc(carry);
            if (px >= 1) {
              container.scrollLeft += px;
              carry -= px;
            }
          }
        }
      }
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [messages.length, isSending, getCarouselSingleSetWidth]);

  const showShortHoldHint = useCallback(() => {
    setHoldHint(ui.holdHintShort);
    if (holdHintTimerRef.current) clearTimeout(holdHintTimerRef.current);
    holdHintTimerRef.current = setTimeout(() => {
      setHoldHint(null);
    }, 2600);
  }, [ui.holdHintShort]);

  const handleMicPressStart = useCallback(() => {
    if (!recognitionRef.current || isSending || isHoldingMicRef.current) return;
    unlockMobileAudio();
    stopAllSpeech();
    if (releaseSendTimerRef.current) {
      clearTimeout(releaseSendTimerRef.current);
      releaseSendTimerRef.current = null;
    }
    if (holdHintTimerRef.current) {
      clearTimeout(holdHintTimerRef.current);
      holdHintTimerRef.current = null;
    }
    setHoldHint(null);

    pressStartedAtRef.current = Date.now();
    isHoldingMicRef.current = true;
    setIsHoldingMic(true);
    userStoppedVoiceRef.current = false;
    voiceActiveRef.current = true;

    const existingDraft = inputValue.trim();
    voiceBaseTextRef.current = existingDraft;
    sessionFinalTextRef.current = "";
    liveVoiceTranscriptRef.current = existingDraft;

    try {
      recognitionRef.current.lang = speechLang;
      recognitionRef.current.start();
    } catch {
      stopVoiceSession();
    }
  }, [inputValue, isSending, speechLang, stopVoiceSession]);

  const handleMicPressEnd = useCallback(() => {
    if (!isHoldingMicRef.current) return;
    isHoldingMicRef.current = false;
    setIsHoldingMic(false);

    const heldMs = Date.now() - pressStartedAtRef.current;
    userStoppedVoiceRef.current = true;
    voiceActiveRef.current = false;

    if (restartTimerRef.current) {
      clearTimeout(restartTimerRef.current);
      restartTimerRef.current = null;
    }
    try {
      recognitionRef.current?.stop();
    } catch {}
    setIsListening(false);
    setEmotion("idle");

    if (releaseSendTimerRef.current) clearTimeout(releaseSendTimerRef.current);
    releaseSendTimerRef.current = setTimeout(() => {
      releaseSendTimerRef.current = null;
      const finalSpoken = liveVoiceTranscriptRef.current.trim();
      if (finalSpoken) {
        voiceBaseTextRef.current = "";
        sessionFinalTextRef.current = "";
        liveVoiceTranscriptRef.current = "";
        setInputValue("");
        void handleSendRef.current(finalSpoken);
      } else if (heldMs < 400) {
        showShortHoldHint();
      }
    }, 380);
  }, [showShortHoldHint]);

  useEffect(() => {
    if (!isHoldingMic || typeof window === "undefined") return;
    const onGlobalRelease = () => {
      handleMicPressEnd();
    };
    window.addEventListener("pointerup", onGlobalRelease);
    window.addEventListener("pointercancel", onGlobalRelease);
    return () => {
      window.removeEventListener("pointerup", onGlobalRelease);
      window.removeEventListener("pointercancel", onGlobalRelease);
    };
  }, [isHoldingMic, handleMicPressEnd]);

  const handleAttachmentPicked = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setFileError(null);
    if (!file.type.startsWith("image/") && file.size > 10 * 1024 * 1024) {
      setFileError(ui.fileTooLargeError);
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }
    try {
      const processed = await readFileAsBase64(file);
      setPendingAttachment(processed);
    } catch {
      // ignore invalid file
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handleToggleCampaign = (campaignId: string, campaignName: string, currentStatus: string) => {
    const newStatus = currentStatus === "active" ? "paused" : "active";
    handleSend(
      ui.campaignToggleLabel(newStatus === "active", campaignName),
      "toggle_campaign",
      { campaignId, campaignName, status: newStatus },
      null
    );
  };

  const startNewSession = useCallback(
    (welcomeText?: string) => {
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
      if (currentAudioRef.current) {
        currentAudioRef.current.pause();
        currentAudioRef.current = null;
      }
      liveModeRef.current = false;
      setLiveMode(false);
      isSpeakingRef.current = false;
      setIsBotSpeaking(false);
      stopVoiceSession();
      setPendingAttachment(null);
      setFileError(null);
      setInputValue("");
      setIsSessionsMenuOpen(false);
      const nextId = `session-${Date.now()}`;
      setActiveSessionId(nextId);
      try {
        window.localStorage.setItem(ACTIVE_SESSION_STORAGE_KEY, nextId);
      } catch {}
      const now = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
      setMessages([
        {
          id: `welcome-${Date.now()}`,
          sender: "bot",
          text: welcomeText || ui.welcomeMessage,
          quickActions: ui.quickActions,
          timestamp: now,
        },
      ]);
    },
    [stopVoiceSession, ui.welcomeMessage, ui.quickActions]
  );

  const handleSelectSession = useCallback((session: BotSession) => {
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    liveModeRef.current = false;
    setLiveMode(false);
    isSpeakingRef.current = false;
    setIsBotSpeaking(false);
    stopVoiceSession();
    setPendingAttachment(null);
    setFileError(null);
    setInputValue("");
    setActiveSessionId(session.id);
    try {
      window.localStorage.setItem(ACTIVE_SESSION_STORAGE_KEY, session.id);
    } catch {}
    setMessages(session.messages);
    setIsSessionsMenuOpen(false);
  }, [stopVoiceSession]);

  const handleDeleteSession = useCallback(
    (sessionId: string, e: React.MouseEvent) => {
      e.stopPropagation();
      fetch(`/api/agent/sessions?id=${encodeURIComponent(sessionId)}`, {
        method: "DELETE",
      }).catch(() => {});
      setSessions((prev) => {
        const next = prev.filter((s) => s.id !== sessionId);
        persistSavedSessions(next);
        return next;
      });
      if (sessionId === activeSessionId) {
        startNewSession(ui.resetMessage);
      }
    },
    [activeSessionId, startNewSession, ui.resetMessage]
  );

  const updateApprovalCardStatus = useCallback(
    (messageId: string, cardIdx: number, nextStatus: "approved" | "scheduled" | "discarded") => {
      setMessages((prev) =>
        prev.map((msg) => {
          if (msg.id !== messageId || !msg.cards) return msg;
          return {
            ...msg,
            cards: msg.cards.map((c, idx) =>
              idx === cardIdx ? { ...c, data: { ...c.data, approvalStatus: nextStatus } } : c
            ),
          };
        })
      );
    },
    []
  );

  const handleClearChat = () => {
    startNewSession(ui.resetMessage);
  };

  const renderPushToTalkDock = (variant: "hero" | "chat") => {
    const isHero = variant === "hero";
    const micActive = isHoldingMic || (isListening && !liveMode);
    const active = isHoldingMic || isListening;
    const statusText = !recognitionSupported
      ? ui.micUnsupportedTitle
      : isBotSpeaking
        ? ui.liveModeSpeakingLabel
        : liveMode && isListening
          ? ui.liveModeListeningLabel
          : micActive
            ? ui.releaseToSendLabel
            : holdHint || ui.holdToTalkLabel;

    const circleSizeClass = isHero
      ? "w-[74px] h-[74px] sm:w-20 sm:h-20"
      : "w-14 h-14 sm:w-16 sm:h-16";
    const iconSizeClass = isHero ? "w-8 h-8" : "w-6 h-6 sm:w-7 sm:h-7";
    const idleButtonStyle = isLight
      ? {
          background: "#ffffff",
          border: "1.5px solid rgba(0,153,255,0.35)",
          boxShadow: isHero
            ? "0 8px 24px rgba(0,153,255,0.16), 0 2px 6px rgba(15,23,42,0.06)"
            : "0 6px 18px rgba(0,153,255,0.14), 0 2px 5px rgba(15,23,42,0.05)",
        }
      : {
          background: "#000000",
          border: "1.5px solid rgba(0,153,255,0.38)",
          boxShadow: isHero
            ? "0 0 20px rgba(0,153,255,0.18), inset 0 1px 1px rgba(255,255,255,0.06)"
            : "0 0 16px rgba(0,153,255,0.15), inset 0 1px 1px rgba(255,255,255,0.06)",
        };

    return (
      <div
        className={`px-4 flex flex-col items-center justify-center shrink-0 ${
          isHero
            ? "pt-2 pb-3.5"
            : `py-2.5 border-t ${isLight ? "border-slate-200" : "border-[#0099ff]/12"}`
        }`}
        style={{
          background: isLight
            ? isHero
              ? "linear-gradient(180deg, rgba(255,255,255,0) 0%, #ffffff 35%)"
              : "linear-gradient(180deg, #f8fafc 0%, #ffffff 100%)"
            : isHero
              ? "linear-gradient(180deg, rgba(0,0,0,0) 0%, #000000 35%)"
              : "linear-gradient(180deg, rgba(0,153,255,0.04) 0%, #000000 100%)",
        }}
      >
        {active && inputValue.trim() && (
          <div
            className={`${
              isHero ? "mb-3" : "mb-2"
            } max-w-xs sm:max-w-md px-3.5 py-1.5 rounded-full border text-[13px] text-center truncate ${
              isLight
                ? "bg-[#f0f9ff] border-[#0099ff]/35 text-slate-800"
                : "bg-[#0099ff]/15 border-[#0099ff]/40 text-white"
            }`}
          >
            “{inputValue.trim()}”
          </div>
        )}
        <div className="relative flex items-center justify-center gap-5">
          {/* Botón 1: Mantener presionado para enviar voz */}
          <div className="relative flex items-center justify-center">
            {micActive && (
              <span className="absolute inset-0 rounded-full bg-red-500/40 animate-ping pointer-events-none" />
            )}
            {recognitionSupported ? (
              <button
                type="button"
                disabled={isSending || liveMode}
                onPointerDown={(e) => {
                  e.preventDefault();
                  handleMicPressStart();
                }}
                onPointerUp={handleMicPressEnd}
                onContextMenu={(e) => e.preventDefault()}
                aria-label={micActive ? ui.releaseToSendLabel : ui.holdToTalkLabel}
                title={micActive ? ui.releaseToSendLabel : ui.holdToTalkLabel}
                className={`relative z-10 flex items-center justify-center rounded-full transition-all duration-150 select-none touch-none cursor-pointer disabled:opacity-40 ${circleSizeClass} ${
                  micActive
                    ? "scale-110 bg-red-500 text-white shadow-[0_0_32px_rgba(239,68,68,0.6)]"
                    : "text-[#0099ff] hover:scale-105 active:scale-95"
                }`}
                style={!micActive ? idleButtonStyle : {}}
              >
                <Mic className={iconSizeClass} />
              </button>
            ) : (
              <div
                className={`flex items-center justify-center rounded-full bg-white/5 text-slate-500 border border-white/10 ${circleSizeClass}`}
                title={ui.micUnsupportedTitle}
              >
                <MicOff className={isHero ? "w-7 h-7" : "w-6 h-6"} />
              </div>
            )}
          </div>

          {/* Botón 2: Hablar en vivo (mismo tamaño y estilo, ícono AudioLines) */}
          {recognitionSupported && (
            <div className="relative flex items-center justify-center">
              {liveMode && (
                <span className="absolute inset-0 rounded-full bg-emerald-400/40 animate-ping pointer-events-none" />
              )}
              <button
                type="button"
                disabled={isHoldingMic}
                onClick={toggleLiveMode}
                title={liveMode ? ui.liveModeOnTitle : ui.liveModeOffTitle}
                aria-label={liveMode ? ui.liveModeOnTitle : ui.liveModeOffTitle}
                className={`relative z-10 flex items-center justify-center rounded-full transition-all duration-150 select-none touch-none cursor-pointer disabled:opacity-40 ${circleSizeClass} ${
                  liveMode
                    ? "scale-110 text-white shadow-[0_0_32px_rgba(16,185,129,0.6)]"
                    : "text-[#0099ff] hover:scale-105 active:scale-95"
                }`}
                style={
                  liveMode
                    ? {
                        background: "linear-gradient(135deg, #10b981 0%, #059669 100%)",
                        boxShadow:
                          "0 0 30px rgba(16,185,129,0.58), inset 0 1px 1px rgba(255,255,255,0.3)",
                      }
                    : idleButtonStyle
                }
              >
                <AudioLines className={`${iconSizeClass} ${liveMode ? "animate-pulse" : ""}`} />
              </button>
            </div>
          )}
        </div>
        <span
          className={`${isHero ? "mt-2.5 text-[13px] px-3" : "mt-1.5 text-[13px]"} font-medium text-center transition-colors ${
            liveMode
              ? "text-emerald-300 animate-pulse"
              : micActive
                ? "text-rose-300 animate-pulse"
                : holdHint
                  ? "text-[#70c4ff]"
                  : "text-slate-400"
          }`}
        >
          {statusText}
        </span>
      </div>
    );
  };

  return (
    <div
      className={`fixed inset-0 flex flex-col w-full overflow-hidden font-sans transition-colors duration-200 ${
        isLight ? "text-slate-900" : "text-slate-100"
      }`}
      style={{ background: isLight ? "#ffffff" : "#000000" }}
    >
      {/* Top Header */}
      <header
        className={`relative flex items-center justify-between px-4 py-3 shrink-0 border-b backdrop-blur z-30 transition-colors duration-200 ${
          isLight ? "border-slate-200" : "border-[#0099ff]/15"
        }`}
        style={{ background: isLight ? "rgba(255,255,255,0.92)" : "rgba(0,0,0,0.88)" }}
      >
        {/* Botón de sesiones */}
        <button
          type="button"
          onClick={() => setIsSessionsMenuOpen((prev) => !prev)}
          className={`flex h-9 w-9 items-center justify-center rounded-xl border transition-colors cursor-pointer ${
            isLight
              ? isSessionsMenuOpen
                ? "bg-slate-200 border-slate-300 text-slate-900"
                : "bg-slate-100 border-slate-200 text-slate-600 hover:bg-slate-200 hover:text-slate-900"
              : isSessionsMenuOpen
                ? "bg-white/15 border-white/25 text-white"
                : "bg-white/5 border-white/10 text-slate-300 hover:bg-white/10 hover:text-white"
          }`}
          aria-expanded={isSessionsMenuOpen}
          aria-label={ui.sessionsPanelTitle}
          title={ui.sessionsPanelTitle}
        >
          {isSessionsMenuOpen ? (
            <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
            >
              <path
                fillRule="evenodd"
                clipRule="evenodd"
                d="M6.21967 7.28131C5.92678 6.98841 5.92678 6.51354 6.21967 6.22065C6.51256 5.92775 6.98744 5.92775 7.28033 6.22065L11.999 10.9393L16.7176 6.22078C17.0105 5.92789 17.4854 5.92788 17.7782 6.22078C18.0711 6.51367 18.0711 6.98855 17.7782 7.28144L13.0597 12L17.7782 16.7186C18.0711 17.0115 18.0711 17.4863 17.7782 17.7792C17.4854 18.0721 17.0105 18.0721 16.7176 17.7792L11.999 13.0607L7.28033 17.7794C6.98744 18.0722 6.51256 18.0722 6.21967 17.7794C5.92678 17.4865 5.92678 17.0116 6.21967 16.7187L10.9384 12L6.21967 7.28131Z"
                fill="currentColor"
              />
            </svg>
          ) : (
            <svg
              width="16"
              height="12"
              viewBox="0 0 16 12"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
            >
              <path
                fillRule="evenodd"
                clipRule="evenodd"
                d="M0.583252 1C0.583252 0.585788 0.919038 0.25 1.33325 0.25H14.6666C15.0808 0.25 15.4166 0.585786 15.4166 1C15.4166 1.41421 15.0808 1.75 14.6666 1.75L1.33325 1.75C0.919038 1.75 0.583252 1.41422 0.583252 1ZM0.583252 11C0.583252 10.5858 0.919038 10.25 1.33325 10.25L14.6666 10.25C15.0808 10.25 15.4166 10.5858 15.4166 11C15.4166 11.4142 15.0808 11.75 14.6666 11.75L1.33325 11.75C0.919038 11.75 0.583252 11.4142 0.583252 11ZM1.33325 5.25C0.919038 5.25 0.583252 5.58579 0.583252 6C0.583252 6.41421 0.919038 6.75 1.33325 6.75L7.99992 6.75C8.41413 6.75 8.74992 6.41421 8.74992 6C8.74992 5.58579 8.41413 5.25 7.99992 5.25L1.33325 5.25Z"
                fill="currentColor"
              />
            </svg>
          )}
        </button>

        {/* Actions Header */}
        <div className="relative flex items-center gap-2">
          <button
            type="button"
            onClick={toggleBotTheme}
            className={`flex items-center justify-center w-9 h-9 rounded-xl transition border cursor-pointer ${
              isLight
                ? "bg-slate-100 text-amber-500 hover:bg-slate-200 border-slate-200"
                : "bg-white/5 text-slate-300 hover:text-white hover:bg-white/10 border-white/8"
            }`}
            title={isLight ? "Cambiar a modo oscuro" : "Cambiar a modo claro"}
            aria-label={isLight ? "Cambiar a modo oscuro" : "Cambiar a modo claro"}
          >
            {isLight ? <Moon className="w-4 h-4 text-slate-700" /> : <Sun className="w-4 h-4 text-amber-300" />}
          </button>
          <button
            type="button"
            onClick={() => setIsVoiceMenuOpen((prev) => !prev)}
            className={`flex items-center justify-center w-9 h-9 rounded-xl transition border cursor-pointer ${
              isVoiceMenuOpen
                ? "bg-[#0099ff]/20 text-[#0099ff] border-[#0099ff]/50"
                : isLight
                  ? "bg-slate-100 text-slate-600 hover:text-slate-900 hover:bg-slate-200 border-slate-200"
                  : "bg-white/5 text-slate-400 hover:text-white hover:bg-white/10 border-white/8"
            }`}
            title={ui.voicePickerTitle}
            aria-label={ui.voicePickerTitle}
          >
            <SlidersHorizontal className="w-4 h-4" />
          </button>
          <button
            onClick={() => {
              const next = !voiceEnabled;
              if (next) {
                unlockMobileAudio();
              } else {
                stopAllSpeech();
              }
              setVoiceEnabled(next);
            }}
            className={`flex items-center justify-center w-9 h-9 rounded-xl transition border cursor-pointer ${
              voiceEnabled
                ? "bg-[#0099ff] text-white shadow-lg shadow-[#0099ff]/20 border-[#0099ff]/50"
                : isLight
                  ? "bg-slate-100 text-slate-600 hover:text-slate-900 hover:bg-slate-200 border-slate-200"
                  : "bg-white/5 text-slate-400 hover:text-white hover:bg-white/10 border-white/8"
            }`}
            title={voiceEnabled ? ui.voiceDisableTitle : ui.voiceEnableTitle}
          >
            {voiceEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
          </button>
          <button
            onClick={handleClearChat}
            className={`flex items-center justify-center w-9 h-9 rounded-xl transition border cursor-pointer ${
              isLight
                ? "bg-slate-100 text-slate-600 hover:text-slate-900 hover:bg-slate-200 border-slate-200"
                : "bg-white/5 text-slate-400 hover:text-white hover:bg-white/10 border-white/8"
            }`}
            title={ui.resetChatTitle}
          >
            <RotateCcw className="w-4 h-4" />
          </button>

          {/* Avatar del usuario logado */}
          {loggedUser && (() => {
            const initials = loggedUser.name
              .split(/\s+/)
              .slice(0, 2)
              .map((w) => w[0]?.toUpperCase() || "")
              .join("") || "U";
            const rawAvatar = loggedUser.avatarUrl;
            const resolvedAvatar =
              rawAvatar && rawAvatar.startsWith("http") && rawAvatar.includes("licdn.com")
                ? `/api/proxy-image?url=${encodeURIComponent(rawAvatar)}`
                : rawAvatar;

            return (
              <button
                type="button"
                onClick={() => {
                  setIsVoiceMenuOpen(false);
                  setIsAccountMenuOpen((prev) => !prev);
                }}
                className={`relative flex items-center justify-center w-9 h-9 rounded-full overflow-hidden border transition cursor-pointer shrink-0 ${
                  isAccountMenuOpen
                    ? "border-[#0099ff] ring-2 ring-[#0099ff]/40"
                    : "border-[#0099ff]/45 hover:border-[#0099ff]"
                }`}
                title={`${loggedUser.name}${loggedUser.email ? ` (${loggedUser.email})` : ""}`}
                aria-label={loggedUser.name}
              >
                {resolvedAvatar && !userAvatarFailed ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={resolvedAvatar}
                    alt={loggedUser.name}
                    onError={() => setUserAvatarFailed(true)}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <span className="w-full h-full flex items-center justify-center bg-[#0099ff]/25 text-white text-[13px] font-bold">
                    {initials}
                  </span>
                )}
                <span className="absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full bg-emerald-400 border-2 border-black" />
              </button>
            );
          })()}

          {isAccountMenuOpen && loggedUser && (
            <>
              <div
                className="fixed inset-0 z-30"
                onClick={() => setIsAccountMenuOpen(false)}
              />
              <div
                className="absolute right-0 top-11 z-40 w-64 rounded-2xl border border-[#0099ff]/25 p-3 shadow-2xl space-y-2.5"
                style={{ background: "rgba(10, 14, 22, 0.97)", backdropFilter: "blur(16px)" }}
              >
                <div className="flex items-center gap-2.5 pb-2 border-b border-white/10">
                  <div className="w-10 h-10 rounded-full overflow-hidden border border-[#0099ff]/40 shrink-0 flex items-center justify-center bg-[#0099ff]/20 text-white text-[13px] font-bold">
                    {loggedUser.avatarUrl && !userAvatarFailed ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img
                        src={
                          loggedUser.avatarUrl.startsWith("http") && loggedUser.avatarUrl.includes("licdn.com")
                            ? `/api/proxy-image?url=${encodeURIComponent(loggedUser.avatarUrl)}`
                            : loggedUser.avatarUrl
                        }
                        alt={loggedUser.name}
                        onError={() => setUserAvatarFailed(true)}
                        className="w-full h-full object-cover"
                      />
                    ) : (
                      loggedUser.name.slice(0, 2).toUpperCase()
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-[13px] font-semibold text-white truncate">{loggedUser.name}</p>
                    {loggedUser.email && (
                      <p className="text-[13px] text-slate-400 truncate">{loggedUser.email}</p>
                    )}
                    {loggedUser.companyName && loggedUser.companyName !== loggedUser.name && (
                      <p className="text-xs text-[#70c4ff] truncate">{loggedUser.companyName}</p>
                    )}
                  </div>
                </div>
                <div className="flex flex-col gap-1">
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await fetch("/api/auth/logout", { method: "POST" });
                      } catch {}
                      window.location.href = `/${locale}/signin`;
                    }}
                    className="w-full text-left px-2.5 py-2 rounded-xl text-[13px] font-medium text-rose-300 hover:bg-rose-500/15 transition cursor-pointer"
                  >
                    {locale === "en" ? "Sign out" : locale === "pt-BR" ? "Sair da conta" : "Cerrar sesión"}
                  </button>
                </div>
              </div>
            </>
          )}

          {isVoiceMenuOpen && (
            <>
              <div
                className="fixed inset-0 z-30"
                onClick={() => setIsVoiceMenuOpen(false)}
              />
              <div
                className="absolute right-0 top-11 z-40 w-72 max-h-80 overflow-y-auto rounded-2xl border border-[#0099ff]/25 p-2 shadow-2xl"
                style={{ background: "rgba(10, 14, 22, 0.97)", backdropFilter: "blur(16px)" }}
              >
                <div className="px-2.5 py-1.5 text-[13px] font-semibold uppercase tracking-wider text-[#70c4ff] border-b border-white/10 mb-1">
                  {ui.voicePickerTitle}
                </div>
                <button
                  type="button"
                  onClick={() => previewAndSelectVoice("")}
                  className={`w-full text-left px-2.5 py-2 rounded-xl text-[13px] flex items-center justify-between transition cursor-pointer ${
                    !selectedVoiceUri
                      ? "bg-[#0099ff]/20 text-white border border-[#0099ff]/40"
                      : "text-slate-300 hover:bg-white/8"
                  }`}
                >
                  <span className="truncate font-medium">{ui.voiceAutoOption}</span>
                  {!selectedVoiceUri && <Check className="w-3.5 h-3.5 text-[#0099ff] shrink-0" />}
                </button>
                {neuralVoiceOptions.length === 0 ? (
                  <p className="px-2.5 py-3 text-[13px] text-slate-400">{ui.noVoicesFound}</p>
                ) : (
                  <div className="mt-1 space-y-0.5">
                    {neuralVoiceOptions.map((voice) => {
                      const isSelected = selectedVoiceUri === voice.id;
                      return (
                        <button
                          key={voice.id}
                          type="button"
                          onClick={() => previewAndSelectVoice(voice.id)}
                          className={`w-full text-left px-2.5 py-2 rounded-xl text-[13px] flex items-center justify-between gap-2 transition cursor-pointer ${
                            isSelected
                              ? "bg-[#0099ff]/20 text-white border border-[#0099ff]/40"
                              : "text-slate-300 hover:bg-white/8"
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <p className="truncate font-medium">{voice.label}</p>
                            <p className="text-xs text-slate-400">
                              {voice.region} · {voice.gender === "male" ? "♂" : "♀"} · Neural
                            </p>
                          </div>
                          {isSelected && <Check className="w-3.5 h-3.5 text-[#0099ff] shrink-0" />}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      </header>

      {/* Sidebar Drawer estilo Gemini (slide suave de izquierda a derecha) */}
      <div
        className={`fixed inset-0 z-40 bg-black/65 backdrop-blur-[2px] transition-opacity duration-300 ${
          isSessionsMenuOpen ? "opacity-100 pointer-events-auto" : "opacity-0 pointer-events-none"
        }`}
        onClick={() => setIsSessionsMenuOpen(false)}
        aria-hidden={!isSessionsMenuOpen}
      />
      <aside
        className={`fixed inset-y-0 left-0 z-50 w-[82vw] max-w-[300px] h-full flex flex-col border-r shadow-2xl transform transition-transform duration-300 ease-out will-change-transform ${
          isLight ? "border-slate-200" : "border-white/10"
        } ${isSessionsMenuOpen ? "translate-x-0" : "-translate-x-full"}`}
        style={{ background: isLight ? "#f8fafc" : "#0b0f17" }}
        aria-hidden={!isSessionsMenuOpen}
      >
        {/* Top bar del sidebar */}
        <div className="flex items-center justify-between px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-3 shrink-0">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={isLight ? "/images/logo/inhubflow-logo-dark.png" : "/images/logo/inhubflow-logo-light.png"}
            alt="InhubFlow"
            className="h-8 w-auto max-w-[180px] object-contain select-none"
          />
          <button
            type="button"
            onClick={() => setIsSessionsMenuOpen(false)}
            className={`flex h-8 w-8 items-center justify-center rounded-full transition cursor-pointer ${
              isLight
                ? "text-slate-500 hover:text-slate-900 hover:bg-slate-200/70"
                : "text-slate-400 hover:text-white hover:bg-white/10"
            }`}
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Botón pill "Nueva conversación" estilo Gemini */}
        <div className="px-3 pb-4 shrink-0">
          <button
            type="button"
            onClick={() => startNewSession()}
            className={`inline-flex items-center gap-2.5 px-4 py-2.5 rounded-full text-[13px] font-medium border transition cursor-pointer ${
              isLight
                ? "text-slate-800 bg-white hover:bg-slate-100 border-slate-200 shadow-xs"
                : "text-white bg-white/8 hover:bg-white/14 border-white/10"
            }`}
          >
            <Plus className="w-4 h-4 text-[#0099ff]" />
            <span>{ui.newConversationBtn}</span>
          </button>
        </div>

        {/* Etiqueta "Recientes" */}
        <div className={`px-4 pb-2 text-[13px] font-medium uppercase tracking-wider shrink-0 ${isLight ? "text-slate-500" : "text-slate-400"}`}>
          {ui.sessionsPanelTitle}
        </div>

        {/* Lista limpia estilo Gemini */}
        <div className="flex-1 overflow-y-auto px-2 pb-4 space-y-0.5">
          {sessions.length === 0 ? (
            <p className="text-[13px] text-slate-500 text-center py-8 px-4">{ui.noSessionsText}</p>
          ) : (
            sessions.map((s) => {
              const isActive = s.id === activeSessionId;
              const userTurns = s.messages.filter((m) => !m.id.startsWith("welcome")).length;
              const dateLabel = new Date(s.updatedAt).toLocaleString([], {
                day: "2-digit",
                month: "short",
              });
              return (
                <div
                  key={s.id}
                  role="button"
                  tabIndex={isSessionsMenuOpen ? 0 : -1}
                  onClick={() => handleSelectSession(s)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      handleSelectSession(s);
                    }
                  }}
                  className={`group flex items-center justify-between gap-2 px-3 py-2.5 rounded-full transition cursor-pointer ${
                    isLight
                      ? isActive
                        ? "bg-[#0099ff]/12 text-[#0070cc] font-medium"
                        : "text-slate-700 hover:bg-slate-200/60 hover:text-slate-900"
                      : isActive
                        ? "bg-[#0099ff]/18 text-white"
                        : "text-slate-300 hover:bg-white/7 hover:text-white"
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0 flex-1">
                    <MessageSquare
                      className={`w-3.5 h-3.5 shrink-0 ${
                        isActive ? "text-[#0099ff]" : "text-slate-400 group-hover:text-slate-500"
                      }`}
                    />
                    <div className="min-w-0 flex-1">
                      <p className="text-[13px] truncate leading-snug">{s.title}</p>
                      <p className="text-xs text-slate-500 truncate">
                        {dateLabel} · {ui.messagesCountLabel(userTurns)}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    tabIndex={isSessionsMenuOpen ? 0 : -1}
                    onClick={(e) => handleDeleteSession(s.id, e)}
                    className="p-1.5 rounded-full text-slate-400 hover:text-rose-500 hover:bg-rose-500/10 transition shrink-0 cursor-pointer opacity-75 sm:opacity-0 sm:group-hover:opacity-100"
                    title={ui.deleteSessionTitle}
                    aria-label={ui.deleteSessionTitle}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })
          )}
        </div>

        {/* Footer del sidebar con la cuenta logada */}
        {loggedUser && (
          <div className={`px-3 pt-2 pb-[max(1rem,env(safe-area-inset-bottom))] border-t shrink-0 ${isLight ? "border-slate-200" : "border-white/8"}`}>
            <div className={`flex items-center gap-2.5 px-3 py-1.5 text-[13px] ${isLight ? "text-slate-600" : "text-slate-400"}`}>
              <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0" />
              <span className="truncate">{loggedUser.email || loggedUser.name}</span>
            </div>
          </div>
        )}
      </aside>

      {/* ── IMMERSIVE LIVE VOICE MODE (Bot estático + ondas de audio detrás; chat visible solo al finalizar) ── */}
      {liveMode && (
        <div className="flex-1 flex flex-col items-center justify-between px-6 pt-8 pb-[max(2rem,env(safe-area-inset-bottom))] min-h-0 overflow-hidden select-none">
          <div className="flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-emerald-500/12 border border-emerald-400/35 text-emerald-300 text-[13px] font-medium">
            <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
            <span>
              {locale === "en"
                ? "Live conversation"
                : locale === "pt-BR"
                  ? "Conversa ao vivo"
                  : "Conversación en vivo"}
            </span>
          </div>

          {/* Bot fijo en el centro con ondas de audio emanando justo detrás */}
          <div className="relative flex flex-col items-center justify-center my-auto">
            <div className="relative flex items-center justify-center w-64 h-64 sm:w-72 sm:h-72">
              {/* Halo base detrás del bot */}
              <div
                className="absolute inset-8 rounded-full blur-3xl pointer-events-none transition-all duration-500"
                style={{
                  background: isBotSpeaking
                    ? "radial-gradient(circle, rgba(0,170,255,0.72) 0%, rgba(0,112,204,0.34) 50%, transparent 78%)"
                    : isListening
                      ? "radial-gradient(circle, rgba(16,185,129,0.52) 0%, rgba(0,153,255,0.22) 52%, transparent 78%)"
                      : "radial-gradient(circle, rgba(0,153,255,0.45) 0%, rgba(0,112,204,0.18) 55%, transparent 78%)",
                  transform: isBotSpeaking ? "scale(1.22)" : "scale(1)",
                }}
              />

              {/* Ondas de audio expansivas al hablar el bot */}
              {isBotSpeaking && (
                <>
                  <span
                    className="inhub-audio-wave pointer-events-none absolute w-36 h-36 rounded-full border-2 border-[#38bdf8]/80"
                    style={{ animationDelay: "0s" }}
                  />
                  <span
                    className="inhub-audio-wave pointer-events-none absolute w-36 h-36 rounded-full border-2 border-[#0099ff]/75"
                    style={{ animationDelay: "0.45s" }}
                  />
                  <span
                    className="inhub-audio-wave pointer-events-none absolute w-36 h-36 rounded-full border-2 border-[#7dd3fc]/70"
                    style={{ animationDelay: "0.9s" }}
                  />
                  <span
                    className="inhub-audio-wave pointer-events-none absolute w-36 h-36 rounded-full border border-[#00aaff]/60"
                    style={{ animationDelay: "1.35s" }}
                  />
                  <span className="inhub-audio-core pointer-events-none absolute w-40 h-40 rounded-full bg-[#00aaff]/18" />
                </>
              )}

              {/* Ondas suaves de escucha activa cuando habla el usuario */}
              {!isBotSpeaking && isListening && (
                <>
                  <span
                    className="inhub-listen-wave pointer-events-none absolute w-36 h-36 rounded-full border border-emerald-400/60"
                    style={{ animationDelay: "0s" }}
                  />
                  <span
                    className="inhub-listen-wave pointer-events-none absolute w-36 h-36 rounded-full border border-emerald-300/45"
                    style={{ animationDelay: "1.1s" }}
                  />
                </>
              )}

              {/* Anillo suave de pensamiento / herramienta en curso */}
              {!isBotSpeaking && isSending && (
                <span className="pointer-events-none absolute w-44 h-44 rounded-full border-2 border-transparent border-t-[#00aaff] border-r-[#5abaff]/50 animate-spin" />
              )}

              {/* Imagen del bot 100% quieta (staticMode) encima de las ondas; tocar interrumpe al bot (Barge-in) */}
              <button
                type="button"
                onClick={() => {
                  if (isBotSpeaking) {
                    stopAllSpeech();
                    startLiveListening();
                  } else if (!isListening && !isSending) {
                    startLiveListening();
                  }
                }}
                aria-label={
                  isBotSpeaking
                    ? locale === "en"
                      ? "Interrupt and speak"
                      : locale === "pt-BR"
                        ? "Interromper e falar"
                        : "Interrumpir y hablar"
                    : ui.liveModeListeningLabel
                }
                className="relative z-10 rounded-full focus:outline-none cursor-pointer active:scale-95 transition-transform"
              >
                <InHubLiveAvatar emotion={emotion} size="2xl" hideStatusDot staticMode />
              </button>
            </div>

            {/* Estado discreto debajo del bot */}
            <p
              className={`mt-4 text-sm font-medium text-center transition-colors ${
                isBotSpeaking
                  ? "text-[#70c4ff]"
                  : isSending
                    ? "text-[#5abaff]"
                    : "text-emerald-300"
              }`}
            >
              {isBotSpeaking
                ? ui.liveModeSpeakingLabel
                : isSending
                  ? agentStatus || ui.processingText
                  : ui.liveModeListeningLabel}
            </p>

            {isBotSpeaking && (
              <p className="mt-1.5 text-[13px] text-slate-400 text-center">
                {locale === "en"
                  ? "Tap Inhub to interrupt and speak"
                  : locale === "pt-BR"
                    ? "Toque no Inhub para interromper e falar"
                    : "Toca a Inhub para interrumpir y hablar"}
              </p>
            )}

            {isListening && inputValue.trim() && (
              <p className="mt-2 max-w-xs sm:max-w-sm text-[13px] text-slate-300/90 text-center line-clamp-2 px-3">
                “{inputValue.trim()}”
              </p>
            )}
          </div>

          {/* Botón para finalizar y ver la transcripción completa */}
          <div className="flex flex-col items-center gap-2.5">
            <button
              type="button"
              onClick={toggleLiveMode}
              className="flex items-center justify-center w-16 h-16 sm:w-[70px] sm:h-[70px] rounded-full text-white transition-all duration-150 hover:scale-105 active:scale-95 cursor-pointer"
              style={{
                background: "linear-gradient(135deg, #ef4444 0%, #dc2626 100%)",
                boxShadow: "0 0 28px rgba(239,68,68,0.52), inset 0 1px 1px rgba(255,255,255,0.28)",
              }}
              aria-label={ui.liveModeOnTitle}
              title={ui.liveModeOnTitle}
            >
              <PhoneOff className="w-7 h-7" />
            </button>
            <span className="text-[13px] text-slate-400 text-center">
              {locale === "en"
                ? "End conversation to view full transcript"
                : locale === "pt-BR"
                  ? "Encerre para ver a transcrição completa"
                  : "Finaliza para ver la transcripción completa"}
            </span>
          </div>

          <style jsx>{`
            @keyframes inhub-wave-out {
              0% {
                transform: scale(0.82);
                opacity: 0.85;
              }
              70% {
                opacity: 0.32;
              }
              100% {
                transform: scale(2.15);
                opacity: 0;
              }
            }
            @keyframes inhub-core-pulse {
              0%,
              100% {
                transform: scale(0.96);
                opacity: 0.35;
              }
              50% {
                transform: scale(1.16);
                opacity: 0.7;
              }
            }
            .inhub-audio-wave {
              animation: inhub-wave-out 1.8s cubic-bezier(0.16, 0.8, 0.35, 1) infinite;
            }
            .inhub-listen-wave {
              animation: inhub-wave-out 2.2s ease-out infinite;
            }
            .inhub-audio-core {
              animation: inhub-core-pulse 0.9s ease-in-out infinite;
            }
          `}</style>
        </div>
      )}

      {/* ── GEMINI HERO ── */}
      {!liveMode && messages.length <= 1 && !isSending && (
        <div className="flex flex-col items-center justify-center flex-1 min-h-0 overflow-y-auto px-6 py-3">
          <h1
            className={`text-[28px] sm:text-4xl font-light tracking-tight mb-1 text-center ${
              isLight ? "text-slate-900" : "text-white"
            }`}
          >
            {ui.greetingTitle}
          </h1>
          <p
            className={`text-[17px] sm:text-lg font-light text-center leading-snug mb-5 ${
              isLight ? "text-slate-600" : "text-white"
            }`}
          >
            {ui.greetingSubtitle}
          </p>

          <div className="relative mb-6 flex items-center justify-center">
            {/* Halo exterior ambiental azul InhubFlow */}
            <div
              className="absolute inset-0 rounded-full blur-3xl pointer-events-none"
              style={{
                background: isLight
                  ? "radial-gradient(circle, rgba(0,153,255,0.28) 0%, rgba(0,112,204,0.12) 45%, transparent 76%)"
                  : "radial-gradient(circle, rgba(0,153,255,0.65) 0%, rgba(0,112,204,0.32) 45%, transparent 76%)",
                transform: "scale(2.35)",
              }}
            />
            {/* Halo medio vibrante */}
            <div
              className="absolute inset-0 rounded-full blur-2xl pointer-events-none"
              style={{
                background: isLight
                  ? "radial-gradient(circle, rgba(0,153,255,0.38) 0%, rgba(0,153,255,0.16) 52%, transparent 78%)"
                  : "radial-gradient(circle, rgba(0,153,255,0.88) 0%, rgba(0,153,255,0.42) 52%, transparent 78%)",
                transform: "scale(1.65)",
              }}
            />
            {/* Núcleo luminoso cercano al robot */}
            <div
              className="absolute inset-0 rounded-full blur-md pointer-events-none"
              style={{
                background: isLight
                  ? "radial-gradient(circle, rgba(90,186,255,0.35) 0%, rgba(0,153,255,0.16) 55%, transparent 80%)"
                  : "radial-gradient(circle, rgba(90,186,255,0.8) 0%, rgba(0,153,255,0.45) 55%, transparent 80%)",
                transform: "scale(1.18)",
              }}
            />
            <div className="relative z-10">
              <InHubLiveAvatar emotion={emotion} size="2xl" hideStatusDot />
            </div>
          </div>

          {/* Briefing Proactivo basado en el estado real del workspace */}
          {briefingChips.length > 0 && (
            <div className="w-full max-w-md flex flex-wrap items-center justify-center gap-2 mb-3.5 px-1">
              {briefingChips.map((chip) => {
                const dotColor =
                  chip.tone === "warn"
                    ? "bg-amber-400"
                    : chip.tone === "success"
                      ? "bg-emerald-400"
                      : "bg-[#0099ff]";
                return (
                  <button
                    key={chip.id}
                    type="button"
                    onClick={() => handleSend(chip.prompt)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[13px] font-medium border transition cursor-pointer active:scale-95 ${
                      isLight
                        ? "bg-[#f0f9ff] hover:bg-[#e0f2fe] border-[#0099ff]/30 text-slate-800"
                        : "bg-[#0099ff]/12 hover:bg-[#0099ff]/22 border-[#0099ff]/30 text-slate-100"
                    }`}
                  >
                    <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${dotColor}`} />
                    <span className="truncate max-w-[230px]">{chip.label}</span>
                  </button>
                );
              })}
            </div>
          )}

          {/* 1-Line Infinite Carousel of Quick Actions (Auto-scrolling + Swipe/Drag in both directions) */}
          <div
            ref={carouselScrollRef}
            onScroll={normalizeCarouselLoop}
            onTouchStart={() => {
              carouselTouchRef.current = true;
            }}
            onTouchEnd={() => {
              carouselTouchRef.current = false;
              carouselPausedUntilRef.current = Date.now() + 1400;
            }}
            onTouchCancel={() => {
              carouselTouchRef.current = false;
              carouselPausedUntilRef.current = Date.now() + 1400;
            }}
            onMouseEnter={() => {
              carouselHoverRef.current = true;
            }}
            onMouseLeave={() => {
              carouselHoverRef.current = false;
              carouselDragRef.current.active = false;
            }}
            onPointerDown={(e) => {
              if (e.pointerType !== "mouse" || !carouselScrollRef.current) return;
              carouselDragRef.current = {
                active: true,
                startX: e.clientX,
                startScrollLeft: carouselScrollRef.current.scrollLeft,
                moved: false,
              };
            }}
            onPointerMove={(e) => {
              if (!carouselDragRef.current.active || !carouselScrollRef.current) return;
              const dx = e.clientX - carouselDragRef.current.startX;
              if (Math.abs(dx) > 5) carouselDragRef.current.moved = true;
              carouselScrollRef.current.scrollLeft = carouselDragRef.current.startScrollLeft - dx;
              normalizeCarouselLoop();
            }}
            onPointerUp={() => {
              if (!carouselDragRef.current.active) return;
              carouselDragRef.current.active = false;
              if (carouselDragRef.current.moved) {
                carouselPausedUntilRef.current = Date.now() + 1200;
                setTimeout(() => {
                  carouselDragRef.current.moved = false;
                }, 60);
              }
            }}
            className="w-full max-w-xl overflow-x-auto touch-pan-x select-none py-1 [&::-webkit-scrollbar]:hidden [-ms-overflow-style:none] [scrollbar-width:none]"
            style={{
              WebkitMaskImage:
                "linear-gradient(to right, transparent 0%, black 7%, black 93%, transparent 100%)",
              maskImage:
                "linear-gradient(to right, transparent 0%, black 7%, black 93%, transparent 100%)",
            }}
          >
            <div ref={carouselTrackRef} className="flex w-max gap-2.5 px-2">
              {(() => {
                const heroItems = [
                  { icon: <FileText className="w-4 h-4" />, label: ui.heroChips[0] },
                  { icon: <Radar className="w-4 h-4" />, label: ui.heroChips[1] },
                  { icon: <Rocket className="w-4 h-4" />, label: ui.heroChips[2] },
                  { icon: <Inbox className="w-4 h-4" />, label: ui.heroChips[3] },
                  { icon: <Kanban className="w-4 h-4" />, label: ui.heroChips[4] },
                  { icon: <BarChart3 className="w-4 h-4" />, label: ui.heroChips[5] },
                ];
                return [...heroItems, ...heroItems, ...heroItems].map((chip, idx) => (
                  <button
                    key={idx}
                    type="button"
                    onClick={() => {
                      if (carouselDragRef.current.moved) {
                        carouselDragRef.current.moved = false;
                        return;
                      }
                      handleSend(chip.label, undefined, undefined, null);
                    }}
                    disabled={isSending || isListening}
                    className={`flex items-center gap-2 px-4 py-2.5 rounded-full text-sm font-medium whitespace-nowrap shrink-0 transition cursor-pointer disabled:opacity-50 ${
                      isLight
                        ? "hover:border-[#0099ff]/60 hover:bg-[#e0f2fe]"
                        : "hover:border-[#0099ff]/60 hover:text-white"
                    }`}
                    style={
                      isLight
                        ? {
                            background: "#f0f9ff",
                            border: "1px solid rgba(0,153,255,0.28)",
                            color: "#0369a1",
                          }
                        : {
                            background: "rgba(0,153,255,0.09)",
                            border: "1px solid rgba(0,153,255,0.28)",
                            color: "#bde2fc",
                          }
                    }
                  >
                    <span className="text-[#0099ff] shrink-0">{chip.icon}</span>
                    <span>{chip.label}</span>
                  </button>
                ));
              })()}
            </div>
          </div>
        </div>
      )}

      {/* ── CONVERSATION STREAM ── */}
      {!liveMode && (messages.length > 1 || isSending) && (
        <main className="flex-1 overflow-y-auto px-4 py-4 space-y-4">
          {messages.map((m) => {
            const isUser = m.sender === "user";
            return (
              <div
                key={m.id}
                className={`flex flex-col ${isUser ? "items-end" : "items-start"} max-w-full`}
              >
                <div
                  className={`max-w-[92%] sm:max-w-[78%] rounded-2xl px-4 py-3 ${
                    isUser
                      ? "bg-[#0099ff] text-white rounded-br-xs shadow-md"
                      : isLight
                        ? "text-slate-800 rounded-bl-xs shadow-xs"
                        : "text-slate-100 rounded-bl-xs shadow-md"
                  }`}
                  style={
                    !isUser
                      ? isLight
                        ? { background: "#f1f5f9", border: "1px solid #e2e8f0" }
                        : { background: "rgba(0,153,255,0.08)", border: "1px solid rgba(0,153,255,0.15)" }
                      : {}
                  }
                >
                  {m.imagePreviewUrl && (
                    <div className="mb-2">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={m.imagePreviewUrl}
                        alt="Photo"
                        className="rounded-xl max-h-52 object-cover border border-white/20"
                      />
                    </div>
                  )}

                  {m.attachmentName && (
                    <div className="mb-2 flex items-center gap-2 px-2.5 py-2 rounded-xl bg-black/25 border border-white/20 text-[13px] text-white">
                      <FileText className="w-4 h-4 shrink-0 text-white" />
                      <span className="truncate max-w-[200px] font-medium">{m.attachmentName}</span>
                      {m.attachmentSize && (
                        <span className="text-xs text-blue-100 shrink-0">{m.attachmentSize}</span>
                      )}
                    </div>
                  )}

                  {m.text && (
                    isUser ? (
                      <div className="text-[15px] whitespace-pre-wrap leading-relaxed">
                        {m.text.split("\n").map((line, idx) => (
                          <React.Fragment key={idx}>
                            {idx > 0 && <br />}
                            {renderFormattedLine(line)}
                          </React.Fragment>
                        ))}
                      </div>
                    ) : (
                      <MarkdownMessage text={m.text} isLight={isLight} />
                    )
                  )}

                  {m.cards && m.cards.length > 0 && (
                    <div className="mt-3 space-y-3 pt-2 border-t border-[#0099ff]/15">
                      {m.cards.map((card, cidx) => {
                        if (card.type === "profile_verify") {
                          const candidates = (card.data.candidates || []) as VerifiedPersonCandidate[];
                          const intendedAction = String(card.data.intendedAction || "auto");
                          const userContext = String(card.data.userContext || "");
                          return (
                            <ProfileVerifyCard
                              key={cidx}
                              candidates={candidates}
                              intendedAction={intendedAction}
                              userContext={userContext}
                              disabled={isSending}
                              ui={ui}
                              onConfirm={(person) => {
                                if (
                                  intendedAction === "campaign" ||
                                  /\b(campa[ñn]a|secuencia|sequence|campaign|evento|lista|list)\b/i.test(userContext)
                                ) {
                                  handleSend(
                                    `${ui.confirmPersonLabel(person.name)} (${person.headline}${person.company ? ` · ${person.company}` : ""}). Inscríbelo en la campaña.`,
                                    undefined,
                                    { verifiedPerson: person, intendedAction: "campaign", userContext },
                                    null
                                  );
                                } else {
                                  handleSend(
                                    ui.confirmPersonLabel(person.name),
                                    "confirm_profile",
                                    { person, intendedAction, userContext },
                                    null
                                  );
                                }
                              }}
                              onReject={(remaining) =>
                                handleSend(
                                  ui.rejectPersonLabel,
                                  "reject_profile",
                                  { remaining, intendedAction, userContext },
                                  null
                                )
                              }
                            />
                          );
                        }

                        if (card.type === "approval" && card.data.approval) {
                          const approval = card.data.approval as ApprovalActionPayload;
                          const savedStatus = card.data.approvalStatus as
                            | "pending"
                            | "approved"
                            | "scheduled"
                            | "discarded"
                            | undefined;
                          return (
                            <ApprovalActionCard
                              key={cidx}
                              initialApproval={approval}
                              initialStatus={savedStatus || "pending"}
                              disabled={isSending}
                              ui={ui}
                              onApprove={(editedApproval) => {
                                updateApprovalCardStatus(m.id, cidx, "approved");
                                handleSend(
                                  ui.approveCmdLabel,
                                  "approve_action",
                                  { approval: editedApproval },
                                  null
                                );
                              }}
                              onSchedule={(editedApproval, scheduledAt) => {
                                updateApprovalCardStatus(m.id, cidx, "scheduled");
                                handleSend(
                                  ui.scheduleCmdLabel,
                                  "schedule_action",
                                  { approval: editedApproval, scheduledAt },
                                  null
                                );
                              }}
                              onDiscard={() => {
                                updateApprovalCardStatus(m.id, cidx, "discarded");
                                handleSend(ui.discardCmdLabel, "discard_action", {}, null);
                              }}
                            />
                          );
                        }

                        if (card.type === "summary") {
                          const s = card.data;
                          return (
                            <div
                              key={cidx}
                              className="p-3 rounded-xl space-y-2.5"
                              style={{ background: "rgba(0,153,255,0.06)", border: "1px solid rgba(0,153,255,0.15)" }}
                            >
                              <div className="flex items-center justify-between text-[13px] font-semibold text-slate-300">
                                <span className="flex items-center gap-1.5">
                                  <BarChart3 className="w-3.5 h-3.5 text-[#0099ff]" />
                                  {ui.keyMetrics}
                                </span>
                                <span className="text-xs px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-400">
                                  {ui.realtimeBadge}
                                </span>
                              </div>
                              <div className="grid grid-cols-2 gap-2 text-[13px]">
                                <div className="p-2 rounded-lg bg-white/5">
                                  <span className="text-[#5abaff] block text-[13px]">{ui.crmLeads}</span>
                                  <span className="text-lg font-bold text-white">{s.leads?.total || 0}</span>
                                </div>
                                <div className="p-2 rounded-lg bg-white/5">
                                  <span className="text-[#5abaff] block text-[13px]">{ui.highIntent}</span>
                                  <span className="text-lg font-bold text-emerald-400">{s.leads?.qualified || 0}</span>
                                </div>
                                <div className="p-2 rounded-lg bg-white/5">
                                  <span className="text-[#5abaff] block text-[13px]">{ui.activeCampaigns}</span>
                                  <span className="text-lg font-bold text-[#0099ff]">{s.campaigns?.active || 0} / {s.campaigns?.total || 0}</span>
                                </div>
                                <div className="p-2 rounded-lg bg-white/5">
                                  <span className="text-[#5abaff] block text-[13px]">{ui.scheduledPosts}</span>
                                  <span className="text-lg font-bold text-amber-400">{s.posts?.scheduled || 0}</span>
                                </div>
                              </div>
                            </div>
                          );
                        }

                        if (card.type === "campaigns") {
                          const { campaigns } = card.data;
                          return (
                            <div
                              key={cidx}
                              className="p-3 rounded-xl space-y-2"
                              style={{ background: "rgba(0,153,255,0.06)", border: "1px solid rgba(0,153,255,0.15)" }}
                            >
                              <div className="flex items-center justify-between text-[13px] font-semibold text-slate-300">
                                <span className="flex items-center gap-1.5">
                                  <Layers className="w-3.5 h-3.5 text-[#0099ff]" />
                                  {ui.linearSequences}
                                </span>
                              </div>
                              <div className="space-y-1.5">
                                {campaigns.map((camp: any) => {
                                  const isActive = camp.status === "active";
                                  return (
                                    <div
                                      key={camp.id}
                                      className="flex items-center justify-between p-2 rounded-lg text-[13px] bg-white/5"
                                    >
                                      <div className="min-w-0 pr-2">
                                        <span className="font-medium text-white block truncate">{camp.name}</span>
                                        <span className="text-xs text-[#5abaff]">{ui.codeLabel} {camp.code}</span>
                                      </div>
                                      <button
                                        onClick={() => handleToggleCampaign(camp.id, camp.name, camp.status)}
                                        className={`flex items-center gap-1 px-2.5 py-1 rounded-md text-[13px] font-medium transition cursor-pointer ${
                                          isActive
                                            ? "bg-amber-500/20 text-amber-300 hover:bg-amber-500/30"
                                            : "bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30"
                                        }`}
                                      >
                                        {isActive ? (<><PauseCircle className="w-3 h-3" /> {ui.pauseBtn}</>) : (<><PlayCircle className="w-3 h-3" /> {ui.activateBtn}</>)}
                                      </button>
                                    </div>
                                  );
                                })}
                              </div>
                            </div>
                          );
                        }

                        if (card.type === "post") {
                          const post = card.data;
                          const isPublished = post.status === "published";
                          const isScheduled = post.status === "scheduled";
                          return (
                            <div
                              key={cidx}
                              className="p-3 rounded-xl space-y-2 text-[13px]"
                              style={{ background: "rgba(0,153,255,0.06)", border: "1px solid rgba(0,153,255,0.15)" }}
                            >
                              <div className="flex items-center justify-between gap-2 font-semibold text-slate-300">
                                <span className="flex items-center gap-1.5 min-w-0 truncate">
                                  <FileText className="w-3.5 h-3.5 text-[#0099ff] shrink-0" />
                                  <span className="truncate">{post.title}</span>
                                </span>
                                <span
                                  className={`text-xs px-2 py-0.5 rounded-full shrink-0 ${
                                    isPublished
                                      ? "bg-emerald-500/20 text-emerald-300"
                                      : isScheduled
                                        ? "bg-amber-500/20 text-amber-400"
                                        : "bg-blue-500/20 text-blue-400"
                                  }`}
                                >
                                  {isPublished
                                    ? ui.publishedBadge
                                    : isScheduled
                                      ? ui.scheduledBadge
                                      : ui.draftBadge}
                                </span>
                              </div>
                              <p className="text-slate-300 line-clamp-3 p-2 rounded-lg font-mono text-[13px] bg-white/5">
                                {post.content}
                              </p>
                              {post.postUrl && (
                                <a
                                  href={String(post.postUrl)}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-[#5abaff] hover:text-white underline"
                                >
                                  <ExternalLink className="w-3 h-3" />
                                  <span>LinkedIn</span>
                                </a>
                              )}
                            </div>
                          );
                        }

                        if (card.type === "leads") {
                          const { leads } = card.data;
                          return (
                            <div
                              key={cidx}
                              className="p-3 rounded-xl space-y-2 text-[13px]"
                              style={{ background: "rgba(0,153,255,0.06)", border: "1px solid rgba(0,153,255,0.15)" }}
                            >
                              <div className="flex items-center justify-between font-semibold text-slate-300">
                                <span className="flex items-center gap-1.5">
                                  <Users className="w-3.5 h-3.5 text-[#0099ff]" />
                                  {ui.qualifiedLeads}
                                </span>
                              </div>
                              <div className="space-y-1.5">
                                {leads.map((l: any) => (
                                  <div key={l.id} className="flex items-center justify-between p-2 rounded-lg text-[13px] bg-white/5">
                                    <div className="min-w-0 pr-2">
                                      <span className="font-medium text-white block truncate">{l.name}</span>
                                      <span className="text-xs text-[#5abaff] block truncate">{l.headline}</span>
                                    </div>
                                    <span className="text-xs font-bold px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-400">
                                      {l.score} pts
                                    </span>
                                  </div>
                                ))}
                              </div>
                            </div>
                          );
                        }

                        if (card.type === "accounts") {
                          const acc = card.data;
                          return (
                            <div
                              key={cidx}
                              className="p-3 rounded-xl space-y-2 text-[13px]"
                              style={{ background: "rgba(0,153,255,0.06)", border: "1px solid rgba(0,153,255,0.15)" }}
                            >
                              <div className="flex items-center gap-2">
                                <Globe className="w-4 h-4 text-[#0099ff]" />
                                <span className="font-semibold text-white">{ui.linkedinStatus}</span>
                              </div>
                              <div className="p-2 rounded-lg flex items-center justify-between bg-white/5">
                                <span className="text-[#5abaff]">{ui.activeAccountsLabel}</span>
                                <span className="font-bold text-white">{acc.active} / {acc.total}</span>
                              </div>
                            </div>
                          );
                        }

                        if (card.type === "signals") {
                          const signals = (card.data.signals || []) as Array<{
                            id: string;
                            level: string;
                            title: string;
                            status: string;
                            leadsCount: number;
                          }>;
                          return (
                            <div
                              key={cidx}
                              className="p-3 rounded-xl space-y-2.5 text-[13px]"
                              style={{ background: "rgba(0,153,255,0.06)", border: "1px solid rgba(0,153,255,0.2)" }}
                            >
                              <div className="flex items-center justify-between font-semibold text-slate-200">
                                <span className="flex items-center gap-1.5">
                                  <Radar className="w-3.5 h-3.5 text-[#0099ff]" />
                                  {ui.signalsTitle}
                                </span>
                                <button
                                  type="button"
                                  disabled={isSending}
                                  onClick={() =>
                                    handleSend(ui.createSignalCmdLabel, "create_signal", {}, null)
                                  }
                                  className="flex items-center gap-1 px-2 py-1 rounded-lg bg-[#0099ff]/20 text-[#70c4ff] hover:text-white text-xs font-semibold cursor-pointer"
                                >
                                  <Plus className="w-3 h-3" />
                                  {ui.createSignalBtn}
                                </button>
                              </div>

                              {signals.length === 0 ? (
                                <p className="text-slate-300 text-[13px]">{ui.noSignalsText}</p>
                              ) : (
                                <div className="space-y-1.5">
                                  {signals.map((sig) => {
                                    const isActive = sig.status === "active";
                                    const nextStatus = isActive ? "paused" : "active";
                                    return (
                                      <div
                                        key={sig.id}
                                        className="flex items-center justify-between p-2 rounded-lg bg-white/5"
                                      >
                                        <div className="min-w-0 pr-2">
                                          <span className="font-medium text-white block truncate">{sig.title}</span>
                                          <span className="text-xs text-[#5abaff]">
                                            {sig.level} · {sig.leadsCount} leads
                                          </span>
                                        </div>
                                        <button
                                          type="button"
                                          disabled={isSending}
                                          onClick={() =>
                                            handleSend(
                                              ui.signalToggleLabel(!isActive, sig.title),
                                              "toggle_signal",
                                              { signalId: sig.id, signalTitle: sig.title, status: nextStatus },
                                              null
                                            )
                                          }
                                          className={`flex items-center gap-1 px-2.5 py-1 rounded-md text-[13px] font-medium transition cursor-pointer ${
                                            isActive
                                              ? "bg-amber-500/20 text-amber-300 hover:bg-amber-500/30"
                                              : "bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30"
                                          }`}
                                        >
                                          {isActive ? (
                                            <>
                                              <PauseCircle className="w-3 h-3" /> {ui.pauseBtn}
                                            </>
                                          ) : (
                                            <>
                                              <PlayCircle className="w-3 h-3" /> {ui.activateBtn}
                                            </>
                                          )}
                                        </button>
                                      </div>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          );
                        }

                        if (card.type === "campaign_draft") {
                          return (
                            <CampaignDraftCard
                              key={cidx}
                              initialName={String(card.data.name || "")}
                              initialSequenceType={card.data.sequenceType === "express" ? "express" : "standard"}
                              initialLinkedListName={String(card.data.linkedListName || card.data.name || "")}
                              initialIcebreaker={String(card.data.icebreaker || "")}
                              initialDm2={String(card.data.dm2 || "")}
                              initialDm3={String(card.data.dm3 || "")}
                              initialConnectNote={String(card.data.connectNote || "")}
                              disabled={isSending}
                              ui={ui}
                              onCreate={(draftPayload) =>
                                handleSend(
                                  `${ui.createCampaignCmdLabel}: ${draftPayload.name}`,
                                  "create_campaign_confirm",
                                  draftPayload,
                                  null
                                )
                              }
                              onDiscard={() =>
                                handleSend(ui.discardCmdLabel, "discard_action", {}, null)
                              }
                            />
                          );
                        }

                        if (card.type === "sdr_drafts") {
                          const drafts = (card.data.drafts || []) as Array<{
                            id: string;
                            leadName: string;
                            inboundMessage?: string;
                            suggestedReply?: string;
                            confidence?: number;
                          }>;
                          return (
                            <div
                              key={cidx}
                              className="p-3 rounded-xl space-y-2.5 text-[13px]"
                              style={{ background: "rgba(0,153,255,0.06)", border: "1px solid rgba(0,153,255,0.22)" }}
                            >
                              <div className="flex items-center justify-between font-semibold text-slate-200">
                                <span className="flex items-center gap-1.5">
                                  <Sparkles className="w-3.5 h-3.5 text-[#0099ff]" />
                                  {locale === "en"
                                    ? "Pending SDR IA Drafts"
                                    : locale === "pt-BR"
                                      ? "Rascunhos Pendentes do SDR IA"
                                      : "Borradores pendientes del SDR IA"}
                                </span>
                                <span className="text-xs px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300">
                                  {drafts.length}
                                </span>
                              </div>
                              <div className="space-y-2">
                                {drafts.slice(0, 5).map((d) => (
                                  <div key={d.id} className="p-2.5 rounded-xl bg-black/40 border border-white/10 space-y-1.5">
                                    <div className="flex items-center justify-between gap-2">
                                      <span className="font-semibold text-white truncate">{d.leadName}</span>
                                      {typeof d.confidence === "number" && (
                                        <span className="text-xs text-[#70c4ff] shrink-0">
                                          {Math.round(d.confidence <= 1 ? d.confidence * 100 : d.confidence)}%
                                        </span>
                                      )}
                                    </div>
                                    {d.inboundMessage && (
                                      <p className="text-[13px] text-slate-400 italic line-clamp-2">
                                        “{d.inboundMessage}”
                                      </p>
                                    )}
                                    {d.suggestedReply && (
                                      <p className="text-[13px] text-slate-100 bg-white/5 rounded-lg p-2 leading-relaxed">
                                        {d.suggestedReply}
                                      </p>
                                    )}
                                    <div className="flex items-center gap-1.5 pt-1">
                                      <button
                                        type="button"
                                        disabled={isSending}
                                        onClick={() =>
                                          handleSend(
                                            locale === "en"
                                              ? `Approve the pending SDR draft for ${d.leadName} (ID ${d.id})`
                                              : locale === "pt-BR"
                                                ? `Aprove o rascunho SDR pendente para ${d.leadName} (ID ${d.id})`
                                                : `Aprueba el borrador SDR pendiente para ${d.leadName} (ID ${d.id})`
                                          )
                                        }
                                        className="flex-1 flex items-center justify-center gap-1 py-1.5 px-2.5 rounded-lg text-[13px] font-semibold text-white cursor-pointer disabled:opacity-50"
                                        style={{ background: "linear-gradient(135deg, #0099ff, #0070cc)" }}
                                      >
                                        <Check className="w-3 h-3" />
                                        {locale === "en" ? "Approve" : locale === "pt-BR" ? "Aprovar" : "Aprobar"}
                                      </button>
                                      <button
                                        type="button"
                                        disabled={isSending}
                                        onClick={() =>
                                          handleSend(
                                            locale === "en"
                                              ? `Reject the pending SDR draft for ${d.leadName} (ID ${d.id})`
                                              : locale === "pt-BR"
                                                ? `Rejeite o rascunho SDR pendente para ${d.leadName} (ID ${d.id})`
                                                : `Rechaza el borrador SDR pendiente para ${d.leadName} (ID ${d.id})`
                                          )
                                        }
                                        className="flex items-center justify-center gap-1 py-1.5 px-2.5 rounded-lg text-[13px] font-medium text-rose-300 bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/20 cursor-pointer disabled:opacity-50"
                                      >
                                        <X className="w-3 h-3" />
                                        {locale === "en" ? "Reject" : locale === "pt-BR" ? "Rejeitar" : "Rechazar"}
                                      </button>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            </div>
                          );
                        }

                        if (card.type === "carousel_draft") {
                          const slides = (card.data.slides || []) as Array<{
                            slideNumber?: number;
                            headline?: string;
                            body?: string;
                          }>;
                          return (
                            <div
                              key={cidx}
                              className="p-3 rounded-xl space-y-2.5 text-[13px]"
                              style={{ background: "rgba(0,153,255,0.06)", border: "1px solid rgba(0,153,255,0.22)" }}
                            >
                              <div className="flex items-center justify-between font-semibold text-slate-200">
                                <span className="flex items-center gap-1.5 truncate">
                                  <FileText className="w-3.5 h-3.5 text-[#0099ff] shrink-0" />
                                  <span className="truncate">{String(card.data.title || "Carrusel PDF")}</span>
                                </span>
                                <span className="text-xs px-2 py-0.5 rounded-full bg-[#0099ff]/20 text-[#70c4ff] shrink-0">
                                  {slides.length} slides
                                </span>
                              </div>
                              <div className="flex gap-2 overflow-x-auto pb-1">
                                {slides.map((s, sidx) => (
                                  <div
                                    key={sidx}
                                    className="min-w-[175px] max-w-[190px] p-2.5 rounded-xl bg-black/45 border border-white/10 shrink-0 space-y-1"
                                  >
                                    <span className="text-xs font-semibold text-[#5abaff]">
                                      Slide {s.slideNumber || sidx + 1}
                                    </span>
                                    {s.headline && (
                                      <p className="text-[13px] font-semibold text-white leading-snug">{s.headline}</p>
                                    )}
                                    {s.body && (
                                      <p className="text-[13px] text-slate-300 leading-snug line-clamp-4">{s.body}</p>
                                    )}
                                  </div>
                                ))}
                              </div>
                            </div>
                          );
                        }

                        if (card.type === "inbox") {
                          const inbox = card.data as {
                            total?: number;
                            unreadCount?: number;
                            pendingSdrDrafts?: number;
                            conversations?: Array<{
                              id: string;
                              leadName: string;
                              stage: string;
                              unread: number;
                              lastMessage?: string;
                            }>;
                          };
                          const convs = inbox.conversations || [];
                          return (
                            <div
                              key={cidx}
                              className="p-3 rounded-xl space-y-2.5 text-[13px]"
                              style={{ background: "rgba(0,153,255,0.06)", border: "1px solid rgba(0,153,255,0.2)" }}
                            >
                              <div className="flex items-center justify-between font-semibold text-slate-200">
                                <span className="flex items-center gap-1.5">
                                  <Inbox className="w-3.5 h-3.5 text-[#0099ff]" />
                                  {ui.inboxTitle}
                                </span>
                                <span className="text-xs px-2 py-0.5 rounded-full bg-[#0099ff]/20 text-[#70c4ff]">
                                  {inbox.unreadCount || 0} {ui.unreadLabel}
                                </span>
                              </div>
                              <div className="grid grid-cols-2 gap-2">
                                <div className="p-2 rounded-lg bg-white/5">
                                  <span className="text-xs text-[#5abaff] block">{ui.unreadLabel}</span>
                                  <span className="text-base font-bold text-white">{inbox.unreadCount || 0}</span>
                                </div>
                                <div className="p-2 rounded-lg bg-white/5">
                                  <span className="text-xs text-[#5abaff] block">{ui.pendingSdrLabel}</span>
                                  <span className="text-base font-bold text-amber-300">{inbox.pendingSdrDrafts || 0}</span>
                                </div>
                              </div>
                              {convs.length === 0 ? (
                                <p className="text-slate-300 text-[13px]">{ui.noInboxText}</p>
                              ) : (
                                <div className="space-y-1.5">
                                  {convs.map((c) => (
                                    <div key={c.id} className="p-2 rounded-lg bg-white/5 flex items-center justify-between gap-2">
                                      <div className="min-w-0">
                                        <span className="font-medium text-white block truncate">{c.leadName}</span>
                                        {c.lastMessage && (
                                          <span className="text-xs text-slate-300 block truncate">{c.lastMessage}</span>
                                        )}
                                      </div>
                                      {c.unread > 0 && (
                                        <span className="px-1.5 py-0.5 rounded-full bg-[#0099ff] text-white text-xs font-bold shrink-0">
                                          {c.unread}
                                        </span>
                                      )}
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          );
                        }

                        if (card.type === "pipeline") {
                          const pipe = card.data as {
                            total?: number;
                            stages?: Array<{ stage: string; count: number }>;
                            topLeads?: Array<{
                              id: string;
                              name: string;
                              headline: string;
                              stage: string;
                              score: number;
                            }>;
                          };
                          const stages = pipe.stages || [];
                          const topLeads = pipe.topLeads || [];
                          return (
                            <div
                              key={cidx}
                              className="p-3 rounded-xl space-y-2.5 text-[13px]"
                              style={{ background: "rgba(0,153,255,0.06)", border: "1px solid rgba(0,153,255,0.2)" }}
                            >
                              <div className="flex items-center justify-between font-semibold text-slate-200">
                                <span className="flex items-center gap-1.5">
                                  <Kanban className="w-3.5 h-3.5 text-[#0099ff]" />
                                  {ui.pipelineTitle}
                                </span>
                                <span className="text-xs text-[#70c4ff]">
                                  {ui.totalLeadsLabel}: {pipe.total || 0}
                                </span>
                              </div>
                              {stages.length === 0 ? (
                                <p className="text-slate-300 text-[13px]">{ui.noPipelineText}</p>
                              ) : (
                                <>
                                  <div className="flex flex-wrap gap-1.5">
                                    {stages.map((st) => (
                                      <span
                                        key={st.stage}
                                        className="px-2 py-1 rounded-lg bg-white/6 border border-white/10 text-xs text-slate-200"
                                      >
                                        {st.stage}: <strong className="text-white">{st.count}</strong>
                                      </span>
                                    ))}
                                  </div>
                                  {topLeads.length > 0 && (
                                    <div className="space-y-1 pt-1">
                                      <span className="text-xs text-[#5abaff] font-semibold block">
                                        {ui.topLeadsLabel}
                                      </span>
                                      {topLeads.slice(0, 3).map((l) => (
                                        <div key={l.id} className="flex items-center justify-between p-1.5 rounded-lg bg-white/5">
                                          <span className="truncate text-white font-medium pr-2">{l.name}</span>
                                          <span className="text-xs font-bold text-emerald-400 shrink-0">{l.score} pts</span>
                                        </div>
                                      ))}
                                    </div>
                                  )}
                                </>
                              )}
                            </div>
                          );
                        }

                        return null;
                      })}
                    </div>
                  )}

                  <div className={`flex items-center justify-between gap-3 mt-2 ${isUser ? "text-blue-100" : "text-[#5abaff]/60"}`}>
                    <span className="text-xs">{m.timestamp}</span>
                    {!isUser && m.text && (
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard?.writeText(m.text).catch(() => {});
                            setCopiedMsgId(m.id);
                            setTimeout(() => setCopiedMsgId((curr) => (curr === m.id ? null : curr)), 1800);
                          }}
                          className="p-1 rounded-md hover:bg-white/10 text-slate-400 hover:text-white transition cursor-pointer"
                          title="Copiar respuesta"
                        >
                          {copiedMsgId === m.id ? (
                            <Check className="w-3 h-3 text-emerald-400" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            unlockMobileAudio();
                            setVoiceEnabled(true);
                            speakText(m.text, true);
                          }}
                          className="p-1 rounded-md hover:bg-white/10 text-slate-400 hover:text-white transition cursor-pointer"
                          title="Escuchar respuesta"
                        >
                          <Volume2 className="w-3 h-3" />
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            );
          })}

          {isSending && (
            <div className="flex items-center gap-2 text-[13px] text-[#5abaff] pl-2">
              <span className="flex gap-0.5">
                <span className="w-1.5 h-1.5 bg-[#0099ff]/60 rounded-full animate-bounce [animation-delay:0ms]" />
                <span className="w-1.5 h-1.5 bg-[#0099ff]/60 rounded-full animate-bounce [animation-delay:150ms]" />
                <span className="w-1.5 h-1.5 bg-[#0099ff]/60 rounded-full animate-bounce [animation-delay:300ms]" />
              </span>
              <span>{agentStatus || ui.processingText}</span>
            </div>
          )}

          <div ref={chatEndRef} />
        </main>
      )}

      {/* Quick Action Chips */}
      {!liveMode && messages.length > 1 && (
        <div
          className={`px-3 py-2 overflow-x-auto flex gap-2 no-scrollbar shrink-0 border-t ${
            isLight ? "border-slate-200 bg-white" : "border-[#0099ff]/12"
          }`}
        >
          {ui.quickActions.map((chip, idx) => (
            <button
              key={idx}
              onClick={() => handleSend(chip, undefined, undefined, null)}
              disabled={isSending || isListening}
              className="shrink-0 text-[13px] px-3 py-1.5 rounded-full transition disabled:opacity-50 cursor-pointer"
              style={
                isLight
                  ? {
                      background: "#f0f9ff",
                      border: "1px solid rgba(0,153,255,0.25)",
                      color: "#0369a1",
                    }
                  : {
                      background: "rgba(0,153,255,0.08)",
                      border: "1px solid rgba(0,153,255,0.2)",
                      color: "#a8d8f8",
                    }
              }
            >
              {chip}
            </button>
          ))}
        </div>
      )}

      {/* Central Push-to-Talk Mic Dock (Always anchored near bottom input bar) */}
      {!liveMode && renderPushToTalkDock(messages.length <= 1 && !isSending ? "hero" : "chat")}

      {/* Bottom Command Input Bar */}
      {!liveMode && (
      <footer
        className={`p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] shrink-0 border-t ${
          isLight ? "border-slate-200" : "border-[#0099ff]/12"
        }`}
        style={{ background: isLight ? "#ffffff" : "#000000" }}
      >
        {fileError && (
          <div className="max-w-4xl mx-auto mb-2 px-3 py-1.5 rounded-xl bg-rose-500/15 border border-rose-500/30 text-[13px] text-rose-300 flex items-center justify-between">
            <span>{fileError}</span>
            <button type="button" onClick={() => setFileError(null)} className="ml-2 text-rose-200 cursor-pointer">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {pendingAttachment && (
          <div className="max-w-4xl mx-auto mb-2.5 flex items-center gap-2.5 px-1">
            {pendingAttachment.isImage && pendingAttachment.previewUrl ? (
              <div className="relative">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={pendingAttachment.previewUrl}
                  alt="Preview"
                  className="w-14 h-14 rounded-xl object-cover border border-[#0099ff]/40"
                />
                <button
                  type="button"
                  onClick={() => setPendingAttachment(null)}
                  aria-label="Remove file"
                  className="absolute -top-1.5 -right-1.5 w-5 h-5 rounded-full bg-black text-white border border-white/25 flex items-center justify-center cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-[#0099ff]/12 border border-[#0099ff]/35 text-[13px] text-white max-w-[260px]">
                <FileText className="w-4 h-4 text-[#0099ff] shrink-0" />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium">{pendingAttachment.fileName}</p>
                  <p className="text-xs text-[#70c4ff]">{pendingAttachment.sizeLabel}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setPendingAttachment(null)}
                  aria-label="Remove file"
                  className="p-0.5 rounded-full text-slate-300 hover:text-white cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
            <span className="text-[13px] text-[#70c4ff]">
              {pendingAttachment.isImage
                ? ui.imageReadyHint
                : ui.attachmentReadyHint(pendingAttachment.fileName)}
            </span>
          </div>
        )}

        <form
          onSubmit={(e) => {
            e.preventDefault();
            handleSend();
          }}
          className="flex items-center gap-2 max-w-4xl mx-auto"
        >
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            disabled={isSending}
            className={`flex items-center justify-center w-11 h-11 rounded-2xl border transition shrink-0 cursor-pointer disabled:opacity-40 ${
              isLight
                ? "bg-slate-100 text-[#0070cc] hover:bg-[#e0f2fe] border-slate-200"
                : "bg-white/6 text-[#70c4ff] hover:text-white hover:bg-[#0099ff]/20 border-[#0099ff]/25"
            }`}
            title={ui.cameraTitle}
            aria-label={ui.cameraTitle}
          >
            <Paperclip className="w-5 h-5" />
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*,.pdf,.txt,.md,.csv,application/pdf,text/plain"
            className="hidden"
            onChange={handleAttachmentPicked}
          />

          <div className="relative flex-1">
            <input
              type="text"
              value={inputValue}
              onChange={(e) => setInputValue(e.target.value)}
              placeholder={
                isListening
                  ? ui.inputListeningPlaceholder
                  : pendingAttachment
                    ? ui.inputImagePlaceholder
                    : ui.inputDefaultPlaceholder
              }
              disabled={isSending}
              className={`w-full h-11 px-4 rounded-2xl text-sm focus:outline-none focus:ring-1 focus:ring-[#0099ff] transition ${
                isLight
                  ? "text-slate-900 placeholder:text-slate-400"
                  : "text-white placeholder:text-slate-400"
              }`}
              style={
                isLight
                  ? { background: "#f1f5f9", border: "1px solid #e2e8f0" }
                  : { background: "rgba(0,153,255,0.08)", border: "1px solid rgba(0,153,255,0.25)" }
              }
            />
          </div>

          <button
            type="submit"
            disabled={(!inputValue.trim() && !pendingAttachment) || isSending}
            className="flex items-center justify-center w-11 h-11 rounded-2xl text-white disabled:opacity-30 transition shadow-lg shrink-0 cursor-pointer"
            style={{ background: "linear-gradient(135deg, #0099ff, #0070cc)", boxShadow: "0 4px 15px rgba(0,153,255,0.25)" }}
            title={ui.sendTitle}
          >
            <Send className="w-4 h-4" />
          </button>
        </form>
      </footer>
      )}
    </div>
  );
}
