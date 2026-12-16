"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import {
  Check,
  Copy,
  ExternalLink,
  Loader2,
  MessageSquarePlus,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";

export interface ValueCommentTargetPost {
  id: string;
  url: string;
  text: string;
  authorName?: string;
}

interface ValueCommentSuggestion {
  id: string;
  angle: "experience" | "complement" | "curiosity";
  angleLabel: string;
  text: string;
}

interface ValueCommentModalProps {
  isOpen: boolean;
  onClose: () => void;
  post: ValueCommentTargetPost | null;
  topic?: string;
  accountId: string;
  onPublished?: (postKey: string) => void;
}

export default function ValueCommentModal({
  isOpen,
  onClose,
  post,
  topic,
  accountId,
  onPublished,
}: ValueCommentModalProps) {
  const t = useTranslations("signals.valueComment");
  const [loading, setLoading] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [published, setPublished] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [suggestions, setSuggestions] = useState<ValueCommentSuggestion[]>([]);
  const [selectedId, setSelectedId] = useState<string>("");
  const [draftText, setDraftText] = useState<string>("");
  const [customFocus, setCustomFocus] = useState<string>("");
  const [companyName, setCompanyName] = useState<string>("");
  const [hasCustomValueProp, setHasCustomValueProp] = useState<boolean>(true);
  const [valuePropPreview, setValuePropPreview] = useState<string>("");
  const [dailyUsed, setDailyUsed] = useState<number>(0);
  const [dailyLimit, setDailyLimit] = useState<number>(12);

  const generateComments = useCallback(
    async (focusOverride?: string) => {
      if (!post) return;
      setLoading(true);
      setError(null);
      setPublished(false);
      try {
        const res = await fetch("/api/ai/value-comments", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            postText: post.text,
            authorName: post.authorName,
            topic,
            accountId,
            customFocus: focusOverride !== undefined ? focusOverride : customFocus,
          }),
        });
        const data = await res.json();
        if (!res.ok || !data.ok) {
          throw new Error(data.error || t("generateError"));
        }
        const list: ValueCommentSuggestion[] = Array.isArray(data.suggestions) ? data.suggestions : [];
        setSuggestions(list);
        setCompanyName(data.companyName || "");
        setHasCustomValueProp(Boolean(data.hasCustomValueProp));
        setValuePropPreview(data.valuePropPreview || "");
        setDailyUsed(Number(data.dailyCommentsUsed || 0));
        setDailyLimit(Number(data.dailyCommentsLimit || 12));
        if (list.length > 0) {
          setSelectedId(list[0].id);
          setDraftText(list[0].text);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : t("generateError"));
      } finally {
        setLoading(false);
      }
    },
    [post, topic, accountId, customFocus, t]
  );

  useEffect(() => {
    if (isOpen && post) {
      setCustomFocus("");
      setPublished(false);
      setCopied(false);
      setError(null);
      void generateComments("");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, post?.id, post?.url]);

  if (!isOpen || !post) return null;

  const getLocalizedAngleLabel = (item: ValueCommentSuggestion) => {
    if (item.angle === "complement") return t("angleComplement");
    if (item.angle === "curiosity") return t("angleCuriosity");
    return t("angleExperience");
  };

  const handleSelectSuggestion = (item: ValueCommentSuggestion) => {
    setSelectedId(item.id);
    setDraftText(item.text);
    setPublished(false);
  };

  const handleCopy = async () => {
    if (!draftText.trim()) return;
    try {
      await navigator.clipboard.writeText(draftText.trim());
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  const handlePublish = async () => {
    if (!draftText.trim() || publishing) return;
    if (!accountId) {
      setError(t("connectAccountError"));
      return;
    }
    setPublishing(true);
    setError(null);
    try {
      const res = await fetch("/api/unipile/signals", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "comment",
          source: "value_comment_assistant",
          accountId,
          postId: post.url || post.id,
          postUrl: post.url,
          text: draftText.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || t("publishError"));
      }
      if (typeof data.dailyCommentsUsed === "number") {
        setDailyUsed(data.dailyCommentsUsed);
      } else {
        setDailyUsed((prev) => prev + 1);
      }
      setPublished(true);
      if (onPublished) {
        onPublished(data.commentedPostKey || post.url || post.id);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t("publishError"));
    } finally {
      setPublishing(false);
    }
  };

  const limitReached = dailyUsed >= dailyLimit;

  return (
    <div className="fixed inset-0 z-99999 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
      <div className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-xl border border-gray-300 bg-white p-6 shadow-2xl dark:border-gray-800 dark:bg-gray-900">
        {/* Header */}
        <div className="flex items-start justify-between gap-4 border-b border-gray-200 pb-4 dark:border-gray-800">
          <div>
            <div className="flex items-center gap-2">
              <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-brand-500/10 text-brand-600 dark:text-brand-400">
                <MessageSquarePlus className="h-4 w-4" />
              </span>
              <h3 className="text-base font-bold text-gray-900 dark:text-white">
                {t("title")}
              </h3>
            </div>
            <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
              {t("subtitle")}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-gray-400 hover:bg-gray-100 hover:text-gray-700 dark:hover:bg-gray-800 dark:hover:text-gray-200"
            aria-label="Cerrar"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Post Original */}
        <div className="mt-4 rounded-lg border border-gray-200 bg-gray-50 p-3.5 dark:border-gray-800 dark:bg-white/2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-gray-900 dark:text-white">
              {post.authorName || t("defaultAuthor")}
            </span>
            {post.url && (
              <a
                href={post.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-xs font-medium text-blue-600 hover:underline dark:text-blue-400"
              >
                <span>{t("viewOnLinkedIn")}</span>
                <ExternalLink className="h-3 w-3" />
              </a>
            )}
          </div>
          <p className="mt-1.5 text-xs leading-relaxed text-gray-700 dark:text-gray-300 line-clamp-3">
            &ldquo;{post.text}&rdquo;
          </p>
        </div>

        {/* Contexto Propuesta de Valor + Ritmo Seguro */}
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-blue-200/70 bg-blue-50/70 px-3 py-2 text-xs dark:border-blue-500/20 dark:bg-blue-500/10">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <Sparkles className="h-3.5 w-3.5 shrink-0 text-blue-600 dark:text-blue-400" />
            {hasCustomValueProp ? (
              <span className="truncate text-blue-900 dark:text-blue-200" title={valuePropPreview}>
                <strong>{t("activeValueProp", { company: companyName })}</strong> {valuePropPreview}
              </span>
            ) : (
              <span className="text-amber-800 dark:text-amber-300">
                {t("genericValuePropNotice")}
              </span>
            )}
          </div>
          <span className="inline-flex shrink-0 items-center gap-1 rounded-md bg-white px-2 py-0.5 font-semibold text-gray-700 shadow-2xs dark:bg-gray-900 dark:text-gray-200">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-500" />
            {t("todayQuota", { used: dailyUsed, limit: dailyLimit })}
          </span>
        </div>

        {/* Matiz adicional + Regenerar */}
        <div className="mt-3 flex items-center gap-2">
          <input
            type="text"
            value={customFocus}
            onChange={(e) => setCustomFocus(e.target.value)}
            placeholder={t("customFocusPlaceholder")}
            className="flex-1 rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs text-gray-900 placeholder-gray-400 focus:border-brand-500 focus:outline-none dark:border-gray-700 dark:bg-gray-800 dark:text-white"
          />
          <button
            type="button"
            disabled={loading}
            onClick={() => generateComments()}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-50 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-200 dark:hover:bg-gray-700"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            <span>{t("regenerate")}</span>
          </button>
        </div>

        {/* Sugerencias IA */}
        <div className="mt-4">
          {loading ? (
            <div className="flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-gray-300 py-8 text-xs text-gray-500 dark:border-gray-700 dark:text-gray-400">
              <Loader2 className="h-5 w-5 animate-spin text-brand-500" />
              <span>{t("generating")}</span>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {suggestions.map((item) => {
                const active = item.id === selectedId;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleSelectSuggestion(item)}
                    className={`rounded-lg border p-3 text-left transition ${
                      active
                        ? "border-brand-500 bg-brand-500/8 ring-1 ring-brand-500/30"
                        : "border-gray-200 bg-white hover:border-gray-300 dark:border-gray-800 dark:bg-gray-900 dark:hover:border-gray-700"
                    }`}
                  >
                    <div className="text-[11px] font-bold uppercase tracking-wide text-brand-600 dark:text-brand-400">
                      {getLocalizedAngleLabel(item)}
                    </div>
                    <p className="mt-1.5 text-xs leading-relaxed text-gray-700 dark:text-gray-300 line-clamp-4">
                      {item.text}
                    </p>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Editor humano final */}
        <div className="mt-4">
          <div className="mb-1.5 flex items-center justify-between text-xs">
            <label className="font-semibold text-gray-800 dark:text-gray-200">
              {t("finalCommentLabel")}
            </label>
            <span className="text-gray-400">{t("charsCount", { count: draftText.trim().length })}</span>
          </div>
          <textarea
            rows={4}
            value={draftText}
            onChange={(e) => {
              setDraftText(e.target.value);
              setPublished(false);
            }}
            placeholder={t("draftPlaceholder")}
            className="w-full rounded-lg border border-gray-300 bg-white p-3 text-xs leading-relaxed text-gray-900 focus:border-brand-500 focus:outline-none dark:border-gray-700 dark:bg-gray-800 dark:text-white"
          />
        </div>

        {error && (
          <div className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700 dark:border-red-900/40 dark:bg-red-950/30 dark:text-red-300">
            {error}
          </div>
        )}

        {published && (
          <div className="mt-3 flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800 dark:border-emerald-900/40 dark:bg-emerald-950/30 dark:text-emerald-300">
            <Check className="h-4 w-4 shrink-0" />
            <span>{t("publishedSuccess")}</span>
          </div>
        )}

        {/* Footer */}
        <div className="mt-5 flex flex-wrap items-center justify-end gap-2 border-t border-gray-200 pt-4 dark:border-gray-800">
          <button
            type="button"
            onClick={handleCopy}
            disabled={!draftText.trim()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3.5 py-2 text-xs font-semibold text-gray-700 hover:bg-gray-50 disabled:opacity-50 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-200"
          >
            {copied ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
            <span>{copied ? t("copied") : t("copy")}</span>
          </button>

          <button
            type="button"
            onClick={handlePublish}
            disabled={publishing || !draftText.trim() || limitReached || published}
            className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-4 py-2 text-xs font-semibold text-white shadow-xs hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {publishing ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : published ? (
              <Check className="h-3.5 w-3.5" />
            ) : (
              <Send className="h-3.5 w-3.5" />
            )}
            <span>
              {published
                ? t("publishedButton")
                : limitReached
                ? t("dailyLimitReached", { limit: dailyLimit })
                : t("publishButton")}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
