"use client";
import { useTranslations } from "next-intl";

import React, { useCallback, useEffect, useState } from "react";
import PageBreadcrumb from "@/components/common/PageBreadCrumb";
import { CheckCircle2, AlertTriangle, RefreshCw } from "lucide-react";

interface LiveServiceStatus {
  name: string;
  category: string;
  status: "operational" | "degraded";
  latency: string;
  detail: string;
}

interface StatusPayload {
  ok: boolean;
  overallStatus: "operational" | "partial";
  checkedAt: string;
  checkDurationMs: number;
  uptimeSeconds: number;
  dbLatencyMs: number;
  services: LiveServiceStatus[];
}

function formatUptime(seconds: number): string {
  const hrs = Math.floor(seconds / 3600);
  const mins = Math.floor((seconds % 3600) / 60);
  if (hrs > 0) return `${hrs}h ${mins}m`;
  return `${mins}m ${seconds % 60}s`;
}

export default function SystemStatusPage() {
  const t = useTranslations("support");
  const [statusData, setStatusData] = useState<StatusPayload | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(true);

  const fetchStatus = useCallback(async () => {
    setIsRefreshing(true);
    try {
      const res = await fetch("/api/support/status", { cache: "no-store" });
      const data = (await res.json()) as StatusPayload;
      if (res.ok && data.ok) {
        setStatusData(data);
      }
    } catch {
      // ignore transient error
    } finally {
      setIsRefreshing(false);
    }
  }, []);

  useEffect(() => {
    fetchStatus();
  }, [fetchStatus]);

  const isHealthy = statusData?.overallStatus === "operational";

  return (
    <div className="w-full space-y-6">
      <PageBreadcrumb pageTitle={t("statusTitle")} />

      {/* Banner Principal de Salud */}
      <div
        className={`flex flex-col gap-4 rounded-lg border p-6 sm:flex-row sm:items-center sm:justify-between ${
          isHealthy || !statusData
            ? "border-emerald-500/20 bg-emerald-500/10"
            : "border-amber-500/30 bg-amber-500/10"
        }`}
      >
        <div className="flex items-center gap-3.5">
          <div
            className={`flex size-12 shrink-0 items-center justify-center rounded-lg text-white shadow-xs ${
              isHealthy || !statusData ? "bg-emerald-500" : "bg-amber-500"
            }`}
          >
            {isHealthy || !statusData ? (
              <CheckCircle2 className="size-6" />
            ) : (
              <AlertTriangle className="size-6" />
            )}
          </div>
          <div>
            <h2 className="text-base font-medium text-gray-800 dark:text-white/90">
              {!statusData
                ? "Verificando componentes del sistema..."
                : isHealthy
                  ? "Todos los Sistemas Operando con Normalidad"
                  : "Algunos servicios requieren configuración o revisión"}
            </h2>
            <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
              Diagnóstico en tiempo real del servidor, base de datos SQLite e integraciones externas.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={fetchStatus}
          disabled={isRefreshing}
          className="inline-flex items-center gap-2 rounded-lg border border-gray-300 bg-white px-3.5 py-2 text-xs font-semibold text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-900 dark:text-gray-200 disabled:opacity-50"
        >
          <RefreshCw className={`size-3.5 ${isRefreshing ? "animate-spin" : ""}`} />
          <span>{isRefreshing ? "Comprobando..." : "Actualizar"}</span>
        </button>
      </div>

      {/* Métricas Reales */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="rounded-lg border border-gray-300 bg-white p-5 shadow-theme-xs dark:border-gray-800 dark:bg-gray-900">
          <span className="text-xs leading-5 font-normal tracking-normal text-gray-400 uppercase">
            Tiempo Activo del Proceso
          </span>
          <div className="mt-2 text-2xl font-bold text-emerald-600">
            {statusData ? formatUptime(statusData.uptimeSeconds) : "—"}
          </div>
          <p className="mt-1 text-xs text-gray-500">Servidor Node.js en ejecución continua.</p>
        </div>

        <div className="rounded-lg border border-gray-300 bg-white p-5 shadow-theme-xs dark:border-gray-800 dark:bg-gray-900">
          <span className="text-xs leading-5 font-normal tracking-normal text-gray-400 uppercase">
            Latencia SQLite en Vivo
          </span>
          <div className="mt-2 text-2xl font-bold text-[#0099ff]">
            {statusData ? `${statusData.dbLatencyMs} ms` : "—"}
          </div>
          <p className="mt-1 text-xs text-gray-500">Consulta directa al motor local persistente.</p>
        </div>

        <div className="rounded-lg border border-gray-300 bg-white p-5 shadow-theme-xs dark:border-gray-800 dark:bg-gray-900">
          <span className="text-xs leading-5 font-normal tracking-normal text-gray-400 uppercase">
            Última Comprobación
          </span>
          <div className="mt-2 text-2xl font-bold text-gray-900 dark:text-white">
            {statusData
              ? new Date(statusData.checkedAt).toLocaleTimeString([], {
                  hour: "2-digit",
                  minute: "2-digit",
                  second: "2-digit",
                })
              : "—"}
          </div>
          <p className="mt-1 text-xs text-gray-500">
            Tiempo total del chequeo: {statusData ? `${statusData.checkDurationMs} ms` : "—"}
          </p>
        </div>
      </div>

      {/* Listado de Servicios */}
      <div className="overflow-x-auto rounded-lg border border-gray-300 bg-white shadow-theme-xs dark:border-gray-800 dark:bg-gray-900">
        <div className="border-b border-gray-300 p-5 dark:border-gray-800">
          <h3 className="text-base font-medium text-gray-800 dark:text-white/90">
            Componentes del Ecosistema InhubFlow
          </h3>
        </div>

        <table className="w-full text-left text-xs">
          <thead className="border-b border-gray-300 bg-gray-50/75 text-xs leading-5 font-normal tracking-normal text-gray-400 uppercase [&_th]:font-normal dark:border-gray-800 dark:bg-gray-800/50">
            <tr>
              <th className="px-5 py-3">Servicio</th>
              <th className="px-5 py-3">Área</th>
              <th className="px-5 py-3">Detalle</th>
              <th className="px-5 py-3">Indicador</th>
              <th className="px-5 py-3">Estado</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-300 dark:divide-gray-800">
            {(statusData?.services || []).map((srv, idx) => (
              <tr key={idx} className="hover:bg-gray-50/50 dark:hover:bg-gray-850">
                <td className="px-5 py-4 font-semibold text-gray-900 dark:text-white">
                  {srv.name}
                </td>
                <td className="px-5 py-4 text-gray-500">{srv.category}</td>
                <td className="px-5 py-4 text-gray-600 dark:text-gray-300">{srv.detail}</td>
                <td className="px-5 py-4 font-mono text-gray-500">{srv.latency}</td>
                <td className="px-5 py-4">
                  {srv.status === "operational" ? (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/10 px-2.5 py-0.5 text-xs font-semibold text-emerald-600">
                      <span className="size-1.5 rounded-full bg-emerald-500" />
                      OPERATIVO
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-500/10 px-2.5 py-0.5 text-xs font-semibold text-amber-600">
                      <span className="size-1.5 rounded-full bg-amber-500" />
                      PENDIENTE
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
