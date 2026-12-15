"use client";
import { useLocale, useTranslations } from "next-intl";

import React, { useEffect, useState } from "react";
import PageBreadcrumb from "@/components/common/PageBreadCrumb";
import {
  Check,
  ShieldCheck,
  Layers,
  ArrowUpRight,
  CreditCard,
  ExternalLink,
  Receipt,
  AlertTriangle,
  Download,
  FileText,
  Save,
  X,
} from "lucide-react";
import { Link } from "@/i18n/navigation";
import { useAuth } from "@/context/AuthContext";
import { OFFICIAL_PLANS_LIST, getPlanConfig } from "@/lib/saas/plans";
import type { PlanTier } from "@/lib/saas/types";
import SlotsCapacityCard from "@/components/saas/SlotsCapacityCard";

interface InvoiceItem {
  id: string;
  provider: string;
  amountCents: number;
  currency: string;
  status: string;
  description: string;
  invoicePdfUrl?: string | null;
  hostedInvoiceUrl?: string | null;
  paidAt?: string | null;
  createdAt: string;
}

interface BillingPortalInfo {
  planTier: PlanTier;
  slotsLimit: number;
  subscriptionStatus: string;
  billingPeriod: string;
  isCourtesy?: boolean;
  paymentProviderConfigured?: boolean;
  nextBillingDate: string | null;
  paymentMethodLabel: string | null;
  lemonSubscriptionId: string | null;
  lemonCustomerId: string | null;
  hasLiveSubscription: boolean;
  cancelled: boolean;
  endsAt: string | null;
  customerPortalUrl: string | null;
  updatePaymentUrl: string | null;
  portalMode: "signed_portal" | "store_portal" | "unconfigured";
}

const LANDING_PLANS_COPY = {
  es: {
    monthly: "Mensual",
    annual: "Anual",
    discountBadge: "-20% Descuento",
    perMonth: "/ mes",
    annualBilled: (total: number) => `Facturado anualmente ($${total}/año)`,
    popularBadge: "Opción Recomendada",
    starter: {
      name: "Plan Starter",
      badge: "1 Cuenta",
      desc: "Ideal para fundadores y profesionales que gestionan su propia marca personal.",
      slotBold: "1 Cuenta de LinkedIn Conectada",
      slotDetail: "(1 Slot Dedicado)",
      prospectsBold: "Hasta 20 prospecciones / día*",
      prospectsDetail: "(400 al mes • Lun a Vie)",
    },
    growth: {
      name: "Plan Growth",
      badge: "5 Cuentas",
      desc: "Para agencias, directores de venta y equipos comerciales en crecimiento.",
      slotBold: "5 Cuentas de LinkedIn Conectadas",
      slotDetail: "(1 Admin + 4 Team)",
      prospectsBold: "Hasta 100 prospecciones / día*",
      prospectsDetail: "(2.000 al mes • Lun a Vie)",
    },
    business: {
      name: "Plan Business",
      badge: "10 Cuentas",
      desc: "Para organizaciones comerciales consolidadas con alto volumen de prospección.",
      slotBold: "10 Cuentas de LinkedIn Conectadas",
      slotDetail: "(1 Admin + 9 Team)",
      prospectsBold: "Hasta 200 prospecciones / día*",
      prospectsDetail: "(4.000 al mes • Lun a Vie)",
    },
    commonFeatures: [
      { bold: "Posts Virales Ilimitados:", text: "crea contenido para 1 mes en minutos (texto, imagen y carruseles PDF)" },
      { bold: "Monitores de Señales de Intención Ilimitados", text: "en tiempo real (Nivel 1, 2 y 3)" },
      { bold: "Secuencias y Campañas de Prospección", text: "con delays inteligentes" },
      { bold: "Asistente SDR asistido por IA Ilimitado", text: "(Horario laboral · Respuestas y Calificación)" },
      { bold: "Smart Inbox Unificado, Pipeline CRM de 8 Etapas", text: "y Exportación CSV" },
      { bold: "Protección Anti-bloqueos", text: "con ritmos humanizados" },
    ],
  },
  en: {
    monthly: "Monthly",
    annual: "Annual",
    discountBadge: "-20% Off",
    perMonth: "/ month",
    annualBilled: (total: number) => `Billed annually ($${total}/year)`,
    popularBadge: "Recommended",
    starter: {
      name: "Starter Plan",
      badge: "1 Account",
      desc: "Ideal for founders and professionals building their own personal brand.",
      slotBold: "1 Connected LinkedIn Account",
      slotDetail: "(1 Dedicated Slot)",
      prospectsBold: "Up to 20 prospects / day*",
      prospectsDetail: "(400/month • Mon–Fri)",
    },
    growth: {
      name: "Growth Plan",
      badge: "5 Accounts",
      desc: "For agencies, sales leaders, and growing B2B revenue teams.",
      slotBold: "5 Connected LinkedIn Accounts",
      slotDetail: "(1 Admin + 4 Team)",
      prospectsBold: "Up to 100 prospects / day*",
      prospectsDetail: "(2,000/month • Mon–Fri)",
    },
    business: {
      name: "Business Plan",
      badge: "10 Accounts",
      desc: "For established sales organizations running high-volume outreach.",
      slotBold: "10 Connected LinkedIn Accounts",
      slotDetail: "(1 Admin + 9 Team)",
      prospectsBold: "Up to 200 prospects / day*",
      prospectsDetail: "(4,000/month • Mon–Fri)",
    },
    commonFeatures: [
      { bold: "Unlimited Viral Posts:", text: "build 1 month of content in minutes (text, images & PDF carousels)" },
      { bold: "Unlimited Intent Signal Monitors", text: "in real time (Levels 1, 2 & 3)" },
      { bold: "Prospecting Sequences & Campaigns", text: "with smart delays" },
      { bold: "Unlimited AI-Assisted SDR Assistant", text: "(Business hours · Replies & Qualification)" },
      { bold: "Unified Smart Inbox, 8-Stage CRM Pipeline", text: "& CSV Export" },
      { bold: "Anti-Ban Protection", text: "with humanized pacing" },
    ],
  },
  "pt-BR": {
    monthly: "Mensal",
    annual: "Anual",
    discountBadge: "-20% Desconto",
    perMonth: "/ mês",
    annualBilled: (total: number) => `Faturado anualmente ($${total}/ano)`,
    popularBadge: "Opção Recomendada",
    starter: {
      name: "Plano Starter",
      badge: "1 Conta",
      desc: "Ideal para fundadores e profissionais que gerenciam sua própria marca pessoal.",
      slotBold: "1 Conta do LinkedIn Conectada",
      slotDetail: "(1 Slot Dedicado)",
      prospectsBold: "Até 20 prospecções / dia*",
      prospectsDetail: "(400 por mês • Seg a Sex)",
    },
    growth: {
      name: "Plano Growth",
      badge: "5 Contas",
      desc: "Para agências, diretores de venda e equipes comerciais em crescimento.",
      slotBold: "5 Contas do LinkedIn Conectadas",
      slotDetail: "(1 Admin + 4 Team)",
      prospectsBold: "Até 100 prospecções / dia*",
      prospectsDetail: "(2.000 por mês • Seg a Sex)",
    },
    business: {
      name: "Plano Business",
      badge: "10 Contas",
      desc: "Para organizações comerciais consolidadas com alto volume de prospecção.",
      slotBold: "10 Contas do LinkedIn Conectadas",
      slotDetail: "(1 Admin + 9 Team)",
      prospectsBold: "Até 200 prospecções / dia*",
      prospectsDetail: "(4.000 por mês • Seg a Sex)",
    },
    commonFeatures: [
      { bold: "Posts Virais Ilimitados:", text: "crie conteúdo para 1 mês em minutos (texto, imagem e carrosséis PDF)" },
      { bold: "Monitores de Sinais de Intenção Ilimitados", text: "em tempo real (Nível 1, 2 e 3)" },
      { bold: "Sequências e Campanhas de Prospecção", text: "com delays inteligentes" },
      { bold: "Assistente SDR assistido por IA Ilimitado", text: "(Horário comercial · Respostas e Qualificação)" },
      { bold: "Smart Inbox Unificado, Pipeline CRM de 8 Etapas", text: "e Exportação CSV" },
      { bold: "Proteção Anti-bloqueios", text: "com ritmos humanizados" },
    ],
  },
} as const;

export default function PlansPricingPage() {
  const t = useTranslations("plans");
  const locale = useLocale();
  const landingCopy =
    locale === "en"
      ? LANDING_PLANS_COPY.en
      : locale === "pt-BR"
      ? LANDING_PLANS_COPY["pt-BR"]
      : LANDING_PLANS_COPY.es;
  const { currentUser, updateUserPlan, capacity, isSuperAdmin } = useAuth();
  const hasAnnualDiscount = OFFICIAL_PLANS_LIST.some((p) => p.annualPrice !== p.monthlyPrice);
  const [billingCycle, setBillingCycle] = useState<"monthly" | "annual">("monthly");
  const [notice, setNotice] = useState<string | null>(null);
  const [billingInfo, setBillingInfo] = useState<BillingPortalInfo | null>(null);
  const [loadingBilling, setLoadingBilling] = useState(false);

  // Datos fiscales e historial de facturas del titular
  const [billingName, setBillingName] = useState("");
  const [taxId, setTaxId] = useState("");
  const [billingAddress, setBillingAddress] = useState("");
  const [billingCountry, setBillingCountry] = useState("");
  const [savingTax, setSavingTax] = useState(false);
  const [invoices, setInvoices] = useState<InvoiceItem[]>([]);

  // Modal de confirmación de cancelación
  const [isCancelModalOpen, setIsCancelModalOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState("");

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

    fetch("/api/saas/billing-profile", { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled || !data?.ok) return;
        if (data.profile) {
          setBillingName(data.profile.billingName || "");
          setTaxId(data.profile.taxId || "");
          setBillingAddress(data.profile.billingAddress || "");
          setBillingCountry(data.profile.country || "");
        }
        if (Array.isArray(data.invoices)) {
          setInvoices(data.invoices);
        }
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [currentUser.id, currentUser.role]);

  const openBillingPortal = (url: string | null, actionLabel?: string) => {
    if (!url) return;
    window.open(url, "_blank", "noopener,noreferrer");
    if (actionLabel) {
      setNotice(actionLabel);
      setTimeout(() => setNotice(null), 5000);
    }
  };

  const handleSaveBillingProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingTax(true);
    try {
      const res = await fetch("/api/saas/billing-profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          billingName,
          taxId,
          billingAddress,
          country: billingCountry,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || "No se pudieron guardar los datos fiscales.");
      }
      setNotice("Datos fiscales y de facturación actualizados correctamente.");
      setTimeout(() => setNotice(null), 4000);
    } catch (err) {
      setNotice(err instanceof Error ? err.message : "Error guardando datos fiscales.");
      setTimeout(() => setNotice(null), 4000);
    } finally {
      setSavingTax(false);
    }
  };

  const handleSelectPlan = async (tier: PlanTier) => {
    const planCfg = getPlanConfig(tier);

    // Validación de downgrade si tiene más cuentas LinkedIn conectadas que los slots del nuevo plan
    if (!isSuperAdmin && planCfg.slots < capacity.usedSlots) {
      setNotice(
        `Actualmente tienes ${capacity.usedSlots} cuentas de LinkedIn conectadas y el ${planCfg.name} permite ${planCfg.slots}. Desconecta ${capacity.usedSlots - planCfg.slots} cuenta(s) en Cuentas LinkedIn antes de bajar de plan.`
      );
      setTimeout(() => setNotice(null), 6500);
      return;
    }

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
    if (!isSuperAdmin) {
      setNotice(
        "El cambio de plan online se habilitará al completar la integración de la nueva pasarela de pagos. Si necesitas cambiar de plan hoy, contáctanos desde Soporte."
      );
      setTimeout(() => setNotice(null), 5000);
      return;
    }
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
        <PageBreadcrumb pageTitle={t("pageTitle")} />
        <div className="rounded-lg border border-gray-300 bg-white p-8 text-center dark:border-gray-800 dark:bg-white/[0.03]">
          <div className="mx-auto mb-4 flex size-14 items-center justify-center rounded-lg bg-[#0099ff]/10 text-[#0099ff]">
            <ShieldCheck className="size-7" />
          </div>
          <h2 className="text-xl font-bold text-gray-900 dark:text-white">
            {t("memberTitle")}
          </h2>
          <p className="mx-auto mt-2 max-w-lg text-sm text-gray-500 dark:text-gray-400">
            {t("memberDesc")}
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full space-y-6">
      <PageBreadcrumb pageTitle={t("pageTitle")} />

      {/* Capacidad Actual de Slots */}
      <SlotsCapacityCard />

      {/* Panel de Gestión de Suscripción, Facturas, Método de Pago y Cancelación */}
      {(() => {
        const portalUrl = billingInfo?.customerPortalUrl || null;
        const updatePayUrl = billingInfo?.updatePaymentUrl || portalUrl;
        const hasPaymentPortal = Boolean(billingInfo?.paymentProviderConfigured && portalUrl);
        const effectiveStatus = billingInfo?.subscriptionStatus || currentUser.subscriptionStatus;
        const effectivePeriod = billingInfo?.billingPeriod || currentUser.billingPeriod || "monthly";
        const isCourtesy = Boolean(
          billingInfo?.isCourtesy || currentUser.billingPeriod === "courtesy"
        );
        const effectivePlan = getPlanConfig(billingInfo?.planTier || currentUser.planTier);
        const rawNextDate = billingInfo?.nextBillingDate || currentUser.nextBillingDate || null;
        const dateLocale = locale === "en" ? "en-US" : locale === "pt-BR" ? "pt-BR" : "es-ES";
        const formattedNextDate = rawNextDate
          ? new Date(rawNextDate).toLocaleDateString(dateLocale, {
              day: "2-digit",
              month: "short",
              year: "numeric",
            })
          : null;
        const statusBadge =
          effectiveStatus === "canceled" || billingInfo?.cancelled
            ? { label: t("statusCanceled"), cls: "bg-rose-50 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300" }
            : effectiveStatus === "past_due"
            ? { label: t("statusPastDue"), cls: "bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300" }
            : effectiveStatus === "trialing"
            ? { label: t("statusTrialing"), cls: "bg-blue-50 text-blue-700 dark:bg-blue-950/50 dark:text-blue-300" }
            : effectiveStatus === "paused"
            ? { label: t("statusPaused"), cls: "bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300" }
            : { label: t("statusActive"), cls: "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300" };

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
                        {t("billingTitle")}
                      </h3>
                      <span className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${statusBadge.cls}`}>
                        {statusBadge.label}
                      </span>
                      {isCourtesy && (
                        <span className="rounded-full bg-purple-50 px-2.5 py-0.5 text-xs font-semibold text-purple-700 dark:bg-purple-950/50 dark:text-purple-300">
                          {t("courtesyBadge")}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-gray-500 dark:text-gray-400">
                      {isCourtesy ? t("billingSubtitleCourtesy") : t("billingSubtitle")}
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3 pt-2 sm:grid-cols-4">
                  <div className="rounded-lg border border-gray-200 bg-gray-50/70 px-3 py-2 dark:border-gray-800 dark:bg-gray-800/40">
                    <span className="block text-[11px] uppercase text-gray-400">{t("labelCurrentPlan")}</span>
                    <span className="text-xs font-semibold text-gray-900 dark:text-white">
                      {effectivePlan.name} ({effectivePlan.slots}{" "}
                      {effectivePlan.slots === 1 ? "Slot" : "Slots"})
                    </span>
                  </div>
                  <div className="rounded-lg border border-gray-200 bg-gray-50/70 px-3 py-2 dark:border-gray-800 dark:bg-gray-800/40">
                    <span className="block text-[11px] uppercase text-gray-400">{t("labelCycle")}</span>
                    <span className="text-xs font-semibold text-gray-900 dark:text-white">
                      {isCourtesy
                        ? t("courtesyBadge")
                        : effectivePeriod === "yearly" || effectivePeriod === "annual"
                        ? t("annualBilling")
                        : t("monthlyBilling")}
                    </span>
                  </div>
                  <div className="rounded-lg border border-gray-200 bg-gray-50/70 px-3 py-2 dark:border-gray-800 dark:bg-gray-800/40">
                    <span className="block text-[11px] uppercase text-gray-400">
                      {isCourtesy
                        ? t("labelValidity")
                        : effectiveStatus === "canceled"
                        ? t("labelExpires")
                        : t("labelNextCharge")}
                    </span>
                    <span className="text-xs font-semibold text-gray-900 dark:text-white">
                      {loadingBilling
                        ? t("loadingStatus")
                        : formattedNextDate || (isCourtesy ? t("noExpiration") : t("viewInPortal"))}
                    </span>
                  </div>
                  <div className="rounded-lg border border-gray-200 bg-gray-50/70 px-3 py-2 dark:border-gray-800 dark:bg-gray-800/40">
                    <span className="block text-[11px] uppercase text-gray-400">
                      {isCourtesy ? t("labelBilling") : t("labelPaymentMethod")}
                    </span>
                    <span className="text-xs font-semibold text-gray-900 dark:text-white">
                      {isCourtesy
                        ? t("noMonthlyCharge")
                        : billingInfo?.paymentMethodLabel ||
                          currentUser.paymentMethodLabel ||
                          t("manageInPortal")}
                    </span>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 lg:justify-end">
                {isCourtesy ? (
                  <span className="inline-flex items-center gap-2 rounded-lg border border-purple-200 bg-purple-50 px-4 py-2.5 text-xs font-semibold text-purple-700 dark:border-purple-900/50 dark:bg-purple-950/30 dark:text-purple-300">
                    <ShieldCheck className="size-4" />
                    <span>{t("managedByInhubflow")}</span>
                  </span>
                ) : !hasPaymentPortal ? (
                  <Link
                    href="/support"
                    className="inline-flex items-center gap-2 rounded-lg border border-gray-300 bg-white px-4 py-2.5 text-xs font-semibold text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-200 dark:hover:bg-gray-700 transition"
                  >
                    <CreditCard className="size-3.5 text-[#0099ff]" />
                    <span>Gestionar facturación vía Soporte</span>
                  </Link>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => openBillingPortal(portalUrl, t("noticeOpenPortal"))}
                      className="inline-flex items-center gap-2 rounded-lg bg-[#0099ff] px-4 py-2.5 text-xs font-semibold text-white shadow-sm hover:bg-[#0088e6] transition"
                    >
                      <Receipt className="size-3.5" />
                      <span>{t("btnManageBilling")}</span>
                      <ExternalLink className="size-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => openBillingPortal(updatePayUrl, t("noticeUpdateCard"))}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3.5 py-2.5 text-xs font-semibold text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-200 dark:hover:bg-gray-700 transition"
                    >
                      <CreditCard className="size-3.5" />
                      <span>{t("btnUpdatePayment")}</span>
                    </button>
                    {effectiveStatus !== "canceled" && !billingInfo?.cancelled && (
                      <button
                        type="button"
                        onClick={() => setIsCancelModalOpen(true)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50/70 px-3.5 py-2.5 text-xs font-semibold text-rose-700 hover:bg-rose-100 dark:border-rose-900/50 dark:bg-rose-950/30 dark:text-rose-300 transition"
                      >
                        <AlertTriangle className="size-3.5" />
                        <span>{t("btnCancelSubscription")}</span>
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

        {/* Toggle Facturación (solo si existe descuento anual distinto) */}
        {hasAnnualDiscount && (
          <div className="mt-6 inline-flex items-center rounded-xl border border-gray-200 bg-gray-100 p-1 dark:border-gray-800 dark:bg-gray-800/60">
            <button
              type="button"
              onClick={() => setBillingCycle("monthly")}
              className={`rounded-lg px-4 py-1.5 text-xs font-semibold transition cursor-pointer ${
                billingCycle === "monthly"
                  ? "bg-white text-gray-900 shadow-xs dark:bg-gray-900 dark:text-white"
                  : "text-gray-500 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white"
              }`}
            >
              {landingCopy.monthly}
            </button>
            <button
              type="button"
              onClick={() => setBillingCycle("annual")}
              className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-1.5 text-xs font-semibold transition cursor-pointer ${
                billingCycle === "annual"
                  ? "bg-white text-gray-900 shadow-xs dark:bg-gray-900 dark:text-white"
                  : "text-gray-500 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white"
              }`}
            >
              <span>{landingCopy.annual}</span>
              <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-bold text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-300">
                {landingCopy.discountBadge}
              </span>
            </button>
          </div>
        )}
      </div>

      {/* Grid de los 3 Planes (réplica visual y textual de la Landing Page) */}
      <div className="mt-8 grid grid-cols-1 items-stretch gap-6 lg:grid-cols-3">
        {OFFICIAL_PLANS_LIST.map((plan) => {
          const isCurrent = currentUser.planTier === plan.id;
          const isPopular = plan.id === "growth";
          const price = billingCycle === "annual" ? plan.annualPrice : plan.monthlyPrice;
          const planCopy =
            plan.id === "starter"
              ? landingCopy.starter
              : plan.id === "growth"
              ? landingCopy.growth
              : landingCopy.business;

          const badgeStyle =
            plan.id === "growth"
              ? "text-[#0099ff] bg-[#e6f4fe] border border-[#cce9fd] dark:bg-[#0099ff]/15 dark:border-[#0099ff]/30"
              : plan.id === "business"
              ? "text-purple-700 bg-purple-50 border border-purple-200 dark:bg-purple-950/40 dark:border-purple-800 dark:text-purple-300"
              : "text-slate-600 bg-slate-100 dark:bg-gray-800 dark:text-gray-300";

          return (
            <div
              key={plan.id}
              className={`relative flex flex-col justify-between space-y-6 rounded-2xl bg-white p-7 text-left dark:bg-gray-900 ${
                isPopular
                  ? "border-2 border-[#0099ff]"
                  : "border border-slate-200 dark:border-gray-800"
              }`}
            >
              {isPopular && (
                <div className="absolute -top-3 left-1/2 -translate-x-1/2 rounded-full bg-[#0099ff] px-3.5 py-1 text-[10px] font-bold tracking-wider text-white uppercase">
                  {landingCopy.popularBadge}
                </div>
              )}

              <div className="space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-lg font-bold text-slate-900 dark:text-white">
                    {planCopy.name}
                  </h3>
                  <span className={`rounded-md px-2.5 py-1 text-[11px] font-bold ${badgeStyle}`}>
                    {planCopy.badge}
                  </span>
                </div>
                <p className="min-h-[34px] text-xs text-slate-500 dark:text-gray-400">
                  {planCopy.desc}
                </p>

                <div className="pt-1">
                  <span className="text-4xl font-extrabold text-slate-900 dark:text-white">
                    ${price}
                  </span>
                  <span className="text-xs font-medium text-slate-500 dark:text-gray-400">
                    {" "}
                    {landingCopy.perMonth}
                  </span>
                  {billingCycle === "annual" && (
                    <p className="mt-1 text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                      {landingCopy.annualBilled(price * 12)}
                    </p>
                  )}
                </div>

                {/* Botón CTA igual a Landing Page (justo debajo del precio) */}
                <button
                  type="button"
                  disabled={isCurrent}
                  onClick={() => handleSelectPlan(plan.id)}
                  className={`inline-flex w-full items-center justify-center gap-2 rounded-lg px-4 py-3 text-xs font-semibold transition ${
                    isCurrent
                      ? "cursor-default border border-gray-200 bg-gray-100 text-gray-500 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-400"
                      : isPopular
                      ? "cursor-pointer bg-[#0099ff] text-white hover:bg-[#0082db]"
                      : "cursor-pointer border border-slate-300 bg-white text-slate-700 hover:bg-slate-50 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-200 dark:hover:bg-gray-700"
                  }`}
                >
                  {isCurrent ? (
                    <span>{t("yourCurrentPlan")}</span>
                  ) : (
                    <>
                      <span>{t("switchTo", { name: planCopy.name })}</span>
                      <ArrowUpRight className="size-3.5" />
                    </>
                  )}
                </button>

                <ul className="space-y-3 border-t border-slate-100 pt-6 text-xs text-slate-700 dark:border-gray-800 dark:text-gray-300">
                  <li className="flex items-start gap-2.5">
                    <Check className="mt-0.5 size-4 shrink-0 text-[#0099ff]" />
                    <span>
                      <strong>{planCopy.slotBold}</strong> {planCopy.slotDetail}
                    </span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <Check className="mt-0.5 size-4 shrink-0 text-[#0099ff]" />
                    <span>
                      <strong>{planCopy.prospectsBold}</strong> {planCopy.prospectsDetail}
                    </span>
                  </li>
                  {landingCopy.commonFeatures.map((feat, idx) => (
                    <li key={idx} className="flex items-start gap-2.5">
                      <Check className="mt-0.5 size-4 shrink-0 text-[#0099ff]" />
                      <span>
                        <strong>{feat.bold}</strong> {feat.text}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          );
        })}
      </div>

      {/* Datos Fiscales e Historial de Facturas del Suscriptor */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <form
          onSubmit={handleSaveBillingProfile}
          className="rounded-lg border border-gray-300 bg-white p-6 shadow-theme-xs dark:border-gray-800 dark:bg-gray-900"
        >
          <div className="flex items-center gap-2.5 border-b border-gray-200 pb-3 dark:border-gray-800">
            <FileText className="size-4.5 text-[#0099ff]" />
            <div>
              <h3 className="text-base font-medium text-gray-800 dark:text-white/90">
                Datos Fiscales y de Facturación
              </h3>
              <p className="text-xs text-gray-500 dark:text-gray-400">
                Se utilizan para emitir tus comprobantes y facturas.
              </p>
            </div>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-gray-700 dark:text-gray-300">
                Razón Social / Nombre fiscal
              </label>
              <input
                type="text"
                value={billingName}
                onChange={(e) => setBillingName(e.target.value)}
                placeholder="Ej. Agencia Growth S.A."
                className="w-full rounded-lg border border-gray-300 bg-gray-50 px-3 py-2 text-xs text-gray-900 outline-none focus:border-[#0099ff] focus:bg-white dark:border-gray-700 dark:bg-gray-800 dark:text-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-gray-700 dark:text-gray-300">
                Tax ID / RUC / CPF / CNPJ / NIF
              </label>
              <input
                type="text"
                value={taxId}
                onChange={(e) => setTaxId(e.target.value)}
                placeholder="Documento fiscal"
                className="w-full rounded-lg border border-gray-300 bg-gray-50 px-3 py-2 text-xs text-gray-900 outline-none focus:border-[#0099ff] focus:bg-white dark:border-gray-700 dark:bg-gray-800 dark:text-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-gray-700 dark:text-gray-300">
                País
              </label>
              <input
                type="text"
                value={billingCountry}
                onChange={(e) => setBillingCountry(e.target.value)}
                placeholder="Chile, Brasil, México, España..."
                className="w-full rounded-lg border border-gray-300 bg-gray-50 px-3 py-2 text-xs text-gray-900 outline-none focus:border-[#0099ff] focus:bg-white dark:border-gray-700 dark:bg-gray-800 dark:text-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-gray-700 dark:text-gray-300">
                Dirección fiscal
              </label>
              <input
                type="text"
                value={billingAddress}
                onChange={(e) => setBillingAddress(e.target.value)}
                placeholder="Calle, ciudad, código postal"
                className="w-full rounded-lg border border-gray-300 bg-gray-50 px-3 py-2 text-xs text-gray-900 outline-none focus:border-[#0099ff] focus:bg-white dark:border-gray-700 dark:bg-gray-800 dark:text-white"
              />
            </div>
          </div>

          <div className="mt-4 flex justify-end">
            <button
              type="submit"
              disabled={savingTax}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0099ff] px-4 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-[#0088e6] disabled:opacity-60 cursor-pointer"
            >
              <Save className="size-3.5" />
              <span>{savingTax ? "Guardando..." : "Guardar datos fiscales"}</span>
            </button>
          </div>
        </form>

        <div className="rounded-lg border border-gray-300 bg-white p-6 shadow-theme-xs dark:border-gray-800 dark:bg-gray-900">
          <div className="flex items-center gap-2.5 border-b border-gray-200 pb-3 dark:border-gray-800">
            <Receipt className="size-4.5 text-[#0099ff]" />
            <div>
              <h3 className="text-base font-medium text-gray-800 dark:text-white/90">
                Historial de Pagos y Facturas
              </h3>
              <p className="text-xs text-gray-500 dark:text-gray-400">
                Comprobantes y recibos emitidos en tu cuenta.
              </p>
            </div>
          </div>

          {invoices.length === 0 ? (
            <div className="mt-6 rounded-lg border border-dashed border-gray-200 bg-gray-50/70 p-6 text-center text-xs text-gray-500 dark:border-gray-800 dark:bg-gray-800/30 dark:text-gray-400">
              Aún no hay facturas registradas en este workspace. Tus próximos cobros aparecerán aquí para descarga directa.
            </div>
          ) : (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-gray-200 text-[11px] uppercase text-gray-400 dark:border-gray-800">
                  <tr>
                    <th className="py-2 pr-3">Fecha</th>
                    <th className="py-2 pr-3">Concepto</th>
                    <th className="py-2 pr-3">Monto</th>
                    <th className="py-2 pr-3">Estado</th>
                    <th className="py-2 text-right">Recibo</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-200 dark:divide-gray-800">
                  {invoices.map((inv) => {
                    const amount = (inv.amountCents / 100).toFixed(2);
                    const url = inv.invoicePdfUrl || inv.hostedInvoiceUrl;
                    return (
                      <tr key={inv.id}>
                        <td className="py-2.5 pr-3 text-gray-600 dark:text-gray-300">
                          {new Date(inv.paidAt || inv.createdAt).toLocaleDateString()}
                        </td>
                        <td className="py-2.5 pr-3 font-medium text-gray-800 dark:text-white">
                          {inv.description}
                        </td>
                        <td className="py-2.5 pr-3 font-semibold text-gray-900 dark:text-white">
                          ${amount} {inv.currency}
                        </td>
                        <td className="py-2.5 pr-3">
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                              inv.status === "paid"
                                ? "bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
                                : inv.status === "failed"
                                ? "bg-rose-500/10 text-rose-600 dark:text-rose-400"
                                : "bg-amber-500/10 text-amber-600 dark:text-amber-400"
                            }`}
                          >
                            {inv.status}
                          </span>
                        </td>
                        <td className="py-2.5 text-right">
                          {url ? (
                            <a
                              href={url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-[#0099ff] hover:underline"
                            >
                              <Download className="size-3.5" />
                              <span>PDF</span>
                            </a>
                          ) : (
                            <span className="text-gray-400">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>

      {/* Modal de Confirmación de Cancelación */}
      {isCancelModalOpen && (
        <div className="fixed inset-0 z-99999 flex items-center justify-center bg-gray-900/70 p-4 backdrop-blur-xs">
          <div className="relative w-full max-w-md rounded-xl border border-gray-300 bg-white p-6 shadow-2xl dark:border-gray-800 dark:bg-gray-900">
            <button
              type="button"
              onClick={() => setIsCancelModalOpen(false)}
              className="absolute right-4 top-4 rounded-lg p-1 text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-800"
            >
              <X className="size-4" />
            </button>
            <div className="flex items-center gap-2.5 text-rose-600 dark:text-rose-400">
              <AlertTriangle className="size-5" />
              <h3 className="text-base font-bold text-gray-900 dark:text-white">
                Cancelar suscripción
              </h3>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-gray-600 dark:text-gray-300">
              Tu workspace, leads, historial y configuración del Asistente SDR se mantendrán guardados por si decides volver. Si cancelas, las automatizaciones se detendrán al finalizar tu ciclo actual.
            </p>
            <div className="mt-4">
              <label className="mb-1 block text-xs font-semibold text-gray-700 dark:text-gray-300">
                Motivo (opcional)
              </label>
              <select
                value={cancelReason}
                onChange={(e) => setCancelReason(e.target.value)}
                className="w-full rounded-lg border border-gray-300 bg-gray-50 px-3 py-2 text-xs text-gray-900 outline-none dark:border-gray-700 dark:bg-gray-800 dark:text-white"
              >
                <option value="">Selecciona un motivo...</option>
                <option value="pause">Pausa temporal de prospección</option>
                <option value="price">Costo del plan</option>
                <option value="features">Falta alguna integración</option>
                <option value="other">Otro motivo</option>
              </select>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setIsCancelModalOpen(false)}
                className="rounded-lg border border-gray-300 px-4 py-2 text-xs font-semibold text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-300"
              >
                Mantener mi plan
              </button>
              {billingInfo?.paymentProviderConfigured && billingInfo?.customerPortalUrl ? (
                <button
                  type="button"
                  onClick={() => {
                    const url = billingInfo.customerPortalUrl!;
                    setIsCancelModalOpen(false);
                    openBillingPortal(url, t("noticeCancelPortal"));
                  }}
                  className="rounded-lg bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700"
                >
                  Continuar al portal
                </button>
              ) : (
                <Link
                  href="/support"
                  onClick={() => setIsCancelModalOpen(false)}
                  className="rounded-lg bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700"
                >
                  Solicitar baja en Soporte
                </Link>
              )}
            </div>
          </div>
        </div>
      )}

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
