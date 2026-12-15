"use client";

import React from "react";
import { AlertTriangle, CreditCard, Lock, LifeBuoy } from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import { Link, usePathname } from "@/i18n/navigation";

export default function SubscriptionStatusBanner() {
  const { currentUser, isSuperAdmin } = useAuth();
  const pathname = usePathname();

  if (isSuperAdmin) return null;

  const status = currentUser?.subscriptionStatus;
  if (!status || status === "active" || status === "trial") {
    return null;
  }

  const isAllowedPath =
    pathname?.startsWith("/plans") || pathname?.startsWith("/support");

  if (status === "past_due") {
    return (
      <div className="mb-4 flex flex-col gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-xs text-amber-900 dark:text-amber-200 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-2.5 sm:items-center">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400 sm:mt-0" />
          <div>
            <span className="font-semibold">Pago pendiente de confirmación.</span>{" "}
            <span>
              Actualiza tu método de pago para evitar la suspensión automática de tus campañas y cuentas conectadas.
            </span>
          </div>
        </div>
        <Link
          href="/plans"
          className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-amber-700"
        >
          <CreditCard className="size-3.5" />
          <span>Ir a Facturación</span>
        </Link>
      </div>
    );
  }

  if (status === "canceled") {
    if (isAllowedPath) {
      return (
        <div className="mb-4 flex flex-col gap-3 rounded-xl border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-xs text-rose-900 dark:text-rose-200 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-2.5 sm:items-center">
            <Lock className="mt-0.5 size-4 shrink-0 text-rose-600 dark:text-rose-400 sm:mt-0" />
            <div>
              <span className="font-semibold">Suscripción cancelada o suspendida.</span>{" "}
              <span>
                Tus datos permanecen guardados. Reactiva un plan o contacta a soporte para recuperar el acceso completo.
              </span>
            </div>
          </div>
        </div>
      );
    }

    return (
      <div className="mb-6 rounded-xl border border-rose-500/30 bg-white p-8 text-center shadow-theme-sm dark:border-rose-900/50 dark:bg-gray-900">
        <div className="mx-auto mb-4 flex size-14 items-center justify-center rounded-full bg-rose-500/10 text-rose-600 dark:text-rose-400">
          <Lock className="size-7" />
        </div>
        <h2 className="text-xl font-bold text-gray-900 dark:text-white">
          Tu suscripción se encuentra suspendida o cancelada
        </h2>
        <p className="mx-auto mt-2 max-w-lg text-sm text-gray-500 dark:text-gray-400">
          Conservamos tus leads, campañas y configuración intactos. Reactiva tu suscripción para continuar operando tus cuentas de LinkedIn y el Asistente SDR.
        </p>
        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          <Link
            href="/plans"
            className="inline-flex items-center gap-2 rounded-lg bg-[#0099ff] px-5 py-2.5 text-xs font-semibold text-white shadow-sm transition hover:bg-[#0088e6]"
          >
            <CreditCard className="size-4" />
            <span>Reactivar suscripción</span>
          </Link>
          <Link
            href="/support"
            className="inline-flex items-center gap-2 rounded-lg border border-gray-300 bg-white px-4 py-2.5 text-xs font-semibold text-gray-700 transition hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-200 dark:hover:bg-gray-700"
          >
            <LifeBuoy className="size-4" />
            <span>Contactar soporte</span>
          </Link>
        </div>
      </div>
    );
  }

  return null;
}
