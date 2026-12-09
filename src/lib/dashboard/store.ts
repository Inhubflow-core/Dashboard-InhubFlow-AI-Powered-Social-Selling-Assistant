"use client";

import { useEffect, useState } from "react";
import { getStoredLeads, syncSignalLeadsToCrm } from "@/lib/leads/store";
import { getPipelineDeals } from "@/lib/pipeline/store";
import { getStoredAccounts } from "@/lib/unipile/store";
import {
  CREATED_POSTS_CHANGE_EVENT,
  getStoredCreatedPosts,
  syncCreatedPostsWithServer,
} from "@/lib/viral-posts/store";
import { getStoredLinearCampaigns } from "@/lib/campaigns/store";
import type { PipelineStageId } from "@/lib/pipeline/types";
import type {
  DashboardAnalytics,
  FunnelStageData,
  GeographicDemographicItem,
} from "./types";

const STAGE_CONFIG: Array<{ id: PipelineStageId; label: string; color: string }> = [
  { id: "lead_captured", label: "Lead Captado", color: "#0099ff" },
  { id: "in_sequence", label: "En Secuencia", color: "#38bdf8" },
  { id: "connected_material_sent", label: "Recurso Entregado", color: "#818cf8" },
  { id: "interested", label: "Interés Comercial", color: "#a855f7" },
  { id: "meeting_scheduled", label: "Reunión Agendada", color: "#f59e0b" },
  { id: "proposal_sent", label: "Propuesta Enviada", color: "#fb923c" },
  { id: "closed_won", label: "Cliente Ganado", color: "#10b981" },
  { id: "closed_lost", label: "Cerrado Perdido", color: "#ef4444" },
];

export const initialLeadsData: any[] = [];

const COUNTRY_CATALOG: Array<{
  countryCode: string;
  countryName: string;
  flagSrc: string;
  coordinates: [number, number];
  patterns: RegExp;
}> = [
  {
    countryCode: "BR",
    countryName: "Brasil",
    flagSrc: "/images/country/br.svg",
    coordinates: [-14.235, -51.9253],
    patterns: /brasil|brazil|s[aã]o paulo|rio de janeiro|belo horizonte|curitiba|porto alegre|florian[oó]polis|\bbr\b/i,
  },
  {
    countryCode: "CL",
    countryName: "Chile",
    flagSrc: "/images/country/cl.svg",
    coordinates: [-35.6751, -71.543],
    patterns: /chile|santiago|valpara[ií]so|concepci[oó]n|\bcl\b/i,
  },
  {
    countryCode: "ES",
    countryName: "España",
    flagSrc: "/images/country/es.svg",
    coordinates: [40.4637, -3.7492],
    patterns: /espa[nñ]a|spain|madrid|barcelona|valencia|sevilla|bilbao|\bes\b/i,
  },
  {
    countryCode: "CO",
    countryName: "Colombia",
    flagSrc: "/images/country/co.svg",
    coordinates: [4.5709, -74.2973],
    patterns: /colombia|bogot[aá]|medell[ií]n|cali|barranquilla|\bco\b/i,
  },
  {
    countryCode: "MX",
    countryName: "México",
    flagSrc: "/images/country/mx.svg",
    coordinates: [23.6345, -102.5528],
    patterns: /m[eé]xico|mexico|cdmx|monterrey|guadalajara|\bmx\b/i,
  },
  {
    countryCode: "AR",
    countryName: "Argentina",
    flagSrc: "/images/country/ar.svg",
    coordinates: [-38.4161, -63.6167],
    patterns: /argentina|buenos aires|c[oó]rdoba|rosario|mendoza|\bar\b/i,
  },
  {
    countryCode: "US",
    countryName: "Estados Unidos",
    flagSrc: "/images/country/us.svg",
    coordinates: [37.0902, -95.7129],
    patterns: /united states|estados unidos|usa|new york|miami|san francisco|austin|california|texas/i,
  },
];

function parseDateSafe(raw?: string): Date | null {
  if (!raw || typeof raw !== "string") return null;
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function buildRealEvolutionSeries(leads: any[], deals: any[]) {
  const now = new Date();
  const currentYear = now.getFullYear();

  const monthlySignals = Array(12).fill(0);
  const monthlyConnections = Array(12).fill(0);
  const monthlyQualified = Array(12).fill(0);
  const monthlyMeetings = Array(12).fill(0);

  const weeklySignals = Array(8).fill(0);
  const weeklyConnections = Array(8).fill(0);
  const weeklyQualified = Array(8).fill(0);
  const weeklyMeetings = Array(8).fill(0);

  const msPerWeek = 7 * 24 * 60 * 60 * 1000;

  const placeInBuckets = (
    dateRaw: string | undefined,
    mArr: number[],
    wArr: number[]
  ) => {
    const dt = parseDateSafe(dateRaw) || now;
    if (dt.getFullYear() === currentYear) {
      const mIdx = dt.getMonth();
      if (mIdx >= 0 && mIdx < 12) mArr[mIdx] += 1;
    }
    const weeksAgo = Math.floor((now.getTime() - dt.getTime()) / msPerWeek);
    if (weeksAgo >= 0 && weeksAgo < 8) {
      wArr[7 - weeksAgo] += 1;
    }
  };

  for (const lead of leads) {
    const dtStr = lead.createdAt || lead.lastActivityAt;
    placeInBuckets(dtStr, monthlySignals, weeklySignals);

    const stage = String(lead.stage || "");
    if (
      stage === "connected_material_sent" ||
      stage === "active_conversation" ||
      stage === "interested" ||
      stage === "meeting_scheduled" ||
      stage === "proposal_presented" ||
      stage === "proposal_sent" ||
      stage === "closed_won" ||
      lead.sequenceStatus === "replied"
    ) {
      placeInBuckets(dtStr, monthlyConnections, weeklyConnections);
    }

    if (
      Number(lead.intentScore || 0) >= 80 ||
      stage === "interested" ||
      stage === "active_conversation" ||
      stage === "meeting_scheduled" ||
      stage === "proposal_presented" ||
      stage === "proposal_sent" ||
      stage === "closed_won"
    ) {
      placeInBuckets(dtStr, monthlyQualified, weeklyQualified);
    }

    if (stage === "meeting_scheduled") {
      placeInBuckets(dtStr, monthlyMeetings, weeklyMeetings);
    }
  }

  for (const deal of deals) {
    if (deal.stageId === "meeting_scheduled") {
      const hasLeadCounted = leads.some(
        (l) => l.id === deal.leadId && l.stage === "meeting_scheduled"
      );
      if (!hasLeadCounted) {
        placeInBuckets(deal.updatedAt || deal.createdAt, monthlyMeetings, weeklyMeetings);
      }
    }
  }

  const evolutionMonthly = {
    categories: ["Ene", "Feb", "Mar", "Abr", "May", "Jun", "Jul", "Ago", "Sep", "Oct", "Nov", "Dic"],
    series: [
      { name: "Señales Detectadas", data: monthlySignals, color: "#0099ff" },
      { name: "Conexiones & Conversaciones", data: monthlyConnections, color: "#8b5cf6" },
      { name: "Leads Cualificados", data: monthlyQualified, color: "#f59e0b" },
      { name: "Reuniones Agendadas (Cal.com)", data: monthlyMeetings, color: "#10b981" },
    ],
  };

  const evolutionWeekly = {
    categories: ["Sem 1", "Sem 2", "Sem 3", "Sem 4", "Sem 5", "Sem 6", "Sem 7", "Sem 8"],
    series: [
      { name: "Señales Detectadas", data: weeklySignals, color: "#0099ff" },
      { name: "Conexiones & Conversaciones", data: weeklyConnections, color: "#8b5cf6" },
      { name: "Leads Cualificados", data: weeklyQualified, color: "#f59e0b" },
      { name: "Reuniones Agendadas (Cal.com)", data: weeklyMeetings, color: "#10b981" },
    ],
  };

  return { evolutionMonthly, evolutionWeekly };
}

function buildRealDemographics(leads: any[]): GeographicDemographicItem[] {
  if (leads.length === 0) return [];

  const buckets = new Map<
    string,
    { catalog: (typeof COUNTRY_CATALOG)[number]; total: number; engaged: number }
  >();

  for (const lead of leads) {
    const loc = String(lead.location || "").trim();
    if (!loc) continue;
    const match = COUNTRY_CATALOG.find((c) => c.patterns.test(loc));
    if (!match) continue;

    const current = buckets.get(match.countryCode) || {
      catalog: match,
      total: 0,
      engaged: 0,
    };
    current.total += 1;
    const stage = String(lead.stage || "");
    if (
      stage !== "lead_captured" &&
      stage !== "in_sequence" &&
      stage !== ""
    ) {
      current.engaged += 1;
    }
    buckets.set(match.countryCode, current);
  }

  return Array.from(buckets.values())
    .sort((a, b) => b.total - a.total)
    .slice(0, 6)
    .map(({ catalog, total, engaged }) => ({
      countryCode: catalog.countryCode,
      countryName: catalog.countryName,
      flagSrc: catalog.flagSrc,
      prospectsCount: total,
      acceptanceRate: total > 0 ? Math.round((engaged / total) * 1000) / 10 : 0,
      coordinates: catalog.coordinates,
    }));
}

export function getDashboardAnalytics(forceSsr = false): DashboardAnalytics {
  let leads: any[] = forceSsr ? [] : getStoredLeads();
  if (typeof window !== "undefined" && !forceSsr && leads.length === 0) {
    const synced = syncSignalLeadsToCrm();
    leads = synced.leads;
  }
  const deals = forceSsr ? [] : getPipelineDeals();
  const accounts = forceSsr ? [] : getStoredAccounts();
  const posts = forceSsr ? [] : getStoredCreatedPosts();
  const campaigns = forceSsr ? [] : getStoredLinearCampaigns();

  // 1. Overview counts estrictamente reales (0 cuando la cuenta es nueva)
  const totalLeads = leads.length;
  const hotLeads = leads.filter((l: any) => Number(l.intentScore || 0) >= 90).length;
  const warmLeads = leads.filter(
    (l: any) => Number(l.intentScore || 0) >= 75 && Number(l.intentScore || 0) < 90
  ).length;
  const coldLeads = leads.filter((l: any) => Number(l.intentScore || 0) < 75).length;

  const scheduledMeetings = deals.filter((d) => d.stageId === "meeting_scheduled").length;
  const closedWon = deals.filter((d) => d.stageId === "closed_won").length;

  const effectiveConversionCount = scheduledMeetings + closedWon;
  const conversionRate =
    totalLeads > 0
      ? Math.round((effectiveConversionCount / totalLeads) * 1000) / 10
      : 0;

  const activeCampaigns = campaigns.filter((c) => c.status === "active").length;
  const queuedPosts = posts.filter(
    (p) => p.status === "scheduled" || p.status === "draft"
  ).length;
  const connectedAccounts = accounts.filter((a) =>
    ["OK", "CONNECTED", "ACTIVE", "RUNNING"].includes(String(a.status || "").toUpperCase())
  ).length;

  // 2. Distribución por Nivel de Señal (datos reales, 0 si está vacío)
  const level1Count = leads.filter((l: any) => l.signalLevel === "level_1").length;
  const level2Count = leads.filter((l: any) => l.signalLevel === "level_2").length;
  const level3Count = leads.filter(
    (l: any) => l.signalLevel === "level_3" || l.signalLevel === "level_4"
  ).length;
  const totalSignals = level1Count + level2Count + level3Count;

  // 3. Etapas del Embudo (conteo real por etapa)
  const stageCounts = deals.reduce((acc, deal) => {
    acc[deal.stageId] = (acc[deal.stageId] || 0) + 1;
    return acc;
  }, {} as Record<PipelineStageId, number>);

  const funnelStages: FunnelStageData[] = STAGE_CONFIG.map((sc) => ({
    id: sc.id,
    label: sc.label,
    count: stageCounts[sc.id] ?? 0,
    color: sc.color,
  }));

  const totalActiveDeals = funnelStages
    .filter((s) => s.id !== "closed_lost")
    .reduce((sum, s) => sum + s.count, 0);

  // 4. Evolución temporal calculada sobre datos reales
  const { evolutionMonthly, evolutionWeekly } = buildRealEvolutionSeries(leads, deals);

  // 5. Demografía real derivada de los leads del workspace
  const demographics = buildRealDemographics(leads);

  // 6. Leads recientes reales (vacío si la cuenta es nueva)
  const recentLeads =
    leads.length > 0
      ? [...leads].sort((a, b) => Number(b.intentScore || 0) - Number(a.intentScore || 0)).slice(0, 6)
      : [];

  return {
    overview: {
      totalLeads,
      hotLeads,
      warmLeads,
      coldLeads,
      activeDeals: totalActiveDeals,
      scheduledMeetings,
      closedWon,
      conversionRate,
      activeCampaigns,
      queuedPosts,
      connectedAccounts,
    },
    signalDistribution: {
      level1Count,
      level2Count,
      level3Count,
      total: totalSignals,
    },
    demographics,
    funnelStages,
    evolutionMonthly,
    evolutionWeekly,
    recentLeads,
    pipelineDeals: deals,
  };
}

/**
 * Hook reactivo para obtener los datos analíticos del Dashboard
 * sincronizados con SQLite del workspace autenticado y sin datos ficticios.
 */
export function useDashboardAnalytics(): DashboardAnalytics {
  const [analytics, setAnalytics] = useState<DashboardAnalytics>(() =>
    getDashboardAnalytics(true)
  );

  useEffect(() => {
    let cancelled = false;
    const refresh = () => {
      if (!cancelled) {
        setAnalytics(getDashboardAnalytics(false));
      }
    };

    refresh();

    // Hidratar desde SQLite del workspace actual para evitar datos viejos en caché
    Promise.allSettled([
      syncCreatedPostsWithServer(),
      fetch("/api/leads", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (data?.ok && Array.isArray(data.leads)) {
            localStorage.setItem("inhubflow_leads_360", JSON.stringify(data.leads));
          }
          if (data?.ok && Array.isArray(data.lists)) {
            localStorage.setItem("inhubflow_leads_lists", JSON.stringify(data.lists));
            localStorage.setItem("inhubflow_lead_lists", JSON.stringify(data.lists));
          }
        }),
      fetch("/api/pipeline", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (data?.ok && Array.isArray(data.deals)) {
            localStorage.setItem("inhubflow_pipeline_deals", JSON.stringify(data.deals));
          }
        }),
      fetch("/api/campaigns", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (data?.ok && Array.isArray(data.campaigns)) {
            localStorage.setItem("inhubflow_linear_campaigns", JSON.stringify(data.campaigns));
          }
        }),
      fetch("/api/accounts", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((data) => {
          if (data?.ok && Array.isArray(data.accounts)) {
            localStorage.setItem("inhubflow_linkedin_accounts", JSON.stringify(data.accounts));
          }
        }),
    ]).finally(refresh);

    window.addEventListener("storage", refresh);
    window.addEventListener(CREATED_POSTS_CHANGE_EVENT, refresh);
    window.addEventListener("inhubflow-account-update", refresh);
    window.addEventListener("focus", refresh);

    return () => {
      cancelled = true;
      window.removeEventListener("storage", refresh);
      window.removeEventListener(CREATED_POSTS_CHANGE_EVENT, refresh);
      window.removeEventListener("inhubflow-account-update", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, []);

  return analytics;
}
