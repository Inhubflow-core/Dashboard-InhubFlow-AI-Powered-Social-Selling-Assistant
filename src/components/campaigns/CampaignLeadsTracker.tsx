"use client";

import React, { useState, useMemo, useEffect } from "react";
import { useTranslations } from "next-intl";
import {
  Search,
  Eye,
  ThumbsUp,
  UserPlus,
  Send,
  Check,
  ExternalLink,
  RotateCcw,
  CheckCircle2,
  AlertCircle,
  Play,
  Radio,
  ShieldCheck,
  X,
  RefreshCw,
  Users,
} from "lucide-react";
import ProspectAvatar from "@/components/leads/ProspectAvatar";
import LeadLanguageBadge from "@/components/leads/LeadLanguageBadge";
import type {
  LinearSequenceCampaign,
  SequenceStepItem,
  SocialStepType,
} from "@/lib/campaigns/types";
import type { Lead360Item, LeadListGroup } from "@/lib/leads/types";
import { LEADS_STORE_CHANGE_EVENT } from "@/lib/leads/store";
import type { ConnectedLinkedInAccount } from "@/lib/unipile/types";
import type { CampaignExecutionLog } from "@/lib/campaigns/runner";
import { recordOutgoingCampaignMessage } from "@/lib/inbox/store";

export interface LeadCampaignTrackerItem {
  id: string;
  fullName: string;
  headline: string;
  company: string;
  location?: string;
  linkedinUrl: string;
  avatarUrl?: string;
  listId: string;
  listName: string;
  monitorName: string;
  monitorType: "lead_magnet" | "competitor" | "group" | "global" | "custom";
  currentStepIndex: number; // 0..N
  completedStepIndices: number[];
  status: "in_progress" | "waiting_delay" | "completed" | "replied" | "failed";
  lastActionTitle: string;
  lastActionAt: string;
  nextStepAtIso?: string;
  language?: "es" | "pt" | "en";
}

const STORAGE_KEY = "inhubflow_campaign_leads_tracker_v2";
const LEGACY_STORAGE_KEY = "inhubflow_campaign_leads_tracker_v1";

// Filtros para depurar leads de ejemplo anteriores
const FAKE_MOCK_IDS = new Set([
  "lead-carolina-mendes",
  "lead-carlos-aranguren",
  "lead-mariana-rios",
  "lead-diego-forlan",
  "lead-sofia-valenzuela",
]);

const FAKE_NAMES = [
  "Carolina Mendes",
  "Carlos Aranguren",
  "Mariana Ríos",
  "Diego Forlán",
  "Sofía Valenzuela",
];

// Estado inicial limpio multi-tenant (sin datos personales fijos)
const INITIAL_TRACKER_LEADS: LeadCampaignTrackerItem[] = [];

function resolveTrackerMonitorType(lead: Lead360Item): LeadCampaignTrackerItem["monitorType"] {
  if (
    lead.signalLevel === "level_1" ||
    /n1|magnet/i.test(lead.listId || "") ||
    /lead\s*magnet|mis posts/i.test(lead.signalSource || "")
  ) {
    return "lead_magnet";
  }
  if (lead.signalLevel === "level_2" || /competitor|competencia/i.test(lead.signalSource || "")) {
    return "competitor";
  }
  if (lead.signalLevel === "level_4" || /global/i.test(lead.signalSource || "")) {
    return "global";
  }
  return "custom";
}

function syncLeadProgressToCrm(params: {
  leadId: string;
  linkedinUrl?: string;
  stepTitle: string;
  stepType?: SocialStepType;
  isSequenceCompleted: boolean;
}) {
  if (typeof window === "undefined") return;
  try {
    const raw = localStorage.getItem("inhubflow_leads_360");
    if (!raw) return;
    const parsed: Lead360Item[] = JSON.parse(raw);
    if (!Array.isArray(parsed)) return;

    let changedLead: Lead360Item | null = null;
    const updated = parsed.map((l) => {
      const matches =
        l.id === params.leadId ||
        (params.linkedinUrl && l.linkedinUrl && l.linkedinUrl === params.linkedinUrl);
      if (!matches) return l;

      const isMessageOrConnect =
        params.stepType &&
        ["connect", "connect_message", "message_icebreaker", "message_followup", "message_value_prop"].includes(
          params.stepType
        );
      const nextStage: Lead360Item["stage"] =
        params.isSequenceCompleted || params.stepType?.startsWith("message")
          ? l.stage === "active_conversation" || l.stage === "meeting_scheduled" || l.stage === "closed_won"
            ? l.stage
            : "connected_material_sent"
          : l.stage === "lead_captured" && isMessageOrConnect
          ? "in_sequence"
          : l.stage === "lead_captured"
          ? "in_sequence"
          : l.stage;

      const ev = {
        id: `tl-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        timestamp: "Ahora mismo",
        title: `Campaña: ${params.stepTitle}`,
        detail: params.isSequenceCompleted
          ? "Secuencia de prospección completada exitosamente."
          : `Paso "${params.stepTitle}" ejecutado en LinkedIn.`,
        type: (params.stepType?.startsWith("message") ? "dm" : params.stepType === "visit" ? "visit" : "crm") as any,
      };

      changedLead = {
        ...l,
        stage: nextStage,
        sequenceStatus: params.isSequenceCompleted ? "completed" : "in_progress",
        lastActivityAt: "Ahora mismo",
        timeline: [ev, ...(l.timeline || [])],
      };
      return changedLead;
    });

    if (changedLead) {
      localStorage.setItem("inhubflow_leads_360", JSON.stringify(updated));
      window.dispatchEvent(new CustomEvent(LEADS_STORE_CHANGE_EVENT));
      if (typeof fetch === "function") {
        fetch("/api/leads", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ leads: [changedLead] }),
        }).catch(() => {});
      }
    }
  } catch {}
}

interface CampaignLeadsTrackerProps {
  activeCampaign: LinearSequenceCampaign;
  leadLists: LeadListGroup[];
  allLeads: Lead360Item[];
  activeAccount: ConnectedLinkedInAccount | null;
  linkedListId?: string | null;
  onLogGenerated?: (log: CampaignExecutionLog) => void;
}

export function CampaignLeadsTracker({
  activeCampaign,
  leadLists,
  allLeads,
  activeAccount,
  linkedListId,
  onLogGenerated,
}: CampaignLeadsTrackerProps) {
  const t = useTranslations("campaigns");
  const [leadsTracker, setLeadsTracker] = useState<LeadCampaignTrackerItem[]>([]);

  const getStepMiniLabel = (step: SequenceStepItem) => {
    switch (step.type) {
      case "visit": return t("palette.visitTitle").split(" ")[0];
      case "like_comment": return t("palette.likeCommentTitle").split(" ")[0];
      case "connect":
      case "connect_message": return t("palette.connectTitle").split(" ")[0];
      case "message_icebreaker":
      case "message_followup":
      case "message_value_prop": return t("palette.icebreakerTitle").split(" ")[0];
      default: return (step.title || "").split(" ")[0];
    }
  };

  // Filtros
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedListFilter, setSelectedListFilter] = useState(linkedListId || "all");
  const [selectedMonitorFilter, setSelectedMonitorFilter] = useState("all");
  const [selectedStatusFilter, setSelectedStatusFilter] = useState("all");
  const [isExecutingBatch, setIsExecutingBatch] = useState(false);

  useEffect(() => {
    if (linkedListId) {
      setSelectedListFilter(linkedListId);
    }
  }, [linkedListId]);

  // Estado de ejecución por fila
  const [executingLeadId, setExecutingLeadId] = useState<string | null>(null);
  const [rowNotice, setRowNotice] = useState<{ leadId: string; message: string; ok: boolean } | null>(null);

  // Cargar estado desde localStorage depurando datos fake y fusionando con prospectos reales
  useEffect(() => {
    try {
      let raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) {
        // Migrar de v1 limpiando datos fake
        raw = localStorage.getItem(LEGACY_STORAGE_KEY);
        if (raw) {
          try {
            localStorage.removeItem(LEGACY_STORAGE_KEY);
          } catch {}
        }
      }

      let loadedList: LeadCampaignTrackerItem[] = [];
      if (raw) {
        try {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) loadedList = parsed;
        } catch {
          loadedList = [];
        }
      }

      // Purgar datos fake antiguos
      let cleanList = loadedList.filter((item) => {
        if (!item || !item.id) return false;
        if (FAKE_MOCK_IDS.has(item.id)) return false;
        if (FAKE_NAMES.some((fn) => item.fullName?.toLowerCase().includes(fn.toLowerCase()))) return false;
        return true;
      });

      // Sanitizar títulos de acciones para no mostrar marcas de IA (ej. Gemini)
      cleanList = cleanList.map((item) => {
        if (item.lastActionTitle && /gemini/i.test(item.lastActionTitle)) {
          return {
            ...item,
            lastActionTitle: "Like + Comentario + Reply",
          };
        }
        return item;
      });

      // Integrar leads reales de allLeads si no existen en el tracker (o enriquecer los existentes)
      for (const realLead of allLeads) {
        const resolvedType = resolveTrackerMonitorType(realLead);
        const existingIdx = cleanList.findIndex(
          (t) => t.id === realLead.id || (realLead.linkedinUrl && t.linkedinUrl === realLead.linkedinUrl)
        );
        if (existingIdx !== -1) {
          cleanList[existingIdx] = {
            ...cleanList[existingIdx],
            avatarUrl: cleanList[existingIdx].avatarUrl || realLead.avatarUrl,
            location: cleanList[existingIdx].location || realLead.location || "Remoto",
            language: cleanList[existingIdx].language || realLead.language || "es",
            monitorType: cleanList[existingIdx].monitorType === "custom" ? resolvedType : cleanList[existingIdx].monitorType,
          };
        } else if (realLead.fullName) {
          cleanList.push({
            id: realLead.id,
            fullName: realLead.fullName,
            headline: realLead.title || `${realLead.company || "Profesional B2B"}`,
            company: realLead.company || "Empresa B2B",
            location: realLead.location || "Remoto",
            linkedinUrl: realLead.linkedinUrl,
            avatarUrl: realLead.avatarUrl,
            listId: realLead.listId || "list-general",
            listName: realLead.listName || "Leads Importados de Signal Radar",
            monitorName: realLead.signalSource || "Signal Radar B2B",
            monitorType: resolvedType,
            currentStepIndex: realLead.sequenceStatus === "completed" ? activeCampaign.steps.length : 0,
            completedStepIndices: realLead.sequenceStatus === "completed" ? activeCampaign.steps.map((_, i) => i) : [],
            status:
              realLead.sequenceStatus === "completed"
                ? "completed"
                : realLead.sequenceStatus === "replied"
                ? "replied"
                : "in_progress",
            lastActionTitle: "Lead añadido a la secuencia",
            lastActionAt: "Reciente",
            language: realLead.language || "es",
          });
        }
      }

      setLeadsTracker(cleanList);
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(cleanList));
      } catch {}
    } catch {
      setLeadsTracker(INITIAL_TRACKER_LEADS);
    }
  }, [allLeads, activeCampaign.steps.length]);

  // Persistir cambios en localStorage
  const saveTrackerList = (updated: LeadCampaignTrackerItem[]) => {
    setLeadsTracker(updated);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(updated));
    } catch {}
  };

  // Quitar un lead del seguimiento
  const handleDeleteLeadFromTracker = (leadId: string) => {
    const updated = leadsTracker.filter((l) => l.id !== leadId);
    saveTrackerList(updated);
    setRowNotice({
      leadId,
      message: "Prospecto quitado del seguimiento.",
      ok: true,
    });
    setTimeout(() => setRowNotice(null), 3000);
  };

  // Sincronizar prospectos desde Signal Radar
  const handleSyncLeadsFromRadar = () => {
    const currentKeys = new Set(leadsTracker.map((l) => l.linkedinUrl || l.id));
    const nextList = [...leadsTracker];
    let addedCount = 0;

    for (const realLead of allLeads) {
      const key = realLead.linkedinUrl || realLead.id;
      if (!currentKeys.has(key) && realLead.fullName) {
        nextList.push({
          id: realLead.id,
          fullName: realLead.fullName,
          headline: realLead.title || `${realLead.company || "Profesional B2B"}`,
          company: realLead.company || "Empresa B2B",
          location: realLead.location || "Remoto",
          linkedinUrl: realLead.linkedinUrl,
          avatarUrl: realLead.avatarUrl,
          listId: realLead.listId || "list-general",
          listName: realLead.listName || "Leads Importados de Signal Radar",
          monitorName: realLead.signalSource || "Signal Radar B2B",
          monitorType: "custom",
          currentStepIndex: realLead.sequenceStatus === "completed" ? activeCampaign.steps.length : 0,
          completedStepIndices: realLead.sequenceStatus === "completed" ? activeCampaign.steps.map((_, i) => i) : [],
          status:
            realLead.sequenceStatus === "completed"
              ? "completed"
              : realLead.sequenceStatus === "replied"
              ? "replied"
              : "in_progress",
          lastActionTitle: "Sincronizado desde Signal Radar",
          lastActionAt: "Ahora",
          language: realLead.language || "es",
        });
        currentKeys.add(key);
        addedCount++;
      }
    }

    if (addedCount > 0) {
      saveTrackerList(nextList);
      setRowNotice({
        leadId: "sync",
        message: `✓ Se sincronizaron ${addedCount} prospectos reales desde tus listas de Signal Radar.`,
        ok: true,
      });
      setTimeout(() => setRowNotice(null), 5000);
    } else {
      setRowNotice({
        leadId: "sync",
        message: `Todos los prospectos disponibles ya están integrados en el seguimiento.`,
        ok: true,
      });
      setTimeout(() => setRowNotice(null), 4000);
    }
  };

  // Obtener listas y monitores únicos para los filtros desplegables
  const uniqueLists = useMemo(() => {
    const map = new Map<string, string>();
    leadsTracker.forEach((l) => {
      if (l.listName) map.set(l.listId || l.listName, l.listName);
    });
    leadLists.forEach((lg) => map.set(lg.id, lg.name));
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }));
  }, [leadsTracker, leadLists]);

  const uniqueMonitors = useMemo(() => {
    const set = new Set<string>();
    leadsTracker.forEach((l) => {
      if (l.monitorName) set.add(l.monitorName);
    });
    return Array.from(set);
  }, [leadsTracker]);

  // Filtrado de prospectos (alineado a la secuencia activa: lists vs magnet vs direct_contact)
  const sequenceLeads = useMemo(() => {
    const isMagnetCampaign =
      activeCampaign.code === "02_lead_magnet" ||
      activeCampaign.id.includes("magnet");
    const isDirectCampaign =
      activeCampaign.code === "03_direct_contact" ||
      activeCampaign.id.includes("direct");
    return leadsTracker.filter((l) => {
      if (activeCampaign.targetListId && l.listId === activeCampaign.targetListId) {
        return true;
      }
      const isMagnetLead =
        l.monitorType === "lead_magnet" ||
        /n1|magnet/i.test(l.listId || "") ||
        /lead\s*magnet|mis posts/i.test(l.monitorName || "");
      const isDirectLead =
        /direct|directo|evento|event/i.test(l.listId || "") ||
        /direct|directo|evento|event/i.test(l.listName || "") ||
        /direct|directo|evento|event/i.test(l.monitorName || "");
      if (isMagnetCampaign) return isMagnetLead;
      if (isDirectCampaign) return isDirectLead && !isMagnetLead;
      return !isMagnetLead && !isDirectLead;
    });
  }, [leadsTracker, activeCampaign.code, activeCampaign.id, activeCampaign.targetListId]);

  const filteredLeads = useMemo(() => {
    return sequenceLeads.filter((l) => {
      const q = searchQuery.toLowerCase().trim();
      const matchesSearch =
        !q ||
        l.fullName.toLowerCase().includes(q) ||
        l.company.toLowerCase().includes(q) ||
        l.headline.toLowerCase().includes(q) ||
        l.monitorName.toLowerCase().includes(q);

      const matchesList =
        selectedListFilter === "all" ||
        l.listId === selectedListFilter ||
        l.listName === selectedListFilter;

      const matchesMonitor =
        selectedMonitorFilter === "all" || l.monitorName === selectedMonitorFilter;

      const matchesStatus =
        selectedStatusFilter === "all" || l.status === selectedStatusFilter;

      return matchesSearch && matchesList && matchesMonitor && matchesStatus;
    });
  }, [sequenceLeads, searchQuery, selectedListFilter, selectedMonitorFilter, selectedStatusFilter]);

  // Contadores KPI rápidos sobre la secuencia activa
  const kpiStats = useMemo(() => {
    const total = sequenceLeads.length;
    const inProgress = sequenceLeads.filter((l) => l.status === "in_progress").length;
    const waiting = sequenceLeads.filter((l) => l.status === "waiting_delay").length;
    const completed = sequenceLeads.filter((l) => l.status === "completed").length;
    const replied = sequenceLeads.filter((l) => l.status === "replied").length;
    return { total, inProgress, waiting, completed, replied };
  }, [sequenceLeads]);

  // Métricas de embudo por campaña (tasa de aceptación, respuesta DM1 y caída por paso)
  const funnelMetrics = useMemo(() => {
    const steps = activeCampaign.steps || [];
    const total = sequenceLeads.length;
    const leadById = new Map(allLeads.map((l) => [l.id, l]));
    const leadByUrl = new Map(
      allLeads.filter((l) => l.linkedinUrl).map((l) => [l.linkedinUrl.toLowerCase(), l])
    );
    const getCrmLead = (item: LeadCampaignTrackerItem) =>
      leadById.get(item.id) || (item.linkedinUrl ? leadByUrl.get(item.linkedinUrl.toLowerCase()) : undefined);

    const connectIdx = steps.findIndex(
      (s) => s.type === "connect" || s.type === "connect_message"
    );
    const dm1Idx = steps.findIndex((s) => s.type.startsWith("message_"));

    const acceptedStages = new Set([
      "connected_material_sent",
      "active_conversation",
      "meeting_scheduled",
      "proposal_presented",
      "closed_won",
    ]);
    const repliedStages = new Set([
      "active_conversation",
      "meeting_scheduled",
      "proposal_presented",
      "closed_won",
    ]);

    let invitationsSent = 0;
    let invitationsAccepted = 0;
    let dm1Sent = 0;
    let repliedCount = 0;
    let completedCount = 0;

    for (const item of sequenceLeads) {
      const crm = getCrmLead(item);
      const completedSet = new Set(item.completedStepIndices || []);
      const passedConnect =
        connectIdx >= 0 &&
        (completedSet.has(connectIdx) || item.currentStepIndex > connectIdx);
      const advancedPastConnect =
        connectIdx >= 0 &&
        ((item.completedStepIndices || []).some((i) => i > connectIdx) ||
          item.status === "completed" ||
          item.status === "replied" ||
          (crm ? acceptedStages.has(crm.stage) : false));

      if (passedConnect) {
        invitationsSent++;
        if (advancedPastConnect) invitationsAccepted++;
      }

      const sentDm1 =
        dm1Idx >= 0
          ? completedSet.has(dm1Idx) || item.currentStepIndex > dm1Idx
          : passedConnect;
      if (sentDm1) dm1Sent++;

      if (item.status === "replied" || (crm && repliedStages.has(crm.stage))) {
        repliedCount++;
      }
      if (item.status === "completed" || (steps.length > 0 && item.currentStepIndex >= steps.length)) {
        completedCount++;
      }
    }

    const acceptanceRate =
      invitationsSent > 0 ? ((invitationsAccepted / invitationsSent) * 100).toFixed(1) : "0.0";
    const replyRate =
      dm1Sent > 0 ? ((repliedCount / dm1Sent) * 100).toFixed(1) : "0.0";
    const completionRate =
      total > 0 ? ((completedCount / total) * 100).toFixed(1) : "0.0";

    const stepDropoff = steps.map((step, idx) => {
      const reachedCount = sequenceLeads.filter(
        (item) =>
          (item.completedStepIndices || []).includes(idx) || item.currentStepIndex > idx
      ).length;
      const retentionPct = total > 0 ? Math.round((reachedCount / total) * 100) : 0;
      const prevCount =
        idx === 0
          ? total
          : sequenceLeads.filter(
              (item) =>
                (item.completedStepIndices || []).includes(idx - 1) ||
                item.currentStepIndex > idx - 1
            ).length;
      const dropoffPct =
        prevCount > 0 ? Math.max(0, Math.round(((prevCount - reachedCount) / prevCount) * 100)) : 0;
      return {
        index: idx,
        label: `P${idx + 1}`,
        title: step.title,
        reachedCount,
        retentionPct,
        dropoffPct,
      };
    });

    return {
      total,
      invitationsSent,
      invitationsAccepted,
      acceptanceRate,
      dm1Sent,
      repliedCount,
      replyRate,
      completedCount,
      completionRate,
      stepDropoff,
    };
  }, [sequenceLeads, activeCampaign.steps, allLeads]);

  // Función para obtener icono según tipo de paso
  const getStepMiniIcon = (type: SocialStepType) => {
    switch (type) {
      case "visit":
        return <Eye className="size-3" />;
      case "like_comment":
        return <ThumbsUp className="size-3" />;
      case "connect":
      case "connect_message":
        return <UserPlus className="size-3" />;
      case "message_icebreaker":
      case "message_followup":
      case "message_value_prop":
        return <Send className="size-3" />;
    }
  };

  // Ejecución del siguiente paso para un lead individual desde la fila
  const handleExecuteNextStepForLead = async (lead: LeadCampaignTrackerItem) => {
    if (lead.status === "completed") {
      alert(`${lead.fullName} ya ha completado todos los pasos de la secuencia.`);
      return;
    }

    setExecutingLeadId(lead.id);
    setRowNotice(null);

    const stepIndexToRun = lead.currentStepIndex < activeCampaign.steps.length ? lead.currentStepIndex : 0;
    const stepDef = activeCampaign.steps[stepIndexToRun];
    const isDry = false; // Ejecución real con Unipile

    // Respetar el retardo configurado entre pasos (días de espera)
    if (lead.nextStepAtIso && stepIndexToRun > 0) {
      const remainingMs = new Date(lead.nextStepAtIso).getTime() - Date.now();
      if (remainingMs > 0) {
        const remainingHours = Math.ceil(remainingMs / 3600000);
        const human = remainingHours >= 24 ? `${Math.ceil(remainingHours / 24)} día(s)` : `${remainingHours} hora(s)`;
        const proceed = confirm(
          `El Paso ${stepIndexToRun + 1} (${stepDef?.title}) debe esperar aún ~${human} según el retardo configurado.\n\n¿Ejecutarlo de todos modos?`
        );
        if (!proceed) {
          setExecutingLeadId(null);
          return;
        }
      }
    }
    const leadKeyword = /lead\s*magnet/i.test(lead.monitorName)
      ? (lead.monitorName.match(/lead\s*magnet\s+(\S+)/i)?.[1] || "").toUpperCase() || undefined
      : undefined;

    try {
      const res = await fetch("/api/campaigns/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          campaign: activeCampaign,
          stepIndex: stepIndexToRun,
          leadName: lead.fullName,
          linkedinUrl: lead.linkedinUrl,
          company: lead.company, language: lead.language, keyword: leadKeyword,
          dryRun: isDry,
          accountId: activeAccount?.unipileAccountId || activeAccount?.id,
        }),
      });

      const data = await res.json();
      if (data.ok && data.result?.success !== false) {
        const nextIdx = data.result?.nextStepIndex ?? (stepIndexToRun + 1);
        const isDone = data.result?.isSequenceCompleted || nextIdx >= activeCampaign.steps.length;

        const updatedList = leadsTracker.map((item) => {
          if (item.id === lead.id) {
            const nextCompleted = Array.from(new Set([...item.completedStepIndices, stepIndexToRun]));
            return {
              ...item,
              currentStepIndex: isDone ? activeCampaign.steps.length : nextIdx,
              completedStepIndices: nextCompleted,
              status: (isDone ? "completed" : "in_progress") as LeadCampaignTrackerItem["status"],
              lastActionTitle: `Paso ${stepIndexToRun + 1} (${stepDef?.title || "Paso"}) ejecutado exitosamente`,
              lastActionAt: "Ahora mismo",
              nextStepAtIso: isDone
                ? undefined
                : new Date(
                    Date.now() + (activeCampaign.steps[nextIdx]?.delayDaysBefore ?? 0) * 86400000
                  ).toISOString(),
            };
          }
          return item;
        });

        saveTrackerList(updatedList);

        syncLeadProgressToCrm({
          leadId: lead.id,
          linkedinUrl: lead.linkedinUrl,
          stepTitle: stepDef?.title || "Paso",
          stepType: stepDef?.type,
          isSequenceCompleted: Boolean(isDone),
        });

        // Si el paso fue un mensaje o invitación con nota, registrar de inmediato en el Inbox
        if (
          stepDef &&
          [
            "connect_message",
            "message_icebreaker",
            "message_followup",
            "message_value_prop",
          ].includes(stepDef.type)
        ) {
          const sentText =
            data.result?.log?.details?.message ||
            data.result?.log?.details?.note ||
            stepDef.messageTemplate ||
            `Mensaje enviado de campaña (${stepDef.title})`;
          recordOutgoingCampaignMessage({
            leadId: lead.id,
            leadName: lead.fullName,
            leadTitle: lead.headline,
            company: lead.company,
            location: lead.location,
            campaignName: activeCampaign.name || lead.monitorName,
            leadMagnetUsed: /lead\s*magnet/i.test(lead.monitorName)
              ? "SISTEMA"
              : undefined,
            messageText: sentText,
          });
        }
        setRowNotice({
          leadId: lead.id,
          message: `✓ Paso ${stepIndexToRun + 1} (${stepDef?.title}) ejecutado con éxito`,
          ok: true,
        });

        if (data.result?.log && onLogGenerated) {
          onLogGenerated(data.result.log);
        }
      } else if (data.blocked) {
        setRowNotice({
          leadId: lead.id,
          message: `🛡️ Bloqueado por Escudo Anti-Colisión: ${data.label || data.reason || "Prospecto protegido"}`,
          ok: false,
        });
      } else {
        const errMessage = data.result?.log?.message || data.error || "Error al ejecutar el paso";
        setRowNotice({
          leadId: lead.id,
          message: `✗ Error en Paso ${stepIndexToRun + 1}: ${errMessage}`,
          ok: false,
        });
      }
    } catch (err: any) {
      setRowNotice({
        leadId: lead.id,
        message: `✗ Error de conexión: ${err?.message || "Servidor no disponible"}`,
        ok: false,
      });
    } finally {
      setExecutingLeadId(null);
      setTimeout(() => setRowNotice(null), 6000);
    }
  };

  // Reiniciar progreso de un lead a 0
  const handleResetLeadProgress = (leadId: string) => {
    const updated = leadsTracker.map((l) => {
      if (l.id === leadId) {
        return {
          ...l,
          currentStepIndex: 0,
          completedStepIndices: [],
          status: "in_progress" as const,
          nextStepAtIso: undefined,
          lastActionTitle: "Secuencia reiniciada al Paso 1",
          lastActionAt: "Ahora mismo",
        };
      }
      return l;
    });
    saveTrackerList(updated);
  };

  // Ejecutar siguiente paso en lote para prospectos elegibles (retardo vencido)
  const handleExecuteEligibleBatch = async () => {
    if (isExecutingBatch) return;
    const now = Date.now();
    const eligible = filteredLeads
      .filter(
        (l) =>
          l.status === "in_progress" &&
          l.currentStepIndex < activeCampaign.steps.length &&
          (!l.nextStepAtIso || new Date(l.nextStepAtIso).getTime() <= now)
      )
      .slice(0, 5);

    if (eligible.length === 0) {
      setRowNotice({
        leadId: "batch",
        message: "No hay prospectos elegibles listos para ejecutar en este momento (verifica retardos o estado).",
        ok: true,
      });
      setTimeout(() => setRowNotice(null), 4000);
      return;
    }

    setIsExecutingBatch(true);
    let successCount = 0;
    const batchErrors: string[] = [];
    let currentList = [...leadsTracker];

    for (let i = 0; i < eligible.length; i++) {
      const lead = eligible[i];
      if (i > 0) {
        // Jitter humano de 600–1200ms entre ejecuciones consecutivas del lote
        const jitterMs = 600 + Math.floor(Math.random() * 601);
        await new Promise((resolve) => setTimeout(resolve, jitterMs));
      }
      const stepIndexToRun = lead.currentStepIndex;
      const stepDef = activeCampaign.steps[stepIndexToRun];
      try {
        const res = await fetch("/api/campaigns/run", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            campaign: activeCampaign,
            stepIndex: stepIndexToRun,
            leadName: lead.fullName,
            linkedinUrl: lead.linkedinUrl,
            company: lead.company,
            language: lead.language,
            dryRun: false,
            accountId: activeAccount?.unipileAccountId || activeAccount?.id,
          }),
        });
        const data = await res.json();
        if (data.ok && data.result?.success !== false) {
          successCount++;
          const nextIdx = data.result?.nextStepIndex ?? stepIndexToRun + 1;
          const isDone = data.result?.isSequenceCompleted || nextIdx >= activeCampaign.steps.length;

          currentList = currentList.map((item) => {
            if (item.id !== lead.id) return item;
            return {
              ...item,
              currentStepIndex: isDone ? activeCampaign.steps.length : nextIdx,
              completedStepIndices: Array.from(new Set([...item.completedStepIndices, stepIndexToRun])),
              status: isDone ? "completed" : "in_progress",
              lastActionTitle: `Paso ${stepIndexToRun + 1} (${stepDef?.title || "Paso"}) ejecutado en lote`,
              lastActionAt: "Ahora mismo",
              nextStepAtIso: isDone
                ? undefined
                : new Date(Date.now() + (activeCampaign.steps[nextIdx]?.delayDaysBefore ?? 0) * 86400000).toISOString(),
            };
          });

          syncLeadProgressToCrm({
            leadId: lead.id,
            linkedinUrl: lead.linkedinUrl,
            stepTitle: stepDef?.title || "Paso",
            stepType: stepDef?.type,
            isSequenceCompleted: Boolean(isDone),
          });
          if (data.result?.log && onLogGenerated) {
            onLogGenerated(data.result.log);
          }
        } else if (data.blocked) {
          const reasonMsg = data.label || data.reason || "Protegido";
          batchErrors.push(`${lead.fullName}: ${reasonMsg}`);
          currentList = currentList.map((item) =>
            item.id === lead.id
              ? {
                  ...item,
                  status: "failed" as const,
                  lastActionTitle: `🛡️ Bloqueado: ${reasonMsg}`,
                  lastActionAt: "Ahora mismo",
                }
              : item
          );
        } else {
          const errMsg = data.result?.log?.message || data.error || "Error al ejecutar el paso";
          batchErrors.push(`${lead.fullName}: ${errMsg}`);
          currentList = currentList.map((item) =>
            item.id === lead.id
              ? {
                  ...item,
                  status: "failed" as const,
                  lastActionTitle: `✗ Error: ${errMsg}`,
                  lastActionAt: "Ahora mismo",
                }
              : item
          );
          if (data.result?.log && onLogGenerated) {
            onLogGenerated(data.result.log);
          }
        }
      } catch (err: any) {
        const netMsg = err?.message || "Error de red";
        batchErrors.push(`${lead.fullName}: ${netMsg}`);
        currentList = currentList.map((item) =>
          item.id === lead.id
            ? {
                ...item,
                status: "failed" as const,
                lastActionTitle: `✗ Error de conexión: ${netMsg}`,
                lastActionAt: "Ahora mismo",
              }
            : item
        );
      }
    }

    saveTrackerList(currentList);
    setIsExecutingBatch(false);
    const errorSuffix =
      batchErrors.length > 0
        ? ` · ${batchErrors.length} error(es): ${batchErrors[0]}`
        : "";
    setRowNotice({
      leadId: "batch",
      message: `${successCount > 0 && batchErrors.length === 0 ? "✓" : "⚠️"} Ejecución en lote: ${successCount}/${eligible.length} prospectos avanzaron${errorSuffix}`,
      ok: batchErrors.length === 0 && successCount > 0,
    });
    setTimeout(() => setRowNotice(null), batchErrors.length > 0 ? 8000 : 5000);
  };

  return (
    <div className="rounded-lg border border-gray-300 dark:border-gray-800 bg-white dark:bg-gray-900 shadow-2xs overflow-hidden">
      {/* Cabecera de la Sección */}
      <div className="p-5 border-b border-gray-300 dark:border-gray-800 bg-gradient-to-r from-gray-50/80 via-white to-gray-50/50 dark:from-gray-900 dark:via-gray-900 dark:to-gray-850">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <span className="h-8 w-8 rounded-lg bg-brand-500/10 text-brand-600 dark:text-brand-400 flex items-center justify-center font-bold">
                <Radio className="size-4" />
              </span>
              <div>
                <div className="flex items-center gap-2.5">
                  <h3 className="text-base font-medium text-gray-800 dark:text-white/90">
                    {t("tracker.title")}
                  </h3>
                </div>
                <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
                  {t("tracker.desc")}
                </p>
              </div>
            </div>
          </div>

          {/* Resumen Estadístico de Avance y Sincronización */}
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <button
              type="button"
              disabled={isExecutingBatch || sequenceLeads.length === 0}
              onClick={handleExecuteEligibleBatch}
              className="flex items-center gap-1.5 px-3 py-1 rounded-lg bg-[#0099ff] hover:bg-[#0088e6] text-white text-xs font-semibold transition disabled:opacity-40 shadow-2xs"
              title="Ejecutar el siguiente paso para hasta 5 prospectos elegibles"
            >
              <Play className="size-3" />
              <span>{isExecutingBatch ? "Ejecutando lote..." : "Ejecutar Elegibles (Lote)"}</span>
            </button>
            {allLeads.length > 0 && (
              <button
                type="button"
                onClick={handleSyncLeadsFromRadar}
                className="flex items-center gap-1.5 px-3 py-1 rounded-lg bg-brand-50 hover:bg-brand-100 text-brand-700 dark:bg-brand-950/60 dark:text-brand-300 dark:hover:bg-brand-900 border border-brand-200 dark:border-brand-800 text-xs font-semibold transition"
                title={t("tracker.syncRadarTitle")}
              >
                <RefreshCw className="size-3 text-brand-600" />
                <span>{t("tracker.syncRadar")}</span>
              </button>
            )}
            <span className="px-2.5 py-1 rounded-lg bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-300 font-semibold border border-gray-300 dark:border-gray-700">
              {t("tracker.total")} <strong className="text-gray-900 dark:text-white">{kpiStats.total}</strong>
            </span>
            <span className="px-2.5 py-1 rounded-lg bg-blue-50 dark:bg-blue-950/50 text-blue-700 dark:text-blue-300 font-semibold border border-blue-200 dark:border-blue-800">
              {t("tracker.inProgress")} <strong>{kpiStats.inProgress}</strong>
            </span>
            <span className="px-2.5 py-1 rounded-lg bg-amber-50 dark:bg-amber-950/50 text-amber-700 dark:text-amber-300 font-semibold border border-amber-200 dark:border-amber-800">
              {t("tracker.waitingDelay")} <strong>{kpiStats.waiting}</strong>
            </span>
            <span className="px-2.5 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 font-semibold border border-emerald-200 dark:border-emerald-800">
              {t("tracker.completed")} <strong>{kpiStats.completed}</strong>
            </span>
            {kpiStats.replied > 0 && (
              <span className="px-2.5 py-1 rounded-lg bg-purple-50 dark:bg-purple-950/50 text-purple-700 dark:text-purple-300 font-semibold border border-purple-200 dark:border-purple-800">
                {t("tracker.replied")} <strong>{kpiStats.replied}</strong>
              </span>
            )}
          </div>
        </div>

        {/* Métricas de Embudo por Campaña (Aceptación, Respuesta DM1 y Caída por Paso) */}
        <div className="mt-4 pt-4 border-t border-gray-200 dark:border-gray-800 grid grid-cols-1 lg:grid-cols-12 gap-3">
          <div className="lg:col-span-5 grid grid-cols-3 gap-2.5">
            <div className="rounded-lg border border-emerald-200/80 bg-emerald-50/50 dark:border-emerald-900/50 dark:bg-emerald-950/20 p-2.5">
              <span className="block text-[10px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                {t("tracker.funnel.acceptanceLabel")}
              </span>
              <span className="mt-0.5 block text-lg font-extrabold text-gray-900 dark:text-white tabular-nums">
                {funnelMetrics.acceptanceRate}%
              </span>
              <span className="text-[11px] text-gray-500 dark:text-gray-400 tabular-nums">
                {funnelMetrics.invitationsAccepted}/{funnelMetrics.invitationsSent}
              </span>
            </div>
            <div className="rounded-lg border border-brand-200/80 bg-brand-50/50 dark:border-brand-900/50 dark:bg-brand-950/20 p-2.5">
              <span className="block text-[10px] font-bold uppercase tracking-wider text-brand-700 dark:text-brand-300">
                {t("tracker.funnel.replyRateLabel")}
              </span>
              <span className="mt-0.5 block text-lg font-extrabold text-gray-900 dark:text-white tabular-nums">
                {funnelMetrics.replyRate}%
              </span>
              <span className="text-[11px] text-gray-500 dark:text-gray-400 tabular-nums">
                {funnelMetrics.repliedCount}/{funnelMetrics.dm1Sent}
              </span>
            </div>
            <div className="rounded-lg border border-purple-200/80 bg-purple-50/50 dark:border-purple-900/50 dark:bg-purple-950/20 p-2.5">
              <span className="block text-[10px] font-bold uppercase tracking-wider text-purple-700 dark:text-purple-300">
                {t("tracker.funnel.completionLabel")}
              </span>
              <span className="mt-0.5 block text-lg font-extrabold text-gray-900 dark:text-white tabular-nums">
                {funnelMetrics.completionRate}%
              </span>
              <span className="text-[11px] text-gray-500 dark:text-gray-400 tabular-nums">
                {funnelMetrics.completedCount}/{funnelMetrics.total}
              </span>
            </div>
          </div>

          <div className="lg:col-span-7 rounded-lg border border-gray-200 bg-gray-50/60 dark:border-gray-800 dark:bg-gray-800/40 p-2.5">
            <div className="flex items-center justify-between mb-1.5">
              <span className="text-[10px] font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400">
                {t("tracker.funnel.dropoffTitle")}
              </span>
              <span className="text-[10px] text-gray-400">
                {t("tracker.funnel.dropoffHint", { total: funnelMetrics.total })}
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 gap-2">
              {funnelMetrics.stepDropoff.map((s) => (
                <div key={s.label} className="min-w-0" title={`${s.title}: ${s.reachedCount} leads (${s.retentionPct}%)`}>
                  <div className="flex items-center justify-between text-[10px] font-semibold text-gray-700 dark:text-gray-300 mb-0.5">
                    <span>{s.label}</span>
                    <span className="tabular-nums">{s.retentionPct}%</span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-gray-200 dark:bg-gray-700 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-[#0099ff] transition-all duration-300"
                      style={{ width: `${s.retentionPct}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between text-[9px] text-gray-400 mt-0.5 tabular-nums">
                    <span>{s.reachedCount}</span>
                    {s.index > 0 && s.dropoffPct > 0 ? (
                      <span className="text-amber-600 dark:text-amber-400">-{s.dropoffPct}%</span>
                    ) : (
                      <span>—</span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Barra de Filtros y Búsqueda */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-3 pt-4 mt-4 border-t border-gray-300 dark:border-gray-800 text-xs">
          {/* Buscador de texto */}
          <div className="lg:col-span-4 relative">
            <Search className="size-3.5 text-gray-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t("tracker.searchPlaceholder")}
              className="w-full rounded-lg border border-gray-300 dark:border-gray-700 dark:bg-gray-800 pl-8 pr-3.5 py-2 text-xs text-gray-800 dark:text-white focus:outline-hidden focus:border-brand-500"
            />
          </div>

          {/* Filtro por Lista */}
          <div className="lg:col-span-3">
            <select
              value={selectedListFilter}
              onChange={(e) => setSelectedListFilter(e.target.value)}
              className="w-full rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 px-3.5 py-2 text-xs text-gray-800 dark:text-white focus:border-brand-500 focus:outline-hidden"
            >
              <option value="all">{t("tracker.allLists", { count: uniqueLists.length })}</option>
              {uniqueLists.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </div>

          {/* Filtro por Monitor */}
          <div className="lg:col-span-3">
            <select
              value={selectedMonitorFilter}
              onChange={(e) => setSelectedMonitorFilter(e.target.value)}
              className="w-full rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 px-3.5 py-2 text-xs text-gray-800 dark:text-white focus:border-brand-500 focus:outline-hidden"
            >
              <option value="all">{t("tracker.allMonitors", { count: uniqueMonitors.length })}</option>
              {uniqueMonitors.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </div>

          {/* Filtro por Estado */}
          <div className="lg:col-span-2">
            <select
              value={selectedStatusFilter}
              onChange={(e) => setSelectedStatusFilter(e.target.value)}
              className="w-full rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 px-3.5 py-2 text-xs text-gray-800 dark:text-white focus:border-brand-500 focus:outline-hidden"
            >
              <option value="all">Todos los Estados</option>
              <option value="in_progress">En Secuencia</option>
              <option value="waiting_delay">Esperando Retardo</option>
              <option value="completed">Completados</option>
              <option value="replied">Respondieron</option>
            </select>
          </div>
        </div>
      </div>

      {/* Aviso de acción de fila */}
      {rowNotice && (
        <div
          className={`px-5 py-2 text-xs font-semibold flex items-center gap-2 border-b ${
            rowNotice.ok
              ? "bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-900"
              : "bg-red-50 text-red-800 border-red-200 dark:bg-red-950/40 dark:text-red-300 dark:border-red-900"
          }`}
        >
          {rowNotice.ok ? <CheckCircle2 className="size-4 shrink-0 text-emerald-600" /> : <AlertCircle className="size-4 shrink-0 text-red-600" />}
          <span>{rowNotice.message}</span>
        </div>
      )}

      {/* Tabla Unificada de Prospectos con Estaciones de Secuencia (Mismo estilo de Directorio de Leads) */}
      <div>
        {leadsTracker.length === 0 ? (
          <div className="p-12 text-center flex flex-col items-center justify-center">
            <div className="h-12 w-12 rounded-lg bg-brand-50 dark:bg-brand-950/60 text-brand-600 dark:text-brand-400 flex items-center justify-center mb-3">
              <Users className="size-6" />
            </div>
            <h4 className="text-sm font-bold text-gray-900 dark:text-white">
              {t("tracker.noLeadsTitle")}
            </h4>
            <p className="text-xs text-gray-500 dark:text-gray-400 max-w-md mt-1 mb-4">
              {t("tracker.noLeadsDesc")}
            </p>
            {allLeads.length > 0 ? (
              <button
                type="button"
                onClick={handleSyncLeadsFromRadar}
                className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-brand-600 text-white text-xs font-semibold hover:bg-brand-700 shadow-sm transition"
              >
                <RefreshCw className="size-3.5" />
                <span>{t("tracker.syncLeadsBtn", { count: allLeads.length })}</span>
              </button>
            ) : null}
          </div>
        ) : filteredLeads.length === 0 ? (
          <div className="p-8 text-center text-xs text-gray-400">
            {t("tracker.noFilteredLeads")}
          </div>
        ) : (
          <div className="overflow-x-auto px-5 pt-4 pb-2">
            <table className="w-full min-w-[1040px] table-fixed text-left text-sm">
              <thead className="border-b border-gray-200 text-xs leading-5 font-medium tracking-wider uppercase text-gray-400 [&_th]:font-semibold dark:border-gray-800">
                <tr>
                  <th className="w-[18%] pb-3 pr-5">{t("tracker.colProspect")}</th>
                  <th className="w-[20%] pb-3 pr-6">{t("tracker.colTitle")}</th>
                  <th className="w-[15%] pb-3 pr-6 whitespace-nowrap">{t("tracker.colSignalSource")}</th>
                  <th className="w-[38%] pb-3 pr-6">{t("tracker.colProgress")}</th>
                  <th className="w-[9%] pb-3 whitespace-nowrap text-right pr-1">{t("tracker.colActions")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-200 text-sm dark:divide-gray-800">
                {filteredLeads.map((lead) => {
                  const stepsCount = activeCampaign.steps.length;
                  const progressPercent = Math.round(
                    (Math.min(lead.completedStepIndices.length, stepsCount) / stepsCount) * 100
                  );
                  const isCompleted = lead.status === "completed" || lead.currentStepIndex >= stepsCount;
                  const isExecuting = executingLeadId === lead.id;

                  return (
                    <tr
                      key={lead.id}
                      className="hover:bg-gray-50/50 dark:hover:bg-white/2 transition"
                    >
                      {/* 1. Columna: Prospecto */}
                      <td className="py-4 pr-5">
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
                              <a
                                href={lead.linkedinUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-gray-400 hover:text-brand-600 transition shrink-0"
                                title="Abrir perfil de LinkedIn"
                              >
                                <ExternalLink className="size-3" />
                              </a>
                            </div>
                            <p className="text-xs text-gray-400 truncate mt-0.5">
                              {lead.location && !/no especificado/i.test(lead.location)
                                ? lead.location
                                : "Remoto"}
                            </p>
                          </div>
                        </div>
                      </td>

                      {/* 2. Columna: Cargo */}
                      <td className="py-4 pr-6">
                        <p
                          className="text-sm font-medium text-gray-700 dark:text-gray-200 truncate leading-snug cursor-help"
                          title={lead.headline}
                        >
                          {lead.headline || "No especificado"}
                        </p>
                      </td>

                      {/* 3. Columna: Origen de Señal */}
                      <td className="py-4 pr-6 whitespace-nowrap">
                        <span
                          className="rounded-lg bg-brand-50 px-2.5 py-1 text-xs font-semibold text-brand-700 dark:bg-brand-950 dark:text-brand-300 inline-block max-w-[145px] truncate align-middle border border-brand-100 dark:border-brand-900/40"
                          title={`${lead.monitorName} (${lead.listName})`}
                        >
                          {lead.monitorName}
                        </span>
                      </td>

                      {/* 4. Columna: Avance de Secuencia */}
                      <td className="py-4 pr-6">
                        <div className="flex items-center justify-between text-xs mb-2 font-medium">
                          <span className="font-semibold text-gray-800 dark:text-gray-200 truncate pr-2">
                            {isCompleted
                              ? t("tracker.sequenceFinished")
                              : t("tracker.stepOf", {
                                  current: Math.min(lead.currentStepIndex + 1, stepsCount),
                                  total: stepsCount,
                                  title: activeCampaign.steps[lead.currentStepIndex]?.title || t("tracker.inProcess"),
                                })}
                          </span>
                          <span className="font-bold text-brand-600 dark:text-brand-400 text-xs shrink-0">
                            {progressPercent}%
                          </span>
                        </div>

                        {/* La Barra Visual con Estaciones / Stepper */}
                        <div className="relative flex items-center w-full px-1">
                          {/* Línea horizontal base conectora */}
                          <div className="absolute left-3 right-3 top-1/2 -translate-y-1/2 h-1 bg-gray-200 dark:bg-gray-700 z-0 rounded-full" />
                          {/* Línea de progreso llena */}
                          <div
                            className="absolute left-3 top-1/2 -translate-y-1/2 h-1 bg-emerald-500 z-0 rounded-full transition-all duration-500"
                            style={{
                              width: `calc(${
                                (Math.min(lead.completedStepIndices.length, stepsCount - 1) / Math.max(1, stepsCount - 1)) * 100
                              }% - 12px)`,
                            }}
                          />

                          {/* Cada una de las estaciones / pasos */}
                          {activeCampaign.steps.map((step, sIdx) => {
                            const isStepCompleted = lead.completedStepIndices.includes(sIdx);
                            const isCurrentStep = lead.currentStepIndex === sIdx && !isCompleted;

                            return (
                              <div
                                key={step.id || sIdx}
                                className="relative z-10 flex flex-1 flex-col items-center group cursor-pointer"
                                title={`Paso ${sIdx + 1}: ${step.title} (${step.description})`}
                              >
                                {/* Círculo de la Estación */}
                                <div
                                  className={`flex items-center justify-center transition-all ${
                                    isStepCompleted
                                      ? "h-6 w-6 rounded-full bg-emerald-500 text-white font-bold shadow-xs border-2 border-white dark:border-gray-900"
                                      : isCurrentStep
                                      ? "h-7 w-7 rounded-full bg-brand-500 text-white font-bold shadow-md ring-4 ring-brand-200 dark:ring-brand-950/80 animate-pulse border-2 border-white dark:border-gray-900"
                                      : "h-5 w-5 rounded-full bg-white dark:bg-gray-800 border-2 border-gray-300 dark:border-gray-600 text-gray-400 font-semibold text-xs"
                                  }`}
                                >
                                  {isStepCompleted ? (
                                    <Check className="size-3.5 stroke-[3]" />
                                  ) : isCurrentStep ? (
                                    getStepMiniIcon(step.type)
                                  ) : (
                                    <span>{sIdx + 1}</span>
                                  )}
                                </div>

                                {/* Etiqueta compacta debajo de la estación */}
                                <span
                                  className={`text-xs mt-1 text-center whitespace-nowrap truncate max-w-[75px] ${
                                    isCurrentStep
                                      ? "font-bold text-brand-600 dark:text-brand-400 scale-105"
                                      : isStepCompleted
                                      ? "font-medium text-emerald-600 dark:text-emerald-400"
                                      : "text-gray-400"
                                  }`}
                                >
                                  {getStepMiniLabel(step)}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      </td>

                      {/* 5. Columna: Acciones */}
                      <td className="py-4 whitespace-nowrap text-right pr-1">
                        <div className="inline-flex items-center justify-end gap-1.5">
                          {/* Botón Ejecutar Siguiente Paso */}
                          <button
                            type="button"
                            disabled={isCompleted || isExecuting}
                            onClick={() => handleExecuteNextStepForLead(lead)}
                            className={`h-[28px] w-[28px] rounded-lg border inline-flex items-center justify-center transition ${
                              isCompleted
                                ? "opacity-35 cursor-not-allowed border-gray-200 bg-gray-50 text-gray-300 dark:border-gray-800 dark:bg-gray-900/40"
                                : isExecuting
                                ? "bg-brand-500 text-white border-brand-500 cursor-wait"
                                : "bg-white dark:bg-gray-800 border-gray-200 dark:border-gray-700 hover:border-brand-500 hover:text-brand-600 hover:bg-brand-50 dark:text-brand-400 dark:hover:border-brand-500"
                            }`}
                            title={
                              isCompleted
                                ? "Secuencia finalizada para este lead"
                                : `Ejecutar Paso ${lead.currentStepIndex + 1}: ${
                                    activeCampaign.steps[lead.currentStepIndex]?.title || "Siguiente Paso"
                                  }`
                            }
                          >
                            {isExecuting ? (
                              <span className="h-3 w-3 rounded-full border-2 border-white/40 border-t-white animate-spin" />
                            ) : (
                              <Play className="size-3.5 text-brand-600 fill-brand-600 ml-0.5" />
                            )}
                          </button>

                          {/* Botón Reiniciar Avance de este Lead */}
                          {isCompleted && (
                            <button
                              type="button"
                              onClick={() => handleResetLeadProgress(lead.id)}
                              className="h-[28px] w-[28px] rounded-lg border border-gray-200 text-gray-600 hover:border-brand-500 hover:text-brand-600 hover:bg-brand-50 dark:border-gray-700 dark:text-gray-300 dark:hover:border-brand-500 dark:hover:text-brand-400 inline-flex items-center justify-center transition"
                              title={t("tracker.resetProgressTooltip")}
                            >
                              <RotateCcw className="size-3.5" />
                            </button>
                          )}

                          {/* Botón Quitar Lead del Seguimiento */}
                          <button
                            type="button"
                            onClick={() => handleDeleteLeadFromTracker(lead.id)}
                            className="h-[28px] w-[28px] rounded-lg border border-red-200 text-red-500 hover:bg-red-50 dark:border-red-900/40 dark:text-red-400 inline-flex items-center justify-center transition"
                            title="Quitar este prospecto de la lista de seguimiento"
                          >
                            <X className="size-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Pie de la tabla */}
      <div className="p-3 px-5 border-t border-gray-300 dark:border-gray-800 bg-gray-50/50 dark:bg-gray-900/60 flex items-center justify-between text-xs text-gray-500">
        <span>
          Mostrando <strong>{filteredLeads.length}</strong> de <strong>{leadsTracker.length}</strong> prospectos en seguimiento activo.
        </span>
        <div className="flex items-center gap-2">
          <span className="inline-flex items-center gap-1 text-xs text-emerald-600 dark:text-emerald-400 font-medium">
            <ShieldCheck className="size-3.5" />
            Límites diarios de seguridad activos en motor
          </span>
        </div>
      </div>
    </div>
  );
}
