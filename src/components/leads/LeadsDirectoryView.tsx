"use client";

import ComponentCard from "@/components/common/ComponentCard";
import PageBreadcrumb from "@/components/common/PageBreadCrumb";
import ProspectAvatar from "@/components/leads/ProspectAvatar";
import LeadScoreBadge from "@/components/leads/LeadScoreBadge";
import LeadLanguageBadge from "@/components/leads/LeadLanguageBadge";
import { exportLeadsToCsv, LEADS_STORE_CHANGE_EVENT, useLeadsStore } from "@/lib/leads/store";
import type { CrmStage, Lead360Item, SequenceStatus } from "@/lib/leads/types";
import { getStoredLinearCampaigns } from "@/lib/campaigns/store";
import type { LinearSequenceCampaign } from "@/lib/campaigns/types";
import { canonicalPersonKey } from "@/lib/prospects/keys";
import { Link } from "@/i18n/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";

const truncateText = (text?: string, maxLength: number = 46): string => {
  if (!text) return "";
  const clean = text.trim();
  if (clean.length <= maxLength) return clean;
  return `${clean.slice(0, maxLength).trimEnd()}...`;
};

export default function LeadsDirectoryView({
  onTabChange,
  hideBreadcrumb,
}: {
  onTabChange?: (tab: string) => void;
  hideBreadcrumb?: boolean;
} = {}) {
  const t = useTranslations("leads");
  const {
    leads,
    lists,
    isLoaded,
    updateLeadStage,
    updateLeadSequenceStatus,
    deleteLead,
    batchUpdateLeadPhotos,
    addManualLead,
    bulkUpdateLeadsStage,
    bulkMoveLeadsToList,
    bulkDeleteLeads,
  } = useLeadsStore();

  const [searchTerm, setSearchTerm] = useState("");
  const [selectedListFilter, setSelectedListFilter] = useState<string>("all");
  const [selectedStageFilter, setSelectedStageFilter] = useState<string>("all");
  const [selectedLangFilter, setSelectedLangFilter] = useState<string>("all");
  const [selectedScoreFilter, setSelectedScoreFilter] = useState<string>("all");
  const [selectedLeadIds, setSelectedLeadIds] = useState<string[]>([]);
  const [bulkStageTarget, setBulkStageTarget] = useState<CrmStage>("in_sequence");
  const [bulkListTarget, setBulkListTarget] = useState<string>("");
  const [campaigns, setCampaigns] = useState<LinearSequenceCampaign[]>([]);
  const [bulkCampaignTarget, setBulkCampaignTarget] = useState<string>("");
  const [enrollNotice, setEnrollNotice] = useState<string | null>(null);
  const [isAddingManualLead, setIsAddingManualLead] = useState(false);
  const [manualFullName, setManualFullName] = useState("");
  const [manualTitle, setManualTitle] = useState("");
  const [manualCompany, setManualCompany] = useState("");
  const [manualLocation, setManualLocation] = useState("");
  const [manualLinkedinUrl, setManualLinkedinUrl] = useState("");
  const [manualEmail, setManualEmail] = useState("");
  const [manualLanguage, setManualLanguage] = useState<"es" | "pt" | "en">("es");
  const [manualListId, setManualListId] = useState("");
  const [selectedLeadFor360, setSelectedLeadFor360] = useState<Lead360Item | null>(null);
  const [registryMap, setRegistryMap] = useState<
    Record<
      string,
      {
        personKey: string;
        linkedinUrl: string | null;
        status: string;
        ownerAccountId: string | null;
        activeProductKey: string | null;
        cooldownUntil: string | null;
      }
    >
  >({});
  const [registryActionBusy, setRegistryActionBusy] = useState(false);
  const [registryNotice, setRegistryNotice] = useState<string | null>(null);

  const loadProspectRegistry = async () => {
    try {
      const res = await fetch("/api/prospects/registry");
      const data = await res.json();
      if (!data?.ok || !Array.isArray(data.items)) return;
      const next: typeof registryMap = {};
      for (const item of data.items) {
        if (item?.personKey) next[item.personKey] = item;
      }
      setRegistryMap(next);
    } catch {
      // ignore network error
    }
  };

  useEffect(() => {
    loadProspectRegistry();
    const localCampaigns = getStoredLinearCampaigns();
    setCampaigns(localCampaigns);
    if (localCampaigns.length > 0) setBulkCampaignTarget(localCampaigns[0].id);
    fetch("/api/campaigns", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.ok && Array.isArray(data.campaigns) && data.campaigns.length > 0) {
          setCampaigns(data.campaigns);
          setBulkCampaignTarget((prev) => prev || data.campaigns[0].id);
        }
      })
      .catch(() => {});
  }, []);

  const handleEnrollLeadsInCampaign = (leadIds: string[], campaignId: string) => {
    const camp = campaigns.find((c) => c.id === campaignId);
    if (!camp || leadIds.length === 0) return;
    const idSet = new Set(leadIds);
    const updatedLeadsForApi: Lead360Item[] = [];

    try {
      const rawLeads = localStorage.getItem("inhubflow_leads_360");
      const allStored: Lead360Item[] = rawLeads ? JSON.parse(rawLeads) : leads;
      const nowLabel = "Ahora mismo";
      const nextStored = (Array.isArray(allStored) ? allStored : []).map((l) => {
        if (!idSet.has(l.id)) return l;
        const targetListId = camp.targetListId || l.listId;
        const targetListName = camp.targetListName || l.listName;
        const nextLead: Lead360Item = {
          ...l,
          stage: l.stage === "lead_captured" ? "in_sequence" : l.stage,
          sequenceStatus: "in_progress",
          listId: targetListId,
          listName: targetListName,
          activeCampaignName: camp.name,
          lastActivityAt: nowLabel,
          timeline: [
            {
              id: `tl-enroll-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              timestamp: nowLabel,
              title: camp.name,
              detail: t("enrolledTimelineDetail", { campaign: camp.name }),
              type: "crm",
            },
            ...(l.timeline || []),
          ],
        };
        updatedLeadsForApi.push(nextLead);
        return nextLead;
      });
      localStorage.setItem("inhubflow_leads_360", JSON.stringify(nextStored));
      window.dispatchEvent(new CustomEvent(LEADS_STORE_CHANGE_EVENT));

      // Sincronizar con CampaignLeadsTracker (inhubflow_campaign_leads_tracker_v2)
      const trackerKey = "inhubflow_campaign_leads_tracker_v2";
      const rawTracker = localStorage.getItem(trackerKey);
      const trackerList: any[] = rawTracker ? JSON.parse(rawTracker) : [];
      const isMagnet = camp.code === "02_lead_magnet" || camp.id.includes("magnet");
      const isDirect = camp.code === "03_direct_contact" || camp.id.includes("direct");

      for (const enrolled of updatedLeadsForApi) {
        const idx = trackerList.findIndex(
          (item) =>
            item?.id === enrolled.id ||
            (enrolled.linkedinUrl && item?.linkedinUrl === enrolled.linkedinUrl)
        );
        const listIdResolved =
          camp.targetListId ||
          (isMagnet ? "list-n1-magnet" : isDirect ? "list-direct" : enrolled.listId || "list-general");
        const entry = {
          id: enrolled.id,
          fullName: enrolled.fullName,
          headline: enrolled.title || enrolled.company || "Profesional B2B",
          company: enrolled.company || "Empresa B2B",
          location: enrolled.location || t("remoteLabel"),
          linkedinUrl: enrolled.linkedinUrl,
          avatarUrl: enrolled.avatarUrl,
          listId: listIdResolved,
          listName: camp.targetListName || enrolled.listName || camp.name,
          monitorName: isDirect ? "Contacto Directo" : enrolled.signalSource || camp.name,
          monitorType: isMagnet ? "lead_magnet" : "custom",
          currentStepIndex: 0,
          completedStepIndices: [],
          status: "in_progress",
          lastActionTitle: t("enrolledTrackerAction"),
          lastActionAt: nowLabel,
          language: enrolled.language || "es",
        };
        if (idx >= 0) {
          trackerList[idx] = { ...trackerList[idx], ...entry };
        } else {
          trackerList.unshift(entry);
        }
      }
      localStorage.setItem(trackerKey, JSON.stringify(trackerList));

      if (updatedLeadsForApi.length > 0 && typeof fetch === "function") {
        fetch("/api/leads", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ leads: updatedLeadsForApi }),
        }).catch(() => {});
      }

      setSelectedLeadIds([]);
      setEnrollNotice(
        t("enrolledInCampaignNotice", { count: updatedLeadsForApi.length, campaign: camp.name })
      );
      setTimeout(() => setEnrollNotice(null), 6000);
    } catch {
      setEnrollNotice(t("enrolledErrorNotice"));
      setTimeout(() => setEnrollNotice(null), 5000);
    }
  };

  const getRegistryEntry = (lead: Lead360Item) => {
    const key = canonicalPersonKey(
      lead.linkedinUrl,
      (lead as unknown as { providerId?: string }).providerId,
      lead.id
    );
    return key ? registryMap[key] : undefined;
  };

  const getProtectionBadge = (lead: Lead360Item): { label: string; color: string } | null => {
    const entry = getRegistryEntry(lead);
    if (!entry || entry.status === "available") {
      return null;
    }
    if (entry.status === "in_campaign") {
      const prod = entry.activeProductKey
        ? entry.activeProductKey.replace(/-/g, " ")
        : t("protection.defaultOffer");
      return {
        label: t("protection.inCampaign", { product: prod }),
        color: "bg-blue-50 text-blue-700 dark:bg-blue-950/50 dark:text-blue-300",
      };
    }
    if (entry.status === "in_pipeline") {
      return {
        label: t("protection.inPipeline"),
        color: "bg-purple-50 text-purple-700 dark:bg-purple-950/50 dark:text-purple-300",
      };
    }
    if (entry.status === "customer") {
      return {
        label: t("protection.customer"),
        color: "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300",
      };
    }
    if (entry.status === "cooldown") {
      const until = entry.cooldownUntil ? new Date(entry.cooldownUntil).getTime() : 0;
      const diffMs = until - Date.now();
      if (diffMs > 0) {
        const days = Math.max(1, Math.ceil(diffMs / 86_400_000));
        return {
          label: t("protection.cooldown", { days }),
          color: "bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300",
        };
      }
      return null;
    }
    if (entry.status === "do_not_contact") {
      return {
        label: t("protection.doNotContact"),
        color: "bg-red-50 text-red-700 dark:bg-red-950/50 dark:text-red-300",
      };
    }
    return null;
  };

  const handleToggleDoNotContact = async (lead: Lead360Item) => {
    const entry = getRegistryEntry(lead);
    const isBlocked = entry?.status === "do_not_contact";
    setRegistryActionBusy(true);
    setRegistryNotice(null);
    try {
      const res = await fetch("/api/prospects/registry", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: isBlocked ? "clear_do_not_contact" : "do_not_contact",
          linkedinUrl: lead.linkedinUrl,
          providerId: (lead as unknown as { providerId?: string }).providerId,
          fullName: lead.fullName,
          leadId: lead.id,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data?.ok) {
        setRegistryNotice(data?.error || "No se pudo actualizar el estado de protección.");
      } else {
        await loadProspectRegistry();
        setRegistryNotice(
          isBlocked
            ? "Estado No Contactar eliminado. El prospecto vuelve a estar Disponible."
            : "Marcado como No Contactar. Ningún slot podrá prospectarlo."
        );
      }
    } catch {
      setRegistryNotice("Error de red al actualizar la protección.");
    } finally {
      setRegistryActionBusy(false);
    }
  };

  // Blindaje Anti-Restricciones LinkedIn:
  // Desactivado el scraping automático de resolveProfile en segundo plano al abrir Leads,
  // ya que acceder a lotes de perfiles repetidamente activa el límite comercial de LinkedIn.
  // Los avatares y ubicaciones se toman directamente de las señales y eventos capturados.

  const filteredLeads = useMemo(() => {
    return leads.filter((lead) => {
      const matchesSearch =
        lead.fullName.toLowerCase().includes(searchTerm.toLowerCase()) ||
        lead.company.toLowerCase().includes(searchTerm.toLowerCase()) ||
        lead.title.toLowerCase().includes(searchTerm.toLowerCase()) ||
        lead.location.toLowerCase().includes(searchTerm.toLowerCase());

      const targetListObj = lists.find((lg) => lg.id === selectedListFilter);
      const matchesList =
        selectedListFilter === "all" ||
        lead.listId === selectedListFilter ||
        (targetListObj?.competitorName && (
          lead.company?.toLowerCase().includes(targetListObj.competitorName.toLowerCase()) ||
          lead.signalSource?.toLowerCase().includes(targetListObj.competitorName.toLowerCase())
        ));
      const matchesStage = selectedStageFilter === "all" || lead.stage === selectedStageFilter;
      const matchesLang =
        selectedLangFilter === "all" || (lead.language || "es") === selectedLangFilter;
      const matchesScore =
        selectedScoreFilter === "all" ||
        (selectedScoreFilter === "100" && lead.intentScore >= 100) ||
        (selectedScoreFilter === "90" && lead.intentScore >= 90) ||
        (selectedScoreFilter === "80" && lead.intentScore >= 80);

      return matchesSearch && matchesList && matchesStage && matchesLang && matchesScore;
    });
  }, [leads, lists, searchTerm, selectedListFilter, selectedStageFilter, selectedLangFilter, selectedScoreFilter]);

  const allFilteredSelected =
    filteredLeads.length > 0 && filteredLeads.every((l) => selectedLeadIds.includes(l.id));

  const toggleSelectAllFiltered = () => {
    if (allFilteredSelected) {
      const filteredSet = new Set(filteredLeads.map((l) => l.id));
      setSelectedLeadIds((prev) => prev.filter((id) => !filteredSet.has(id)));
    } else {
      const next = new Set(selectedLeadIds);
      for (const l of filteredLeads) next.add(l.id);
      setSelectedLeadIds(Array.from(next));
    }
  };

  const toggleSelectOne = (leadId: string) => {
    setSelectedLeadIds((prev) =>
      prev.includes(leadId) ? prev.filter((id) => id !== leadId) : [...prev, leadId]
    );
  };

  const handleCreateManualLead = (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualFullName.trim()) return;
    addManualLead({
      fullName: manualFullName,
      title: manualTitle,
      company: manualCompany,
      location: manualLocation,
      linkedinUrl: manualLinkedinUrl,
      email: manualEmail,
      language: manualLanguage,
      listId: manualListId || undefined,
    });
    setIsAddingManualLead(false);
    setManualFullName("");
    setManualTitle("");
    setManualCompany("");
    setManualLocation("");
    setManualLinkedinUrl("");
    setManualEmail("");
  };

  const getStageLabel = (stage: CrmStage) => {
    switch (stage) {
      case "lead_captured":
        return { label: t("stageLeadCaptured"), color: "bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300" };
      case "in_sequence":
        return { label: t("stageInSequence"), color: "bg-blue-50 text-blue-700 dark:bg-blue-950/40 dark:text-blue-300" };
      case "connected_material_sent":
        return { label: t("stageMaterialSent"), color: "bg-brand-50 text-brand-600 dark:bg-brand-950/40 dark:text-brand-300" };
      case "active_conversation":
        return { label: t("stageActiveConversation"), color: "bg-purple-50 text-purple-700 dark:bg-purple-950/40 dark:text-purple-300" };
      case "meeting_scheduled":
        return { label: t("stageMeetingScheduled"), color: "bg-green-50 text-green-700 dark:bg-green-950/40 dark:text-green-400" };
      case "proposal_presented":
        return { label: t("stageProposalPresented"), color: "bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300" };
      case "closed_won":
        return { label: t("stageClosedWon"), color: "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300" };
      case "closed_lost":
        return { label: t("stageClosedLost"), color: "bg-red-50 text-red-700 dark:bg-red-950/40 dark:text-red-400" };
    }
  };

  const getSequenceBadge = (status: SequenceStatus, stage?: CrmStage) => {
    switch (status) {
      case "in_progress":
        if (stage === "lead_captured") {
          return { label: t("seqWaiting"), color: "bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-300" };
        }
        return { label: t("seqInProgress"), color: "bg-blue-50 text-blue-700 dark:bg-blue-950/40 dark:text-blue-300" };
      case "replied":
        return { label: t("seqReplied"), color: "bg-green-50 text-green-700 dark:bg-green-950/40 dark:text-green-400" };
      case "completed":
        return { label: t("seqCompleted"), color: "bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300" };
      case "paused":
        return { label: t("seqPaused"), color: "bg-amber-50 text-amber-700 dark:bg-amber-950/40 dark:text-amber-300" };
    }
  };

  const getLocalizedSignalSource = (source?: string) => {
    if (!source) return t("notAvailable");
    if (source.includes("Mis Posts") || source.includes("My Posts")) return t("sourceMyPosts");
    if (source.includes("Competitor") || source.includes("Competencia")) return t("sourceCompetitor");
    if (source.includes("Grupos") || source.includes("Groups")) return t("sourceGroups");
    if (source.startsWith("Interacciones Globales") || source.startsWith("Global Interactions")) {
      const match = source.match(/\((.*?)\)/);
      const topic = match ? match[1] : "";
      return t("sourceGlobal", { topic });
    }
    return source;
  };

  return (
    <div className="w-full space-y-6">
      {!hideBreadcrumb && <PageBreadcrumb pageTitle={t("pageTitle")} />}

      {/* Barra de control, exportación y filtros en el formato estándar de Card */}
      <div className="w-full rounded-lg border border-gray-300 bg-white dark:border-gray-800 dark:bg-white/3">
        <div className="flex flex-wrap items-center justify-between gap-4 px-6 py-5">
          <div>
            <h3 className="text-base font-medium text-gray-800 dark:text-white/90">
              {t("cardTitle")}
            </h3>
            <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
              {t("cardDesc")}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setIsAddingManualLead(true)}
              className="rounded-lg border border-brand-500 px-3 py-2 text-xs font-semibold text-brand-600 hover:bg-brand-50 dark:text-brand-400 dark:hover:bg-brand-950/20 transition"
            >
              {t("newLeadBtn")}
            </button>
            <Link
              href="/leads?tab=lists"
              onClick={(e) => {
                if (onTabChange) {
                  e.preventDefault();
                  onTabChange("lists");
                }
              }}
              className="rounded-lg border border-gray-300 px-3 py-2 text-xs font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-300"
            >
              {t("viewSignalLists", { count: lists.length })}
            </Link>
            <button
              type="button"
              onClick={() => exportLeadsToCsv(filteredLeads)}
              className="rounded-lg bg-brand-500 px-4 py-2 text-xs font-semibold text-white hover:bg-brand-600 transition"
            >
              {t("exportToCsv", { count: filteredLeads.length })}
            </button>
          </div>
        </div>

        {/* Filtros de Búsqueda y Segmentación */}
        <div className="border-t border-gray-300 px-6 py-5 sm:p-6 dark:border-gray-800 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
        <div>
          <input
            type="text"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder={t("searchLeadsPlaceholder")}
            className="w-full rounded-lg border border-gray-300 px-3.5 py-2 text-xs text-gray-800 focus:border-brand-500 focus:outline-hidden dark:border-gray-700 dark:bg-gray-800 dark:text-white"
          />
        </div>

        <div>
          <select
            value={selectedListFilter}
            onChange={(e) => setSelectedListFilter(e.target.value)}
            className="w-full rounded-lg border border-gray-300 px-3.5 py-2 text-xs text-gray-800 focus:border-brand-500 focus:outline-hidden dark:border-gray-700 dark:bg-gray-800 dark:text-white"
          >
            <option value="all">{t("allSignalLists")}</option>
            {lists.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </div>

        <div>
          <select
            value={selectedStageFilter}
            onChange={(e) => setSelectedStageFilter(e.target.value)}
            className="w-full rounded-lg border border-gray-300 px-3.5 py-2 text-xs text-gray-800 focus:border-brand-500 focus:outline-hidden dark:border-gray-700 dark:bg-gray-800 dark:text-white"
          >
            <option value="all">{t("allFunnelStages")}</option>
            <option value="lead_captured">{t("stageLeadCaptured")}</option>
            <option value="in_sequence">{t("stageInSequenceOption")}</option>
            <option value="connected_material_sent">{t("stageMaterialSent")}</option>
            <option value="active_conversation">{t("stageActiveConversation")}</option>
            <option value="meeting_scheduled">{t("stageMeetingScheduled")}</option>
            <option value="proposal_presented">{t("stageProposalPresented")}</option>
            <option value="closed_won">{t("stageClosedWon")}</option>
            <option value="closed_lost">{t("stageClosedLost")}</option>
          </select>
        </div>

        <div>
          <select
            value={selectedLangFilter}
            onChange={(e) => setSelectedLangFilter(e.target.value)}
            className="w-full rounded-lg border border-gray-300 px-3.5 py-2 text-xs text-gray-800 focus:border-brand-500 focus:outline-hidden dark:border-gray-700 dark:bg-gray-800 dark:text-white"
          >
            <option value="all">{t("allLanguages")}</option>
            <option value="es">{t("langEs")}</option>
            <option value="pt">{t("langPt")}</option>
            <option value="en">{t("langEn")}</option>
          </select>
        </div>

        <div>
          <select
            value={selectedScoreFilter}
            onChange={(e) => setSelectedScoreFilter(e.target.value)}
            className="w-full rounded-lg border border-gray-300 px-3.5 py-2 text-xs text-gray-800 focus:border-brand-500 focus:outline-hidden dark:border-gray-700 dark:bg-gray-800 dark:text-white"
          >
            <option value="all">{t("allScores")}</option>
            <option value="100">{t("score100")}</option>
            <option value="90">{t("score90")}</option>
            <option value="80">{t("score80")}</option>
          </select>
        </div>
        </div>

        {enrollNotice && (
          <div className="border-t border-emerald-200 bg-emerald-50/70 dark:border-emerald-900/50 dark:bg-emerald-950/30 px-6 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs font-semibold text-emerald-800 dark:text-emerald-300">
            <span>{enrollNotice}</span>
            <Link href="/campaigns" className="underline hover:text-emerald-900 dark:hover:text-emerald-200">
              {t("viewCampaignsLink")} &rarr;
            </Link>
          </div>
        )}

        {selectedLeadIds.length > 0 && (
          <div className="border-t border-brand-200 bg-brand-50/60 dark:border-brand-900/40 dark:bg-brand-950/20 px-6 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
            <span className="font-bold text-brand-700 dark:text-brand-300">
              {t("selectedLeadsCount", { count: selectedLeadIds.length })}
            </span>
            <div className="flex flex-wrap items-center gap-2">
              {campaigns.length > 0 && (
                <>
                  <select
                    value={bulkCampaignTarget}
                    onChange={(e) => setBulkCampaignTarget(e.target.value)}
                    className="rounded-lg border border-emerald-300 bg-white px-2.5 py-1.5 text-xs font-medium dark:border-emerald-800 dark:bg-gray-900 dark:text-white"
                  >
                    <option value="">{t("selectCampaignPlaceholder")}</option>
                    {campaigns.map((camp) => (
                      <option key={camp.id} value={camp.id}>
                        {camp.name}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={!bulkCampaignTarget}
                    onClick={() => handleEnrollLeadsInCampaign(selectedLeadIds, bulkCampaignTarget)}
                    className="rounded-lg bg-emerald-600 px-3 py-1.5 font-semibold text-white hover:bg-emerald-700 disabled:opacity-40 transition"
                  >
                    {t("enrollInCampaignBtn")}
                  </button>
                </>
              )}

              <select
                value={bulkStageTarget}
                onChange={(e) => setBulkStageTarget(e.target.value as CrmStage)}
                className="rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-xs dark:border-gray-700 dark:bg-gray-900 dark:text-white"
              >
                <option value="lead_captured">{t("stageLeadCaptured")}</option>
                <option value="in_sequence">{t("stageInSequence")}</option>
                <option value="connected_material_sent">{t("stageMaterialSent")}</option>
                <option value="active_conversation">{t("stageActiveConversation")}</option>
                <option value="meeting_scheduled">{t("stageMeetingScheduled")}</option>
                <option value="proposal_presented">{t("stageProposalPresented")}</option>
                <option value="closed_won">{t("stageClosedWon")}</option>
                <option value="closed_lost">{t("stageClosedLost")}</option>
              </select>
              <button
                type="button"
                onClick={() => {
                  bulkUpdateLeadsStage(selectedLeadIds, bulkStageTarget);
                  setSelectedLeadIds([]);
                }}
                className="rounded-lg bg-brand-500 px-3 py-1.5 font-semibold text-white hover:bg-brand-600 transition"
              >
                {t("applyStageBtn")}
              </button>

              {lists.length > 0 && (
                <>
                  <select
                    value={bulkListTarget}
                    onChange={(e) => setBulkListTarget(e.target.value)}
                    className="rounded-lg border border-gray-300 bg-white px-2.5 py-1.5 text-xs dark:border-gray-700 dark:bg-gray-900 dark:text-white"
                  >
                    <option value="">{t("moveToListPlaceholder")}</option>
                    {lists.map((lg) => (
                      <option key={lg.id} value={lg.id}>
                        {lg.name}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={!bulkListTarget}
                    onClick={() => {
                      if (!bulkListTarget) return;
                      bulkMoveLeadsToList(selectedLeadIds, bulkListTarget);
                      setSelectedLeadIds([]);
                      setBulkListTarget("");
                    }}
                    className="rounded-lg border border-brand-500 px-3 py-1.5 font-semibold text-brand-600 hover:bg-brand-50 disabled:opacity-40 dark:text-brand-400 transition"
                  >
                    {t("moveBtn")}
                  </button>
                </>
              )}

              <button
                type="button"
                onClick={() => {
                  const idSet = new Set(selectedLeadIds);
                  exportLeadsToCsv(filteredLeads.filter((l) => idSet.has(l.id)));
                }}
                className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 font-semibold text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-200 transition"
              >
                {t("exportSelectionBtn")}
              </button>

              <button
                type="button"
                onClick={() => {
                  if (confirm(t("confirmBulkDelete", { count: selectedLeadIds.length }))) {
                    bulkDeleteLeads(selectedLeadIds);
                    setSelectedLeadIds([]);
                  }
                }}
                className="rounded-lg border border-red-200 bg-white px-3 py-1.5 font-semibold text-red-600 hover:bg-red-50 dark:border-red-900/50 dark:bg-gray-900 dark:text-red-400 transition"
              >
                {t("deleteBtn")}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Tabla de Directorio 360 */}
      <ComponentCard
        title={t("prospectsRegistered", { count: filteredLeads.length })}
        desc={t("prospectsRegisteredDesc")}
      >
        {!isLoaded ? (
          <p className="text-xs text-gray-400 py-4">{t("loadingProspects")}</p>
        ) : filteredLeads.length === 0 ? (
          <p className="text-xs text-gray-400 py-8 text-center">
            {t("noProspectsFound")}
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-gray-200 text-xs leading-5 font-medium tracking-wider uppercase text-gray-400 [&_th]:font-semibold dark:border-gray-800">
                <tr>
                  <th className="pb-3 w-[34px] pr-2">
                    <input
                      type="checkbox"
                      checked={allFilteredSelected}
                      onChange={toggleSelectAllFiltered}
                      aria-label="Seleccionar todos"
                      className="h-4 w-4 rounded border-gray-300 text-brand-500 focus:ring-brand-500 cursor-pointer"
                    />
                  </th>
                  <th className="pb-3 w-[210px] min-w-[195px] pr-5">{t("colProspect")}</th>
                  <th className="pb-3 w-[240px] min-w-[210px] pr-6">{t("colJob")}</th>
                  <th className="pb-3 w-[170px] min-w-[155px] pr-6 whitespace-nowrap">{t("colSignalSource")}</th>
                  <th className="pb-3 w-[140px] min-w-[130px] pr-6 whitespace-nowrap text-left">{t("colScore")}</th>
                  <th className="pb-3 w-[125px] min-w-[115px] pr-6 whitespace-nowrap text-left">{t("colSequenceStatus")}</th>
                  <th className="pb-3 w-[135px] min-w-[130px] whitespace-nowrap text-right pr-1">{t("colActions")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200 text-sm dark:divide-gray-800">
                {filteredLeads.map((lead) => {
                  const sequenceBadge = getSequenceBadge(lead.sequenceStatus, lead.stage);

                  return (
                    <tr key={lead.id} className="hover:bg-gray-50/50 dark:hover:bg-white/2 transition">
                      {/* Checkbox selección múltiple */}
                      <td className="py-3.5 pr-2 w-[34px]">
                        <input
                          type="checkbox"
                          checked={selectedLeadIds.includes(lead.id)}
                          onChange={() => toggleSelectOne(lead.id)}
                          aria-label={`Seleccionar ${lead.fullName}`}
                          className="h-4 w-4 rounded border-gray-300 text-brand-500 focus:ring-brand-500 cursor-pointer"
                        />
                      </td>
                      {/* Columna: Prospecto */}
                      <td className="py-3.5 pr-5 w-[210px] min-w-[195px]">
                        <div className="flex items-center gap-3">
                          <ProspectAvatar
                            imageUrl={lead.avatarUrl}
                            name={lead.fullName}
                            size="md"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <h4 className="text-sm font-semibold text-gray-900 dark:text-white truncate">
                                {lead.fullName}
                              </h4>
                              <LeadLanguageBadge language={lead.language} />
                            </div>
                            <p className="text-xs text-gray-400 truncate mt-0.5">
                              {lead.location && !/no especificado/i.test(lead.location)
                                ? lead.location
                                : t("remoteLabel")}
                            </p>
                          </div>
                        </div>
                      </td>

                      {/* Columna: Cargo (Truncado estético con ... y tooltip nativo) */}
                      <td className="py-3.5 pr-6 w-[240px] min-w-[210px]">
                        <p
                          className="text-sm font-medium text-gray-700 dark:text-gray-200 truncate leading-snug cursor-help"
                          title={lead.title}
                        >
                          {truncateText(lead.title, 50)}
                        </p>
                      </td>

                      {/* Columna: Origen de Señal */}
                      <td className="py-3.5 pr-6 w-[170px] min-w-[155px] whitespace-nowrap">
                        <span
                          className="rounded-lg bg-brand-50 px-2.5 py-1 text-xs font-semibold text-brand-700 dark:bg-brand-950 dark:text-brand-300 inline-block max-w-[145px] truncate align-middle border border-brand-100 dark:border-brand-900/40"
                          title={getLocalizedSignalSource(lead.signalSource)}
                        >
                          {truncateText(getLocalizedSignalSource(lead.signalSource), 24)}
                        </span>
                      </td>

                      {/* Columna: Puntuación */}
                      <td className="py-3.5 pr-6 w-[140px] min-w-[130px] whitespace-nowrap text-left">
                        <LeadScoreBadge score={lead.intentScore} signalLevel={lead.signalLevel} />
                      </td>

                      {/* Columna: Estado Secuencia */}
                      <td className="py-3.5 pr-6 w-[145px] min-w-[130px] whitespace-nowrap text-left">
                        <div className="flex flex-col items-start gap-1">
                          <span className={`rounded-full px-3 py-1 text-xs font-semibold inline-flex items-center justify-center ${sequenceBadge.color}`}>
                            {sequenceBadge.label}
                          </span>
                          {(() => {
                            const prot = getProtectionBadge(lead);
                            if (!prot) return null;
                            return (
                              <span
                                className={`rounded-full px-2.5 py-0.5 text-[11px] font-medium inline-flex items-center justify-center max-w-[160px] truncate ${prot.color}`}
                                title={prot.label}
                              >
                                {prot.label}
                              </span>
                            );
                          })()}
                        </div>
                      </td>

                      {/* Columna: Acciones (Ficha, Campaña y Chat) */}
                      <td className="py-3.5 pl-1 pr-1 w-[175px] min-w-[165px] text-right whitespace-nowrap space-x-1">
                        <button
                          type="button"
                          onClick={() => setSelectedLeadFor360(lead)}
                          className="rounded-lg border border-brand-500 px-2 py-1 text-xs font-semibold text-brand-600 hover:bg-brand-50 dark:text-brand-400 dark:hover:bg-brand-950/20 transition shadow-2xs"
                          title={t("viewDetails")}
                        >
                          {t("actionRecord")}
                        </button>
                        {campaigns.length > 0 && (
                          <button
                            type="button"
                            onClick={() =>
                              handleEnrollLeadsInCampaign(
                                [lead.id],
                                bulkCampaignTarget || campaigns[0].id
                              )
                            }
                            className="rounded-lg border border-emerald-300 bg-emerald-50/70 px-2 py-1 text-xs font-semibold text-emerald-700 hover:bg-emerald-100 dark:border-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-300 transition"
                            title={t("enrollCampaign")}
                          >
                            {t("enrollShortBtn")}
                          </button>
                        )}
                        <Link
                          href={`/inbox?leadName=${encodeURIComponent(lead.fullName)}`}
                          className="rounded-lg border border-gray-300 px-2 py-1 text-xs font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-300 transition"
                          title={t("openChatInInbox")}
                        >
                          {t("actionChat")}
                        </Link>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </ComponentCard>

      {/* Modal Interactivo: Ficha del Contacto */}
      {selectedLeadFor360 && (
        <div className="fixed inset-0 z-99999 flex items-center justify-center bg-black/60 p-4">
          <div className="max-h-[92vh] w-full max-w-3xl overflow-y-auto custom-scrollbar rounded-lg bg-white p-6 shadow-theme-xl dark:bg-gray-900 border border-gray-300 dark:border-gray-800 space-y-4">
            {/* Cabecera de la Ficha */}
            <div className="flex items-start justify-between border-b border-gray-300 pb-4 dark:border-gray-800 gap-3">
              <div className="flex items-center gap-3 min-w-0 flex-1">
                <ProspectAvatar
                  imageUrl={selectedLeadFor360.avatarUrl}
                  name={selectedLeadFor360.fullName}
                  size="xl"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <h3 className="text-base font-bold text-gray-900 dark:text-white truncate">
                      {selectedLeadFor360.fullName}
                    </h3>
                    <LeadLanguageBadge language={selectedLeadFor360.language} />
                  </div>
                  <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                    {selectedLeadFor360.company && !/no especificado/i.test(selectedLeadFor360.company)
                      ? `${selectedLeadFor360.company} • `
                      : ""}
                    {selectedLeadFor360.location && !/no especificado/i.test(selectedLeadFor360.location)
                      ? selectedLeadFor360.location
                      : "Remoto"}
                  </p>
                  {selectedLeadFor360.linkedinUrl && (
                    <a
                      href={selectedLeadFor360.linkedinUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="text-xs text-brand-600 hover:underline dark:text-brand-400 font-semibold inline-flex items-center gap-1 mt-0.5"
                    >
                      Ver Perfil en LinkedIn &rarr;
                    </a>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedLeadFor360(null)}
                className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 font-bold p-1 text-sm rounded-lg hover:bg-gray-100 dark:hover:bg-gray-800 shrink-0"
                title={t("closeRecord")}
              >
                ✕ {t("close")}
              </button>
            </div>

            {/* Titular Profesional y Cargo Completo (LinkedIn Headline íntegro) */}
            <div className="rounded-lg border border-purple-200 bg-purple-25/50 p-4 dark:border-purple-900/50 dark:bg-purple-950/20">
              <span className="text-xs leading-5 font-normal tracking-normal uppercase text-gray-400 block mb-1">
                {t("fullTitleLinkedIn")}
              </span>
              <p className="text-xs font-semibold text-gray-900 dark:text-white leading-relaxed">
                {selectedLeadFor360.title}
              </p>
            </div>

            {/* Datos de Contacto y Estado Rápido */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-4 bg-gray-50 rounded-lg dark:bg-gray-800/50 text-xs">
              <div>
                <span className="text-xs leading-5 font-normal tracking-normal text-gray-400 uppercase block">{t("corporateEmail")}</span>
                <span className="font-semibold text-gray-800 dark:text-gray-200">
                  {selectedLeadFor360.email || t("notAvailable")}
                </span>
              </div>
              <div>
                <span className="text-xs leading-5 font-normal tracking-normal text-gray-400 uppercase block">{t("phone")}</span>
                <span className="font-semibold text-gray-800 dark:text-gray-200">
                  {selectedLeadFor360.phone || "No disponible"}
                </span>
              </div>
              <div>
                <span className="text-xs leading-5 font-normal tracking-normal text-gray-400 uppercase block mb-1">{t("intentScore")}</span>
                <LeadScoreBadge score={selectedLeadFor360.intentScore} signalLevel={selectedLeadFor360.signalLevel} size="md" />
              </div>
            </div>

            {/* Configuración Rápida de Etapa y Secuencia */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 p-4 border border-gray-300 rounded-lg dark:border-gray-800">
              <div>
                <label className="block text-xs leading-5 font-normal tracking-normal uppercase text-gray-400 mb-1">
                  {t("pipelineStage")}
                </label>
                <select
                  value={selectedLeadFor360.stage}
                  onChange={(e) => {
                    const nextStage = e.target.value as CrmStage;
                    updateLeadStage(selectedLeadFor360.id, nextStage);
                    setSelectedLeadFor360({
                      ...selectedLeadFor360,
                      stage: nextStage,
                    });
                  }}
                  className="w-full rounded-lg border border-gray-300 p-2 text-xs font-semibold text-gray-900 dark:border-gray-700 dark:bg-gray-800 dark:text-white"
                >
                  <option value="lead_captured">{t("stageLeadCaptured")}</option>
                  <option value="in_sequence">{t("stageInSequence")}</option>
                  <option value="connected_material_sent">{t("stageMaterialSent")}</option>
                  <option value="active_conversation">{t("stageActiveConversation")}</option>
                  <option value="meeting_scheduled">{t("stageMeetingScheduled")}</option>
                  <option value="proposal_presented">{t("stageProposalPresented")}</option>
                  <option value="closed_won">{t("stageClosedWon")}</option>
                  <option value="closed_lost">{t("stageClosedLost")}</option>
                </select>
              </div>

              <div>
                <label className="block text-xs leading-5 font-normal tracking-normal uppercase text-gray-400 mb-1">
                  {t("sequenceStatus")}
                </label>
                <select
                  value={selectedLeadFor360.sequenceStatus}
                  onChange={(e) => {
                    const nextStatus = e.target.value as SequenceStatus;
                    updateLeadSequenceStatus(selectedLeadFor360.id, nextStatus);
                    setSelectedLeadFor360({
                      ...selectedLeadFor360,
                      sequenceStatus: nextStatus,
                    });
                  }}
                  className="w-full rounded-lg border border-gray-300 p-2 text-xs font-semibold text-gray-900 dark:border-gray-700 dark:bg-gray-800 dark:text-white"
                >
                  <option value="in_progress">{t("seqInProgress")}</option>
                  <option value="replied">{t("seqReplied")}</option>
                  <option value="paused">{t("seqPaused")}</option>
                  <option value="completed">{t("seqCompleted")}</option>
                </select>
              </div>
            </div>

            {/* Historial Cronológico de Flujo (Timeline) */}
            <div>
              <h4 className="text-xs leading-5 font-normal tracking-normal uppercase text-gray-400 mb-3">
                {t("flowTimeline")}
              </h4>
              <div className="space-y-3 border-l-2 border-brand-500/50 pl-4 ml-2">
                {selectedLeadFor360.timeline.map((event) => (
                  <div key={event.id} className="relative space-y-1">
                    <span className="absolute -left-[21px] top-1 h-2.5 w-2.5 rounded-full bg-brand-500"></span>
                    <div className="flex items-center justify-between">
                      <h5 className="text-xs font-bold text-gray-900 dark:text-white">
                        {event.title}
                      </h5>
                      <span className="text-xs text-gray-400">{event.timestamp}</span>
                    </div>
                    <p className="text-xs text-gray-600 dark:text-gray-300 leading-relaxed">
                      {event.detail}
                    </p>
                  </div>
                ))}
              </div>
            </div>

            {/* Botones de Acción */}
            {registryNotice && (
              <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-medium text-amber-800 dark:border-amber-900/50 dark:bg-amber-950/40 dark:text-amber-200">
                {registryNotice}
              </div>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-4 border-t border-gray-300 dark:border-gray-800">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    deleteLead(selectedLeadFor360.id);
                    setSelectedLeadFor360(null);
                  }}
                  className="rounded-lg border border-red-200 px-3 py-2 text-xs font-medium text-red-600 hover:bg-red-50 dark:border-red-900/50 dark:text-red-400"
                >
                  {t("deleteProspect")}
                </button>
                <button
                  type="button"
                  disabled={registryActionBusy}
                  onClick={() => handleToggleDoNotContact(selectedLeadFor360)}
                  className={`rounded-lg border px-3 py-2 text-xs font-semibold transition disabled:opacity-50 ${
                    getRegistryEntry(selectedLeadFor360)?.status === "do_not_contact"
                      ? "border-emerald-300 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-300"
                      : "border-red-300 bg-red-50 text-red-700 hover:bg-red-100 dark:border-red-900 dark:bg-red-950/40 dark:text-red-300"
                  }`}
                >
                  {getRegistryEntry(selectedLeadFor360)?.status === "do_not_contact"
                    ? "Quitar No Contactar"
                    : "No Contactar"}
                </button>
              </div>

              <div className="flex flex-wrap gap-2">
                {campaigns.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      handleEnrollLeadsInCampaign(
                        [selectedLeadFor360.id],
                        bulkCampaignTarget || campaigns[0].id
                      );
                      setSelectedLeadFor360(null);
                    }}
                    className="rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700 transition"
                  >
                    {t("enrollInCampaignBtn")}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setSelectedLeadFor360(null)}
                  className="rounded-lg border border-gray-300 px-4 py-2 text-xs font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-300"
                >
                  {t("close")}
                </button>
                <Link
                  href={`/inbox?leadName=${encodeURIComponent(selectedLeadFor360.fullName)}`}
                  className="rounded-lg bg-brand-500 px-4 py-2 text-xs font-semibold text-white hover:bg-brand-600 transition"
                >
                  {t("openChatInInbox")}
                </Link>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Nuevo Lead Manual */}
      {isAddingManualLead && (
        <div className="fixed inset-0 z-99999 flex items-center justify-center bg-black/60 p-4">
          <div className="w-full max-w-lg rounded-lg bg-white p-6 shadow-theme-xl dark:bg-gray-900 border border-gray-300 dark:border-gray-800 space-y-4">
            <div className="flex items-center justify-between border-b border-gray-300 pb-3 dark:border-gray-800">
              <h3 className="text-base font-bold text-gray-900 dark:text-white">
                {t("manualModal.title")}
              </h3>
              <button
                type="button"
                onClick={() => setIsAddingManualLead(false)}
                className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 font-bold p-1"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleCreateManualLead} className="space-y-3 text-xs">
              <div>
                <label className="block uppercase text-gray-400 mb-1">{t("manualModal.fullNameLabel")}</label>
                <input
                  type="text"
                  required
                  value={manualFullName}
                  onChange={(e) => setManualFullName(e.target.value)}
                  placeholder={t("manualModal.fullNamePlaceholder")}
                  className="w-full rounded-lg border border-gray-300 px-3 py-2 text-gray-800 dark:border-gray-700 dark:bg-gray-800 dark:text-white"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block uppercase text-gray-400 mb-1">{t("manualModal.jobLabel")}</label>
                  <input
                    type="text"
                    value={manualTitle}
                    onChange={(e) => setManualTitle(e.target.value)}
                    placeholder={t("manualModal.jobPlaceholder")}
                    className="w-full rounded-lg border border-gray-300 px-3 py-2 text-gray-800 dark:border-gray-700 dark:bg-gray-800 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block uppercase text-gray-400 mb-1">{t("manualModal.companyLabel")}</label>
                  <input
                    type="text"
                    value={manualCompany}
                    onChange={(e) => setManualCompany(e.target.value)}
                    placeholder={t("manualModal.companyPlaceholder")}
                    className="w-full rounded-lg border border-gray-300 px-3 py-2 text-gray-800 dark:border-gray-700 dark:bg-gray-800 dark:text-white"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block uppercase text-gray-400 mb-1">{t("manualModal.locationLabel")}</label>
                  <input
                    type="text"
                    value={manualLocation}
                    onChange={(e) => setManualLocation(e.target.value)}
                    placeholder={t("manualModal.locationPlaceholder")}
                    className="w-full rounded-lg border border-gray-300 px-3 py-2 text-gray-800 dark:border-gray-700 dark:bg-gray-800 dark:text-white"
                  />
                </div>
                <div>
                  <label className="block uppercase text-gray-400 mb-1">{t("manualModal.emailLabel")}</label>
                  <input
                    type="email"
                    value={manualEmail}
                    onChange={(e) => setManualEmail(e.target.value)}
                    placeholder="laura@empresa.com"
                    className="w-full rounded-lg border border-gray-300 px-3 py-2 text-gray-800 dark:border-gray-700 dark:bg-gray-800 dark:text-white"
                  />
                </div>
              </div>
              <div>
                <label className="block uppercase text-gray-400 mb-1">{t("manualModal.linkedinLabel")}</label>
                <input
                  type="url"
                  value={manualLinkedinUrl}
                  onChange={(e) => setManualLinkedinUrl(e.target.value)}
                  placeholder="https://www.linkedin.com/in/..."
                  className="w-full rounded-lg border border-gray-300 px-3 py-2 text-gray-800 dark:border-gray-700 dark:bg-gray-800 dark:text-white"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block uppercase text-gray-400 mb-1">{t("manualModal.languageLabel")}</label>
                  <select
                    value={manualLanguage}
                    onChange={(e) => setManualLanguage(e.target.value as "es" | "pt" | "en")}
                    className="w-full rounded-lg border border-gray-300 px-3 py-2 text-gray-800 dark:border-gray-700 dark:bg-gray-800 dark:text-white"
                  >
                    <option value="es">{t("langEs")}</option>
                    <option value="pt">{t("langPt")}</option>
                    <option value="en">{t("langEn")}</option>
                  </select>
                </div>
                <div>
                  <label className="block uppercase text-gray-400 mb-1">{t("manualModal.listLabel")}</label>
                  <select
                    value={manualListId}
                    onChange={(e) => setManualListId(e.target.value)}
                    className="w-full rounded-lg border border-gray-300 px-3 py-2 text-gray-800 dark:border-gray-700 dark:bg-gray-800 dark:text-white"
                  >
                    <option value="">{t("manualModal.noListOption")}</option>
                    {lists.map((lg) => (
                      <option key={lg.id} value={lg.id}>
                        {lg.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="flex justify-end gap-2 pt-3 border-t border-gray-300 dark:border-gray-800">
                <button
                  type="button"
                  onClick={() => setIsAddingManualLead(false)}
                  className="rounded-lg border border-gray-300 px-4 py-2 font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-300"
                >
                  {t("cancel")}
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-brand-500 px-5 py-2 font-semibold text-white hover:bg-brand-600 transition"
                >
                  {t("manualModal.saveBtn")}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
