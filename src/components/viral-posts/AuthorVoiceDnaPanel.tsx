"use client";

import React, { useState } from "react";
import {
  ChevronDown,
  ChevronUp,
  Fingerprint,
  Loader2,
  Plus,
  Sparkles,
  Trash2,
} from "lucide-react";
import type { AuthorVoiceDna } from "@/lib/viral-posts/voice-dna";

interface AuthorVoiceDnaPanelProps {
  accountId?: string;
  accountIdentifier?: string;
  authorName?: string;
  value: AuthorVoiceDna;
  onChange: (next: AuthorVoiceDna) => void;
}

export default function AuthorVoiceDnaPanel({
  accountId,
  accountIdentifier,
  authorName,
  value,
  onChange,
}: AuthorVoiceDnaPanelProps) {
  const [expanded, setExpanded] = useState(false);
  const [manualText, setManualText] = useState("");
  const [newStory, setNewStory] = useState("");
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; msg: string } | null>(null);

  const handleCloneVoice = async () => {
    setIsAnalyzing(true);
    setFeedback(null);
    try {
      const manualSamples = manualText
        .split(/\n{2,}---+\n{2,}|\n{3,}/)
        .map((s) => s.trim())
        .filter((s) => s.length >= 25);

      const res = await fetch("/api/ai/analyze-voice", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          accountId,
          identifier: accountIdentifier || "me",
          manualSamples,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || "No se pudo clonar tu voz.");
      }

      onChange({
        ...value,
        ...data.dna,
        enabled: true,
        accountId,
        authorName,
        updatedAt: new Date().toISOString(),
      });
      setExpanded(true);
      setFeedback({
        type: "ok",
        msg: `ADN de voz clonado desde ${data.dna.samplePostsCount} publicaciones.`,
      });
    } catch (err) {
      setFeedback({
        type: "err",
        msg: err instanceof Error ? err.message : "Error analizando tus posts.",
      });
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleAddStory = () => {
    const clean = newStory.trim();
    if (!clean) return;
    onChange({
      ...value,
      enabled: true,
      personalStories: [clean, ...(value.personalStories || [])].slice(0, 8),
    });
    setNewStory("");
  };

  const handleRemoveStory = (idx: number) => {
    onChange({
      ...value,
      personalStories: (value.personalStories || []).filter((_, i) => i !== idx),
    });
  };

  return (
    <div className="rounded-xl border border-indigo-200/80 bg-indigo-50/40 p-4 dark:border-indigo-900/60 dark:bg-indigo-950/20">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="flex items-center gap-2.5 text-left"
        >
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-600 text-white shadow-xs">
            <Fingerprint className="h-4 w-4" />
          </span>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-sm font-bold text-gray-900 dark:text-white">
                ADN de Voz del Autor
              </span>
              {value.enabled && value.toneSummary ? (
                <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300">
                  Activo ({value.samplePostsCount || 1} muestras)
                </span>
              ) : (
                <span className="rounded-full bg-gray-200/80 px-2 py-0.5 text-[10px] font-semibold text-gray-600 dark:bg-gray-800 dark:text-gray-300">
                  Sin configurar
                </span>
              )}
            </div>
            <p className="text-xs text-gray-600 dark:text-gray-400">
              Clona tu estilo real de LinkedIn y guarda tus historias para que la IA escriba como tú.
            </p>
          </div>
          {expanded ? (
            <ChevronUp className="ml-1 h-4 w-4 text-gray-500" />
          ) : (
            <ChevronDown className="ml-1 h-4 w-4 text-gray-500" />
          )}
        </button>

        <div className="flex items-center gap-2">
          <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-semibold text-gray-700 dark:text-gray-300">
            <input
              type="checkbox"
              checked={value.enabled}
              onChange={(e) => onChange({ ...value, enabled: e.target.checked })}
              className="h-4 w-4 rounded border-gray-300 text-indigo-600 focus:ring-indigo-500"
            />
            Aplicar mi voz
          </label>
          <button
            type="button"
            onClick={() => void handleCloneVoice()}
            disabled={isAnalyzing}
            className="inline-flex items-center gap-1.5 rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-bold text-white shadow-xs transition hover:bg-indigo-700 disabled:opacity-50"
          >
            {isAnalyzing ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Sparkles className="h-3.5 w-3.5" />
            )}
            Clonar desde LinkedIn
          </button>
        </div>
      </div>

      {feedback && (
        <p
          className={`mt-2.5 rounded-lg px-3 py-1.5 text-xs font-medium ${
            feedback.type === "ok"
              ? "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300"
              : "bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300"
          }`}
        >
          {feedback.msg}
        </p>
      )}

      {expanded && (
        <div className="mt-4 grid grid-cols-1 gap-4 border-t border-indigo-200/70 pt-4 dark:border-indigo-900/60 lg:grid-cols-2">
          <div className="space-y-3">
            <div>
              <label className="mb-1 block text-xs font-semibold text-gray-700 dark:text-gray-300">
                Tono y personalidad
              </label>
              <textarea
                rows={2}
                value={value.toneSummary}
                onChange={(e) => onChange({ ...value, toneSummary: e.target.value })}
                placeholder="Ej: Directo, práctico, con experiencias reales de agencia B2B..."
                className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-xs text-gray-800 focus:border-indigo-500 focus:outline-none dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-gray-700 dark:text-gray-300">
                Estructura y ritmo
              </label>
              <textarea
                rows={2}
                value={value.structureStyle}
                onChange={(e) => onChange({ ...value, structureStyle: e.target.value })}
                placeholder="Ej: Ganchos cortos en 2 líneas, listas con flechas, cierre con pregunta..."
                className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-xs text-gray-800 focus:border-indigo-500 focus:outline-none dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-gray-700 dark:text-gray-300">
                Pegar posts propios de ejemplo (opcional si no tienes posts en Unipile)
              </label>
              <textarea
                rows={3}
                value={manualText}
                onChange={(e) => setManualText(e.target.value)}
                placeholder="Pega 2 o 3 posts tuyos separados por una línea --- y pulsa 'Clonar desde LinkedIn'"
                className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-xs text-gray-800 focus:border-indigo-500 focus:outline-none dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100"
              />
            </div>
          </div>

          <div className="space-y-3">
            <div>
              <label className="mb-1 block text-xs font-semibold text-gray-700 dark:text-gray-300">
                Mis Historias y Casos de Éxito (memoria personal)
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={newStory}
                  onChange={(e) => setNewStory(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), handleAddStory())}
                  placeholder="Ej: Ayudamos a un SaaS a pasar de 3 a 18 demos/mes..."
                  className="flex-1 rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs text-gray-800 focus:border-indigo-500 focus:outline-none dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100"
                />
                <button
                  type="button"
                  onClick={handleAddStory}
                  className="inline-flex items-center gap-1 rounded-lg border border-indigo-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-50 dark:border-indigo-800 dark:bg-gray-900 dark:text-indigo-300"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Añadir
                </button>
              </div>
              <ul className="mt-2 space-y-1.5">
                {(value.personalStories || []).map((story, idx) => (
                  <li
                    key={`${idx}-${story.slice(0, 12)}`}
                    className="flex items-start justify-between gap-2 rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 text-xs text-gray-700 dark:border-gray-800 dark:bg-gray-900 dark:text-gray-300"
                  >
                    <span>{story}</span>
                    <button
                      type="button"
                      onClick={() => handleRemoveStory(idx)}
                      className="text-gray-400 hover:text-rose-600"
                      aria-label="Eliminar historia"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </li>
                ))}
                {(value.personalStories || []).length === 0 && (
                  <li className="text-[11px] text-gray-500">
                    Añade 2–3 logros, anécdotas o casos reales para que el Modelador IA los integre naturalmente.
                  </li>
                )}
              </ul>
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-semibold text-gray-700 dark:text-gray-300">
                  Uso de emojis
                </label>
                <input
                  type="text"
                  value={value.emojiPolicy}
                  onChange={(e) => onChange({ ...value, emojiPolicy: e.target.value })}
                  className="w-full rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-xs text-gray-800 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-gray-700 dark:text-gray-300">
                  Qué evitar
                </label>
                <input
                  type="text"
                  value={value.avoidList}
                  onChange={(e) => onChange({ ...value, avoidList: e.target.value })}
                  className="w-full rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-xs text-gray-800 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-100"
                />
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
