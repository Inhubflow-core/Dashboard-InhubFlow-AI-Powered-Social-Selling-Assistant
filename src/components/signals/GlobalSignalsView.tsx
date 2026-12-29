"use client";

import ComponentCard from "@/components/common/ComponentCard";
import PageBreadcrumb from "@/components/common/PageBreadCrumb";
import HarvestQueueBanner from "@/components/signals/HarvestQueueBanner";
import ProspectAvatar from "@/components/leads/ProspectAvatar";
import { LeadScoreBadge } from "@/components/leads/LeadScoreBadge";
import { useLeads } from "@/lib/leads/store";
import { useSignalRadar } from "@/lib/signals/store";
import {
  type ConnectionDegree,
  type IntentLevel,
  type Level3GlobalMonitor,
  type SignalLeadItem,
  calculateSignalScore,
} from "@/lib/signals/types";
import {
  getActiveAccountForUser,
  getVisibleAccountsForUser,
  setActiveAccountId,
  accountMatchesUser,
} from "@/lib/unipile/store";
import { Link } from "@/i18n/navigation";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "@/context/AuthContext";
import { useTranslations } from "next-intl";
import { Pencil, X, TrendingUp, MessageSquarePlus } from "lucide-react";
import ValueCommentModal, { type ValueCommentTargetPost } from "@/components/signals/ValueCommentModal";

export interface CountryOption {
  code: string;
  name: string;
  flag: string;
  keywords: string[];
}

export const COUNTRY_OPTIONS: CountryOption[] = [
  // --- Globales / Multirregión ---
  { code: "all", name: "Global (Cualquier país)", flag: "🌎", keywords: [] },
  {
    code: "latam",
    name: "Todo Hispanoamérica / LATAM",
    flag: "🌎",
    keywords: [
      "latam", "hispanoamérica", "latinoamérica", "mexico", "méxico", "colombia", "argentina",
      "chile", "peru", "perú", "uruguay", "ecuador", "panama", "panamá", "costa rica", "guatemala",
      "el salvador", "honduras", "nicaragua", "bolivia", "paraguay", "venezuela", "república dominicana", "puerto rico"
    ],
  },

  // --- Norteamérica ---
  {
    code: "US",
    name: "Estados Unidos",
    flag: "🇺🇸",
    keywords: ["united states", "usa", "miami", "florida", "california", "new york", "texas", "austin", "san francisco", "chicago", "boston", "seattle", "los angeles", "atlanta", "denver"],
  },
  {
    code: "CA",
    name: "Canadá",
    flag: "🇨🇦",
    keywords: ["canada", "canadá", "toronto", "vancouver", "montreal", "ottawa", "calgary", "ontario", "quebec", "alberta"],
  },
  {
    code: "MX",
    name: "México",
    flag: "🇲🇽",
    keywords: ["méxico", "mexico", "cdmx", "guadalajara", "monterrey", "puebla", "querétaro", "queretaro", "tijuana", "mérida", "jalisco", "nuevo león"],
  },

  // --- Centroamérica ---
  {
    code: "GT",
    name: "Guatemala",
    flag: "🇬🇹",
    keywords: ["guatemala", "ciudad de guatemala", "quetzaltenango"],
  },
  {
    code: "CR",
    name: "Costa Rica",
    flag: "🇨🇷",
    keywords: ["costa rica", "san josé", "san jose", "alajuela", "heredia"],
  },
  {
    code: "PA",
    name: "Panamá",
    flag: "🇵🇦",
    keywords: ["panamá", "panama", "ciudad de panamá", "ciudad de panama", "colón"],
  },
  {
    code: "SV",
    name: "El Salvador",
    flag: "🇸🇻",
    keywords: ["el salvador", "san salvador", "santa ana", "san miguel"],
  },
  {
    code: "HN",
    name: "Honduras",
    flag: "🇭🇳",
    keywords: ["honduras", "tegucigalpa", "san pedro sula"],
  },
  {
    code: "NI",
    name: "Nicaragua",
    flag: "🇳🇮",
    keywords: ["nicaragua", "managua", "león", "granada"],
  },
  {
    code: "BZ",
    name: "Belice",
    flag: "🇧🇿",
    keywords: ["belize", "belice", "belmopan", "belize city"],
  },

  // --- Suramérica ---
  {
    code: "CO",
    name: "Colombia",
    flag: "🇨🇴",
    keywords: ["colombia", "bogotá", "bogota", "medellín", "medellin", "cali", "barranquilla", "bucaramanga", "cartagena", "antioquia"],
  },
  {
    code: "AR",
    name: "Argentina",
    flag: "🇦🇷",
    keywords: ["argentina", "buenos aires", "córdoba", "cordoba", "rosario", "mendoza", "la plata", "mar del plata"],
  },
  {
    code: "CL",
    name: "Chile",
    flag: "🇨🇱",
    keywords: ["chile", "santiago", "valparaíso", "valparaiso", "concepción", "concepcion", "antofagasta", "viña del mar"],
  },
  {
    code: "PE",
    name: "Perú",
    flag: "🇵🇪",
    keywords: ["perú", "peru", "lima", "arequipa", "trujillo", "chiclayo", "piura", "cusco"],
  },
  {
    code: "BR",
    name: "Brasil",
    flag: "🇧🇷",
    keywords: ["brasil", "brazil", "são paulo", "sao paulo", "rio de janeiro", "curitiba", "belo horizonte", "porto alegre", "campinas", "recife", "salvador", "brasília"],
  },
  {
    code: "UY",
    name: "Uruguay",
    flag: "🇺🇾",
    keywords: ["uruguay", "montevideo", "punta del este"],
  },
  {
    code: "EC",
    name: "Ecuador",
    flag: "🇪🇨",
    keywords: ["ecuador", "quito", "guayaquil", "cuenca"],
  },
  {
    code: "BO",
    name: "Bolivia",
    flag: "🇧🇴",
    keywords: ["bolivia", "la paz", "santa cruz de la sierra", "cochabamba"],
  },
  {
    code: "PY",
    name: "Paraguay",
    flag: "🇵🇾",
    keywords: ["paraguay", "asunción", "asuncion", "ciudad del este"],
  },
  {
    code: "VE",
    name: "Venezuela",
    flag: "🇻🇪",
    keywords: ["venezuela", "caracas", "maracaibo", "valencia", "barquisimeto"],
  },
  {
    code: "GY",
    name: "Guyana",
    flag: "🇬🇾",
    keywords: ["guyana", "georgetown"],
  },
  {
    code: "SR",
    name: "Surinam",
    flag: "🇸🇷",
    keywords: ["suriname", "surinam", "paramaribo"],
  },

  // --- El Caribe ---
  {
    code: "DO",
    name: "Rep. Dominicana",
    flag: "🇩🇴",
    keywords: ["república dominicana", "republica dominicana", "dominican republic", "santo domingo", "santiago de los caballeros"],
  },
  {
    code: "PR",
    name: "Puerto Rico",
    flag: "🇵🇷",
    keywords: ["puerto rico", "san juan", "bayamón", "carolina", "ponce"],
  },
  {
    code: "CU",
    name: "Cuba",
    flag: "🇨🇺",
    keywords: ["cuba", "la habana", "havana", "santiago de cuba"],
  },
  {
    code: "JM",
    name: "Jamaica",
    flag: "🇯🇲",
    keywords: ["jamaica", "kingston", "montego bay"],
  },
  {
    code: "TT",
    name: "Trinidad y Tobago",
    flag: "🇹🇹",
    keywords: ["trinidad and tobago", "trinidad y tobago", "port of spain"],
  },
  {
    code: "BS",
    name: "Bahamas",
    flag: "🇧🇸",
    keywords: ["bahamas", "nassau"],
  },
  {
    code: "BB",
    name: "Barbados",
    flag: "🇧🇧",
    keywords: ["barbados", "bridgetown"],
  },
  {
    code: "HT",
    name: "Haití",
    flag: "🇭🇹",
    keywords: ["haiti", "haití", "port-au-prince"],
  },

  // --- Europa (Principales) ---
  {
    code: "ES",
    name: "España",
    flag: "🇪🇸",
    keywords: ["españa", "espana", "spain", "madrid", "barcelona", "valencia", "sevilla", "bilbao", "málaga", "malaga", "zaragoza", "alicante"],
  },
  {
    code: "UK",
    name: "Reino Unido",
    flag: "🇬🇧",
    keywords: ["united kingdom", "uk", "london", "manchester", "birmingham", "england", "scotland", "edinburgh", "bristol", "leeds"],
  },
  {
    code: "DE",
    name: "Alemania",
    flag: "🇩🇪",
    keywords: ["germany", "deutschland", "berlin", "munich", "münchen", "frankfurt", "hamburg", "cologne", "köln", "stuttgart", "düsseldorf"],
  },
  {
    code: "FR",
    name: "Francia",
    flag: "🇫🇷",
    keywords: ["france", "paris", "lyon", "marseille", "toulouse", "bordeaux", "nantes", "lille"],
  },
  {
    code: "IT",
    name: "Italia",
    flag: "🇮🇹",
    keywords: ["italy", "italia", "rome", "roma", "milan", "milano", "turin", "torino", "florence", "firenze", "bologna", "naples"],
  },
  {
    code: "PT",
    name: "Portugal",
    flag: "🇵🇹",
    keywords: ["portugal", "lisboa", "porto", "braga", "coimbra", "faro", "aveiro"],
  },
  {
    code: "NL",
    name: "Países Bajos",
    flag: "🇳🇱",
    keywords: ["netherlands", "países bajos", "holanda", "amsterdam", "rotterdam", "the hague", "utrecht", "eindhoven"],
  },
  {
    code: "CH",
    name: "Suiza",
    flag: "🇨🇭",
    keywords: ["switzerland", "suiza", "zurich", "zürich", "geneva", "ginebra", "basel", "bern", "lausanne"],
  },
  {
    code: "BE",
    name: "Bélgica",
    flag: "🇧🇪",
    keywords: ["belgium", "bélgica", "brussels", "bruselas", "antwerp", "ghent", "liege"],
  },
  {
    code: "SE",
    name: "Suecia",
    flag: "🇸🇪",
    keywords: ["sweden", "suecia", "stockholm", "gothenburg", "malmo", "malmö"],
  },
  {
    code: "NO",
    name: "Noruega",
    flag: "🇳🇴",
    keywords: ["norway", "noruega", "oslo", "bergen", "trondheim", "stavanger"],
  },
  {
    code: "DK",
    name: "Dinamarca",
    flag: "🇩🇰",
    keywords: ["denmark", "dinamarca", "copenhagen", "copenhague", "aarhus", "odense"],
  },
  {
    code: "FI",
    name: "Finlandia",
    flag: "🇫🇮",
    keywords: ["finland", "finlandia", "helsinki", "espoo", "tampere", "vantaa"],
  },
  {
    code: "IE",
    name: "Irlanda",
    flag: "🇮🇪",
    keywords: ["ireland", "irlanda", "dublin", "cork", "galway", "limerick"],
  },
  {
    code: "PL",
    name: "Polonia",
    flag: "🇵🇱",
    keywords: ["poland", "polonia", "warsaw", "warszawa", "krakow", "cracow", "wroclaw", "poznan", "gdansk"],
  },
  {
    code: "AT",
    name: "Austria",
    flag: "🇦🇹",
    keywords: ["austria", "vienna", "viena", "salzburg", "graz", "innsbruck", "linz"],
  },

  // --- Asia (Principales) ---
  {
    code: "KR",
    name: "Corea del Sur",
    flag: "🇰🇷",
    keywords: ["south korea", "korea", "seoul", "busan", "incheon", "daegu", "daejeon", "대한민국", "한국", "서울"],
  },
  {
    code: "JP",
    name: "Japón",
    flag: "🇯🇵",
    keywords: ["japan", "japon", "japón", "tokyo", "tokio", "osaka", "kyoto", "yokohama", "nagoya", "fukuoka"],
  },
  {
    code: "SG",
    name: "Singapur",
    flag: "🇸🇬",
    keywords: ["singapore", "singapur"],
  },
  {
    code: "IN",
    name: "India",
    flag: "🇮🇳",
    keywords: ["india", "bangalore", "bengaluru", "mumbai", "delhi", "new delhi", "hyderabad", "pune", "chennai", "kolkata", "noida", "gurgaon"],
  },
  {
    code: "AE",
    name: "Emiratos Árabes",
    flag: "🇦🇪",
    keywords: ["united arab emirates", "uae", "emiratos árabes", "dubai", "abu dhabi", "sharjah"],
  },
  {
    code: "SA",
    name: "Arabia Saudita",
    flag: "🇸🇦",
    keywords: ["saudi arabia", "arabia saudita", "riyadh", "jeddah", "dammam"],
  },
  {
    code: "IL",
    name: "Israel",
    flag: "🇮🇱",
    keywords: ["israel", "tel aviv", "jerusalem", "haifa", "herzliya"],
  },
  {
    code: "HK",
    name: "Hong Kong",
    flag: "🇭🇰",
    keywords: ["hong kong", "kowloon"],
  },
  {
    code: "TW",
    name: "Taiwán",
    flag: "🇹🇼",
    keywords: ["taiwan", "taiwán", "taipei", "kaohsiung", "taichung", "hsinchu"],
  },
  {
    code: "MY",
    name: "Malasia",
    flag: "🇲🇾",
    keywords: ["malaysia", "malasia", "kuala lumpur", "penang", "johor bahru"],
  },
  {
    code: "ID",
    name: "Indonesia",
    flag: "🇮🇩",
    keywords: ["indonesia", "jakarta", "surabaya", "bandung", "bali"],
  },
  {
    code: "PH",
    name: "Filipinas",
    flag: "🇵🇭",
    keywords: ["philippines", "filipinas", "manila", "cebu", "quezon city", "makati"],
  },
  {
    code: "VN",
    name: "Vietnam",
    flag: "🇻🇳",
    keywords: ["vietnam", "hanoi", "ho chi minh", "da nang", "haiphong"],
  },
  {
    code: "TH",
    name: "Tailandia",
    flag: "🇹🇭",
    keywords: ["thailand", "tailandia", "bangkok", "chiang mai", "phuket"],
  },
];

export default function GlobalSignalsView({
  hideBreadcrumb,
}: {
  hideBreadcrumb?: boolean;
} = {}) {
  const t = useTranslations("signals.global");
  const tCommon = useTranslations("signals.common");
  const {
    l3Monitors,
    leads,
    isLoaded,
    addLevel3Monitor,
    updateLevel3Monitor,
    deleteLevel3Monitor,
    toggleLevel3Status,
    recordDiscoveredLeads,
  } = useSignalRadar();

  const { leads: crmLeads, importSignalLeads, getOrCreateGlobalList, lists, deleteList, markListMonitorAsDeleted } = useLeads();

  const { currentUser } = useAuth();
  const [editingRule, setEditingRule] = useState<Level3GlobalMonitor | null>(null);

  // Cuentas de LinkedIn reactivas según el usuario autenticado
  const [availableAccounts, setAvailableAccounts] = useState<any[]>([]);
  const [activeAccount, setActiveAccount] = useState<any>(null);

  useEffect(() => {
    const syncAccounts = () => {
      const visible = getVisibleAccountsForUser(currentUser);
      const active = getActiveAccountForUser(currentUser);
      const ownAccounts = visible.filter(
        (a) =>
          accountMatchesUser(a, currentUser) ||
          (currentUser.role !== "super_admin" && a.ownerId === currentUser.id)
      );
      const accountsList = ownAccounts.length > 0 ? ownAccounts : visible;
      setAvailableAccounts(accountsList);
      setActiveAccount(active);
    };

    syncAccounts();

    fetch("/api/unipile/accounts")
      .then((r) => r.json())
      .then(() => {
        syncAccounts();
      })
      .catch(() => {});

    window.addEventListener("storage", syncAccounts);
    return () => window.removeEventListener("storage", syncAccounts);
  }, [currentUser]);

  // Asegurar que cada regla L3 tenga su lista dinámica en el Directorio de Leads (solo una vez)
  const hasAutoSyncedGlobalRef = useRef(false);
  useEffect(() => {
    if (!isLoaded || l3Monitors.length === 0 || hasAutoSyncedGlobalRef.current) return;
    hasAutoSyncedGlobalRef.current = true;

    for (const monitor of l3Monitors) {
      const targetList = getOrCreateGlobalList({
        monitorId: monitor.id,
        searchQuery: monitor.searchQuery,
        countryName: monitor.targetCountryName,
        countryFlag: monitor.targetCountryFlag,
      });
      const monitorLeads = leads.filter((l) => l.monitorId === monitor.id);
      if (monitorLeads.length > 0) {
        importSignalLeads(targetList, monitorLeads);
      }
    }
  }, [isLoaded, l3Monitors.length]);

  const [isAddingRule, setIsAddingRule] = useState(false);
  const [selectedRuleForLeads, setSelectedRuleForLeads] = useState<Level3GlobalMonitor | null>(null);
  const [expandedRulePosts, setExpandedRulePosts] = useState<Record<string, boolean>>({
    "mon-l3-prospeccion-b2b": true, // Desplegado por defecto para probar inmediatamente
  });
  const [selectedBatchSize, setSelectedBatchSize] = useState<Record<string, 25 | 50 | 100>>({});
  const [isScanningId, setIsScanningId] = useState<string | null>(null);
  const [commentTargetPost, setCommentTargetPost] = useState<(ValueCommentTargetPost & { topic?: string }) | null>(null);
  const [commentedPostKeys, setCommentedPostKeys] = useState<Set<string>>(new Set());

  const normalizeLocalPostKey = (raw?: string | null) => {
    const val = String(raw || "").trim();
    if (!val) return "";
    const urnMatch = val.match(/urn:li:(activity|share|ugcPost):(\d+)/i);
    if (urnMatch) return `urn:li:${urnMatch[1].toLowerCase()}:${urnMatch[2]}`;
    const actMatch = val.match(/activity-(\d{10,25})/i);
    if (actMatch) return `urn:li:activity:${actMatch[1]}`;
    const numMatch = val.match(/^(\d{10,25})$/);
    if (numMatch) return `urn:li:activity:${numMatch[1]}`;
    return val.toLowerCase().split("?")[0].replace(/\/+$/, "");
  };

  const isPostCommented = (post: { id?: string; url?: string }) => {
    const k1 = normalizeLocalPostKey(post.id);
    const k2 = normalizeLocalPostKey(post.url);
    return (k1 && commentedPostKeys.has(k1)) || (k2 && commentedPostKeys.has(k2));
  };

  useEffect(() => {
    const accId = (activeAccount as any)?.unipileAccountId || activeAccount?.id || "";
    const query = accId ? `?accountId=${encodeURIComponent(accId)}` : "";
    fetch(`/api/ai/value-comments${query}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.ok && Array.isArray(data.commentedPostKeys)) {
          setCommentedPostKeys(new Set(data.commentedPostKeys));
        }
      })
      .catch(() => {});
  }, [activeAccount]);
  const [scanFeedback, setScanFeedback] = useState<{ type: "success" | "error"; text: string; listId?: string } | null>(null);

  // Form states de la Opción B: Cazador de Publicaciones Virales
  const [searchQuery, setSearchQuery] = useState("Prospección B2B & Captación en Frío");
  const [minCommentThreshold, setMinCommentThreshold] = useState<number>(20);
  const [selectedCountry, setSelectedCountry] = useState<CountryOption>(
    COUNTRY_OPTIONS.find((c) => c.code === "ES") || COUNTRY_OPTIONS[0]
  );
  const [isCountryDropdownOpen, setIsCountryDropdownOpen] = useState(false);
  const [countrySearch, setCountrySearch] = useState("");
  const countryDropdownRef = useRef<HTMLDivElement>(null);

  const [batchLeadLimit, setBatchLeadLimit] = useState<25 | 50 | 100>(50);
  const [trackComments, setTrackComments] = useState(true);
  const [trackLikes, setTrackLikes] = useState(true);
  const [excludeInternalEngagement, setExcludeInternalEngagement] = useState(true);
  const [outreachTemplate, setOutreachTemplate] = useState(
    'Hola {{first_name}}, vi tu comentario en la publicación viral sobre {{topic}}. Totalmente de acuerdo con lo que comentaste sobre los retos de captación comercial. ¿Cómo lo están resolviendo en {{company}}?'
  );

  // Cerrar dropdown de países al hacer click fuera
  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (countryDropdownRef.current && !countryDropdownRef.current.contains(event.target as Node)) {
        setIsCountryDropdownOpen(false);
      }
    }
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const totalGlobalLeads = l3Monitors.reduce((acc, m) => acc + m.leadsIdentifiedCount, 0);
  const totalViralPostsCount = l3Monitors.reduce((acc, m) => acc + (m.lastScannedPosts?.length || 0), 0);

  const highIntentGlobalRate = useMemo(() => {
    const monitorIds = new Set(l3Monitors.map((m) => m.id));
    const globalSignalLeads = leads.filter(
      (l) =>
        l.signalLevel === "level_4" ||
        l.signalLevel === "level_3" ||
        monitorIds.has(l.monitorId)
    );

    if (globalSignalLeads.length > 0) {
      const highCount = globalSignalLeads.filter(
        (l) =>
          calculateSignalScore(l) >= 80 ||
          l.intentLevel === "very_high" ||
          l.intentLevel === "medium_high"
      ).length;
      return ((highCount / globalSignalLeads.length) * 100).toFixed(1);
    }

    const globalCrmLeads = crmLeads.filter(
      (l) =>
        l.signalLevel === "level_4" ||
        ((l as any).monitorId && monitorIds.has((l as any).monitorId))
    );
    if (globalCrmLeads.length > 0) {
      const highCount = globalCrmLeads.filter((l) => (l.intentScore ?? 0) >= 80).length;
      return ((highCount / globalCrmLeads.length) * 100).toFixed(1);
    }

    return "0.0";
  }, [l3Monitors, leads, crmLeads]);

  const filteredCountries = COUNTRY_OPTIONS.filter((c) =>
    c.name.toLowerCase().includes(countrySearch.toLowerCase())
  );

  const handleAddRule = (e: React.FormEvent) => {
    e.preventDefault();
    const finalQuery = searchQuery.trim();
    if (!finalQuery) return;

    const interactions: ("comments" | "likes")[] = [];
    if (trackComments) interactions.push("comments");
    if (trackLikes) interactions.push("likes");

    const newMonitor: Level3GlobalMonitor = {
      id: `mon-l3-${Date.now()}`,
      searchQuery: finalQuery,
      nicheTopic: finalQuery,
      locations: selectedCountry.keywords.length > 0 ? selectedCountry.keywords : [selectedCountry.code],
      targetCountry: selectedCountry.code,
      targetCountryName: selectedCountry.name,
      targetCountryFlag: selectedCountry.flag,
      timePeriod: "past_week",
      interactionTypes: interactions.length > 0 ? interactions : ["comments", "likes"],
      minPostReactions: Number(minCommentThreshold) || 15,
      batchLeadLimit: batchLeadLimit,
      status: "active",
      leadsIdentifiedCount: 0,
      lastScanAt: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
      lastScanAtIso: new Date().toISOString(),
      scanFrequency: "daily",
      createdAt: new Date().toISOString(),
      lastScannedPosts: [],
      ...(outreachTemplate.trim() ? { outreachTemplate: outreachTemplate.trim() } : {}),
    } as Level3GlobalMonitor;

    addLevel3Monitor(newMonitor);
    const targetList = getOrCreateGlobalList({
      monitorId: newMonitor.id,
      searchQuery: newMonitor.searchQuery,
      countryName: newMonitor.targetCountryName,
      countryFlag: newMonitor.targetCountryFlag,
    });

    setIsAddingRule(false);
    setSearchQuery("");
    setScanFeedback({
      type: "success",
      text: t("feedbackSuccess", {
        topic: newMonitor.searchQuery,
        flag: selectedCountry.flag,
        country: selectedCountry.name,
        threshold: newMonitor.minPostReactions ?? 10,
        list: targetList.name
      }),
      listId: targetList.id,
    });
  };

  const handleScanGlobalRule = async (rule: Level3GlobalMonitor, batchLimit?: 25 | 50 | 100) => {
    setIsScanningId(rule.id);
    setScanFeedback(null);
    const effectiveLimit = batchLimit || selectedBatchSize[rule.id] || rule.batchLeadLimit || 50;
    try {
      const rawAccId = (activeAccount as any)?.unipileAccountId || activeAccount?.id || "";
      const res = await fetch("/api/unipile/signals/global/scan", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          accountId: rawAccId,
          searchQuery: rule.searchQuery,
          locations: rule.locations,
          targetCountry: rule.targetCountry,
          interactionTypes: rule.interactionTypes || ["comments", "likes"],
          timePeriod: rule.timePeriod || "past_week",
          minPostReactions: rule.minPostReactions || 15,
          icpTitles: (rule as any).icpTitles || [],
          excludeAuthorEmployees: (rule as any).excludeAuthorEmployees !== false,
          limit: effectiveLimit,
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.message || data.error || data.reason || "Error al conectar con el motor de LinkedIn");
      }
      window.dispatchEvent(new Event("inhubflow:harvest-status-refresh"));

      if (data.pausedByBudget) {
        setScanFeedback({
          type: "error",
          text:
            data.pauseReason === "queue_full"
              ? "Despensa llena (50+ leads en cola sin contactar). Cosecha pausada automáticamente para proteger tu cuenta."
              : "Presupuesto diario seguro de cosecha alcanzado por hoy. Continuará automáticamente mañana.",
        });
        return;
      }

      const harvestedLeads: SignalLeadItem[] = (data.items || []).map((lead: any, idx: number) => ({
        id: `sig-lead-g-${Date.now()}-${idx}`,
        monitorId: rule.id,
        fullName: lead.fullName,
        headline: lead.headline || "Decisor en LinkedIn",
        company: lead.company || "",
        location: lead.location || (rule.targetCountryName ? rule.targetCountryName : "Remoto / No especificado"),
        linkedinUrl: lead.linkedinUrl || "",
        avatarUrl: lead.avatarUrl,
        connectionDegree: (lead.connectionDegree || "2nd") as ConnectionDegree,
        intentLevel: (lead.intentLevel || "high") as IntentLevel,
        signalSnippet: lead.signalSnippet || `Debatió activamente en publicación viral sobre "${rule.searchQuery}"`,
        detectedAt: new Date().toISOString(),
        status: "new" as const,
        language: lead.language,
        signalLevel: "level_4" as const,
        sourcePostTitle: lead.sourcePostTitle,
        sourcePostUrl: lead.sourcePostUrl,
      }));

      const added = recordDiscoveredLeads(harvestedLeads);

      const targetList = getOrCreateGlobalList({
        monitorId: rule.id,
        searchQuery: rule.searchQuery,
        countryName: rule.targetCountryName,
        countryFlag: rule.targetCountryFlag,
      });

      const currentMonitorLeads = leads.filter((l) => l.monitorId === rule.id);
      const cleanExistingLeads = currentMonitorLeads.filter((l) => {
        if (!rule.targetCountry || rule.targetCountry === "all") return true;
        const text = `${l.location || ""} ${l.headline || ""} ${l.fullName || ""}`;
        // Si el país objetivo es occidental o latino, filtrar alfabetos no latinos (cirílico, coreano, chino, japonés, árabe, vietnamita)
        const westernCodes = [
          "US", "CA", "MX", "LATAM", "GT", "CR", "PA", "SV", "HN", "NI", "BZ",
          "CO", "AR", "CL", "PE", "BR", "UY", "EC", "BO", "PY", "VE", "GY", "SR",
          "DO", "PR", "CU", "JM", "TT", "BS", "BB", "HT",
          "ES", "UK", "DE", "FR", "IT", "PT", "NL", "CH", "BE", "SE", "NO", "DK", "FI", "IE", "PL", "AT"
        ];
        if (westernCodes.includes((rule.targetCountry || "").toUpperCase())) {
          if (/[\u0400-\u04FF\u0500-\u052F\u4e00-\u9fa5\u3040-\u30ff\uac00-\ud7af\u0600-\u06ffăâđêôơưĂÂĐÊÔƠƯ]/.test(text)) {
            return false;
          }
        }
        return true;
      });
      const allLeadsForMonitor = [...cleanExistingLeads, ...added];
      importSignalLeads(targetList, allLeadsForMonitor);

      const newCapturedCount = Math.max(allLeadsForMonitor.length, rule.leadsIdentifiedCount + added.length);
      const updatedPosts = (data.selectedPosts && data.selectedPosts.length > 0)
        ? data.selectedPosts
        : rule.lastScannedPosts || [];

      updateLevel3Monitor(rule.id, {
        leadsIdentifiedCount: newCapturedCount,
        lastScanAt: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
        lastScanAtIso: new Date().toISOString(),
        lastScannedPosts: updatedPosts,
      });

      const skippedCount = Number(data.skippedProtectedCount || 0);
      const skippedSuffix =
        skippedCount > 0
          ? ` · ${skippedCount} omitidos automáticamente por estar ya en campaña o en el Kanban de tu equipo.`
          : "";
      setScanFeedback({
        type: "success",
        text:
          t("feedbackAuditSuccess", {
            topic: rule.searchQuery,
            total: data.totalPostsAnalyzed || updatedPosts.length,
            country: rule.targetCountryName || t("defaultRegion"),
            count: added.length
          }) + skippedSuffix,
        listId: targetList.id,
      });
    } catch (err: any) {
      setScanFeedback({
        type: "error",
        text: t("feedbackAuditError", { error: err.message || "" }),
      });
    } finally {
      setIsScanningId(null);
    }
  };

  // Auto-auditoría diaria en segundo plano (cada 24 horas por regla activa)
  const hasAutoAuditedRef = useRef(false);
  useEffect(() => {
    if (!isLoaded || l3Monitors.length === 0 || hasAutoAuditedRef.current) return;
    if (!activeAccount || (activeAccount.status !== "OK" && activeAccount.status !== "CONNECTED")) return;

    hasAutoAuditedRef.current = true;
    const now = Date.now();
    const ONE_DAY_MS = 24 * 60 * 60 * 1000;

    const rulesToAutoAudit = l3Monitors.filter((rule) => {
      if (rule.status !== "active") return false;
      if (!rule.lastScanAtIso) return false;

      const lastScanTime = new Date(rule.lastScanAtIso).getTime();
      if (isNaN(lastScanTime)) return false;

      return now - lastScanTime >= ONE_DAY_MS;
    });

    if (rulesToAutoAudit.length === 0) return;

    rulesToAutoAudit.forEach((rule, index) => {
      setTimeout(() => {
        handleScanGlobalRule(rule);
      }, (index + 1) * 6000);
    });
  }, [isLoaded, l3Monitors.length, activeAccount?.id]);

  const getListForRule = (rule: Level3GlobalMonitor) => {
    const targetQuery = rule.searchQuery.trim().toLowerCase();
    return lists.find(
      (l: any) =>
        l.sourceMonitorId === rule.id ||
        l.id === `list-sig-n4-${rule.id}` ||
        l.id === `list-sig-n3-${rule.id}` ||
        l.name.trim().toLowerCase() === targetQuery ||
        l.name.toLowerCase().startsWith(`[signal n3] ${targetQuery.slice(0, 32)}`) ||
        l.name.toLowerCase().startsWith(`[signal n4] ${targetQuery.slice(0, 32)}`)
    );
  };

  const getRuleLeads = (monitorId: string): SignalLeadItem[] => {
    const matchingRule = l3Monitors.find((r) => r.id === monitorId);
    const linkedList = matchingRule ? getListForRule(matchingRule) : undefined;
    const signalMatches = leads.filter((l) => l.monitorId === monitorId);

    const crmMatches: SignalLeadItem[] = crmLeads
      .filter(
        (l) =>
          (l as any).monitorId === monitorId ||
          l.listId === `list-sig-n4-${monitorId}` ||
          (linkedList && l.listId === linkedList.id)
      )
      .map((l) => ({
        id: l.id,
        monitorId,
        fullName: l.fullName,
        headline: l.title || "Decisor en LinkedIn",
        company: l.company || "",
        location: l.location || "",
        linkedinUrl: l.linkedinUrl || "",
        avatarUrl: l.avatarUrl,
        connectionDegree: "2nd",
        intentLevel: (l.intentScore ?? 0) >= 90 ? "very_high" : "medium_high",
        intentScore: l.intentScore,
        signalLevel: "level_4",
        signalSnippet: l.timeline?.[0]?.detail || `Captado en búsqueda global`,
        detectedAt: l.createdAt || new Date().toISOString(),
        status: "new",
        language: l.language,
      }));

    const seen = new Set<string>();
    const combined: SignalLeadItem[] = [];
    for (const item of [...signalMatches, ...crmMatches]) {
      const urlKey = (item.linkedinUrl || "").toLowerCase().trim();
      const nameKey = (item.fullName || "").toLowerCase().trim();
      const dedupeKey = urlKey || nameKey;
      if (!dedupeKey || seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      combined.push(item);
    }
    return combined;
  };

  const getRuleScannedPosts = (rule: Level3GlobalMonitor) => {
    const country = (rule.targetCountry || "").toUpperCase();
    const westernCodes = [
      "US", "CA", "MX", "LATAM", "GT", "CR", "PA", "SV", "HN", "NI", "BZ",
      "CO", "AR", "CL", "PE", "BR", "UY", "EC", "BO", "PY", "VE", "GY", "SR",
      "DO", "PR", "CU", "JM", "TT", "BS", "BB", "HT",
      "ES", "UK", "DE", "FR", "IT", "PT", "NL", "CH", "BE", "SE", "NO", "DK", "FI", "IE", "PL", "AT"
    ];
    if (rule.lastScannedPosts && rule.lastScannedPosts.length > 0) {
      if (westernCodes.includes(country)) {
        const clean = rule.lastScannedPosts.filter((p: any) => {
          const fullText = `${p.text || ""} ${p.authorName || ""}`;
          return !(
            /[\u0400-\u04FF\u0500-\u052F\u4e00-\u9fa5\u3040-\u30ff\uac00-\ud7af\u0600-\u06ffăâđêôơưĂÂĐÊÔƠƯ]/.test(fullText) ||
            /\b(шукаємо|вакансия|вакансія|we-edit|career opportunity|hiring)\b/i.test(fullText)
          );
        });
        if (clean.length > 0) return clean;
        return [];
      }
      return rule.lastScannedPosts;
    }
    return [];
  };

  const currentDisplayName = activeAccount?.name || currentUser.name || "Cuenta Principal de LinkedIn";

  return (
    <div className="w-full space-y-6">
      {!hideBreadcrumb && <PageBreadcrumb pageTitle={t("pageBreadcrumb")} />}

      <HarvestQueueBanner />

      {/* Métricas del Nivel 4 */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="rounded-lg border border-gray-300 bg-white p-5 shadow-theme-xs dark:border-gray-800 dark:bg-gray-900">
          <span className="text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">
            {t("kpiRadarTitle")}
          </span>
          <p className="mt-2 text-2xl font-bold text-gray-900 dark:text-white">
            {t("kpiRadarCount", { count: l3Monitors.length })}
          </p>
          <span className="text-xs text-brand-600 font-semibold dark:text-brand-400">
            {t("kpiRadarSub", { count: totalViralPostsCount })}
          </span>
        </div>

        <div className="rounded-lg border border-gray-300 bg-white p-5 shadow-theme-xs dark:border-gray-800 dark:bg-gray-900">
          <span className="text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">
            {t("kpiLeadsTitle")}
          </span>
          <p className="mt-2 text-2xl font-bold text-brand-600 dark:text-brand-400">
            {t("kpiLeadsCount", { count: totalGlobalLeads })}
          </p>
          <span className="text-xs text-emerald-600 font-semibold dark:text-emerald-400">
            {t("kpiLeadsSub")}
          </span>
        </div>

        <div className="rounded-lg border border-gray-300 bg-white p-5 shadow-theme-xs dark:border-gray-800 dark:bg-gray-900">
          <span className="text-xs font-medium text-gray-500 dark:text-gray-400 uppercase">
            {t("kpiRateTitle")}
          </span>
          <p className="mt-2 text-2xl font-bold text-gray-900 dark:text-white">
            {highIntentGlobalRate}%
          </p>
          <span className="text-xs text-gray-500 dark:text-gray-400">
            {t("kpiRateSub")}
          </span>
        </div>
      </div>

      {/* Explicación de la Estrategia (Nivel 4) */}
      <div className="flex flex-wrap items-center justify-between gap-4 p-5 rounded-lg border border-gray-300 bg-white dark:border-gray-800 dark:bg-gray-900">
        <div>
          <h4 className="text-base font-medium text-gray-800 dark:text-white/90">
            {t("strategyTitle")}
          </h4>
          <p className="mt-1 text-sm text-gray-500 dark:text-gray-400 max-w-2xl">
            {t("strategyDesc")}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setIsAddingRule(!isAddingRule)}
          className="rounded-lg bg-brand-500 px-4 py-2.5 text-xs font-semibold text-white hover:bg-brand-600 transition"
        >
          {isAddingRule ? t("toggleCloseForm") : t("toggleAddMonitor")}
        </button>
      </div>

      {/* Formulario para Agregar Radar de Publicaciones Virales */}
      {isAddingRule && (
        <ComponentCard
          title={t("formTitle")}
          desc={t("formDesc")}
        >
          <form onSubmit={handleAddRule} className="space-y-4">
            {/* Fila 1: Temática a Rastrear y Mercado / País Objetivo */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {/* Campo 1: Temática o Dolor a Rastrear */}
              <div>
                <label className="block text-xs leading-5 font-normal tracking-normal uppercase text-gray-400 mb-1">
                  {t("labelTopic")}
                </label>
                <input
                  type="text"
                  required
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={t("placeholderTopic")}
                  className="h-10 w-full rounded-lg border border-gray-300 px-3 text-xs text-gray-800 focus:border-brand-500 focus:outline-hidden dark:border-gray-700 dark:bg-gray-900 dark:text-white"
                />
                <span className="text-xs text-gray-400 mt-1 block">
                  {t("topicHelper")}
                </span>
              </div>

              {/* Campo 2: País / Mercado Objetivo */}
              <div className="relative" ref={countryDropdownRef}>
                <label className="block text-xs leading-5 font-normal tracking-normal uppercase text-gray-400 mb-1">
                  {t("labelMarket")}
                </label>
                <button
                  type="button"
                  onClick={() => setIsCountryDropdownOpen(!isCountryDropdownOpen)}
                  className="h-10 w-full flex items-center justify-between rounded-lg border border-gray-300 px-3 text-xs text-gray-800 bg-white hover:border-gray-400 focus:border-brand-500 focus:outline-hidden dark:border-gray-700 dark:bg-gray-900 dark:text-white transition"
                >
                  <span className="flex items-center gap-2 font-medium truncate">
                    <span className="text-sm leading-none shrink-0">{selectedCountry.flag}</span>
                    <span className="truncate">{selectedCountry.name}</span>
                  </span>
                  <span className="text-gray-400 text-xs shrink-0 ml-2">▼</span>
                </button>

                {isCountryDropdownOpen && (
                  <div className="absolute z-50 left-0 right-0 mt-1 max-h-64 overflow-y-auto custom-scrollbar rounded-lg border border-gray-300 bg-white shadow-xl dark:border-gray-800 dark:bg-gray-900 text-xs p-1">
                    <div className="p-1.5 border-b border-gray-300 dark:border-gray-800 sticky top-0 bg-white dark:bg-gray-900">
                      <input
                        type="text"
                        placeholder={t("searchCountryPlaceholder")}
                        value={countrySearch}
                        onChange={(e) => setCountrySearch(e.target.value)}
                        className="w-full rounded-lg border border-gray-300 px-2 py-1 text-xs text-gray-800 focus:border-brand-500 focus:outline-hidden dark:border-gray-700 dark:bg-gray-800 dark:text-white"
                        autoFocus
                      />
                    </div>
                    <div className="py-1">
                      {filteredCountries.map((c) => {
                        const isSelected = selectedCountry.code === c.code;
                        return (
                          <div
                            key={c.code}
                            onClick={() => {
                              setSelectedCountry(c);
                              setIsCountryDropdownOpen(false);
                              setCountrySearch("");
                            }}
                            className={`flex items-center justify-between px-3 py-2 rounded-lg cursor-pointer transition ${
                              isSelected
                                ? "bg-brand-50 text-brand-700 font-semibold dark:bg-brand-950/40 dark:text-brand-300"
                                : "text-gray-700 hover:bg-gray-50 dark:text-gray-300 dark:hover:bg-gray-800/60"
                            }`}
                          >
                            <span className="flex items-center gap-2">
                              <span className="text-base">{c.flag}</span>
                              <span>{c.name}</span>
                            </span>
                            {isSelected && <span className="text-brand-600 font-bold">✓</span>}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
                <span className="text-xs text-gray-400 mt-1 block">
                  {t("marketHelper")}
                </span>
              </div>
            </div>

            {/* Fila 2: {t("labelTractionFilter")} y Lote de Cosecha (Diseño Gemelo Lado a Lado) */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {/* Filtro de Tracción Mínima */}
              <div>
                <label className="block text-xs leading-5 font-normal tracking-normal uppercase text-gray-400 mb-1">
                  {t("labelTractionFilter")}
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {[
                    { value: 10, label: "+10", tag: t("tagModerate") },
                    { value: 20, label: "+20", tag: t("tagRecommended"), recommended: true },
                    { value: 50, label: "+50", tag: t("tagViral") },
                  ].map((thresh) => (
                    <button
                      key={thresh.value}
                      type="button"
                      onClick={() => setMinCommentThreshold(thresh.value)}
                      className={`p-2 rounded-lg border text-left transition ${
                        minCommentThreshold === thresh.value
                          ? "border-brand-500 bg-brand-50/50 dark:bg-brand-950/30 ring-2 ring-brand-500/20 shadow-xs"
                          : "border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800/50 hover:border-gray-300"
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-gray-900 dark:text-white">
                          {thresh.label}
                        </span>
                        {thresh.recommended && (
                          <span className="text-xs font-bold text-brand-700 bg-brand-100 dark:bg-brand-900/60 dark:text-brand-300 px-1 rounded-lg">
                            {t("tagRecommended")}
                          </span>
                        )}
                      </div>
                      <span className="text-xs text-gray-500 dark:text-gray-400 block mt-0.5">
                        {thresh.tag}
                      </span>
                    </button>
                  ))}
                </div>
                <span className="text-xs text-gray-400 mt-1 block">
                  {t("topicHelper")}
                </span>
              </div>

              {/* Lote de Cosecha por Publicación (Mismo diseño exacto) */}
              <div>
                <label className="block text-xs leading-5 font-normal tracking-normal uppercase text-gray-400 mb-1">
                  {t("labelBatchLimit")}
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {[
                    { value: 25, label: "25", tag: t("tagUltraSafe") },
                    { value: 50, label: "50", tag: t("tagRecommended"), recommended: true },
                    { value: 100, label: "100", tag: t("tagIntense") },
                  ].map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setBatchLeadLimit(opt.value as 25 | 50 | 100)}
                      className={`p-2 rounded-lg border text-left transition ${
                        batchLeadLimit === opt.value
                          ? "border-brand-500 bg-brand-50/50 dark:bg-brand-950/30 ring-2 ring-brand-500/20 shadow-xs"
                          : "border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800/50 hover:border-gray-300"
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-gray-900 dark:text-white">
                          {opt.label}
                        </span>
                        {opt.recommended && (
                          <span className="text-xs font-bold text-brand-700 bg-brand-100 dark:bg-brand-900/60 dark:text-brand-300 px-1 rounded-lg">
                            {t("tagRecommended")}
                          </span>
                        )}
                      </div>
                      <span className="text-xs text-gray-500 dark:text-gray-400 block mt-0.5">
                        {opt.tag}
                      </span>
                    </button>
                  ))}
                </div>
                <span className="text-xs text-gray-400 mt-1 block">
                  {t("topicHelper")}
                </span>
              </div>
            </div>

            {/* Fila 3: {t("labelExcludeInternal")} */}
            <div className="flex items-center p-3.5 rounded-lg border border-gray-300 dark:border-gray-800 bg-gray-50/50 dark:bg-gray-900/50">
              <label className="flex items-start gap-2.5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={excludeInternalEngagement}
                  onChange={(e) => setExcludeInternalEngagement(e.target.checked)}
                  className="mt-0.5 rounded-lg border-gray-300 text-brand-500 focus:ring-brand-500"
                />
                <div>
                  <span className="text-xs font-semibold text-gray-800 dark:text-gray-200 block">
                    Descartar engagement de colaboradores del autor
                  </span>
                  <span className="text-xs text-gray-500 dark:text-gray-400 block mt-0.5">
                    {t("labelExcludeInternal")}
                  </span>
                </div>
              </label>
            </div>

            {/* Plantilla Relacional Contextual */}
            <div>
              <label className="block text-xs leading-5 font-normal tracking-normal uppercase text-gray-400 mb-1">
                Plantilla de Secuencia Relacional Contextual
              </label>
              <textarea
                rows={3}
                value={outreachTemplate}
                onChange={(e) => setOutreachTemplate(e.target.value)}
                className="w-full rounded-lg border border-gray-300 p-2.5 text-xs text-gray-800 font-mono focus:border-brand-500 focus:outline-hidden dark:border-gray-700 dark:bg-gray-900 dark:text-white"
              />
            </div>

            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setIsAddingRule(false)}
                className="rounded-lg border border-gray-300 px-4 py-2 text-xs font-medium text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-300"
              >
                {tCommon("cancelBtn")}
              </button>
              <button
                type="submit"
                className="rounded-lg bg-brand-500 px-5 py-2 text-xs font-semibold text-white hover:bg-brand-600 transition shadow-xs flex items-center gap-1.5"
              >
                <span>{t("submitBtn")}</span>
              </button>
            </div>
          </form>
        </ComponentCard>
      )}

      {/* Banner de Feedback de Escaneo */}
      {scanFeedback && (
        <div
          className={`rounded-lg p-3.5 text-xs border flex flex-wrap items-center justify-between gap-2 ${
            scanFeedback.type === "success"
              ? "bg-emerald-50 border-emerald-200 text-emerald-800 dark:bg-emerald-950/30 dark:border-emerald-900/50 dark:text-emerald-300"
              : "bg-red-50 border-red-200 text-red-800 dark:bg-red-950/30 dark:border-red-900/50 dark:text-red-300"
          }`}
        >
          <div className="flex items-center gap-2">
            <span className="font-bold">{scanFeedback.type === "success" ? "✓" : "⚠"}</span>
            <span>{scanFeedback.text}</span>
            {scanFeedback.listId && (
              <Link
                href={`/leads/lists?listId=${encodeURIComponent(scanFeedback.listId)}`}
                className="inline-flex items-center gap-1 font-bold underline hover:opacity-80 ml-2"
              >
                {t("viewSmartList")}
              </Link>
            )}
          </div>
          <button
            type="button"
            onClick={() => setScanFeedback(null)}
            className="text-xs font-bold hover:underline px-2"
          >
            ✕
          </button>
        </div>
      )}

      {/* Tabla Principal: Feed de Oportunidades & Radares Virales */}
      <ComponentCard title={t("tableTitle", { count: l3Monitors.length })}>
        {!isLoaded ? (
          <p className="text-xs text-gray-400 py-4">{t("loadingRadars")}</p>
        ) : l3Monitors.length === 0 ? (
          <div className="py-12 text-center space-y-3">
            <p className="text-sm font-semibold text-gray-700 dark:text-gray-300">
              {t("noMonitorsTitle")}
            </p>
            <p className="text-xs text-gray-400 max-w-md mx-auto">
              {t("noMonitorsDesc")}
            </p>
            <button
              type="button"
              onClick={() => setIsAddingRule(true)}
              className="rounded-lg bg-brand-500 px-4 py-2 text-xs font-semibold text-white hover:bg-brand-600 transition"
            >
              {t("addFirstRadarBtn")}
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-gray-300 text-xs leading-5 font-normal tracking-normal uppercase text-gray-400 [&_th]:font-normal dark:border-gray-800 dark:text-gray-400">
                <tr>
                  <th className="px-4 py-3 min-w-[260px]">{t("thTopic")}</th>
                  <th className="px-4 py-3 min-w-[140px]">{t("thCountry")}</th>
                  <th className="px-4 py-3 whitespace-nowrap">{tCommon("extractedLeads")}</th>
                  <th className="px-4 py-3 whitespace-nowrap">{tCommon("lastScan")}</th>
                  <th className="px-4 py-3 whitespace-nowrap">{tCommon("status")}</th>
                  <th className="px-4 py-3 text-right whitespace-nowrap min-w-[350px]">{tCommon("actions")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-300 text-xs dark:divide-gray-800">
                {l3Monitors.map((rule) => {
                  const targetList = getListForRule(rule);
                  const leadsCount = Math.max(rule.leadsIdentifiedCount || 0, getRuleLeads(rule.id).length);
                  const countryFlag = rule.targetCountryFlag || "🌎";
                  const countryName = rule.targetCountryName || (rule.locations && rule.locations.length > 0 ? rule.locations[0] : "España");
                  const scannedPosts = getRuleScannedPosts(rule);
                  const isExpanded = Boolean(expandedRulePosts[rule.id]);
                  const activeBatch = selectedBatchSize[rule.id] || rule.batchLeadLimit || 50;

                  return (
                    <Fragment key={rule.id}>
                      <tr className={`hover:bg-gray-50/50 dark:hover:bg-white/2 transition align-top ${isExpanded && scannedPosts.length > 0 ? "border-b-0!" : ""}`}>
                        {/* 1. Temática & Problema en LinkedIn */}
                        <td className="px-4 py-3.5 align-top">
                          <div className="flex items-start gap-2.5">
                            {/* Icono de Radar de Tendencias */}
                            <div className="h-8 w-8 flex items-center justify-center shrink-0 shadow-xs rounded-full bg-brand-50 dark:bg-brand-950/60 border border-brand-200 dark:border-brand-800 mt-0.5 text-brand-600 dark:text-brand-400">
                              <TrendingUp className="size-4" />
                            </div>

                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <p className="font-semibold text-gray-900 dark:text-white">
                                  {rule.searchQuery}
                                </p>
                                <span className="rounded-full px-1.5 py-0.2 text-xs font-bold bg-brand-50 text-brand-700 dark:bg-brand-950/60 dark:text-brand-300 border border-brand-200 dark:border-brand-800">{t("viralFeedBadge")}</span>
                              </div>

                              <p className="text-xs text-gray-500 dark:text-gray-400 truncate block max-w-xs mt-0.5">
                                {t("scanningDesc", { country: countryName })}
                              </p>

                              {/* Botón para desplegar / ocultar publicaciones virales cazadas */}
                              {scannedPosts.length > 0 ? (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setExpandedRulePosts((prev) => ({
                                      ...prev,
                                      [rule.id]: !isExpanded,
                                    }))
                                  }
                                  className="inline-flex items-center gap-1.5 mt-1.5 text-xs font-semibold text-brand-600 dark:text-brand-400 hover:text-brand-700 hover:underline transition"
                                  title={isExpanded ? "Ocultar las publicaciones" : "Ver todas las publicaciones escaneadas"}
                                >
                                  <span>
                                    {isExpanded ? t("btnHidePosts") : t("btnShowPosts", { count: scannedPosts.length })}
                                  </span>
                                  <span className="text-xs">{isExpanded ? "▴" : "▾"}</span>
                                </button>
                              ) : (
                                <span className="block mt-1 text-xs text-gray-400 dark:text-gray-500 italic">
                                  {t("noPostsScannedNotice")}
                                </span>
                              )}
                            </div>
                          </div>
                        </td>

                        {/* 2. Filtro de Debate & Región */}
                        <td className="px-4 py-3.5 align-top">
                          <div className="flex flex-wrap gap-1 max-w-[150px]">
                            <span className="rounded-lg bg-brand-50 border border-brand-200/60 px-2 py-0.5 text-xs font-semibold text-brand-800 dark:bg-brand-950/60 dark:border-brand-900 dark:text-brand-300">
                              {t("minCommentsBadge", { count: rule.minPostReactions || 15 })}
                            </span>
                            <span className="rounded-lg bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-700 dark:bg-gray-800 dark:text-gray-300">
                              {countryFlag} {countryName}
                            </span>
                          </div>
                        </td>

                        {/* 3. Leads Extraídos */}
                        <td className="px-4 py-3.5 whitespace-nowrap font-bold text-brand-600 dark:text-brand-400 align-top">
                          {leadsCount > 0 ? (
                            <Link
                              href={targetList ? `/leads/lists?listId=${encodeURIComponent(targetList.id)}` : "/leads"}
                              className="hover:underline flex items-center gap-1"
                            >
                              <span>{leadsCount} leads</span>
                              <span className="text-xs font-normal text-gray-400">↗</span>
                            </Link>
                          ) : (
                            <span>0 leads</span>
                          )}
                        </td>

                        {/* 4. Último Escaneo */}
                        <td className="px-4 py-3.5 whitespace-nowrap text-gray-500 dark:text-gray-400 align-top">
                          <span className="font-medium text-gray-800 dark:text-gray-200">{rule.lastScanAt}</span>
                        </td>

                        {/* 5. Estado */}
                        <td className="px-4 py-3.5 whitespace-nowrap align-top">
                          <button
                            type="button"
                            onClick={() => toggleLevel3Status(rule.id)}
                            className={`rounded-lg px-2.5 py-0.5 font-semibold text-xs transition ${
                              rule.status === "active"
                                ? "bg-green-50 text-green-700 hover:bg-green-100 dark:bg-green-950/40 dark:text-green-400"
                                : "bg-gray-100 text-gray-600 hover:bg-gray-200 dark:bg-gray-800 dark:text-gray-300"
                            }`}
                          >
                            {rule.status === "active" ? tCommon("statusActive") : tCommon("statusPaused")}
                          </button>
                        </td>

                        {/* 6. Acciones */}
                        <td className="px-4 py-3.5 text-right whitespace-nowrap align-top min-w-[350px]">
                          <div className="inline-flex items-center justify-end gap-1.5 flex-nowrap shrink-0">
                            {/* Selector rápido de pastillas de lote [ 25 | 50 | 100 ] */}
                            <div
                              className="inline-flex items-center rounded-lg border border-gray-300 dark:border-gray-700 bg-gray-50 dark:bg-gray-800/80 p-0.5 text-xs font-semibold shrink-0"
                              title={tCommon("batchSizePill", { count: activeBatch })}
                            >
                              {([25, 50, 100] as const).map((batchVal) => {
                                const isSelected = activeBatch === batchVal;
                                return (
                                  <button
                                    key={batchVal}
                                    type="button"
                                    disabled={isScanningId === rule.id}
                                    onClick={() =>
                                      setSelectedBatchSize((prev) => ({
                                        ...prev,
                                        [rule.id]: batchVal,
                                      }))
                                    }
                                    className={`px-1.5 py-0.5 rounded-lg transition ${
                                      isSelected
                                        ? "bg-brand-500 text-white font-bold shadow-2xs"
                                        : "text-gray-500 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white"
                                    }`}
                                  >
                                    {batchVal}
                                  </button>
                                );
                              })}
                            </div>

                            {/* Botón Escanear con Lote */}
                            <button
                              type="button"
                              disabled={isScanningId === rule.id}
                              onClick={() => handleScanGlobalRule(rule, activeBatch)}
                              className="rounded-lg bg-brand-500 px-2.5 py-1 text-white hover:bg-brand-600 font-medium text-xs transition disabled:opacity-50 inline-flex items-center gap-1 shadow-2xs shrink-0"
                              title={t("scanBatchTooltip", { count: activeBatch })}
                            >
                              {isScanningId === rule.id ? (
                                <>
                                  <span className="h-3 w-3 rounded-full border-2 border-white/40 border-t-white animate-spin"></span>
                                  Escaneando ({activeBatch})...
                                </>
                              ) : (
                                <>
                                  <span>{tCommon("scanBtn")}</span>
                                  <span className="rounded-lg bg-brand-600/80 px-1 py-0.2 text-xs font-bold">
                                    {activeBatch}
                                  </span>
                                </>
                              )}
                            </button>

                            {/* Botón Ver Lista / Leads */}
                            <button
                              type="button"
                              onClick={() => setSelectedRuleForLeads(rule)}
                              className="rounded-lg border border-brand-500 px-2.5 py-1 text-brand-600 hover:bg-brand-50 dark:text-brand-400 dark:hover:bg-brand-950/20 font-medium text-xs inline-flex items-center gap-1.5 transition shrink-0"
                              title={`Abrir decisores captados de ${rule.searchQuery}`}
                            >
                              <span>{tCommon("viewLeads", { count: leadsCount })}</span>
                              <span aria-hidden="true">&rarr;</span>
                            </button>

                            {/* Botón Editar Regla */}
                            <button
                              type="button"
                              onClick={() => setEditingRule(rule)}
                              className="h-[26px] w-[26px] rounded-lg border border-gray-200 text-gray-600 hover:border-brand-500 hover:text-brand-600 hover:bg-brand-50 dark:border-gray-700 dark:text-gray-300 dark:hover:border-brand-500 dark:hover:text-brand-400 dark:hover:bg-brand-950/20 inline-flex items-center justify-center transition shrink-0"
                              title={t("editModalTitle")}
                            >
                              <Pencil className="size-3.5" />
                            </button>

                            {/* Botón Eliminar */}
                            <button
                              type="button"
                              onClick={() => {
                                if (leadsCount === 0) {
                                  if (
                                    confirm(t("deleteConfirm", { topic: rule.searchQuery }))
                                  ) {
                                    deleteLevel3Monitor(rule.id);
                                    if (targetList) deleteList(targetList.id);
                                  }
                                } else {
                                  if (
                                    confirm(t("deleteConfirmWithLeads", { topic: rule.searchQuery, count: leadsCount }))
                                  ) {
                                    deleteLevel3Monitor(rule.id);
                                    markListMonitorAsDeleted(rule.id);
                                    markListMonitorAsDeleted(rule.searchQuery);
                                  }
                                }
                              }}
                              className="h-[26px] w-[26px] rounded-lg border border-red-200 text-red-600 hover:bg-red-50 dark:border-red-900/40 dark:text-red-400 inline-flex items-center justify-center transition shrink-0"
                              title={t("deleteConfirm", { topic: rule.searchQuery })}
                            >
                              <X className="size-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>

                      {/* Card de Ancho Completo: Feed de Publicaciones Virales Cazadas (Opción B) */}
                      {isExpanded && scannedPosts.length > 0 && (
                        <tr key={`${rule.id}-posts-card`} className="border-t-0!">
                          <td colSpan={6} className="px-4 pb-4 pt-0 border-t-0!">
                            <div className="w-full rounded-lg border border-blue-200/80 bg-[#E9F0F7] p-3.5 dark:border-blue-900/40 dark:bg-gray-800/60 shadow-xs">
                              <div className="flex items-center justify-between mb-2.5">
                                <span className="text-xs font-bold text-blue-900 dark:text-blue-200 flex items-center gap-1.5">
                                  <TrendingUp className="size-3.5 text-blue-600 dark:text-blue-400" />
                                  <span>{t("scannedPostsHeader", { count: scannedPosts.length })}</span>
                                </span>
                                <span className="text-xs font-medium text-blue-600 dark:text-blue-400">
                                  {t("realTractionIn", { country: countryName, topic: rule.searchQuery })}
                                </span>
                              </div>

                              <div className="space-y-2">
                                {scannedPosts.map((post, pIdx) => (
                                  <div
                                    key={post.id || pIdx}
                                    className="flex items-center justify-between gap-4 text-xs bg-white dark:bg-gray-900 p-3.5 rounded-lg border border-blue-200/60 dark:border-gray-700 shadow-2xs hover:border-brand-500/50 transition"
                                  >
                                    <div className="min-w-0 flex-1">
                                      <p className="font-medium text-gray-800 dark:text-gray-200 leading-snug">
                                        <span className="font-bold text-gray-900 dark:text-white mr-1.5">
                                          {post.authorName || "Autor en LinkedIn"}:
                                        </span>
                                        &ldquo;{post.text}&rdquo;
                                      </p>
                                      <div className="flex items-center gap-2 text-xs text-gray-400 mt-1">
                                        <span>
                                          {t("postStats", { reactions: post.reactionsCount ?? 0, comments: post.commentsCount ?? 0, reposts: post.repostsCount ?? 0 })}
                                        </span>
                                        {post.scannedAt && <span>• {post.scannedAt}</span>}
                                      </div>
                                    </div>

                                    <div className="flex items-center gap-2 shrink-0">
                                      {isPostCommented(post) && (
                                        <span className="inline-flex items-center rounded-md bg-emerald-500/15 px-2.5 py-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 border border-emerald-500/30">
                                          {tCommon("commentedBadge")}
                                        </span>
                                      )}
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setCommentTargetPost({
                                            id: String(post.id || `post-${pIdx}`),
                                            url: post.url || "",
                                            text: post.text || "",
                                            authorName: post.authorName || "Autor en LinkedIn",
                                            topic: rule.searchQuery,
                                          })
                                        }
                                        className="inline-flex items-center gap-1.5 rounded-lg bg-brand-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-brand-700 transition shadow-xs"
                                      >
                                        <MessageSquarePlus className="h-3.5 w-3.5" />
                                        <span>{tCommon("commentWithAi")}</span>
                                      </button>
                                      <a
                                        href={post.url}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 transition shadow-xs"
                                      >
                                        <span>{tCommon("viewPost")}</span>
                                        <span>↗</span>
                                      </a>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </ComponentCard>

      {/* Modal para Visualizar Leads Extraídos */}
      {selectedRuleForLeads && (
        <div className="fixed inset-0 z-99999 flex items-center justify-center bg-black/60 p-4">
          <div className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-lg bg-white p-6 shadow-theme-xl dark:bg-gray-900 border border-gray-300 dark:border-gray-800">
            <div className="flex items-start justify-between border-b border-gray-300 pb-4 dark:border-gray-800">
              <div>
                <span className="rounded-lg bg-blue-50 px-2 py-0.5 text-xs font-semibold text-blue-700 dark:bg-blue-950 dark:text-blue-300 flex items-center gap-1 w-fit">
                  <span>{selectedRuleForLeads.targetCountryFlag || "🌎"}</span>
                  <span>Tendencia Viral: {selectedRuleForLeads.searchQuery}</span>
                </span>
                <h3 className="mt-2 text-base font-bold text-gray-900 dark:text-white">
                  {t("modalExtractedLeadsTitle")}
                </h3>
                <p className="text-xs text-gray-500 dark:text-gray-400">
                  {t("modalExtractedLeadsDesc")}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSelectedRuleForLeads(null)}
                className="rounded-lg p-1 text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-800 font-bold"
              >
                {tCommon("closeModal")}
              </button>
            </div>

            {/* Publicaciones Seleccionadas en LinkedIn */}
            {selectedRuleForLeads.lastScannedPosts && selectedRuleForLeads.lastScannedPosts.length > 0 && (
              <div className="mt-4 rounded-lg border border-blue-100 bg-blue-50/50 p-3.5 dark:border-blue-900/40 dark:bg-blue-950/20">
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-bold text-blue-950 dark:text-blue-200 flex items-center gap-1.5">
                    <TrendingUp className="size-3.5 text-blue-600 dark:text-blue-400" />
                    <span>Publicaciones de LinkedIn Analizadas ({selectedRuleForLeads.lastScannedPosts.length})</span>
                  </span>
                  <span className="text-xs text-blue-700 dark:text-blue-400">
                    {t("tractionRegion", { region: selectedRuleForLeads.targetCountryName || t("defaultRegion") })}
                  </span>
                </div>
                <div className="space-y-2 max-h-44 overflow-y-auto custom-scrollbar pr-1">
                  {selectedRuleForLeads.lastScannedPosts.map((post, pIdx) => (
                    <div
                      key={post.id || pIdx}
                      className="flex items-center justify-between gap-3 text-xs bg-white dark:bg-gray-800/80 p-2.5 rounded-lg border border-blue-100 dark:border-blue-900/30"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="font-medium text-gray-800 dark:text-gray-200 truncate">
                          <span className="font-bold text-gray-900 dark:text-white mr-1.5">
                            {post.authorName || "Autor"}:
                          </span>
                          &quot;{post.text}&quot;
                        </p>
                        <div className="flex items-center gap-2 text-xs text-gray-400 mt-1">
                          <span>
                            {t("postStats", { reactions: post.reactionsCount ?? 0, comments: post.commentsCount ?? 0, reposts: post.repostsCount ?? 0 })}
                          </span>
                          {post.scannedAt && <span>• {post.scannedAt}</span>}
                        </div>
                      </div>
                      <a
                        href={post.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="shrink-0 inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 transition shadow-xs"
                      >
                        <span>{tCommon("viewPost")}</span>
                        <span>↗</span>
                      </a>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Listado de Prospectos */}
            <div className="mt-4 divide-y divide-gray-300 dark:divide-gray-800">
              {getRuleLeads(selectedRuleForLeads.id).length === 0 ? (
                <div className="py-8 text-center text-xs text-gray-400">
                  <p>{tCommon("noCapturedLeads")}</p>
                  <p className="mt-1">{tCommon("scanToExtract")}</p>
                </div>
              ) : (
                getRuleLeads(selectedRuleForLeads.id).map((lead) => (
                  <div key={lead.id} className="py-3 flex items-center justify-between gap-3 text-xs">
                    <div className="flex items-center gap-3 min-w-0 flex-1">
                      <ProspectAvatar
                        name={lead.fullName}
                        imageUrl={lead.avatarUrl}
                        size="md"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <p className="font-bold text-gray-900 dark:text-white truncate">
                            {lead.fullName}
                          </p>
                          <LeadScoreBadge
                            score={calculateSignalScore(lead)}
                          />
                        </div>
                        <p className="text-xs text-gray-500 truncate">{lead.headline}</p>
                        <p className="text-xs text-gray-400 truncate mt-0.5">
                          {lead.company} {lead.location ? `• ${lead.location}` : ""}
                        </p>
                        {lead.signalSnippet && (
                          <p className="text-xs text-brand-600 dark:text-brand-400 italic mt-0.5 truncate">
                            &quot;{lead.signalSnippet}&quot;
                          </p>
                        )}
                      </div>
                    </div>

                    {lead.linkedinUrl && (
                      <a
                        href={lead.linkedinUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="rounded-lg border border-gray-300 px-3 py-1.5 text-xs font-semibold text-gray-700 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-gray-800 shrink-0"
                      >
                        Perfil ↗
                      </a>
                    )}
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modal de Edición de Radar Viral */}
      {editingRule && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 backdrop-blur-xs">
          <div className="w-full max-w-xl rounded-lg border border-gray-300 bg-white p-6 shadow-xl dark:border-gray-800 dark:bg-gray-900">
            <div className="flex items-center justify-between border-b border-gray-300 pb-3 dark:border-gray-800">
              <div className="flex items-center gap-2">
                <Pencil className="size-5 text-brand-500" />
                <h3 className="font-semibold text-gray-900 dark:text-white">
                  {t("editModalTitle")}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setEditingRule(null)}
                className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"
              >
                ✕
              </button>
            </div>

            <div className="mt-4 space-y-4 max-h-[75vh] overflow-y-auto custom-scrollbar pr-1">
              <div>
                <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300">
                  {t("labelTopic")}
                </label>
                <input
                  type="text"
                  value={editingRule.searchQuery}
                  onChange={(e) =>
                    setEditingRule({ ...editingRule, searchQuery: e.target.value })
                  }
                  className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-900 focus:border-brand-500 focus:outline-none dark:border-gray-700 dark:bg-gray-800 dark:text-white"
                  placeholder={t("placeholderTopic")}
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300">
                  {t("labelTractionFilter")}
                </label>
                <input
                  type="number"
                  min="5"
                  max="100"
                  value={editingRule.minPostReactions || 15}
                  onChange={(e) =>
                    setEditingRule({
                      ...editingRule,
                      minPostReactions: Number(e.target.value),
                    })
                  }
                  className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-900 focus:border-brand-500 focus:outline-none dark:border-gray-700 dark:bg-gray-800 dark:text-white"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300">
                  {t("labelMarket")}
                </label>
                <select
                  value={editingRule.targetCountry || "all"}
                  onChange={(e) => {
                    const found = COUNTRY_OPTIONS.find((c) => c.code === e.target.value);
                    setEditingRule({
                      ...editingRule,
                      targetCountry: e.target.value,
                      targetCountryName: found ? found.name : editingRule.targetCountryName,
                      targetCountryFlag: found ? found.flag : editingRule.targetCountryFlag,
                    });
                  }}
                  className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm text-gray-900 focus:border-brand-500 focus:outline-none dark:border-gray-700 dark:bg-gray-800 dark:text-white"
                >
                  {COUNTRY_OPTIONS.map((c) => (
                    <option key={c.code} value={c.code}>
                      {c.flag} {c.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300">
                    {t("labelBatchLimit")}
                  </label>
                  <div className="grid grid-cols-3 gap-2 mt-1">
                    {([25, 50, 100] as const).map((val) => (
                      <button
                        key={val}
                        type="button"
                        onClick={() =>
                          setEditingRule({ ...editingRule, batchLeadLimit: val })
                        }
                        className={`py-1.5 px-2 rounded-lg border text-xs font-semibold transition ${
                          (editingRule.batchLeadLimit || 50) === val
                            ? "border-brand-500 bg-brand-50 text-brand-700 dark:bg-brand-950/60 dark:text-brand-300 ring-1 ring-brand-500"
                            : "border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-600 dark:text-gray-400 hover:border-gray-300"
                        }`}
                      >
                        {val}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300">
                    {tCommon("dailyFrequency")}
                  </label>
                  <select
                    value={editingRule.scanFrequency || "daily"}
                    onChange={(e) =>
                      setEditingRule({
                        ...editingRule,
                        scanFrequency: e.target.value as Level3GlobalMonitor["scanFrequency"],
                      })
                    }
                    className="mt-1 w-full rounded-lg border border-gray-300 px-3 py-1.5 text-sm text-gray-900 focus:border-brand-500 focus:outline-none dark:border-gray-700 dark:bg-gray-800 dark:text-white"
                  >
                    <option value="daily">{tCommon("freqDailyDesc")}</option>
                    <option value="manual">{tCommon("freqManualDesc")}</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-700 dark:text-gray-300">
                  Plantilla de Secuencia Relacional Contextual
                </label>
                <textarea
                  rows={3}
                  value={(editingRule as unknown as { outreachTemplate?: string }).outreachTemplate || ""}
                  onChange={(e) =>
                    setEditingRule({
                      ...editingRule,
                      outreachTemplate: e.target.value,
                    } as Level3GlobalMonitor)
                  }
                  className="mt-1 w-full rounded-lg border border-gray-300 p-2.5 text-xs font-mono text-gray-900 focus:border-brand-500 focus:outline-none dark:border-gray-700 dark:bg-gray-800 dark:text-white"
                />
              </div>
            </div>

            <div className="mt-6 flex justify-end gap-2 border-t border-gray-300 pt-3 dark:border-gray-800">
              <button
                type="button"
                onClick={() => setEditingRule(null)}
                className="rounded-lg border border-gray-300 px-4 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-100 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-gray-800"
              >
                {tCommon("cancelBtn")}
              </button>
              <button
                type="button"
                onClick={() => {
                  const sel = COUNTRY_OPTIONS.find((c) => c.code === editingRule.targetCountry);
                  updateLevel3Monitor(editingRule.id, {
                    searchQuery: editingRule.searchQuery,
                    nicheTopic: editingRule.nicheTopic,
                    minPostReactions: Number(editingRule.minPostReactions) || 15,
                    targetCountry: editingRule.targetCountry,
                    targetCountryName: sel ? sel.name : editingRule.targetCountryName,
                    targetCountryFlag: sel ? sel.flag : editingRule.targetCountryFlag,
                    locations: sel ? (sel.keywords.length > 0 ? sel.keywords : [sel.code]) : editingRule.locations,
                    batchLeadLimit: editingRule.batchLeadLimit || 50,
                    scanFrequency: editingRule.scanFrequency || "daily",
                    outreachTemplate:
                      (editingRule as unknown as { outreachTemplate?: string }).outreachTemplate || "",
                  } as Partial<Level3GlobalMonitor>);
                  setEditingRule(null);
                }}
                className="rounded-lg bg-brand-500 px-4 py-1.5 text-xs font-medium text-white hover:bg-brand-600 transition shadow-xs"
              >
                {tCommon("saveBtn")}
              </button>
            </div>
          </div>
        </div>
      )}
      <ValueCommentModal
        isOpen={Boolean(commentTargetPost)}
        onClose={() => setCommentTargetPost(null)}
        post={commentTargetPost}
        topic={commentTargetPost?.topic}
        accountId={(activeAccount as any)?.unipileAccountId || activeAccount?.id || ""}
        onPublished={(publishedKey) => {
          setCommentedPostKeys((prev) => {
            const next = new Set(prev);
            const norm = normalizeLocalPostKey(publishedKey);
            if (norm) next.add(norm);
            if (commentTargetPost?.id) {
              const kId = normalizeLocalPostKey(commentTargetPost.id);
              if (kId) next.add(kId);
            }
            if (commentTargetPost?.url) {
              const kUrl = normalizeLocalPostKey(commentTargetPost.url);
              if (kUrl) next.add(kUrl);
            }
            return next;
          });
        }}
      />
    </div>
  );
}
