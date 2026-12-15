"use client";

import React, { useState, useEffect } from "react";
import {
  X,
  User,
  CreditCard,
  KeyRound,
  Copy,
  Check,
  RefreshCw,
  Eye,
  EyeOff,
  Link2,
  ShieldCheck,
  AlertTriangle,
  Trash2,
  Receipt,
  Users,
  Mail,
  Plus,
} from "lucide-react";
import { getPlanConfig } from "@/lib/saas/plans";
import type { PlanTier, SaaSUser, SubscriptionStatus, UserRole } from "@/lib/saas/types";

export type UserModalTab = "profile" | "billing" | "activity" | "team" | "security";

interface UserManagementModalProps {
  user: SaaSUser;
  initialTab?: UserModalTab;
  onClose: () => void;
  onSaved: (message: string) => Promise<void> | void;
}

function generateStrongPassword(length = 14): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%&*";
  const arr = new Uint32Array(length);
  if (typeof window !== "undefined" && window.crypto?.getRandomValues) {
    window.crypto.getRandomValues(arr);
  } else {
    for (let i = 0; i < length; i++) arr[i] = Math.floor(Math.random() * chars.length);
  }
  return Array.from(arr, (n) => chars[n % chars.length]).join("");
}

export function UserManagementModal({
  user,
  initialTab = "profile",
  onClose,
  onSaved,
}: UserManagementModalProps) {
  const isSuper = user.role === "super_admin";
  const [activeTab, setActiveTab] = useState<UserModalTab>(initialTab);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  // Perfil
  const [name, setName] = useState(user.name || "");
  const [email, setEmail] = useState(user.email || "");
  const [companyName, setCompanyName] = useState(user.companyName || "");
  const [role, setRole] = useState<UserRole>(user.role);
  const [phone, setPhone] = useState(user.phone || "");
  const [country, setCountry] = useState(user.country || "");
  const [adminNotes, setAdminNotes] = useState(user.adminNotes || "");

  // Suscripción y Pagos
  const [planTier, setPlanTier] = useState<PlanTier>(user.planTier);
  const [slotsLimit, setSlotsLimit] = useState<number>(user.slotsLimit);
  const [subscriptionStatus, setSubscriptionStatus] = useState<SubscriptionStatus>(
    user.subscriptionStatus
  );
  const [billingPeriod, setBillingPeriod] = useState<string>(user.billingPeriod || "monthly");
  const [nextBillingDate, setNextBillingDate] = useState(user.nextBillingDate || "");
  const [paymentMethodLabel, setPaymentMethodLabel] = useState(user.paymentMethodLabel || "");
  const [paymentMethodExp, setPaymentMethodExp] = useState(user.paymentMethodExp || "");
  const [billingProvider, setBillingProvider] = useState(user.billingProvider || "manual");
  const [lemonSubscriptionId, setLemonSubscriptionId] = useState(user.lemonSubscriptionId || "");
  const [lemonCustomerId, setLemonCustomerId] = useState(user.lemonCustomerId || "");
  const [billingName, setBillingName] = useState(user.billingName || "");
  const [taxId, setTaxId] = useState(user.taxId || "");
  const [billingAddress, setBillingAddress] = useState(user.billingAddress || "");

  // Actividad (Facturas, Emails, Equipo)
  const [activityLoading, setActivityLoading] = useState(false);
  const [invoices, setInvoices] = useState<Array<{ id: string; amountCents: number; currency: string; status: string; description: string; paidAt?: string | null; createdAt: string }>>([]);
  const [emailLogs, setEmailLogs] = useState<Array<{ id: string; recipient: string; template: string; subject: string; status: string; errorMessage?: string | null; createdAt: string }>>([]);
  const [teamMembers, setTeamMembers] = useState<Array<{ id: string; email: string; name: string; assignedAccountId: string | null; hasPassword: boolean }>>([]);
  const [linkedinAccounts, setLinkedinAccounts] = useState<Array<{ id: string; name: string; status: string }>>([]);
  const [newInvAmount, setNewInvAmount] = useState("40");
  const [newInvDesc, setNewInvDesc] = useState("Pago mensual de suscripción");
  const [creatingInv, setCreatingInv] = useState(false);

  // Seguridad / Contraseña
  const [hasPassword, setHasPassword] = useState(Boolean(user.hasPassword));
  const [newPassword, setNewPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [copiedPwd, setCopiedPwd] = useState(false);
  const [resetUrl, setResetUrl] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);
  const [sendResetEmail, setSendResetEmail] = useState(true);
  const [pwdLoading, setPwdLoading] = useState(false);

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab, user.id]);

  const loadActivity = async () => {
    setActivityLoading(true);
    try {
      const res = await fetch(`/api/saas/subscribers/activity?userId=${encodeURIComponent(user.id)}`, {
        cache: "no-store",
      });
      const data = await res.json();
      if (res.ok && data.ok) {
        setInvoices(Array.isArray(data.invoices) ? data.invoices : []);
        setEmailLogs(Array.isArray(data.emailLogs) ? data.emailLogs : []);
        setTeamMembers(Array.isArray(data.teamMembers) ? data.teamMembers : []);
        setLinkedinAccounts(Array.isArray(data.linkedinAccounts) ? data.linkedinAccounts : []);
      }
    } catch {
      // ignore
    } finally {
      setActivityLoading(false);
    }
  };

  useEffect(() => {
    if (activeTab === "activity" || activeTab === "team") {
      void loadActivity();
    }
  }, [activeTab, user.id]);

  const handleCreateManualInvoice = async () => {
    setCreatingInv(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await fetch("/api/saas/subscribers/activity", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "create_invoice",
          userId: user.id,
          amountUsd: Number(newInvAmount || 0),
          description: newInvDesc,
          provider: billingProvider,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || "No se pudo registrar el pago.");
      }
      setSuccessMsg("Pago/factura registrado en el historial.");
      await loadActivity();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Error registrando factura.");
    } finally {
      setCreatingInv(false);
    }
  };

  const handleResetMemberPassword = async (memberId: string, memberEmail: string) => {
    setPwdLoading(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await fetch("/api/saas/subscribers/password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userId: memberId,
          action: "generate_reset_link",
          sendEmail: true,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || "Error generando enlace.");
      setSuccessMsg(
        data.emailSent
          ? `Enlace de acceso enviado a ${memberEmail}.`
          : `Enlace generado para ${memberEmail}: ${data.resetUrl}`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Error enviando enlace al miembro.");
    } finally {
      setPwdLoading(false);
    }
  };

  const handleSaveProfileAndBilling = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setErrorMsg(null);
    setSuccessMsg(null);

    try {
      const res = await fetch("/api/saas/subscribers", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: user.id,
          name,
          email,
          companyName,
          role,
          phone,
          country,
          adminNotes,
          planTier,
          slotsLimit,
          subscriptionStatus,
          billingPeriod,
          nextBillingDate,
          paymentMethodLabel,
          paymentMethodExp,
          billingProvider,
          lemonSubscriptionId,
          lemonCustomerId,
          billingName,
          taxId,
          billingAddress,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.message || data.error || "No se pudo actualizar el usuario.");
      }
      setSuccessMsg("Cambios guardados correctamente.");
      await onSaved(`Usuario ${email} actualizado correctamente.`);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Error al guardar cambios.");
    } finally {
      setSaving(false);
    }
  };

  const handleSetPassword = async () => {
    if (newPassword.trim().length < 8) {
      setErrorMsg("La contraseña debe tener al menos 8 caracteres.");
      return;
    }
    setPwdLoading(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await fetch("/api/saas/subscribers/password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userId: user.id,
          action: "set_password",
          newPassword: newPassword.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || "No se pudo cambiar la contraseña.");
      }
      setHasPassword(true);
      setSuccessMsg(data.message || "Contraseña actualizada correctamente.");
      await onSaved(`Contraseña actualizada para ${user.email}.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Error cambiando contraseña.");
    } finally {
      setPwdLoading(false);
    }
  };

  const handleGenerateResetLink = async () => {
    setPwdLoading(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await fetch("/api/saas/subscribers/password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userId: user.id,
          action: "generate_reset_link",
          sendEmail: sendResetEmail,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || "No se pudo generar el enlace de reseteo.");
      }
      setResetUrl(data.resetUrl || null);
      setSuccessMsg(
        data.emailSent
          ? `Enlace generado (válido 24h) y enviado por correo a ${user.email}.`
          : "Enlace de reseteo generado (válido 24h). Cópialo y envíaselo al usuario por WhatsApp o correo."
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Error generando enlace.");
    } finally {
      setPwdLoading(false);
    }
  };

  const handleSendWelcomeEmail = async () => {
    setPwdLoading(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await fetch("/api/saas/subscribers/password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          userId: user.id,
          action: "send_welcome_email",
          sendEmail: sendResetEmail,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || "No se pudo generar el enlace de bienvenida.");
      }
      setResetUrl(data.activationUrl || null);
      setSuccessMsg(
        data.emailSent
          ? `Correo de bienvenida enviado a ${user.email} (enlace válido 72h).`
          : "Enlace de bienvenida/activación generado (válido 72h). Cópialo y compártelo con el cliente."
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Error enviando correo de bienvenida.");
    } finally {
      setPwdLoading(false);
    }
  };

  const handleClearPassword = async () => {
    if (!confirm(`¿Seguro que deseas quitar la contraseña actual de ${user.email}?`)) return;
    setPwdLoading(true);
    setErrorMsg(null);
    setSuccessMsg(null);
    try {
      const res = await fetch("/api/saas/subscribers/password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: user.id, action: "clear_password" }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || "No se pudo limpiar la contraseña.");
      }
      setHasPassword(false);
      setNewPassword("");
      setSuccessMsg(data.message || "Contraseña eliminada.");
      await onSaved(`Contraseña limpiada para ${user.email}.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Error eliminando contraseña.");
    } finally {
      setPwdLoading(false);
    }
  };

  const inputCls =
    "w-full rounded-lg border border-gray-300 bg-gray-50 px-3 py-2 text-xs text-gray-900 outline-none focus:border-[#0099ff] focus:bg-white dark:border-gray-700 dark:bg-gray-800 dark:text-white";
  const labelCls = "mb-1 block text-xs font-semibold text-gray-700 dark:text-gray-300";

  return (
    <div className="fixed inset-0 z-99999 flex items-center justify-center overflow-y-auto bg-gray-900/70 p-4 backdrop-blur-xs">
      <div className="relative my-6 w-full max-w-2xl rounded-xl border border-gray-300 bg-white shadow-2xl dark:border-gray-800 dark:bg-gray-900 overflow-hidden">
        {/* Header */}
        <div className="flex items-start justify-between border-b border-gray-200 px-6 py-4 dark:border-gray-800">
          <div>
            <h3 className="text-base font-bold text-gray-900 dark:text-white">
              Gestión de Usuario · {user.name}
            </h3>
            <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
              {user.email} · ID: <span className="font-mono">{user.id}</span>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-gray-400 hover:bg-gray-100 hover:text-gray-700 dark:hover:bg-gray-800 cursor-pointer"
          >
            <X className="size-5" />
          </button>
        </div>

        {/* Pestañas */}
        <div className="flex overflow-x-auto border-b border-gray-200 bg-gray-50/70 px-6 dark:border-gray-800 dark:bg-gray-950/40">
          {[
            { id: "profile" as const, label: "Perfil", icon: User },
            { id: "billing" as const, label: "Suscripción", icon: CreditCard },
            { id: "activity" as const, label: "Pagos y Emails", icon: Receipt },
            { id: "team" as const, label: "Equipo", icon: Users },
            { id: "security" as const, label: "Seguridad", icon: KeyRound },
          ].map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setActiveTab(tab.id);
                  setErrorMsg(null);
                  setSuccessMsg(null);
                }}
                className={`flex items-center gap-2 border-b-2 px-4 py-3 text-xs font-semibold transition cursor-pointer ${
                  active
                    ? "border-[#0099ff] text-[#0099ff]"
                    : "border-transparent text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200"
                }`}
              >
                <Icon className="size-3.5" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {/* Mensajes */}
        <div className="px-6 pt-4">
          {errorMsg && (
            <div className="mb-3 flex items-center gap-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-600 dark:text-rose-400">
              <AlertTriangle className="size-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}
          {successMsg && (
            <div className="mb-3 flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-700 dark:text-emerald-400">
              <ShieldCheck className="size-4 shrink-0" />
              <span>{successMsg}</span>
            </div>
          )}
        </div>

        {/* Contenido */}
        {activeTab === "profile" || activeTab === "billing" ? (
          <form onSubmit={handleSaveProfileAndBilling} className="px-6 pb-6 pt-2 space-y-4">
            {activeTab === "profile" && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className={labelCls}>Nombre completo</label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className={labelCls}>Correo electrónico</label>
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className={labelCls}>Empresa / Marca</label>
                  <input
                    type="text"
                    required
                    value={companyName}
                    onChange={(e) => setCompanyName(e.target.value)}
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className={labelCls}>Rol en la plataforma</label>
                  <select
                    value={role}
                    disabled={isSuper}
                    onChange={(e) => setRole(e.target.value as UserRole)}
                    className={`${inputCls} disabled:opacity-60`}
                  >
                    {isSuper && <option value="super_admin">Super Administrador</option>}
                    <option value="client_admin">Cliente Admin (Titular)</option>
                    <option value="member">Miembro de Equipo</option>
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Teléfono / WhatsApp</label>
                  <input
                    type="text"
                    placeholder="+55 11 99999-9999"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    className={inputCls}
                  />
                </div>
                <div>
                  <label className={labelCls}>País</label>
                  <input
                    type="text"
                    placeholder="Brasil, México, España, EEUU..."
                    value={country}
                    onChange={(e) => setCountry(e.target.value)}
                    className={inputCls}
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className={labelCls}>Notas internas de soporte / ventas (solo SuperAdmin)</label>
                  <textarea
                    rows={3}
                    placeholder="Acuerdos comerciales, fecha de onboarding, incidencias de soporte..."
                    value={adminNotes}
                    onChange={(e) => setAdminNotes(e.target.value)}
                    className={inputCls}
                  />
                </div>
              </div>
            )}

            {activeTab === "billing" && (
              <div className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className={labelCls}>Plan</label>
                    <select
                      value={planTier}
                      onChange={(e) => {
                        const p = e.target.value as PlanTier;
                        setPlanTier(p);
                        if (!isSuper) setSlotsLimit(getPlanConfig(p).slots);
                      }}
                      className={inputCls}
                    >
                      <option value="starter">Starter (1 slot)</option>
                      <option value="growth">Growth (5 slots)</option>
                      <option value="business">Business (10 slots)</option>
                      <option value="custom">Custom / Enterprise</option>
                    </select>
                  </div>
                  <div>
                    <label className={labelCls}>Ciclo de cobro</label>
                    <select
                      value={billingPeriod}
                      onChange={(e) => setBillingPeriod(e.target.value)}
                      className={inputCls}
                    >
                      <option value="monthly">Mensual</option>
                      <option value="yearly">Anual</option>
                      <option value="courtesy">Cortesía / Partner (Sin cobro)</option>
                    </select>
                  </div>
                  <div>
                    <label className={labelCls}>Slots LinkedIn</label>
                    <input
                      type="number"
                      min={1}
                      max={999}
                      disabled={isSuper}
                      value={slotsLimit}
                      onChange={(e) => setSlotsLimit(parseInt(e.target.value, 10) || 1)}
                      className={`${inputCls} disabled:opacity-60`}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className={labelCls}>Estado de suscripción</label>
                    <select
                      value={subscriptionStatus}
                      disabled={isSuper}
                      onChange={(e) => setSubscriptionStatus(e.target.value as SubscriptionStatus)}
                      className={`${inputCls} disabled:opacity-60`}
                    >
                      <option value="active">Activa</option>
                      <option value="trial">Prueba (Trial)</option>
                      <option value="past_due">Pago vencido</option>
                      <option value="canceled">Cancelada</option>
                    </select>
                  </div>
                  <div>
                    <label className={labelCls}>
                      {billingPeriod === "courtesy"
                        ? "Vigencia cortesía (opcional)"
                        : "Próximo cobro / renovación"}
                    </label>
                    <input
                      type="date"
                      value={nextBillingDate ? nextBillingDate.slice(0, 10) : ""}
                      onChange={(e) => setNextBillingDate(e.target.value)}
                      className={inputCls}
                    />
                  </div>
                  <div>
                    <label className={labelCls}>Método de pago</label>
                    <input
                      type="text"
                      placeholder="Visa •••• 4242 / PIX / Cortesía"
                      value={paymentMethodLabel}
                      onChange={(e) => setPaymentMethodLabel(e.target.value)}
                      className={inputCls}
                    />
                  </div>
                </div>

                <div className="border-t border-gray-200 pt-3 dark:border-gray-800">
                  <p className="mb-2.5 text-[11px] font-semibold uppercase tracking-wider text-gray-500 dark:text-gray-400">
                    Datos Fiscales y Pasarela de Pagos
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className={labelCls}>Razón Social / Nombre fiscal</label>
                      <input
                        type="text"
                        placeholder="Nombre legal para factura"
                        value={billingName}
                        onChange={(e) => setBillingName(e.target.value)}
                        className={inputCls}
                      />
                    </div>
                    <div>
                      <label className={labelCls}>Tax ID / CPF / CNPJ / RUC / NIF</label>
                      <input
                        type="text"
                        placeholder="Documento fiscal"
                        value={taxId}
                        onChange={(e) => setTaxId(e.target.value)}
                        className={inputCls}
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className={labelCls}>Dirección de facturación</label>
                      <input
                        type="text"
                        placeholder="Calle, ciudad, código postal, país"
                        value={billingAddress}
                        onChange={(e) => setBillingAddress(e.target.value)}
                        className={inputCls}
                      />
                    </div>
                    <div>
                      <label className={labelCls}>Proveedor / Pasarela de pagos</label>
                      <select
                        value={billingProvider}
                        onChange={(e) => setBillingProvider(e.target.value)}
                        className={inputCls}
                      >
                        <option value="manual">Manual / Transferencia</option>
                        <option value="stripe">Stripe</option>
                        <option value="paddle">Paddle</option>
                        <option value="mercadopago">MercadoPago</option>
                        <option value="lemonsqueezy">Lemon Squeezy</option>
                        <option value="other">Otra pasarela</option>
                      </select>
                    </div>
                    <div>
                      <label className={labelCls}>Vencimiento tarjeta (MM/AA)</label>
                      <input
                        type="text"
                        placeholder="08/28"
                        value={paymentMethodExp}
                        onChange={(e) => setPaymentMethodExp(e.target.value)}
                        className={inputCls}
                      />
                    </div>
                    <div>
                      <label className={labelCls}>Subscription ID (Pasarela)</label>
                      <input
                        type="text"
                        placeholder="sub_..."
                        value={lemonSubscriptionId}
                        onChange={(e) => setLemonSubscriptionId(e.target.value)}
                        className={`${inputCls} font-mono`}
                      />
                    </div>
                    <div>
                      <label className={labelCls}>Customer ID (Pasarela)</label>
                      <input
                        type="text"
                        placeholder="cus_..."
                        value={lemonCustomerId}
                        onChange={(e) => setLemonCustomerId(e.target.value)}
                        className={`${inputCls} font-mono`}
                      />
                    </div>
                  </div>
                </div>
              </div>
            )}

            <div className="flex justify-end gap-2.5 border-t border-gray-200 pt-4 dark:border-gray-800">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-gray-200 px-4 py-2 text-xs font-medium text-gray-600 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-400 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={saving}
                className="rounded-lg bg-[#0099ff] px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-[#0088e6] disabled:opacity-60 cursor-pointer"
              >
                {saving ? "Guardando..." : "Guardar cambios"}
              </button>
            </div>
          </form>
        ) : activeTab === "activity" ? (
          <div className="px-6 pb-6 pt-2 space-y-5 max-h-[70vh] overflow-y-auto">
            {/* Registrar pago manual */}
            <div className="rounded-xl border border-gray-200 p-4 dark:border-gray-800">
              <p className="text-xs font-bold text-gray-900 dark:text-white mb-2.5">
                Registrar pago / factura manual
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
                <input
                  type="number"
                  min={0}
                  step="0.01"
                  value={newInvAmount}
                  onChange={(e) => setNewInvAmount(e.target.value)}
                  placeholder="Monto USD"
                  className={inputCls}
                />
                <input
                  type="text"
                  value={newInvDesc}
                  onChange={(e) => setNewInvDesc(e.target.value)}
                  placeholder="Concepto"
                  className={`${inputCls} sm:col-span-2`}
                />
                <button
                  type="button"
                  disabled={creatingInv}
                  onClick={handleCreateManualInvoice}
                  className="inline-flex items-center justify-center gap-1 rounded-lg bg-[#0099ff] px-3 py-2 text-xs font-semibold text-white hover:bg-[#0088e6] disabled:opacity-50 cursor-pointer"
                >
                  <Plus className="size-3.5" />
                  <span>{creatingInv ? "Guardando..." : "Registrar"}</span>
                </button>
              </div>
            </div>

            {/* Lista de facturas */}
            <div>
              <h4 className="mb-2 text-xs font-bold uppercase tracking-wider text-gray-500">
                Historial de pagos ({invoices.length})
              </h4>
              {activityLoading ? (
                <p className="text-xs text-gray-400">Cargando...</p>
              ) : invoices.length === 0 ? (
                <p className="rounded-lg border border-dashed border-gray-200 p-3 text-xs text-gray-500 dark:border-gray-800">
                  Sin facturas registradas aún.
                </p>
              ) : (
                <div className="divide-y divide-gray-200 rounded-lg border border-gray-200 dark:divide-gray-800 dark:border-gray-800">
                  {invoices.map((inv) => (
                    <div key={inv.id} className="flex items-center justify-between px-3 py-2 text-xs">
                      <div>
                        <div className="font-semibold text-gray-900 dark:text-white">{inv.description}</div>
                        <div className="text-[11px] text-gray-500">
                          {new Date(inv.paidAt || inv.createdAt).toLocaleDateString()}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="font-bold text-gray-900 dark:text-white">
                          ${(inv.amountCents / 100).toFixed(2)} {inv.currency}
                        </div>
                        <span className="text-[10px] uppercase text-emerald-600">{inv.status}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Logs de correos */}
            <div>
              <h4 className="mb-2 text-xs font-bold uppercase tracking-wider text-gray-500">
                Correos enviados por Resend ({emailLogs.length})
              </h4>
              {emailLogs.length === 0 ? (
                <p className="rounded-lg border border-dashed border-gray-200 p-3 text-xs text-gray-500 dark:border-gray-800">
                  Sin registros de correos aún.
                </p>
              ) : (
                <div className="divide-y divide-gray-200 rounded-lg border border-gray-200 dark:divide-gray-800 dark:border-gray-800">
                  {emailLogs.map((log) => (
                    <div key={log.id} className="flex items-center justify-between px-3 py-2 text-xs">
                      <div className="min-w-0 pr-3">
                        <div className="truncate font-semibold text-gray-900 dark:text-white">
                          {log.subject}
                        </div>
                        <div className="text-[11px] text-gray-500">
                          {log.template} · {new Date(log.createdAt).toLocaleString()}
                        </div>
                        {log.errorMessage && (
                          <div className="text-[11px] text-rose-500">{log.errorMessage}</div>
                        )}
                      </div>
                      <span
                        className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                          log.status === "sent"
                            ? "bg-emerald-500/10 text-emerald-600"
                            : log.status === "failed"
                            ? "bg-rose-500/10 text-rose-600"
                            : "bg-amber-500/10 text-amber-600"
                        }`}
                      >
                        {log.status}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="flex justify-end border-t border-gray-200 pt-3 dark:border-gray-800">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-gray-200 px-4 py-2 text-xs font-medium text-gray-600 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-400 cursor-pointer"
              >
                Cerrar
              </button>
            </div>
          </div>
        ) : activeTab === "team" ? (
          <div className="px-6 pb-6 pt-2 space-y-5 max-h-[70vh] overflow-y-auto">
            <div>
              <h4 className="mb-2 text-xs font-bold uppercase tracking-wider text-gray-500">
                Operadores / Miembros de equipo ({teamMembers.length})
              </h4>
              {activityLoading ? (
                <p className="text-xs text-gray-400">Cargando...</p>
              ) : teamMembers.length === 0 ? (
                <p className="rounded-lg border border-dashed border-gray-200 p-3 text-xs text-gray-500 dark:border-gray-800">
                  Este workspace no tiene miembros invitados.
                </p>
              ) : (
                <div className="divide-y divide-gray-200 rounded-lg border border-gray-200 dark:divide-gray-800 dark:border-gray-800">
                  {teamMembers.map((m) => (
                    <div key={m.id} className="flex items-center justify-between px-3 py-2.5 text-xs">
                      <div>
                        <div className="font-semibold text-gray-900 dark:text-white">{m.name}</div>
                        <div className="text-[11px] text-gray-500">
                          {m.email} · {m.hasPassword ? "Activo" : "Sin contraseña"}
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={pwdLoading}
                        onClick={() => handleResetMemberPassword(m.id, m.email)}
                        className="inline-flex items-center gap-1 rounded-lg border border-[#0099ff]/30 bg-[#0099ff]/10 px-2.5 py-1 text-[11px] font-semibold text-[#0099ff] hover:bg-[#0099ff]/20 cursor-pointer"
                      >
                        <Mail className="size-3" />
                        <span>Enviar acceso</span>
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div>
              <h4 className="mb-2 text-xs font-bold uppercase tracking-wider text-gray-500">
                Cuentas de LinkedIn conectadas ({linkedinAccounts.length})
              </h4>
              {linkedinAccounts.length === 0 ? (
                <p className="rounded-lg border border-dashed border-gray-200 p-3 text-xs text-gray-500 dark:border-gray-800">
                  Sin cuentas de LinkedIn conectadas aún.
                </p>
              ) : (
                <div className="divide-y divide-gray-200 rounded-lg border border-gray-200 dark:divide-gray-800 dark:border-gray-800">
                  {linkedinAccounts.map((acc) => (
                    <div key={acc.id} className="flex items-center justify-between px-3 py-2 text-xs">
                      <span className="font-medium text-gray-900 dark:text-white">{acc.name}</span>
                      <span className="rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-600">
                        {acc.status}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="flex justify-end border-t border-gray-200 pt-3 dark:border-gray-800">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-gray-200 px-4 py-2 text-xs font-medium text-gray-600 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-400 cursor-pointer"
              >
                Cerrar
              </button>
            </div>
          </div>
        ) : (
          <div className="px-6 pb-6 pt-2 space-y-5">
            {/* Estado de contraseña */}
            <div className="flex items-center justify-between rounded-xl border border-gray-200 bg-gray-50 p-3.5 dark:border-gray-800 dark:bg-gray-800/50">
              <div className="flex items-center gap-2.5">
                <KeyRound className={`size-5 ${hasPassword ? "text-emerald-500" : "text-amber-500"}`} />
                <div>
                  <p className="text-xs font-semibold text-gray-900 dark:text-white">
                    {hasPassword ? "Contraseña configurada" : "Sin contraseña configurada"}
                  </p>
                  <p className="text-[11px] text-gray-500 dark:text-gray-400">
                    {hasPassword
                      ? "El usuario puede iniciar sesión con su correo y contraseña."
                      : "Asigna una contraseña abajo o genera un enlace de reseteo para el usuario."}
                  </p>
                </div>
              </div>
              {hasPassword && !isSuper && (
                <button
                  type="button"
                  disabled={pwdLoading}
                  onClick={handleClearPassword}
                  className="inline-flex items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-[11px] font-medium text-rose-600 hover:bg-rose-500/20 dark:text-rose-400 cursor-pointer"
                >
                  <Trash2 className="size-3.5" />
                  <span>Quitar</span>
                </button>
              )}
            </div>

            {/* 1. Cambiar contraseña directamente */}
            <div className="space-y-2.5 rounded-xl border border-gray-200 p-4 dark:border-gray-800">
              <p className="text-xs font-bold text-gray-900 dark:text-white">
                1. Establecer nueva contraseña directamente
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative flex-1 min-w-[200px]">
                  <input
                    type={showPassword ? "text" : "password"}
                    placeholder="Mínimo 8 caracteres..."
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    className={`${inputCls} pr-9 font-mono`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const pwd = generateStrongPassword(14);
                    setNewPassword(pwd);
                    setShowPassword(true);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3 py-2 text-xs font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-200 cursor-pointer"
                >
                  <RefreshCw className="size-3.5" />
                  <span>Generar</span>
                </button>
                {newPassword && (
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(newPassword).catch(() => {});
                      setCopiedPwd(true);
                      setTimeout(() => setCopiedPwd(false), 1800);
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-gray-300 bg-white px-2.5 py-2 text-xs font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-200 cursor-pointer"
                  >
                    {copiedPwd ? <Check className="size-3.5 text-emerald-500" /> : <Copy className="size-3.5" />}
                    <span>{copiedPwd ? "Copiada" : "Copiar"}</span>
                  </button>
                )}
              </div>
              <div className="pt-1">
                <button
                  type="button"
                  disabled={pwdLoading || newPassword.trim().length < 8}
                  onClick={handleSetPassword}
                  className="rounded-lg bg-[#0099ff] px-4 py-2 text-xs font-semibold text-white hover:bg-[#0088e6] disabled:opacity-50 cursor-pointer"
                >
                  {pwdLoading ? "Actualizando..." : "Guardar nueva contraseña"}
                </button>
              </div>
            </div>

            {/* 2. Generar / Enviar enlace de reseteo */}
            <div className="space-y-2.5 rounded-xl border border-gray-200 p-4 dark:border-gray-800">
              <p className="text-xs font-bold text-gray-900 dark:text-white">
                2. Enviar o generar enlace de reseteo de contraseña (válido 24h)
              </p>
              <label className="flex items-center gap-2 text-xs text-gray-600 dark:text-gray-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={sendResetEmail}
                  onChange={(e) => setSendResetEmail(e.target.checked)}
                  className="rounded border-gray-300 text-[#0099ff] focus:ring-[#0099ff]"
                />
                <span>Intentar enviar automáticamente por correo a {user.email}</span>
              </label>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={pwdLoading}
                  onClick={handleGenerateResetLink}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#0099ff]/40 bg-[#0099ff]/10 px-4 py-2 text-xs font-semibold text-[#0070cc] hover:bg-[#0099ff]/20 dark:text-[#70c4ff] disabled:opacity-50 cursor-pointer"
                >
                  <Link2 className="size-3.5" />
                  <span>{pwdLoading ? "Generando..." : "Generar enlace de reseteo (24h)"}</span>
                </button>
                <button
                  type="button"
                  disabled={pwdLoading}
                  onClick={handleSendWelcomeEmail}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-4 py-2 text-xs font-semibold text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300 disabled:opacity-50 cursor-pointer"
                >
                  <Link2 className="size-3.5" />
                  <span>{pwdLoading ? "Enviando..." : "Enviar bienvenida / activación (72h)"}</span>
                </button>
              </div>

              {resetUrl && (
                <div className="mt-2 flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-2.5">
                  <input
                    type="text"
                    readOnly
                    value={resetUrl}
                    className="flex-1 bg-transparent text-[11px] font-mono text-gray-800 dark:text-gray-200 outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(resetUrl).catch(() => {});
                      setCopiedLink(true);
                      setTimeout(() => setCopiedLink(false), 1800);
                    }}
                    className="inline-flex items-center gap-1 rounded-md bg-emerald-600 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-emerald-700 cursor-pointer shrink-0"
                  >
                    {copiedLink ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
                    <span>{copiedLink ? "Copiado" : "Copiar enlace"}</span>
                  </button>
                </div>
              )}
            </div>

            <div className="flex justify-end border-t border-gray-200 pt-3 dark:border-gray-800">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-gray-200 px-4 py-2 text-xs font-medium text-gray-600 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-400 cursor-pointer"
              >
                Cerrar
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
