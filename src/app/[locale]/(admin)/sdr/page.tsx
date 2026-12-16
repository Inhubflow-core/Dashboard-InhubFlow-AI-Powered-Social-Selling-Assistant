"use client";

import React, { useState, useEffect } from "react";
import { useTranslations } from "next-intl";
import PageBreadcrumb from "@/components/common/PageBreadCrumb";
import {
  Bot,
  Brain,
  ShieldCheck,
  ShieldAlert,
  Sparkles,
  CheckCircle2,
  Clock,
  Send,
  UserCheck,
  AlertTriangle,
  Play,
  RotateCcw,
  BookOpen,
  Sliders,
  FileText,
  Plus,
  Trash2,
  Check,
  ExternalLink,
  Calendar,
  Video,
  Link2,
  Search,
  Eye,
  MessageSquare,
  Activity,
  Layers,
  ArrowRight,
  User,
  Building,
  Info,
  Pencil,
  X,
} from "lucide-react";
import { useAuth } from "@/context/AuthContext";
import {
  SdrMode,
  SdrIntent,
  SdrActionType,
  SdrRiskLevel,
  KnowledgeSource,
  KnowledgeCategory,
  SdrProductProfile,
  SdrPendingAction,
  SdrDecisionLog,
  PromotionGate,
  SdrAgentConfig,
  SdrStats,
} from "@/lib/sdr/types";
import {
  DEFAULT_SDR_CONFIG,
  INITIAL_PROMOTION_GATES,
  SDR_CHANGE_EVENT,
  getStoredSdrConfig,
  saveStoredSdrConfig,
  getStoredKnowledgeSources,
  saveStoredKnowledgeSources,
  getStoredProductProfiles,
  saveStoredProductProfiles,
  getStoredPendingActions,
  saveStoredPendingActions,
  getStoredDecisionLogs,
  addStoredDecisionLog,
  getStoredPromotionGates,
  getSdrStats,
  hydrateSdrStateFromDb,
} from "@/lib/sdr/store";
import { INITIAL_KNOWLEDGE_SOURCES } from "@/lib/sdr/knowledge-data";
import { runSdrDecision, SdrSimulationOutput } from "@/lib/sdr/simulation-engine";
import { getVisibleAccountsForUser } from "@/lib/unipile/store";
import { sendMessageToConversation } from "@/lib/inbox/store";
import ProductProfilesManager from "@/components/sdr/ProductProfilesManager";

type SdrTab = "approvals" | "products" | "knowledge" | "policies";

export default function SdrAgentPage() {
  const t = useTranslations("sdr");
  const { currentUser, isSuperAdmin, isClientAdmin } = useAuth();
  const isMember = currentUser.role === "member";

  // Data states (inicialización determinista SSR para evitar Hydration Mismatch)
  const [activeTab, setActiveTab] = useState<SdrTab>("approvals");
  const [isSimulatorOpen, setIsSimulatorOpen] = useState(false);
  const [config, setConfig] = useState<SdrAgentConfig>(DEFAULT_SDR_CONFIG);
  const [knowledge, setKnowledge] = useState<KnowledgeSource[]>(INITIAL_KNOWLEDGE_SOURCES);
  const [products, setProducts] = useState<SdrProductProfile[]>([]);
  const [pendingActions, setPendingActions] = useState<SdrPendingAction[]>([]);
  const [decisionLogs, setDecisionLogs] = useState<SdrDecisionLog[]>([]);
  const [gates, setGates] = useState<PromotionGate[]>(INITIAL_PROMOTION_GATES);
  const [stats, setStats] = useState<SdrStats>({
    totalDecisions: 0,
    averageConfidence: 94,
    pendingApprovals: 0,
    handoffCount: 0,
    autonomousRepliesSent: 0,
  });

  // Editing state for approvals
  const [editingActionId, setEditingActionId] = useState<string | null>(null);
  const [editedReply, setEditedReply] = useState<string>("");

  // Feedback notifications
  const [notification, setNotification] = useState<string | null>(null);

  // Knowledge modal / filter state
  const [knowledgeSearch, setKnowledgeSearch] = useState("");
  const [knowledgeCategoryFilter, setKnowledgeCategoryFilter] = useState<string>("all");
  const [isAddKnowledgeOpen, setIsAddKnowledgeOpen] = useState(false);
  const [newKbTitle, setNewKbTitle] = useState("");
  const [newKbCategory, setNewKbCategory] = useState<KnowledgeCategory>("value_prop");
  const [newKbContent, setNewKbContent] = useState("");
  const [newKbProductId, setNewKbProductId] = useState<string>("");
  const [editingKnowledge, setEditingKnowledge] = useState<KnowledgeSource | null>(null);

  // Simulator state
  const [simText, setSimText] = useState("");
  const [simSender, setSimSender] = useState("Martin Rodriguez");
  const [simCompany, setSimCompany] = useState("Vortex Tech");
  const [simResult, setSimResult] = useState<SdrSimulationOutput | null>(null);
  const [isSimulating, setIsSimulating] = useState(false);

  // Load visible pending actions based on role and account
  const refreshData = () => {
    const loadedConfig = getStoredSdrConfig();
    const loadedKnowledge = getStoredKnowledgeSources();
    const loadedProducts = getStoredProductProfiles();
    const loadedLogs = getStoredDecisionLogs();
    const allPending = getStoredPendingActions();

    setConfig(loadedConfig);
    setKnowledge(loadedKnowledge);
    setProducts(loadedProducts);
    setDecisionLogs(loadedLogs);
    setGates(getStoredPromotionGates());
    setStats(getSdrStats());

    // Role-based filtering:
    // If member, only show actions for accounts assigned to the member
    if (isMember) {
      const visibleAccounts = getVisibleAccountsForUser(currentUser);
      const visibleIds = visibleAccounts.map((a) => a.id);
      setPendingActions(allPending.filter((a) => visibleIds.includes(a.accountId)));
    } else {
      setPendingActions(allPending);
    }
  };

  useEffect(() => {
    refreshData();
    void hydrateSdrStateFromDb();
    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        void hydrateSdrStateFromDb();
      }
    };
    window.addEventListener(SDR_CHANGE_EVENT, refreshData);
    window.addEventListener("storage", refreshData);
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      window.removeEventListener(SDR_CHANGE_EVENT, refreshData);
      window.removeEventListener("storage", refreshData);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [currentUser]);

  const showToast = (msg: string) => {
    setNotification(msg);
    setTimeout(() => setNotification(null), 3500);
  };

  // Change operational mode
  const handleModeChange = (mode: SdrMode) => {
    const updated = { ...config, mode };
    setConfig(updated);
    saveStoredSdrConfig(updated);
    refreshData();
    showToast(t("toastModeUpdated", { mode: mode.toUpperCase() }));
  };

  // Save config
  const handleSaveConfig = (e: React.FormEvent) => {
    e.preventDefault();
    saveStoredSdrConfig(config);
    refreshData();
    showToast(t("toastConfigSaved"));
  };

  // Approve action
  const handleApproveAction = (action: SdrPendingAction) => {
    const allActions = getStoredPendingActions();
    const replyToSend =
      editingActionId === action.id ? editedReply : action.suggestedReply;

    const updated = allActions.filter((a) => a.id !== action.id);
    saveStoredPendingActions(updated);

    // Add to audit log
    addStoredDecisionLog({
      id: `log-${Date.now()}`,
      timestamp: new Date().toISOString(),
      prospectName: action.prospectName,
      accountId: action.accountId,
      inboundText: action.lastInboundMessage,
      intent: action.intent,
      confidence: action.confidence,
      riskLevel: action.riskLevel,
      action: "answer",
      tokensUsed: 440,
      latencyMs: 180,
      status: "executed",
    });

    // Registrar en Inbox Unificado y despachar a LinkedIn vía API / Unipile
    if (action.threadId) {
      sendMessageToConversation(
        action.threadId,
        replyToSend,
        undefined,
        action.accountName || currentUser?.name || "SDR IA"
      );
    }

    fetch('/api/unipile/messages', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chatId: action.threadId || undefined,
        leadName: action.prospectName,
        text: replyToSend,
        accountId: action.accountId,
      }),
    })
      .then((res) => {
        if (!res.ok) {
          showToast("Respuesta aprobada y registrada en Inbox (entrega diferida en LinkedIn).");
        }
      })
      .catch((err) => console.warn('[SDR] Error despachando a Unipile:', err));

    setEditingActionId(null);
    setEditedReply("");
    refreshData();
    showToast(t("toastApproved", { name: action.prospectName }));
  };

  // Reject / Dismiss action
  const handleRejectAction = (actionId: string) => {
    const allActions = getStoredPendingActions();
    const updated = allActions.filter((a) => a.id !== actionId);
    saveStoredPendingActions(updated);
    setEditingActionId(null);
    refreshData();
    showToast(t("toastDiscarded"));
  };

  // Escalate to human (Handoff)
  const handleHandoffAction = (action: SdrPendingAction) => {
    const allActions = getStoredPendingActions();
    const updated = allActions.filter((a) => a.id !== action.id);
    saveStoredPendingActions(updated);

    addStoredDecisionLog({
      id: `log-${Date.now()}`,
      timestamp: new Date().toISOString(),
      prospectName: action.prospectName,
      accountId: action.accountId,
      inboundText: action.lastInboundMessage,
      intent: action.intent,
      confidence: action.confidence,
      riskLevel: "medium",
      action: "handoff",
      tokensUsed: 310,
      latencyMs: 150,
      status: "handed_off",
    });

    refreshData();
    showToast(t("toastHandoff", { name: action.prospectName }));
  };

  // Add knowledge source
  const handleAddKnowledge = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newKbTitle.trim() || !newKbContent.trim()) return;

    const newSource: KnowledgeSource = {
      id: `kb-${Date.now()}`,
      title: newKbTitle.trim(),
      category: newKbCategory,
      content: newKbContent.trim(),
      status: "approved",
      productId: newKbProductId || null,
      updatedAt: new Date().toISOString(),
    };

    const updated = [newSource, ...knowledge];
    saveStoredKnowledgeSources(updated);
    setKnowledge(updated);
    setIsAddKnowledgeOpen(false);
    setNewKbTitle("");
    setNewKbContent("");
    setNewKbProductId("");
    refreshData();
    showToast(t("toastDocAdded", { title: newSource.title }));
  };

  // Delete knowledge source
  // Start editing knowledge source
  const handleStartEditKnowledge = (item: KnowledgeSource) => {
    setEditingKnowledge({ ...item });
  };

  // Save edited knowledge source
  const handleSaveEditKnowledge = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingKnowledge || !editingKnowledge.title.trim() || !editingKnowledge.content.trim()) return;

    const updatedSource: KnowledgeSource = {
      ...editingKnowledge,
      title: editingKnowledge.title.trim(),
      content: editingKnowledge.content.trim(),
      updatedAt: new Date().toISOString(),
    };

    const updated = knowledge.map((k) => (k.id === updatedSource.id ? updatedSource : k));
    saveStoredKnowledgeSources(updated);
    setKnowledge(updated);
    setEditingKnowledge(null);
    refreshData();
    showToast(t("toastDocUpdated"));
  };

  // Delete knowledge source
  const handleDeleteKnowledge = (id: string, title?: string) => {
    const docTitle = title || "";
    if (confirm(t("confirmDeleteDocument", { title: docTitle }))) {
    const updated = knowledge.filter((k) => k.id !== id);
    saveStoredKnowledgeSources(updated);
    setKnowledge(updated);
    refreshData();
      showToast(t("toastDocDeleted"));
    }
  };

  // Run Simulator (usa /api/sdr/decide con grounding en conocimiento + fallback determinista)
  const handleRunSimulation = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!simText.trim()) return;

    setIsSimulating(true);
    const approvedKnowledge = knowledge.filter((k) => k.status === "approved");
    try {
      const res = await fetch("/api/sdr/decide", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          inboundText: simText,
          senderName: simSender,
          senderCompany: simCompany,
          config,
          knowledgeSources: approvedKnowledge,
        }),
      });
      const data = await res.json();
      if (data.ok && data.decision) {
        setSimResult(data.decision);
        setIsSimulating(false);
        return;
      }
    } catch {
      // Fallback al motor local
    }

    const output = runSdrDecision({
      inboundText: simText,
      senderName: simSender,
      senderCompany: simCompany,
      config,
      knowledgeSources: approvedKnowledge,
    });
    setSimResult(output);
    setIsSimulating(false);
  };

  // Filtered knowledge
  const filteredKnowledge = knowledge.filter((k) => {
    const matchesSearch =
      k.title.toLowerCase().includes(knowledgeSearch.toLowerCase()) ||
      k.content.toLowerCase().includes(knowledgeSearch.toLowerCase());
    const matchesCategory =
      knowledgeCategoryFilter === "all" || k.category === knowledgeCategoryFilter;
    return matchesSearch && matchesCategory;
  });

  const getModeBadge = (mode: SdrMode) => {
    switch (mode) {
      case "auto":
        return {
          label: t("modeBadgeAuto"),
          bg: "bg-emerald-500/10 text-emerald-600 border-emerald-500/20",
          desc: t("modeBadgeAutoDesc"),
        };
      case "copilot":
      case "approval":
        return {
          label: t("modeBadgeCopilot"),
          bg: "bg-[#0099ff]/10 text-[#0099ff] border-[#0099ff]/20",
          desc: t("modeBadgeCopilotDesc"),
        };
      case "shadow":
        return {
          label: t("modeBadgeShadow"),
          bg: "bg-amber-500/10 text-amber-600 border-amber-500/20",
          desc: t("modeBadgeShadowDesc"),
        };
      case "off":
      default:
        return {
          label: t("modeBadgeOff"),
          bg: "bg-gray-500/10 text-gray-500 border-gray-500/20",
          desc: t("modeBadgeOffDesc"),
        };
    }
  };

  const getIntentBadge = (intent: SdrIntent) => {
    switch (intent) {
      case "meeting_request":
        return { label: t("intentMeeting"), color: "bg-emerald-500/10 text-emerald-600" };
      case "pricing_question":
        return { label: t("intentPricing"), color: "bg-blue-500/10 text-blue-600" };
      case "objection":
        return { label: t("intentObjection"), color: "bg-amber-500/10 text-amber-600" };
      case "interested":
        return { label: t("intentInterested"), color: "bg-purple-500/10 text-purple-600" };
      case "human_requested":
        return { label: t("intentHuman"), color: "bg-red-500/10 text-red-600" };
      case "unsubscribe":
        return { label: t("intentUnsubscribe"), color: "bg-gray-500/10 text-gray-600" };
      default:
        return { label: intent.replace("_", " "), color: "bg-gray-100 text-gray-700 dark:bg-gray-800 dark:text-gray-300" };
    }
  };

  const currentModeInfo = getModeBadge(config.mode);

  return (
    <div className="w-full space-y-6">
      <PageBreadcrumb pageTitle={t("pageTitle")} />

      {/* Notificación Toast */}
      {notification && (
        <div className="flex items-center gap-2 rounded-lg border border-emerald-500/20 bg-emerald-500/10 p-3.5 text-sm font-medium text-emerald-600 dark:text-emerald-400">
          <CheckCircle2 className="size-4 shrink-0" />
          <span>{notification}</span>
        </div>
      )}

      {/* Card Principal: Supervisión y Controles de Estado */}
      <div className="w-full rounded-lg border border-gray-300 bg-white dark:border-gray-800 dark:bg-white/3 shadow-theme-xs">
        {/* Header del Card Principal */}
        <div className="flex flex-wrap items-center justify-between gap-4 px-6 py-5">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-base font-semibold text-gray-800 dark:text-white/90">
                {config.name}
              </h3>
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${currentModeInfo.bg}`}
              >
                <span className="size-1.5 rounded-full bg-current" />
                {currentModeInfo.label}
              </span>
            </div>
            <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
              {t("headerDesc")}
            </p>
          </div>

          {/* Botones de Acción */}
          <div className="flex flex-wrap items-center gap-2">
            {!isMember && (
              <div className="inline-flex rounded-lg border border-gray-300 bg-gray-50 p-1 dark:border-gray-800 dark:bg-gray-800/60">
                <button
                  type="button"
                  onClick={() => handleModeChange("copilot")}
                  className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-all ${
                    config.mode === "copilot" || config.mode === "approval"
                      ? "bg-[#0099ff] text-white shadow-xs"
                      : "text-gray-600 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white"
                  }`}
                >
                  <UserCheck className="size-3.5" />
                  <span>{t("modeCopilot")}</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleModeChange("auto")}
                  className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-all ${
                    config.mode === "auto"
                      ? "bg-emerald-600 text-white shadow-xs"
                      : "text-gray-600 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white"
                  }`}
                >
                  <Sparkles className="size-3.5" />
                  <span>{t("modeAuto")}</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleModeChange("off")}
                  className={`rounded-lg px-2.5 py-1.5 text-xs font-medium transition-all ${
                    config.mode === "off"
                      ? "bg-gray-700 text-white shadow-xs"
                      : "text-gray-400 hover:text-gray-700 dark:text-gray-500 dark:hover:text-gray-300"
                  }`}
                  title={t("pauseAssistant")}
                >
                  {t("modePaused")}
                </button>
              </div>
            )}
            <button
              type="button"
              onClick={() => setIsSimulatorOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#0099ff] px-4 py-2 text-xs font-semibold text-white shadow-theme-xs transition hover:bg-[#0088e6]"
            >
              <Play className="size-3.5" />
              <span>{t("btnTestAssistant")}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Grid de Cards de Métricas KPI (Formato estándar del Dashboard) */}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
        {/* 1. Decisiones IA */}
        <div className="rounded-lg border border-gray-300 bg-white p-5 shadow-theme-xs dark:border-gray-800 dark:bg-gray-900">
          <span className="text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">
            {t("statAiDecisions")}
          </span>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="text-2xl font-bold text-gray-900 dark:text-white">
              {stats.totalDecisions}
            </span>
          </div>
          <div className="mt-1 flex items-center gap-1 text-xs text-emerald-600">
            <CheckCircle2 className="size-3" />
            <span>{t("statAudited")}</span>
          </div>
        </div>

        {/* 2. Confianza Media */}
        <div className="rounded-lg border border-gray-300 bg-white p-5 shadow-theme-xs dark:border-gray-800 dark:bg-gray-900">
          <span className="text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">
            {t("statAvgConfidence")}
          </span>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="text-2xl font-bold text-gray-900 dark:text-white">
              {stats.averageConfidence}%
            </span>
          </div>
          <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">{t("statMinThreshold")}</p>
        </div>

        {/* 3. Por Aprobar */}
        <div className="rounded-lg border border-gray-300 bg-white p-5 shadow-theme-xs dark:border-gray-800 dark:bg-gray-900">
          <span className="text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">
            {t("statToApprove")}
          </span>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold text-[#0099ff]">
              {pendingActions.filter((a) => a.status === "pending").length}
            </span>
            <span className="text-xs text-gray-500">{t("statInQueue")}</span>
          </div>
          <p className="mt-1 text-xs text-blue-600">{t("statHumanInTheLoop")}</p>
        </div>

        {/* 4. Handoffs a Humano */}
        <div className="rounded-lg border border-gray-300 bg-white p-5 shadow-theme-xs dark:border-gray-800 dark:bg-gray-900">
          <span className="text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">
            {t("statHandoffs")}
          </span>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="text-2xl font-bold text-amber-600">
              {stats.handoffCount}
            </span>
          </div>
          <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">{t("statActiveProtection")}</p>
        </div>

        {/* 5. Envíos Autónomos */}
        <div className="rounded-lg border border-gray-300 bg-white p-5 shadow-theme-xs dark:border-gray-800 dark:bg-gray-900">
          <span className="text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">
            {t("statAutonomousReplies")}
          </span>
          <div className="mt-2 flex items-baseline justify-between">
            <span className="text-2xl font-bold text-emerald-600">
              {stats.autonomousRepliesSent}
            </span>
          </div>
          <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">{t("statZeroHallucinations")}</p>
        </div>
      </div>

      {/* Selector de Pestañas Unificado: Supervisión & Aprobaciones | Base de Conocimiento | Configuración */}
      <div className="flex border-b border-gray-300 dark:border-gray-800">
        <div className="flex gap-2 overflow-x-auto">
          <button
            type="button"
            onClick={() => setActiveTab("approvals")}
            className={`inline-flex items-center gap-2 border-b-2 px-4 py-3 text-sm font-medium whitespace-nowrap transition-colors ${
              activeTab === "approvals"
                ? "border-[#0099ff] text-[#0099ff]"
                : "border-transparent text-gray-500 hover:border-gray-300 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200"
            }`}
          >
            <UserCheck className="size-4" />
            <span>{t("tabApprovals", { count: pendingActions.filter((a) => a.status === "pending").length })}</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("products")}
            className={`inline-flex items-center gap-2 border-b-2 px-4 py-3 text-sm font-medium whitespace-nowrap transition-colors ${
              activeTab === "products"
                ? "border-[#0099ff] text-[#0099ff]"
                : "border-transparent text-gray-500 hover:border-gray-300 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200"
            }`}
          >
            <Layers className="size-4" />
            <span>{t("tabs.products", { count: products.length })}</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("knowledge")}
            className={`inline-flex items-center gap-2 border-b-2 px-4 py-3 text-sm font-medium whitespace-nowrap transition-colors ${
              activeTab === "knowledge"
                ? "border-[#0099ff] text-[#0099ff]"
                : "border-transparent text-gray-500 hover:border-gray-300 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200"
            }`}
          >
            <BookOpen className="size-4" />
            <span>{t("tabKnowledge")}</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab("policies")}
            className={`inline-flex items-center gap-2 border-b-2 px-4 py-3 text-sm font-medium whitespace-nowrap transition-colors ${
              activeTab === "policies"
                ? "border-[#0099ff] text-[#0099ff]"
                : "border-transparent text-gray-500 hover:border-gray-300 hover:text-gray-700 dark:text-gray-400 dark:hover:text-gray-200"
            }`}
          >
            <Sliders className="size-4" />
            <span>{t("tabPolicies")}</span>
          </button>
        </div>
      </div>

      {/* ── TAB 1B: PRODUCTOS / OFERTAS MULTI-SLOT ── */}
      {activeTab === "products" && (
        <ProductProfilesManager
          products={products}
          accounts={getVisibleAccountsForUser(currentUser).map((a) => ({
            id: a.id,
            name: a.name,
            status: a.status,
          }))}
          readOnly={isMember}
          onSave={(next) => {
            saveStoredProductProfiles(next);
            setProducts(next);
            showToast(t("products.toastSaved"));
          }}
        />
      )}

      {/* ── TAB 1: SUPERVISIÓN & COLA DE APROBACIONES ── */}
      {activeTab === "approvals" && (
        <div className="space-y-6">

          {/* Card Secundario: Cola de Aprobaciones Human-in-the-Loop */}
          <div className="w-full rounded-lg border border-gray-300 bg-white p-6 shadow-theme-xs dark:border-gray-800 dark:bg-white/3">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between mb-5">
              <div>
                <h3 className="text-base font-semibold text-gray-800 dark:text-white/90">
                  {t("approvalsTitle")}
                </h3>
                <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
                  {t("approvalsDesc")}
                </p>
              </div>
              <div className="text-sm font-medium text-gray-500">
                {t("showingPendingActions", { count: pendingActions.filter((a) => a.status === "pending").length })}
              </div>
            </div>

            {pendingActions.filter((a) => a.status === "pending").length === 0 ? (
            <div className="space-y-6">
              <div className="rounded-lg border border-dashed border-gray-300 bg-white p-8 text-center dark:border-gray-800 dark:bg-gray-900">
                <div className="mx-auto flex size-12 items-center justify-center rounded-lg bg-emerald-500/10 text-emerald-600">
                  <CheckCircle2 className="size-6" />
                </div>
                <h4 className="mt-3 text-base font-semibold text-gray-900 dark:text-white">
                  {t("emptyApprovalsTitle")}
                </h4>
                <p className="mx-auto mt-1 max-w-sm text-sm text-gray-500 dark:text-gray-400">
                  {t("emptyApprovalsDesc")}
                </p>
              </div>

              {/* Ciclo de vida del SDR en modo background */}
              <div className="rounded-lg border border-gray-300 bg-white p-5 shadow-theme-xs dark:border-gray-800 dark:bg-gray-900">
                <h4 className="text-xs font-bold uppercase tracking-wider text-gray-400 mb-3">
                  {t("lifecycleTitle")}
                </h4>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                  <div className="rounded-lg border border-gray-200 bg-gray-50/70 p-3.5 dark:border-gray-800 dark:bg-gray-800/50">
                    <div className="flex size-7 items-center justify-center rounded-lg bg-blue-500/10 text-blue-600">
                      <MessageSquare className="size-4" />
                    </div>
                    <div className="mt-2 text-sm font-semibold text-gray-800 dark:text-white/90">
                      {t("step1Title")}
                    </div>
                    <div className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                      {t("step1Desc")}
                    </div>
                  </div>

                  <div className="rounded-lg border border-gray-200 bg-gray-50/70 p-3.5 dark:border-gray-800 dark:bg-gray-800/50">
                    <div className="flex size-7 items-center justify-center rounded-lg bg-purple-500/10 text-purple-600">
                      <Brain className="size-4" />
                    </div>
                    <div className="mt-2 text-sm font-semibold text-gray-800 dark:text-white/90">
                      {t("step2Title")}
                    </div>
                    <div className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                      {t("step2Desc")}
                    </div>
                  </div>

                  <div className="rounded-lg border border-gray-200 bg-gray-50/70 p-3.5 dark:border-gray-800 dark:bg-gray-800/50">
                    <div className="flex size-7 items-center justify-center rounded-lg bg-[#0099ff]/10 text-[#0099ff]">
                      <BookOpen className="size-4" />
                    </div>
                    <div className="mt-2 text-sm font-semibold text-gray-800 dark:text-white/90">
                      {t("step3Title")}
                    </div>
                    <div className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                      {t("step3Desc")}
                    </div>
                  </div>

                  <div className="rounded-lg border border-gray-200 bg-gray-50/70 p-3.5 dark:border-gray-800 dark:bg-gray-800/50">
                    <div className="flex size-7 items-center justify-center rounded-lg bg-emerald-500/10 text-emerald-600">
                      <Send className="size-4" />
                    </div>
                    <div className="mt-2 text-sm font-semibold text-gray-800 dark:text-white/90">
                      {t("step4Title")}
                    </div>
                    <div className="mt-1 text-xs text-gray-500 dark:text-gray-400">
                      {t("step4Desc")}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              {pendingActions
                .filter((a) => a.status === "pending")
                .map((action) => {
                  const intentInfo = getIntentBadge(action.intent);
                  const isEditing = editingActionId === action.id;

                  return (
                    <div
                      key={action.id}
                      className="rounded-lg border border-gray-300 bg-white p-5 shadow-theme-xs transition-all dark:border-gray-800 dark:bg-gray-900"
                    >
                      {/* Top Bar: Prospecto & Badges */}
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between border-b border-gray-300 pb-4 dark:border-gray-800">
                        <div className="flex items-center gap-3">
                          <div className="flex size-10 shrink-0 items-center justify-center rounded-full bg-[#0099ff]/10 text-sm font-bold text-[#0099ff]">
                            {action.prospectAvatar || action.prospectName.substring(0, 2).toUpperCase()}
                          </div>
                          <div>
                            <div className="flex items-center gap-2">
                              <h4 className="text-sm font-bold text-gray-900 dark:text-white">
                                {action.prospectName}
                              </h4>
                              <span className="text-xs text-gray-400">•</span>
                              <span className="text-sm text-gray-500 dark:text-gray-400">
                                {action.prospectTitle} en {action.prospectCompany}
                              </span>
                            </div>
                            <div className="mt-0.5 text-xs text-gray-400">
                              {t("senderAccount")} <span className="font-medium text-gray-600 dark:text-gray-300">{action.accountName}</span>
                            </div>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <span className={`rounded-lg px-2.5 py-1 text-xs font-semibold ${intentInfo.color}`}>
                            {intentInfo.label}
                          </span>
                          <span className="rounded-lg border border-gray-300 bg-gray-50 px-2.5 py-1 text-xs font-medium text-gray-600 dark:border-gray-800 dark:bg-gray-800 dark:text-gray-300">
                            {t("confidenceLabel", { val: Math.round(action.confidence * 100) })}
                          </span>
                          <span
                            className={`rounded-lg px-2 py-1 text-xs font-medium ${
                              action.riskLevel === "low"
                                ? "bg-emerald-500/10 text-emerald-600"
                                : action.riskLevel === "medium"
                                ? "bg-amber-500/10 text-amber-600"
                                : "bg-red-500/10 text-red-600"
                            }`}
                          >
                            {t("riskLabel", { val: action.riskLevel.toUpperCase() })}
                          </span>
                        </div>
                      </div>

                      {/* Mensaje Entrante del Lead */}
                      <div className="mt-4 rounded-lg border border-gray-300 bg-gray-50/70 p-3.5 dark:border-gray-800/80 dark:bg-gray-800/40">
                        <span className="text-xs leading-5 font-normal tracking-normal text-gray-400 uppercase">
                          {t("inboundMessageLead")}
                        </span>
                        <p className="mt-1.5 text-sm leading-relaxed text-gray-800 dark:text-gray-200">
                          &quot;{action.lastInboundMessage}&quot;
                        </p>
                      </div>

                      {/* Respuesta Generada por IA */}
                      <div className="mt-4">
                        <div className="flex items-center justify-between pb-1.5">
                          <div className="flex items-center gap-1.5 text-xs font-semibold text-[#0099ff]">
                            <Sparkles className="size-3.5" />
                            <span>{t("replyGeneratedAi")}</span>
                          </div>
                          {!isEditing ? (
                            <button
                              onClick={() => {
                                setEditingActionId(action.id);
                                setEditedReply(action.suggestedReply);
                              }}
                              className="text-xs font-medium text-gray-500 hover:text-gray-900 dark:hover:text-white"
                            >
                              {t("btnEditText")}
                            </button>
                          ) : (
                            <button
                              onClick={() => setEditingActionId(null)}
                              className="text-xs font-medium text-gray-400 hover:text-gray-600"
                            >
                              {t("btnCancelEdit")}
                            </button>
                          )}
                        </div>

                        {isEditing ? (
                          <textarea
                            value={editedReply}
                            onChange={(e) => setEditedReply(e.target.value)}
                            rows={4}
                            className="w-full rounded-lg border border-[#0099ff] bg-white p-3 text-sm leading-relaxed text-gray-900 focus:outline-hidden dark:bg-gray-950 dark:text-white"
                          />
                        ) : (
                          <div className="rounded-lg border border-[#0099ff]/20 bg-[#0099ff]/5 p-3.5 text-sm leading-relaxed text-gray-800 whitespace-pre-wrap dark:text-gray-200">
                            {action.suggestedReply}
                          </div>
                        )}

                        {/* Citas de conocimiento */}
                        {action.citations.length > 0 && (
                          <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-gray-400">
                            <BookOpen className="size-3" />
                            <span>{t("groundedIn")}</span>
                            {action.citations.map((cite, idx) => (
                              <span
                                key={idx}
                                className="rounded-lg bg-gray-100 px-1.5 py-0.5 font-medium text-gray-600 dark:bg-gray-800 dark:text-gray-300"
                              >
                                {cite}
                              </span>
                            ))}
                          </div>
                        )}
                      </div>

                      {/* Acciones */}
                      <div className="mt-5 flex flex-wrap items-center justify-end gap-2.5 border-t border-gray-300 pt-3.5 dark:border-gray-800">
                        <button
                          onClick={() => handleRejectAction(action.id)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-gray-200 px-3.5 py-2 text-sm font-medium text-gray-600 transition hover:bg-gray-50 dark:border-gray-800 dark:text-gray-300 dark:hover:bg-gray-800"
                        >
                          <Trash2 className="size-3.5" />
                          <span>{t("btnDismiss")}</span>
                        </button>

                        <button
                          onClick={() => handleHandoffAction(action)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/20 bg-amber-500/10 px-3.5 py-2 text-sm font-medium text-amber-600 transition hover:bg-amber-500/20"
                        >
                          <ShieldAlert className="size-3.5" />
                          <span>{t("btnEscalateHuman")}</span>
                        </button>

                        <button
                          onClick={() => handleApproveAction(action)}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-[#0099ff] px-4 py-2 text-sm font-semibold text-white shadow-theme-xs transition hover:bg-[#0088e6]"
                        >
                          <Send className="size-3.5" />
                          <span>{t("btnApproveSend")}</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
            </div>
          )}
        </div>
      </div>
    )}

      {/* ── TAB 3: KNOWLEDGE BASE ── */}
      {activeTab === "knowledge" && (
        <div className="space-y-6">
          {/* Card Principal: Base de Conocimiento RAG */}
          <div className="w-full rounded-lg border border-gray-300 bg-white dark:border-gray-800 dark:bg-white/3 shadow-theme-xs">
            <div className="flex flex-wrap items-center justify-between gap-4 px-6 py-5">
              <div>
                <h3 className="text-base font-semibold text-gray-800 dark:text-white/90">
                  {t("knowledgeTitle")}
                </h3>
                <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
                  {t("knowledgeDesc")}
                </p>
              </div>
              {!isMember && (
                <button
                  type="button"
                  onClick={() => setIsAddKnowledgeOpen(true)}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#0099ff] px-4 py-2 text-xs font-semibold text-white shadow-theme-xs transition hover:bg-[#0088e6]"
                >
                  <Plus className="size-3.5" />
                  <span>{t("btnAddDocument")}</span>
                </button>
              )}
            </div>

            {/* Barra inferior separada por border-t: Búsqueda y Filtros de Categoría */}
            <div className="border-t border-gray-300 px-6 py-4 dark:border-gray-800 flex flex-col gap-3 sm:flex-row sm:items-center">
              <div className="relative flex-1">
                <Search className="absolute top-1/2 left-3 size-4 -translate-y-1/2 text-gray-400" />
                <input
                  type="text"
                  placeholder={t("searchKnowledgePlaceholder")}
                  value={knowledgeSearch}
                  onChange={(e) => setKnowledgeSearch(e.target.value)}
                  className="w-full rounded-lg border border-gray-300 bg-white py-2 pr-4 pl-9 text-sm text-gray-900 focus:outline-hidden dark:border-gray-800 dark:bg-gray-900 dark:text-white"
                />
              </div>

              <div className="inline-flex rounded-lg border border-gray-300 bg-gray-50 p-1 dark:border-gray-800 dark:bg-gray-800/60">
                {[
                  { key: "all", label: t("catAll") },
                  { key: "value_prop", label: t("catValueProp") },
                  { key: "pricing", label: t("catPricing") },
                  { key: "objections", label: t("catObjections") },
                  { key: "company", label: t("catCompany") },
                ].map((cat) => (
                  <button
                    key={cat.key}
                    type="button"
                    onClick={() => setKnowledgeCategoryFilter(cat.key)}
                    className={`rounded-lg px-3.5 py-1.5 text-xs font-medium transition-colors ${
                      knowledgeCategoryFilter === cat.key
                        ? "bg-[#0099ff] text-white shadow-xs"
                        : "text-gray-600 hover:text-gray-900 dark:text-gray-400"
                    }`}
                  >
                    {cat.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Listado de Documentos */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {filteredKnowledge.map((item) => (
              <div
                key={item.id}
                className="flex flex-col justify-between rounded-lg border border-gray-300 bg-white p-5 shadow-theme-xs dark:border-gray-800 dark:bg-gray-900"
              >
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="rounded-lg bg-[#0099ff]/10 px-2 py-0.5 text-xs font-semibold text-[#0099ff] uppercase">
                          {item.category.replace("_", " ")}
                        </span>
                        {products.length > 0 && (
                          <span className="rounded-lg border border-gray-200 bg-gray-100 px-2 py-0.5 text-[11px] font-medium text-gray-700 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-300">
                            {item.productId
                              ? products.find((p) => p.id === item.productId)?.name || t("products.globalScope")
                              : t("products.globalScope")}
                          </span>
                        )}
                      </div>
                      <h4 className="mt-2 text-base font-semibold text-gray-900 dark:text-white">
                        {item.title}
                      </h4>
                    </div>
                    {!isMember && (
                      <div className="flex items-center gap-1.5 shrink-0">
                        {/* Botón Editar Documento */}
                        <button
                          type="button"
                          onClick={() => handleStartEditKnowledge(item)}
                          className="h-[26px] w-[26px] rounded-lg border border-gray-200 text-gray-600 hover:border-brand-500 hover:text-brand-600 hover:bg-brand-50 dark:border-gray-700 dark:text-gray-300 dark:hover:border-brand-500 dark:hover:text-brand-400 dark:hover:bg-brand-950/20 inline-flex items-center justify-center transition shrink-0"
                          title={t("btnEditDocument")}
                        >
                          <Pencil className="size-3.5" />
                        </button>

                        {/* Botón Eliminar Documento */}
                        <button
                          type="button"
                          onClick={() => handleDeleteKnowledge(item.id, item.title)}
                          className="h-[26px] w-[26px] rounded-lg border border-red-200 text-red-600 hover:bg-red-50 dark:border-red-900/40 dark:text-red-400 inline-flex items-center justify-center transition shrink-0"
                          title={t("btnDeleteDocument")}
                        >
                          <X className="size-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                  <p className="mt-2 text-sm text-gray-600 dark:text-gray-300 leading-relaxed whitespace-pre-wrap">
                    {item.content}
                  </p>
                </div>
                <div className="mt-4 flex items-center justify-between border-t border-gray-300 pt-3 text-xs text-gray-400 dark:border-gray-800">
                  <span className="inline-flex items-center gap-1 text-emerald-600">
                    <CheckCircle2 className="size-3" />
                    {t("docStatus", { status: item.status.toUpperCase() })}
                  </span>
                  <span>{t("docUpdated", { date: new Date(item.updatedAt).toLocaleDateString() })}</span>
                </div>
              </div>
            ))}
          </div>

          {/* Modal Agregar Documento */}
          {isAddKnowledgeOpen && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs">
              <div className="w-full max-w-4xl max-h-[92vh] overflow-y-auto rounded-xl border border-gray-300 bg-white p-6 sm:p-7 shadow-xl dark:border-gray-800 dark:bg-gray-900">
                <div className="flex items-start justify-between gap-4 border-b border-gray-200 pb-4 dark:border-gray-800">
                  <div>
                    <h4 className="text-lg font-bold text-gray-900 dark:text-white">
                      {t("modalAddTitle")}
                    </h4>
                    <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
                      {t("modalAddDesc")}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setIsAddKnowledgeOpen(false)}
                    className="h-8 w-8 rounded-lg border border-gray-200 text-gray-500 hover:bg-gray-100 hover:text-gray-800 dark:border-gray-700 dark:text-gray-400 dark:hover:bg-gray-800 inline-flex items-center justify-center transition shrink-0 cursor-pointer"
                  >
                    <X className="size-4" />
                  </button>
                </div>

                <form onSubmit={handleAddKnowledge} className="mt-5 space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                    <div className="sm:col-span-2">
                      <label className="text-sm font-medium text-gray-700 dark:text-gray-300">
                        {t("docTitleLabel")}
                      </label>
                      <input
                        type="text"
                        required
                        placeholder={t("docTitlePlaceholder")}
                        value={newKbTitle}
                        onChange={(e) => setNewKbTitle(e.target.value)}
                        className="mt-1.5 w-full rounded-lg border border-gray-300 bg-white px-3.5 py-2.5 text-sm text-gray-900 focus:outline-hidden focus:border-[#0099ff] dark:border-gray-800 dark:bg-gray-950 dark:text-white"
                      />
                    </div>

                    <div>
                      <label className="text-sm font-medium text-gray-700 dark:text-gray-300">
                        {t("docCategoryLabel")}
                      </label>
                      <select
                        value={newKbCategory}
                        onChange={(e) => setNewKbCategory(e.target.value as KnowledgeCategory)}
                        className="mt-1.5 w-full rounded-lg border border-gray-300 bg-white px-3.5 py-2.5 text-sm text-gray-900 focus:outline-hidden focus:border-[#0099ff] dark:border-gray-800 dark:bg-gray-950 dark:text-white"
                      >
                        <option value="value_prop">{t("catValueProp")}</option>
                        <option value="pricing">{t("catPricing")}</option>
                        <option value="objections">{t("catObjections")}</option>
                        <option value="faqs">{t("catFaqs")}</option>
                        <option value="company">{t("catCompany")}</option>
                      </select>
                    </div>
                  </div>

                  {products.length > 0 && (
                    <div>
                      <label className="text-sm font-medium text-gray-700 dark:text-gray-300">
                        {t("products.docProductLabel")}
                      </label>
                      <select
                        value={newKbProductId}
                        onChange={(e) => setNewKbProductId(e.target.value)}
                        className="mt-1.5 w-full rounded-lg border border-gray-300 bg-white px-3.5 py-2.5 text-sm text-gray-900 focus:outline-hidden focus:border-[#0099ff] dark:border-gray-800 dark:bg-gray-950 dark:text-white"
                      >
                        <option value="">{t("products.globalScopeOption")}</option>
                        {products.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  <div>
                    <label className="text-sm font-medium text-gray-700 dark:text-gray-300">
                      {t("docContentLabel")}
                    </label>
                    <textarea
                      required
                      rows={12}
                      placeholder={t("docContentPlaceholder")}
                      value={newKbContent}
                      onChange={(e) => setNewKbContent(e.target.value)}
                      className="mt-1.5 min-h-[300px] w-full resize-y rounded-lg border border-gray-300 bg-white p-3.5 text-sm leading-relaxed text-gray-900 focus:outline-hidden focus:border-[#0099ff] dark:border-gray-800 dark:bg-gray-950 dark:text-white"
                    />
                  </div>

                  <div className="flex items-center justify-end gap-2.5 border-t border-gray-200 pt-4 dark:border-gray-800">
                    <button
                      type="button"
                      onClick={() => setIsAddKnowledgeOpen(false)}
                      className="rounded-lg border border-gray-200 px-4 py-2 text-sm font-medium text-gray-600 hover:bg-gray-50 dark:border-gray-800 dark:text-gray-300 cursor-pointer"
                    >
                      {t("btnCancel")}
                    </button>
                    <button
                      type="submit"
                      className="rounded-lg bg-[#0099ff] px-5 py-2 text-sm font-semibold text-white hover:bg-[#0088e6] cursor-pointer"
                    >
                      {t("btnSaveDocument")}
                    </button>
                  </div>
                </form>
              </div>
            </div>
          )}

          {/* Modal Editar Documento */}
          {editingKnowledge && (
            <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs">
              <div className="w-full max-w-4xl max-h-[92vh] overflow-y-auto rounded-xl border border-gray-300 bg-white p-6 sm:p-7 shadow-xl dark:border-gray-800 dark:bg-gray-900">
                <div className="flex items-start justify-between gap-4 border-b border-gray-200 pb-4 dark:border-gray-800">
                  <div>
                    <h4 className="text-lg font-bold text-gray-900 dark:text-white">
                      {t("modalEditTitle")}
                    </h4>
                    <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
                      {t("modalEditDesc")}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setEditingKnowledge(null)}
                    className="h-8 w-8 rounded-lg border border-gray-200 text-gray-500 hover:bg-gray-100 hover:text-gray-800 dark:border-gray-700 dark:text-gray-400 dark:hover:bg-gray-800 inline-flex items-center justify-center transition shrink-0 cursor-pointer"
                  >
                    <X className="size-4" />
                  </button>
                </div>

                <form onSubmit={handleSaveEditKnowledge} className="mt-5 space-y-4">
                  <div>
                    <label className="text-sm font-medium text-gray-700 dark:text-gray-300">
                      {t("docTitleLabel")}
                    </label>
                    <input
                      type="text"
                      required
                      placeholder={t("docTitlePlaceholder")}
                      value={editingKnowledge.title}
                      onChange={(e) =>
                        setEditingKnowledge({
                          ...editingKnowledge,
                          title: e.target.value,
                        })
                      }
                      className="mt-1.5 w-full rounded-lg border border-gray-300 bg-white px-3.5 py-2.5 text-sm text-gray-900 focus:outline-hidden focus:border-[#0099ff] dark:border-gray-800 dark:bg-gray-950 dark:text-white"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="text-sm font-medium text-gray-700 dark:text-gray-300">
                        {t("docCategoryLabel")}
                      </label>
                      <select
                        value={editingKnowledge.category}
                        onChange={(e) =>
                          setEditingKnowledge({
                            ...editingKnowledge,
                            category: e.target.value as KnowledgeCategory,
                          })
                        }
                        className="mt-1.5 w-full rounded-lg border border-gray-300 bg-white px-3.5 py-2.5 text-sm text-gray-900 focus:outline-hidden focus:border-[#0099ff] dark:border-gray-800 dark:bg-gray-950 dark:text-white"
                      >
                        <option value="value_prop">{t("catValueProp")}</option>
                        <option value="pricing">{t("catPricing")}</option>
                        <option value="objections">{t("catObjections")}</option>
                        <option value="faqs">{t("catFaqs")}</option>
                        <option value="company">{t("catCompany")}</option>
                      </select>
                    </div>

                    <div>
                      <label className="text-sm font-medium text-gray-700 dark:text-gray-300">
                        {t("docStatusLabel")}
                      </label>
                      <select
                        value={editingKnowledge.status}
                        onChange={(e) =>
                          setEditingKnowledge({
                            ...editingKnowledge,
                            status: e.target.value as "approved" | "draft" | "retired",
                          })
                        }
                        className="mt-1.5 w-full rounded-lg border border-gray-300 bg-white px-3.5 py-2.5 text-sm text-gray-900 focus:outline-hidden focus:border-[#0099ff] dark:border-gray-800 dark:bg-gray-950 dark:text-white"
                      >
                        <option value="approved">{t("statusApproved")}</option>
                        <option value="draft">{t("statusDraft")}</option>
                        <option value="retired">{t("statusRetired")}</option>
                      </select>
                    </div>
                  </div>

                  {products.length > 0 && (
                    <div>
                      <label className="text-sm font-medium text-gray-700 dark:text-gray-300">
                        {t("products.docProductLabel")}
                      </label>
                      <select
                        value={editingKnowledge.productId || ""}
                        onChange={(e) =>
                          setEditingKnowledge({
                            ...editingKnowledge,
                            productId: e.target.value || null,
                          })
                        }
                        className="mt-1.5 w-full rounded-lg border border-gray-300 bg-white px-3.5 py-2.5 text-sm text-gray-900 focus:outline-hidden focus:border-[#0099ff] dark:border-gray-800 dark:bg-gray-950 dark:text-white"
                      >
                        <option value="">{t("products.globalScopeOption")}</option>
                        {products.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}

                  <div>
                    <label className="text-sm font-medium text-gray-700 dark:text-gray-300">
                      {t("docContentLabel")}
                    </label>
                    <textarea
                      required
                      rows={12}
                      placeholder={t("docContentPlaceholder")}
                      value={editingKnowledge.content}
                      onChange={(e) =>
                        setEditingKnowledge({
                          ...editingKnowledge,
                          content: e.target.value,
                        })
                      }
                      className="mt-1.5 min-h-[300px] w-full resize-y rounded-lg border border-gray-300 bg-white p-3.5 text-sm leading-relaxed text-gray-900 focus:outline-hidden focus:border-[#0099ff] dark:border-gray-800 dark:bg-gray-950 dark:text-white"
                    />
                  </div>

                  <div className="flex items-center justify-end gap-2.5 border-t border-gray-200 pt-4 dark:border-gray-800">
                    <button
                      type="button"
                      onClick={() => setEditingKnowledge(null)}
                      className="rounded-lg border border-gray-200 px-4 py-2 text-sm font-medium text-gray-600 hover:bg-gray-50 dark:border-gray-800 dark:text-gray-300 cursor-pointer"
                    >
                      {t("btnCancel")}
                    </button>
                    <button
                      type="submit"
                      className="rounded-lg bg-[#0099ff] px-5 py-2 text-sm font-semibold text-white hover:bg-[#0088e6] cursor-pointer"
                    >
                      {t("btnSaveChanges")}
                    </button>
                  </div>
                </form>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ── TAB 4: POLICIES & CONFIG ── */}
      {activeTab === "policies" && (
        <form onSubmit={handleSaveConfig} className="space-y-6">
          <div className="w-full rounded-lg border border-gray-300 bg-white dark:border-gray-800 dark:bg-white/3 shadow-theme-xs">
            <div className="flex flex-wrap items-center justify-between gap-4 px-6 py-5">
              <div>
                <h3 className="text-base font-semibold text-gray-800 dark:text-white/90">
                  {t("policiesTitle")}
                </h3>
                <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
                  {t("policiesDesc")}
                </p>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setIsSimulatorOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3.5 py-2 text-xs font-medium text-gray-700 shadow-theme-xs transition hover:bg-gray-50 dark:border-gray-800 dark:bg-gray-900 dark:text-gray-200"
                >
                  <Play className="size-3.5 text-[#0099ff]" />
                  <span>{t("btnTestAssistant")}</span>
                </button>

                {!isMember && (
                  <button
                    type="submit"
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#0099ff] px-4 py-2 text-xs font-semibold text-white shadow-theme-xs transition hover:bg-[#0088e6]"
                  >
                    <Check className="size-3.5" />
                    <span>{t("btnSavePolicies")}</span>
                  </button>
                )}
              </div>
            </div>

            <div className="border-t border-gray-300 px-6 py-6 dark:border-gray-800">
              <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
              <div>
                <label className="text-sm font-medium text-gray-700 dark:text-gray-300">
                  {t("agentNameLabel")}
                </label>
                <input
                  type="text"
                  disabled={isMember}
                  value={config.name}
                  onChange={(e) => setConfig({ ...config, name: e.target.value })}
                  className="mt-1.5 w-full rounded-lg border border-gray-300 bg-white px-3.5 py-2 text-sm text-gray-900 focus:outline-hidden disabled:bg-gray-50 dark:border-gray-800 dark:bg-gray-950 dark:text-white"
                />
              </div>

              <div>
                <label className="text-sm font-medium text-gray-700 dark:text-gray-300">
                  {t("modelLabel")}
                </label>
                <input
                  type="text"
                  disabled
                  value={config.model}
                  className="mt-1.5 w-full rounded-lg border border-gray-300 bg-gray-50 px-3.5 py-2 text-sm text-gray-500 dark:border-gray-800 dark:bg-gray-900 dark:text-gray-400"
                />
              </div>

              <div>
                <div className="flex items-center justify-between">
                  <label className="text-sm font-medium text-gray-700 dark:text-gray-300">
                    {t("minConfidenceLabel")}
                  </label>
                  <span className="text-xs font-bold text-[#0099ff]">
                    {Math.round(config.confidenceThreshold * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min="0.70"
                  max="0.95"
                  step="0.01"
                  disabled={isMember}
                  value={config.confidenceThreshold}
                  onChange={(e) =>
                    setConfig({ ...config, confidenceThreshold: parseFloat(e.target.value) })
                  }
                  className="mt-2.5 w-full accent-[#0099ff]"
                />
                <span className="text-xs text-gray-400">
                  {t("confidenceHelper")}
                </span>
              </div>

              <div>
                <label className="text-sm font-medium text-gray-700 dark:text-gray-300">
                  {t("maxTurnsLabel")}
                </label>
                <input
                  type="number"
                  min="1"
                  max="6"
                  disabled={isMember}
                  value={config.maxAutoTurns}
                  onChange={(e) =>
                    setConfig({ ...config, maxAutoTurns: parseInt(e.target.value, 10) || 3 })
                  }
                  className="mt-1.5 w-full rounded-lg border border-gray-300 bg-white px-3.5 py-2 text-sm text-gray-900 focus:outline-hidden disabled:bg-gray-50 dark:border-gray-800 dark:bg-gray-950 dark:text-white"
                />
                <span className="text-xs text-gray-400">
                  {t("maxTurnsHelper")}
                </span>
              </div>

              <div>
                <label className="text-sm font-medium text-gray-700 dark:text-gray-300">
                  {t("handoffEmailLabel")}
                </label>
                <input
                  type="email"
                  disabled={isMember}
                  value={config.handoffEmail}
                  onChange={(e) => setConfig({ ...config, handoffEmail: e.target.value })}
                  className="mt-1.5 w-full rounded-lg border border-gray-300 bg-white px-3.5 py-2 text-sm text-gray-900 focus:outline-hidden disabled:bg-gray-50 dark:border-gray-800 dark:bg-gray-950 dark:text-white"
                />
              </div>
            </div>

            {/* ── SECCIÓN DESTACADA: OBJETIVO FINAL DE CONVERSIÓN (DESTINO / CTA) ── */}
            <div className="mt-6 rounded-lg border border-brand-200 bg-brand-50/20 p-5 dark:border-brand-900/50 dark:bg-brand-950/10 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                <div>
                  <h4 className="text-sm font-bold text-gray-900 dark:text-white flex items-center gap-2">
                    <Sparkles className="size-4 text-brand-500" />
                    <span>{t("goalSectionTitle")}</span>
                  </h4>
                  <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                    {t("goalSectionDesc")}
                  </p>
                </div>
                <span className="rounded-full bg-brand-100 text-brand-700 dark:bg-brand-900/50 dark:text-brand-300 text-[11px] font-semibold px-2.5 py-0.5 self-start sm:self-auto">
                  {config.conversionGoalType === "send_landing_demo"
                    ? t("goalTypeLandingDemo")
                    : config.conversionGoalType === "schedule_meeting"
                    ? t("goalTypeMeeting")
                    : t("goalTypeCustomLink")}
                </span>
              </div>

              {/* Selector de 3 Opciones de Objetivo Final */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                {/* Opción 1: Enviar Landing Page / Demo en Video */}
                <button
                  type="button"
                  disabled={isMember}
                  onClick={() => setConfig({ ...config, conversionGoalType: "send_landing_demo" })}
                  className={`p-3.5 rounded-lg border text-start transition flex flex-col justify-between gap-2 ${
                    config.conversionGoalType === "send_landing_demo"
                      ? "border-brand-500 bg-white dark:bg-gray-900 shadow-xs ring-2 ring-brand-500/20"
                      : "border-gray-200 dark:border-gray-800 bg-white/60 dark:bg-gray-900/40 hover:border-gray-300 dark:hover:border-gray-700"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="p-1.5 rounded-lg bg-blue-50 text-blue-600 dark:bg-blue-950 dark:text-blue-400">
                      <Video className="size-4" />
                    </span>
                    <span className={`size-3.5 rounded-full border flex items-center justify-center ${
                      config.conversionGoalType === "send_landing_demo"
                        ? "border-brand-500 bg-brand-500"
                        : "border-gray-300 dark:border-gray-700"
                    }`}>
                      {config.conversionGoalType === "send_landing_demo" && (
                        <span className="size-1.5 rounded-full bg-white" />
                      )}
                    </span>
                  </div>
                  <div>
                    <span className="block text-xs font-bold text-gray-900 dark:text-white">
                      {t("goalTypeLandingDemo")}
                    </span>
                    <span className="block text-[11px] text-gray-500 dark:text-gray-400 mt-0.5 leading-tight">
                      {t("goalTypeLandingDemoHelper")}
                    </span>
                  </div>
                </button>

                {/* Opción 2: Agendar Reunión Comercial */}
                <button
                  type="button"
                  disabled={isMember}
                  onClick={() => setConfig({ ...config, conversionGoalType: "schedule_meeting" })}
                  className={`p-3.5 rounded-lg border text-start transition flex flex-col justify-between gap-2 ${
                    config.conversionGoalType === "schedule_meeting"
                      ? "border-brand-500 bg-white dark:bg-gray-900 shadow-xs ring-2 ring-brand-500/20"
                      : "border-gray-200 dark:border-gray-800 bg-white/60 dark:bg-gray-900/40 hover:border-gray-300 dark:hover:border-gray-700"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="p-1.5 rounded-lg bg-emerald-50 text-emerald-600 dark:bg-emerald-950 dark:text-emerald-400">
                      <Calendar className="size-4" />
                    </span>
                    <span className={`size-3.5 rounded-full border flex items-center justify-center ${
                      config.conversionGoalType === "schedule_meeting"
                        ? "border-brand-500 bg-brand-500"
                        : "border-gray-300 dark:border-gray-700"
                    }`}>
                      {config.conversionGoalType === "schedule_meeting" && (
                        <span className="size-1.5 rounded-full bg-white" />
                      )}
                    </span>
                  </div>
                  <div>
                    <span className="block text-xs font-bold text-gray-900 dark:text-white">
                      {t("goalTypeMeeting")}
                    </span>
                    <span className="block text-[11px] text-gray-500 dark:text-gray-400 mt-0.5 leading-tight">
                      {t("goalTypeMeetingHelper")}
                    </span>
                  </div>
                </button>

                {/* Opción 3: Enlace Personalizado */}
                <button
                  type="button"
                  disabled={isMember}
                  onClick={() => setConfig({ ...config, conversionGoalType: "custom_link" })}
                  className={`p-3.5 rounded-lg border text-start transition flex flex-col justify-between gap-2 ${
                    config.conversionGoalType === "custom_link"
                      ? "border-brand-500 bg-white dark:bg-gray-900 shadow-xs ring-2 ring-brand-500/20"
                      : "border-gray-200 dark:border-gray-800 bg-white/60 dark:bg-gray-900/40 hover:border-gray-300 dark:hover:border-gray-700"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="p-1.5 rounded-lg bg-purple-50 text-purple-600 dark:bg-purple-950 dark:text-purple-400">
                      <Link2 className="size-4" />
                    </span>
                    <span className={`size-3.5 rounded-full border flex items-center justify-center ${
                      config.conversionGoalType === "custom_link"
                        ? "border-brand-500 bg-brand-500"
                        : "border-gray-300 dark:border-gray-700"
                    }`}>
                      {config.conversionGoalType === "custom_link" && (
                        <span className="size-1.5 rounded-full bg-white" />
                      )}
                    </span>
                  </div>
                  <div>
                    <span className="block text-xs font-bold text-gray-900 dark:text-white">
                      {t("goalTypeCustomLink")}
                    </span>
                    <span className="block text-[11px] text-gray-500 dark:text-gray-400 mt-0.5 leading-tight">
                      {t("goalTypeCustomLinkHelper")}
                    </span>
                  </div>
                </button>
              </div>

              {/* Campos Editables de la URL, Título y Frase de la IA */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-3 border-t border-brand-100 dark:border-brand-900/30">
                <div>
                  <label className="text-xs font-semibold text-gray-700 dark:text-gray-300">
                    {config.conversionGoalType === "schedule_meeting"
                      ? t("bookingLinkLabel")
                      : t("targetUrlLabel")}
                  </label>
                  <input
                    type="text"
                    disabled={isMember}
                    value={config.targetUrl || config.bookingLink || ""}
                    onChange={(e) =>
                      setConfig({
                        ...config,
                        targetUrl: e.target.value,
                        bookingLink: e.target.value,
                      })
                    }
                    placeholder={
                      config.conversionGoalType === "schedule_meeting"
                        ? "https://cal.inhubflow.com/demo-20min"
                        : "https://inhubflow.com/demo"
                    }
                    className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3.5 py-2 text-xs text-gray-900 focus:outline-hidden disabled:bg-gray-50 dark:border-gray-800 dark:bg-gray-950 dark:text-white"
                  />
                  <span className="text-[11px] text-gray-400 mt-0.5 block">
                    {config.conversionGoalType === "schedule_meeting"
                      ? t("bookingLinkHelper")
                      : t("targetUrlHelper")}
                  </span>
                </div>

                <div>
                  <label className="text-xs font-semibold text-gray-700 dark:text-gray-300">
                    {t("targetUrlTitleLabel")}
                  </label>
                  <input
                    type="text"
                    disabled={isMember}
                    value={config.targetUrlTitle || ""}
                    onChange={(e) => setConfig({ ...config, targetUrlTitle: e.target.value })}
                    placeholder="Ej. Presentación y Demostración en Video"
                    className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3.5 py-2 text-xs text-gray-900 focus:outline-hidden disabled:bg-gray-50 dark:border-gray-800 dark:bg-gray-950 dark:text-white"
                  />
                  <span className="text-[11px] text-gray-400 mt-0.5 block">
                    {t("targetUrlTitleHelper")}
                  </span>
                </div>

                <div className="sm:col-span-2">
                  <label className="text-xs font-semibold text-gray-700 dark:text-gray-300">
                    {t("ctaPitchLabel")}
                  </label>
                  <input
                    type="text"
                    disabled={isMember}
                    value={config.ctaPitchText || ""}
                    onChange={(e) => setConfig({ ...config, ctaPitchText: e.target.value })}
                    placeholder="Ej. Te comparto el enlace directo a nuestra presentación interactiva para que puedas evaluarla:"
                    className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3.5 py-2 text-xs text-gray-900 focus:outline-hidden disabled:bg-gray-50 dark:border-gray-800 dark:bg-gray-950 dark:text-white"
                  />
                  <span className="text-[11px] text-gray-400 mt-0.5 block">
                    {t("ctaPitchHelper")}
                  </span>
                </div>
              </div>
            </div>

            <div className="mt-5 space-y-4">
              <div>
                <label className="text-sm font-medium text-gray-700 dark:text-gray-300">
                  {t("systemPromptLabel")}
                </label>
                <textarea
                  rows={3}
                  disabled={isMember}
                  value={config.systemPrompt}
                  onChange={(e) => setConfig({ ...config, systemPrompt: e.target.value })}
                  className="mt-1.5 w-full rounded-lg border border-gray-300 bg-white p-3 text-sm leading-relaxed text-gray-900 focus:outline-hidden disabled:bg-gray-50 dark:border-gray-800 dark:bg-gray-950 dark:text-white"
                />
              </div>

              <div>
                <label className="text-sm font-medium text-gray-700 dark:text-gray-300">
                  {t("customInstructionsLabel")}
                </label>
                <textarea
                  rows={3}
                  disabled={isMember}
                  value={config.customInstructions}
                  onChange={(e) => setConfig({ ...config, customInstructions: e.target.value })}
                  className="mt-1.5 w-full rounded-lg border border-gray-300 bg-white p-3 text-sm leading-relaxed text-gray-900 focus:outline-hidden disabled:bg-gray-50 dark:border-gray-800 dark:bg-gray-950 dark:text-white"
                />
              </div>
            </div>

            {!isMember && (
              <div className="mt-6 flex flex-wrap items-center justify-end gap-3 border-t border-gray-200 pt-4 dark:border-gray-800">
                <button
                  type="button"
                  onClick={() => setIsSimulatorOpen(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-4 py-2 text-sm font-medium text-gray-700 shadow-theme-xs transition hover:bg-gray-50 dark:border-gray-800 dark:bg-gray-900 dark:text-gray-200"
                >
                  <Play className="size-3.5 text-[#0099ff]" />
                  <span>{t("btnTestAssistant")}</span>
                </button>

                <button
                  type="submit"
                  className="inline-flex items-center gap-2 rounded-lg bg-[#0099ff] px-5 py-2.5 text-sm font-semibold text-white shadow-theme-xs transition hover:bg-[#0088e6]"
                >
                  <Check className="size-4" />
                  <span>{t("btnSavePolicies")}</span>
                </button>
              </div>
            )}
            </div>
          </div>
        </form>
      )}

      {/* ── MODAL: SIMULADOR INTERACTIVO ── */}
      {isSimulatorOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs">
          <div className="relative w-full max-w-4xl max-h-[90vh] overflow-y-auto rounded-lg border border-gray-300 bg-white p-6 shadow-xl dark:border-gray-800 dark:bg-gray-900">
            {/* Modal Header */}
            <div className="flex items-center justify-between border-b border-gray-200 pb-3 dark:border-gray-800">
              <div className="flex items-center gap-2.5">
                <div className="flex size-8 items-center justify-center rounded-lg bg-[#0099ff]/10 text-[#0099ff]">
                  <Play className="size-4" />
                </div>
                <div>
                  <h4 className="text-base font-bold text-gray-900 dark:text-white">
                    {t("modalSimulatorTitle")}
                  </h4>
                  <p className="text-sm text-gray-500 dark:text-gray-400">
                    {t("modalSimulatorDesc")}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsSimulatorOpen(false)}
                className="h-[26px] w-[26px] rounded-lg border border-gray-200 text-gray-500 hover:bg-gray-100 hover:text-gray-800 dark:border-gray-700 dark:text-gray-400 dark:hover:bg-gray-800 inline-flex items-center justify-center transition shrink-0"
              >
                <X className="size-3.5" />
              </button>
            </div>

            {/* Modal Body: Two Column Simulator */}
            <div className="mt-4 grid grid-cols-1 gap-6 lg:grid-cols-2">
              {/* Left Column: Input */}
              <div className="space-y-4">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-sm font-medium text-gray-700 dark:text-gray-300">
                      {t("simLeadName")}
                    </label>
                    <input
                      type="text"
                      value={simSender}
                      onChange={(e) => setSimSender(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3.5 py-2 text-sm text-gray-900 focus:outline-hidden dark:border-gray-800 dark:bg-gray-950 dark:text-white"
                    />
                  </div>
                  <div>
                    <label className="text-sm font-medium text-gray-700 dark:text-gray-300">
                      {t("simLeadCompany")}
                    </label>
                    <input
                      type="text"
                      value={simCompany}
                      onChange={(e) => setSimCompany(e.target.value)}
                      className="mt-1 w-full rounded-lg border border-gray-300 bg-white px-3.5 py-2 text-sm text-gray-900 focus:outline-hidden dark:border-gray-800 dark:bg-gray-950 dark:text-white"
                    />
                  </div>
                </div>

                <div>
                  <label className="text-sm font-medium text-gray-700 dark:text-gray-300">
                    {t("simInboundMsg")}
                  </label>
                  <textarea
                    rows={4}
                    value={simText}
                    onChange={(e) => setSimText(e.target.value)}
                    placeholder={t("simMsgPlaceholder")}
                    className="mt-1.5 w-full rounded-lg border border-gray-300 bg-white p-3 text-sm leading-relaxed text-gray-900 focus:outline-hidden dark:border-gray-800 dark:bg-gray-950 dark:text-white"
                  />
                </div>

                {/* Ejemplos Rápidos */}
                <div>
                  <span className="text-xs leading-5 font-normal tracking-normal text-gray-400 uppercase">
                    {t("simQuickCases")}
                  </span>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {[
                      "¿Cuánto cuesta para 5 cuentas de mi equipo?",
                      "Ya usamos Waalaxy, ¿qué tienen de diferente?",
                      "Me interesa tener una llamada esta semana para verlo en vivo.",
                      "Por favor remuéveme de tu lista de contactos.",
                      "Quiero hablar con una persona de soporte por teléfono.",
                    ].map((sample, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => {
                          setSimText(sample);
                        }}
                        className="rounded-lg border border-gray-200 bg-gray-50 px-3 py-1.5 text-sm font-medium text-gray-600 transition hover:border-[#0099ff] hover:text-[#0099ff] dark:border-gray-800 dark:bg-gray-800 dark:text-gray-300"
                      >
                        {sample}
                      </button>
                    ))}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleRunSimulation}
                  disabled={isSimulating || !simText.trim()}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-[#0099ff] px-4 py-2.5 text-sm font-semibold text-white shadow-theme-xs transition hover:bg-[#0088e6] disabled:opacity-50"
                >
                  {isSimulating ? (
                    <>
                      <Clock className="size-4 animate-spin" />
                      <span>{t("btnSimulating")}</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="size-4" />
                      <span>{t("btnSimulate")}</span>
                    </>
                  )}
                </button>
              </div>

              {/* Right Column: Output */}
              <div className="space-y-4 rounded-lg border border-gray-300 bg-gray-50/50 p-4 dark:border-gray-800 dark:bg-gray-850">
                <h4 className="text-sm font-semibold text-gray-900 dark:text-white">
                  {t("simAnalysisTitle")}
                </h4>

                {!simResult ? (
                  <div className="rounded-lg border border-dashed border-gray-300 p-10 text-center dark:border-gray-800">
                    <Brain className="mx-auto size-8 text-gray-400" />
                    <p className="mt-2 text-xs text-gray-500">
                      {t("simEmptyDesc")}
                    </p>
                  </div>
                ) : (
                  <div className="space-y-4">
                    {/* Badges de Decisión */}
                    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                      <div className="rounded-lg border border-gray-300 bg-white p-2.5 dark:border-gray-800 dark:bg-gray-900">
                        <div className="text-xs leading-5 font-normal tracking-normal text-gray-400 uppercase">{t("colIntent")}</div>
                        <div className="mt-1 text-xs font-bold text-gray-900 dark:text-white">
                          {simResult.intent}
                        </div>
                      </div>

                      <div className="rounded-lg border border-gray-300 bg-white p-2.5 dark:border-gray-800 dark:bg-gray-900">
                        <div className="text-xs leading-5 font-normal tracking-normal text-gray-400 uppercase">{t("colConfidence")}</div>
                        <div className="mt-1 text-xs font-bold text-[#0099ff]">
                          {Math.round(simResult.confidence * 100)}%
                        </div>
                      </div>

                      <div className="rounded-lg border border-gray-300 bg-white p-2.5 dark:border-gray-800 dark:bg-gray-900">
                        <div className="text-xs leading-5 font-normal tracking-normal text-gray-400 uppercase">{t("colAction")}</div>
                        <div className="mt-1 text-xs font-bold text-emerald-600">
                          {simResult.recommendedAction}
                        </div>
                      </div>

                      <div className="rounded-lg border border-gray-300 bg-white p-2.5 dark:border-gray-800 dark:bg-gray-900">
                        <div className="text-xs leading-5 font-normal tracking-normal text-gray-400 uppercase">{t("colLatency")}</div>
                        <div className="mt-1 text-xs font-bold text-gray-700 dark:text-gray-300">
                          {simResult.latencyMs} ms
                        </div>
                      </div>
                    </div>

                    {/* Razonamiento */}
                    <div className="rounded-lg border border-gray-300 bg-white p-3 dark:border-gray-800 dark:bg-gray-900">
                      <span className="text-xs leading-5 font-normal tracking-normal text-gray-400 uppercase">
                        {t("reasoningSummary")}
                      </span>
                      <p className="mt-1.5 text-sm leading-relaxed text-gray-700 dark:text-gray-200">
                        {simResult.reasoningSummary}
                      </p>
                    </div>

                    {/* Borrador Generado */}
                    <div>
                      <span className="text-xs leading-5 font-normal tracking-normal text-gray-400 uppercase">
                        {t("suggestedReplyDraft")}
                      </span>
                      <div className="mt-1.5 rounded-lg border border-[#0099ff]/20 bg-white p-3.5 text-sm leading-relaxed text-gray-800 whitespace-pre-wrap dark:bg-gray-900 dark:text-gray-200">
                        {simResult.replyDraft}
                      </div>
                    </div>

                    {/* Citas */}
                    {simResult.citations.length > 0 && (
                      <div className="flex flex-wrap items-center gap-1.5 text-xs text-gray-500">
                        <BookOpen className="size-3 text-[#0099ff]" />
                        <span>{t("citationsApplied")}</span>
                        {simResult.citations.map((c, i) => (
                          <span
                            key={i}
                            className="rounded-lg bg-gray-200/60 px-1.5 py-0.5 font-medium text-gray-700 dark:bg-gray-800 dark:text-gray-300"
                          >
                            {c}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}