"use client";
import { useTranslations } from "next-intl";

import React, { useState, useEffect, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import PageBreadcrumb from "@/components/common/PageBreadCrumb";
import {
  Building2,
  Mail,
  Clock,
  Calendar,
  Webhook,
  Save,
  CheckCircle2,
  Globe,
  Bell,
  Shield,
  Layers,
  Key,
  ShieldCheck,
  Copy,
  RefreshCw,
  Check,
  Lock,
  Laptop,
  Eye,
  EyeOff,
  Sliders,
} from "lucide-react";
import { useAuth } from "@/context/AuthContext";

function SettingsContent() {
  const t = useTranslations("settings");
  const searchParams = useSearchParams();
  const initialTab = searchParams.get("tab") === "api-security" ? "api_security" : "workspace";

  const { currentUser, refreshUserData } = useAuth();
  const isMember = currentUser.role === "member";

  const [activeTab, setActiveTab] = useState<"workspace" | "api_security">(initialTab);

  // Estados de Workspace
  const workspaceKey = currentUser.id || "workspace_default";
  const [companyName, setCompanyName] = useState("InhubFlow Workspace");
  const [billingEmail, setBillingEmail] = useState(currentUser.email || "");
  const [timezone, setTimezone] = useState("America/Sao_Paulo");
  const [workingStart, setWorkingStart] = useState("09:00");
  const [workingEnd, setWorkingEnd] = useState("18:00");
  const [workingDays, setWorkingDays] = useState(["1", "2", "3", "4", "5"]); // Mon-Fri
  const [webhookUrl, setWebhookUrl] = useState("");
  const [notifyOnReply, setNotifyOnReply] = useState(true);
  const [notifyOnMeeting, setNotifyOnMeeting] = useState(true);

  // Estados de API & Seguridad
  const [apiKey, setApiKey] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [copied, setCopied] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [sessionLabel, setSessionLabel] = useState("Navegador Web • Sesión actual");

  // Estados de Cambio de Contraseña
  const [currentPwd, setCurrentPwd] = useState("");
  const [newPwd, setNewPwd] = useState("");
  const [confirmPwd, setConfirmPwd] = useState("");
  const [changingPwd, setChangingPwd] = useState(false);
  const [pwdFeedback, setPwdFeedback] = useState<{ ok: boolean; text: string } | null>(null);

  const [notice, setNotice] = useState<string | null>(null);
  const [noticeTone, setNoticeTone] = useState<"success" | "error">("success");

  const showNotice = (text: string, tone: "success" | "error" = "success", durationMs = 3500) => {
    setNoticeTone(tone);
    setNotice(text);
    setTimeout(() => setNotice(null), durationMs);
  };

  useEffect(() => {
    if (typeof navigator !== "undefined") {
      const ua = navigator.userAgent;
      const os = ua.includes("Windows")
        ? "Windows PC"
        : ua.includes("Mac")
          ? "macOS"
          : ua.includes("Linux")
            ? "Linux"
            : "Dispositivo Web";
      const browser = ua.includes("Edg/")
        ? "Microsoft Edge"
        : ua.includes("Chrome/")
          ? "Google Chrome"
          : ua.includes("Firefox/")
            ? "Mozilla Firefox"
            : ua.includes("Safari/")
              ? "Safari"
              : "Navegador";
      setSessionLabel(`${os} • ${browser} (Esta sesión)`);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    const localCacheKey = `inhubflow_workspace_settings_${workspaceKey}`;
    try {
      const cached = localStorage.getItem(localCacheKey);
      if (cached) {
        const parsed = JSON.parse(cached);
        if (parsed.companyName) setCompanyName(parsed.companyName);
        if (typeof parsed.billingEmail === "string") setBillingEmail(parsed.billingEmail);
        if (parsed.timezone) setTimezone(parsed.timezone);
        if (parsed.workingStart) setWorkingStart(parsed.workingStart);
        if (parsed.workingEnd) setWorkingEnd(parsed.workingEnd);
        if (Array.isArray(parsed.workingDays)) setWorkingDays(parsed.workingDays);
        if (typeof parsed.webhookUrl === "string") setWebhookUrl(parsed.webhookUrl);
        if (typeof parsed.notifyOnReply === "boolean") setNotifyOnReply(parsed.notifyOnReply);
        if (typeof parsed.notifyOnMeeting === "boolean") setNotifyOnMeeting(parsed.notifyOnMeeting);
        if (parsed.apiKey) setApiKey(parsed.apiKey);
      } else if (currentUser.companyName) {
        setCompanyName(currentUser.companyName);
      }
    } catch {
      if (currentUser.companyName) setCompanyName(currentUser.companyName);
    }

    fetch(`/api/settings?workspaceId=${encodeURIComponent(workspaceKey)}`)
      .then((res) => res.json())
      .then((data) => {
        if (cancelled || !data?.ok || !data.settings) return;
        const s = data.settings;
        setCompanyName(s.companyName || currentUser.companyName || "InhubFlow Workspace");
        setBillingEmail(s.billingEmail ?? currentUser.email ?? "");
        setTimezone(s.timezone || "America/Sao_Paulo");
        setWorkingStart(s.workingStart || "09:00");
        setWorkingEnd(s.workingEnd || "18:00");
        if (Array.isArray(s.workingDays)) setWorkingDays(s.workingDays);
        setWebhookUrl(s.webhookUrl ?? "");
        setNotifyOnReply(Boolean(s.notifyOnReply));
        setNotifyOnMeeting(Boolean(s.notifyOnMeeting));
        if (s.apiKey) setApiKey(s.apiKey);
        try {
          localStorage.setItem(localCacheKey, JSON.stringify(s));
        } catch {}
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [workspaceKey, currentUser.companyName, currentUser.email]);

  useEffect(() => {
    const tabParam = searchParams.get("tab");
    if (tabParam === "api-security") {
      setActiveTab("api_security");
    }
  }, [searchParams]);

  const handleSaveWorkspace = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSaving(true);
    const payload = {
      workspaceId: workspaceKey,
      companyName,
      billingEmail,
      timezone,
      workingStart,
      workingEnd,
      workingDays,
      webhookUrl,
      notifyOnReply,
      notifyOnMeeting,
    };
    try {
      const res = await fetch("/api/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok || !data?.ok) {
        throw new Error(data?.error || "No se pudo guardar la configuración del workspace.");
      }
      if (data.settings) {
        try {
          localStorage.setItem(
            `inhubflow_workspace_settings_${workspaceKey}`,
            JSON.stringify(data.settings)
          );
        } catch {}
      }
      refreshUserData();
      showNotice(t("noticeSaved"), "success", 3500);
    } catch (err) {
      showNotice(
        err instanceof Error ? err.message : "Error de red al guardar la configuración.",
        "error",
        4500
      );
    } finally {
      setIsSaving(false);
    }
  };

  const handleCopyKey = () => {
    if (!apiKey) return;
    navigator.clipboard.writeText(apiKey);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleRegenerateKey = async () => {
    if (confirm(t("apiKeyRegenerateConfirm"))) {
      try {
        const res = await fetch("/api/settings", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ workspaceId: workspaceKey, action: "regenerate_api_key" }),
        });
        const data = await res.json();
        if (res.ok && data?.ok && data.settings?.apiKey) {
          setApiKey(data.settings.apiKey);
          try {
            localStorage.setItem(
              `inhubflow_workspace_settings_${workspaceKey}`,
              JSON.stringify(data.settings)
            );
          } catch {}
          showNotice(t("apiKeyRegeneratedNotice"), "success", 3000);
          return;
        }
      } catch {}
      showNotice(t("apiKeyRegenerateError"), "error", 3500);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setPwdFeedback(null);
    if (newPwd.length < 8) {
      setPwdFeedback({ ok: false, text: "La nueva contraseña debe tener al menos 8 caracteres." });
      return;
    }
    if (newPwd !== confirmPwd) {
      setPwdFeedback({ ok: false, text: "Las contraseñas nuevas no coinciden." });
      return;
    }
    setChangingPwd(true);
    try {
      const res = await fetch("/api/auth/change-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword: currentPwd, newPassword: newPwd }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        setPwdFeedback({ ok: false, text: data.error || "No se pudo cambiar la contraseña." });
        return;
      }
      setCurrentPwd("");
      setNewPwd("");
      setConfirmPwd("");
      setPwdFeedback({ ok: true, text: "Contraseña actualizada correctamente." });
    } catch {
      setPwdFeedback({ ok: false, text: "Error de red al cambiar la contraseña." });
    } finally {
      setChangingPwd(false);
    }
  };

  const toggleDay = (day: string) => {
    if (workingDays.includes(day)) {
      setWorkingDays(workingDays.filter((d) => d !== day));
    } else {
      setWorkingDays([...workingDays, day]);
    }
  };

  return (
    <div className="w-full space-y-6">
      <PageBreadcrumb pageTitle={t("breadcrumbTitle")} />

      {notice && (
        <div
          className={`flex items-center gap-2 rounded-lg border p-3.5 text-sm font-medium ${
            noticeTone === "error"
              ? "border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-400"
              : "border-emerald-500/20 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400"
          }`}
        >
          <CheckCircle2 className="size-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {/* Selector de Pestañas Unificado: Workspace vs API & Seguridad */}
      <div className="flex border-b border-gray-300 dark:border-gray-800">
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setActiveTab("workspace")}
            className={`inline-flex items-center gap-2 border-b-2 px-4 py-3 text-sm font-medium transition-colors ${
              activeTab === "workspace"
                ? "border-[#0099ff] text-[#0099ff]"
                : "border-transparent text-gray-500 hover:border-gray-300 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200"
            }`}
          >
            <Building2 className="size-4" />
            <span>{t("tabWorkspace")}</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("api_security")}
            className={`inline-flex items-center gap-2 border-b-2 px-4 py-3 text-sm font-medium transition-colors ${
              activeTab === "api_security"
                ? "border-[#0099ff] text-[#0099ff]"
                : "border-transparent text-gray-500 hover:border-gray-300 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200"
            }`}
          >
            <Key className="size-4" />
            <span>{t("tabApiSecurity")}</span>
          </button>
        </div>
      </div>

      {/* ── TAB 1: WORKSPACE ── */}
      {activeTab === "workspace" && (
        <form onSubmit={handleSaveWorkspace} className="space-y-6">
          {/* Identidad de la Empresa */}
          <div className="rounded-lg border border-gray-300 bg-white p-6 shadow-theme-xs dark:border-gray-800 dark:bg-gray-900">
            <div className="flex items-center gap-3 border-b border-gray-300 pb-4 dark:border-gray-800">
              <div className="flex size-10 items-center justify-center rounded-lg bg-[#0099ff]/10 text-[#0099ff]">
                <Building2 className="size-5" />
              </div>
              <div>
                <h3 className="text-base font-medium text-gray-800 dark:text-white/90">
                  {t("orgData")}
                </h3>
                <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
                  {t("orgDataDesc")}
                </p>
              </div>
            </div>

            <div className="mt-5 grid grid-cols-1 gap-5 md:grid-cols-2">
              <div>
                <label className="text-xs font-semibold text-gray-700 dark:text-gray-300">
                  {t("companyName")}
                </label>
                <input
                  type="text"
                  required
                  disabled={isMember}
                  value={companyName}
                  onChange={(e) => setCompanyName(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-gray-300 bg-white p-2.5 text-xs text-gray-900 focus:outline-hidden disabled:bg-gray-50 dark:border-gray-800 dark:bg-gray-950 dark:text-white"
                />
              </div>

              <div>
                <label className="text-xs font-semibold text-gray-700 dark:text-gray-300">
                  {t("billingEmail")}
                </label>
                <input
                  type="email"
                  required
                  disabled={isMember}
                  value={billingEmail}
                  onChange={(e) => setBillingEmail(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-gray-300 bg-white p-2.5 text-xs text-gray-900 focus:outline-hidden disabled:bg-gray-50 dark:border-gray-800 dark:bg-gray-950 dark:text-white"
                />
              </div>
            </div>
          </div>

          {/* Zona Horaria y Horario Laboral */}
          <div className="rounded-lg border border-gray-300 bg-white p-6 shadow-theme-xs dark:border-gray-800 dark:bg-gray-900">
            <div className="flex items-center gap-3 border-b border-gray-300 pb-4 dark:border-gray-800">
              <div className="flex size-10 items-center justify-center rounded-lg bg-purple-500/10 text-purple-600">
                <Clock className="size-5" />
              </div>
              <div>
                <h3 className="text-base font-medium text-gray-800 dark:text-white/90">
                  {t("pacingWindow")}
                </h3>
                <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
                  {t("pacingWindowDesc")}
                </p>
              </div>
            </div>

            <div className="mt-5 grid grid-cols-1 gap-5 md:grid-cols-3">
              <div>
                <label className="text-xs font-semibold text-gray-700 dark:text-gray-300">
                  {t("teamTimezone")}
                </label>
                <select
                  disabled={isMember}
                  value={timezone}
                  onChange={(e) => setTimezone(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-gray-300 bg-white p-2.5 text-xs text-gray-900 focus:outline-hidden disabled:bg-gray-50 dark:border-gray-800 dark:bg-gray-950 dark:text-white"
                >
                  <option value="America/Santiago">Santiago, Chile (GMT-3)</option>
                  <option value="America/Bogota">Bogotá / Lima (GMT-5)</option>
                  <option value="America/Mexico_City">Ciudad de México (GMT-6)</option>
                  <option value="America/Argentina/Buenos_Aires">Buenos Aires (GMT-3)</option>
                  <option value="America/Sao_Paulo">São Paulo, Brasil (GMT-3)</option>
                  <option value="Europe/Madrid">Madrid, España (GMT+1)</option>
                  <option value="America/New_York">Nueva York (GMT-4)</option>
                </select>
              </div>

              <div>
                <label className="text-xs font-semibold text-gray-700 dark:text-gray-300">
                  {t("sendStart")}
                </label>
                <input
                  type="time"
                  disabled={isMember}
                  value={workingStart}
                  onChange={(e) => setWorkingStart(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-gray-300 bg-white p-2.5 text-xs text-gray-900 focus:outline-hidden disabled:bg-gray-50 dark:border-gray-800 dark:bg-gray-950 dark:text-white"
                />
              </div>

              <div>
                <label className="text-xs font-semibold text-gray-700 dark:text-gray-300">
                  {t("sendEnd")}
                </label>
                <input
                  type="time"
                  disabled={isMember}
                  value={workingEnd}
                  onChange={(e) => setWorkingEnd(e.target.value)}
                  className="mt-1.5 w-full rounded-lg border border-gray-300 bg-white p-2.5 text-xs text-gray-900 focus:outline-hidden disabled:bg-gray-50 dark:border-gray-800 dark:bg-gray-950 dark:text-white"
                />
              </div>
            </div>

            <div className="mt-5">
              <label className="text-xs font-semibold text-gray-700 dark:text-gray-300">
                {t("enabledDays")}
              </label>
              <div className="mt-2 flex flex-wrap gap-2">
                {[
                  { id: "1", label: "Lunes" },
                  { id: "2", label: "Martes" },
                  { id: "3", label: "Miércoles" },
                  { id: "4", label: "Jueves" },
                  { id: "5", label: "Viernes" },
                  { id: "6", label: "Sábado" },
                  { id: "0", label: "Domingo" },
                ].map((day) => {
                  const isSelected = workingDays.includes(day.id);
                  return (
                    <button
                      key={day.id}
                      type="button"
                      disabled={isMember}
                      onClick={() => toggleDay(day.id)}
                      className={`rounded-lg px-3.5 py-1.5 text-xs font-semibold transition ${
                        isSelected
                          ? "bg-[#0099ff] text-white"
                          : "border border-gray-300 bg-gray-50 text-gray-600 hover:bg-gray-100 dark:border-gray-800 dark:bg-gray-800 dark:text-gray-400"
                      }`}
                    >
                      {day.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Webhooks & Notificaciones */}
          <div className="rounded-lg border border-gray-300 bg-white p-6 shadow-theme-xs dark:border-gray-800 dark:bg-gray-900">
            <div className="flex items-center gap-3 border-b border-gray-300 pb-4 dark:border-gray-800">
              <div className="flex size-10 items-center justify-center rounded-lg bg-emerald-500/10 text-emerald-600">
                <Webhook className="size-5" />
              </div>
              <div>
                <h3 className="text-base font-medium text-gray-800 dark:text-white/90">
                  {t("webhooks")}
                </h3>
                <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
                  {t("webhooksDesc")}
                </p>
              </div>
            </div>

            <div className="mt-5 space-y-4">
              <div>
                <label className="text-xs font-semibold text-gray-700 dark:text-gray-300">
                  {t("webhookUrl")}
                </label>
                <input
                  type="url"
                  disabled={isMember}
                  value={webhookUrl}
                  onChange={(e) => setWebhookUrl(e.target.value)}
                  placeholder="https://hooks.zapier.com/..."
                  className="mt-1.5 w-full rounded-lg border border-gray-300 bg-white p-2.5 font-mono text-xs text-gray-900 focus:outline-hidden disabled:bg-gray-50 dark:border-gray-800 dark:bg-gray-950 dark:text-white"
                />
              </div>

              <div className="space-y-2 pt-2">
                <label className="flex items-center gap-2.5 text-xs font-medium text-gray-700 dark:text-gray-300">
                  <input
                    type="checkbox"
                    disabled={isMember}
                    checked={notifyOnReply}
                    onChange={(e) => setNotifyOnReply(e.target.checked)}
                    className="size-4 rounded-sm border-gray-300 text-[#0099ff] focus:ring-[#0099ff]"
                  />
                  <span>{t("notifyOnReply")}</span>
                </label>

                <label className="flex items-center gap-2.5 text-xs font-medium text-gray-700 dark:text-gray-300">
                  <input
                    type="checkbox"
                    disabled={isMember}
                    checked={notifyOnMeeting}
                    onChange={(e) => setNotifyOnMeeting(e.target.checked)}
                    className="size-4 rounded-sm border-gray-300 text-[#0099ff] focus:ring-[#0099ff]"
                  />
                  <span>{t("notifyOnMeeting")}</span>
                </label>
              </div>
            </div>
          </div>

          {!isMember && (
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={isSaving}
                className="inline-flex items-center gap-2 rounded-lg bg-[#0099ff] px-5 py-2.5 text-xs font-semibold text-white shadow-theme-xs transition hover:bg-[#0088e6] disabled:opacity-60"
              >
                <Save className="size-4" />
                <span>{t("saveWorkspaceSettings")}</span>
              </button>
            </div>
          )}
        </form>
      )}

      {/* ── TAB 2: CLAVES DE API & SEGURIDAD ── */}
      {activeTab === "api_security" && (
        <div className="space-y-6">
          {/* Claves de API del Workspace */}
          <div className="rounded-lg border border-gray-300 bg-white p-6 shadow-theme-xs dark:border-gray-800 dark:bg-gray-900">
            <div className="flex items-center gap-3 border-b border-gray-300 pb-4 dark:border-gray-800">
              <div className="flex size-10 items-center justify-center rounded-lg bg-[#0099ff]/10 text-[#0099ff]">
                <Key className="size-5" />
              </div>
              <div>
                <h3 className="text-base font-medium text-gray-800 dark:text-white/90">
                  {t("apiKeyTitle")}
                </h3>
                <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
                  {t("apiKeyDesc")}
                </p>
              </div>
            </div>

            <div className="mt-5 space-y-3">
              <label className="text-xs font-semibold text-gray-700 dark:text-gray-300">
                {t("apiKeySecret")}
              </label>
              <div className="flex items-center gap-2">
                <div className="relative flex-1">
                  <input
                    type={showKey ? "text" : "password"}
                    readOnly
                    value={apiKey}
                    className="w-full rounded-lg border border-gray-300 bg-gray-50 p-2.5 font-mono text-xs text-gray-900 focus:outline-hidden dark:border-gray-800 dark:bg-gray-950 dark:text-gray-200"
                  />
                  <button
                    type="button"
                    onClick={() => setShowKey(!showKey)}
                    className="absolute top-1/2 right-3 -translate-y-1/2 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"
                  >
                    {showKey ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                  </button>
                </div>

                <button
                  type="button"
                  onClick={handleCopyKey}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 px-3.5 py-2.5 text-xs font-medium text-gray-700 transition hover:bg-gray-50 dark:border-gray-800 dark:text-gray-200 dark:hover:bg-gray-800"
                >
                  {copied ? <Check className="size-4 text-emerald-500" /> : <Copy className="size-4" />}
                  <span>{copied ? "Copiada" : "Copiar"}</span>
                </button>

                {!isMember && (
                  <button
                    type="button"
                    onClick={handleRegenerateKey}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/20 bg-red-500/10 px-3.5 py-2.5 text-xs font-medium text-red-600 transition hover:bg-red-500/20"
                  >
                    <RefreshCw className="size-4" />
                    <span>Regenerar</span>
                  </button>
                )}
              </div>
              <span className="text-xs text-gray-400">
                {t("apiKeyNotice")}
              </span>
            </div>
          </div>

          {/* Protocolos de Conexión Cloud LinkedIn */}
          <div className="rounded-lg border border-gray-300 bg-white p-6 shadow-theme-xs dark:border-gray-800 dark:bg-gray-900">
            <div className="flex items-center gap-3 border-b border-gray-300 pb-4 dark:border-gray-800">
              <div className="flex size-10 items-center justify-center rounded-lg bg-emerald-500/10 text-emerald-600">
                <ShieldCheck className="size-5" />
              </div>
              <div>
                <h3 className="text-base font-medium text-gray-800 dark:text-white/90">
                  {t("securityTitle")}
                </h3>
                <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
                  {t("securitySubtitle")}
                </p>
              </div>
            </div>

            <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-3 text-xs">
              <div className="rounded-lg border border-gray-300 bg-gray-50/50 p-4 dark:border-gray-800 dark:bg-gray-800/40">
                <span className="text-base font-medium text-gray-800 dark:text-white/90">
                  {t("sec1Title")}
                </span>
                <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
                  {t("sec1Desc")}
                </p>
              </div>

              <div className="rounded-lg border border-gray-300 bg-gray-50/50 p-4 dark:border-gray-800 dark:bg-gray-800/40">
                <span className="text-base font-medium text-gray-800 dark:text-white/90">
                  {t("sec2Title")}
                </span>
                <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
                  {t("sec2Desc")}
                </p>
              </div>

              <div className="rounded-lg border border-gray-300 bg-gray-50/50 p-4 dark:border-gray-800 dark:bg-gray-800/40">
                <span className="text-base font-medium text-gray-800 dark:text-white/90">
                  {t("sec3Title")}
                </span>
                <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
                  {t("sec3Desc")}
                </p>
              </div>
            </div>
          </div>

          {/* Cambiar contraseña de acceso */}
          <form
            onSubmit={handleChangePassword}
            className="rounded-lg border border-gray-300 bg-white p-6 shadow-theme-xs dark:border-gray-800 dark:bg-gray-900"
          >
            <div className="flex items-center gap-3 border-b border-gray-300 pb-4 dark:border-gray-800">
              <div className="flex size-10 items-center justify-center rounded-lg bg-amber-500/10 text-amber-600">
                <Lock className="size-5" />
              </div>
              <div>
                <h3 className="text-base font-medium text-gray-800 dark:text-white/90">
                  Cambiar contraseña de acceso
                </h3>
                <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
                  Actualiza tu contraseña personal para iniciar sesión en InhubFlow.
                </p>
              </div>
            </div>

            {pwdFeedback && (
              <div
                className={`mt-4 rounded-lg border px-3.5 py-2.5 text-xs font-medium ${
                  pwdFeedback.ok
                    ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                    : "border-rose-500/30 bg-rose-500/10 text-rose-600 dark:text-rose-400"
                }`}
              >
                {pwdFeedback.text}
              </div>
            )}

            <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-3">
              <div>
                <label className="text-xs font-semibold text-gray-700 dark:text-gray-300">
                  Contraseña actual
                </label>
                <input
                  type="password"
                  value={currentPwd}
                  onChange={(e) => setCurrentPwd(e.target.value)}
                  placeholder="••••••••"
                  className="mt-1.5 w-full rounded-lg border border-gray-300 bg-white p-2.5 text-xs text-gray-900 focus:outline-hidden dark:border-gray-800 dark:bg-gray-950 dark:text-white"
                />
              </div>
              <div>
                <label className="text-xs font-semibold text-gray-700 dark:text-gray-300">
                  Nueva contraseña (mín. 8)
                </label>
                <input
                  type="password"
                  required
                  value={newPwd}
                  onChange={(e) => setNewPwd(e.target.value)}
                  placeholder="••••••••"
                  className="mt-1.5 w-full rounded-lg border border-gray-300 bg-white p-2.5 text-xs text-gray-900 focus:outline-hidden dark:border-gray-800 dark:bg-gray-950 dark:text-white"
                />
              </div>
              <div>
                <label className="text-xs font-semibold text-gray-700 dark:text-gray-300">
                  Confirmar nueva contraseña
                </label>
                <input
                  type="password"
                  required
                  value={confirmPwd}
                  onChange={(e) => setConfirmPwd(e.target.value)}
                  placeholder="••••••••"
                  className="mt-1.5 w-full rounded-lg border border-gray-300 bg-white p-2.5 text-xs text-gray-900 focus:outline-hidden dark:border-gray-800 dark:bg-gray-950 dark:text-white"
                />
              </div>
            </div>

            <div className="mt-4 flex justify-end">
              <button
                type="submit"
                disabled={changingPwd}
                className="inline-flex items-center gap-2 rounded-lg bg-[#0099ff] px-4 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-[#0088e6] disabled:opacity-60 cursor-pointer"
              >
                <Save className="size-3.5" />
                <span>{changingPwd ? "Actualizando..." : "Actualizar contraseña"}</span>
              </button>
            </div>
          </form>

          {/* Sesiones Activas */}
          <div className="rounded-lg border border-gray-300 bg-white p-6 shadow-theme-xs dark:border-gray-800 dark:bg-gray-900">
            <h3 className="text-base font-medium text-gray-800 dark:text-white/90">
              {t("activeSessionsTitle")}
            </h3>
            <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
              {t("activeSessionsDesc")}
            </p>

            <div className="mt-4 divide-y divide-gray-300 dark:divide-gray-800 text-xs">
              <div className="flex items-center justify-between py-3">
                <div className="flex items-center gap-3">
                  <Laptop className="size-5 text-[#0099ff]" />
                  <div>
                    <div className="font-semibold text-gray-900 dark:text-white">
                      {sessionLabel}
                    </div>
                    <div className="text-gray-400">
                      {currentUser.email || currentUser.name} • Zona horaria: {timezone}
                    </div>
                  </div>
                </div>
                <span className="rounded-full bg-emerald-500/10 px-2.5 py-0.5 text-xs font-semibold text-emerald-600">
                  ACTIVA AHORA
                </span>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default function WorkspaceSettingsPage() {
  return (
    <Suspense fallback={<div className="p-6 text-xs text-gray-500">Cargando configuración...</div>}>
      <SettingsContent />
    </Suspense>
  );
}
