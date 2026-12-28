"use client";

import React, { useEffect, useState } from "react";
import { useLocale } from "next-intl";
import { Link } from "@/i18n/navigation";
import ComponentCard from "@/components/common/ComponentCard";
import { getAuthorVoiceDna, saveAuthorVoiceDna } from "@/lib/viral-posts/voice-dna";
import {
  Check,
  Copy,
  Loader2,
  PanelTop,
  Sparkles,
  UserCheck,
  ArrowRight,
  Star,
} from "lucide-react";

interface ProfileOptimizationResult {
  headlines: Array<{ label: string; text: string }>;
  bannerCopy: { headline: string; subtitle: string; cta: string };
  aboutSection: string;
  featuredIdeas: Array<{ title: string; description: string }>;
}

interface ProfileOptimizerViewProps {
  accountId?: string;
  accountName?: string;
  accountHeadline?: string;
}

const STORAGE_PREFIX = "inhubflow_profile_optimizer_v1_";

export default function ProfileOptimizerView({
  accountId,
  accountName,
  accountHeadline,
}: ProfileOptimizerViewProps = {}) {
  const storageKey = `${STORAGE_PREFIX}${accountId || "default"}`;
  const locale = useLocale();
  const [roleOrNiche, setRoleOrNiche] = useState("");
  const [targetAudience, setTargetAudience] = useState("");
  const [coreOffer, setCoreOffer] = useState("");
  const [proofMetrics, setProofMetrics] = useState("");
  const [uniqueMethod, setUniqueMethod] = useState("");
  const [result, setResult] = useState<ProfileOptimizationResult | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [syncedToVoice, setSyncedToVoice] = useState(false);

  useEffect(() => {
    setSyncedToVoice(false);
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw) {
        const saved = JSON.parse(raw);
        setRoleOrNiche(saved?.inputs?.roleOrNiche || accountHeadline || "");
        setTargetAudience(saved?.inputs?.targetAudience || "");
        setCoreOffer(saved?.inputs?.coreOffer || "");
        setProofMetrics(saved?.inputs?.proofMetrics || "");
        setUniqueMethod(saved?.inputs?.uniqueMethod || "");
        setResult(saved?.result || null);
        return;
      }
    } catch {}
    setRoleOrNiche(accountHeadline || "");
    setTargetAudience("");
    setCoreOffer("");
    setProofMetrics("");
    setUniqueMethod("");
    setResult(null);
  }, [storageKey, accountHeadline]);

  const handleCopy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 1800);
    } catch {}
  };

  const handleGenerate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setIsLoading(true);
    try {
      const inputs = { roleOrNiche, targetAudience, coreOffer, proofMetrics, uniqueMethod };
      const res = await fetch("/api/ai/optimize-profile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...inputs, language: locale }),
      });
      const data = await res.json();
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || "No se pudo generar la optimización.");
      }
      setResult(data.result);
      try {
        localStorage.setItem(storageKey, JSON.stringify({ inputs, result: data.result }));
      } catch {}

      // Sincronizar automáticamente posicionamiento con el ADN de Voz de esta cuenta
      const positioningLines = [
        coreOffer ? `Oferta/Promesa: ${coreOffer}` : "",
        proofMetrics ? `Prueba social: ${proofMetrics}` : "",
        uniqueMethod ? `Método propio: ${uniqueMethod}` : "",
      ].filter(Boolean);
      if (positioningLines.length > 0) {
        const currentDna = getAuthorVoiceDna(accountId);
        const summary = positioningLines.join(" · ");
        const stories = Array.isArray(currentDna.personalStories)
          ? currentDna.personalStories
          : [];
        if (!stories.includes(summary)) {
          saveAuthorVoiceDna(accountId, {
            ...currentDna,
            enabled: currentDna.enabled || Boolean(currentDna.toneSummary),
            authorName: currentDna.authorName || accountName,
            personalStories: [summary, ...stories].slice(0, 8),
          });
          setSyncedToVoice(true);
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error inesperado.");
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
      {/* Formulario Izquierdo */}
      <div className="xl:col-span-5">
        <ComponentCard title="Tu Perfil como Landing Page (IA)">
          <form onSubmit={handleGenerate} className="space-y-4">
            <p className="text-xs text-gray-500 dark:text-gray-400">
              Convierte tu perfil de LinkedIn en una página de conversión usando la fórmula{" "}
              <strong className="text-gray-800 dark:text-gray-200">
                Prueba + Promesa + Para quién
              </strong>
              .
            </p>

            <div>
              <label className="mb-1 block text-xs font-semibold text-gray-700 dark:text-gray-300">
                Tu rol o nicho principal
              </label>
              <input
                type="text"
                value={roleOrNiche}
                onChange={(e) => setRoleOrNiche(e.target.value)}
                placeholder="Ej: Consultor de ventas B2B y Social Selling"
                className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-xs text-gray-900 focus:border-[#0099ff] focus:outline-none dark:border-gray-700 dark:bg-gray-900 dark:text-white"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-gray-700 dark:text-gray-300">
                ¿A quién ayudas? (Audiencia ideal / ICP)
              </label>
              <input
                type="text"
                value={targetAudience}
                onChange={(e) => setTargetAudience(e.target.value)}
                placeholder="Ej: Fundadores SaaS y directores comerciales B2B"
                className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-xs text-gray-900 focus:border-[#0099ff] focus:outline-none dark:border-gray-700 dark:bg-gray-900 dark:text-white"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-gray-700 dark:text-gray-300">
                Promesa / Transformación que entregas
              </label>
              <textarea
                rows={2}
                value={coreOffer}
                onChange={(e) => setCoreOffer(e.target.value)}
                placeholder="Ej: Conseguir 15–25 reuniones calificadas al mes sin cold email masivo"
                className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-xs text-gray-900 focus:border-[#0099ff] focus:outline-none dark:border-gray-700 dark:bg-gray-900 dark:text-white"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-gray-700 dark:text-gray-300">
                Prueba social / Métricas / Credenciales
              </label>
              <input
                type="text"
                value={proofMetrics}
                onChange={(e) => setProofMetrics(e.target.value)}
                placeholder="Ej: +40 empresas B2B asesoradas · +$2M en pipeline generado"
                className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-xs text-gray-900 focus:border-[#0099ff] focus:outline-none dark:border-gray-700 dark:bg-gray-900 dark:text-white"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-gray-700 dark:text-gray-300">
                Nombre de tu método o sistema (opcional)
              </label>
              <input
                type="text"
                value={uniqueMethod}
                onChange={(e) => setUniqueMethod(e.target.value)}
                placeholder="Ej: Sistema Signal-to-Pipeline en 3 pasos"
                className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-xs text-gray-900 focus:border-[#0099ff] focus:outline-none dark:border-gray-700 dark:bg-gray-900 dark:text-white"
              />
            </div>

            {error && (
              <p className="rounded-lg bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700 dark:bg-rose-950/40 dark:text-rose-300">
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={isLoading}
              className="flex w-full items-center justify-center gap-2 rounded-lg bg-[#0099ff] px-4 py-2.5 text-xs font-bold text-white shadow-sm transition hover:bg-[#0082db] disabled:opacity-50"
            >
              {isLoading ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Sparkles className="h-4 w-4" />
              )}
              <span>{isLoading ? "Optimizando perfil..." : "Optimizar Perfil con IA"}</span>
            </button>

            {syncedToVoice && (
              <p className="rounded-lg bg-emerald-50 px-3 py-2 text-[11px] font-medium text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300">
                ✓ Posicionamiento sincronizado con el ADN de Voz de {accountName || "esta cuenta"}.
              </p>
            )}
          </form>
        </ComponentCard>
      </div>

      {/* Resultados Derecha */}
      <div className="space-y-5 xl:col-span-7">
        {!result ? (
          <div className="flex h-full min-h-[360px] flex-col items-center justify-center rounded-xl border border-dashed border-gray-300 bg-white/70 p-8 text-center dark:border-gray-700 dark:bg-gray-900/40">
            <UserCheck className="mb-3 h-10 w-10 text-[#0099ff]" />
            <h3 className="text-sm font-bold text-gray-800 dark:text-white">
              Listo para optimizar tu perfil de LinkedIn
            </h3>
            <p className="mt-1 max-w-md text-xs text-gray-500 dark:text-gray-400">
              Completa tus datos a la izquierda y recibirás 3 opciones de Titular, copy para tu Banner 4:1,
              tu sección &ldquo;Acerca de&rdquo; en formato landing page y 3 ideas para Destacados.
            </p>
          </div>
        ) : (
          <>
            {/* Titulares */}
            <ComponentCard title="1. Opciones de Titular (Prueba + Promesa + Para quién)">
              <div className="space-y-3">
                {result.headlines.map((h, idx) => {
                  const key = `hl-${idx}`;
                  return (
                    <div
                      key={key}
                      className="rounded-lg border border-gray-200 bg-gray-50/70 p-3 dark:border-gray-800 dark:bg-gray-800/40"
                    >
                      <div className="mb-1 flex items-center justify-between gap-2">
                        <span className="text-[11px] font-bold uppercase tracking-wide text-[#0099ff]">
                          {h.label}
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleCopy(key, h.text)}
                          className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[11px] font-semibold text-gray-600 hover:bg-gray-200 dark:text-gray-300 dark:hover:bg-gray-700"
                        >
                          {copiedKey === key ? (
                            <Check className="h-3 w-3 text-emerald-600" />
                          ) : (
                            <Copy className="h-3 w-3" />
                          )}
                          {copiedKey === key ? "Copiado" : "Copiar"}
                        </button>
                      </div>
                      <p className="text-xs font-medium text-gray-900 dark:text-gray-100">
                        {h.text}
                      </p>
                    </div>
                  );
                })}
              </div>
            </ComponentCard>

            {/* Banner Copy + Link directo al Visual Editor */}
            <ComponentCard title="2. Textos para tu Banner de Perfil (1584 × 396 · 4:1)">
              <div className="rounded-lg border border-blue-200 bg-slate-900 p-5 text-white dark:border-blue-900/50">
                <p className="text-base font-extrabold">{result.bannerCopy.headline}</p>
                <p className="mt-1 text-xs text-slate-300">{result.bannerCopy.subtitle}</p>
                {result.bannerCopy.cta && (
                  <span className="mt-3 inline-block rounded-full bg-[#0099ff] px-3 py-1 text-[11px] font-bold">
                    {result.bannerCopy.cta}
                  </span>
                )}
              </div>
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() =>
                    void handleCopy(
                      "banner",
                      `${result.bannerCopy.headline}\n${result.bannerCopy.subtitle}\n${result.bannerCopy.cta}`
                    )
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg border border-gray-300 px-3 py-1.5 text-xs font-semibold text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-200 dark:hover:bg-gray-800"
                >
                  {copiedKey === "banner" ? (
                    <Check className="h-3.5 w-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  {copiedKey === "banner" ? "Copiado" : "Copiar texto del banner"}
                </button>
                <Link
                  href="/visual-editor"
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#0099ff] px-3.5 py-1.5 text-xs font-bold text-white hover:bg-[#0082db]"
                >
                  <PanelTop className="h-3.5 w-3.5" />
                  Diseñar Banner 4:1 en Editor Visual
                  <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              </div>
            </ComponentCard>

            {/* Sección Acerca de */}
            <ComponentCard title="3. Sección 'Acerca de' (Estructura Landing Page)">
              <div className="flex justify-end mb-2">
                <button
                  type="button"
                  onClick={() => void handleCopy("about", result.aboutSection)}
                  className="inline-flex items-center gap-1 rounded-lg border border-gray-300 px-2.5 py-1 text-xs font-semibold text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-200 dark:hover:bg-gray-800"
                >
                  {copiedKey === "about" ? (
                    <Check className="h-3.5 w-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                  {copiedKey === "about" ? "Copiado" : "Copiar 'Acerca de'"}
                </button>
              </div>
              <div className="whitespace-pre-wrap rounded-lg border border-gray-200 bg-gray-50/70 p-4 text-xs leading-relaxed text-gray-800 dark:border-gray-800 dark:bg-gray-800/40 dark:text-gray-200">
                {result.aboutSection}
              </div>
            </ComponentCard>

            {/* Ideas para Destacados */}
            <ComponentCard title="4. Qué poner en tu Sección Destacados">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                {result.featuredIdeas.map((idea, idx) => (
                  <div
                    key={idx}
                    className="rounded-lg border border-gray-200 bg-gray-50/70 p-3 dark:border-gray-800 dark:bg-gray-800/40"
                  >
                    <div className="mb-1 flex items-center gap-1.5 text-xs font-bold text-gray-900 dark:text-white">
                      <Star className="h-3.5 w-3.5 text-amber-500" />
                      <span>{idea.title}</span>
                    </div>
                    <p className="text-[11px] leading-snug text-gray-600 dark:text-gray-300">
                      {idea.description}
                    </p>
                  </div>
                ))}
              </div>
            </ComponentCard>
          </>
        )}
      </div>
    </div>
  );
}
