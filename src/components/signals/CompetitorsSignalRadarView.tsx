"use client";

import ComponentCard from "@/components/common/ComponentCard";
import PageBreadcrumb from "@/components/common/PageBreadCrumb";
import HarvestQueueBanner from "@/components/signals/HarvestQueueBanner";
import { extractIdentifier } from "@/lib/signals/employee-filter";
import { useSignalRadar } from "@/lib/signals/store";
import {
  calculateSignalScore,
  type Level2CompetitorMonitor,
  type ScannedCompetitorPost,
  type SignalLeadItem,
} from "@/lib/signals/types";
import {
  getActiveAccountForUser,
  getVisibleAccountsForUser,
  setActiveAccountId,
  accountMatchesUser,
} from "@/lib/unipile/store";
import type { UnipileAccount } from "@/lib/unipile/types";
import { getOrCreateMonitorList, useLeadsStore } from "@/lib/leads/store";
import type { LeadListGroup } from "@/lib/leads/types";
import { detectLeadLanguage, LANGUAGE_LABELS } from "@/lib/signals/language-detector";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "@/context/AuthContext";
import { useTranslations } from "next-intl";
import { Pencil, X, Link2, ExternalLink, MessageSquarePlus } from "lucide-react";
import ValueCommentModal, { type ValueCommentTargetPost } from "@/components/signals/ValueCommentModal";

export default function CompetitorsSignalRadarView({
  hideBreadcrumb,
}: {
  hideBreadcrumb?: boolean;
} = {}) {
  const { currentUser } = useAuth();
  const t = useTranslations("signals.competitors");
  const tCommon = useTranslations("signals.common");
  const { deleteList, markListMonitorAsDeleted } = useLeadsStore();
  const {
    l2Monitors,
    leads,
    isLoaded,
    addLevel2Monitor,
    updateLevel2Monitor,
    deleteLevel2Monitor,
    toggleLevel2Status,
    recordDiscoveredLeads,
    sanitizeLeadsForMonitor,
  } = useSignalRadar();

  const [editingMonitor, setEditingMonitor] = useState<Level2CompetitorMonitor | null>(null);
  const [expandedCompetitorPosts, setExpandedCompetitorPosts] = useState<Record<string, boolean>>({});
  const [batchLeadLimit, setBatchLeadLimit] = useState<25 | 50 | 100>(50);
  const [selectedBatchSize, setSelectedBatchSize] = useState<Record<string, 25 | 50 | 100>>({});

  // Cuentas de LinkedIn reactivas según el usuario autenticado
  const [availableAccounts, setAvailableAccounts] = useState<any[]>([]);
  const [activeAccount, setActiveAccount] = useState<any>(null);

  useEffect(() => {
    const syncAccounts = () => {
      const visible = getVisibleAccountsForUser(currentUser);
      const active = getActiveAccountForUser(currentUser);
      const ownAccounts = visible.filter(
        (a) =>
          accountMatchesUser(a, currentUser) ||
          (currentUser.role !== "super_admin" && a.ownerId === currentUser.id)
      );
      const accountsList = ownAccounts.length > 0 ? ownAccounts : visible;
      setAvailableAccounts(accountsList);
      setActiveAccount(active);
    };

    syncAccounts();

    fetch("/api/unipile/accounts")
      .then((r) => r.json())
      .then(() => {
        syncAccounts();
      })
      .catch(() => {});

    window.addEventListener("storage", syncAccounts);
    return () => window.removeEventListener("storage", syncAccounts);
  }, [currentUser]);

  // Auto-sanitización retroactiva de leads existentes contra engagement interno
  const [hasSanitizedExisting, setHasSanitizedExisting] = useState(false);
  useEffect(() => {
    if (!isLoaded || hasSanitizedExisting || l2Monitors.length === 0) return;

    let totalPurged = 0;
    for (const comp of l2Monitors) {
      if (comp.excludeAuthorEmployees !== false) {
        const iden = extractIdentifier(comp.competitorUrl);
        const targets = [comp.competitorName, iden].filter(Boolean);
        const purged = sanitizeLeadsForMonitor(comp.id, targets);
        if (purged > 0) {
          totalPurged += purged;
          updateLevel2Monitor(comp.id, {
            leadsIdentifiedCount: Math.max(0, comp.leadsIdentifiedCount - purged),
          });
        }
      }
    }

    if (totalPurged > 0) {
      setScanFeedback({
        type: "success",
        text: `Filtro inteligente aplicado: se depuraron ${totalPurged} perfiles de colaboradores/empleados internos en tus leads guardados.`,
      });
    }

    setHasSanitizedExisting(true);
  }, [isLoaded, l2Monitors, hasSanitizedExisting, sanitizeLeadsForMonitor, updateLevel2Monitor]);

  const router = useRouter();
  const { lists: allLeadLists, leads: crmLeads, importSignalLeads, getOrCreateList } = useLeadsStore();

  const [isAddingCompetitor, setIsAddingCompetitor] = useState(false);
  const [isScanningId, setIsScanningId] = useState<string | null>(null);
  const [commentTargetPost, setCommentTargetPost] = useState<(ValueCommentTargetPost & { topic?: string }) | null>(null);
  const [commentedPostKeys, setCommentedPostKeys] = useState<Set<string>>(new Set());

  const normalizeLocalPostKey = useCallback((raw?: string | null) => {
    const val = String(raw || "").trim();
    if (!val) return "";
    const urnMatch = val.match(/urn:li:(activity|share|ugcPost):(\d+)/i);
    if (urnMatch) return `urn:li:${urnMatch[1].toLowerCase()}:${urnMatch[2]}`;
    const actMatch = val.match(/activity-(\d{10,25})/i);
    if (actMatch) return `urn:li:activity:${actMatch[1]}`;
    const numMatch = val.match(/^(\d{10,25})$/);
    if (numMatch) return `urn:li:activity:${numMatch[1]}`;
    return val.toLowerCase().split("?")[0].replace(/\/+$/, "");
  }, []);

  const isPostCommented = useCallback(
    (post: { id?: string; url?: string }) => {
      const k1 = normalizeLocalPostKey(post.id);
      const k2 = normalizeLocalPostKey(post.url);
      return (k1 && commentedPostKeys.has(k1)) || (k2 && commentedPostKeys.has(k2));
    },
    [commentedPostKeys, normalizeLocalPostKey]
  );

  useEffect(() => {
    const accId = (activeAccount as any)?.unipileAccountId || activeAccount?.id || "";
    const query = accId ? `?accountId=${encodeURIComponent(accId)}` : "";
    fetch(`/api/ai/value-comments${query}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.ok && Array.isArray(data.commentedPostKeys)) {
          setCommentedPostKeys(new Set(data.commentedPostKeys));
        }
      })
      .catch(() => {});
  }, [activeAccount]);
  const [scanFeedback, setScanFeedback] = useState<{ type: "success" | "error"; text: string; listId?: string } | null>(null);

  const getCompetitorLeads = useCallback((monitorId: string, competitorName?: string): SignalLeadItem[] => {
    const rawMatches = leads.filter(
      (l) =>
        l.monitorId === monitorId ||
        (competitorName && l.sourceAuthorName?.toLowerCase().trim() === competitorName.toLowerCase().trim())
    );
    const seen = new Set<string>();
    const unique: SignalLeadItem[] = [];
    for (const l of rawMatches) {
      const cleanUrl = (l.linkedinUrl || "").toLowerCase().trim();
      const cleanName = (l.fullName || "").toLowerCase().trim();
      const key = cleanUrl || cleanName;
      if (key && !seen.has(key)) {
        seen.add(key);
        unique.push(l);
      }
    }
    return unique;
  }, [leads]);

  const getEffectiveCompetitorLeadCount = useCallback(
    (comp: { id: string; competitorName: string; leadsIdentifiedCount: number }) => {
      const targetComp = comp.competitorName.trim().toLowerCase();
      const targetList = allLeadLists.find(
        (l) =>
          l.sourceMonitorId === comp.id ||
          (l.competitorName && l.competitorName.trim().toLowerCase() === targetComp) ||
          l.name.toLowerCase().startsWith(`[signal n2] ${targetComp}`)
      );
      const compLeads = getCompetitorLeads(comp.id, comp.competitorName);
      const listMatchingLeads = targetList
        ? crmLeads.filter(
            (l) =>
              l.listId === targetList.id ||
              (l as any).monitorId === comp.id ||
              (l.company && l.company.trim().toLowerCase() === targetComp) ||
              (l.signalSource && l.signalSource.trim().toLowerCase() === `signal: ${targetComp}`)
          )
        : [];
      const effectiveCount = Math.max(
        targetList?.leadsCount || 0,
        listMatchingLeads.length,
        comp.leadsIdentifiedCount || 0,
        compLeads.length
      );
      return {
        count: effectiveCount,
        targetList,
        targetListId: targetList?.id || `list-sig-n2-${comp.id}`,
      };
    },
    [allLeadLists, crmLeads, getCompetitorLeads]
  );

  // Auto-sincronización única al montar leads de monitores hacia sus listas inteligentes y calibración de contadores
  const hasAutoSyncedRef = useRef(false);
  useEffect(() => {
    if (!isLoaded || l2Monitors.length === 0 || hasAutoSyncedRef.current) return;
    hasAutoSyncedRef.current = true;

    for (const comp of l2Monitors) {
      const targetList = getOrCreateList({
        monitorId: comp.id,
        competitorName: comp.competitorName,
        keywords: comp.keywordsFilter,
      });
      const compLeads = getCompetitorLeads(comp.id, comp.competitorName);
      if (compLeads.length > 0) {
        importSignalLeads(targetList, compLeads);
      }
      const { count: realCount } = getEffectiveCompetitorLeadCount(comp);
      if (realCount > 0 && comp.leadsIdentifiedCount !== realCount) {
        updateLevel2Monitor(comp.id, {
          leadsIdentifiedCount: realCount,
        });
      }
    }
  }, [isLoaded, l2Monitors, leads.length, getCompetitorLeads, getOrCreateList, importSignalLeads, updateLevel2Monitor, getEffectiveCompetitorLeadCount]);

  // Form states
  const [competitorName, setCompetitorName] = useState("");
  const [competitorUrl, setCompetitorUrl] = useState("");
  const [minCommentThreshold, setMinCommentThreshold] = useState<number>(20);
  const [keywordsFilterInput, setKeywordsFilterInput] = useState(
    "Agentes IA, Prospeccion B2B, Outreach"
  );
  const [trackComments, setTrackComments] = useState(true);
  const [trackLikes, setTrackLikes] = useState(true);
  const [excludeAuthorEmployees, setExcludeAuthorEmployees] = useState(true);
  const [outreachTemplate, setOutreachTemplate] = useState(
    "Hola {{first_name}}, vi tu interaccion en el post de {{competitor}} sobre {{tema}}. Me parecio muy interesante... ¿como lo estan resolviendo en {{company}}?"
  );

  // LinkedIn real-time search states
  const [searchResults, setSearchResults] = useState<any[]>([]);
  const [searchCategoryFilter, setSearchCategoryFilter] = useState<"all" | "companies" | "people">("all");
  const [isSearching, setIsSearching] = useState(false);
  const [isSearchDropdownOpen, setIsSearchDropdownOpen] = useState(false);
  const [selectedCompetitorItem, setSelectedCompetitorItem] = useState<any | null>(null);

  const filteredSearchResults = useMemo(() => {
    if (searchCategoryFilter === "companies") {
      return searchResults.filter((item) => item.type === "company");
    }
    if (searchCategoryFilter === "people") {
      return searchResults.filter((item) => item.type === "person");
    }
    return searchResults;
  }, [searchResults, searchCategoryFilter]);

  useEffect(() => {
    const term = competitorName.trim();
    if (!term || term.length < 2) {
      setSearchResults([]);
      setIsSearching(false);
      return;
    }

    if (
      selectedCompetitorItem &&
      selectedCompetitorItem.name.toLowerCase() === term.toLowerCase()
    ) {
      return;
    }

    const timer = setTimeout(async () => {
      setIsSearching(true);
      try {
        const rawAccId = (activeAccount as any)?.unipileAccountId || activeAccount?.id || "";
        const res = await fetch(
          `/api/unipile/competitors/search?query=${encodeURIComponent(term)}&accountId=${encodeURIComponent(rawAccId)}`
        );
        const data = await res.json();
        setSearchResults(data.items || []);
        setIsSearchDropdownOpen(true);
        if (data.reason === "unipile_not_configured") {
          setScanFeedback({ type: "error", text: "La búsqueda real requiere el motor Cloud configurado. No se mostrarán resultados simulados." });
        } else if (data.reason === "linkedin_account_not_connected") {
          setScanFeedback({ type: "error", text: "Conecta una cuenta activa de LinkedIn para buscar resultados reales." });
        } else {
          setScanFeedback(null);
        }
      } catch (err) {
        console.warn("[Competitors] Error en búsqueda de competidores en LinkedIn:", err);
      } finally {
        setIsSearching(false);
      }
    }, 280);

    return () => clearTimeout(timer);
  }, [competitorName, activeAccount?.id, selectedCompetitorItem]);

  const handleSelectCompetitor = (item: any) => {
    setCompetitorName(item.name);
    setCompetitorUrl(item.linkedinUrl);
    setSelectedCompetitorItem(item);
    setIsSearchDropdownOpen(false);
  };

  const totalCompetitorLeads = l2Monitors.reduce((acc, m) => {
    const { count } = getEffectiveCompetitorLeadCount(m);
    return acc + count;
  }, 0);

  const highIntentCompetitorRate = useMemo(() => {
    const monitorIds = new Set(l2Monitors.map((m) => m.id));
    const compNames = new Set(l2Monitors.map((m) => m.competitorName.trim().toLowerCase()));
    const l2SignalLeads = leads.filter(
      (l) =>
        l.signalLevel === "level_2" ||
        monitorIds.has(l.monitorId) ||
        (l.sourceAuthorName && compNames.has(l.sourceAuthorName.trim().toLowerCase()))
    );

    if (l2SignalLeads.length > 0) {
      const highCount = l2SignalLeads.filter(
        (l) =>
          l.signalType === "comment" ||
          l.intentLevel === "very_high" ||
          l.intentLevel === "medium_high" ||
          calculateSignalScore(l) >= 85
      ).length;
      return ((highCount / l2SignalLeads.length) * 100).toFixed(1);
    }

    const l2CrmLeads = crmLeads.filter((l) => l.signalLevel === "level_2");
    if (l2CrmLeads.length > 0) {
      const highCount = l2CrmLeads.filter((l) => (l.intentScore ?? 0) >= 85).length;
      return ((highCount / l2CrmLeads.length) * 100).toFixed(1);
    }

    return "0.0";
  }, [l2Monitors, leads, crmLeads]);

  const handleAddCompetitor = (e: React.FormEvent) => {
    e.preventDefault();
    if (!competitorName.trim()) return;

    const keywords = keywordsFilterInput
      .split(",")
      .map((k) => k.trim())
      .filter(Boolean);

    const interactions: ("likes" | "comments")[] = [];
    if (trackLikes) interactions.push("likes");
    if (trackComments) interactions.push("comments");

    // Auto-resolver competitorUrl desde selectedCompetitorItem o fallback canónico
    let resolvedUrl = competitorUrl.trim();
    if (!resolvedUrl && selectedCompetitorItem?.linkedinUrl) {
      resolvedUrl = selectedCompetitorItem.linkedinUrl;
    }
    if (!resolvedUrl) {
      if (competitorName.startsWith("http")) {
        resolvedUrl = competitorName.trim();
      } else {
        const slug = competitorName.trim().toLowerCase().replace(/[^a-z0-9]/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '');
        resolvedUrl = `https://www.linkedin.com/company/${slug}`;
      }
    }

    const isPerson = selectedCompetitorItem?.type === "person" || resolvedUrl.includes("/in/");

    const newMonitor: Level2CompetitorMonitor = {
      id: `mon-l2-${Date.now()}`,
      competitorName: selectedCompetitorItem?.name || competitorName.trim(),
      competitorUrl: resolvedUrl,
      logoUrl: selectedCompetitorItem?.logoUrl,
      competitorType: isPerson ? "person" : "company",
      keywordsFilter: keywords.length > 0 ? keywords : ["Prospeccion B2B"],
      status: "active",
      interactionTypes: interactions.length > 0 ? interactions : ["comments"],
      excludeAuthorEmployees,
      minCommentThreshold: Number(minCommentThreshold) || 20,
      batchLeadLimit,
      outreachTemplate,
      leadsIdentifiedCount: 0,
      lastScanAt: "Recien configurado",
      scanFrequency: "daily",
      createdAt: new Date().toISOString(),
    };

    addLevel2Monitor(newMonitor);
    const targetList = getOrCreateList({
      monitorId: newMonitor.id,
      competitorName: newMonitor.competitorName,
      keywords: newMonitor.keywordsFilter,
    });

    setIsAddingCompetitor(false);
    setSelectedCompetitorItem(null);
    setSearchResults([]);
    setIsSearchDropdownOpen(false);
    setCompetitorName("");
    setCompetitorUrl("");
    setMinCommentThreshold(20);
    setScanFeedback({
      type: "success",
      text: t("feedbackSuccess", { name: newMonitor.competitorName, list: targetList.name }),
      listId: targetList.id,
    });
  };

  const handleScanCompetitor = async (
    comp: Level2CompetitorMonitor,
    isSilent = false,
    overrideBatchLimit?: number
  ) => {
    const effectiveBatchLimit = overrideBatchLimit || selectedBatchSize[comp.id] || comp.batchLeadLimit || 50;
    if (!isSilent) {
      setIsScanningId(comp.id);
      setScanFeedback(null);
    }
    try {
      const rawAccId = (activeAccount as any)?.unipileAccountId || activeAccount?.id || "";
      const response = await fetch("/api/unipile/competitors/scan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          accountId: rawAccId,
          monitorId: comp.id,
          isSilent,
          competitorName: comp.competitorName,
          competitorUrl: comp.competitorUrl,
          interactionTypes: comp.interactionTypes,
          keywordsFilter: comp.keywordsFilter,
          minCommentThreshold: comp.minCommentThreshold || 20,
          excludeAuthorEmployees: comp.excludeAuthorEmployees !== false,
          limit: 10,
          batchLimit: effectiveBatchLimit,
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.reason || data.error || "No se pudo consultar LinkedIn");
      window.dispatchEvent(new Event("inhubflow:harvest-status-refresh"));

      if (data.pausedByBudget) {
        if (!isSilent) {
          setScanFeedback({
            type: "success",
            text:
              data.pauseReason === "queue_full"
                ? "Despensa llena (50+ leads en cola sin contactar). Cosecha pausada automáticamente para proteger tu cuenta."
                : "Presupuesto diario seguro de cosecha alcanzado por hoy. Continuará automáticamente mañana.",
          });
        }
        return;
      }

      const newLeadsToAdd: SignalLeadItem[] = (data.items || []).map((lead: any, idx: number) => ({
        id: `sig-lead-c-${Date.now()}-${idx}`,
        monitorId: comp.id,
        sourceAuthorName: comp.competitorName,
        fullName: lead.fullName,
        headline: lead.headline || "Profesional en LinkedIn",
        company: lead.company || comp.competitorName,
        location: lead.location || "",
        linkedinUrl: lead.linkedinUrl || "",
        avatarUrl: lead.avatarUrl,
        connectionDegree: "2nd",
        intentLevel: lead.signalType === "comment" ? "medium_high" : "medium",
        intentScore: lead.intentScore || (lead.signalType === "comment" ? 90 : 80),
        signalType: lead.signalType || "reaction",
        signalLevel: "level_2",
        signalSnippet: lead.signalSnippet,
        detectedAt: new Date().toISOString(),
        status: "new",
        language: lead.language || detectLeadLanguage({
          fullName: lead.fullName,
          headline: lead.headline,
          location: lead.location,
          linkedinUrl: lead.linkedinUrl,
          signalSnippet: lead.signalSnippet,
          competitorName: comp.competitorName,
        }),
      }));

      const added = recordDiscoveredLeads(newLeadsToAdd);
      const targetList = getOrCreateList({
        monitorId: comp.id,
        competitorName: comp.competitorName,
        keywords: comp.keywordsFilter,
      });
      const importRes = importSignalLeads(targetList, newLeadsToAdd);

      const rawPosts = Array.isArray(data.scannedPosts) ? data.scannedPosts : [];
      // Guardar únicamente publicaciones reales obtenidas por la API de LinkedIn
      const scannedPosts: ScannedCompetitorPost[] = rawPosts;

      const currentCompLeads = leads.filter(
        (l) =>
          l.monitorId === comp.id ||
          (comp.competitorName && l.sourceAuthorName?.toLowerCase() === comp.competitorName.toLowerCase())
      );
      const exactTotal = Math.max(importRes?.list?.leadsCount || 0, currentCompLeads.length + added.length);

      updateLevel2Monitor(comp.id, {
        leadsIdentifiedCount: exactTotal,
        lastScanAt: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
        lastScanAtIso: new Date().toISOString(),
        lastScannedPosts: scannedPosts,
        batchLeadLimit: effectiveBatchLimit as 25 | 50 | 100,
      });
      if (!isSilent) {
        const skippedCount = Number(data.skippedProtectedCount || 0);
        const skippedSuffix =
          skippedCount > 0
            ? ` · ${skippedCount} omitidos automáticamente por estar ya en campaña o en el Kanban de tu equipo.`
            : "";
        setScanFeedback({
          type: "success",
          text:
            t("feedbackAuditSuccess", {
              name: comp.competitorName,
              count: data.leadsExtractedCount || added.length,
              limit: effectiveBatchLimit,
              list: targetList.name,
              newCount: importRes.addedCount
            }) + skippedSuffix,
          listId: targetList.id,
        });
      }
    } catch (err: any) {
      if (!isSilent) {
        setScanFeedback({ type: "error", text: t("feedbackError", { error: err.message || "Error al conectar" }) });
      } else {
        console.warn(`[CompetitorsAutoScan] Error en escaneo periódico de ${comp.competitorName}:`, err);
      }
    } finally {
      if (!isSilent) {
        setIsScanningId(null);
      }
    }
  };

  // Auto-auditoría diaria en segundo plano (cada 24 horas por monitor activo)
  const hasAutoAuditedRef = useRef(false);
  useEffect(() => {
    if (!isLoaded || l2Monitors.length === 0 || hasAutoAuditedRef.current) return;
    if (!activeAccount || (activeAccount.status !== "OK" && activeAccount.status !== "CONNECTED")) return;

    hasAutoAuditedRef.current = true;
    const now = Date.now();
    const ONE_DAY_MS = 24 * 60 * 60 * 1000;
    const ONE_WEEK_MS = 7 * 24 * 60 * 60 * 1000;

    const monitorsToAutoAudit = l2Monitors.filter((comp) => {
      if (comp.status !== "active") return false;
      const freq = comp.scanFrequency || "daily";
      if (freq === "manual") return false;

      // Si no tiene lastScanAtIso (recién creado), permitir el primer escaneo manual
      if (!comp.lastScanAtIso) return false;

      const lastScanTime = new Date(comp.lastScanAtIso).getTime();
      if (isNaN(lastScanTime)) return false;

      const threshold = freq === "weekly" ? ONE_WEEK_MS : ONE_DAY_MS;
      return now - lastScanTime >= threshold;
    });

    if (monitorsToAutoAudit.length === 0) return;

    // Escanear escalonadamente espaciando 5 segundos entre cuentas para cuidar límites
    monitorsToAutoAudit.forEach((comp, index) => {
      setTimeout(() => {
        handleScanCompetitor(comp, true);
      }, (index + 1) * 5000);
    });
  }, [isLoaded, l2Monitors.length, activeAccount?.id]);

  const getCompetitorScannedPosts = (comp: Level2CompetitorMonitor): ScannedCompetitorPost[] => {
    if (!comp.lastScannedPosts || comp.lastScannedPosts.length === 0) {
      return [];
    }

    // Filtrar publicaciones que provengan de plantillas inventadas que pudieran estar cacheadas en localStorage
    return comp.lastScannedPosts
      .filter((p) => {
        const textLower = (p.text || "").toLowerCase();
        if (
          textLower.includes("como estruturar um fluxo de prospecção outbound") ||
          textLower.includes("automação com ia vs personalização") ||
          textLower.includes("os 4 maiores gargalos que fazem sua equipe") ||
          textLower.includes("metodologia inbox to meeting") ||
          textLower.includes("o maior erro na abordagem comercial") ||
          (textLower.includes("publicación sobre") && textLower.includes("auditada en linkedin")) ||
          textLower.includes("estrategias de prospección b2b y prospección b2b")
        ) {
          return false;
        }
        return true;
      })
      .map((p) => ({
        ...p,
        url: p.url.replace(/\/detail\/recent-activity\/shares\/?/, "/recent-activity/all/"),
      }));
  };

  const currentDisplayName = activeAccount?.name || currentUser.name || "Cuenta Principal de LinkedIn";

  return (
    <div className="w-full space-y-6">
      {!hideBreadcrumb && <PageBreadcrumb pageTitle={t("pageBreadcrumb")} />}

      <HarvestQueueBanner />

      {/* Métricas del Nivel 2 */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="rounded-lg border border-gray-300 bg-white p-5 shadow-theme-xs dark:border-gray-800 dark:bg-gray-900">
          <span className="text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">
            {t("kpiRivalsTitle")}
          </span>
          <p className="mt-2 text-2xl font-bold text-gray-900 dark:text-white">
            {t("kpiRivalsCount", { count: l2Monitors.length })}
          </p>
          <span className="text-xs text-brand-600 font-semibold dark:text-brand-400">
            {t("kpiRivalsSub")}
          </span>
        </div>

        <div className="rounded-lg border border-gray-300 bg-white p-5 shadow-theme-xs dark:border-gray-800 dark:bg-gray-900">
          <span className="text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">
            {t("kpiLeadsTitle")}
          </span>
          <p className="mt-2 text-2xl font-bold text-brand-600 dark:text-brand-400">
            {t("kpiLeadsCount", { count: totalCompetitorLeads })}
          </p>
          <span className="text-xs text-green-600 font-semibold dark:text-green-400">
            {t("kpiLeadsSub")}
          </span>
        </div>

        <div className="rounded-lg border border-gray-300 bg-white p-5 shadow-theme-xs dark:border-gray-800 dark:bg-gray-900">
          <span className="text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">
            {t("kpiRateTitle")}
          </span>
          <p className="mt-2 text-2xl font-bold text-gray-900 dark:text-white">
            {highIntentCompetitorRate}%
          </p>
          <span className="text-xs text-gray-500 dark:text-gray-400">
            {t("kpiRateSub")}
          </span>
        </div>
      </div>

      {/* Explicación de la Estrategia */}
      <div className="flex flex-wrap items-center justify-between gap-4 p-5 rounded-lg border border-gray-300 bg-white dark:border-gray-800 dark:bg-gray-900">
        <div>
          <h4 className="text-base font-medium text-gray-800 dark:text-white/90">
            {t("strategyTitle")}
          </h4>
          <p className="mt-1 text-sm text-gray-500 dark:text-gray-400 max-w-2xl">
            {t("strategyDesc")}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setIsAddingCompetitor(!isAddingCompetitor)}
          className="rounded-lg bg-brand-500 px-4 py-2.5 text-xs font-semibold text-white hover:bg-brand-600 transition"
        >
          {isAddingCompetitor ? t("toggleCloseForm") : t("toggleAddMonitor")}
        </button>
      </div>

      {/* Formulario para Agregar Competidor */}
      {isAddingCompetitor && (
        <ComponentCard
          title={t("formTitle")}
          desc={t("formDesc")}
        >
          <form onSubmit={handleAddCompetitor} className="space-y-4">
            {/* Fila 1: Nombre de la Cuenta y Palabras Clave */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {/* Buscador inteligente en tiempo real de LinkedIn */}
              <div className="relative">
                <div className="flex items-center justify-between mb-1">
                  <label className="block text-xs leading-5 font-normal tracking-normal uppercase text-gray-400">
                    {t("labelAccountName")}
                  </label>
                  {isSearching && (
                    <span className="flex items-center gap-1 text-xs text-brand-600 dark:text-brand-400 font-medium">
                      <span className="h-2.5 w-2.5 rounded-full border-2 border-brand-500 border-t-transparent animate-spin"></span>
                      {t("searchingLinkedIn")}
                    </span>
                  )}
                </div>

                <div className="relative">
                  <input
                    type="text"
                    required
                    value={competitorName}
                    onFocus={() => {
                      if (searchResults.length > 0) setIsSearchDropdownOpen(true);
                    }}
                    onChange={(e) => {
                      setCompetitorName(e.target.value);
                      if (
                        selectedCompetitorItem &&
                        e.target.value !== selectedCompetitorItem.name
                      ) {
                        setSelectedCompetitorItem(null);
                      }
                    }}
                    placeholder={t("placeholderAccount")}
                    className="h-10 w-full rounded-lg border border-gray-300 px-3 text-xs text-gray-800 focus:border-brand-500 focus:outline-hidden dark:border-gray-700 dark:bg-gray-900 dark:text-white pr-7"
                  />
                  {competitorName && (
                    <button
                      type="button"
                      onClick={() => {
                        setCompetitorName("");
                        setCompetitorUrl("");
                        setSelectedCompetitorItem(null);
                        setSearchResults([]);
                        setIsSearchDropdownOpen(false);
                      }}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-xs font-bold text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"
                      title={t("clearSearchTooltip")}
                    >
                      ✕
                    </button>
                  )}
                </div>

                {/* Dropdown de cuentas de LinkedIn encontradas */}
                {isSearchDropdownOpen && (searchResults.length > 0 || !isSearching) && (
                  <div
                    className="absolute z-50 left-0 right-0 mt-1 max-h-[30rem] overflow-hidden rounded-lg border border-gray-300 bg-white shadow-2xl dark:border-gray-800 dark:bg-gray-900 text-xs flex flex-col"
                    onMouseDown={(e) => e.preventDefault()}
                  >
                    {/* Header con tabs de categoría y botón cerrar */}
                    <div className="p-2.5 border-b border-gray-300 dark:border-gray-800 bg-gray-50/80 dark:bg-gray-800/40 shrink-0">
                      <div className="flex items-center justify-between mb-2">
                        <span className="text-xs leading-5 font-normal tracking-normal uppercase text-gray-400">
                          Sugerencias de LinkedIn ({searchResults.length} resultados)
                        </span>
                        <button
                          type="button"
                          onClick={() => setIsSearchDropdownOpen(false)}
                          className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 text-xs font-bold px-1"
                          title={t("closeListTooltip")}
                        >
                          ✕
                        </button>
                      </div>

                      {/* Tabs de Filtro Rápido */}
                      <div className="flex items-center gap-1.5 bg-gray-200/70 dark:bg-gray-800 p-1 rounded-lg">
                        <button
                          type="button"
                          onClick={() => setSearchCategoryFilter("all")}
                          className={`flex-1 py-1 px-2 rounded-lg text-xs font-semibold transition ${
                            searchCategoryFilter === "all"
                              ? "bg-white text-gray-900 shadow-xs dark:bg-gray-700 dark:text-white"
                              : "text-gray-600 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white"
                          }`}
                        >
                          {t("tabAll")} ({searchResults.length})
                        </button>
                        <button
                          type="button"
                          onClick={() => setSearchCategoryFilter("companies")}
                          className={`flex-1 py-1 px-2 rounded-lg text-xs font-semibold transition flex items-center justify-center gap-1 ${
                            searchCategoryFilter === "companies"
                              ? "bg-white text-blue-700 shadow-xs dark:bg-gray-700 dark:text-blue-300"
                              : "text-gray-600 hover:text-blue-600 dark:text-gray-400 dark:hover:text-blue-300"
                          }`}
                        >
                          {t("tabCompanies")} ({searchResults.filter((i) => i.type === "company").length})
                        </button>
                        <button
                          type="button"
                          onClick={() => setSearchCategoryFilter("people")}
                          className={`flex-1 py-1 px-2 rounded-lg text-xs font-semibold transition flex items-center justify-center gap-1 ${
                            searchCategoryFilter === "people"
                              ? "bg-white text-purple-700 shadow-xs dark:bg-gray-700 dark:text-purple-300"
                              : "text-gray-600 hover:text-purple-600 dark:text-gray-400 dark:hover:text-purple-300"
                          }`}
                        >
                          Personas ({searchResults.filter((i) => i.type === "person").length})
                        </button>
                      </div>
                    </div>

                    {/* Lista con scroll vertical explícito */}
                    <div className="overflow-y-auto custom-scrollbar max-h-72 p-2 space-y-1 divide-y divide-gray-50 dark:divide-gray-800/60">
                      {filteredSearchResults.length === 0 ? (
                        <div className="py-6 text-center text-gray-500 dark:text-gray-400 text-xs">
                          {searchResults.length === 0
                            ? t("noResultsFound")
                            : t("noCategoryResults")}
                        </div>
                      ) : (
                        filteredSearchResults.map((item) => {
                          const isCompany = item.type === "company";
                          return (
                            <div
                              key={item.id}
                              onClick={() => handleSelectCompetitor(item)}
                              className="cursor-pointer rounded-lg p-2.5 hover:bg-brand-50/50 dark:hover:bg-brand-950/20 transition flex items-center justify-between gap-3 border border-transparent hover:border-brand-200 dark:hover:border-brand-800/40"
                            >
                              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                                {item.logoUrl ? (
                                  <img
                                    src={item.logoUrl}
                                    alt={item.name}
                                    className={`h-9 w-9 object-contain bg-white border border-gray-300 p-0.5 shadow-xs dark:border-gray-800 shrink-0 ${
                                      isCompany ? "rounded-full object-cover" : "rounded-full object-cover"
                                    }`}
                                    onError={(e) => {
                                      (e.target as HTMLElement).style.display = "none";
                                      const fallback = (e.target as HTMLElement).nextElementSibling;
                                      if (fallback) (fallback as HTMLElement).style.display = "flex";
                                    }}
                                  />
                                ) : null}
                                <div
                                  style={{ display: item.logoUrl ? "none" : "flex" }}
                                  className={`h-9 w-9 text-white font-bold items-center justify-center shrink-0 text-xs shadow-xs ${
                                    isCompany ? "rounded-full bg-blue-600" : "rounded-full bg-purple-600"
                                  }`}
                                >
                                  {item.name.charAt(0).toUpperCase()}
                                </div>

                                <div className="min-w-0 flex-1">
                                  <p className="font-semibold text-gray-900 dark:text-white truncate">
                                    {item.name}
                                  </p>
                                  <p className="text-xs text-gray-500 dark:text-gray-400 truncate">
                                    {item.headline || item.industry}
                                  </p>
                                  <div className="flex items-center gap-1.5 mt-0.5 text-xs text-gray-400">
                                    <span>{item.location || "Global"}</span>
                                    {item.followers && (
                                      <>
                                        <span>•</span>
                                        <span className="font-medium text-gray-600 dark:text-gray-300">
                                          {item.followers}
                                        </span>
                                      </>
                                    )}
                                  </div>
                                </div>
                              </div>

                              <div className="shrink-0 flex flex-col items-end gap-1">
                                {isCompany ? (
                                  <span className="rounded-full bg-blue-50 border border-blue-200 px-2 py-0.5 text-xs font-bold text-blue-700 dark:bg-blue-950/60 dark:border-blue-900 dark:text-blue-300">
                                    Empresa
                                  </span>
                                ) : (
                                  <span className="rounded-full bg-purple-50 border border-purple-200 px-2 py-0.5 text-xs font-bold text-purple-700 dark:bg-purple-950/60 dark:border-purple-900 dark:text-purple-300">
                                    Perfil
                                  </span>
                                )}
                                <span className="text-xs text-gray-400 font-mono">LinkedIn</span>
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>

                    {/* Footer informativo de scroll */}
                    <div className="px-3 py-1.5 bg-gray-50 dark:bg-gray-800/50 border-t border-gray-300 dark:border-gray-800 text-xs text-gray-500 dark:text-gray-400 flex items-center justify-between shrink-0">
                      <span>{t("scrollMore")}</span>
                      <span className="font-semibold text-brand-600 dark:text-brand-400">
                        {filteredSearchResults.length} opciones
                      </span>
                    </div>
                  </div>
                )}

                {selectedCompetitorItem ? (
                  <div className="mt-2 flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50/70 p-2 text-xs text-emerald-800 dark:border-emerald-900/40 dark:bg-emerald-950/20 dark:text-emerald-300 font-medium">
                    {selectedCompetitorItem.logoUrl && (
                      <img
                        src={selectedCompetitorItem.logoUrl}
                        alt={selectedCompetitorItem.name}
                        className={`h-6 w-6 object-contain bg-white border border-emerald-200 p-0.5 shrink-0 ${
                          selectedCompetitorItem.type === "person" ? "rounded-full object-cover" : "rounded-full object-cover"
                        }`}
                      />
                    )}
                    <div className="min-w-0 flex-1 truncate">
                      <span className="font-bold">
                        {selectedCompetitorItem.type === "person" ? "Perfil referente vinculado: " : "Cuenta oficial de empresa vinculada: "}
                      </span>
                      <span className="font-semibold underline">{selectedCompetitorItem.name}</span>
                      <span className="ml-1.5 inline-block text-xs font-bold px-1.5 py-0.2 rounded-lg bg-emerald-100 dark:bg-emerald-900 text-emerald-800 dark:text-emerald-200">
                        {selectedCompetitorItem.type === "person" ? "Perfil" : "Empresa"}
                      </span>
                      {selectedCompetitorItem.followers && (
                        <span className="text-xs text-emerald-600 dark:text-emerald-400 ml-1.5">
                          • {selectedCompetitorItem.followers}
                        </span>
                      )}
                    </div>
                  </div>
                ) : (
                  <span className="text-xs text-gray-400 mt-1 block">
                    {t("searchHelperText")}
                  </span>
                )}
              </div>

              {/* Columna 2: Palabras Clave en Contenido del Post */}
              <div>
                <label className="block text-xs leading-5 font-normal tracking-normal uppercase text-gray-400 mb-1">
                  Palabras Clave en Contenido del Post (Opcional)
                </label>
                <input
                  type="text"
                  value={keywordsFilterInput}
                  onChange={(e) => setKeywordsFilterInput(e.target.value)}
                  placeholder={t("placeholderKeywords")}
                  className="h-10 w-full rounded-lg border border-gray-300 px-3 text-xs text-gray-800 focus:border-brand-500 focus:outline-hidden dark:border-gray-700 dark:bg-gray-900 dark:text-white"
                />
                <span className="text-xs text-gray-400 mt-1 block">
                  {t("keywordsHelper")}
                </span>
              </div>
            </div>

            {/* Fila 2: Filtro de Tracción Mínima y Lote de Absorción (Diseño Gemelo al Nivel 3) */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {/* {t("labelTractionFilter")} */}
              <div>
                <label className="block text-xs leading-5 font-normal tracking-normal uppercase text-gray-400 mb-1">
                  {t("labelTractionFilter")}
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {[
                    { value: 10, label: "+10", tag: t("tagModerate") },
                    { value: 20, label: "+20", tag: t("tagRecommended"), recommended: true },
                    { value: 50, label: "+50", tag: t("tagViral") },
                  ].map((thresh) => (
                    <button
                      key={thresh.value}
                      type="button"
                      onClick={() => setMinCommentThreshold(thresh.value)}
                      className={`p-2 rounded-lg border text-left transition ${
                        minCommentThreshold === thresh.value
                          ? "border-brand-500 bg-brand-50/50 dark:bg-brand-950/30 ring-2 ring-brand-500/20 shadow-xs"
                          : "border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800/50 hover:border-gray-300"
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-gray-900 dark:text-white">
                          {thresh.label}
                        </span>
                        {thresh.recommended && (
                          <span className="text-xs font-bold text-brand-700 bg-brand-100 dark:bg-brand-900/60 dark:text-brand-300 px-1 rounded-lg">
                            {t("tractionOptimal")}
                          </span>
                        )}
                      </div>
                      <span className="text-xs text-gray-500 dark:text-gray-400 block mt-0.5">
                        {thresh.tag}
                      </span>
                    </button>
                  ))}
                </div>
                <span className="text-xs text-gray-400 mt-1 block">
                  {t("tractionHelper")}
                </span>
              </div>

              {/* {t("labelBatchSize")} */}
              <div>
                <label className="block text-xs leading-5 font-normal tracking-normal uppercase text-gray-400 mb-1">
                  {t("labelBatchSize")}
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {[
                    { value: 25, label: "25", tag: t("tagUltraSafe") },
                    { value: 50, label: "50", tag: t("tagRecommended"), recommended: true },
                    { value: 100, label: "100", tag: t("tagIntense") },
                  ].map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setBatchLeadLimit(opt.value as 25 | 50 | 100)}
                      className={`p-2 rounded-lg border text-left transition ${
                        batchLeadLimit === opt.value
                          ? "border-brand-500 bg-brand-50/50 dark:bg-brand-950/30 ring-2 ring-brand-500/20 shadow-xs"
                          : "border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800/50 hover:border-gray-300"
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-gray-900 dark:text-white">
                          {opt.label}
                        </span>
                        {opt.recommended && (
                          <span className="text-xs font-bold text-brand-700 bg-brand-100 dark:bg-brand-900/60 dark:text-brand-300 px-1 rounded-lg">
                            {t("tractionOptimal")}
                          </span>
                        )}
                      </div>
                      <span className="text-xs text-gray-500 dark:text-gray-400 block mt-0.5">
                        {opt.tag}
                      </span>
                    </button>
                  ))}
                </div>
                <span className="text-xs text-gray-400 mt-1 block">
                  {t("batchHelper")}
                </span>
              </div>
            </div>

            {/* Fila 3: Tipo de Interacciones y Filtro Anti-Colaboradores (Diseño Armonioso Lado a Lado) */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {/* Tarjeta 1: Tipo de Interacciones a Monitorear */}
              <div className="flex flex-col justify-center p-3.5 rounded-lg border border-gray-300 dark:border-gray-800 bg-gray-50/50 dark:bg-gray-900/50">
                <span className="text-xs font-semibold text-gray-800 dark:text-gray-200 block mb-1.5">
                  Tipo de Interacciones a Capturar
                </span>
                <div className="flex items-center gap-5">
                  <label className="flex items-center gap-2 cursor-pointer text-xs font-medium text-gray-700 dark:text-gray-300">
                    <input
                      type="checkbox"
                      checked={trackComments}
                      onChange={(e) => setTrackComments(e.target.checked)}
                      className="rounded-lg border-gray-300 text-brand-500 focus:ring-brand-500"
                    />
                    <span>{t("optComments")}</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer text-xs font-medium text-gray-700 dark:text-gray-300">
                    <input
                      type="checkbox"
                      checked={trackLikes}
                      onChange={(e) => setTrackLikes(e.target.checked)}
                      className="rounded-lg border-gray-300 text-brand-500 focus:ring-brand-500"
                    />
                    <span>{t("optLikes")}</span>
                  </label>
                </div>
              </div>

              {/* Tarjeta 2: Filtro Anti-Engagement Interno */}
              <div className="flex items-center p-3.5 rounded-lg border border-gray-300 dark:border-gray-800 bg-gray-50/50 dark:bg-gray-900/50">
                <label className="flex items-start gap-2.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={excludeAuthorEmployees}
                    onChange={(e) => setExcludeAuthorEmployees(e.target.checked)}
                    className="mt-0.5 rounded-lg border-gray-300 text-brand-500 focus:ring-brand-500"
                  />
                  <div>
                    <span className="text-xs font-semibold text-gray-800 dark:text-gray-200 block">
                      Descartar engagement de colaboradores del autor
                    </span>
                    <span className="text-xs text-gray-500 dark:text-gray-400 block mt-0.5">
                      Descarta interacciones de empleados del competidor para extraer clientes potenciales reales.
                    </span>
                  </div>
                </label>
              </div>
            </div>

            {/* Fila 4: Plantilla Relacional Contextual */}
            <div>
              <label className="block text-xs leading-5 font-normal tracking-normal uppercase text-gray-400 mb-1">
                Plantilla de Secuencia Relacional Contextual
              </label>
              <textarea
                rows={3}
                value={outreachTemplate}
                onChange={(e) => setOutreachTemplate(e.target.value)}
                className="w-full rounded-lg border border-gray-300 p-2.5 text-xs text-gray-800 font-mono focus:border-brand-500 focus:outline-hidden dark:border-gray-700 dark:bg-gray-900 dark:text-white"
              />
              <span className="text-xs text-gray-400 mt-1 block">
                {t("outreachTemplateHelp")}
              </span>
            </div>

            {/* Fila 5: Botones de Acción */}
            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setIsAddingCompetitor(false)}
                className="rounded-lg border border-gray-300 px-4 py-2 text-xs font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-300"
              >
                {tCommon("cancelBtn")}
              </button>
              <button
                type="submit"
                className="rounded-lg bg-brand-500 px-5 py-2 text-xs font-semibold text-white hover:bg-brand-600 transition shadow-xs flex items-center gap-1.5"
              >
                <span>{t("submitBtn")}</span>
              </button>
            </div>
          </form>
        </ComponentCard>
      )}

      {/* Banner de Feedback de Auditoría */}
      {scanFeedback && (
        <div
          className={`rounded-lg p-3.5 text-xs border flex items-center justify-between ${
            scanFeedback.type === "success"
              ? "bg-emerald-50 border-emerald-200 text-emerald-800 dark:bg-emerald-950/30 dark:border-emerald-900/50 dark:text-emerald-300"
              : "bg-red-50 border-red-200 text-red-800 dark:bg-red-950/30 dark:border-red-900/50 dark:text-red-300"
          }`}
        >
          <div className="flex items-center gap-2">
            <span className="font-bold">{scanFeedback.type === "success" ? "✓" : "⚠"}</span>
            <span>{scanFeedback.text}</span>
          </div>
          <div className="flex items-center gap-3 shrink-0">
            {scanFeedback.listId && (
              <Link
                href={`/leads/lists?listId=${encodeURIComponent(scanFeedback.listId)}`}
                className="font-bold underline hover:text-emerald-950 dark:hover:text-emerald-200"
              >
                Abrir Lista Inteligente &rarr;
              </Link>
            )}
            <button
              type="button"
              onClick={() => setScanFeedback(null)}
              className="text-xs font-bold hover:underline px-2"
            >
              ✕
            </button>
          </div>
        </div>
      )}

      {/* Lista de Competidores en Seguimiento */}
      <ComponentCard title={t("tableTitle", { count: l2Monitors.length })}>
        {!isLoaded ? (
          <p className="text-xs text-gray-400 py-4">{t("loadingAccounts")}</p>
        ) : l2Monitors.length === 0 ? (
          <div className="py-12 text-center space-y-3">
            <p className="text-sm font-semibold text-gray-700 dark:text-gray-300">
              No tienes competidores registrados en Signal Radar Nivel 2.
            </p>
            <p className="text-xs text-gray-400 max-w-md mx-auto">
              Agrega una empresa competidora o perfil referente de tu nicho para auditar a los decisores que comentan y reaccionan a sus publicaciones.
            </p>
            <button
              type="button"
              onClick={() => setIsAddingCompetitor(true)}
              className="rounded-lg bg-brand-500 px-4 py-2 text-xs font-semibold text-white hover:bg-brand-600 transition"
            >
              + Agregar Primer Competidor
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-gray-300 text-xs leading-5 font-normal tracking-normal uppercase text-gray-400 [&_th]:font-normal dark:border-gray-800 dark:text-gray-400">
                <tr>
                  <th className="px-4 py-3 min-w-[260px]">{t("thTargetAccount")}</th>
                  <th className="px-4 py-3 min-w-[140px]">{t("thKeywords")}</th>
                  <th className="px-4 py-3 whitespace-nowrap">{tCommon("extractedLeads")}</th>
                  <th className="px-4 py-3 whitespace-nowrap">{tCommon("lastScan")}</th>
                  <th className="px-4 py-3 whitespace-nowrap">{tCommon("status")}</th>
                  <th className="px-4 py-3 text-right whitespace-nowrap min-w-[350px]">{tCommon("actions")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-300 text-xs dark:divide-gray-800">
                {l2Monitors.map((comp) => {
                  const isPerson = comp.competitorType === "person" || comp.competitorUrl.includes("/in/");
                  const scannedPosts = getCompetitorScannedPosts(comp);
                  const isExpanded = Boolean(expandedCompetitorPosts[comp.id]);
                  const { count: leadCount, targetListId } = getEffectiveCompetitorLeadCount(comp);

                  return (
                    <Fragment key={comp.id}>
                      <tr className={`hover:bg-gray-50/50 dark:hover:bg-white/2 transition align-top ${isExpanded && scannedPosts.length > 0 ? "border-b-0!" : ""}`}>
                        <td className="px-4 py-3.5 align-top">
                          <div className="flex items-start gap-2.5">
                            {comp.logoUrl ? (
                              <img
                                src={comp.logoUrl}
                                alt={comp.competitorName}
                                className={`h-8 w-8 object-contain bg-white border border-gray-300 p-0.5 shadow-xs dark:border-gray-800 shrink-0 mt-0.5 ${
                                  isPerson ? "rounded-full object-cover" : "rounded-full object-cover"
                                }`}
                                onError={(e) => {
                                  (e.target as HTMLElement).style.display = "none";
                                  const fb = (e.target as HTMLElement).nextElementSibling;
                                  if (fb) (fb as HTMLElement).style.display = "flex";
                                }}
                              />
                            ) : null}
                            <div
                              style={{ display: comp.logoUrl ? "none" : "flex" }}
                              className={`h-8 w-8 text-white font-bold items-center justify-center shrink-0 text-xs shadow-xs mt-0.5 ${
                                isPerson ? "rounded-full bg-purple-600" : "rounded-full bg-blue-600"
                              }`}
                            >
                              {comp.competitorName.charAt(0).toUpperCase()}
                            </div>

                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <p className="font-semibold text-gray-900 dark:text-white">
                                  {comp.competitorName}
                                </p>
                                <span
                                  className={`rounded-full px-1.5 py-0.2 text-xs font-bold ${
                                    isPerson
                                      ? "bg-purple-50 text-purple-700 dark:bg-purple-950/60 dark:text-purple-300 border border-purple-200 dark:border-purple-800"
                                      : "bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300 border border-blue-200 dark:border-blue-800"
                                  }`}
                                >
                                  {isPerson ? "Perfil" : "Empresa"}
                                </span>
                              </div>
                              <a
                                href={comp.competitorUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="text-xs text-brand-600 hover:underline dark:text-brand-400 truncate block max-w-xs mt-0.5"
                              >
                                {comp.competitorUrl}
                              </a>

                              {/* Botón para desplegar / ocultar publicaciones de LinkedIn */}
                              {scannedPosts.length > 0 ? (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setExpandedCompetitorPosts((prev) => ({
                                      ...prev,
                                      [comp.id]: !isExpanded,
                                    }))
                                  }
                                  className="inline-flex items-center gap-1.5 mt-1.5 text-xs font-semibold text-brand-600 dark:text-brand-400 hover:text-brand-700 hover:underline transition"
                                  title={isExpanded ? t("btnHidePosts") : t("btnShowPosts")}
                                >
                                  <span>🔗</span>
                                  <span>
                                    {isExpanded
                                      ? "Ocultar Publicaciones"
                                      : `Ver todas las Publicaciones (${scannedPosts.length})`}
                                  </span>
                                  <span className="text-xs">{isExpanded ? "▴" : "▾"}</span>
                                </button>
                              ) : (
                                <span className="block mt-1 text-xs text-gray-400 dark:text-gray-500 italic">
                                  {t("noPostsScannedNotice")}
                                </span>
                              )}
                            </div>
                          </div>
                        </td>

                        <td className="px-4 py-3.5 align-top">
                          <div className="flex flex-wrap gap-1">
                            {comp.keywordsFilter.map((kw, i) => (
                              <span
                                key={i}
                                className="rounded-lg bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-700 dark:bg-gray-800 dark:text-gray-300"
                              >
                                {kw}
                              </span>
                            ))}
                            {comp.minCommentThreshold && (
                              <span className="rounded-lg bg-brand-50 border border-brand-200 px-1.5 py-0.5 text-xs font-bold text-brand-700 dark:bg-brand-950/60 dark:border-brand-900 dark:text-brand-300">
                                +{comp.minCommentThreshold} com.
                              </span>
                            )}
                          </div>
                        </td>

                        <td className="px-4 py-3.5 whitespace-nowrap font-bold text-brand-600 dark:text-brand-400 align-top">
                          {leadCount} leads
                        </td>

                        <td className="px-4 py-3.5 whitespace-nowrap text-gray-500 dark:text-gray-400 align-top">
                          <span className="font-medium text-gray-800 dark:text-gray-200">{comp.lastScanAt}</span>
                        </td>

                        <td className="px-4 py-3.5 whitespace-nowrap align-top">
                          <button
                            type="button"
                            onClick={() => toggleLevel2Status(comp.id)}
                            className={`rounded-lg px-2.5 py-0.5 font-semibold text-xs transition ${
                              comp.status === "active"
                                ? "bg-green-50 text-green-700 hover:bg-green-100 dark:bg-green-950/40 dark:text-green-400"
                                : "bg-gray-100 text-gray-600 hover:bg-gray-200 dark:bg-gray-800 dark:text-gray-300"
                            }`}
                          >
                            {comp.status === "active" ? tCommon("statusActive") : tCommon("statusPaused")}
                          </button>
                        </td>

                        <td className="px-4 py-3.5 text-right whitespace-nowrap align-top min-w-[350px]">
                          <div className="inline-flex items-center justify-end gap-1.5 flex-nowrap shrink-0">
                            {/* Selector rápido de pastillas de lote [ 25 | 50 | 100 ] */}
                            <div
                              className="inline-flex items-center rounded-lg border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-800/80 p-0.5 text-xs font-semibold"
                              title={t("labelBatchSize")}
                            >
                              {([25, 50, 100] as const).map((batchVal) => {
                                const currentBatch = selectedBatchSize[comp.id] || comp.batchLeadLimit || 50;
                                const isSelected = currentBatch === batchVal;
                                return (
                                  <button
                                    key={batchVal}
                                    type="button"
                                    disabled={isScanningId === comp.id}
                                    onClick={() =>
                                      setSelectedBatchSize((prev) => ({
                                        ...prev,
                                        [comp.id]: batchVal,
                                      }))
                                    }
                                    className={`px-1.5 py-0.5 rounded-lg transition ${
                                      isSelected
                                        ? "bg-brand-500 text-white font-bold shadow-2xs"
                                        : "text-gray-500 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white"
                                    }`}
                                  >
                                    {batchVal}
                                  </button>
                                );
                              })}
                            </div>

                            {/* Botón de Auditoría en Vivo con Lote Activo */}
                            {(() => {
                              const activeBatch = selectedBatchSize[comp.id] || comp.batchLeadLimit || 50;
                              return (
                                <button
                                  type="button"
                                  disabled={isScanningId === comp.id}
                                  onClick={() => handleScanCompetitor(comp, false, activeBatch)}
                                  className="rounded-lg bg-brand-500 px-2.5 py-1 text-white hover:bg-brand-600 font-medium text-xs transition disabled:opacity-50 inline-flex items-center gap-1 shadow-2xs"
                                  title={t("batchHelper")}
                                >
                                  {isScanningId === comp.id ? (
                                    <>
                                      <span className="h-3 w-3 rounded-full border-2 border-white/40 border-t-white animate-spin"></span>
                                      Escaneando ({activeBatch})...
                                    </>
                                  ) : (
                                    <>
                                      <span>{tCommon("scanBtn")}</span>
                                      <span className="rounded-lg bg-brand-600/80 px-1 py-0.2 text-xs font-bold">
                                        {activeBatch}
                                      </span>
                                    </>
                                  )}
                                </button>
                              );
                            })()}

                            {/* Botón Ver Lista Directa */}
                            <Link
                              href={`/leads/lists?listId=${encodeURIComponent(targetListId)}&competitor=${encodeURIComponent(comp.competitorName)}`}
                              className="rounded-lg border border-brand-500 px-2.5 py-1 text-brand-600 hover:bg-brand-50 dark:text-brand-400 dark:hover:bg-brand-950/20 font-medium text-xs inline-flex items-center gap-1.5 transition"
                              title={`Abrir lista inteligente de ${comp.competitorName}`}
                            >
                              <span>{tCommon("viewLeads", { count: leadCount })}</span>
                              <span aria-hidden="true">&rarr;</span>
                            </Link>

                            {/* Botón Editar Monitor */}
                            <button
                              type="button"
                              onClick={() => setEditingMonitor(comp)}
                              className="h-[26px] w-[26px] rounded-lg border border-gray-200 text-gray-600 hover:border-brand-500 hover:text-brand-600 hover:bg-brand-50 dark:border-gray-700 dark:text-gray-300 dark:hover:border-brand-500 dark:hover:text-brand-400 dark:hover:bg-brand-950/20 inline-flex items-center justify-center transition shrink-0"
                              title={t("editModalTitle")}
                            >
                              <Pencil className="size-3.5" />
                            </button>

                            {/* Botón Eliminar */}
                            <button
                              type="button"
                              onClick={() => {
                                if (leadCount === 0) {
                                  if (
                                    confirm(
                                      `¿Eliminar auditoría de "${comp.competitorName}"?\n\nLa lista asociada no tiene prospectos (0 leads) y también será limpiada automáticamente.`
                                    )
                                  ) {
                                    deleteLevel2Monitor(comp.id);
                                    if (targetListId) deleteList(targetListId);
                                  }
                                } else {
                                  if (
                                    confirm(
                                      `¿Eliminar auditoría de "${comp.competitorName}"?\n\nLos ${leadCount} prospectos ya captados se conservarán en tu lista de leads con la etiqueta "Monitor de Señales eliminado".`
                                    )
                                  ) {
                                    deleteLevel2Monitor(comp.id);
                                    markListMonitorAsDeleted(comp.id);
                                    markListMonitorAsDeleted(comp.competitorName);
                                  }
                                }
                              }}
                              className="h-[26px] w-[26px] rounded-lg border border-red-200 text-red-600 hover:bg-red-50 dark:border-red-900/40 dark:text-red-400 inline-flex items-center justify-center transition shrink-0"
                              title={tCommon("cancelBtn")}
                            >
                              <X className="size-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>

                      {/* Card de Ancho Completo para Publicaciones Analizadas (Estilo Nivel 3) */}
                      {isExpanded && scannedPosts.length > 0 && (
                        <tr key={`${comp.id}-posts-card`} className="border-t-0!">
                          <td colSpan={6} className="px-4 pb-4 pt-0 border-t-0!">
                            <div className="w-full rounded-lg border border-blue-200/80 bg-[#E9F0F7] p-3.5 dark:border-blue-900/40 dark:bg-gray-800/60 shadow-xs">
                              <div className="flex items-center justify-between mb-2.5">
                                <span className="text-xs font-bold text-blue-900 dark:text-blue-200 flex items-center gap-1.5">
                                  <span>🔗</span>
                                  <span>{t("scannedPostsHeader", { count: scannedPosts.length })}</span>
                                </span>
                                <span className="text-xs font-medium text-blue-600 dark:text-blue-400">
                                  {comp.competitorName}
                                </span>
                              </div>

                              <div className="space-y-2">
                                {scannedPosts.map((post, pIdx) => (
                                  <div
                                    key={post.id || pIdx}
                                    className="flex items-center justify-between gap-4 text-xs bg-white dark:bg-gray-900 p-3.5 rounded-lg border border-blue-200/60 dark:border-gray-700 shadow-2xs hover:border-brand-500/50 transition"
                                  >
                                    <div className="min-w-0 flex-1">
                                      <p className="font-medium text-gray-800 dark:text-gray-200 leading-snug">
                                        <span className="font-bold text-gray-900 dark:text-white mr-1.5">
                                          {post.authorName || comp.competitorName}:
                                        </span>
                                        &ldquo;{post.text}&rdquo;
                                      </p>
                                      <div className="flex items-center gap-2 text-xs text-gray-400 mt-1">
                                        <span>
                                          {post.reactionsCount ?? 0} reacciones • {post.commentsCount ?? 0} comentarios • {post.repostsCount ?? 0} reposts
                                        </span>
                                        {post.scannedAt && <span>• {post.scannedAt}</span>}
                                      </div>
                                    </div>

                                    <div className="flex items-center gap-2 shrink-0">
                                      {isPostCommented(post) && (
                                        <span className="inline-flex items-center rounded-md bg-emerald-500/15 px-2.5 py-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 border border-emerald-500/30">
                                          {tCommon("commentedBadge")}
                                        </span>
                                      )}
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setCommentTargetPost({
                                            id: String(post.id || `post-${pIdx}`),
                                            url: post.url || "",
                                            text: post.text || "",
                                            authorName: post.authorName || comp.competitorName,
                                            topic: comp.competitorName,
                                          })
                                        }
                                        className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-700 transition shadow-xs"
                                      >
                                        <MessageSquarePlus className="h-3.5 w-3.5" />
                                        <span>{tCommon("commentWithAi")}</span>
                                      </button>
                                      <a
                                        href={post.url}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 transition shadow-xs"
                                      >
                                        <span>{tCommon("viewPost")}</span>
                                        <span>↗</span>
                                      </a>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </ComponentCard>

      {/* Modal de Edición de Monitor Nivel 2 */}
      {editingMonitor && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs">
          <div className="w-full max-w-xl rounded-lg border border-gray-300 bg-white p-6 shadow-xl dark:border-gray-800 dark:bg-gray-900">
            <div className="flex items-center justify-between border-b border-gray-300 pb-3 dark:border-gray-800">
              <div className="flex items-center gap-2">
                <Pencil className="size-5 text-brand-500" />
                <h3 className="font-semibold text-gray-900 dark:text-white">
                  Editar Monitor de Competidor
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setEditingMonitor(null)}
                className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"
              >
                <X className="size-5" />
              </button>
            </div>

            <div className="mt-4 space-y-4 max-h-[75vh] overflow-y-auto custom-scrollbar pr-1">
              <div>
                <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300">
                  Nombre del Competidor o Autor
                </label>
                <input
                  type="text"
                  value={editingMonitor.competitorName}
                  onChange={(e) =>
                    setEditingMonitor({ ...editingMonitor, competitorName: e.target.value })
                  }
                  className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-900 focus:border-brand-500 focus:outline-none dark:border-gray-700 dark:bg-gray-800 dark:text-white"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300">
                  {t("labelAccountName")}
                </label>
                <input
                  type="text"
                  value={editingMonitor.competitorUrl}
                  onChange={(e) =>
                    setEditingMonitor({ ...editingMonitor, competitorUrl: e.target.value })
                  }
                  className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-900 focus:border-brand-500 focus:outline-none dark:border-gray-700 dark:bg-gray-800 dark:text-white"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300">
                  {t("labelKeywords")}
                </label>
                <input
                  type="text"
                  value={editingMonitor.keywordsFilter.join(", ")}
                  onChange={(e) =>
                    setEditingMonitor({
                      ...editingMonitor,
                      keywordsFilter: e.target.value
                        .split(",")
                        .map((k) => k.trim())
                        .filter(Boolean),
                    })
                  }
                  placeholder={t("placeholderKeywords")}
                  className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-900 focus:border-brand-500 focus:outline-none dark:border-gray-700 dark:bg-gray-800 dark:text-white"
                />
                <p className="mt-1 text-xs text-gray-500">
                  {t("keywordsHelper")}
                </p>
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300">
                  {t("labelTractionFilter")}
                </label>
                <div className="grid grid-cols-3 gap-2 mt-1">
                  {[
                    { value: 10, label: "+10 comentarios" },
                    { value: 20, label: "+20 comentarios" },
                    { value: 50, label: "+50 comentarios" },
                  ].map((thresh) => (
                    <button
                      key={thresh.value}
                      type="button"
                      onClick={() =>
                        setEditingMonitor({
                          ...editingMonitor,
                          minCommentThreshold: thresh.value,
                        })
                      }
                      className={`p-2 rounded-lg border text-left text-xs font-semibold transition ${
                        (editingMonitor.minCommentThreshold || 20) === thresh.value
                          ? "border-brand-500 bg-brand-50 text-brand-700 dark:bg-brand-950/40 dark:text-brand-300"
                          : "border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300"
                      }`}
                    >
                      {thresh.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-col gap-2 rounded-lg border border-gray-300 bg-gray-50 p-3 dark:border-gray-800 dark:bg-gray-800/50">
                <span className="text-xs font-semibold text-gray-700 dark:text-gray-300">
                  {t("labelInteractionTypes")}
                </span>
                <div className="flex items-center gap-4 text-xs text-gray-700 dark:text-gray-300">
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={editingMonitor.interactionTypes.includes("comments")}
                      onChange={(e) => {
                        const types = e.target.checked
                          ? Array.from(new Set([...editingMonitor.interactionTypes, "comments" as const]))
                          : editingMonitor.interactionTypes.filter((t) => t !== "comments");
                        setEditingMonitor({ ...editingMonitor, interactionTypes: types });
                      }}
                      className="rounded-lg border-gray-300 text-brand-600 focus:ring-brand-500"
                    />
                    {t("optComments")}
                  </label>
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={editingMonitor.interactionTypes.includes("likes")}
                      onChange={(e) => {
                        const types = e.target.checked
                          ? Array.from(new Set([...editingMonitor.interactionTypes, "likes" as const]))
                          : editingMonitor.interactionTypes.filter((t) => t !== "likes");
                        setEditingMonitor({ ...editingMonitor, interactionTypes: types });
                      }}
                      className="rounded-lg border-gray-300 text-brand-600 focus:ring-brand-500"
                    />
                    {t("optLikes")}
                  </label>
                </div>
              </div>

              <div className="rounded-lg border border-gray-300 bg-gray-50 p-3 dark:border-gray-800 dark:bg-gray-800/50">
                <label className="inline-flex items-center gap-2 text-xs font-medium text-gray-700 dark:text-gray-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editingMonitor.excludeAuthorEmployees ?? true}
                    onChange={(e) =>
                      setEditingMonitor({
                        ...editingMonitor,
                        excludeAuthorEmployees: e.target.checked,
                      })
                    }
                    className="rounded-lg border-gray-300 text-brand-600 focus:ring-brand-500"
                  />
                  <span>
                    Excluir empleados del competidor y miembros de mi propio equipo (Engagement Bait Filter)
                  </span>
                </label>
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300">
                  {t("labelOutreachTemplate")}
                </label>
                <textarea
                  rows={3}
                  value={editingMonitor.outreachTemplate}
                  onChange={(e) =>
                    setEditingMonitor({
                      ...editingMonitor,
                      outreachTemplate: e.target.value,
                    })
                  }
                  className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-900 focus:border-brand-500 focus:outline-none dark:border-gray-700 dark:bg-gray-800 dark:text-white"
                />
                <p className="mt-1 text-xs text-gray-500">
                  Variables disponibles: {"{{first_name}}"}, {"{{competitor_name}}"}, {"{{topic}}"}
                </p>
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300">
                  {tCommon("dailyFrequency")}
                </label>
                <select
                  value={editingMonitor.scanFrequency || "daily"}
                  onChange={(e) =>
                    setEditingMonitor({
                      ...editingMonitor,
                      scanFrequency: e.target.value as "daily" | "manual",
                    })
                  }
                  className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-900 focus:border-brand-500 focus:outline-none dark:border-gray-700 dark:bg-gray-800 dark:text-white"
                >
                  <option value="daily">{tCommon("freqDailyDesc")}</option>
                  <option value="manual">{tCommon("freqManualDesc")}</option>
                </select>
                <p className="mt-1 text-xs text-gray-500">
                  {tCommon("freqDailyDesc")}
                </p>
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300">
                  {t("labelBatchSize")}
                </label>
                <div className="grid grid-cols-3 gap-2 mt-1">
                  {([25, 50, 100] as const).map((val) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() =>
                        setEditingMonitor({ ...editingMonitor, batchLeadLimit: val })
                      }
                      className={`py-1.5 px-3 rounded-lg border text-xs font-semibold transition ${
                        (editingMonitor.batchLeadLimit || 50) === val
                          ? "border-brand-500 bg-brand-50 text-brand-700 dark:bg-brand-950/60 dark:text-brand-300 ring-1 ring-brand-500"
                          : "border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-600 dark:text-gray-400 hover:border-gray-300"
                      }`}
                    >
                      {val} {val === 50 ? `(${t("tagRecommended")})` : ""}
                    </button>
                  ))}
                </div>
                <p className="mt-1 text-xs text-gray-500">
                  {t("batchHelper")}
                </p>
              </div>
            </div>

            <div className="mt-6 flex justify-end gap-2 border-t border-gray-300 pt-3 dark:border-gray-800">
              <button
                type="button"
                onClick={() => setEditingMonitor(null)}
                className="rounded-lg border border-gray-300 px-4 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-100 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-gray-800"
              >
                {tCommon("cancelBtn")}
              </button>
              <button
                type="button"
                onClick={() => {
                  updateLevel2Monitor(editingMonitor.id, {
                    competitorName: editingMonitor.competitorName,
                    competitorUrl: editingMonitor.competitorUrl,
                    keywordsFilter: editingMonitor.keywordsFilter,
                    minCommentThreshold: editingMonitor.minCommentThreshold || 20,
                    excludeAuthorEmployees: editingMonitor.excludeAuthorEmployees,
                    interactionTypes: editingMonitor.interactionTypes,
                    outreachTemplate: editingMonitor.outreachTemplate,
                    scanFrequency: editingMonitor.scanFrequency || "daily",
                    batchLeadLimit: editingMonitor.batchLeadLimit || 50,
                  });
                  setEditingMonitor(null);
                }}
                className="rounded-lg bg-brand-500 px-4 py-1.5 text-xs font-medium text-white hover:bg-brand-600 transition shadow-xs"
              >
                {tCommon("saveBtn")}
              </button>
            </div>
          </div>
        </div>
      )}
      <ValueCommentModal
        isOpen={Boolean(commentTargetPost)}
        onClose={() => setCommentTargetPost(null)}
        post={commentTargetPost}
        topic={commentTargetPost?.topic}
        accountId={(activeAccount as any)?.unipileAccountId || activeAccount?.id || ""}
        onPublished={(publishedKey) => {
          setCommentedPostKeys((prev) => {
            const next = new Set(prev);
            const norm = normalizeLocalPostKey(publishedKey);
            if (norm) next.add(norm);
            if (commentTargetPost?.id) {
              const kId = normalizeLocalPostKey(commentTargetPost.id);
              if (kId) next.add(kId);
            }
            if (commentTargetPost?.url) {
              const kUrl = normalizeLocalPostKey(commentTargetPost.url);
              if (kUrl) next.add(kUrl);
            }
            return next;
          });
        }}
      />
    </div>
  );
}
