"use client";

import React, { useMemo, useRef, useState } from "react";
import PageBreadcrumb from "@/components/common/PageBreadCrumb";
import { Link } from "@/i18n/navigation";
import { useAuth } from "@/context/AuthContext";
import {
  COUNTRIES_LIST,
  SAMPLE_TITLES,
  SAMPLE_INDUSTRIES,
  toggleOrAppendPill,
  isPillActive,
} from "@/lib/lead-finder/constants";
import { buildXRayQuery } from "@/lib/lead-finder/query";
import {
  getJobTitleSuggestions,
  type TitleSuggestion,
} from "@/lib/lead-finder/suggestions";
import {
  Search,
  Sparkles,
  ShieldCheck,
  MapPin,
  Briefcase,
  Building2,
  ExternalLink,
  Mail,
  Phone,
  CheckCircle2,
  AlertTriangle,
  Loader2,
  X,
  ArrowRight,
  ListChecks,
  Copy,
} from "lucide-react";

interface DiscoveredLead {
  linkedinUrl: string;
  fullName: string;
  firstName: string | null;
  lastName: string | null;
  title: string | null;
  company: string | null;
  location: string | null;
  email: string | null;
  phone: string | null;
  profileImageUrl: string | null;
  summary: string | null;
}

export default function LeadFinderPage() {
  const { isSuperAdmin } = useAuth();

  const [title, setTitle] = useState("");
  const [strictTitle, setStrictTitle] = useState(true);
  const [excludeExisting, setExcludeExisting] = useState(true);
  const [showSimilarJobs, setShowSimilarJobs] = useState(true);
  const [country, setCountry] = useState("Brasil");
  const [city, setCity] = useState("");
  const [company, setCompany] = useState("");
  const [limit, setLimit] = useState(25);
  const [listName, setListName] = useState("");

  const [isSearching, setIsSearching] = useState(false);
  const [progressMessage, setProgressMessage] = useState("");
  const [progressPercent, setProgressPercent] = useState(0);
  const [leads, setLeads] = useState<DiscoveredLead[]>([]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedQuery, setCopiedQuery] = useState(false);
  const [completedResult, setCompletedResult] = useState<{
    listId: string;
    listName: string;
    totalFound: number;
    importedCount: number;
    updatedCount: number;
    skippedProtectedCount?: number;
  } | null>(null);

  const [showSynonymsModal, setShowSynonymsModal] = useState(false);
  const [suggestionsData, setSuggestionsData] = useState<{
    primary: string;
    suggestions: TitleSuggestion[];
  }>({ primary: "", suggestions: [] });
  const [selectedSynonyms, setSelectedSynonyms] = useState<string[]>([]);

  const abortControllerRef = useRef<AbortController | null>(null);

  const selectedCountryOption =
    COUNTRIES_LIST.find((c) => c.name === country) || COUNTRIES_LIST[0];

  const effectiveLoc = useMemo(
    () =>
      [city.trim(), country !== "Global / Todos" ? country : ""]
        .filter(Boolean)
        .join(", "),
    [city, country]
  );

  const currentQueryObj = useMemo(
    () =>
      buildXRayQuery({
        title: title.trim(),
        country: country !== "Global / Todos" ? country : "",
        city: city.trim(),
        location: effectiveLoc,
        company: company.trim(),
        strictTitle,
        showSimilarJobs,
      }),
    [title, country, city, effectiveLoc, company, strictTitle, showSimilarJobs]
  );

  const titleTokens = useMemo(
    () =>
      title
        .split(/[,;/|]+|\b(?:or|o)\b/i)
        .map((s) => s.trim())
        .filter(Boolean),
    [title]
  );

  const handlePillClick = (st: string) => {
    const active = isPillActive(title, st);
    if (!active && titleTokens.length >= 4) {
      setErrorMsg("Máximo 4 cargos por búsqueda. Deselecciona uno antes de agregar otro.");
      return;
    }
    setErrorMsg(null);
    setTitle(toggleOrAppendPill(title, st));
  };

  const handleOpenSynonyms = () => {
    if (!title.trim()) {
      setErrorMsg("Ingresa primero un cargo para sugerir sinónimos.");
      return;
    }
    setErrorMsg(null);
    const data = getJobTitleSuggestions(title);
    setSuggestionsData(data);
    const currentTokens = title
      .split(/[,;/|]+/)
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);
    const availableSlots = Math.max(4 - currentTokens.length, 1);
    const preselected = data.suggestions
      .filter((s) => !currentTokens.includes(s.term.toLowerCase()))
      .slice(0, availableSlots)
      .map((s) => s.term);
    setSelectedSynonyms(preselected);
    setShowSynonymsModal(true);
  };

  const handleApplySynonyms = () => {
    const merged = [
      ...titleTokens,
      ...selectedSynonyms.filter(
        (syn) => !titleTokens.some((t) => t.toLowerCase() === syn.toLowerCase())
      ),
    ].slice(0, 4);
    setTitle(merged.join(", "));
    setShowSynonymsModal(false);
  };

  const handleCancelSearch = () => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    setIsSearching(false);
    setProgressMessage("Búsqueda cancelada.");
  };

  const handleStartSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSearching) return;

    if (!title.trim() && !effectiveLoc && !company.trim()) {
      setErrorMsg("Ingresa al menos un criterio (Cargo, Ubicación o Empresa/Industria).");
      return;
    }

    setErrorMsg(null);
    setCompletedResult(null);
    setLeads([]);
    setIsSearching(true);
    setProgressPercent(5);
    setProgressMessage("Conectando con el motor X-Ray LinkedIn Search...");

    const controller = new AbortController();
    abortControllerRef.current = controller;

    try {
      const res = await fetch("/api/lead-finder/search", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "text/event-stream",
        },
        signal: controller.signal,
        body: JSON.stringify({
          title: title.trim(),
          country: country !== "Global / Todos" ? country : "",
          city: city.trim(),
          location: effectiveLoc,
          company: company.trim(),
          limit,
          listName: listName.trim() || undefined,
          strictTitle,
          excludeExisting,
          showSimilarJobs,
          stream: true,
        }),
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setErrorMsg(data.error || `Error HTTP ${res.status}`);
        setIsSearching(false);
        return;
      }

      const reader = res.body?.getReader();
      if (!reader) {
        setErrorMsg("El servidor no devolvió un flujo de eventos válido.");
        setIsSearching(false);
        return;
      }

      const decoder = new TextDecoder();
      let buffer = "";

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const blocks = buffer.split("\n\n");
        buffer = blocks.pop() || "";

        for (const block of blocks) {
          const lines = block.split("\n");
          let eventName = "message";
          let dataStr = "";
          for (const line of lines) {
            if (line.startsWith("event:")) eventName = line.slice(6).trim();
            if (line.startsWith("data:")) dataStr += line.slice(5).trim();
          }
          if (!dataStr) continue;

          try {
            const payload = JSON.parse(dataStr);
            if (eventName === "progress") {
              setProgressMessage(payload.message || "Buscando prospectos...");
              const pct = Math.min(
                95,
                Math.max(10, Math.round(((payload.totalFound || 0) / Math.max(1, limit)) * 90) + 5)
              );
              setProgressPercent(pct);
            } else if (eventName === "lead" && payload?.linkedinUrl) {
              setLeads((prev) => {
                if (prev.some((p) => p.linkedinUrl === payload.linkedinUrl)) return prev;
                return [...prev, payload];
              });
            } else if (eventName === "saving") {
              setProgressPercent(96);
              setProgressMessage(payload.message || "Guardando lista en Leads & CRM...");
            } else if (eventName === "complete") {
              setProgressPercent(100);
              setProgressMessage(
                payload.totalFound > 0
                  ? `Listo: ${payload.totalFound} prospectos guardados en "${payload.listName}".`
                  : "No se encontraron prospectos nuevos con esos criterios."
              );
              setCompletedResult({
                listId: payload.listId || "",
                listName: payload.listName || "",
                totalFound: payload.totalFound || 0,
                importedCount: payload.importedCount || 0,
                updatedCount: payload.updatedCount || 0,
                skippedProtectedCount: Number(payload.skippedProtectedCount || 0),
              });

              // Sincronizar caché local de Leads y Listas para reflejo inmediato
              try {
                if (payload.list) {
                  const rawLists = localStorage.getItem("inhubflow_leads_lists");
                  const existingLists = rawLists ? JSON.parse(rawLists) : [];
                  const nextLists = Array.isArray(existingLists)
                    ? [payload.list, ...existingLists.filter((l: any) => l.id !== payload.list.id)]
                    : [payload.list];
                  localStorage.setItem("inhubflow_leads_lists", JSON.stringify(nextLists));
                  localStorage.setItem("inhubflow_lead_lists", JSON.stringify(nextLists));
                }
                if (Array.isArray(payload.leads) && payload.leads.length > 0) {
                  const rawLeads = localStorage.getItem("inhubflow_leads_360");
                  const existingLeads = rawLeads ? JSON.parse(rawLeads) : [];
                  const map = new Map<string, any>();
                  if (Array.isArray(existingLeads)) {
                    for (const item of existingLeads) {
                      if (item?.id) map.set(item.id, item);
                    }
                  }
                  for (const item of payload.leads) {
                    if (item?.id) map.set(item.id, item);
                  }
                  localStorage.setItem(
                    "inhubflow_leads_360",
                    JSON.stringify(Array.from(map.values()))
                  );
                }
                window.dispatchEvent(new Event("storage"));
              } catch {}
            } else if (eventName === "error") {
              setErrorMsg(payload.error || "Error durante la búsqueda.");
            }
          } catch {
            // ignore partial JSON
          }
        }
      }
    } catch (err: unknown) {
      if ((err as { name?: string })?.name !== "AbortError") {
        setErrorMsg(err instanceof Error ? err.message : "Error de red al consultar Lead Finder.");
      }
    } finally {
      setIsSearching(false);
      abortControllerRef.current = null;
    }
  };

  if (!isSuperAdmin) {
    return (
      <div className="w-full space-y-6">
        <PageBreadcrumb pageTitle="Lead Finder" />
        <div className="rounded-lg border border-gray-300 bg-white p-8 text-center dark:border-gray-800 dark:bg-gray-900">
          <ShieldCheck className="mx-auto mb-3 size-10 text-indigo-500" />
          <h2 className="text-lg font-bold text-gray-900 dark:text-white">
            Acceso exclusivo de SuperAdmin
          </h2>
          <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
            Esta herramienta de búsqueda inteligente X-Ray está reservada exclusivamente para la cuenta maestra de plataforma.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full space-y-6">
      <PageBreadcrumb pageTitle="Lead Finder" />

      <div className="w-full rounded-lg border border-gray-300 bg-white px-6 py-5 dark:border-gray-800 dark:bg-white/3">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h3 className="text-base font-medium text-gray-800 dark:text-white/90">
              Búsqueda Inteligente de Prospectos (X-Ray)
            </h3>
            <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
              Capta prospectos calificados de LinkedIn vía Google X-Ray sin exponer tus cuentas conectadas y crea listas listas para campañas.
            </p>
          </div>
        </div>
      </div>

      {errorMsg && (
        <div className="flex items-center gap-2 rounded-lg border border-red-300 bg-red-50 px-4 py-3 text-xs font-medium text-red-700 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300">
          <AlertTriangle className="size-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {completedResult && completedResult.listId && (
        <div className="flex flex-col gap-3 rounded-lg border border-emerald-300 bg-emerald-50 p-4 sm:flex-row sm:items-center sm:justify-between dark:border-emerald-900 dark:bg-emerald-950/30">
          <div className="flex items-center gap-2.5">
            <CheckCircle2 className="size-5 shrink-0 text-emerald-600" />
            <div className="text-xs">
              <p className="font-bold text-emerald-900 dark:text-emerald-200">
                Lista creada: {completedResult.listName}
              </p>
              <p className="text-emerald-700 dark:text-emerald-400">
                {completedResult.importedCount} nuevos · {completedResult.updatedCount} actualizados · Fuente: Lead Finder
                {completedResult.skippedProtectedCount && completedResult.skippedProtectedCount > 0
                  ? ` · ${completedResult.skippedProtectedCount} omitidos automáticamente por estar ya en campaña o en el Kanban de tu equipo`
                  : ""}
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Link
              href={`/leads/lists/${encodeURIComponent(completedResult.listId)}`}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
            >
              <ListChecks className="size-3.5" />
              Ver Lista en Leads
            </Link>
            <Link
              href={`/campaigns?listId=${encodeURIComponent(completedResult.listId)}`}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0099ff] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#0088e6]"
            >
              Lanzar Campaña
              <ArrowRight className="size-3.5" />
            </Link>
          </div>
        </div>
      )}

      {/* Formulario de Búsqueda */}
      <form
        onSubmit={handleStartSearch}
        className="rounded-lg border border-gray-300 bg-white p-6 shadow-theme-xs dark:border-gray-800 dark:bg-gray-900 space-y-5"
      >
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {/* Cargo */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="flex items-center gap-1.5 text-xs font-semibold text-gray-700 dark:text-gray-300">
                <Briefcase className="size-3.5 text-[#0099ff]" />
                Cargo / Puesto objetivo (máx. 4)
              </label>
              <button
                type="button"
                onClick={handleOpenSynonyms}
                className="inline-flex items-center gap-1 text-xs font-semibold text-indigo-600 hover:underline dark:text-indigo-400"
              >
                <Sparkles className="size-3" />
                Sugerir sinónimos
              </button>
            </div>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Ej: Director Comercial, CEO, Founder"
              className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2.5 text-xs text-gray-900 focus:border-[#0099ff] focus:outline-hidden dark:border-gray-700 dark:bg-gray-950 dark:text-white"
            />
            <div className="flex flex-wrap gap-1.5">
              {SAMPLE_TITLES.map((st) => {
                const active = isPillActive(title, st);
                return (
                  <button
                    key={st}
                    type="button"
                    onClick={() => handlePillClick(st)}
                    className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
                      active
                        ? "bg-[#0099ff] text-white"
                        : "border border-gray-200 bg-gray-50 text-gray-600 hover:bg-gray-100 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-300"
                    }`}
                  >
                    {st}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Empresa / Industria */}
          <div className="space-y-2">
            <label className="flex items-center gap-1.5 text-xs font-semibold text-gray-700 dark:text-gray-300">
              <Building2 className="size-3.5 text-[#0099ff]" />
              Empresa o Industria (opcional)
            </label>
            <input
              type="text"
              value={company}
              onChange={(e) => setCompany(e.target.value)}
              placeholder="Ej: SaaS, Inmobiliaria, Agencia B2B"
              className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2.5 text-xs text-gray-900 focus:border-[#0099ff] focus:outline-hidden dark:border-gray-700 dark:bg-gray-950 dark:text-white"
            />
            <div className="flex flex-wrap gap-1.5">
              {SAMPLE_INDUSTRIES.map((ind) => {
                const active = company.trim().toLowerCase() === ind.toLowerCase();
                return (
                  <button
                    key={ind}
                    type="button"
                    onClick={() => setCompany(active ? "" : ind)}
                    className={`rounded-full px-2.5 py-1 text-[11px] font-medium transition ${
                      active
                        ? "bg-indigo-600 text-white"
                        : "border border-gray-200 bg-gray-50 text-gray-600 hover:bg-gray-100 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-300"
                    }`}
                  >
                    {ind}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* País, Ciudad, Límite y Nombre de Lista */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <label className="mb-1 flex items-center gap-1.5 text-xs font-semibold text-gray-700 dark:text-gray-300">
              <MapPin className="size-3.5 text-[#0099ff]" />
              País
            </label>
            <select
              value={country}
              onChange={(e) => {
                setCountry(e.target.value);
                setCity("");
              }}
              className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2.5 text-xs text-gray-900 focus:border-[#0099ff] focus:outline-hidden dark:border-gray-700 dark:bg-gray-950 dark:text-white"
            >
              {COUNTRIES_LIST.map((c) => (
                <option key={c.code} value={c.name}>
                  {c.flag} {c.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-gray-700 dark:text-gray-300">
              Ciudad (opcional)
            </label>
            <input
              type="text"
              value={city}
              onChange={(e) => setCity(e.target.value)}
              placeholder={selectedCountryOption.popularCities[0] || "Ej: São Paulo"}
              className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2.5 text-xs text-gray-900 focus:border-[#0099ff] focus:outline-hidden dark:border-gray-700 dark:bg-gray-950 dark:text-white"
            />
            {selectedCountryOption.popularCities.length > 0 && (
              <div className="mt-1.5 flex flex-wrap gap-1">
                {selectedCountryOption.popularCities.slice(0, 3).map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setCity(city === c ? "" : c)}
                    className={`rounded px-2 py-0.5 text-[10px] font-medium ${
                      city === c
                        ? "bg-[#0099ff] text-white"
                        : "bg-gray-100 text-gray-600 hover:bg-gray-200 dark:bg-gray-800 dark:text-gray-300"
                    }`}
                  >
                    {c}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-gray-700 dark:text-gray-300">
              Límite de prospectos
            </label>
            <select
              value={limit}
              onChange={(e) => setLimit(Number(e.target.value))}
              className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2.5 text-xs text-gray-900 focus:border-[#0099ff] focus:outline-hidden dark:border-gray-700 dark:bg-gray-950 dark:text-white"
            >
              {[10, 25, 50, 100, 150, 250].map((n) => (
                <option key={n} value={n}>
                  Hasta {n} prospectos
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1 block text-xs font-semibold text-gray-700 dark:text-gray-300">
              Nombre de la Lista (opcional)
            </label>
            <input
              type="text"
              value={listName}
              onChange={(e) => setListName(e.target.value)}
              placeholder="Autogenerado si queda vacío"
              className="w-full rounded-lg border border-gray-300 bg-white px-3 py-2.5 text-xs text-gray-900 focus:border-[#0099ff] focus:outline-hidden dark:border-gray-700 dark:bg-gray-950 dark:text-white"
            />
          </div>
        </div>

        {/* Opciones y Vista Previa X-Ray */}
        <div className="flex flex-wrap items-center gap-5 border-t border-gray-200 pt-4 text-xs dark:border-gray-800">
          <label className="inline-flex items-center gap-2 text-gray-700 dark:text-gray-300 cursor-pointer">
            <input
              type="checkbox"
              checked={strictTitle}
              onChange={(e) => setStrictTitle(e.target.checked)}
              className="rounded border-gray-300 text-[#0099ff]"
            />
            Filtro estricto de cargo
          </label>
          <label className="inline-flex items-center gap-2 text-gray-700 dark:text-gray-300 cursor-pointer">
            <input
              type="checkbox"
              checked={excludeExisting}
              onChange={(e) => setExcludeExisting(e.target.checked)}
              className="rounded border-gray-300 text-[#0099ff]"
            />
            Anti-colisión (excluir leads existentes)
          </label>
          <label className="inline-flex items-center gap-2 text-gray-700 dark:text-gray-300 cursor-pointer">
            <input
              type="checkbox"
              checked={showSimilarJobs}
              onChange={(e) => setShowSimilarJobs(e.target.checked)}
              className="rounded border-gray-300 text-[#0099ff]"
            />
            Expandir con cargos similares
          </label>
        </div>

        {currentQueryObj.query && (
          <div className="flex items-center justify-between gap-2 rounded-lg border border-gray-200 bg-gray-50 px-3 py-2 text-[11px] font-mono text-gray-600 dark:border-gray-800 dark:bg-gray-950 dark:text-gray-400">
            <span className="truncate">{currentQueryObj.query}</span>
            <button
              type="button"
              onClick={() => {
                navigator.clipboard?.writeText(currentQueryObj.query);
                setCopiedQuery(true);
                setTimeout(() => setCopiedQuery(false), 1800);
              }}
              className="inline-flex shrink-0 items-center gap-1 rounded px-2 py-1 text-[11px] font-sans font-semibold text-gray-700 hover:bg-gray-200 dark:text-gray-300 dark:hover:bg-gray-800"
            >
              <Copy className="size-3" />
              {copiedQuery ? "Copiado" : "Copiar"}
            </button>
          </div>
        )}

        <div className="flex items-center justify-end gap-2.5">
          {isSearching && (
            <button
              type="button"
              onClick={handleCancelSearch}
              className="rounded-lg border border-red-300 px-4 py-2.5 text-xs font-semibold text-red-600 hover:bg-red-50 dark:border-red-900 dark:text-red-400"
            >
              Detener
            </button>
          )}
          <button
            type="submit"
            disabled={isSearching}
            className="inline-flex items-center gap-2 rounded-lg bg-[#0099ff] px-5 py-2.5 text-xs font-semibold text-white shadow-theme-xs transition hover:bg-[#0088e6] disabled:opacity-60"
          >
            {isSearching ? (
              <>
                <Loader2 className="size-4 animate-spin" />
                Buscando prospectos...
              </>
            ) : (
              <>
                <Search className="size-4" />
                Buscar e Importar a Lista
              </>
            )}
          </button>
        </div>
      </form>

      {/* Progreso en Vivo */}
      {(isSearching || progressMessage) && (
        <div className="rounded-lg border border-gray-300 bg-white p-4 shadow-theme-xs dark:border-gray-800 dark:bg-gray-900 space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="font-medium text-gray-700 dark:text-gray-300">
              {progressMessage}
            </span>
            <span className="font-bold text-[#0099ff]">
              {leads.length} / {limit} ({progressPercent}%)
            </span>
          </div>
          <div className="h-2 w-full overflow-hidden rounded-full bg-gray-100 dark:bg-gray-800">
            <div
              className="h-full rounded-full bg-[#0099ff] transition-all duration-300"
              style={{ width: `${progressPercent}%` }}
            />
          </div>
        </div>
      )}

      {/* Tabla de Resultados */}
      <div className="overflow-x-auto rounded-lg border border-gray-300 bg-white shadow-theme-xs dark:border-gray-800 dark:bg-gray-900">
        <div className="flex items-center justify-between border-b border-gray-200 px-5 py-3.5 dark:border-gray-800">
          <h3 className="text-xs font-bold uppercase tracking-wider text-gray-700 dark:text-gray-300">
            Prospectos encontrados ({leads.length})
          </h3>
          <span className="rounded-full bg-indigo-50 px-2.5 py-0.5 text-[11px] font-bold text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300">
            Fuente: Lead Finder
          </span>
        </div>

        <table className="w-full text-left text-xs">
          <thead className="border-b border-gray-200 bg-gray-50/80 text-[11px] uppercase text-gray-500 dark:border-gray-800 dark:bg-gray-800/40">
            <tr>
              <th className="px-5 py-3">Prospecto</th>
              <th className="px-5 py-3">Cargo / Titular</th>
              <th className="px-5 py-3">Empresa</th>
              <th className="px-5 py-3">Ubicación</th>
              <th className="px-5 py-3">Contacto</th>
              <th className="px-5 py-3 text-right">Perfil</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-200 dark:divide-gray-800">
            {leads.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-5 py-10 text-center text-gray-500">
                  Configura los filtros arriba y haz clic en «Buscar e Importar a Lista» para captar prospectos con Google X-Ray.
                </td>
              </tr>
            ) : (
              leads.map((lead) => (
                <tr key={lead.linkedinUrl} className="hover:bg-gray-50/60 dark:hover:bg-gray-800/30">
                  <td className="px-5 py-3 font-semibold text-gray-900 dark:text-white">
                    {lead.fullName}
                  </td>
                  <td className="max-w-xs truncate px-5 py-3 text-gray-600 dark:text-gray-300">
                    {lead.title || "—"}
                  </td>
                  <td className="px-5 py-3 text-gray-600 dark:text-gray-300">
                    {lead.company || "—"}
                  </td>
                  <td className="px-5 py-3 text-gray-500">
                    {lead.location || "—"}
                  </td>
                  <td className="px-5 py-3">
                    <div className="flex flex-col gap-0.5 text-[11px] text-gray-500">
                      {lead.email && (
                        <span className="inline-flex items-center gap-1 text-emerald-600">
                          <Mail className="size-3" /> {lead.email}
                        </span>
                      )}
                      {lead.phone && (
                        <span className="inline-flex items-center gap-1 text-blue-600">
                          <Phone className="size-3" /> {lead.phone}
                        </span>
                      )}
                      {!lead.email && !lead.phone && <span>—</span>}
                    </div>
                  </td>
                  <td className="px-5 py-3 text-right">
                    <a
                      href={lead.linkedinUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 rounded-lg border border-gray-300 px-2.5 py-1 text-[11px] font-semibold text-[#0099ff] hover:bg-gray-50 dark:border-gray-700"
                    >
                      LinkedIn
                      <ExternalLink className="size-3" />
                    </a>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Modal de Sinónimos */}
      {showSynonymsModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs">
          <div className="w-full max-w-md rounded-lg border border-gray-300 bg-white p-5 shadow-xl dark:border-gray-800 dark:bg-gray-900">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-bold text-gray-900 dark:text-white">
                Sinónimos recomendados para «{suggestionsData.primary}»
              </h4>
              <button
                type="button"
                onClick={() => setShowSynonymsModal(false)}
                className="rounded p-1 text-gray-400 hover:bg-gray-100"
              >
                <X className="size-4" />
              </button>
            </div>
            <p className="mt-1 text-xs text-gray-500">
              Selecciona hasta completar 4 cargos en tu búsqueda:
            </p>
            <div className="mt-4 flex flex-wrap gap-2">
              {suggestionsData.suggestions.map((s) => {
                const checked = selectedSynonyms.includes(s.term);
                return (
                  <button
                    key={s.term}
                    type="button"
                    onClick={() =>
                      setSelectedSynonyms((prev) =>
                        prev.includes(s.term)
                          ? prev.filter((x) => x !== s.term)
                          : [...prev, s.term]
                      )
                    }
                    className={`rounded-full px-3 py-1 text-xs font-medium transition ${
                      checked
                        ? "bg-indigo-600 text-white"
                        : "border border-gray-200 bg-gray-50 text-gray-700 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-300"
                    }`}
                  >
                    {s.term}
                  </button>
                );
              })}
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowSynonymsModal(false)}
                className="rounded-lg border border-gray-200 px-3.5 py-2 text-xs font-medium text-gray-600 dark:border-gray-700 dark:text-gray-300"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleApplySynonyms}
                className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700"
              >
                Aplicar sinónimos
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
