"use client";

import { useCallback, useEffect, useState } from "react";
import { initialLeadLists, initialLeadsData } from "./mock-data";
import type { CrmStage, Lead360Item, LeadListGroup, SequenceStatus } from "./types";
import { calculateSignalScore, type SignalLeadItem } from "@/lib/signals/types";
import { detectLeadLanguage } from "@/lib/signals/language-detector";
import { extractCompanyFromHeadline } from "@/lib/signals/employee-filter";

const LEADS_STORAGE_KEY = "inhubflow_leads_360";
const LISTS_STORAGE_KEY = "inhubflow_leads_lists";
export const LEADS_STORE_CHANGE_EVENT = "inhubflow:leads-store-updated";

function emitLeadsStoreChange(): void {
  if (typeof window === "undefined") return;
  try {
    window.dispatchEvent(new CustomEvent(LEADS_STORE_CHANGE_EVENT));
  } catch {}
}

function syncLeadsCrmToDbInBackground(payload: { leads?: Lead360Item[]; lists?: LeadListGroup[] }): void {
  if (typeof window === "undefined" || typeof fetch !== "function") return;
  if ((!payload.leads || payload.leads.length === 0) && (!payload.lists || payload.lists.length === 0)) return;
  fetch("/api/leads", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  }).catch(() => {});
}

function deleteLeadOrListFromDbInBackground(params: { leadId?: string; listId?: string }): void {
  if (typeof window === "undefined" || typeof fetch !== "function") return;
  const q = new URLSearchParams();
  if (params.leadId) q.set("leadId", params.leadId);
  if (params.listId) q.set("listId", params.listId);
  fetch(`/api/leads?${q.toString()}`, { method: "DELETE" }).catch(() => {});
}

export function getStoredLeads(): Lead360Item[] {
  if (typeof window === "undefined") return initialLeadsData;
  try {
    const raw = localStorage.getItem(LEADS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    // Purgar SOLO leads mock antiguos si existieran
    const legacyMockIds = new Set([
      "lead-360-01",
      "lead-360-02",
      "lead-360-03",
      "lead-360-04",
      "lead-360-05",
      "lead-360-06",
      "lead-360-07",
      "lead-360-08",
    ]);
    let hadFixes = false;
    const cleanLeads = parsed
      .filter((l: Lead360Item) => {
        if (!l || !l.id || legacyMockIds.has(l.id)) return false;

        // Purgar prospectos identificados como empleados del competidor
        if ((l as any).isEmployee) {
          hadFixes = true;
          return false;
        }

        // Purgar explícitamente empleados confirmados de competidores monitoreados (ej: Davi Magalde en Prospectme)
        const urlLower = (l.linkedinUrl || "").toLowerCase();
        const fullNameLower = (l.fullName || "").toLowerCase();
        const isProspectMeList =
          (l.listName || "").toLowerCase().includes("prospect") ||
          (l.signalSource || "").toLowerCase().includes("prospect") ||
          (l.company || "").toLowerCase().includes("prospect");

        if (isProspectMeList) {
          if (urlLower.includes("davi-magalde") || fullNameLower.includes("davi magalde")) {
            hadFixes = true;
            return false;
          }
        }

        // Purgar leads residuales de ofertas de empleo / alfabetos incompatibles (cirílico)
        const combinedText = `${l.fullName} ${l.title || ""} ${l.location || ""}`;
        if (/[\u0400-\u04FF\u0500-\u052F]/.test(combinedText)) {
          hadFixes = true;
          return false;
        }

        // Purgar leads con datos genéricos residuales por el bug previo
        if (
          l.fullName === "Prospecto de LinkedIn" ||
          l.linkedinUrl === "https://www.linkedin.com" ||
          l.linkedinUrl === "https://www.linkedin.com/"
        ) {
          hadFixes = true;
          return false;
        }

        return true;
      })
      .map((l: Lead360Item) => {
        let avatar = l.avatarUrl;
        if (avatar && avatar.includes("unsplash.com")) {
          hadFixes = true;
          avatar = undefined;
        }

        // Recalibrar idioma con detector inteligente contextual
        const correctedLang = detectLeadLanguage({
          fullName: l.fullName,
          headline: l.title,
          location: l.location,
          linkedinUrl: l.linkedinUrl,
          competitorName: l.company || l.signalSource || l.listName,
          defaultLang: l.language,
        });

        if (correctedLang !== l.language) {
          hadFixes = true;
        }

        // Calibrar puntuación hacia la escala oficial (100: Lead Magnet, 90: Comentó, 80: Reacción / Like)
        // Respetar el Score ICP real (60-98) para leads captados vía Lead Finder
        let normalizedScore = l.intentScore;
        if (l.signalLevel === "lead_finder") {
          normalizedScore = Number(l.intentScore) || 85;
        } else if (l.signalLevel === "level_1" || l.intentScore === 95 || l.signalSource?.toLowerCase().includes("mis posts")) {
          normalizedScore = 100;
        } else if (
          l.intentScore === 85 ||
          l.intentScore === 90 ||
          l.timeline?.some((t) => t.detail?.toLowerCase().includes("comentó") || t.detail?.toLowerCase().includes("comento"))
        ) {
          normalizedScore = 90;
        } else {
          // Reacción / Like pasa oficialmente a 80 (migración automática de scores 70)
          normalizedScore = 80;
        }

        if (normalizedScore !== l.intentScore) {
          hadFixes = true;
        }

        // Limpiar "No especificado" en empresa y ubicación para dar un formato profesional
        let cleanCompany = l.company;
        if (!cleanCompany || /no especificado/i.test(cleanCompany)) {
          const fromHeadline = extractCompanyFromHeadline(l.title);
          cleanCompany = fromHeadline || "Profesional Independiente";
          hadFixes = true;
        }

        let cleanLocation = l.location;
        if (!cleanLocation || /no especificado/i.test(cleanLocation)) {
          cleanLocation = "Remoto";
          hadFixes = true;
        }

        return {
          ...l,
          intentScore: normalizedScore,
          avatarUrl: avatar,
          language: correctedLang,
          company: cleanCompany,
          location: cleanLocation,
        };
      });

    // Purgar duplicados en listas de CRM (mismo listId y mismo linkedinUrl o fullName)
    const seenCrm = new Set<string>();
    const deduplicatedCrm: Lead360Item[] = [];
    for (const lead of cleanLeads) {
      const urlKey = (lead.linkedinUrl || "").toLowerCase().trim();
      const nameKey = (lead.fullName || "").toLowerCase().trim();
      const listKey = lead.listId || "default";
      const key = urlKey ? `${listKey}::url::${urlKey}` : `${listKey}::name::${nameKey}`;
      if (!seenCrm.has(key)) {
        seenCrm.add(key);
        deduplicatedCrm.push(lead);
      } else {
        hadFixes = true;
      }
    }

    if (deduplicatedCrm.length !== parsed.length || hadFixes) {
      localStorage.setItem(LEADS_STORAGE_KEY, JSON.stringify(deduplicatedCrm));
    }
    return deduplicatedCrm;
  } catch {
    return [];
  }
}

export function getStoredLeadLists(): LeadListGroup[] {
  if (typeof window === "undefined") return initialLeadLists;
  try {
    const raw = localStorage.getItem(LISTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    // Purgar listas mock antiguas, listas de grupos retiradas y limpiar prefijos técnicos [Signal N1/N2/N3]
    const legacyMockLists = new Set(["list-l1-01", "list-l2-01", "list-l3-01"]);
    const cleanLists = parsed
      .filter((lg: LeadListGroup) => lg && lg.id && !legacyMockLists.has(lg.id) && !lg.id.startsWith("list-sig-n3-group-") && lg.signalLevel !== "level_3")
      .map((lg: LeadListGroup) => {
        let name = lg.name || "";
        if (/^\[signal\s*n[1-3]\]/i.test(name)) {
          if (lg.competitorName && lg.competitorName.trim()) {
            name = lg.competitorName.trim();
          } else {
            name = name.replace(/^\[signal\s*n[1-3]\]\s*/i, "").split(" • ")[0].trim();
          }
        }
        let assignedCampaign = lg.assignedCampaign;
        if (lg.signalLevel === "level_1" || /magnet|n1/i.test(lg.id)) {
          assignedCampaign = "02. Secuencia: Lead Magnet";
        } else if (!assignedCampaign || assignedCampaign === "Secuencia de Social Selling" || assignedCampaign.includes("Social Selling")) {
          assignedCampaign = "01. Secuencia: Listas de Leads";
        }
        return { ...lg, name, assignedCampaign };
      });

    // Sincronizar contadores exactos si existen leads en localStorage
    const rawLeads = localStorage.getItem(LEADS_STORAGE_KEY);
    const storedLeads: Lead360Item[] = rawLeads ? JSON.parse(rawLeads) : [];
    if (Array.isArray(storedLeads) && storedLeads.length > 0) {
      const calibratedLists = cleanLists.map((lg: LeadListGroup) => {
        const actualCount = storedLeads.filter(
          (l) =>
            l.listId === lg.id ||
            (lg.competitorName && (
              l.company?.toLowerCase().includes(lg.competitorName.toLowerCase()) ||
              l.signalSource?.toLowerCase().includes(lg.competitorName.toLowerCase())
            ))
        ).length;
        return {
          ...lg,
          leadsCount: actualCount,
        };
      });
      return calibratedLists;
    }

    return cleanLists;
  } catch {
    return [];
  }
}

export function exportLeadsToCsv(leads: Lead360Item[]): void {
  if (typeof window === "undefined" || leads.length === 0) return;

  const headers = [
    "ID",
    "Nombre Completo",
    "Cargo",
    "Empresa",
    "Ubicacion",
    "Email",
    "Telefono",
    "URL LinkedIn",
    "Origen de Señal",
    "Puntuacion de Intencion",
    "Etapa CRM",
    "Estado Secuencia",
    "Lista",
    "Fecha Creacion",
  ];

  const rows = leads.map((l) => [
    `"${l.id}"`,
    `"${l.fullName.replace(/"/g, '""')}"`,
    `"${l.title.replace(/"/g, '""')}"`,
    `"${l.company.replace(/"/g, '""')}"`,
    `"${l.location.replace(/"/g, '""')}"`,
    `"${l.email || ""}"`,
    `"${l.phone || ""}"`,
    `"${l.linkedinUrl}"`,
    `"${l.signalSource.replace(/"/g, '""')}"`,
    `"${l.intentScore}"`,
    `"${l.stage}"`,
    `"${l.sequenceStatus}"`,
    `"${l.listName.replace(/"/g, '""')}"`,
    `"${l.createdAt}"`,
  ]);

  const csvContent = [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");
  const blob = new Blob(["\uFEFF" + csvContent], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.setAttribute("href", url);
  link.setAttribute("download", `InhubFlow_Leads_Export_${new Date().toISOString().slice(0, 10)}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

export function syncSignalLeadsToCrm(): { leads: Lead360Item[]; lists: LeadListGroup[] } {
  if (typeof window === "undefined") return { leads: [], lists: [] };
  try {
    let currentLeads = getStoredLeads();
    let currentLists = getStoredLeadLists();
    let modified = false;

    // 1. Sincronizar monitores N2 existentes desde inhubflow_signals_l2
    const rawL2 = localStorage.getItem("inhubflow_signals_l2");
    const l2MonitorsMap = new Map<string, any>();
    if (rawL2) {
      try {
        const l2Monitors = JSON.parse(rawL2);
        if (Array.isArray(l2Monitors)) {
          for (const mon of l2Monitors) {
            if (!mon || !mon.competitorName) continue;
            l2MonitorsMap.set(mon.id, mon);
            const targetComp = mon.competitorName.trim().toLowerCase();
            let existingList = currentLists.find(
              (l) =>
                l.sourceMonitorId === mon.id ||
                (l.competitorName && l.competitorName.trim().toLowerCase() === targetComp) ||
                l.name.toLowerCase() === targetComp ||
                l.name.toLowerCase().startsWith(`[signal n2] ${targetComp}`)
            );
            if (!existingList) {
              existingList = {
                id: `list-sig-n2-${mon.id}`,
                name: mon.competitorName,
                description: `Lista inteligente auto-alimentada por interacciones en publicaciones de ${mon.competitorName}.`,
                signalSource: "Competitor Posts (Nivel 2)",
                signalLevel: "level_2",
                leadsCount: mon.leadsIdentifiedCount || 0,
                assignedCampaign: "01. Secuencia: Listas de Leads",
                createdAt: mon.createdAt || new Date().toISOString(),
                competitorName: mon.competitorName,
                keywords: mon.keywordsFilter,
                sourceMonitorId: mon.id,
              };
              currentLists = [existingList, ...currentLists];
              modified = true;
            } else {
              let listUpdated = false;
              if (existingList.name && /^\[signal\s*n2\]/i.test(existingList.name)) {
                existingList.name = mon.competitorName;
                listUpdated = true;
              }
              if (!existingList.sourceMonitorId) {
                existingList.sourceMonitorId = mon.id;
                listUpdated = true;
              }
              if (!existingList.competitorName) {
                existingList.competitorName = mon.competitorName;
                listUpdated = true;
              }
              if (listUpdated) modified = true;
            }
          }
        }
      } catch (e) {
        console.error("Error sincronizando monitores L2:", e);
      }
    }

    // 2. Sincronizar monitores N4 Globales existentes desde inhubflow_signals_l3
    const rawL3 = localStorage.getItem("inhubflow_signals_l3");
    if (rawL3) {
      try {
        const l3Monitors = JSON.parse(rawL3);
        if (Array.isArray(l3Monitors)) {
          for (const mon of l3Monitors) {
            if (!mon || !mon.searchQuery) continue;
            const targetQuery = mon.searchQuery.trim().toLowerCase();
            let existingList = currentLists.find(
              (l) =>
                l.sourceMonitorId === mon.id ||
                l.id === `list-sig-n4-${mon.id}` ||
                l.id === `list-sig-n3-${mon.id}` ||
                l.name.toLowerCase() === targetQuery ||
                l.name.toLowerCase().startsWith(`[signal n3] ${targetQuery.slice(0, 32)}`) ||
                l.name.toLowerCase().startsWith(`[signal n4] ${targetQuery.slice(0, 32)}`)
            );
            if (!existingList) {
              const locLabel = mon.targetCountryFlag && mon.targetCountryName 
                ? `${mon.targetCountryFlag} ${mon.targetCountryName}` 
                : mon.targetCountryName || "Global";
              existingList = {
                id: `list-sig-n4-${mon.id}`,
                name: mon.searchQuery,
                description: `Lista inteligente auto-alimentada por publicaciones e interacciones globales en LinkedIn sobre "${mon.searchQuery}" (${locLabel}).`,
                signalSource: `Interacciones Globales (${mon.searchQuery})`,
                signalLevel: "level_4",
                leadsCount: mon.leadsIdentifiedCount || 0,
                assignedCampaign: "01. Secuencia: Listas de Leads",
                createdAt: mon.createdAt || new Date().toISOString(),
                keywords: [mon.searchQuery, locLabel],
                sourceMonitorId: mon.id,
              };
              currentLists = [existingList, ...currentLists];
              modified = true;
            } else if (!existingList.sourceMonitorId || /^\[signal\s*n[34]\]/i.test(existingList.name)) {
              existingList.name = mon.searchQuery;
              existingList.sourceMonitorId = mon.id;
              if (existingList.signalLevel === "level_3" && !existingList.groupName) {
                existingList.signalLevel = "level_4";
              }
              modified = true;
            }
          }
        }
      } catch (e) {
        console.error("Error sincronizando monitores Globales:", e);
      }
    }

    // 3. Sincronizar monitores N1 existentes desde inhubflow_signals_l1
    const rawL1 = localStorage.getItem("inhubflow_signals_l1");
    if (rawL1) {
      try {
        const l1Monitors = JSON.parse(rawL1);
        if (Array.isArray(l1Monitors)) {
          for (const mon of l1Monitors) {
            if (!mon || !mon.postTitle) continue;
            let existingList = currentLists.find(
              (l) =>
                l.sourceMonitorId === mon.id ||
                l.id === `list-sig-n1-${mon.id}` ||
                l.name.trim().toLowerCase() === mon.postTitle.trim().toLowerCase()
            );
            if (!existingList) {
              existingList = {
                id: `list-sig-n1-${mon.id}`,
                name: mon.postTitle,
                description: `Lista inteligente de prospectos que comentaron "${mon.keyword}" en tu publicación.`,
                signalSource: "Mis Posts (Nivel 1)",
                signalLevel: "level_1",
                leadsCount: mon.leadsCapturedCount || 0,
                assignedCampaign: "02. Secuencia: Lead Magnet",
                createdAt: mon.createdAt || new Date().toISOString(),
                keywords: [mon.keyword],
                sourceMonitorId: mon.id,
              };
              currentLists = [existingList, ...currentLists];
              modified = true;
            } else if (/^\[signal\s*n1\]/i.test(existingList.name)) {
              existingList.name = mon.postTitle;
              modified = true;
            }
          }
        }
      } catch (e) {
        console.error("Error sincronizando monitores L1:", e);
      }
    }

    // 4. Sincronizar leads de señales descubiertos
    const rawSignals = localStorage.getItem("inhubflow_signals_leads");
    if (rawSignals) {
      try {
        const signalLeads: SignalLeadItem[] = JSON.parse(rawSignals);
        if (Array.isArray(signalLeads) && signalLeads.length > 0) {
          for (const sLead of signalLeads) {
            if (!sLead || !sLead.fullName) continue;

            const compName = sLead.sourceAuthorName || (sLead.monitorId && l2MonitorsMap.get(sLead.monitorId)?.competitorName) || "";
            const targetComp = compName ? compName.trim().toLowerCase() : "";

            let targetList = currentLists.find(
              (lg) =>
                (sLead.monitorId && (lg.sourceMonitorId === sLead.monitorId || lg.id === `list-sig-n1-${sLead.monitorId}`)) ||
                (targetComp && lg.competitorName && lg.competitorName.trim().toLowerCase() === targetComp) ||
                (targetComp && lg.name.toLowerCase().startsWith(`[signal n2] ${targetComp}`))
            );

            // Si es un lead de N1 y targetList no existe aún:
            if (!targetList && (sLead.signalLevel === "level_1" || sLead.monitorId?.includes("l1"))) {
              const l1MonitorsRaw = typeof localStorage !== "undefined" ? localStorage.getItem("inhubflow_signals_l1") : null;
              const l1Mons = l1MonitorsRaw ? JSON.parse(l1MonitorsRaw) : [];
              const matchedMon = Array.isArray(l1Mons) ? l1Mons.find((m: any) => m.id === sLead.monitorId) : null;
              targetList = getOrCreateLevel1MonitorList({
                monitorId: sLead.monitorId || `mon-l1-${Date.now()}`,
                postTitle: matchedMon?.postTitle || sLead.sourcePostTitle || "Publicación Lead Magnet",
                keyword: matchedMon?.keyword || "SISTEMA",
              });
              currentLists = getStoredLeadLists();
              modified = true;
            }

            if (!targetList && compName) {
              targetList = getOrCreateMonitorList({
                monitorId: sLead.monitorId || `mon-${Date.now()}`,
                competitorName: compName,
                keywords: ["leads B2B"],
              });
              currentLists = getStoredLeadLists();
              modified = true;
            }

            if (targetList) {
              const alreadyInList = currentLeads.some(
                (l) =>
                  (sLead.linkedinUrl && l.linkedinUrl === sLead.linkedinUrl && l.listId === targetList?.id) ||
                  (l.fullName.toLowerCase() === sLead.fullName.toLowerCase() && l.listId === targetList?.id)
              );
              if (!alreadyInList) {
                importSignalLeadsToList(targetList, [sLead]);
                modified = true;
              }
            }
          }
        }
      } catch (e) {
        console.error("Error procesando signal leads:", e);
      }
    }

    // 5. Recalibrar contadores exactos para cada lista
    if (modified) {
      currentLeads = getStoredLeads();
      currentLists = getStoredLeadLists();
    }

    const recalibratedLists = currentLists.map((lg) => {
      const targetComp = lg.competitorName ? lg.competitorName.trim().toLowerCase() : null;
      const countInLeads = currentLeads.filter(
        (l) =>
          l.listId === lg.id ||
          (lg.sourceMonitorId && (l as any).monitorId === lg.sourceMonitorId) ||
          (targetComp && (
            (l.company && l.company.trim().toLowerCase() === targetComp) ||
            (l.signalSource && l.signalSource.trim().toLowerCase() === `signal: ${targetComp}`)
          ))
      ).length;

      // Usar el mayor entre los leads concretos en store y el conteo reportado por el monitor
      let monitorCount = 0;
      if (lg.sourceMonitorId && l2MonitorsMap.has(lg.sourceMonitorId)) {
        monitorCount = l2MonitorsMap.get(lg.sourceMonitorId)?.leadsIdentifiedCount || 0;
      }
      const finalCount = Math.max(countInLeads, monitorCount, lg.leadsCount || 0);

      return {
        ...lg,
        leadsCount: finalCount,
      };
    });

    localStorage.setItem(LISTS_STORAGE_KEY, JSON.stringify(recalibratedLists));
    return { leads: currentLeads, lists: recalibratedLists };
  } catch (err) {
    console.error("Error al sincronizar señales a CRM:", err);
    return { leads: getStoredLeads(), lists: getStoredLeadLists() };
  }
}

export function useLeadsStore() {
  const [leads, setLeads] = useState<Lead360Item[]>([]);
  const [lists, setLists] = useState<LeadListGroup[]>([]);
  const [isLoaded, setIsLoaded] = useState(false);

  useEffect(() => {
    const { leads: syncedLeads, lists: syncedLists } = syncSignalLeadsToCrm();
    setLeads(syncedLeads);
    setLists(syncedLists);
    setIsLoaded(true);

    let cancelled = false;
    fetch("/api/leads", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (cancelled || !data?.ok) return;
        if (Array.isArray(data.lists)) {
          localStorage.setItem(LISTS_STORAGE_KEY, JSON.stringify(data.lists));
        }
        if (Array.isArray(data.leads)) {
          localStorage.setItem(LEADS_STORAGE_KEY, JSON.stringify(data.leads));
        }
        setLeads(getStoredLeads());
        setLists(getStoredLeadLists());
      })
      .catch(() => {});

    const syncFromStorage = () => {
      setLeads(getStoredLeads());
      setLists(getStoredLeadLists());
    };

    window.addEventListener(LEADS_STORE_CHANGE_EVENT, syncFromStorage);
    window.addEventListener("storage", syncFromStorage);
    return () => {
      cancelled = true;
      window.removeEventListener(LEADS_STORE_CHANGE_EVENT, syncFromStorage);
      window.removeEventListener("storage", syncFromStorage);
    };
  }, []);

  const updateLeadStage = useCallback((leadId: string, newStage: CrmStage) => {
    const current = getStoredLeads();
    const updated = current.map((l) => {
      if (l.id === leadId) {
        const newTimelineEvent = {
          id: `tl-${Date.now()}`,
          timestamp: "Justo ahora",
          title: "Cambio de Etapa Manual",
          detail: `Mover a etapa: ${newStage}.`,
          type: "crm" as const,
        };
        return {
          ...l,
          stage: newStage,
          lastActivityAt: "Reciente",
          timeline: [newTimelineEvent, ...l.timeline],
        };
      }
      return l;
    });
    setLeads(updated);
    if (typeof window !== "undefined") {
      localStorage.setItem(LEADS_STORAGE_KEY, JSON.stringify(updated));
      emitLeadsStoreChange();
      const changedLead = updated.find((l) => l.id === leadId);
      if (changedLead) syncLeadsCrmToDbInBackground({ leads: [changedLead] });
    }
  }, []);

  const updateLeadSequenceStatus = useCallback((leadId: string, newStatus: SequenceStatus) => {
    const current = getStoredLeads();
    const updated = current.map((l) => (l.id === leadId ? { ...l, sequenceStatus: newStatus } : l));
    setLeads(updated);
    if (typeof window !== "undefined") {
      localStorage.setItem(LEADS_STORAGE_KEY, JSON.stringify(updated));
      emitLeadsStoreChange();
      const changedLead = updated.find((l) => l.id === leadId);
      if (changedLead) syncLeadsCrmToDbInBackground({ leads: [changedLead] });
    }
  }, []);

  const deleteLead = useCallback((leadId: string) => {
    const current = getStoredLeads();
    const updated = current.filter((l) => l.id !== leadId);
    setLeads(updated);
    if (typeof window !== "undefined") {
      localStorage.setItem(LEADS_STORAGE_KEY, JSON.stringify(updated));
      emitLeadsStoreChange();
      deleteLeadOrListFromDbInBackground({ leadId });
    }
  }, []);

  const createList = useCallback((newList: LeadListGroup) => {
    const current = getStoredLeadLists();
    const updated = [newList, ...current.filter((l) => l.id !== newList.id)];
    setLists(updated);
    if (typeof window !== "undefined") {
      localStorage.setItem(LISTS_STORAGE_KEY, JSON.stringify(updated));
      emitLeadsStoreChange();
      syncLeadsCrmToDbInBackground({ lists: [newList] });
    }
  }, []);

  const deleteList = useCallback((listId: string) => {
    const currentLists = getStoredLeadLists();
    const currentLeads = getStoredLeads();
    const targetList = currentLists.find((l) => l.id === listId);
    const updatedLists = currentLists.filter((l) => l.id !== listId);
    setLists(updatedLists);
    if (typeof window !== "undefined") {
      localStorage.setItem(LISTS_STORAGE_KEY, JSON.stringify(updatedLists));
    }

    // Borrado en cascada de todos los contactos dentro de la lista
    const updatedLeads = currentLeads.filter((lead) => {
      if (lead.listId === listId) return false;
      if (targetList?.competitorName) {
        const matchesComp =
          lead.company?.toLowerCase().includes(targetList.competitorName.toLowerCase()) ||
          lead.signalSource?.toLowerCase().includes(targetList.competitorName.toLowerCase());
        if (matchesComp && (!lead.listId || lead.listId === listId || lead.listId === targetList.id)) {
          return false;
        }
      }
      return true;
    });

    setLeads(updatedLeads);
    if (typeof window !== "undefined") {
      localStorage.setItem(LEADS_STORAGE_KEY, JSON.stringify(updatedLeads));

      // Purgar también señales sin procesar asociadas a esta lista
      try {
        const rawSignals = localStorage.getItem("inhubflow_signals_leads");
        if (rawSignals) {
          const signalLeads: SignalLeadItem[] = JSON.parse(rawSignals);
          if (Array.isArray(signalLeads)) {
            const filteredSignals = signalLeads.filter((s) => {
              if (targetList?.sourceMonitorId && s.monitorId === targetList.sourceMonitorId) return false;
              if (targetList?.competitorName && s.sourceAuthorName?.toLowerCase() === targetList.competitorName.toLowerCase()) return false;
              return true;
            });
            localStorage.setItem("inhubflow_signals_leads", JSON.stringify(filteredSignals));
          }
        }
      } catch (err) {
        console.warn("[deleteList] Error limpiando signals storage:", err);
      }

      emitLeadsStoreChange();
      deleteLeadOrListFromDbInBackground({ listId });
    }
  }, []);

  const importSignalLeads = useCallback((targetList: LeadListGroup, signalLeads: SignalLeadItem[]) => {
    const result = importSignalLeadsToList(targetList, signalLeads);
    if (result.addedCount > 0) {
      setLeads(getStoredLeads());
      setLists(getStoredLeadLists());
    }
    return result;
  }, []);

  const batchUpdateLeadPhotos = useCallback((
    updates: Record<
      string,
      | string
      | {
          photoUrl?: string;
          location?: string;
          language?: "en" | "es" | "pt";
          headline?: string;
          company?: string;
          isEmployee?: boolean;
        }
    >
  ) => {
    if (!updates || Object.keys(updates).length === 0) return;
    const prev = getStoredLeads();

    // 1. Filtrar cualquier lead detectado como empleado interno
    const nonEmployees = prev.filter((l) => {
      const val = updates[l.id];
      if (val && typeof val === "object" && val.isEmployee === true) {
        return false;
      }
      return true;
    });

    // 2. Actualizar datos de los leads restantes válidos
    const updated = nonEmployees.map((l) => {
      const val = updates[l.id];
      if (!val) return l;
      if (typeof val === "string") {
        return { ...l, avatarUrl: val };
      }
      return {
        ...l,
        avatarUrl: val.photoUrl || l.avatarUrl,
        location: (val.location && !/no especificado/i.test(val.location)) ? val.location : l.location,
        language: val.language || l.language,
        title: val.headline || l.title,
        company: (val.company && !/no especificado/i.test(val.company)) ? val.company : l.company,
      };
    });

    setLeads(updated);
    if (typeof window !== "undefined") {
      localStorage.setItem(LEADS_STORAGE_KEY, JSON.stringify(updated));

      // Si se eliminó algún empleado, recalibrar los contadores de listas de inmediato
      if (nonEmployees.length !== prev.length) {
        const storedLists = getStoredLeadLists();
        const recalibrated = storedLists.map((lg) => ({
          ...lg,
          leadsCount: updated.filter(
            (l) =>
              l.listId === lg.id ||
              (lg.competitorName && (
                l.company?.toLowerCase().includes(lg.competitorName.toLowerCase()) ||
                l.signalSource?.toLowerCase().includes(lg.competitorName.toLowerCase())
              ))
          ).length,
        }));
        localStorage.setItem(LISTS_STORAGE_KEY, JSON.stringify(recalibrated));
        setLists(recalibrated);
      }

      emitLeadsStoreChange();
    }
  }, []);

  const getOrCreateList = useCallback((params: { monitorId: string; competitorName: string; keywords?: string[] }) => {
    const prevLists = getStoredLeadLists();
    const list = getOrCreateMonitorList(params);
    if (!prevLists.some((l) => l.id === list.id)) {
      setLists(getStoredLeadLists());
    }
    return list;
  }, []);

  const getOrCreateGlobalList = useCallback((params: {
    monitorId: string;
    searchQuery: string;
    countryName?: string;
    countryFlag?: string;
    icpTitles?: string[];
  }) => {
    const prevLists = getStoredLeadLists();
    const list = getOrCreateGlobalMonitorList(params);
    if (!prevLists.some((l) => l.id === list.id)) {
      setLists(getStoredLeadLists());
    }
    return list;
  }, []);

  const getOrCreateLevel1List = useCallback((params: {
    monitorId: string;
    postTitle: string;
    keyword: string;
  }) => {
    const prevLists = getStoredLeadLists();
    const list = getOrCreateLevel1MonitorList(params);
    if (!prevLists.some((l) => l.id === list.id)) {
      setLists(getStoredLeadLists());
    }
    return list;
  }, []);

  const markListMonitorAsDeleted = useCallback((monitorIdOrName: string) => {
    if (!monitorIdOrName) return;
    const searchLower = monitorIdOrName.trim().toLowerCase();
    const prev = getStoredLeadLists();
    const updated = prev.map((lg) => {
      const matchesId = lg.sourceMonitorId && lg.sourceMonitorId === monitorIdOrName;
      const matchesComp = lg.competitorName && lg.competitorName.trim().toLowerCase() === searchLower;
      const matchesGroup = lg.groupName && lg.groupName.trim().toLowerCase() === searchLower;
      const matchesName = lg.name && lg.name.trim().toLowerCase() === searchLower;
      if (matchesId || matchesComp || matchesGroup || matchesName) {
        return { ...lg, isMonitorDeleted: true };
      }
      return lg;
    });
    setLists(updated);
    if (typeof window !== "undefined") {
      localStorage.setItem(LISTS_STORAGE_KEY, JSON.stringify(updated));
      emitLeadsStoreChange();
      syncLeadsCrmToDbInBackground({ lists: updated });
    }
  }, []);

  const addManualLead = useCallback((params: {
    fullName: string;
    title: string;
    company?: string;
    location?: string;
    linkedinUrl?: string;
    email?: string;
    language?: "es" | "pt" | "en";
    listId?: string;
  }) => {
    const currentLeads = getStoredLeads();
    const currentLists = getStoredLeadLists();
    const targetList = params.listId ? currentLists.find((l) => l.id === params.listId) : undefined;
    const cleanName = params.fullName.trim();
    const parts = cleanName.split(/\s+/);
    const newLead: Lead360Item = {
      id: `lead-manual-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      fullName: cleanName,
      firstName: parts[0] || cleanName,
      lastName: parts.slice(1).join(" "),
      title: params.title.trim() || "Profesional B2B",
      company: params.company?.trim() || "Empresa en LinkedIn",
      location: params.location?.trim() || "Remoto",
      email: params.email?.trim() || undefined,
      linkedinUrl: params.linkedinUrl?.trim() || "",
      signalSource: targetList ? targetList.signalSource : "Ingreso Manual CRM",
      signalLevel: targetList ? targetList.signalLevel : "level_1",
      intentScore: 90,
      stage: "lead_captured",
      sequenceStatus: "in_progress",
      listId: targetList ? targetList.id : "manual-crm",
      listName: targetList ? targetList.name : "Alta Manual CRM",
      activeCampaignName: targetList?.assignedCampaign || "01. Secuencia: Listas de Leads",
      language: params.language || detectLeadLanguage({
        fullName: cleanName,
        headline: params.title,
        location: params.location,
        linkedinUrl: params.linkedinUrl,
      }),
      timeline: [
        {
          id: `tl-${Date.now()}`,
          timestamp: "Ahora mismo",
          title: "Alta Manual en CRM",
          detail: "Prospecto agregado manualmente desde el Directorio 360.",
          type: "crm",
        },
      ],
      createdAt: new Date().toISOString(),
      lastActivityAt: "Ahora mismo",
    };

    const updatedLeads = [newLead, ...currentLeads];
    setLeads(updatedLeads);
    if (typeof window !== "undefined") {
      localStorage.setItem(LEADS_STORAGE_KEY, JSON.stringify(updatedLeads));
      if (targetList) {
        const updatedLists = currentLists.map((lg) =>
          lg.id === targetList.id
            ? { ...lg, leadsCount: updatedLeads.filter((l) => l.listId === targetList.id).length }
            : lg
        );
        localStorage.setItem(LISTS_STORAGE_KEY, JSON.stringify(updatedLists));
        setLists(updatedLists);
        syncLeadsCrmToDbInBackground({ leads: [newLead], lists: updatedLists });
      } else {
        syncLeadsCrmToDbInBackground({ leads: [newLead] });
      }
      emitLeadsStoreChange();
    }
    return newLead;
  }, []);

  const bulkUpdateLeadsStage = useCallback((leadIds: string[], newStage: CrmStage) => {
    if (!leadIds || leadIds.length === 0) return;
    const idSet = new Set(leadIds);
    const current = getStoredLeads();
    const changedLeads: Lead360Item[] = [];
    const updated = current.map((l) => {
      if (!idSet.has(l.id)) return l;
      const ev = {
        id: `tl-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        timestamp: "Justo ahora",
        title: "Actualización Masiva de Etapa",
        detail: `Mover a etapa: ${newStage}.`,
        type: "crm" as const,
      };
      const next = {
        ...l,
        stage: newStage,
        lastActivityAt: "Reciente",
        timeline: [ev, ...(l.timeline || [])],
      };
      changedLeads.push(next);
      return next;
    });
    setLeads(updated);
    if (typeof window !== "undefined") {
      localStorage.setItem(LEADS_STORAGE_KEY, JSON.stringify(updated));
      emitLeadsStoreChange();
      syncLeadsCrmToDbInBackground({ leads: changedLeads });
    }
  }, []);

  const bulkMoveLeadsToList = useCallback((leadIds: string[], targetListId: string) => {
    if (!leadIds || leadIds.length === 0 || !targetListId) return;
    const idSet = new Set(leadIds);
    const currentLeads = getStoredLeads();
    const currentLists = getStoredLeadLists();
    const targetList = currentLists.find((lg) => lg.id === targetListId);
    if (!targetList) return;

    const changedLeads: Lead360Item[] = [];
    const updatedLeads = currentLeads.map((l) => {
      if (!idSet.has(l.id)) return l;
      const next: Lead360Item = {
        ...l,
        listId: targetList.id,
        listName: targetList.name,
        signalLevel: targetList.signalLevel,
        activeCampaignName: targetList.assignedCampaign || l.activeCampaignName,
        lastActivityAt: "Reciente",
      };
      changedLeads.push(next);
      return next;
    });

    const recalibratedLists = currentLists.map((lg) => ({
      ...lg,
      leadsCount: updatedLeads.filter((l) => l.listId === lg.id).length,
    }));

    setLeads(updatedLeads);
    setLists(recalibratedLists);
    if (typeof window !== "undefined") {
      localStorage.setItem(LEADS_STORAGE_KEY, JSON.stringify(updatedLeads));
      localStorage.setItem(LISTS_STORAGE_KEY, JSON.stringify(recalibratedLists));
      emitLeadsStoreChange();
      syncLeadsCrmToDbInBackground({ leads: changedLeads, lists: recalibratedLists });
    }
  }, []);

  const bulkDeleteLeads = useCallback((leadIds: string[]) => {
    if (!leadIds || leadIds.length === 0) return;
    const idSet = new Set(leadIds);
    const currentLeads = getStoredLeads();
    const currentLists = getStoredLeadLists();
    const updatedLeads = currentLeads.filter((l) => !idSet.has(l.id));
    const recalibratedLists = currentLists.map((lg) => ({
      ...lg,
      leadsCount: updatedLeads.filter((l) => l.listId === lg.id).length,
    }));

    setLeads(updatedLeads);
    setLists(recalibratedLists);
    if (typeof window !== "undefined") {
      localStorage.setItem(LEADS_STORAGE_KEY, JSON.stringify(updatedLeads));
      localStorage.setItem(LISTS_STORAGE_KEY, JSON.stringify(recalibratedLists));
      emitLeadsStoreChange();
      for (const id of leadIds) {
        deleteLeadOrListFromDbInBackground({ leadId: id });
      }
      syncLeadsCrmToDbInBackground({ lists: recalibratedLists });
    }
  }, []);

  return {
    leads,
    lists,
    isLoaded,
    updateLeadStage,
    updateLeadSequenceStatus,
    deleteLead,
    createList,
    deleteList,
    importSignalLeads,
    batchUpdateLeadPhotos,
    getOrCreateList,
    getOrCreateGlobalList,
    getOrCreateLevel1List,
    markListMonitorAsDeleted,
    addManualLead,
    bulkUpdateLeadsStage,
    bulkMoveLeadsToList,
    bulkDeleteLeads,
  };
}

export function saveStoredLeadLists(lists: LeadListGroup[]): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(LISTS_STORAGE_KEY, JSON.stringify(lists));
    emitLeadsStoreChange();
  } catch {}
}

export function markStoredListMonitorAsDeleted(monitorIdOrName: string): void {
  if (typeof window === "undefined" || !monitorIdOrName) return;
  try {
    const currentLists = getStoredLeadLists();
    const searchLower = monitorIdOrName.trim().toLowerCase();
    const updated = currentLists.map((lg) => {
      const matchesId = lg.sourceMonitorId && lg.sourceMonitorId === monitorIdOrName;
      const matchesComp = lg.competitorName && lg.competitorName.trim().toLowerCase() === searchLower;
      const matchesGroup = lg.groupName && lg.groupName.trim().toLowerCase() === searchLower;
      const matchesName = lg.name && lg.name.trim().toLowerCase() === searchLower;
      if (matchesId || matchesComp || matchesGroup || matchesName) {
        return { ...lg, isMonitorDeleted: true };
      }
      return lg;
    });
    saveStoredLeadLists(updated);
  } catch {}
}

export const useLeads = useLeadsStore;

export function importSignalLeadsToList(
  targetList: LeadListGroup,
  signalLeads: SignalLeadItem[]
): { list: LeadListGroup; addedCount: number } {
  if (typeof window === "undefined") return { list: targetList, addedCount: 0 };

  const currentLists = getStoredLeadLists();
  const currentLeads = getStoredLeads();

  // 1. Convertir SignalLeadItem a Lead360Item
  const convertedLeads: Lead360Item[] = [];
  for (const sLead of signalLeads) {
    const nameParts = (sLead.fullName || "").trim().split(" ");
    const firstName = nameParts[0] || "Contacto";
    const lastName = nameParts.slice(1).join(" ") || "";

    const exists = currentLeads.some(
      (l) =>
        (sLead.linkedinUrl && l.linkedinUrl === sLead.linkedinUrl && l.listId === targetList.id) ||
        (l.fullName.toLowerCase() === sLead.fullName.toLowerCase() && l.listId === targetList.id)
    );
    if (exists) continue;

    const detectedLang = sLead.language || detectLeadLanguage({
      headline: sLead.headline,
      location: sLead.location,
      signalSnippet: sLead.signalSnippet,
    });

    // Sanitizar avatar para no persistir URLs falsas de stock
    const cleanAvatar = (sLead.avatarUrl && !sLead.avatarUrl.includes("unsplash.com") && sLead.avatarUrl.length > 5)
      ? sLead.avatarUrl
      : undefined;

    const lead360: Lead360Item = {
      id: `lead-crm-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      fullName: sLead.fullName || "Miembro de LinkedIn",
      firstName,
      lastName,
      title: sLead.headline || "Profesional en LinkedIn",
      company:
        sLead.company ||
        extractCompanyFromHeadline(sLead.headline) ||
        (targetList.competitorName
          ? `Interactuó con ${targetList.competitorName}`
          : targetList.signalLevel === "level_1"
          ? "Empresa en LinkedIn"
          : "Profesional Independiente"),
      location: (sLead.location && !/no especificado/i.test(sLead.location)) ? sLead.location : "Remoto",
      linkedinUrl: sLead.linkedinUrl || "",
      avatarUrl: cleanAvatar,
      signalSource:
        targetList.signalSource ||
        (targetList.signalLevel === "level_1"
          ? "Mis Posts (Nivel 1)"
          : `Signal: ${targetList.competitorName || "Competidor"}`),
      signalLevel: targetList.signalLevel || sLead.signalLevel || "level_2",
      intentScore: calculateSignalScore({
        intentScore: sLead.intentScore,
        signalType: sLead.signalType,
        intentLevel: sLead.intentLevel,
        signalLevel: targetList.signalLevel || sLead.signalLevel,
        signalSnippet: sLead.signalSnippet,
        attachedResource: sLead.attachedResource,
      }),
      stage: "lead_captured",
      sequenceStatus: "in_progress",
      listId: targetList.id,
      listName: targetList.name,
      activeCampaignName:
        targetList.assignedCampaign ||
        (targetList.signalLevel === "level_1"
          ? "02. Secuencia: Lead Magnet"
          : "01. Secuencia: Listas de Leads"),
      language: detectedLang,
      timeline: [
        {
          id: `tl-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
          timestamp: "Justo ahora",
          title: "Captado por Signal Radar",
          detail: sLead.signalSnippet || "Interacción registrada en LinkedIn",
          type: "signal",
        },
      ],
      createdAt: new Date().toISOString(),
      lastActivityAt: "Reciente",
    };
    (lead360 as any).monitorId = sLead.monitorId;
    convertedLeads.push(lead360);
  }

  // 2. Guardar leads
  const updatedLeads = [...convertedLeads, ...currentLeads];
  localStorage.setItem(LEADS_STORAGE_KEY, JSON.stringify(updatedLeads));

  // 3. Contar de manera exacta los leads reales que pertenecen a esta lista
  const targetComp = targetList.competitorName ? targetList.competitorName.trim().toLowerCase() : null;
  const actualCountInStore = updatedLeads.filter(
    (l) =>
      l.listId === targetList.id ||
      (targetList.sourceMonitorId && (l as any).monitorId === targetList.sourceMonitorId) ||
      (targetComp && (
        (l.company && l.company.trim().toLowerCase() === targetComp) ||
        (l.signalSource && l.signalSource.trim().toLowerCase() === `signal: ${targetComp}`)
      ))
  ).length;

  const existingListIndex = currentLists.findIndex((lg) => lg.id === targetList.id);
  const updatedList: LeadListGroup = {
    ...targetList,
    leadsCount: Math.max(actualCountInStore, targetList.leadsCount || 0),
  };

  let updatedLists: LeadListGroup[];
  if (existingListIndex >= 0) {
    updatedLists = currentLists.map((lg) => (lg.id === targetList.id ? updatedList : lg));
  } else {
    updatedLists = [updatedList, ...currentLists];
  }
  localStorage.setItem(LISTS_STORAGE_KEY, JSON.stringify(updatedLists));
  emitLeadsStoreChange();
  syncLeadsCrmToDbInBackground({ leads: convertedLeads, lists: [updatedList] });

  return { list: updatedList, addedCount: convertedLeads.length };
}

export function getOrCreateMonitorList(params: {
  monitorId: string;
  competitorName: string;
  keywords?: string[];
}): LeadListGroup {
  const currentLists = getStoredLeadLists();
  const targetComp = params.competitorName.trim().toLowerCase();
  const existing = currentLists.find(
    (l) =>
      l.sourceMonitorId === params.monitorId ||
      (l.competitorName && l.competitorName.trim().toLowerCase() === targetComp) ||
      l.name.toLowerCase() === targetComp ||
      l.name.toLowerCase().startsWith(`[signal n2] ${targetComp}`)
  );
  if (existing) return existing;

  const newList: LeadListGroup = {
    id: `list-sig-n2-${params.monitorId}`,
    name: params.competitorName,
    description: `Lista inteligente auto-alimentada por interacciones en publicaciones de ${params.competitorName}.`,
    signalSource: "Competitor Posts (Nivel 2)",
    signalLevel: "level_2",
    leadsCount: 0,
    assignedCampaign: "Secuencia de Social Selling",
    createdAt: new Date().toISOString(),
    competitorName: params.competitorName,
    keywords: params.keywords,
    sourceMonitorId: params.monitorId,
  };

  const updatedLists = [newList, ...currentLists];
  if (typeof window !== "undefined") {
    localStorage.setItem(LISTS_STORAGE_KEY, JSON.stringify(updatedLists));
    emitLeadsStoreChange();
  }
  return newList;
}

export function getOrCreateGlobalMonitorList(params: {
  monitorId: string;
  searchQuery: string;
  countryName?: string;
  countryFlag?: string;
  icpTitles?: string[];
}): LeadListGroup {
  const currentLists = getStoredLeadLists();
  const targetQuery = params.searchQuery.trim().toLowerCase();
  const existing = currentLists.find(
    (l) =>
      l.sourceMonitorId === params.monitorId ||
      l.id === `list-sig-n4-${params.monitorId}` ||
      l.id === `list-sig-n3-${params.monitorId}` ||
      l.name.toLowerCase() === targetQuery ||
      l.name.toLowerCase().startsWith(`[signal n3] ${targetQuery.slice(0, 32)}`) ||
      l.name.toLowerCase().startsWith(`[signal n4] ${targetQuery.slice(0, 32)}`)
  );
  if (existing) return existing;

  const locLabel = params.countryFlag && params.countryName 
    ? `${params.countryFlag} ${params.countryName}` 
    : params.countryName || "Global";
  const newList: LeadListGroup = {
    id: `list-sig-n4-${params.monitorId}`,
    name: params.searchQuery,
    description: `Lista inteligente auto-alimentada por publicaciones e interacciones globales en LinkedIn sobre "${params.searchQuery}" (${locLabel}).`,
    signalSource: `Interacciones Globales (${params.searchQuery})`,
    signalLevel: "level_4",
    leadsCount: 0,
    assignedCampaign: "Secuencia de Social Selling",
    createdAt: new Date().toISOString(),
    keywords: [params.searchQuery, locLabel],
    sourceMonitorId: params.monitorId,
  };

  const updatedLists = [newList, ...currentLists];
  if (typeof window !== "undefined") {
    localStorage.setItem(LISTS_STORAGE_KEY, JSON.stringify(updatedLists));
    emitLeadsStoreChange();
  }
  return newList;
}

export function getOrCreateLevel1MonitorList(params: {
  monitorId: string;
  postTitle: string;
  keyword: string;
}): LeadListGroup {
  const currentLists = getStoredLeadLists();
  const existing = currentLists.find(
    (l) =>
      l.sourceMonitorId === params.monitorId ||
      l.id === `list-sig-n1-${params.monitorId}` ||
      (params.postTitle && l.name.trim().toLowerCase() === params.postTitle.trim().toLowerCase())
  );
  if (existing) return existing;

  const newList: LeadListGroup = {
    id: `list-sig-n1-${params.monitorId}`,
    name: params.postTitle,
    description: `Lista inteligente de prospectos que comentaron "${params.keyword}" en tu publicación.`,
    signalSource: "Mis Posts (Nivel 1)",
    signalLevel: "level_1",
    leadsCount: 0,
    assignedCampaign: "02. Secuencia: Lead Magnet",
    createdAt: new Date().toISOString(),
    keywords: [params.keyword],
    sourceMonitorId: params.monitorId,
  };

  const updatedLists = [newList, ...currentLists];
  if (typeof window !== "undefined") {
    localStorage.setItem(LISTS_STORAGE_KEY, JSON.stringify(updatedLists));
    emitLeadsStoreChange();
  }
  return newList;
}


export function saveStoredLeads(leads: Lead360Item[]): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(LEADS_STORAGE_KEY, JSON.stringify(leads));
    emitLeadsStoreChange();
  } catch {}
}

export function updateStoredLeadStage(leadId: string, newStage: CrmStage, timelineNote?: string): void {
  const currentLeads = getStoredLeads();
  const updated = currentLeads.map((l) => {
    if (l.id === leadId) {
      const event = {
        id: `tl-${Date.now()}`,
        timestamp: "Ahora mismo",
        title: "Actualización de CRM desde Inbox",
        detail: timelineNote || `Etapa actualizada a: ${newStage}`,
        type: "crm" as const,
      };
      return {
        ...l,
        stage: newStage,
        timeline: [event, ...(l.timeline || [])],
        lastActivityAt: "Ahora mismo",
      };
    }
    return l;
  });
  saveStoredLeads(updated);
}

export function markLeadAsRepliedInCampaign(leadIdOrName: string, replyText: string): void {
  const currentLeads = getStoredLeads();
  const targetLower = leadIdOrName.toLowerCase().trim();
  const updated = currentLeads.map((l) => {
    const isMatch =
      l.id === leadIdOrName ||
      l.fullName.toLowerCase().trim() === targetLower ||
      (l.linkedinUrl && l.linkedinUrl.toLowerCase().includes(targetLower));
    if (isMatch) {
      const event = {
        id: `tl-${Date.now()}`,
        timestamp: "Ahora mismo",
        title: "Respuesta en LinkedIn (Stop on Reply)",
        detail: `Prospecto respondió: "${replyText.slice(0, 100)}...". Secuencia detenida automáticamente y movido a Conversación Activa.`,
        type: "reply" as const,
      };
      return {
        ...l,
        stage: "active_conversation" as CrmStage,
        sequenceStatus: "replied" as SequenceStatus,
        timeline: [event, ...(l.timeline || [])],
        lastActivityAt: "Ahora mismo",
      };
    }
    return l;
  });
  saveStoredLeads(updated);

  // Detener también en el tracker de secuencias de campaña
  if (typeof window !== "undefined") {
    try {
      const rawTracker = localStorage.getItem("inhubflow_campaign_leads_tracker_v2");
      if (rawTracker) {
        const trackerList = JSON.parse(rawTracker);
        if (Array.isArray(trackerList)) {
          const updatedTracker = trackerList.map((item) => {
            const isMatch =
              item.id === leadIdOrName ||
              item.fullName.toLowerCase().trim() === targetLower ||
              (item.linkedinUrl && item.linkedinUrl.toLowerCase().includes(targetLower));
            if (isMatch) {
              return {
                ...item,
                status: "replied",
                lastActionTitle: "Respuesta recibida en LinkedIn (Stop on Reply)",
                lastActionAt: "Ahora mismo",
              };
            }
            return item;
          });
          localStorage.setItem("inhubflow_campaign_leads_tracker_v2", JSON.stringify(updatedTracker));
        }
      }
    } catch {}
  }
}
