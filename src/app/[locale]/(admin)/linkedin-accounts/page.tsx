"use client";
import { useTranslations } from "next-intl";

import { useEffect, useState, useMemo } from "react";
import { Link } from "@/i18n/navigation";
import PageBreadcrumb from "@/components/common/PageBreadCrumb";
import LinkedInAccountCard from "@/components/unipile/LinkedInAccountCard";
import ConnectLinkedInModal from "@/components/unipile/ConnectLinkedInModal";
import ConfigureAccountLimitsModal from "@/components/unipile/ConfigureAccountLimitsModal";
import ProfileOptimizerView from "@/components/viral-posts/ProfileOptimizerView";
import SlotsCapacityCard from "@/components/saas/SlotsCapacityCard";
import PlanUpgradeModal from "@/components/saas/PlanUpgradeModal";
import { useAuth } from "@/context/AuthContext";
import {
  getStoredAccounts,
  getVisibleAccountsForUser,
  getActiveAccountId,
  setActiveAccountId,
  addStoredAccount,
  updateStoredAccount,
  removeStoredAccount,
  updateStoredAccountStatus,
  accountMatchesUser,
  isAccountDeleted,
} from "@/lib/unipile/store";
import { updateSubscriber } from "@/lib/saas/store";
import type { ConnectedLinkedInAccount } from "@/lib/unipile/types";
import {
  Plus,
  ShieldCheck,
  RefreshCw,
  Server,
  Activity,
  CheckCircle2,
  AlertTriangle,
  Info,
  Filter,
  Lock,
  Sliders,
  UserCheck,
  Sparkles,
} from "lucide-react";

export default function LinkedInAccountsPage() {
  const t = useTranslations("accounts");
  const { currentUser, capacity, isSuperAdmin, canConnectAccount, refreshUserData } = useAuth();
  const [accounts, setAccounts] = useState<ConnectedLinkedInAccount[]>([]);
  const [activeId, setActiveId] = useState<string>("");
  const [activeSection, setActiveSection] = useState<"accounts" | "optimizer">("accounts");
  const [optimizerAccountId, setOptimizerAccountId] = useState<string>("");
  const [filterMode, setFilterMode] = useState<"all" | "mine" | "team">("all");
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [modalInitialAccount, setModalInitialAccount] = useState<ConnectedLinkedInAccount | null>(null);
  const [modalInitialStep, setModalInitialStep] = useState<1 | 2>(1);
  const [autoConnectPayload, setAutoConnectPayload] = useState<{ accessToken: string; premiumToken?: string; userAgent?: string } | null>(null);
  const [isUpgradeModalOpen, setIsUpgradeModalOpen] = useState(false);
  const [editingLimitsAccount, setEditingLimitsAccount] = useState<ConnectedLinkedInAccount | null>(null);
  const [isLimitsModalOpen, setIsLimitsModalOpen] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [unipileStatus, setUnipileStatus] = useState<{
    configured: boolean;
    mode: "live" | "demo" | "expired" | "sandbox" | "error";
    dsn?: string;
    isExpired?: boolean;
    accountEmail?: string;
    trialNotice?: string;
  } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const isTeamMember = currentUser.role === "member";
  const isClientAdmin = currentUser.role === "client_admin" || isSuperAdmin;

  // Cargar cuentas filtradas según el rol del usuario actual y sincronizar con Unipile
  useEffect(() => {
    const loadedAccounts = getVisibleAccountsForUser(currentUser);
    setAccounts(loadedAccounts);
    if (loadedAccounts.length > 0 && !loadedAccounts.some((a) => a.id === activeId)) {
      setActiveId(loadedAccounts[0].id);
    }

    // Hidratar primero desde SQLite (/api/accounts) para preservar límites e idioma entre sesiones
    fetch("/api/accounts")
      .then((res) => res.json())
      .then((data) => {
        if (data?.ok && Array.isArray(data.accounts) && data.accounts.length > 0) {
          data.accounts.forEach((savedAcc: ConnectedLinkedInAccount) => {
            if (!isAccountDeleted(savedAcc.id, savedAcc.unipileAccountId)) {
              addStoredAccount(savedAcc);
            }
          });
          const refreshed = getVisibleAccountsForUser(currentUser);
          setAccounts(refreshed);
          const currentActive = getActiveAccountId();
          const targetActive = refreshed.find((a) => a.id === currentActive) || refreshed[0];
          if (targetActive) {
            setActiveId(targetActive.id);
            setActiveAccountId(targetActive.id);
          }
        }
      })
      .catch(() => {});

    // Consultar estado de Unipile
    fetch("/api/unipile/status")
      .then((res) => res.json())
      .then((data) => {
        setUnipileStatus(data);
      })
      .catch(() => {
        setUnipileStatus({ configured: false, mode: "demo" });
      });

    // Sincronización automática silenciosa al montar la página
    fetch("/api/unipile/accounts")
      .then((res) => res.json())
      .then((data) => {
        if (data.isExpired || !data.configured) {
          // Si Unipile expiró (401) o no está configurado, marcar las cuentas locales en CREDENTIALS
          const currentList = getVisibleAccountsForUser(currentUser);
          currentList.forEach((acc) => {
            updateStoredAccountStatus(acc.id, "CREDENTIALS");
          });
          const refreshed = getVisibleAccountsForUser(currentUser);
          setAccounts(refreshed);
          return;
        }

        if (data.accounts && Array.isArray(data.accounts) && data.accounts.length > 0) {
          data.accounts.forEach((remoteAcc: ConnectedLinkedInAccount) => {
            if (!isAccountDeleted(remoteAcc.id, remoteAcc.unipileAccountId)) {
              addStoredAccount(remoteAcc);
            }
          });
          const refreshed = getVisibleAccountsForUser(currentUser);
          setAccounts(refreshed);
          fetch("/api/accounts", {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ accounts: refreshed }),
          }).catch(() => {});
          const currentActive = getActiveAccountId();
          const targetActive = refreshed.find((a) => a.id === currentActive) || refreshed[0];
          if (targetActive) {
            setActiveId(targetActive.id);
            setActiveAccountId(targetActive.id);
          }
        }
      })
      .catch((err) => {
        console.warn("[linkedin-accounts] Sincronización inicial silenciosa:", err);
      });

    // Escuchar evento postMessage cuando el usuario termine la autenticación en ventana emergente
    const handleCallbackMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (event.data?.type === "LINKEDIN_AUTH_SUCCESS") {
        handleSyncAll();
      }
    };
    window.addEventListener("message", handleCallbackMessage);
    return () => window.removeEventListener("message", handleCallbackMessage);
  }, [currentUser]);

  // Escuchar evento de 1-Clic emitido por la extensión InhubFlow Connect
  useEffect(() => {
    interface ExtensionPayload {
      accessToken?: string;
      liAt?: string;
      premiumToken?: string;
      liA?: string;
      userAgent?: string;
      source?: string;
      type?: string;
    }

    const handleAutoConnectTrigger = (event: Event | MessageEvent) => {
      let payload: ExtensionPayload | null = null;
      if ("detail" in event && (event as CustomEvent).detail) {
        payload = (event as CustomEvent).detail;
      } else if ("data" in event && (event as MessageEvent).data) {
        const msgEvent = event as MessageEvent;
        if (msgEvent.origin !== window.location.origin) return;
        const msg = msgEvent.data;
        if (msg && msg.source === "INHUBFLOW_EXTENSION" && (msg.type === "AUTOCONNECT" || msg.type === "INHUBFLOW_AUTOCONNECT")) {
          payload = msg;
        }
      }

      if (!payload) return;

      const token = payload.accessToken || payload.liAt;
      if (!token) return;

      // Abrir o actualizar modal directamente en Paso 2 de conexión
      setAutoConnectPayload({
        accessToken: token.trim(),
        premiumToken: payload.premiumToken || payload.liA,
        userAgent: payload.userAgent,
      });
      setModalInitialAccount(null);
      setModalInitialStep(2);
      setIsModalOpen(true);
    };

    window.addEventListener("INHUBFLOW_AUTOCONNECT_EVENT", handleAutoConnectTrigger as EventListener);
    document.addEventListener("INHUBFLOW_AUTOCONNECT_EVENT", handleAutoConnectTrigger as EventListener);
    window.addEventListener("message", handleAutoConnectTrigger);

    // Revisar si vino en sessionStorage guardado por la extensión
    try {
      const storedToken = sessionStorage.getItem("inhubflow_autoconnect_token");
      const storedPrem = sessionStorage.getItem("inhubflow_autoconnect_prema");
      if (storedToken) {
        sessionStorage.removeItem("inhubflow_autoconnect_token");
        sessionStorage.removeItem("inhubflow_autoconnect_prema");
        setAutoConnectPayload({
          accessToken: storedToken.trim(),
          premiumToken: storedPrem || undefined,
        });
        setModalInitialAccount(null);
        setModalInitialStep(2);
        setIsModalOpen(true);
      }
    } catch {}

    return () => {
      window.removeEventListener("INHUBFLOW_AUTOCONNECT_EVENT", handleAutoConnectTrigger as EventListener);
      document.removeEventListener("INHUBFLOW_AUTOCONNECT_EVENT", handleAutoConnectTrigger as EventListener);
      window.removeEventListener("message", handleAutoConnectTrigger);
    };
  }, []);

  const handleSelectActive = (id: string) => {
    setActiveId(id);
    setActiveAccountId(id);
    setNotice(t("noticeActiveUpdated"));
    setTimeout(() => setNotice(null), 3000);
  };

  const handleDisconnect = async (id: string) => {
    if (!confirm(t("confirmDisconnect"))) return;
    const acc = accounts.find((a) => a.id === id);
    const targetRemoteId = acc?.unipileAccountId || id;
    removeStoredAccount(id);
    const visibleAfterRemove = getVisibleAccountsForUser(currentUser);
    setAccounts(visibleAfterRemove);
    setActiveId(visibleAfterRemove[0]?.id || "");
    try {
      await Promise.allSettled([
        fetch(`/api/unipile/accounts/${encodeURIComponent(targetRemoteId)}`, { method: "DELETE" }),
        fetch(
          `/api/accounts?id=${encodeURIComponent(id)}&unipileAccountId=${encodeURIComponent(targetRemoteId)}`,
          { method: "DELETE" }
        ),
      ]);
    } catch {
      // Ignorar error si está en demo
    }
    refreshUserData();
    setNotice(t("noticeDisconnected"));
    setTimeout(() => setNotice(null), 3000);
  };

  const handleReconnect = (id: string) => {
    const acc = accounts.find((a) => a.id === id);
    setModalInitialAccount(acc || null);
    setModalInitialStep(2);
    setIsModalOpen(true);
  };

  const handleSyncAll = async () => {
    setIsSyncing(true);
    try {
      const res = await fetch("/api/unipile/accounts?refresh=1");
      const data = await res.json();
      if (data.isExpired || !data.configured) {
        const visible = getVisibleAccountsForUser(currentUser);
        visible.forEach((acc) => {
          updateStoredAccountStatus(acc.id, "CREDENTIALS");
        });
        const refreshed = getVisibleAccountsForUser(currentUser);
        setAccounts(refreshed);
        setNotice(t("unipileExpiredNotice"));
        return;
      }
      if (data.accounts && Array.isArray(data.accounts)) {
        data.accounts.forEach((remoteAcc: ConnectedLinkedInAccount) => {
          if (!isAccountDeleted(remoteAcc.id, remoteAcc.unipileAccountId)) {
            addStoredAccount(remoteAcc);
          }
        });
        const visible = getVisibleAccountsForUser(currentUser);
        setAccounts(visible);
        if (visible.length > 0 && (!activeId || !visible.some((a) => a.id === activeId))) {
          setActiveId(visible[0].id);
          setActiveAccountId(visible[0].id);
        }
        setNotice(t("noticeSyncCount", { count: data.accounts.length }));
        fetch("/api/accounts", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ accounts: visible }),
        }).catch(() => {});
      } else {
        setNotice(t("noticeSyncSafe"));
      }
    } catch {
      setNotice(t("noticeSyncVerified"));
    } finally {
      setIsSyncing(false);
      setTimeout(() => setNotice(null), 4000);
    }
  };

  const handleConnectClick = () => {
    if (!canConnectAccount && !isSuperAdmin) {
      setIsUpgradeModalOpen(true);
      return;
    }
    setModalInitialAccount(null);
    setModalInitialStep(1);
    setIsModalOpen(true);
  };

  const handleAccountConnected = (newAcc: ConnectedLinkedInAccount) => {
    addStoredAccount(newAcc);
    fetch("/api/accounts", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ account: newAcc }),
    }).catch(() => {});
    const visible = getVisibleAccountsForUser(currentUser);
    setAccounts(visible);
    setActiveId(newAcc.id);
    setActiveAccountId(newAcc.id);
    refreshUserData();
    setNotice(t("noticeAccountConnected", { name: newAcc.name }));
    setTimeout(() => setNotice(null), 4000);
  };

  const handleOpenConfigureLimits = (account: ConnectedLinkedInAccount) => {
    setEditingLimitsAccount(account);
    setIsLimitsModalOpen(true);
  };

  const handleSaveAccountLimits = (updated: ConnectedLinkedInAccount) => {
    updateStoredAccount(updated.id, updated);
    fetch("/api/accounts", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ account: updated }),
    }).catch(() => {});
    if (accountMatchesUser(updated, currentUser)) {
      if (updated.name && updated.name !== currentUser.name) {
        updateSubscriber(currentUser.id, { name: updated.name });
        refreshUserData();
      }
    }
    const visible = getVisibleAccountsForUser(currentUser);
    setAccounts(visible);
    setNotice(t("noticeLimitsSaved", { name: updated.name }));
    setTimeout(() => setNotice(null), 4000);
  };

  const displayedAccounts = useMemo(() => {
    if (filterMode === "mine") {
      return accounts.filter((a: ConnectedLinkedInAccount) => (!a.assignedUserId || a.assignedUserId === currentUser.id));
    }
    if (filterMode === "team") {
      return accounts.filter((a: ConnectedLinkedInAccount) => (a.assignedUserId && a.assignedUserId !== currentUser.id));
    }
    return accounts;
  }, [accounts, filterMode, currentUser]);

  const activeAccount = displayedAccounts.find((a: ConnectedLinkedInAccount) => a.id === activeId) || displayedAccounts[0];
  const optimizerAccount =
    accounts.find((a) => a.id === optimizerAccountId) || activeAccount || accounts[0];

  return (
    <div className="w-full space-y-6">
      <PageBreadcrumb pageTitle={t("breadcrumbTitle")} />

      {/* Selector de sección: Cuentas Conectadas | Optimizador de Perfil IA */}
      <div className="flex border-b border-gray-300 dark:border-gray-800">
        <div className="flex gap-2 overflow-x-auto">
          <button
            type="button"
            onClick={() => setActiveSection("accounts")}
            className={`inline-flex items-center gap-2 border-b-2 px-4 py-3 text-sm font-medium whitespace-nowrap transition-colors ${
              activeSection === "accounts"
                ? "border-[#0099ff] text-[#0099ff]"
                : "border-transparent text-gray-500 hover:border-gray-300 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200"
            }`}
          >
            <ShieldCheck className="size-4" />
            <span>Cuentas Conectadas ({accounts.length})</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setActiveSection("optimizer");
              if (!optimizerAccountId && activeAccount?.id) {
                setOptimizerAccountId(activeAccount.id);
              }
            }}
            className={`inline-flex items-center gap-2 border-b-2 px-4 py-3 text-sm font-medium whitespace-nowrap transition-colors ${
              activeSection === "optimizer"
                ? "border-[#0099ff] text-[#0099ff]"
                : "border-transparent text-gray-500 hover:border-gray-300 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200"
            }`}
          >
            <UserCheck className="size-4" />
            <span>Optimizador de Perfil IA</span>
            <Sparkles className="size-3.5 text-[#0099ff]" />
          </button>
        </div>
      </div>

      {activeSection === "optimizer" ? (
        <div className="space-y-4">
          {accounts.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-gray-200 bg-white px-4 py-3 dark:border-gray-800 dark:bg-gray-900">
              <div className="text-xs text-gray-600 dark:text-gray-300">
                Optimizando el perfil de:{" "}
                <strong className="text-gray-900 dark:text-white">
                  {optimizerAccount?.name || "Cuenta principal"}
                </strong>
                <span className="ml-2 text-[11px] text-gray-400">
                  (Los datos se sincronizan automáticamente con su ADN de Voz)
                </span>
              </div>
              <select
                value={optimizerAccount?.id || ""}
                onChange={(e) => setOptimizerAccountId(e.target.value)}
                className="rounded-lg border border-gray-300 bg-white px-3 py-1.5 text-xs font-medium text-gray-800 focus:border-[#0099ff] focus:outline-none dark:border-gray-700 dark:bg-gray-800 dark:text-white"
              >
                {accounts.map((acc) => (
                  <option key={acc.id} value={acc.id}>
                    {acc.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          <ProfileOptimizerView
            accountId={optimizerAccount?.id}
            accountName={optimizerAccount?.name}
            accountHeadline={optimizerAccount?.headline}
          />
        </div>
      ) : (
        <>

      {/* Capacidad de Slots SaaS */}
      {!isTeamMember && (
        <SlotsCapacityCard onUpgradeClick={() => setIsUpgradeModalOpen(true)} />
      )}

      {/* Notificación informativa para Miembros del Equipo */}
      {isTeamMember && (
        <div className="flex items-center gap-2.5 rounded-lg border border-blue-500/20 bg-blue-500/10 p-4 text-xs font-medium text-blue-700 dark:text-blue-300">
          <Info className="size-4 shrink-0 text-[#0099ff]" />
          <span>
            {t("memberRoleNotice", { name: currentUser.name, company: currentUser.companyName ?? "" })}
          </span>
        </div>
      )}

      {/* Alerta de prueba de Unipile expirada */}
      {unipileStatus?.isExpired && (
        <div className="flex items-start gap-3 rounded-lg border border-rose-500/30 bg-rose-500/10 p-4 text-xs font-medium text-rose-700 dark:text-rose-300">
          <AlertTriangle className="size-5 shrink-0 text-rose-600 dark:text-rose-400 mt-0.5" />
          <div className="space-y-1">
            <p className="font-bold text-sm text-rose-800 dark:text-rose-200">
              {t("unipileTrialExpiredTitle")}
            </p>
            <p>
              {t("unipileTrialExpiredDesc", { email: unipileStatus.accountEmail || "principal" })}
            </p>
            <p className="text-[11px] text-rose-600 dark:text-rose-400 font-mono mt-1">
              {t("unipileTrialExpiredHint")}
            </p>
          </div>
        </div>
      )}

      {/* Notificación temporal */}
      {notice && (
        <div className="flex items-center gap-2 rounded-lg border border-brand-500/20 bg-brand-500/10 p-3.5 text-sm font-medium text-brand-600 dark:text-brand-400">
          <CheckCircle2 className="size-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {/* Header y Acciones Rápidas */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-base font-medium text-gray-800 dark:text-white/90">
              {isSuperAdmin
                ? t("titleSuperAdmin")
                : isTeamMember
                ? t("titleMember")
                : t("titleAdmin", { company: currentUser.companyName ?? "" })}
            </h2>
            <span className="rounded-full bg-[#0099ff]/10 px-2.5 py-0.5 text-xs font-semibold text-[#0099ff]">
              {isSuperAdmin ? t("badgeMaster") : isTeamMember ? t("badgeOperator") : t("badgeAdmin")}
            </span>
          </div>
          <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
            {isSuperAdmin
              ? t("descSuperAdmin")
              : isTeamMember
              ? t("descMember")
              : t("descAdmin")}
          </p>
        </div>

        <div className="flex items-center gap-3">
          <button
            onClick={handleSyncAll}
            disabled={isSyncing}
            className="inline-flex items-center gap-2 rounded-lg border border-gray-200 bg-white px-4 py-2.5 text-sm font-medium text-gray-700 shadow-theme-xs transition hover:bg-gray-50 disabled:opacity-50 dark:border-gray-800 dark:bg-gray-900 dark:text-gray-300 dark:hover:bg-gray-800"
          >
            <RefreshCw className={`size-4 ${isSyncing ? "animate-spin text-brand-500" : ""}`} />
            <span>{isSyncing ? t("syncingBtn") : t("syncBtn")}</span>
          </button>

          {/* Botón para conectar cuentas: Solo para Admins (los miembros de equipo no pueden consumir slots) */}
          {!isTeamMember && (
            <button
              onClick={handleConnectClick}
              className="inline-flex items-center gap-2 rounded-lg bg-[#0099ff] px-4 py-2.5 text-sm font-medium text-white shadow-theme-xs transition hover:bg-[#0088e6]"
            >
              <Plus className="size-4" />
              <span>{t("connectAccountBtn")}</span>
            </button>
          )}
        </div>
      </div>

      {/* Banner de Estado del Motor Unipile */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <div className="rounded-lg border border-gray-300 bg-white p-5 shadow-theme-xs dark:border-gray-800 dark:bg-gray-900 lg:col-span-2">
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-brand-500/10 text-brand-500">
                <Server className="size-5" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="text-base font-medium text-gray-800 dark:text-white/90">
                    {t("cloudEngineTitle")}
                  </h3>
                  {unipileStatus?.configured ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-green-500/10 px-2 py-0.5 text-xs font-medium text-green-600 dark:text-green-400">
                      <CheckCircle2 className="size-3" />
                      {t("liveApiActive")}
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 rounded-full bg-blue-500/10 px-2 py-0.5 text-xs font-medium text-brand-600 dark:text-brand-400">
                      <Info className="size-3" />
                      {t("safeDemoMode")}
                    </span>
                  )}
                </div>
                <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
                  {unipileStatus?.configured
                    ? t("cloudConnectedDesc", {
                        dsn:
                          unipileStatus.dsn && !unipileStatus.dsn.includes("unipile")
                            ? unipileStatus.dsn
                            : "https://cloud.inhubflow.com (Nodo Seguro)",
                      })
                    : t("cloudDemoDesc")}
                </p>
              </div>
            </div>
          </div>
          <div className="mt-4 flex flex-wrap items-center justify-between gap-4 border-t border-gray-300 pt-3 text-xs text-gray-500 dark:border-gray-800 dark:text-gray-400">
            <div className="flex flex-wrap items-center gap-4">
              <div className="flex items-center gap-1.5">
                <ShieldCheck className="size-3.5 text-[#0099ff]" />
                <span>{t("featureUserAgent")}</span>
              </div>
              <div className="flex items-center gap-1.5">
                <Activity className="size-3.5 text-[#0099ff]" />
                <span>{t("featurePacing")}</span>
              </div>
            </div>

            <Link
              href="/support/docs"
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0099ff]/10 px-3 py-1 text-xs font-semibold text-[#0099ff] hover:bg-[#0099ff]/20 transition"
            >
              <span>{t("openSandboxBtn")}</span>
            </Link>
          </div>
        </div>

        {/* Resumen de Cuentas */}
        <div className="rounded-lg border border-gray-300 bg-white p-5 shadow-theme-xs dark:border-gray-800 dark:bg-gray-900">
          <div className="text-xs leading-5 font-normal tracking-normal uppercase text-gray-400">
            {t("connectedAccountsSummary")}
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-3xl font-bold text-gray-900 dark:text-white">
              {accounts.length}
            </span>
            <span className="text-xs text-gray-500">{t("activeProfiles")}</span>
          </div>
          <p className="mt-2 text-xs text-gray-500 dark:text-gray-400">
            {t("selectedAccountCampaigns")}{" "}
            <span className="font-semibold text-brand-500">
              {activeAccount?.name || t("noneSelected")}
            </span>
          </p>
        </div>
      </div>



      {/* Listado de Cuentas Conectadas */}
      <div className="space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h3 className="text-base font-medium text-gray-800 dark:text-white/90">
              {isTeamMember
                ? t("listTitleMember", { count: displayedAccounts.length })
                : isSuperAdmin
                ? t("listTitleSuperAdmin", { count: displayedAccounts.length })
                : t("listTitleAdmin", { count: displayedAccounts.length })}
            </h3>
            <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
              {isTeamMember
                ? t("listDescMember")
                : t("listDescAdmin")}
            </p>
          </div>

          {/* Filtros de Cuentas para Administradores */}
          {!isTeamMember && accounts.length > 1 && (
            <div className="inline-flex items-center rounded-lg border border-gray-300 bg-gray-50 p-1 dark:border-gray-800 dark:bg-gray-800/60">
              <button
                onClick={() => setFilterMode("all")}
                className={`rounded-lg px-3 py-1 text-xs font-medium transition-colors ${
                  filterMode === "all"
                    ? "bg-white text-gray-900 shadow-xs dark:bg-gray-900 dark:text-white"
                    : "text-gray-500 hover:text-gray-900 dark:text-gray-400"
                }`}
              >
                {t("filterAll", { count: accounts.length })}
              </button>
              <button
                onClick={() => setFilterMode("mine")}
                className={`rounded-lg px-3 py-1 text-xs font-medium transition-colors ${
                  filterMode === "mine"
                    ? "bg-[#0099ff] text-white shadow-xs"
                    : "text-gray-500 hover:text-gray-900 dark:text-gray-400"
                }`}
              >
                {t("filterMine")}
              </button>
              <button
                onClick={() => setFilterMode("team")}
                className={`rounded-lg px-3 py-1 text-xs font-medium transition-colors ${
                  filterMode === "team"
                    ? "bg-[#0099ff] text-white shadow-xs"
                    : "text-gray-500 hover:text-gray-900 dark:text-gray-400"
                }`}
              >
                {t("filterTeam")}
              </button>
            </div>
          )}
        </div>

        {displayedAccounts.length === 0 ? (
          <div className="rounded-lg border border-dashed border-gray-300 bg-white p-12 text-center dark:border-gray-800 dark:bg-gray-900">
            <div className="mx-auto flex size-12 items-center justify-center rounded-lg bg-[#0099ff]/10 text-[#0099ff]">
              <Plus className="size-6" />
            </div>
            <h4 className="mt-4 text-base font-semibold text-gray-900 dark:text-white">
              {t("emptyFilterTitle")}
            </h4>
            <p className="mx-auto mt-1 max-w-sm text-sm text-gray-500 dark:text-gray-400">
              {isTeamMember
                ? t("emptyFilterDescMember")
                : t("emptyFilterDescAdmin")}
            </p>
            {!isTeamMember && (
              <button
                onClick={handleConnectClick}
                className="mt-6 inline-flex items-center gap-2 rounded-lg bg-[#0099ff] px-4 py-2.5 text-sm font-medium text-white shadow-theme-xs transition hover:bg-[#0088e6]"
              >
                <Plus className="size-4" />
                <span>{t("connectLinkedInBtn")}</span>
              </button>
            )}
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {displayedAccounts.map((acc) => (
              <LinkedInAccountCard
                key={acc.id}
                account={acc}
                isActive={acc.id === activeId}
                canManage={!isTeamMember}
                onSelectActive={handleSelectActive}
                onDisconnect={handleDisconnect}
                onReconnect={handleReconnect}
                onConfigureLimits={handleOpenConfigureLimits}
              />
            ))}
          </div>
        )}
      </div>
        </>
      )}

      {/* Modal de Conexión de Cuenta */}
      <ConnectLinkedInModal
        isOpen={isModalOpen}
        onClose={() => {
          setIsModalOpen(false);
          setModalInitialAccount(null);
          setModalInitialStep(1);
          setAutoConnectPayload(null);
        }}
        onAccountConnected={(acc) => {
          setAutoConnectPayload(null);
          handleAccountConnected(acc);
        }}
        initialAccount={modalInitialAccount}
        initialStep={modalInitialStep}
        autoConnectData={autoConnectPayload}
      />

      {/* Modal para Configurar Límites y Horario de la Cuenta */}
      <ConfigureAccountLimitsModal
        isOpen={isLimitsModalOpen}
        account={editingLimitsAccount}
        onClose={() => {
          setIsLimitsModalOpen(false);
          setEditingLimitsAccount(null);
        }}
        onSave={handleSaveAccountLimits}
      />

      {/* Modal de Upgrade de Plan si se alcanza el límite de slots */}
      <PlanUpgradeModal
        isOpen={isUpgradeModalOpen}
        onClose={() => setIsUpgradeModalOpen(false)}
        reason="capacity_reached"
      />
    </div>
  );
}
