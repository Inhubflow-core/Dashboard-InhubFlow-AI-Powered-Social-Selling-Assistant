"use client";
import { useTranslations } from "next-intl";

import React, { useEffect, useState } from "react";
import PageBreadcrumb from "@/components/common/PageBreadCrumb";
import {
  Check,
  Zap,
  Building,
  User,
  ShieldCheck,
  Layers,
  ArrowRight,
  Shield,
  Clock,
  Sparkles,
  HelpCircle,
  CreditCard,
  ExternalLink,
  Receipt,
  AlertTriangle,
} from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { OFFICIAL_PLANS_LIST, getPlanConfig } from "@/lib/saas/plans";
import type { PlanTier } from "@/lib/saas/types";
import SlotsCapacityCard from "@/components/saas/SlotsCapacityCard";

interface BillingPortalInfo {
  planTier: PlanTier;
  slotsLimit: number;
  subscriptionStatus: string;
  billingPeriod: string;
  isCourtesy?: boolean;
  nextBillingDate: string | null;
  paymentMethodLabel: string | null;
  lemonSubscriptionId: string | null;
  lemonCustomerId: string | null;
  hasLiveSubscription: boolean;
  cancelled: boolean;
  endsAt: string | null;
  customerPortalUrl: string;
  updatePaymentUrl: string;
  portalMode: "signed_portal" | "store_portal";
}

export default function PlansPricingPage() {
  const t = useTranslations("plans");
  const { currentUser, updateUserPlan, capacity, isSuperAdmin } = useAuth();
  const [billingCycle, setBillingCycle] = useState<"monthly" | "annual">("annual");
  const [notice, setNotice] = useState<string | null>(null);
  const [billingInfo, setBillingInfo] = useState<BillingPortalInfo | null>(null);
  const [loadingBilling, setLoadingBilling] = useState(false);

  useEffect(() => {
    if (currentUser.role === "member") return;
    let cancelled = false;
    setLoadingBilling(true);
    fetch("/api/saas/billing-portal", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled && data?.ok && data.billing) {
          setBillingInfo(data.billing);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingBilling(false);
      });
    return () => {
      cancelled = true;
    };
  }, [currentUser.id, currentUser.role]);

  const openBillingPortal = (url: string, actionLabel?: string) => {
    window.open(url, "_blank", "noopener,noreferrer");
    if (actionLabel) {
      setNotice(actionLabel);
      setTimeout(() => setNotice(null), 5000);
    }
  };

  const handleSelectPlan = async (tier: PlanTier) => {
    const planCfg = getPlanConfig(tier);

    // Si es un cliente normal y el plan tiene URL de Lemon Squeezy, abrir el checkout oficial
    if (!isSuperAdmin && planCfg.lemonCheckoutUrl) {
      try {
        const checkoutUrl = new URL(planCfg.lemonCheckoutUrl);
        if (currentUser.email) {
          checkoutUrl.searchParams.set("checkout[email]", currentUser.email.trim().toLowerCase());
          checkoutUrl.searchParams.set("checkout[custom][admin_email]", currentUser.email.trim().toLowerCase());
        }
        if (currentUser.companyName || currentUser.name) {
          const company = (currentUser.companyName || currentUser.name).trim();
          checkoutUrl.searchParams.set("checkout[name]", company);
          checkoutUrl.searchParams.set("checkout[custom][company_name]", company);
        }
        checkoutUrl.searchParams.set("checkout[custom][plan_id]", tier);
        checkoutUrl.searchParams.set("checkout[custom][billing_period]", billingCycle === "annual" ? "yearly" : "monthly");
        window.open(checkoutUrl.toString(), "_blank", "noopener,noreferrer");
        setNotice(t("openingCheckout", { name: planCfg.name }));
        setTimeout(() => setNotice(null), 4000);
        return;
      } catch {}
    }

    // SuperAdmin: actualización directa para administración o pruebas
    if (!isSuperAdmin) return;
    updateUserPlan(tier);
    try {
      await fetch("/api/saas/subscribers", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: currentUser.id,
          planTier: tier,
          slotsLimit: planCfg.slots,
        }),
      });
    } catch {}
    setNotice(t("planUpdatedNotice", { plan: tier.toUpperCase() }));
    setTimeout(() => setNotice(null), 3500);
  };

  if (currentUser.role === "member") {
    return (
      <div className="w-full space-y-6">
        <PageBreadcrumb pageTitle="Planes & Suscripcion" />
        <div className="rounded-lg border border-gray-300 bg-white p-8 text-center dark:border-gray-800 dark:bg-white/[0.03]">
          <div className="mx-auto mb-4 flex size-14 items-center justify-center rounded-lg bg-[#0099ff]/10 text-[#0099ff]">
            <ShieldCheck className="size-7" />
          </div>
          <h2 className="text-xl font-bold text-gray-900 dark:text-white">
            Gestion de Planes & Facturacion
          </h2>
          <p className="mx-auto mt-2 max-w-lg text-sm text-gray-500 dark:text-gray-400">
            Tu cuenta forma parte del espacio de trabajo gestionado por tu Administrador. Los planes, cupos multislot y la facturacion son administrados directamente por el propietario de la organizacion.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full space-y-6">
      <PageBreadcrumb pageTitle="Planes & Suscripcion" />

      {/* Capacidad Actual de Slots */}
      <SlotsCapacityCard />

      {/* Panel de Gestión de Suscripción, Facturas, Método de Pago y Cancelación */}
      {(() => {
        const portalUrl =
          billingInfo?.customerPortalUrl || "https://inhubflow.lemonsqueezy.com/billing";
        const updatePayUrl = billingInfo?.updatePaymentUrl || portalUrl;
        const effectiveStatus = billingInfo?.subscriptionStatus || currentUser.subscriptionStatus;
        const effectivePeriod = billingInfo?.billingPeriod || currentUser.billingPeriod || "monthly";
        const isCourtesy = Boolean(
          billingInfo?.isCourtesy ||
            currentUser.billingPeriod === "courtesy" ||
            (!isSuperAdmin &&
              currentUser.role === "client_admin" &&
              !billingInfo?.hasLiveSubscription &&
              !currentUser.lemonSubscriptionId)
        );
        const effectivePlan = getPlanConfig(billingInfo?.planTier || currentUser.planTier);
        const rawNextDate = billingInfo?.nextBillingDate || currentUser.nextBillingDate || null;
        const formattedNextDate = rawNextDate
          ? new Date(rawNextDate).toLocaleDateString("es-ES", {
              day: "2-digit",
              month: "short",
              year: "numeric",
            })
          : null;
        const statusBadge =
          effectiveStatus === "canceled" || billingInfo?.cancelled
            ? { label: "Cancelada", cls: "bg-rose-50 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300" }
            : effectiveStatus === "past_due"
            ? { label: "Pago pendiente", cls: "bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300" }
            : effectiveStatus === "trialing"
            ? { label: "En prueba", cls: "bg-blue-50 text-blue-700 dark:bg-blue-950/50 dark:text-blue-300" }
            : effectiveStatus === "paused"
            ? { label: "Pausada", cls: "bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300" }
            : { label: "Activa", cls: "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300" };

        return (
          <div className="rounded-lg border border-gray-300 bg-white p-5 shadow-theme-xs dark:border-gray-800 dark:bg-gray-900">
            <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
              <div className="space-y-2">
                <div className="flex flex-wrap items-center gap-2.5">
                  <div className="flex size-9 items-center justify-center rounded-lg bg-[#0099ff]/10 text-[#0099ff]">
                    <Receipt className="size-4.5" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="text-base font-semibold text-gray-900 dark:text-white">
                        Mi Suscripción y Facturación
                      </h3>
                      <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${statusBadge.cls}`}>
                        {statusBadge.label}
                      </span>
                      {isCourtesy && (
                        <span className="rounded-full bg-purple-50 px-2.5 py-0.5 text-xs font-semibold text-purple-700 dark:bg-purple-950/50 dark:text-purple-300">
                          Cortesía / Partner
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-gray-500 dark:text-gray-400">
                      {isCourtesy
                        ? "Tu cuenta cuenta con acceso de cortesía / partner administrado directamente por InhubFlow (sin cobro recurrente)."
                        : "Consulta tus pagos, descarga facturas, actualiza tu tarjeta o cancela tu suscripción cuando lo necesites."}
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3 pt-2 sm:grid-cols-4">
                  <div className="rounded-lg border border-gray-200 bg-gray-50/70 px-3 py-2 dark:border-gray-800 dark:bg-gray-800/40">
                    <span className="block text-[11px] uppercase text-gray-400">Plan actual</span>
                    <span className="text-xs font-semibold text-gray-900 dark:text-white">
                      {effectivePlan.name} ({effectivePlan.slots}{" "}
                      {effectivePlan.slots === 1 ? "Slot" : "Slots"})
                    </span>
                  </div>
                  <div className="rounded-lg border border-gray-200 bg-gray-50/70 px-3 py-2 dark:border-gray-800 dark:bg-gray-800/40">
                    <span className="block text-[11px] uppercase text-gray-400">Ciclo</span>
                    <span className="text-xs font-semibold text-gray-900 dark:text-white">
                      {isCourtesy
                        ? "Cortesía / Partner"
                        : effectivePeriod === "yearly" || effectivePeriod === "annual"
                        ? "Facturación Anual"
                        : "Facturación Mensual"}
                    </span>
                  </div>
                  <div className="rounded-lg border border-gray-200 bg-gray-50/70 px-3 py-2 dark:border-gray-800 dark:bg-gray-800/40">
                    <span className="block text-[11px] uppercase text-gray-400">
                      {isCourtesy
                        ? "Vigencia"
                        : effectiveStatus === "canceled"
                        ? "Vence"
                        : "Próximo cobro"}
                    </span>
                    <span className="text-xs font-semibold text-gray-900 dark:text-white">
                      {loadingBilling
                        ? "Consultando..."
                        : formattedNextDate || (isCourtesy ? "Sin vencimiento" : "Ver en portal")}
                    </span>
                  </div>
                  <div className="rounded-lg border border-gray-200 bg-gray-50/70 px-3 py-2 dark:border-gray-800 dark:bg-gray-800/40">
                    <span className="block text-[11px] uppercase text-gray-400">
                      {isCourtesy ? "Facturación" : "Método de pago"}
                    </span>
                    <span className="text-xs font-semibold text-gray-900 dark:text-white">
                      {isCourtesy
                        ? "Sin cobro mensual"
                        : billingInfo?.paymentMethodLabel ||
                          currentUser.paymentMethodLabel ||
                          "Gestionar en portal"}
                    </span>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 lg:justify-end">
                {isCourtesy ? (
                  <span className="inline-flex items-center gap-2 rounded-lg border border-purple-200 bg-purple-50 px-4 py-2.5 text-xs font-semibold text-purple-700 dark:border-purple-900/50 dark:bg-purple-950/30 dark:text-purple-300">
                    <ShieldCheck className="size-4" />
                    <span>Administrado por InhubFlow · Sin cobro</span>
                  </span>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() =>
                        openBillingPortal(
                          portalUrl,
                          "Abriendo el Portal de Facturación oficial de Lemon Squeezy..."
                        )
                      }
                      className="inline-flex items-center gap-2 rounded-lg bg-[#0099ff] px-4 py-2.5 text-xs font-semibold text-white shadow-sm hover:bg-[#0088e6] transition"
                    >
                      <Receipt className="size-3.5" />
                      <span>Administrar suscripción y facturas</span>
                      <ExternalLink className="size-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        openBillingPortal(
                          updatePayUrl,
                          "Abriendo actualización segura de tarjeta en Lemon Squeezy..."
                        )
                      }
                      className="inline-flex items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3.5 py-2.5 text-xs font-semibold text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-200 dark:hover:bg-gray-700 transition"
                    >
                      <CreditCard className="size-3.5" />
                      <span>Cambiar método de pago</span>
                    </button>
                    {effectiveStatus !== "canceled" && !billingInfo?.cancelled && (
                      <button
                        type="button"
                        onClick={() =>
                          openBillingPortal(
                            portalUrl,
                            "Abriendo portal seguro: ahí podrás confirmar la cancelación y descargar tus últimos recibos."
                          )
                        }
                        className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50/70 px-3.5 py-2.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 dark:border-rose-900/50 dark:bg-rose-950/30 dark:text-rose-300 transition"
                      >
                        <AlertTriangle className="size-3.5" />
                        <span>Cancelar suscripción</span>
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {/* Notificación temporal */}
      {notice && (
        <div className="flex items-center gap-2 rounded-lg border border-emerald-500/20 bg-emerald-500/10 p-3.5 text-sm font-medium text-emerald-600 dark:text-emerald-400">
          <Check className="size-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {/* Encabezado y Selector de Ciclo de Facturación */}
      <div className="text-center">
        <div className="inline-flex items-center gap-1.5 rounded-full border border-[#0099ff]/30 bg-[#0099ff]/10 px-3.5 py-1 text-xs font-semibold text-[#0099ff]">
          <Layers className="size-3.5" />
          <span>InhubFlow | Social Selling Suite</span>
        </div>
        <h2 className="mt-3 text-2xl font-bold text-gray-900 dark:text-white md:text-3xl">
          {t("choosePlanTitle")}
        </h2>
        <p className="mx-auto mt-2 max-w-2xl text-xs text-gray-500 dark:text-gray-400 sm:text-sm">
          {t("choosePlanDesc")}
        </p>

        {/* Toggle Facturación */}
        <div className="mt-5 inline-flex items-center rounded-lg border border-gray-300 bg-gray-100 p-1 dark:border-gray-800 dark:bg-gray-800/60">
          <button
            onClick={() => setBillingCycle("monthly")}
            className={`rounded-lg px-4 py-1.5 text-xs font-medium transition-colors ${
              billingCycle === "monthly"
                ? "bg-white text-gray-900 shadow-xs dark:bg-gray-900 dark:text-white"
                : "text-gray-500 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white"
            }`}
          >
            Facturacion Mensual
          </button>
          <button
            onClick={() => setBillingCycle("annual")}
            className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-1.5 text-xs font-medium transition-colors ${
              billingCycle === "annual"
                ? "bg-[#0099ff] text-white shadow-xs"
                : "text-gray-500 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white"
            }`}
          >
            <span>{t("annualBilling")}</span>
            <span className="rounded-lg bg-white/20 px-1 py-0.5 text-xs font-bold text-white">
              {t("save20")}
            </span>
          </button>
        </div>
      </div>

      {/* Grid de los 3 Planes */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        {OFFICIAL_PLANS_LIST.map((plan) => {
          const isCurrent = currentUser.planTier === plan.id;
          const price = billingCycle === "annual" ? plan.annualPrice : plan.monthlyPrice;

          return (
            <div
              key={plan.id}
              className={`relative flex flex-col rounded-lg border p-6 transition-all ${
                plan.popular
                  ? "border-[#0099ff] bg-gradient-to-b from-[#0099ff]/5 to-transparent shadow-lg dark:from-[#0099ff]/10"
                  : "border-gray-300 bg-white hover:border-gray-300 dark:border-gray-800 dark:bg-gray-800/40"
              }`}
            >
              {plan.popular && (
                <div className="absolute -top-3 left-1/2 -translate-x-1/2 rounded-full bg-[#0099ff] px-3.5 py-0.5 text-xs font-bold text-white uppercase tracking-wider">
                  Recomendado
                </div>
              )}

              <div className="mb-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs leading-5 font-normal tracking-normal text-gray-400 uppercase">
                    {plan.name}
                  </span>
                  {plan.id === "starter" && <User className="size-4 text-gray-400" />}
                  {plan.id === "growth" && <Zap className="size-4 text-[#0099ff]" />}
                  {plan.id === "business" && <Building className="size-4 text-[#0099ff]" />}
                </div>

                {/* Destacado de Slots */}
                <div className="mt-3 rounded-lg border border-gray-300 bg-gray-50 p-4 text-center dark:border-gray-800 dark:bg-gray-900/60">
                  <div className="text-3xl font-extrabold text-[#0099ff]">
                    {plan.slots} {plan.slots === 1 ? "Cuenta" : "Cuentas"}
                  </div>
                  <div className="mt-0.5 text-xs font-medium text-gray-500 dark:text-gray-400">
                    {plan.slots === 1
                      ? "1 Slot · Solo Administrador (Monousuario)"
                      : plan.slots === 5
                      ? "5 Slots · 1 Admin + hasta 4 miembros Team"
                      : "10 Slots · 1 Admin + hasta 9 miembros Team"}
                  </div>
                </div>

                <p className="mt-3 text-xs text-gray-500 dark:text-gray-400 min-h-[36px]">
                  {plan.tagline}
                </p>

                <div className="mt-4 flex items-baseline gap-1">
                  <span className="text-4xl font-extrabold text-gray-900 dark:text-white">
                    ${price}
                  </span>
                  <span className="text-xs text-gray-500 dark:text-gray-400">
                    / mes
                  </span>
                </div>
                {billingCycle === "annual" && (
                  <div className="mt-1 text-xs text-emerald-600 dark:text-emerald-400">
                    Facturado anualmente (${price * 12}/ano)
                  </div>
                )}
              </div>

              {/* Lista de Características */}
              <div className="mb-6 flex-1 space-y-3 border-t border-gray-300 pt-5 dark:border-gray-800">
                <div className="text-xs leading-5 font-normal tracking-normal text-gray-400 uppercase">
                  Incluye:
                </div>
                {plan.features.map((feat, idx) => (
                  <div key={idx} className="flex items-start gap-2.5 text-xs">
                    <div
                      className={`mt-0.5 rounded-full p-0.5 ${
                        feat.included
                          ? feat.highlight
                            ? "bg-[#0099ff] text-white"
                            : "bg-[#0099ff]/10 text-[#0099ff]"
                          : "bg-gray-100 text-gray-400 dark:bg-gray-800"
                      }`}
                    >
                      <Check className="size-3" />
                    </div>
                    <span
                      className={`${
                        feat.included
                          ? feat.highlight
                            ? "font-semibold text-gray-900 dark:text-white"
                            : "text-gray-600 dark:text-gray-300"
                          : "text-gray-400 line-through dark:text-gray-600"
                      }`}
                    >
                      {feat.key ? t(feat.key) : feat.text}
                    </span>
                  </div>
                ))}
              </div>

              {/* Botón de Acción */}
              <button
                disabled={isCurrent}
                onClick={() => handleSelectPlan(plan.id)}
                className={`flex w-full items-center justify-center gap-2 rounded-lg py-2.5 text-xs font-semibold transition-all ${
                  isCurrent
                    ? "cursor-default border border-gray-200 bg-gray-100 text-gray-500 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-400"
                    : plan.popular
                    ? "bg-[#0099ff] text-white shadow-md shadow-[#0099ff]/20 hover:bg-[#0088e6]"
                    : "border border-gray-200 bg-white text-gray-800 hover:border-[#0099ff] hover:text-[#0099ff] dark:border-gray-700 dark:bg-gray-800 dark:text-gray-200"
                }`}
              >
                {isCurrent ? (
                  t("yourCurrentPlan")
                ) : (
                  <>
                    <span>{t("switchTo", { name: plan.name })}</span>
                    <ArrowRight className="size-3.5" />
                  </>
                )}
              </button>
            </div>
          );
        })}
      </div>

      {/* Preguntas Frecuentes / Detalles de Slots */}
      <div className="rounded-lg border border-gray-300 bg-white p-6 shadow-theme-xs dark:border-gray-800 dark:bg-gray-900">
        <h3 className="text-base font-medium text-gray-800 dark:text-white/90">
          {t("faqTitle")}
        </h3>

        <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="rounded-lg border border-gray-300 bg-gray-50 p-4 dark:border-gray-800 dark:bg-gray-800/40">
            <h4 className="text-base font-medium text-gray-800 dark:text-white/90">
              {t("faq1Q")}
            </h4>
            <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
              {t("faq1A")}
            </p>
          </div>

          <div className="rounded-lg border border-gray-300 bg-gray-50 p-4 dark:border-gray-800 dark:bg-gray-800/40">
            <h4 className="text-base font-medium text-gray-800 dark:text-white/90">
              {t("faq2Q")}
            </h4>
            <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
              {t("faq2A")}
            </p>
          </div>

          <div className="rounded-lg border border-gray-300 bg-gray-50 p-4 dark:border-gray-800 dark:bg-gray-800/40">
            <h4 className="text-base font-medium text-gray-800 dark:text-white/90">
              {t("faq3Q")}
            </h4>
            <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
              {t("faq3A")}
            </p>
          </div>

          <div className="rounded-lg border border-gray-300 bg-gray-50 p-4 dark:border-gray-800 dark:bg-gray-800/40">
            <h4 className="text-base font-medium text-gray-800 dark:text-white/90">
              {t("faq4Q")}
            </h4>
            <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
              {t("faq4A")}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
