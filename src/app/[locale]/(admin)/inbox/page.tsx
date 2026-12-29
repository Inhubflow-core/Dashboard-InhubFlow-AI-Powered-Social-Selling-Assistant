"use client";

import PageBreadcrumb from "@/components/common/PageBreadCrumb";
import ProspectAvatar from "@/components/leads/ProspectAvatar";
import { Link } from "@/i18n/navigation";
import {
  addIncomingMessageToConversation,
  getConversationSlaInfo,
  getInboxConversations,
  hydrateInboxFromDb,
  INBOX_CHANGE_EVENT,
  markConversationAsRead,
  openOrCreateConversationForLead,
  refreshConversationWithAutonomousSdr,
  sendMessageToConversation,
  updateConversationStage,
  setConversationUnipileChatId,
} from "@/lib/inbox/store";
import type { ChatConversation } from "@/lib/inbox/types";
import { useAuth } from "@/context/AuthContext";
import { getActiveAccountForUser } from "@/lib/unipile/store";
import {
  ArrowRight,
  Bot,
  Briefcase,
  Calendar,
  CheckCheck,
  ChevronRight,
  ExternalLink,
  FileText,
  MapPin,
  MessageSquare,
  Mic,
  Paperclip,
  Play,
  RefreshCw,
  Search,
  Send,
  Sparkles,
  UserCheck,
  Volume2,
  ShieldCheck,
  ShieldAlert,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  DEFAULT_SDR_CONFIG,
  getStoredSdrConfig,
  hydrateSdrStateFromDb,
  SDR_CHANGE_EVENT,
  setSdrMode,
} from "@/lib/sdr/store";
import type { SdrAgentConfig, SdrMode } from "@/lib/sdr/types";
import { useTranslations } from "next-intl";

const STAGES = [
  { id: "lead_captured", name: "1. Lead Captado" },
  { id: "in_sequence", name: "2. En Secuencia" },
  { id: "connected_material_sent", name: "3. Conectado / Material Entregado" },
  { id: "interested", name: "4. Conversacion Activa / Interesado" },
  { id: "meeting_scheduled", name: "5. Demo / Reunion Agendada" },
  { id: "proposal_sent", name: "6. Propuesta Presentada" },
  { id: "won", name: "7. Ganado (Closed Won)" },
];

export default function InboxPage() {
  const t = useTranslations("inbox");
  const { currentUser } = useAuth();
  const [conversations, setConversations] = useState<ChatConversation[]>([]);
  const [activeConvId, setActiveConvId] = useState<string>("");
  const [filterCampaign, setFilterCampaign] = useState<string>("all");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [tabFilter, setTabFilter] = useState<"all" | "unread" | "sla">("all");
  const [messageInput, setMessageInput] = useState<string>("");
  const [isPlayingAudio, setIsPlayingAudio] = useState<string | null>(null);
  const [isSyncingChats, setIsSyncingChats] = useState(false);
  const [isRegeneratingSdr, setIsRegeneratingSdr] = useState(false);
  const [notificationMsg, setNotificationMsg] = useState<string | null>(null);
  const [sdrConfig, setSdrConfig] = useState<SdrAgentConfig>(DEFAULT_SDR_CONFIG);
  const sdrMode: SdrMode = sdrConfig.mode;
  const pdfInputRef = useRef<HTMLInputElement | null>(null);

  const activeAccount = useMemo(() => getActiveAccountForUser(currentUser), [currentUser]);
  const currentSenderName = activeAccount?.name || currentUser?.name || "Mi Cuenta LinkedIn";
  const currentAccountId = (activeAccount as any)?.unipileAccountId || activeAccount?.id || "";

  useEffect(() => {
    const syncSdrConfig = () => {
      setSdrConfig(getStoredSdrConfig());
    };
    syncSdrConfig();

    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      const leadParam = params.get("leadName") || params.get("leadId");
      if (leadParam && leadParam.trim()) {
        const { conversations: nextList, targetConvId } = openOrCreateConversationForLead(leadParam.trim());
        setConversations(nextList);
        if (targetConvId) {
          setActiveConvId(targetConvId);
        } else if (nextList.length > 0) {
          setActiveConvId(nextList[0].id);
        }
      } else {
        const list = getInboxConversations();
        setConversations(list);
        if (list.length > 0) {
          setActiveConvId(list[0].id);
        }
      }
    }

    const syncInbox = () => {
      setConversations(getInboxConversations());
    };

    void hydrateInboxFromDb().then((hydrated) => {
      if (hydrated && hydrated.length > 0 && typeof window !== "undefined") {
        const params = new URLSearchParams(window.location.search);
        const leadParam = (params.get("leadName") || params.get("leadId") || "").trim().toLowerCase();
        if (leadParam) {
          const found = hydrated.find(
            (c) => c.leadId.toLowerCase() === leadParam || c.leadName.toLowerCase().includes(leadParam)
          );
          if (found) setActiveConvId(found.id);
        }
      }
    });
    void hydrateSdrStateFromDb().then(() => {
      syncSdrConfig();
    });

    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        void hydrateInboxFromDb();
        void hydrateSdrStateFromDb().then(syncSdrConfig);
      }
    };

    window.addEventListener(INBOX_CHANGE_EVENT, syncInbox);
    window.addEventListener(SDR_CHANGE_EVENT, syncSdrConfig);
    window.addEventListener("storage", syncInbox);
    window.addEventListener("storage", syncSdrConfig);
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      window.removeEventListener(INBOX_CHANGE_EVENT, syncInbox);
      window.removeEventListener(SDR_CHANGE_EVENT, syncSdrConfig);
      window.removeEventListener("storage", syncInbox);
      window.removeEventListener("storage", syncSdrConfig);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, []);

  const activeConversation = useMemo(() => {
    return conversations.find((c) => c.id === activeConvId) || conversations[0] || null;
  }, [conversations, activeConvId]);

  const filteredConversations = useMemo(() => {
    return conversations.filter((c) => {
      const matchSearch =
        c.leadName.toLowerCase().includes(searchQuery.toLowerCase()) ||
        c.company.toLowerCase().includes(searchQuery.toLowerCase()) ||
        c.lastMessage.toLowerCase().includes(searchQuery.toLowerCase());

      const matchCampaign = filterCampaign === "all" || c.campaignSource === filterCampaign;

      const sla = getConversationSlaInfo(c);
      const matchTab =
        tabFilter === "all"
          ? true
          : tabFilter === "unread"
          ? c.unread
          : sla.level === "warning" || sla.level === "critical";

      return matchSearch && matchCampaign && matchTab;
    });
  }, [conversations, searchQuery, filterCampaign, tabFilter]);

  const unreadCount = useMemo(() => {
    return conversations.filter((c) => c.unread).length;
  }, [conversations]);

  const slaUrgentCount = useMemo(() => {
    return conversations.filter((c) => {
      const sla = getConversationSlaInfo(c);
      return sla.level === "warning" || sla.level === "critical";
    }).length;
  }, [conversations]);

  const handleRegenerateAutonomousSdr = async () => {
    if (!activeConversation || isRegeneratingSdr) return;
    setIsRegeneratingSdr(true);
    try {
      const res = await refreshConversationWithAutonomousSdr(activeConversation.id);
      if (res.ok) {
        setConversations(getInboxConversations());
        showNotice(t("slaRefreshedOk"));
      } else {
        showNotice(t("slaRefreshedErr"));
      }
    } finally {
      setIsRegeneratingSdr(false);
    }
  };

  const uniqueCampaigns = useMemo(() => {
    return Array.from(new Set(conversations.map((c) => c.campaignSource)));
  }, [conversations]);

  const handleSelectConversation = (conv: ChatConversation) => {
    setActiveConvId(conv.id);
    if (conv.unread) {
      const updated = markConversationAsRead(conv.id);
      setConversations(updated);
    }
  };

  const handleSendMessage = (textToSend?: string) => {
    const text = textToSend !== undefined ? textToSend : messageInput;
    if (!text.trim() || !activeConversation) return;

    const targetConvId = activeConversation.id;
    const updated = sendMessageToConversation(
      targetConvId,
      text.trim(),
      undefined,
      currentSenderName
    );
    setConversations(updated);
    setMessageInput("");

    // Sincronizar salida con LinkedIn vía Unipile
    fetch("/api/unipile/messages", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        accountId: currentAccountId || undefined,
        chatId: activeConversation.unipileChatId || targetConvId,
        leadName: activeConversation.leadName,
        leadId: activeConversation.leadId,
        text: text.trim(),
      }),
    })
      .then(async (res) => {
        if (!res.ok) {
          const errData = await res.json().catch(() => ({}));
          console.warn("[Inbox] Error enviando a Unipile:", errData);
          showNotice("No se pudo entregar por LinkedIn en este momento; guardado en historial.");
        } else {
          const data = await res.json();
          if (data.chatId && data.chatId !== activeConversation.unipileChatId) {
            setConversationUnipileChatId(targetConvId, data.chatId);
            setConversations((prev) =>
              prev.map((c) => (c.id === targetConvId ? { ...c, unipileChatId: data.chatId } : c))
            );
          }
        }
      })
      .catch((err) => {
        console.warn("[Inbox] Error enviando a Unipile:", err);
        showNotice("Error de red al enviar por LinkedIn; guardado localmente.");
      });
  };

  const handleSyncUnipileChats = async () => {
    if (!currentAccountId) {
      showNotice("Conecta o selecciona una cuenta activa de LinkedIn para sincronizar chats.");
      return;
    }
    setIsSyncingChats(true);
    try {
      const cleanAccId = String(currentAccountId).replace(/^acc-li-/, "");
      const res = await fetch(`/api/unipile/messages?accountId=${encodeURIComponent(cleanAccId)}`);
      const data = await res.json();
      const chats = Array.isArray(data?.data) ? data.data : (data?.data?.items || []);
      const existingConvs = getInboxConversations();
      let imported = 0;
      for (const chat of chats.slice(0, 15)) {
        const sender = chat.name || chat.attendee_name;
        const lastMsgObj = chat.last_message;
        const isOutbound =
          lastMsgObj?.is_sender === 1 ||
          lastMsgObj?.is_sender === true ||
          lastMsgObj?.from_me === true ||
          lastMsgObj?.sender === "me";
        if (isOutbound) continue;

        const lastMsgText = String(lastMsgObj?.text || chat.snippet || "").trim();
        if (!sender || !lastMsgText) continue;

        const lastMsgId = lastMsgObj?.id ? String(lastMsgObj.id) : "";
        const existingConv = existingConvs.find(
          (c) =>
            c.unipileChatId === chat.id ||
            c.id === chat.id ||
            c.leadName.toLowerCase().trim() === String(sender).toLowerCase().trim()
        );
        const alreadyImported = existingConv?.messages?.some(
          (m) =>
            (lastMsgId && m.id === lastMsgId) ||
            (!m.isSender && m.text.trim() === lastMsgText)
        );
        if (alreadyImported) continue;

        addIncomingMessageToConversation(chat.id, lastMsgText, sender);
        imported++;
      }
      setConversations(getInboxConversations());
      showNotice(
        imported > 0
          ? `Sincronización completada: ${chats.length} chat(s) consultados.`
          : "Chats sincronizados al día."
      );
    } catch {
      showNotice("No se pudieron consultar chats en LinkedIn en este momento.");
    } finally {
      setIsSyncingChats(false);
    }
  };

  const handleSelectAiSuggestion = (suggestion: string) => {
    setMessageInput(suggestion);
  };

  const isMeetingGoal = sdrConfig.conversionGoalType === "schedule_meeting";
  const isLandingDemoGoal = sdrConfig.conversionGoalType === "send_landing_demo";

  const handleSendAiSuggestionDirectly = (suggestion: string) => {
    handleSendMessage(suggestion);
    showNotice("Respuesta inteligente enviada por SDR Co-Pilot");
  };

  const handleSendConversionLink = () => {
    if (!activeConversation) return;
    const destUrl = sdrConfig.targetUrl || sdrConfig.bookingLink || "https://inhubflow.com/demo";
    let messageText = "";

    if (isMeetingGoal) {
      messageText = `Puedes elegir el horario que mejor te convenga directamente en mi calendario de reuniones: ${destUrl}`;
    } else if (isLandingDemoGoal) {
      messageText = `Te comparto aquí el enlace directo a nuestra presentación y demostración en video para que la revises a tu propio ritmo:\n${destUrl}\nDesde esa misma página puedes activar tu acceso si te resulta de valor.`;
    } else {
      const pitch = sdrConfig.ctaPitchText || "Te comparto el enlace directo a continuación:";
      messageText = `${pitch}\n${destUrl}`;
    }

    handleSendMessage(messageText);
    showNotice(
      isMeetingGoal
        ? "Enlace de agendamiento enviado exitosamente"
        : "Enlace de presentación y demo enviado exitosamente"
    );
  };

  const handleSendVoiceNote = () => {
    if (!activeConversation) return;
    showNotice(
      "El envío de notas de voz por Unipile aún no está disponible. Envíala directamente desde LinkedIn."
    );
  };

  const handleUploadPdfAttachment = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      showNotice(
        `El envío de archivos adjuntos (${file.name}) por Unipile aún no está soportado. Comparte un enlace en el mensaje o envíalo desde LinkedIn.`
      );
    }
    e.target.value = "";
  };

  const handleSendPdfAttachment = () => {
    if (!activeConversation) return;
    pdfInputRef.current?.click();
  };

  const handleChangeStage = (newStageId: string) => {
    if (!activeConversation) return;
    const found = STAGES.find((s) => s.id === newStageId);
    if (!found) return;
    const updated = updateConversationStage(activeConversation.id, found.name, found.id);
    setConversations(updated);
    showNotice(`Etapa de CRM actualizada a: ${found.name}`);
  };

  const showNotice = (msg: string) => {
    setNotificationMsg(msg);
    setTimeout(() => {
      setNotificationMsg(null);
    }, 3500);
  };

  return (
    <div className="w-full space-y-6">
      <PageBreadcrumb pageTitle={t("pageTitle")} />

      {/* Toast Notificacion */}
      {notificationMsg && (
        <div className="fixed top-20 right-6 z-50 flex items-center gap-2 rounded-lg bg-gray-900 border border-brand-500/30 px-4 py-2.5 text-xs text-white shadow-xl dark:bg-black">
          <Sparkles className="size-4 text-brand-400 animate-pulse" />
          <span>{notificationMsg}</span>
        </div>
      )}

      {/* Card Principal: Bandeja de Entrada Comercial & Filtros */}
      <div className="w-full rounded-lg border border-gray-300 bg-white dark:border-gray-800 dark:bg-white/3 shadow-theme-xs">
        <div className="flex flex-wrap items-center justify-between gap-4 px-6 py-5">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-base font-semibold text-gray-800 dark:text-white/90">
                {t("pageTitle")}
              </h3>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/20 bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-700 dark:bg-emerald-950/30 dark:text-emerald-400">
                <span className="size-1.5 rounded-full bg-emerald-500 animate-pulse" />
                {t("cloudSync")}
              </span>
            </div>
            <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
              {t("cardDesc")}
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={isSyncingChats}
              onClick={handleSyncUnipileChats}
              className="inline-flex items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3.5 py-2 text-xs font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-300 shadow-theme-xs transition"
            >
              <RefreshCw className={`size-3.5 text-emerald-600 ${isSyncingChats ? "animate-spin" : ""}`} />
              <span>{isSyncingChats ? "Sincronizando..." : "Sincronizar Chats"}</span>
            </button>
            <Link
              href="/sdr"
              className="inline-flex items-center gap-1.5 rounded-lg border border-gray-300 bg-white px-3.5 py-2 text-xs font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-300 shadow-theme-xs transition"
            >
              <Bot className="size-3.5 text-[#0099ff]" />
              <span>SDR Copilot ({sdrMode === "auto" ? "Auto" : "Copiloto"})</span>
            </Link>
          </div>
        </div>

        {/* Filtros de Búsqueda y Segmentación (exacto formato de Leads & CRM) */}
        <div className="border-t border-gray-300 px-6 py-4 dark:border-gray-800 grid grid-cols-1 sm:grid-cols-3 gap-3">
          {/* Col 1: Búsqueda */}
          <div className="relative">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 size-4 text-gray-400" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t("searchPlaceholder")}
              className="w-full rounded-lg border border-gray-300 bg-gray-50 pl-10 pr-3.5 py-2 text-xs text-gray-800 focus:border-brand-500 focus:outline-hidden dark:border-gray-700 dark:bg-gray-800 dark:text-white"
            />
          </div>

          {/* Col 2: Selector de Campaña */}
          <div>
            <select
              value={filterCampaign}
              onChange={(e) => setFilterCampaign(e.target.value)}
              aria-label={t("filterCampaignAria")}
              className="w-full rounded-lg border border-gray-300 bg-gray-50 px-3.5 py-2 text-xs text-gray-700 focus:border-brand-500 focus:outline-hidden dark:border-gray-700 dark:bg-gray-800 dark:text-gray-300"
            >
              <option value="all">{t("allCampaigns")}</option>
              {uniqueCampaigns.map((camp) => (
                <option key={camp} value={camp}>
                  {camp}
                </option>
              ))}
            </select>
          </div>

          {/* Col 3: Selector de Pestañas / Filtro de Estado (Todas / No Leídas) */}
          <div className="inline-flex rounded-lg border border-gray-300 bg-gray-50 p-1 dark:border-gray-800 dark:bg-gray-800/60 w-full justify-center">
            <button
              type="button"
              onClick={() => setTabFilter("all")}
              className={`flex-1 flex items-center justify-center gap-1.5 rounded-lg py-1 text-xs font-medium transition ${
                tabFilter === "all"
                  ? "bg-[#0099ff] text-white shadow-xs font-semibold"
                  : "text-gray-600 hover:text-gray-900 dark:text-gray-400"
              }`}
            >
              <span>{t("filterAll")}</span>
              <span className={`text-[10px] px-1.5 py-0.2 rounded-full font-bold ${
                tabFilter === "all" ? "bg-white/20 text-white" : "bg-gray-200 text-gray-700 dark:bg-gray-700 dark:text-gray-300"
              }`}>
                {conversations.length}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setTabFilter("unread")}
              className={`flex-1 flex items-center justify-center gap-1.5 rounded-lg py-1 text-xs font-medium transition ${
                tabFilter === "unread"
                  ? "bg-[#0099ff] text-white shadow-xs font-semibold"
                  : "text-gray-600 hover:text-gray-900 dark:text-gray-400"
              }`}
            >
              <span>{t("filterUnread")}</span>
              {unreadCount > 0 ? (
                <span className={`text-[10px] px-1.5 py-0.2 rounded-full font-bold ${
                  tabFilter === "unread" ? "bg-white text-[#0099ff]" : "bg-brand-500 text-white"
                }`}>
                  {unreadCount}
                </span>
              ) : (
                <span className="text-[10px] px-1.5 py-0.2 rounded-full bg-gray-200 text-gray-700 dark:bg-gray-700 dark:text-gray-300">
                  0
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setTabFilter("sla")}
              className={`flex-1 flex items-center justify-center gap-1.5 rounded-lg py-1 text-xs font-medium transition ${
                tabFilter === "sla"
                  ? "bg-rose-600 text-white shadow-xs font-semibold"
                  : "text-gray-600 hover:text-gray-900 dark:text-gray-400"
              }`}
            >
              <span>{t("filterSla")}</span>
              <span
                className={`text-[10px] px-1.5 py-0.2 rounded-full font-bold ${
                  tabFilter === "sla"
                    ? "bg-white text-rose-600"
                    : slaUrgentCount > 0
                    ? "bg-rose-500 text-white"
                    : "bg-gray-200 text-gray-700 dark:bg-gray-700 dark:text-gray-300"
                }`}
              >
                {slaUrgentCount}
              </span>
            </button>
          </div>
        </div>
      </div>

      {/* Contenedor Principal */}
      <div className="w-full min-h-[680px] grid grid-cols-12 gap-0 rounded-lg border border-gray-300 bg-white overflow-hidden shadow-theme-xs dark:border-gray-800 dark:bg-gray-900">
        {/* Panel Izquierdo: Lista de Conversaciones */}
        <div className="col-span-12 md:col-span-4 lg:col-span-4 border-r border-gray-300 dark:border-gray-800 flex flex-col h-full bg-gray-50/50 dark:bg-gray-900">
          <div className="flex items-center justify-between px-4 py-3 border-b border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900">
            <span className="text-xs font-semibold text-gray-700 dark:text-gray-300 uppercase tracking-wider">
              {filteredConversations.length} {filteredConversations.length === 1 ? "Conversación" : "Conversaciones"}
            </span>
            {unreadCount > 0 && (
              <span className="text-[10px] px-2 py-0.5 rounded-full bg-brand-500/10 text-brand-600 dark:text-brand-400 font-bold">
                {unreadCount} {t("filterUnread").toLowerCase()}
              </span>
            )}
          </div>

          {/* Lista scrolleable */}
          <div className="flex-1 overflow-y-auto custom-scrollbar divide-y divide-gray-300 dark:divide-gray-800">
            {filteredConversations.length === 0 ? (
              <div className="p-8 text-center text-xs text-gray-400">
                {t("noConversations")}
              </div>
            ) : (
              filteredConversations.map((conv) => {
                const isActive = activeConversation?.id === conv.id;
                return (
                  <div
                    key={conv.id}
                    onClick={() => handleSelectConversation(conv)}
                    className={`p-3.5 cursor-pointer transition relative ${
                      isActive
                        ? "bg-brand-50/80 border-l-4 border-l-brand-500 dark:bg-brand-950/20"
                        : "hover:bg-gray-50 dark:hover:bg-white/3"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0 flex-1">
                        <ProspectAvatar
                          imageUrl={conv.avatarUrl}
                          name={conv.leadName}
                          size="md"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <h4 className="text-sm font-semibold text-gray-900 dark:text-white truncate">
                              {conv.leadName}
                            </h4>
                            {conv.unread && (
                              <span className="size-2 rounded-full bg-brand-500 shrink-0" />
                            )}
                          </div>
                          <p className="text-xs text-gray-500 dark:text-gray-400 truncate mt-0.5">
                            {conv.leadTitle}{conv.company ? ` · ${conv.company}` : ""}
                          </p>
                        </div>
                      </div>
                      <span className="text-xs text-gray-400 whitespace-nowrap shrink-0 mt-0.5">
                        {conv.lastMessageTime}
                      </span>
                    </div>

                    <p className={`text-xs mt-1.5 line-clamp-2 leading-relaxed ${conv.unread ? "font-medium text-gray-900 dark:text-gray-100" : "text-gray-600 dark:text-gray-400"}`}>
                      {conv.lastMessage}
                    </p>
                    {(() => {
                      const sla = getConversationSlaInfo(conv);
                      if (sla.level === "replied") return null;
                      return (
                        <div className="mt-1.5 flex items-center justify-between gap-2">
                          <span
                            className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-bold ${
                              sla.level === "critical"
                                ? "bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300"
                                : sla.level === "warning"
                                ? "bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300"
                                : "bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300"
                            }`}
                          >
                            {sla.level === "critical"
                              ? t("slaCritical", { hours: sla.hoursWaiting })
                              : sla.level === "warning"
                              ? t("slaWarning", { hours: sla.hoursWaiting })
                              : t("slaOk")}
                          </span>
                        </div>
                      );
                    })()}
                  </div>
                );
              })
            )}
          </div>
        </div>

        {/* Panel Derecho: Chat Activo + SDR Co-Pilot */}
        {activeConversation ? (
          <div className="col-span-12 md:col-span-8 lg:col-span-8 flex flex-col h-full bg-gray-50/30 dark:bg-gray-900/40">
            {/* Header del Chat */}
            <div className="p-3.5 border-b border-gray-300 bg-white flex flex-wrap items-center justify-between gap-3 dark:border-gray-800 dark:bg-gray-900">
              <div className="flex items-center gap-3">
                <ProspectAvatar
                  imageUrl={activeConversation.avatarUrl}
                  name={activeConversation.leadName}
                  size="md"
                  className="size-10 shrink-0 rounded-full overflow-hidden"
                />
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-sm font-semibold text-gray-900 dark:text-white">
                      {activeConversation.leadName}
                    </h3>
                    <span className="text-xs bg-blue-50 text-blue-700 border border-blue-200 rounded-lg px-1.5 py-0.2 dark:bg-blue-950/40 dark:border-blue-800 dark:text-blue-300">
                      LinkedIn 1st
                    </span>
                  </div>
                  <p className="text-xs text-gray-500 dark:text-gray-400">
                    {activeConversation.leadTitle} en {activeConversation.company} | {activeConversation.location}
                  </p>
                </div>
              </div>

              {/* Acciones Rápidas de Pipeline */}
              <div className="flex items-center gap-2">
                <div className="flex items-center gap-1.5">
                  <label htmlFor="crm-stage-select" className="text-xs text-gray-400 font-medium hidden sm:inline">
                    {t("crmStageLabel")}
                  </label>
                  <select
                    id="crm-stage-select"
                    value={activeConversation.crmStageId}
                    onChange={(e) => handleChangeStage(e.target.value)}
                    className="rounded-lg border border-gray-300 bg-white px-2 py-1.5 text-xs font-medium text-gray-800 focus:border-brand-500 focus:outline-hidden dark:border-gray-700 dark:bg-gray-800 dark:text-white"
                  >
                    {STAGES.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                </div>

                <button
                  type="button"
                  onClick={() => handleChangeStage("interested")}
                  className="rounded-lg border border-brand-500 bg-brand-50/50 px-2.5 py-1.5 text-xs font-semibold text-brand-600 hover:bg-brand-50 dark:bg-brand-950/20 dark:text-brand-400 transition"
                >
                  Marcar Interesado
                </button>

                <button
                  type="button"
                  onClick={handleSendConversionLink}
                  className="rounded-lg bg-brand-500 px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-600 transition flex items-center gap-1.5"
                >
                  {isMeetingGoal ? (
                    <>
                      <Calendar className="size-3.5" />
                      <span>{t("sendCalendar")}</span>
                    </>
                  ) : isLandingDemoGoal ? (
                    <>
                      <Play className="size-3.5" />
                      <span>{t("sendLandingDemo")}</span>
                    </>
                  ) : (
                    <>
                      <ExternalLink className="size-3.5" />
                      <span>{t("sendCustomLink")}</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            {/* Barra de Contexto de Campaña */}
            <div className="px-4 py-1.5 bg-gray-100/70 border-b border-gray-300 flex items-center justify-between text-xs text-gray-500 dark:bg-gray-800/50 dark:border-gray-800 dark:text-gray-400">
              <div className="flex items-center gap-2">
                <span className="font-semibold text-gray-700 dark:text-gray-300">{t("source")}</span>
                <span>{activeConversation.campaignSource}</span>
                {activeConversation.leadMagnetUsed && (
                  <span className="rounded-lg bg-brand-100/50 text-brand-700 px-1.5 py-0.5 text-xs dark:bg-brand-950/50 dark:text-brand-300 font-mono">
                    {t("resource")} {activeConversation.leadMagnetUsed}
                  </span>
                )}
              </div>
              <Link
                href="/leads"
                className="text-brand-600 hover:underline flex items-center gap-1 dark:text-brand-400"
              >
                <span>{t("viewProfile")}</span>
                <ChevronRight className="size-3" />
              </Link>
            </div>

            {/* Flujo de Mensajes */}
            <div className="flex-1 p-4 space-y-4 overflow-y-auto custom-scrollbar">
              {activeConversation.messages.map((msg) => (
                <div
                  key={msg.id}
                  className={`flex items-end gap-2 ${msg.isSender ? "justify-end" : "justify-start"}`}
                >
                  {!msg.isSender && (
                    <ProspectAvatar
                      imageUrl={activeConversation.avatarUrl}
                      name={activeConversation.leadName}
                      size="xs"
                      className="size-7 shrink-0 rounded-full mb-1"
                    />
                  )}
                  <div
                    className={`max-w-lg rounded-lg p-3.5 text-sm leading-relaxed shadow-xs ${
                      msg.isSender
                        ? "bg-brand-500 text-white rounded-tr-none"
                        : "bg-white border border-gray-300 text-gray-800 dark:border-gray-800 dark:bg-gray-800 dark:text-white rounded-tl-none"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-4 mb-1">
                      <span
                        className={`text-xs font-bold ${
                          msg.isSender ? "text-white/80" : "text-brand-600 dark:text-brand-400"
                        }`}
                      >
                        {msg.senderName}
                      </span>
                      <span
                        className={`text-xs ${
                          msg.isSender ? "text-white/70" : "text-gray-400"
                        }`}
                      >
                        {msg.timestamp}
                      </span>
                    </div>

                    <p className="whitespace-pre-wrap text-sm leading-relaxed">{msg.text}</p>

                    {/* Adjuntos: PDF o Audio */}
                    {msg.attachment && msg.attachment.type === "pdf" && (
                      <div
                        className={`mt-2.5 rounded-lg p-2.5 flex items-center justify-between gap-3 ${
                          msg.isSender
                            ? "bg-white/15 border border-white/20"
                            : "bg-gray-50 border border-gray-300 dark:bg-gray-900/60 dark:border-gray-700"
                        }`}
                      >
                        <div className="flex items-center gap-2">
                          <FileText className="size-5 text-red-400" />
                          <div>
                            <p className="text-xs font-semibold truncate max-w-[200px]">
                              {msg.attachment.name}
                            </p>
                            {msg.attachment.size && (
                              <p
                                className={`text-xs ${
                                  msg.isSender ? "text-white/70" : "text-gray-400"
                                }`}
                              >
                                {msg.attachment.size} - Documento PDF
                              </p>
                            )}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            showNotice(
                              "Este archivo no está alojado en el servidor; ábrelo directamente desde LinkedIn."
                            )
                          }
                          className={`rounded-lg px-2 py-1 text-xs font-semibold transition ${
                            msg.isSender
                              ? "bg-white text-brand-600 hover:bg-white/90"
                              : "bg-brand-500 text-white hover:bg-brand-600"
                          }`}
                        >
                          Ver Archivo
                        </button>
                      </div>
                    )}

                    {msg.attachment && msg.attachment.type === "audio" && (
                      <div
                        className={`mt-2.5 rounded-lg p-2.5 flex items-center justify-between gap-3 ${
                          msg.isSender
                            ? "bg-white/15 border border-white/20"
                            : "bg-gray-50 border border-gray-300 dark:bg-gray-900/60 dark:border-gray-700"
                        }`}
                      >
                        <div className="flex items-center gap-3">
                          <button
                            type="button"
                            onClick={() =>
                              setIsPlayingAudio(
                                isPlayingAudio === msg.id ? null : msg.id
                              )
                            }
                            className={`size-8 rounded-full flex items-center justify-center transition ${
                              msg.isSender
                                ? "bg-white text-brand-600"
                                : "bg-brand-500 text-white"
                            }`}
                          >
                            {isPlayingAudio === msg.id ? (
                              <Volume2 className="size-4 animate-bounce" />
                            ) : (
                              <Play className="size-4 ml-0.5" />
                            )}
                          </button>
                          <div>
                            <div className="flex items-center gap-1.5">
                              <span className="text-xs font-semibold">Nota de Voz LinkedIn</span>
                              <span
                                className={`text-xs ${
                                  msg.isSender ? "text-white/80" : "text-gray-400"
                                }`}
                              >
                                {msg.attachment.size || "0:30"}
                              </span>
                            </div>
                            <div className="flex items-center gap-1 mt-1">
                              {[3, 6, 9, 5, 8, 12, 10, 7, 4, 11, 8, 4].map((h, i) => (
                                <span
                                  key={i}
                                  style={{ height: `${h}px` }}
                                  className={`w-1 rounded-full ${
                                    msg.isSender
                                      ? "bg-white/60"
                                      : "bg-brand-500/60"
                                  } ${isPlayingAudio === msg.id ? "animate-pulse" : ""}`}
                                />
                              ))}
                            </div>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>

            {/* Widget SDR Co-Pilot (3 Respuestas IA Clicables) */}
            <div className="p-3 bg-brand-50/60 border-t border-brand-200 dark:bg-brand-950/20 dark:border-brand-900">
              <div className="flex items-center justify-between mb-2">
                <div className="flex items-center gap-1.5">
                  <Bot className="size-4 text-brand-600 dark:text-brand-400" />
                  <span className="text-xs font-bold text-brand-700 dark:text-brand-300">
                    {t("copilotHeader")}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={isRegeneratingSdr}
                    onClick={() => void handleRegenerateAutonomousSdr()}
                    className="inline-flex items-center gap-1 rounded-md border border-brand-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-brand-700 hover:bg-brand-50 disabled:opacity-50 dark:border-brand-800 dark:bg-gray-800 dark:text-brand-300 cursor-pointer"
                  >
                    <Sparkles className={`size-3 ${isRegeneratingSdr ? "animate-spin" : ""}`} />
                    <span>{isRegeneratingSdr ? t("regeneratingSdr") : t("regenerateAutonomousSdr")}</span>
                  </button>
                  <span className="hidden sm:inline text-xs text-gray-500 dark:text-gray-400">
                    {t("copilotHint")}
                  </span>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                {activeConversation.aiSuggestions.map((suggestion, idx) => (
                  <div
                    key={idx}
                    className="group relative rounded-lg border border-brand-200 bg-white p-2.5 shadow-2xs hover:border-brand-500 hover:shadow-xs transition dark:border-gray-700 dark:bg-gray-800"
                  >
                    <p className="text-sm text-gray-700 dark:text-gray-300 line-clamp-3">
                      "{suggestion}"
                    </p>
                    <div className="mt-2 pt-2 border-t border-gray-300 flex items-center justify-between dark:border-gray-700/60">
                      <button
                        type="button"
                        onClick={() => handleSelectAiSuggestion(suggestion)}
                        className="text-xs font-semibold text-gray-500 hover:text-brand-600 dark:text-gray-400 dark:hover:text-brand-300"
                      >
                        Cargar en texto
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSendAiSuggestionDirectly(suggestion)}
                        className="text-xs font-semibold text-brand-600 hover:text-brand-700 dark:text-brand-400 flex items-center gap-1"
                      >
                        <span>{t("send")}</span>
                        <ArrowRight className="size-2.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Barra de Entrada de Mensajes y Acciones Multimedia */}
            <div className="p-3 bg-white border-t border-gray-300 dark:border-gray-800 dark:bg-gray-900 space-y-2">
              <div className="flex items-center gap-2">
                <input
                  ref={pdfInputRef}
                  type="file"
                  accept=".pdf,.doc,.docx,application/pdf"
                  onChange={handleUploadPdfAttachment}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={handleSendPdfAttachment}
                  title={t("attachPdfTitle")}
                  className="rounded-lg border border-gray-200 p-2 text-gray-600 hover:bg-gray-50 hover:text-brand-600 transition dark:border-gray-700 dark:text-gray-300 dark:hover:bg-gray-800"
                >
                  <Paperclip className="size-4" />
                </button>
                <button
                  type="button"
                  onClick={handleSendVoiceNote}
                  title={t("voiceNoteTitle")}
                  className="rounded-lg border border-gray-200 p-2 text-gray-600 hover:bg-gray-50 hover:text-brand-600 transition dark:border-gray-700 dark:text-gray-300 dark:hover:bg-gray-800"
                >
                  <Mic className="size-4" />
                </button>
                <button
                  type="button"
                  onClick={handleSendConversionLink}
                  title={t("calLinkTitle")}
                  className="rounded-lg border border-gray-200 px-2.5 py-1.5 text-xs text-gray-600 hover:bg-gray-50 hover:text-brand-600 transition flex items-center gap-1.5 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-gray-800"
                >
                  <Calendar className="size-3.5" />
                  <span className="hidden sm:inline">Cal.com</span>
                </button>

                <input
                  type="text"
                  value={messageInput}
                  onChange={(e) => setMessageInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      handleSendMessage();
                    }
                  }}
                  placeholder={t("typeReplyPlaceholder")}
                  className="flex-1 rounded-lg border border-gray-300 px-3.5 py-2 text-sm text-gray-800 focus:border-brand-500 focus:outline-hidden dark:border-gray-700 dark:bg-gray-800 dark:text-white"
                />

                <button
                  type="button"
                  onClick={() => handleSendMessage()}
                  className="rounded-lg bg-brand-500 px-4 py-2 text-xs font-semibold text-white hover:bg-brand-600 transition flex items-center gap-1.5 shadow-xs"
                >
                  <span>Enviar</span>
                  <Send className="size-3.5" />
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div className="col-span-12 md:col-span-8 flex items-center justify-center p-8 text-gray-400 text-xs">
            {t("selectConversationToStart")}
          </div>
        )}
      </div>
    </div>
  );
}
