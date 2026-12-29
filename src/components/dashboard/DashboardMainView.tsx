"use client";

import { useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import PageBreadcrumb from "@/components/common/PageBreadCrumb";
import { useAuth } from "@/context/AuthContext";
import { useDashboardAnalytics } from "@/lib/dashboard/store";
import OnboardingChecklistCard from "./OnboardingChecklistCard";
import DashboardMetricsCards from "./DashboardMetricsCards";
import DailyGrowthPlannerCard from "./DailyGrowthPlannerCard";
import SocialEvolutionChart from "./SocialEvolutionChart";
import MonthlyProspectingTarget from "./MonthlyProspectingTarget";
import PipelineFunnelChart from "./PipelineFunnelChart";
import SignalDistributionChart from "./SignalDistributionChart";
import ProspectsDemographicCard from "./ProspectsDemographicCard";
import RecentActivityPanel from "./RecentActivityPanel";

export default function DashboardMainView() {
  const t = useTranslations("dashboard");
  const { currentUser } = useAuth();
  const analytics = useDashboardAnalytics();

  return (
    <div className="w-full space-y-6">
      {/* Encabezado con estado en vivo */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <PageBreadcrumb pageTitle={t("pageTitle")} />
          <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
            {t("subtitle")}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {analytics.overview.connectedAccounts > 0 ? (
            <>
              <span className="flex h-2.5 w-2.5 rounded-full bg-emerald-500 ring-4 ring-emerald-100 dark:ring-emerald-950/60"></span>
              <span className="text-xs font-semibold text-gray-700 dark:text-gray-300">
                {t("headerStatus.synced", { count: analytics.overview.connectedAccounts })}
              </span>
            </>
          ) : (
            <Link
              href="/linkedin-accounts"
              className="inline-flex items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-xs font-semibold text-amber-700 transition hover:bg-amber-500/20 dark:text-amber-300"
            >
              <span className="flex h-2 w-2 rounded-full bg-amber-500"></span>
              <span>{t("headerStatus.connect")}</span>
            </Link>
          )}
        </div>
      </div>

      {/* 0. Onboarding Guiado (First-Run Checklist) */}
      <OnboardingChecklistCard
        connectedAccounts={analytics.overview.connectedAccounts}
        signalsCount={analytics.signalDistribution.total}
        totalLeads={analytics.overview.totalLeads}
        queuedPosts={analytics.overview.queuedPosts}
        userId={currentUser?.id}
      />

      {/* 1. Métricas Principales de Alto Impacto */}
      <DashboardMetricsCards overview={analytics.overview} />

      {/* 1b. Plan Diario de Social Selling con Racha (Growth Planner) */}
      <DailyGrowthPlannerCard
        queuedPosts={analytics.overview.queuedPosts}
        signalsCount={analytics.signalDistribution.total}
      />

      {/* 2. Fila Principal: Evolución (67% / 8 cols) + Meta de Prospección (33% / 4 cols) */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="lg:col-span-8">
          <SocialEvolutionChart
            monthlyData={analytics.evolutionMonthly}
            weeklyData={analytics.evolutionWeekly}
          />
        </div>
        <div className="lg:col-span-4 flex flex-col">
          <MonthlyProspectingTarget
            scheduledMeetings={analytics.overview.scheduledMeetings}
            targetMeetings={25}
          />
        </div>
      </div>

      {/* 3. Fila Intermedia Equitativa (33% - 33% - 33%): Señales + Demografía + Embudo */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <SignalDistributionChart distribution={analytics.signalDistribution} />
        <ProspectsDemographicCard demographics={analytics.demographics} />
        <PipelineFunnelChart stages={analytics.funnelStages} />
      </div>

      {/* 4. Panel de Actividad Reciente en Vivo (Asistente IA + Plataforma) */}
      <RecentActivityPanel />
    </div>
  );
}
