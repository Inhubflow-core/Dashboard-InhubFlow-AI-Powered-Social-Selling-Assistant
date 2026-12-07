"use client";

import { useCallback, useEffect, useState } from "react";
import { Activity, Database, Layers, PauseCircle, ShieldCheck } from "lucide-react";

interface HarvestStatusPayload {
  monitoredPostsCount: number;
  totalPotentialLeads: number;
  totalHarvestedFromPosts: number;
  pendingToHarvest: number;
  harvestedToday: number;
  dailyHarvestLimit: number;
  queueReadyCount: number;
  inSequenceCount: number;
  prospectedToday: number;
  dailyProspectLimit: number;
  queuePausedByBuffer: boolean;
}

export default function HarvestQueueBanner() {
  const [status, setStatus] = useState<HarvestStatusPayload | null>(null);

  const loadStatus = useCallback(async () => {
    try {
      const res = await fetch("/api/signals/harvest-status", { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      if (data?.ok && data.status) {
        setStatus(data.status);
      }
    } catch {
      // ignore polling error
    }
  }, []);

  useEffect(() => {
    void loadStatus();
    const onRefresh = () => {
      void loadStatus();
    };
    window.addEventListener("inhubflow:harvest-status-refresh", onRefresh);
    return () => {
      window.removeEventListener("inhubflow:harvest-status-refresh", onRefresh);
    };
  }, [loadStatus]);

  if (!status) return null;

  return (
    <div className="rounded-lg border border-gray-300 bg-white p-4 shadow-theme-xs dark:border-gray-800 dark:bg-gray-900">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ShieldCheck className="size-4 text-emerald-600 dark:text-emerald-400" />
          <h4 className="text-xs font-bold uppercase tracking-wide text-gray-700 dark:text-gray-200">
            Cosecha Progresiva & Cola de Prospección Segura
          </h4>
        </div>
        {status.queuePausedByBuffer ? (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold text-amber-700 dark:border-amber-900/50 dark:bg-amber-950/40 dark:text-amber-300">
            <PauseCircle className="size-3.5" />
            Despensa llena · Pausa inteligente (cero riesgo LinkedIn)
          </span>
        ) : (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-700 dark:border-emerald-900/50 dark:bg-emerald-950/40 dark:text-emerald-300">
            <Activity className="size-3.5" />
            Goteo automático activo
          </span>
        )}
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-lg border border-gray-200 bg-gray-50/70 p-3 dark:border-gray-800 dark:bg-gray-800/40">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium uppercase text-gray-500 dark:text-gray-400">
              Potencial en Posts
            </span>
            <Database className="size-3.5 text-brand-500" />
          </div>
          <p className="mt-1 text-lg font-bold text-gray-900 dark:text-white">
            {status.pendingToHarvest.toLocaleString()} pendientes
          </p>
          <p className="text-[11px] text-gray-500 dark:text-gray-400">
            De {status.totalPotentialLeads.toLocaleString()} en {status.monitoredPostsCount} post(s)
          </p>
        </div>

        <div className="rounded-lg border border-gray-200 bg-gray-50/70 p-3 dark:border-gray-800 dark:bg-gray-800/40">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium uppercase text-gray-500 dark:text-gray-400">
              Cosecha Segura Hoy
            </span>
            <Layers className="size-3.5 text-indigo-500" />
          </div>
          <p className="mt-1 text-lg font-bold text-gray-900 dark:text-white">
            {status.harvestedToday} / {status.dailyHarvestLimit}
          </p>
          <p className="text-[11px] text-gray-500 dark:text-gray-400">
            Presupuesto diario por cuenta
          </p>
        </div>

        <div className="rounded-lg border border-gray-200 bg-gray-50/70 p-3 dark:border-gray-800 dark:bg-gray-800/40">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium uppercase text-gray-500 dark:text-gray-400">
              En Cola (CRM)
            </span>
            <Activity className="size-3.5 text-emerald-500" />
          </div>
          <p className="mt-1 text-lg font-bold text-gray-900 dark:text-white">
            {status.queueReadyCount} listos
          </p>
          <p className="text-[11px] text-gray-500 dark:text-gray-400">
            + {status.inSequenceCount} en secuencia activa
          </p>
        </div>

        <div className="rounded-lg border border-gray-200 bg-gray-50/70 p-3 dark:border-gray-800 dark:bg-gray-800/40">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-medium uppercase text-gray-500 dark:text-gray-400">
              Prospección Hoy
            </span>
            <ShieldCheck className="size-3.5 text-amber-500" />
          </div>
          <p className="mt-1 text-lg font-bold text-gray-900 dark:text-white">
            {status.prospectedToday} / {status.dailyProspectLimit}
          </p>
          <p className="text-[11px] text-gray-500 dark:text-gray-400">
            Tope humano diario (20/slot)
          </p>
        </div>
      </div>
    </div>
  );
}
