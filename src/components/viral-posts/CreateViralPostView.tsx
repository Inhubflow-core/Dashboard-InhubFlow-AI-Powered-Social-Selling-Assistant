"use client";

import { parsePostHeader } from '@/lib/viral-posts/hookHighlighter';

import ComponentCard from "@/components/common/ComponentCard";
import PageBreadcrumb from "@/components/common/PageBreadCrumb";
import {
  addStoredAccount,
  getActiveAccountForUser,
  getVisibleAccountsForUser,
  accountMatchesUser,
} from "@/lib/unipile/store";
import type { ConnectedLinkedInAccount } from "@/lib/unipile/types";
import { exportCarouselToPdf } from "@/lib/viral-posts/carousel-exporter";
import { getStoredKnowledgeSources } from "@/lib/sdr/store";
import { upsertLevel1MonitorFromPost } from "@/lib/signals/store";
import {
  getPostToEditInStudio,
  getSelectedTemplateForModeling,
  setPostToEditInStudio,
  setSelectedTemplateForModeling,
  useCreatedPosts,
} from "@/lib/viral-posts/store";
import type { CarouselSlide, CreatedPost, PostFormat } from "@/lib/viral-posts/types";
import { useRouter } from "next/navigation";
import { useEffect, useState, useMemo, useCallback } from "react";
import { useAuth } from "@/context/AuthContext";
import { useTranslations } from "next-intl";
import {
  Sparkles,
  Image as ImageIcon,
  Bot,
  Upload,
  Palette,
  Check,
  Flame,
  Copy,
  PenTool,
  FileText,
  Layers,
  Download,
  Calendar,
  Send,
  Eye,
  Trash2,
  RefreshCw,
  Sliders,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  HelpCircle,
  Clock,
  Type,
  ListOrdered
} from "lucide-react";
import VisualStudioModal from "./VisualStudioModal";
import AuthorVoiceDnaPanel from "./AuthorVoiceDnaPanel";
import {
  createDefaultVoiceDna,
  getAuthorVoiceDna,
  saveAuthorVoiceDna,
  type AuthorVoiceDna,
} from "@/lib/viral-posts/voice-dna";

export const SAMPLE_B2B_BACKGROUNDS = [
  {
    id: "exec-team",
    name: "Reunión Ejecutiva B2B",
    url: "https://images.unsplash.com/photo-1522071820081-009f0129c71c?auto=format&fit=crop&w=1200&q=85",
  },
  {
    id: "tech-meeting",
    name: "Líderes de Negocio",
    url: "https://images.unsplash.com/photo-1556761175-5973dc0f32e7?auto=format&fit=crop&w=1200&q=85",
  },
  {
    id: "strategy-office",
    name: "Estrategia Corporativa",
    url: "https://images.unsplash.com/photo-1542744173-8e7e53415bb0?auto=format&fit=crop&w=1200&q=85",
  },
  {
    id: "boardroom",
    name: "Sala de Juntas",
    url: "https://images.unsplash.com/photo-1497215728101-856f4ea42174?auto=format&fit=crop&w=1200&q=85",
  },
];

const HIGHLIGHT_SPLIT_REGEX = new RegExp('(\\*\\*.*?\\*\\*|__.*?__|\\{.*?\\})', 'g');

export function parseHighlightedTitle(title: string, highlightColor: string = "#f97316") {
  if (!title) return null;
  const parts = title.split(HIGHLIGHT_SPLIT_REGEX);
  return parts.map((part, index) => {
    if (
      (part.startsWith("**") && part.endsWith("**")) ||
      (part.startsWith("__") && part.endsWith("__"))
    ) {
      return (
        <span
          key={index}
          style={{ color: highlightColor }}
          className="font-extrabold"
        >
          {part.slice(2, -2)}
        </span>
      );
    }
    if (part.startsWith("{") && part.endsWith("}")) {
      return (
        <span
          key={index}
          style={{ color: highlightColor }}
          className="font-extrabold"
        >
          {part.slice(1, -1)}
        </span>
      );
    }
    return part;
  });
}

function toUnicodeBold(text: string): string {
  return text.normalize("NFD").replace(/[A-Za-z0-9]/g, (char) => {
    const code = char.charCodeAt(0);
    if (code >= 65 && code <= 90) return String.fromCodePoint(0x1d400 + code - 65);
    if (code >= 97 && code <= 122) return String.fromCodePoint(0x1d41a + code - 97);
    if (code >= 48 && code <= 57) return String.fromCodePoint(0x1d7ce + code - 48);
    return char;
  });
}

export default function CreateViralPostView({
  onTabChange,
  hideBreadcrumb,
}: {
  onTabChange?: (tab: string) => void;
  hideBreadcrumb?: boolean;
} = {}) {
  const t = useTranslations("viralPosts.create");
  const router = useRouter();
  const { currentUser } = useAuth();
  const { addPost, updatePost } = useCreatedPosts();

  // Modo edición cuando se abre una publicación existente desde Publicaciones
  const [editingPostId, setEditingPostId] = useState<string | null>(null);
  const [editingScheduledIso, setEditingScheduledIso] = useState<string | undefined>(undefined);
  const [editingCreatedAt, setEditingCreatedAt] = useState<string | undefined>(undefined);
  const [editingTargetLanguage, setEditingTargetLanguage] = useState<"es" | "pt" | "en" | undefined>(undefined);
  const [editingPostUrl, setEditingPostUrl] = useState<string | undefined>(undefined);

  // 1. Selector de 3 Vías de Entrada (Origen del Post) — inicialización determinista SSR/cliente
  const [sourceMode, setSourceMode] = useState<"viral" | "external" | "scratch">("scratch");

  // 2. Selector de 3 Formatos de Salida (Modelos de Post)
  const [format, setFormat] = useState<PostFormat>("text"); // "text" | "image" | "carousel"

  // Cuentas de LinkedIn disponibles
  const [accounts, setAccounts] = useState<ConnectedLinkedInAccount[]>([]);
  const [selectedAccountId, setSelectedAccountId] = useState<string>("");
  const [voiceDna, setVoiceDna] = useState<AuthorVoiceDna>(() => createDefaultVoiceDna());

  useEffect(() => {
    setVoiceDna(getAuthorVoiceDna(selectedAccountId || undefined));
  }, [selectedAccountId]);

  const handleVoiceDnaChange = useCallback(
    (next: AuthorVoiceDna) => {
      const saved = saveAuthorVoiceDna(selectedAccountId || undefined, next);
      setVoiceDna(saved);
    },
    [selectedAccountId]
  );

  // Datos principales del Post
  const [topic, setTopic] = useState("Social Selling B2B");
  const [tone, setTone] = useState("Autoridad B2B con llamada a la acción");
  const [contentAngle, setContentAngle] = useState<
    "auto" | "pain-cost" | "before-after" | "failure-lesson" | "halo-effect" | "real-urgency"
  >("auto");
  const [haloReference, setHaloReference] = useState("");
  const [firstComment, setFirstComment] = useState("");
  const [isGeneratingFirstComment, setIsGeneratingFirstComment] = useState(false);
  const [content, setContent] = useState("");

  const detectedExternalUrls = useMemo(() => {
    const matches = content.match(/https?:\/\/[^\s<>")]+/gi);
    return matches ? Array.from(new Set(matches)) : [];
  }, [content]);

  const detectedExternalUrl = detectedExternalUrls[0] || null;

  const handleMoveLinkToFirstComment = useCallback(() => {
    if (detectedExternalUrls.length === 0) return;
    setContent((prev) =>
      prev
        .replace(/https?:\/\/[^\s<>")]+/gi, "")
        .replace(/[ \t]{2,}/g, " ")
        .replace(/\n{3,}/g, "\n\n")
        .trim()
    );
    setFirstComment((prev) => {
      const missingUrls = detectedExternalUrls.filter((u) => !prev.includes(u));
      if (missingUrls.length === 0) return prev;
      const joined = missingUrls.join("\n");
      return prev.trim()
        ? `${prev.trim()}\n\n${joined}`
        : missingUrls.length === 1
        ? `Aquí te dejo el enlace mencionado: ${joined}`
        : `Aquí te dejo los enlaces mencionados:\n${joined}`;
    });
  }, [detectedExternalUrls]);

  const handleSuggestFirstComment = useCallback(async () => {
    if (content.trim().length < 15) return;
    setIsGeneratingFirstComment(true);
    try {
      const res = await fetch("/api/ai/first-comment", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ postContent: content, topic }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.comment) {
        setPublishFeedback({
          type: "error",
          message: data?.error || "No se pudo sugerir el primer comentario en este momento.",
        });
        setTimeout(() => setPublishFeedback(null), 5000);
        return;
      }
      setFirstComment((prev) => {
        const existingUrls = prev.match(/https?:\/\/[^\s<>")]+/gi) || [];
        const uniqueUrls = Array.from(new Set(existingUrls)).filter(
          (u) => !String(data.comment).includes(u)
        );
        return uniqueUrls.length > 0
          ? `${String(data.comment).trim()}\n\n${uniqueUrls.join("\n")}`
          : String(data.comment).trim();
      });
    } catch (err: any) {
      setPublishFeedback({
        type: "error",
        message: err?.message || "Error de red al sugerir el primer comentario.",
      });
      setTimeout(() => setPublishFeedback(null), 5000);
    } finally {
      setIsGeneratingFirstComment(false);
    }
  }, [content, topic]);
  const [externalText, setExternalText] = useState("");

  // Centinela Inbound & Auto-DM
  const [leadMagnetKeyword, setLeadMagnetKeyword] = useState("SISTEMA");
  const [autoDmEnabled, setAutoDmEnabled] = useState(false);
  const [autoLikeComment, setAutoLikeComment] = useState(true);
  const [autoDmMessage, setAutoDmMessage] = useState(
    `¡Hola {nombre}! Vi que comentaste '{palabra_clave}' en mi publicación. Aquí tienes el documento completo con el framework accionable. ¿En qué reto comercial estás enfocado este trimestre?`
  );

  // Recurso Visual: Imagen Individual (Modelo 2)
  const [previewImage, setPreviewImage] = useState<string | null>(null);
  const [imagePrompt, setImagePrompt] = useState("");

  // Recurso Visual: Carrusel Multipágina PDF (Modelo 3)
  const [carouselPdfUrl, setCarouselPdfUrl] = useState<string | null>(null);
  const [carouselPageCount, setCarouselPageCount] = useState<number>(0);
  const [carouselThumbnail, setCarouselThumbnail] = useState<string | null>(null);
  const [carouselPreviewSlide, setCarouselPreviewSlide] = useState(0);

  // Modal del Editor Visual
  const [isVisualStudioOpen, setIsVisualStudioOpen] = useState(false);

  // Referencia original si vino del Radar Viral
  const [referenceHook, setReferenceHook] = useState("");
  const [referenceContent, setReferenceContent] = useState("");
  const [referenceAuthor, setReferenceAuthor] = useState("");

  // Estados de IA, Feedback y Publicación
  const [isGeneratingAi, setIsGeneratingAi] = useState(false);
  const [isPublishing, setIsPublishing] = useState(false);
  const [showScheduleModal, setShowScheduleModal] = useState(false);
  const [scheduledDate, setScheduledDate] = useState("");
  const [scheduledTime, setScheduledTime] = useState("09:30");

  useEffect(() => {
    setScheduledDate((prev) => {
      if (prev) return prev;
      const tomorrow = new Date(Date.now() + 86400000);
      return tomorrow.toISOString().split("T")[0];
    });
  }, []);
  const [publishFeedback, setPublishFeedback] = useState<{ type: "success" | "error"; message: string } | null>(null);
  const [isExpandedPreview, setIsExpandedPreview] = useState(false);
  const [avatarImgError, setAvatarImgError] = useState(false);
  const [suggestedHashtags, setSuggestedHashtags] = useState<string[]>([
    "#SocialSelling",
    "#B2B",
    "#LinkedIn",
    "#Estrategia",
  ]);
  const [hookVariants, setHookVariants] = useState<string[]>([]);

  // Compatibilidad con estructura legacy de slides si se requiere
  const [slides, setSlides] = useState<CarouselSlide[]>([
    {
      slideNumber: 1,
      isCover: true,
      title: "La mayoría de líderes B2B cometen **el mismo error** al prospectar en LinkedIn",
      subtitle: "Hablan de su producto antes de entender el dolor del decisor.",
      content: ["InhubFlow Social Selling", `Por ${currentUser.name}`],
      footerText: `@${currentUser.name.toLowerCase().replace(/[^a-z0-9]/g, "")}`,
      coverLayout: "bottom",
      backgroundImageUrl: SAMPLE_B2B_BACKGROUNDS[0].url,
      highlightColor: "#f97316",
    },
    {
      slideNumber: 2,
      title: "El Diagnóstico",
      content: ["Paso 1: Identifica el dolor real", "Evita el pitch comercial en frío", "Genera contexto de valor"],
      footerText: "Paso 1: Diagnóstico",
    },
    {
      slideNumber: 3,
      isCta: true,
      title: "¿Quieres Implementar Este Sistema?",
      subtitle: "Recibe el documento de trabajo completo en PDF",
      content: ["Comenta SISTEMA en esta publicación", "Te envío la guía por mensaje privado."],
      footerText: "InhubFlow Social Selling",
    },
  ]);

  const [carouselTheme, setCarouselTheme] = useState(() => ({
    primaryColor: "#0099ff",
    fontFamily: "Outfit",
    authorName: currentUser.name,
    authorHandle: `@${currentUser.name.toLowerCase().replace(/[^a-z0-9]/g, "")}`,
  }));

  // Cargar cuentas conectadas de LinkedIn (y sincronizar foto/título real si falta)
  useEffect(() => {
    const syncAccounts = () => {
      const visible = getVisibleAccountsForUser(currentUser);
      setAccounts(visible);
      const active = getActiveAccountForUser(currentUser);
      if (active) {
        setSelectedAccountId(active.id);
      } else if (visible.length > 0 && !selectedAccountId) {
        setSelectedAccountId(visible[0].id);
      }
      return active;
    };
    const currentActive = syncAccounts();

    if (
      !currentActive?.profilePictureUrl ||
      currentActive.profilePictureUrl.includes("owner.png") ||
      !currentActive?.headline ||
      currentActive.headline === "Perfil LinkedIn Conectado"
    ) {
      fetch("/api/unipile/accounts")
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          if (data?.accounts && Array.isArray(data.accounts) && data.accounts.length > 0) {
            data.accounts.forEach((acc: ConnectedLinkedInAccount) => addStoredAccount(acc));
            syncAccounts();
          }
        })
        .catch(() => {});
    }

    window.addEventListener("storage", syncAccounts);
    window.addEventListener("inhubflow-account-update", syncAccounts);
    return () => {
      window.removeEventListener("storage", syncAccounts);
      window.removeEventListener("inhubflow-account-update", syncAccounts);
    };
  }, [currentUser]);

  // Carga inicial según URL, publicación en edición, plantilla de Radar o borrador previo
  useEffect(() => {
    const params = typeof window !== "undefined" ? new URLSearchParams(window.location.search) : null;
    const tab = params?.get("tab")?.toLowerCase();
    const hasExplicitTabOverride = tab === "personal" || tab === "scratch" || tab === "external";

    if (tab === "personal" || tab === "scratch") {
      setSourceMode("scratch");
    } else if (tab === "external") {
      setSourceMode("external");
    }

    const postToEdit = getPostToEditInStudio();
    if (!hasExplicitTabOverride && postToEdit) {
      setEditingPostId(postToEdit.id);
      setEditingScheduledIso(postToEdit.scheduledAt);
      setEditingCreatedAt(postToEdit.createdAt);
      setEditingTargetLanguage(postToEdit.targetLanguage);
      setEditingPostUrl(postToEdit.postUrl);
      setSourceMode(postToEdit.sourceMode || "scratch");
      setFormat(postToEdit.format || "text");
      setContent(postToEdit.content || "");
      if (postToEdit.targetAccountId) setSelectedAccountId(postToEdit.targetAccountId);
      if (postToEdit.leadMagnetKeyword) setLeadMagnetKeyword(postToEdit.leadMagnetKeyword);
      setAutoDmEnabled(Boolean(postToEdit.autoDmEnabled || postToEdit.leadMagnetKeyword));
      if (postToEdit.autoDmMessage) setAutoDmMessage(postToEdit.autoDmMessage);
      if (postToEdit.autoLikeComment !== undefined) setAutoLikeComment(postToEdit.autoLikeComment);
      if (postToEdit.coverImage || postToEdit.mediaUrl) {
        setPreviewImage(postToEdit.coverImage || postToEdit.mediaUrl || null);
      }
      if (postToEdit.imagePrompt) setImagePrompt(postToEdit.imagePrompt);
      if (postToEdit.firstComment) setFirstComment(postToEdit.firstComment);
      if (postToEdit.carouselPdfUrl) setCarouselPdfUrl(postToEdit.carouselPdfUrl);
      if (postToEdit.carouselPageCount) setCarouselPageCount(postToEdit.carouselPageCount);
      if (postToEdit.carouselThumbnail) setCarouselThumbnail(postToEdit.carouselThumbnail);
      if (Array.isArray(postToEdit.carouselSlides) && postToEdit.carouselSlides.length > 0) {
        setSlides(postToEdit.carouselSlides);
      }
      if (postToEdit.carouselTheme) setCarouselTheme(postToEdit.carouselTheme);
      if (postToEdit.scheduledAt) {
        const dt = new Date(postToEdit.scheduledAt);
        if (!Number.isNaN(dt.getTime())) {
          const yyyy = dt.getFullYear();
          const mm = String(dt.getMonth() + 1).padStart(2, "0");
          const dd = String(dt.getDate()).padStart(2, "0");
          const hh = String(dt.getHours()).padStart(2, "0");
          const min = String(dt.getMinutes()).padStart(2, "0");
          setScheduledDate(`${yyyy}-${mm}-${dd}`);
          setScheduledTime(`${hh}:${min}`);
        }
      }
      return;
    }

    const selected = getSelectedTemplateForModeling();
    if (!hasExplicitTabOverride && selected) {
      let shouldAutoModel = false;
      try {
        shouldAutoModel = sessionStorage.getItem("inhubflow_auto_model_on_enter") === "true";
        if (shouldAutoModel) sessionStorage.removeItem("inhubflow_auto_model_on_enter");
      } catch {}

      const targetTopic = selected.topic || "Social Selling B2B";
      const targetHook = selected.hook || "";
      const targetOriginal = selected.fullContent || selected.hook || "";

      setSourceMode("viral");
      // Por defecto siempre comenzar en "1. Sin Imagen" ("text"), sin importar el formato de la tarjeta elegida
      setFormat("text");
      setPreviewImage(null);
      setCarouselPdfUrl(null);
      setCarouselThumbnail(null);
      setCarouselPageCount(0);
      setTopic(targetTopic);
      setReferenceHook(targetHook);
      setReferenceContent(targetOriginal);
      setReferenceAuthor(selected.author || "");

      if (shouldAutoModel) {
        setContent(targetOriginal);
        void handleGenerateAi(undefined, {
          hook: targetHook,
          originalContent: targetOriginal,
          topic: targetTopic,
          format: "text",
        });
      } else {
        setContent(`Construir autoridad en LinkedIn requiere consistencia y un gancho probado:

${targetHook}

1. Entiende el dolor del decisor antes de proponer tu oferta.
2. Comparte frameworks accionables en cada publicación.
3. Genera conversación genuina con preguntas directas.

¿Cuál es tu mayor desafío de prospección este mes? Comenta "${leadMagnetKeyword}" para enviarte nuestro playbook.`);
      }
    } else if (!content) {
      setContent(`La mayoría de líderes B2B cometen el mismo error al prospectar en LinkedIn:

Hablan de su producto antes de entender el dolor del decisor.

Aquí tienes el framework exacto que usamos para cerrar reuniones cualificadas:

1. Identifica una señal de compra real (contrataciones, cambios de puesto).
2. Abre con un diagnóstico personalizado en lugar de un pitch en frío.
3. Entrega un activo de valor concreto (plantilla, guía o cálculo).

¿Cuál ha sido tu mayor reto de prospección este trimestre? Comenta "${leadMagnetKeyword}" y te envío el recurso completo.`);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Manejo de apertura / cierre del Editor Visual sincronizado con URL
  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      const shouldBeOpen = params.get("editor") === "open" || sessionStorage.getItem("inhubflow_visual_studio_open") === "true";
      if (shouldBeOpen) setIsVisualStudioOpen(true);
    } catch {}
  }, []);

  const handleOpenVisualStudio = () => {
    setIsVisualStudioOpen(true);
    if (typeof window !== "undefined") {
      sessionStorage.setItem("inhubflow_visual_studio_open", "true");
      const url = new URL(window.location.href);
      url.searchParams.set("editor", "open");
      window.history.replaceState(null, "", url.toString());
    }
  };

  const handleCloseVisualStudio = () => {
    setIsVisualStudioOpen(false);
    if (typeof window !== "undefined") {
      sessionStorage.removeItem("inhubflow_visual_studio_open");
      const url = new URL(window.location.href);
      url.searchParams.delete("editor");
      window.history.replaceState(null, "", url.toString());
    }
  };

  // Re-generar / Modelar con IA + RAG de la Empresa
  const handleGenerateAi = async (
    overrideText?: string,
    overrides?: {
      hook?: string;
      originalContent?: string;
      topic?: string;
      format?: PostFormat;
    }
  ) => {
    setIsGeneratingAi(true);
    setPublishFeedback(null);

    try {
      const approvedKnowledge = getStoredKnowledgeSources().filter((k) => k.status === "approved");
      const activeHook = overrides?.hook ?? referenceHook;
      const activeTopic = overrides?.topic ?? topic;
      const activeFormat = overrides?.format ?? format;
      const targetOriginal =
        overrideText ||
        overrides?.originalContent ||
        (sourceMode === "external" ? externalText : referenceContent) ||
        content;

      const res = await fetch("/api/ai/model-post", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          hook: activeHook,
          originalContent: targetOriginal,
          topic: activeTopic,
          format: activeFormat,
          leadMagnetKeyword,
          includeLeadMagnet: autoDmEnabled,
          tone,
          knowledgeSources: approvedKnowledge,
          voiceDna: voiceDna.enabled ? voiceDna : null,
          contentAngle,
          haloReference: contentAngle === "halo-effect" ? haloReference : "",
        }),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "No se pudo generar el contenido con IA.");

      const generated = data.result;
      if (generated.content) setContent(generated.content);
      if (activeFormat === "image" && generated.imagePrompt) setImagePrompt(generated.imagePrompt);
      if (Array.isArray(generated.slides) && generated.slides.length > 0) {
        setSlides(generated.slides);
      }
      if (Array.isArray(generated.suggestedHashtags) && generated.suggestedHashtags.length > 0) {
        setSuggestedHashtags(generated.suggestedHashtags);
      }

      const cleanTopic = (activeTopic || "tu sector B2B").trim();
      const baseHook = (
        generated.hook ||
        (typeof generated.content === "string" ? generated.content.split("\n")[0] : "") ||
        `Cómo escalar resultados en ${cleanTopic}`
      ).trim();

      const generatedHooks = Array.from(
        new Set([
          baseHook,
          `El mayor error que la mayoría comete en ${cleanTopic} (y cómo evitarlo):`,
          `El framework exacto en 3 pasos para dominar ${cleanTopic} sin improvisar:`,
        ])
      ).filter(Boolean);
      setHookVariants(generatedHooks);

      const isFallback = data.engine === "inhubflow-rag";
      setPublishFeedback({
        type: "success",
        message: isFallback
          ? "Se generó un borrador con plantilla local de respaldo (el motor IA remoto no respondió). Revisa y ajusta antes de publicar."
          : "¡Contenido modelado exitosamente con IA y adaptado a tu marca!",
      });
      setTimeout(() => setPublishFeedback(null), isFallback ? 7000 : 4000);
    } catch (err: any) {
      console.error("[Generate AI Error]:", err);
      setPublishFeedback({
        type: "error",
        message: err.message || "Error al conectar con el motor de IA.",
      });
    } finally {
      setIsGeneratingAi(false);
    }
  };

  // Formateadores rápidos para composición libre
  const applyBoldToSelection = () => {
    const el = document.getElementById("post-content-textarea") as HTMLTextAreaElement;
    if (!el) return;
    const start = el.selectionStart;
    const end = el.selectionEnd;
    if (start === end) return;
    const selected = content.slice(start, end);
    const converted = toUnicodeBold(selected);
    const updated = content.slice(0, start) + converted + content.slice(end);
    setContent(updated);
  };

  const insertBulletList = () => {
    const prefix = "\n• ";
    setContent((prev) => prev + prefix);
  };

  // Descarga directa del PDF del carrusel si fue generado
  const handleDownloadPdf = () => {
    if (carouselPdfUrl) {
      const a = document.createElement("a");
      a.href = carouselPdfUrl;
      a.download = `carrusel-${topic.replace(/\s+/g, "_")}.pdf`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      return;
    }
    // Fallback: exporter de slides si no se generó por Visual Studio
    void exportCarouselToPdf(slides, {
      primaryColor: carouselTheme.primaryColor,
      authorName: carouselTheme.authorName,
      authorHandle: carouselTheme.authorHandle,
      filename: `Carrusel_${topic.replace(/\s+/g, "_")}.pdf`,
    });
  };

  // Guardar post (Borrador, Programado o Publicación Inmediata en LinkedIn)
  const handleSavePost = async (status: "draft" | "scheduled" | "published", customScheduledAt?: string) => {
    setPublishFeedback(null);
    let linkedinPostId: string | undefined = undefined;
    let firstCommentFailed = false;
    const trimmedFirstComment = firstComment.trim();

    // Despacho directo a Unipile
    if (status === "published") {
      if (!selectedAccountId || accounts.length === 0) {
        setPublishFeedback({
          type: "error",
          message: "Conecta y selecciona una cuenta activa de LinkedIn antes de publicar.",
        });
        return;
      }
      setIsPublishing(true);
      try {
        let attachments: any[] | undefined = undefined;

        if (format === "carousel" && carouselPdfUrl) {
          attachments = [
            {
              content: carouselPdfUrl,
              filename: "carrusel.pdf",
              content_type: "application/pdf",
            },
          ];
        } else if (format === "image" && previewImage) {
          attachments = [
            {
              content: previewImage,
              filename: "portada.png",
              content_type: "image/png",
            },
          ];
        }

        const res = await fetch("/api/unipile/posts/publish", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            account_id: selectedAccountId,
            text: content,
            attachments,
            firstComment: trimmedFirstComment || undefined,
          }),
        });

        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Error al publicar en LinkedIn a través del motor InhubFlow.");
        linkedinPostId = data.postId;
        if (trimmedFirstComment && data.firstCommentPublished === false) {
          firstCommentFailed = true;
        }
      } catch (err: any) {
        console.error("[Publish Post Error]:", err);
        setPublishFeedback({
          type: "error",
          message: err.message || "No se pudo emitir el post en LinkedIn. Revisa el estado de la cuenta.",
        });
        setIsPublishing(false);
        return;
      } finally {
        setIsPublishing(false);
      }
    }

    const resolvedScheduledAt =
      status === "scheduled"
        ? customScheduledAt || editingScheduledIso || new Date(Date.now() + 86400000).toISOString()
        : editingPostId
        ? editingScheduledIso
        : undefined;

    const postPayload: CreatedPost = {
      id: editingPostId || `post-${Date.now()}`,
      title: content.split("\n")[0].substring(0, 70) || `Publicación sobre ${topic}`,
      format,
      content,
      sourceMode,
      imagePrompt: format === "image" ? imagePrompt : undefined,
      mediaUrl: previewImage || undefined,
      coverImage: previewImage || carouselThumbnail || undefined,
      carouselPdfUrl: format === "carousel" ? (carouselPdfUrl || undefined) : undefined,
      carouselPageCount: format === "carousel" ? (carouselPageCount || 4) : undefined,
      carouselThumbnail: format === "carousel" ? (carouselThumbnail || undefined) : undefined,
      carouselSlides: format === "carousel" ? slides : undefined,
      carouselTheme: format === "carousel" ? carouselTheme : undefined,
      leadMagnetKeyword: autoDmEnabled ? leadMagnetKeyword : undefined,
      autoDmEnabled,
      autoDmMessage: autoDmEnabled ? autoDmMessage : undefined,
      autoLikeComment: autoDmEnabled ? autoLikeComment : undefined,
      firstComment: trimmedFirstComment || undefined,
      status,
      targetAccountId: selectedAccountId,
      targetLanguage: editingPostId ? editingTargetLanguage : undefined,
      linkedinPostId,
      postUrl: editingPostId ? editingPostUrl : undefined,
      scheduledAt: resolvedScheduledAt,
      publishedAt: status === "published" ? new Date().toISOString() : undefined,
      createdAt: editingPostId && editingCreatedAt ? editingCreatedAt : new Date().toISOString(),
      metrics:
        status === "published" ? { likes: 0, comments: 0, impressions: 0, leadsCaptured: 0 } : undefined,
    };

    if (editingPostId) {
      updatePost(editingPostId, postPayload);
    } else {
      addPost(postPayload);
    }
    if (autoDmEnabled) {
      upsertLevel1MonitorFromPost(postPayload);
    }
    setPostToEditInStudio(null);
    setEditingPostId(null);
    setEditingScheduledIso(undefined);
    setEditingCreatedAt(undefined);
    setEditingTargetLanguage(undefined);
    setEditingPostUrl(undefined);
    setSelectedTemplateForModeling(null);

    if (firstCommentFailed) {
      setPublishFeedback({
        type: "error",
        message:
          "El post se publicó en LinkedIn, pero no se pudo publicar el primer comentario automático. Puedes agregarlo manualmente en LinkedIn.",
      });
      return;
    }

    if (onTabChange) {
      onTabChange("list");
    } else {
      router.push("/viral-posts?tab=list");
    }
  };

  const activeAccObj = accounts.find((a) => a.id === selectedAccountId);
  const previewDisplayName = activeAccObj?.name || currentUser.name;
  const previewHeadline =
    activeAccObj?.headline && activeAccObj.headline !== "Perfil LinkedIn Conectado"
      ? activeAccObj.headline
      : activeAccObj?.headline || "Líder B2B · Fundador & Estratega de Crecimiento";
  const previewAvatarUrl =
    activeAccObj?.profilePictureUrl && !activeAccObj.profilePictureUrl.includes("owner.png")
      ? activeAccObj.profilePictureUrl
      : currentUser.avatarUrl && !currentUser.avatarUrl.includes("owner.png")
      ? currentUser.avatarUrl
      : null;

  useEffect(() => {
    setAvatarImgError(false);
  }, [previewAvatarUrl, selectedAccountId]);
  const charCount = content.length;
  const estimatedReadingTimeMin = Math.max(1, Math.ceil(content.split(/\s+/).length / 200));

  return (
    <div className="w-full space-y-6">
      {!hideBreadcrumb && <PageBreadcrumb pageTitle="Creador de Publicaciones LinkedIn" />}

      {/* Banner informativo cuando se edita una publicación existente */}
      {editingPostId && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-blue-200 bg-blue-50 px-4 py-2.5 text-xs text-blue-800 dark:border-blue-900/50 dark:bg-blue-950/30 dark:text-blue-200">
          <span>
            <strong>Editando publicación:</strong> puedes modificar el texto, agregar una imagen o carrusel PDF, activar palabra clave y guardar los cambios.
            {editingScheduledIso && (
              <span className="ml-1.5 font-semibold">
                (Programada: {new Date(editingScheduledIso).toLocaleDateString()} {new Date(editingScheduledIso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })})
              </span>
            )}
          </span>
          <button
            type="button"
            onClick={() => {
              setPostToEditInStudio(null);
              setEditingPostId(null);
              setEditingScheduledIso(undefined);
              setEditingCreatedAt(undefined);
              setEditingTargetLanguage(undefined);
              setEditingPostUrl(undefined);
            }}
            className="rounded-lg border border-blue-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-blue-700 hover:bg-blue-100 dark:border-blue-800 dark:bg-slate-900 dark:text-blue-300 transition cursor-pointer"
          >
            Salir de edición
          </button>
        </div>
      )}

      {/* Alerta de Feedback */}
      {publishFeedback && (
        <div
          className={`p-3.5 rounded-xl text-xs font-semibold border shadow-xs transition-all ${
            publishFeedback.type === "success"
              ? "bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/40 dark:border-emerald-900/50 dark:text-emerald-300"
              : "bg-red-50 text-red-800 border-red-200 dark:bg-red-950/40 dark:border-red-900/50 dark:text-red-300"
          }`}
        >
          {publishFeedback.message}
        </div>
      )}

      {/* 1. Selector Superior de las 3 Vías de Entrada (Origen del Post) */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 p-3 bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-xs">
        <div className="flex items-center gap-2">
          <span className="text-xs font-bold uppercase tracking-wider text-slate-400 pl-1">Origen:</span>
          <div className="flex p-1 bg-slate-100 dark:bg-slate-800/80 rounded-xl border border-slate-200 dark:border-slate-700/60">
            <button
              type="button"
              onClick={() => setSourceMode("viral")}
              className={`flex items-center gap-1.5 py-1.5 px-3 rounded-lg text-xs font-semibold transition-all ${
                sourceMode === "viral"
                  ? "bg-white dark:bg-slate-900 text-[#0099ff] shadow-xs font-bold"
                  : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
              }`}
            >
              <Flame className="size-3.5" />
              <span>Desde Post Viral</span>
            </button>

            <button
              type="button"
              onClick={() => setSourceMode("external")}
              className={`flex items-center gap-1.5 py-1.5 px-3 rounded-lg text-xs font-semibold transition-all ${
                sourceMode === "external"
                  ? "bg-white dark:bg-slate-900 text-[#0099ff] shadow-xs font-bold"
                  : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
              }`}
            >
              <Copy className="size-3.5" />
              <span>Pegar Texto</span>
            </button>

            <button
              type="button"
              onClick={() => setSourceMode("scratch")}
              className={`flex items-center gap-1.5 py-1.5 px-3 rounded-lg text-xs font-semibold transition-all ${
                sourceMode === "scratch"
                  ? "bg-white dark:bg-slate-900 text-[#0099ff] shadow-xs font-bold"
                  : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
              }`}
            >
              <PenTool className="size-3.5" />
              <span>Escribir Libre</span>
            </button>
          </div>
        </div>

        {/* Cuenta LinkedIn Conectada */}
        <div className="flex items-center gap-2 w-full sm:w-auto justify-end">
          <span className="text-xs font-medium text-slate-500">Publicar como:</span>
          <select
            value={selectedAccountId}
            onChange={(e) => setSelectedAccountId(e.target.value)}
            className="rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-800 dark:text-white focus:outline-hidden focus:border-[#0099ff]"
          >
            {accounts.map((acc) => (
              <option key={acc.id} value={acc.id}>
                {acc.name} ({acc.status === "OK" ? "Conectada" : "Desconectada"})
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Banner Informativo / Asistente según la Vía de Entrada Seleccionada */}
      {sourceMode === "viral" && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-xl bg-blue-50/70 border border-blue-200 dark:bg-blue-950/30 dark:border-blue-900/60">
          <div className="space-y-0.5">
            <span className="text-[11px] uppercase font-bold tracking-wider text-[#0099ff]">
              🔥 Modo Inspiración Viral
            </span>
            <p className="text-xs font-semibold text-slate-800 dark:text-white">
              {referenceAuthor ? (
                <>Inspirado en publicación viral de <strong>{referenceAuthor}</strong>: &quot;{referenceHook.slice(0, 75)}...&quot;</>
              ) : (
                <>Usa un post del radar para modelar su estructura ganadora con IA.</>
              )}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {referenceAuthor ? (
              <button
                type="button"
                onClick={() => handleGenerateAi()}
                disabled={isGeneratingAi}
                className="rounded-lg bg-[#0099ff] px-3.5 py-2 text-xs font-bold text-white hover:bg-[#0082db] transition flex items-center gap-2 shadow-xs disabled:opacity-50"
              >
                {isGeneratingAi ? (
                  <>
                    <RefreshCw className="size-3.5 animate-spin" />
                    <span>Reescribiendo...</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="size-3.5" />
                    <span>Re-modelar con IA</span>
                  </>
                )}
              </button>
            ) : (
              <button
                type="button"
                onClick={() => onTabChange?.("radar")}
                className="rounded-lg bg-[#0099ff] px-3.5 py-2 text-xs font-bold text-white hover:bg-[#0082db] transition flex items-center gap-1.5 shadow-xs"
              >
                <Flame className="size-3.5" />
                <span>Explorar Radar Viral</span>
              </button>
            )}
          </div>
        </div>
      )}

      {sourceMode === "external" && (
        <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/40 border border-slate-200 dark:border-slate-700/60 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-800 dark:text-white flex items-center gap-2">
              <Copy className="size-3.5 text-[#0099ff]" />
              Pega aquí el texto de otro post o artículo:
            </span>
            <button
              type="button"
              onClick={async () => {
                try {
                  const text = await navigator.clipboard.readText();
                  if (text) {
                    setExternalText(text);
                  } else {
                    setPublishFeedback({ type: "error", message: "El portapapeles está vacío." });
                    setTimeout(() => setPublishFeedback(null), 3000);
                  }
                } catch {
                  setPublishFeedback({
                    type: "error",
                    message: "No se pudo leer el portapapeles. Pega el texto manualmente con Ctrl+V.",
                  });
                  setTimeout(() => setPublishFeedback(null), 4000);
                }
              }}
              className="text-[11px] font-semibold text-[#0099ff] hover:underline"
            >
              Pegar del portapapeles
            </button>
          </div>
          <textarea
            rows={3}
            value={externalText}
            onChange={(e) => setExternalText(e.target.value)}
            placeholder="Pega el contenido ajeno para reestructurarlo con tu propia voz de marca..."
            className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-2.5 text-xs text-slate-800 dark:text-white focus:outline-hidden focus:border-[#0099ff]"
          />
          <div className="flex items-center gap-2 justify-end">
            <button
              type="button"
              disabled={!externalText.trim() || isGeneratingAi}
              onClick={() => handleGenerateAi(externalText)}
              className="px-3.5 py-1.5 rounded-lg bg-[#0099ff] text-white text-xs font-bold hover:bg-[#0082db] disabled:opacity-50 transition flex items-center gap-1.5"
            >
              {isGeneratingAi ? <RefreshCw className="size-3 animate-spin" /> : <Sparkles className="size-3" />}
              <span>Reestructurar con IA</span>
            </button>
          </div>
        </div>
      )}

      <AuthorVoiceDnaPanel
        accountId={activeAccObj?.id}
        accountIdentifier={(activeAccObj as any)?.publicIdentifier || "me"}
        authorName={activeAccObj?.name || currentUser.name}
        value={voiceDna}
        onChange={handleVoiceDnaChange}
      />

      <div className="grid grid-cols-12 gap-6">
        {/* Panel Izquierdo: Configuración del Formato y Redacción */}
        <div className="col-span-12 xl:col-span-7 space-y-5">
          <ComponentCard title="Editor y Formato de Publicación">
            <div className="space-y-5">
              {/* 2. Selector de los 3 Modelos de Post */}
              <div>
                <label className="mb-2 block text-[11px] font-bold uppercase tracking-wider text-slate-400">
                  Modelo de Publicación en LinkedIn:
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <button
                    type="button"
                    onClick={() => setFormat("text")}
                    className={`rounded-xl p-3.5 text-left border-2 transition-all ${
                      format === "text"
                        ? "border-[#0099ff] bg-blue-50/40 dark:bg-blue-950/20 shadow-xs"
                        : "border-slate-200 dark:border-slate-800 hover:border-slate-300 bg-white dark:bg-slate-900"
                    }`}
                  >
                    <div className="flex items-center gap-2 mb-1">
                      <FileText className={`size-4 ${format === "text" ? "text-[#0099ff]" : "text-slate-400"}`} />
                      <span className="font-bold text-xs text-slate-800 dark:text-white">1. Sin Imagen</span>
                    </div>
                    <p className="text-[11px] text-slate-500 leading-tight">Solo texto persuasivo y de lectura rápida</p>
                  </button>

                  <button
                    type="button"
                    onClick={() => setFormat("image")}
                    className={`rounded-xl p-3.5 text-left border-2 transition-all ${
                      format === "image"
                        ? "border-[#0099ff] bg-blue-50/40 dark:bg-blue-950/20 shadow-xs"
                        : "border-slate-200 dark:border-slate-800 hover:border-slate-300 bg-white dark:bg-slate-900"
                    }`}
                  >
                    <div className="flex items-center gap-2 mb-1">
                      <ImageIcon className={`size-4 ${format === "image" ? "text-[#0099ff]" : "text-slate-400"}`} />
                      <span className="font-bold text-xs text-slate-800 dark:text-white">2. Con Imagen</span>
                    </div>
                    <p className="text-[11px] text-slate-500 leading-tight">Portada editorial o infografía (4:5 / 1:1)</p>
                  </button>

                  <button
                    type="button"
                    onClick={() => setFormat("carousel")}
                    className={`rounded-xl p-3.5 text-left border-2 transition-all ${
                      format === "carousel"
                        ? "border-[#0099ff] bg-blue-50/40 dark:bg-blue-950/20 shadow-xs"
                        : "border-slate-200 dark:border-slate-800 hover:border-slate-300 bg-white dark:bg-slate-900"
                    }`}
                  >
                    <div className="flex items-center gap-2 mb-1">
                      <Layers className={`size-4 ${format === "carousel" ? "text-[#0099ff]" : "text-slate-400"}`} />
                      <span className="font-bold text-xs text-slate-800 dark:text-white">3. Carrusel (PDF)</span>
                    </div>
                    <p className="text-[11px] text-slate-500 leading-tight">Documento multipágina deslizable en PDF</p>
                  </button>
                </div>
              </div>

              {/* Parámetros Temáticos y Tono */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <div>
                  <label className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-slate-400">
                    Tema / Nicho B2B:
                  </label>
                  <input
                    type="text"
                    value={topic}
                    onChange={(e) => setTopic(e.target.value)}
                    placeholder="Ej: Social Selling, Liderazgo B2B..."
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-800 dark:text-white focus:outline-hidden focus:border-[#0099ff]"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-slate-400">
                    Tono de Autoridad:
                  </label>
                  <select
                    value={tone}
                    onChange={(e) => setTone(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-800 dark:text-white focus:outline-hidden focus:border-[#0099ff]"
                  >
                    <option value="Autoridad B2B con llamada a la acción">Autoridad B2B con llamada a la acción</option>
                    <option value="Historia personal de aprendizaje">Historia personal de aprendizaje</option>
                    <option value="Opinión contraria / Pensamiento crítico">Opinión contraria / Pensamiento crítico</option>
                    <option value="Paso a paso técnico y accionable">Paso a paso técnico y accionable</option>
                  </select>
                </div>
              </div>

              {/* Área de Redacción del Post */}
              <div>
                <div className="flex items-center justify-between mb-2">
                  <label className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                    Copia del Post (Texto LinkedIn):
                  </label>
                  <div className="flex items-center gap-3 text-[11px] text-slate-500">
                    <span>{charCount} caracteres</span>
                    <span>·</span>
                    <span className="flex items-center gap-1">
                      <Clock className="size-3" />
                      {estimatedReadingTimeMin} min de lectura
                    </span>
                  </div>
                </div>

                {/* Barra de Formateo Rápido */}
                <div className="flex items-center gap-2 mb-2 p-1.5 bg-slate-50 dark:bg-slate-800/50 rounded-lg border border-slate-200 dark:border-slate-700/60">
                  <button
                    type="button"
                    onClick={applyBoldToSelection}
                    className="px-2 py-1 rounded-md text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 flex items-center gap-1"
                    title="Convertir texto seleccionado a negrita Unicode de LinkedIn"
                  >
                    <Type className="size-3.5" />
                    <span>Negrita</span>
                  </button>
                  <button
                    type="button"
                    onClick={insertBulletList}
                    className="px-2 py-1 rounded-md text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 flex items-center gap-1"
                    title="Insertar viñeta limpia"
                  >
                    <ListOrdered className="size-3.5" />
                    <span>Viñeta</span>
                  </button>
                  <div className="h-3 w-px bg-slate-300 dark:bg-slate-700 mx-1" />
                  <span className="text-[10px] text-slate-400">
                    Tip: Los primeros 140 caracteres definen el gancho antes de &quot;...ver más&quot;
                  </span>
                </div>

                {isGeneratingAi && (
                  <div className="mb-2 flex items-center gap-2 rounded-lg border border-[#0099ff]/30 bg-blue-50/70 dark:bg-blue-950/30 px-3 py-2 text-xs font-semibold text-[#0099ff]">
                    <RefreshCw className="size-3.5 animate-spin shrink-0" />
                    <span>Modelando tu publicación con IA y adaptándola a tu propuesta de valor...</span>
                  </div>
                )}

                <textarea
                  id="post-content-textarea"
                  rows={9}
                  value={content}
                  disabled={isGeneratingAi}
                  onChange={(e) => setContent(e.target.value)}
                  placeholder="Escribe o afina el texto de tu publicación..."
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-3.5 text-xs text-slate-900 dark:text-white leading-relaxed focus:outline-hidden focus:border-[#0099ff] font-sans disabled:opacity-60"
                />

                {/* Indicador de corte "...ver más", Variantes de Gancho IA y Hashtags Sugeridos */}
                {(() => {
                  const firstLineLength = (content.split("\n")[0] || "").length;
                  const isOptimalHook = firstLineLength > 0 && firstLineLength <= 140;
                  return (
                    <div className="mt-2.5 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                        <span
                          className={`font-semibold ${
                            firstLineLength === 0
                              ? "text-slate-400"
                              : isOptimalHook
                              ? "text-emerald-600 dark:text-emerald-400"
                              : "text-amber-600 dark:text-amber-400"
                          }`}
                        >
                          Gancho visible antes de &quot;...ver más&quot;: {firstLineLength} / 140 caracteres ·{" "}
                          {firstLineLength === 0 ? "Vacío" : isOptimalHook ? "Óptimo" : "Extenso"}
                        </span>
                      </div>

                      {hookVariants.length > 0 && (
                        <div className="p-2.5 rounded-lg bg-blue-50/50 dark:bg-blue-950/20 border border-blue-200/70 dark:border-blue-900/50 space-y-1.5">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-[#0099ff] block">
                            Variantes de Gancho IA (1 clic para reemplazar la primera línea):
                          </span>
                          <div className="flex flex-col gap-1.5">
                            {hookVariants.map((variant, idx) => {
                              const angleLabels = ["Directo", "Contrarian", "Framework"];
                              return (
                                <button
                                  key={idx}
                                  type="button"
                                  onClick={() => {
                                    const lines = content.split("\n");
                                    lines[0] = variant;
                                    setContent(lines.join("\n"));
                                  }}
                                  className="text-left px-2.5 py-1.5 rounded-md bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 hover:border-[#0099ff] text-[11px] text-slate-700 dark:text-slate-200 transition flex items-center gap-2"
                                >
                                  <span className="shrink-0 px-1.5 py-0.5 rounded bg-[#0099ff]/10 text-[#0099ff] font-bold text-[10px]">
                                    {angleLabels[idx] || `Opción ${idx + 1}`}
                                  </span>
                                  <span className="truncate">{variant}</span>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {suggestedHashtags.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mr-1">
                            Hashtags sugeridos:
                          </span>
                          {suggestedHashtags.map((tag) => {
                            const normalizedTag = tag.startsWith("#") ? tag : `#${tag}`;
                            const alreadyAdded = content.toLowerCase().includes(normalizedTag.toLowerCase());
                            return (
                              <button
                                key={normalizedTag}
                                type="button"
                                onClick={() => {
                                  if (alreadyAdded) return;
                                  setContent((prev) => `${prev.trimEnd()}\n\n${normalizedTag}`);
                                }}
                                disabled={alreadyAdded}
                                className={`px-2 py-0.5 rounded-full text-[11px] font-semibold border transition ${
                                  alreadyAdded
                                    ? "border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300"
                                    : "border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:border-[#0099ff] hover:text-[#0099ff]"
                                }`}
                              >
                                {alreadyAdded ? `✓ ${normalizedTag}` : `+ ${normalizedTag}`}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  );
                })()}
              </div>

              {/* 2b. Ángulo Anti-Fatiga + Efecto Halo */}
              <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/30 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-800 dark:text-white">
                    Ángulo Anti-Fatiga (para no repetir el mismo pitch)
                  </span>
                  <span className="text-[10px] font-semibold text-slate-500 dark:text-slate-400">
                    Variación de Copy
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {[
                    { id: "auto", label: "SLAY Estándar" },
                    { id: "pain-cost", label: "Costo de no actuar" },
                    { id: "before-after", label: "Antes vs. Después" },
                    { id: "failure-lesson", label: "Error real" },
                    { id: "halo-effect", label: "Efecto Halo (Referente)" },
                    { id: "real-urgency", label: "Urgencia real" },
                  ].map((ang) => (
                    <button
                      key={ang.id}
                      type="button"
                      onClick={() => setContentAngle(ang.id as typeof contentAngle)}
                      className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border transition ${
                        contentAngle === ang.id
                          ? "border-[#0099ff] bg-[#0099ff] text-white"
                          : "border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:border-[#0099ff]"
                      }`}
                    >
                      {ang.label}
                    </button>
                  ))}
                </div>
                {contentAngle === "halo-effect" && (
                  <input
                    type="text"
                    value={haloReference}
                    onChange={(e) => setHaloReference(e.target.value)}
                    placeholder="Nombre del referente o marca a analizar (ej: Clay, HubSpot, Justin Welsh...)"
                    className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs text-slate-800 dark:text-white focus:border-[#0099ff] focus:outline-none"
                  />
                )}
              </div>

              {/* 2c. Primer Comentario Automático (Boost de Alcance) */}
              <div className="p-3.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-800/30 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="text-xs font-bold text-slate-800 dark:text-white">
                    Primer comentario automático (Boost de alcance)
                  </label>
                  <button
                    type="button"
                    onClick={() => void handleSuggestFirstComment()}
                    disabled={isGeneratingFirstComment || content.trim().length < 15}
                    className="inline-flex items-center gap-1 rounded-lg bg-[#0099ff]/10 px-2.5 py-1 text-[11px] font-bold text-[#0077cc] hover:bg-[#0099ff]/20 disabled:opacity-50 transition dark:text-blue-300"
                    title="Genera un comentario estratégico para abrir conversación y aumentar el alcance"
                  >
                    {isGeneratingFirstComment ? (
                      <RefreshCw className="size-3 animate-spin" />
                    ) : (
                      <Sparkles className="size-3" />
                    )}
                    <span>{isGeneratingFirstComment ? "Pensando..." : "Sugerir con IA"}</span>
                  </button>
                </div>

                {detectedExternalUrl && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-800 dark:border-amber-800/70 dark:bg-amber-950/30 dark:text-amber-300">
                    <span className="truncate max-w-[260px]">
                      Enlace detectado en el post (puede bajar el alcance).
                    </span>
                    <button
                      type="button"
                      onClick={handleMoveLinkToFirstComment}
                      className="shrink-0 rounded-md bg-amber-600 px-2 py-0.5 text-[10px] font-bold text-white hover:bg-amber-700 transition"
                    >
                      Mover enlace al 1.er comentario
                    </button>
                  </div>
                )}

                <textarea
                  rows={2}
                  value={firstComment}
                  onChange={(e) => setFirstComment(e.target.value)}
                  placeholder="Se publicará automáticamente debajo de tu post al emitirse (ej: una anécdota extra, recurso, enlace o pregunta para abrir conversación)..."
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs text-slate-800 dark:text-white focus:border-[#0099ff] focus:outline-none"
                />
              </div>

              {/* 3. Contenedor de Recurso Visual (Solo para Modelo 2: Con Imagen o Modelo 3: Carrusel) */}
              {format === "image" && (
                <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-800/30 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-800 dark:text-white flex items-center gap-2">
                      <ImageIcon className="size-4 text-[#0099ff]" />
                      Recurso Visual para Portada (Modelo con Imagen)
                    </span>
                    {previewImage && (
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 font-semibold">
                        Portada Lista
                      </span>
                    )}
                  </div>

                  {previewImage ? (
                    <div className="flex items-center justify-between p-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                      <div className="flex items-center gap-3">
                        <img src={previewImage} alt="Portada" className="h-14 w-12 object-cover rounded-md border" />
                        <div>
                          <p className="text-xs font-bold text-slate-800 dark:text-white">Portada de LinkedIn Diseñada</p>
                          <p className="text-[11px] text-slate-500">Formato vertical 4:5 optimizado para feed</p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={handleOpenVisualStudio}
                          className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-bold hover:bg-slate-50 dark:hover:bg-slate-800"
                        >
                          Ajustar en Editor
                        </button>
                        <button
                          type="button"
                          onClick={() => setPreviewImage(null)}
                          className="p-1.5 text-slate-400 hover:text-red-500 transition"
                          title="Quitar imagen"
                        >
                          <Trash2 className="size-4" />
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-col sm:flex-row items-center gap-2.5">
                      <button
                        type="button"
                        onClick={handleOpenVisualStudio}
                        className="w-full sm:w-auto px-4 py-2.5 rounded-xl bg-[#0099ff] hover:bg-[#0082db] text-white text-xs font-bold transition flex items-center justify-center gap-2 shadow-xs"
                      >
                        <Sparkles className="size-3.5" />
                        <span>Diseñar Portada en Editor Visual</span>
                      </button>
                      <label className="w-full sm:w-auto px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 text-xs font-semibold hover:bg-slate-50 transition flex items-center justify-center gap-1.5 cursor-pointer">
                        <Upload className="size-3.5" />
                        <span>Subir Imagen Propia</span>
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp"
                          className="hidden"
                          onChange={(e) => {
                            const file = e.target.files?.[0];
                            if (file) {
                              const reader = new FileReader();
                              reader.onload = () => setPreviewImage(reader.result as string);
                              reader.readAsDataURL(file);
                            }
                          }}
                        />
                      </label>
                    </div>
                  )}
                </div>
              )}

              {format === "carousel" && (
                <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-blue-50/30 dark:bg-blue-950/20 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-800 dark:text-white flex items-center gap-2">
                      <Layers className="size-4 text-[#0099ff]" />
                      Documento Carrusel Multipágina en PDF
                    </span>
                    {carouselPdfUrl && (
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-blue-100 dark:bg-blue-900 text-blue-800 dark:text-blue-200 font-semibold">
                        PDF Compilado ({carouselPageCount || 4} diapositivas)
                      </span>
                    )}
                  </div>

                  {carouselPdfUrl ? (
                    <div className="flex items-center justify-between p-3 rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                      <div className="flex items-center gap-3">
                        {carouselThumbnail ? (
                          <img src={carouselThumbnail} alt="Portada Carrusel" className="h-14 w-12 object-cover rounded-md border" />
                        ) : (
                          <div className="h-14 w-12 rounded-md bg-blue-100 text-blue-600 flex items-center justify-center font-bold text-xs">
                            PDF
                          </div>
                        )}
                        <div>
                          <p className="text-xs font-bold text-slate-800 dark:text-white">Carrusel PDF de LinkedIn Listo</p>
                          <p className="text-[11px] text-slate-500">{carouselPageCount || 4} diapositivas vectoriales preparadas para deslizar</p>
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={handleOpenVisualStudio}
                          className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-bold hover:bg-slate-50 dark:hover:bg-slate-800"
                        >
                          Editar Carrusel
                        </button>
                        <button
                          type="button"
                          onClick={handleDownloadPdf}
                          className="px-2.5 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 text-xs font-semibold flex items-center gap-1"
                          title="Descargar archivo PDF"
                        >
                          <Download className="size-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setCarouselPdfUrl(null);
                            setCarouselThumbnail(null);
                            setCarouselPageCount(0);
                          }}
                          className="p-1.5 text-slate-400 hover:text-red-500 transition"
                          title="Quitar carrusel"
                        >
                          <Trash2 className="size-4" />
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-col sm:flex-row items-center gap-2.5">
                      <button
                        type="button"
                        onClick={handleOpenVisualStudio}
                        className="w-full sm:w-auto px-4 py-2.5 rounded-xl bg-[#0099ff] hover:bg-[#0082db] text-white text-xs font-bold transition flex items-center justify-center gap-2 shadow-xs"
                      >
                        <Layers className="size-3.5" />
                        <span>Diseñar Carrusel en Editor Visual</span>
                      </button>
                      <label className="w-full sm:w-auto px-3.5 py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 text-xs font-semibold hover:bg-slate-50 transition flex items-center justify-center gap-1.5 cursor-pointer">
                        <Upload className="size-3.5" />
                        <span>Subir PDF Existente</span>
                        <input
                          type="file"
                          accept="application/pdf"
                          className="hidden"
                          onChange={(e) => {
                            const file = e.target.files?.[0];
                            if (file) {
                              const reader = new FileReader();
                              reader.onload = () => {
                                setCarouselPdfUrl(reader.result as string);
                                setCarouselPageCount(5);
                              };
                              reader.readAsDataURL(file);
                            }
                          }}
                        />
                      </label>
                    </div>
                  )}
                </div>
              )}

              {/* 4. Centinela Inbound & Despacho Auto-DM */}
              <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3">
                <div className="flex items-center justify-between">
                  <div className="space-y-0.5">
                    <span className="text-xs font-bold text-slate-800 dark:text-white flex items-center gap-2">
                      <Bot className="size-4 text-[#0099ff]" />
                      Centinela Inbound & Despacho Auto-DM
                    </span>
                    <p className="text-[11px] text-slate-500">
                      Monitorea comentarios con la palabra clave y despacha tu recurso por DM.
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={autoDmEnabled}
                    onChange={(e) => setAutoDmEnabled(e.target.checked)}
                    className="size-4 accent-[#0099ff] rounded cursor-pointer"
                  />
                </div>

                {autoDmEnabled && (
                  <div className="space-y-3 pt-2">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <label className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-slate-400">
                          Palabra Clave:
                        </label>
                        <input
                          type="text"
                          value={leadMagnetKeyword}
                          onChange={(e) => setLeadMagnetKeyword(e.target.value.toUpperCase())}
                          placeholder="Ej: SISTEMA, GUIA..."
                          className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs font-bold text-[#0099ff] focus:outline-hidden"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="mb-1 block text-[10px] font-bold uppercase tracking-wider text-slate-400">
                          Mensaje Automatizado por DM:
                        </label>
                        <input
                          type="text"
                          value={autoDmMessage}
                          onChange={(e) => setAutoDmMessage(e.target.value)}
                          className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs text-slate-800 dark:text-white focus:outline-hidden"
                        />
                      </div>
                    </div>
                    <label className="inline-flex items-center gap-2 text-[11px] font-medium text-slate-600 dark:text-slate-300 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={autoLikeComment}
                        onChange={(e) => setAutoLikeComment(e.target.checked)}
                        className="size-3.5 accent-[#0099ff] rounded cursor-pointer"
                      />
                      <span>Dar &quot;Me gusta&quot; automáticamente a los comentarios que activen la palabra clave</span>
                    </label>
                  </div>
                )}
              </div>

              {/* Botones de Acción */}
              <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => handleSavePost("draft")}
                  className="w-full sm:w-auto px-4 py-2.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition cursor-pointer"
                >
                  Guardar Borrador
                </button>

                <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto justify-end">
                  {editingPostId && editingScheduledIso && (
                    <button
                      type="button"
                      onClick={() => handleSavePost("scheduled", editingScheduledIso)}
                      className="flex-1 sm:flex-initial px-4 py-2.5 rounded-lg border border-emerald-500 bg-emerald-50 text-emerald-700 hover:bg-emerald-100 dark:bg-emerald-950/40 dark:text-emerald-300 text-xs font-semibold transition flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <span>Guardar Cambios</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => setShowScheduleModal(true)}
                    className="flex-1 sm:flex-initial px-4 py-2.5 rounded-lg border border-[#0099ff] text-[#0099ff] text-xs font-semibold hover:bg-blue-50 dark:hover:bg-blue-950/30 transition flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Calendar className="size-3.5" />
                    <span>{editingPostId && editingScheduledIso ? "Reprogramar" : "Programar"}</span>
                  </button>

                  <button
                    type="button"
                    disabled={isPublishing || !content.trim() || accounts.length === 0}
                    title={accounts.length === 0 ? "Conecta una cuenta de LinkedIn para publicar" : undefined}
                    onClick={() => handleSavePost("published")}
                    className="flex-1 sm:flex-initial px-5 py-2.5 rounded-lg bg-brand-500 hover:bg-brand-600 text-white text-xs font-semibold transition flex items-center justify-center gap-2 shadow-sm disabled:opacity-50 cursor-pointer"
                  >
                    {isPublishing ? (
                      <>
                        <RefreshCw className="size-3.5 animate-spin" />
                        <span>Publicando...</span>
                      </>
                    ) : (
                      <>
                        <Send className="size-3.5" />
                        <span>Publicar Ahora</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>
          </ComponentCard>
        </div>

        {/* Panel Derecho: Previsualizador Realista de LinkedIn (Live Feed Preview) */}
        <div className="col-span-12 xl:col-span-5 space-y-4">
          <div className="sticky top-6">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-bold text-slate-400 uppercase tracking-wider">
                Previsualización en LinkedIn
              </span>
              <span className="text-[10px] font-semibold text-slate-400 flex items-center gap-1">
                <Eye className="size-3" />
                Feed Desktop & Móvil
              </span>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-sm overflow-hidden text-slate-900 dark:text-white">
              {/* Header de Autor */}
              <div className="p-3.5 flex items-start justify-between border-b border-slate-100 dark:border-slate-800">
                <div className="flex items-center gap-2.5">
                  {previewAvatarUrl && !avatarImgError ? (
                    <img
                      src={previewAvatarUrl}
                      alt={previewDisplayName}
                      className="size-10 rounded-full object-cover border border-slate-200 dark:border-slate-700 shrink-0"
                      referrerPolicy="no-referrer"
                      onError={() => setAvatarImgError(true)}
                    />
                  ) : (
                    <div className="size-10 rounded-full bg-gradient-to-tr from-[#0099ff] via-indigo-500 to-fuchsia-500 text-white flex items-center justify-center font-extrabold text-sm shadow-xs shrink-0">
                      {previewDisplayName.charAt(0).toUpperCase()}
                    </div>
                  )}
                  <div>
                    <h4 className="text-xs font-bold leading-tight">{previewDisplayName}</h4>
                    <p className="text-[10px] text-slate-500 leading-tight line-clamp-1">
                      {previewHeadline}
                    </p>
                    <span className="text-[9px] text-slate-400 flex items-center gap-1 mt-0.5">
                      Ahora · 🌐
                    </span>
                  </div>
                </div>
                <span className="text-xs font-bold text-[#0077b5]">in</span>
              </div>

              {/* Texto del Post con Gancho y Plegado */}
              <div className="p-3.5 text-xs leading-relaxed whitespace-pre-wrap font-sans">
                {isExpandedPreview ? (
                  content
                ) : (
                  <>
                    {content.slice(0, 160)}
                    {content.length > 160 && (
                      <button
                        type="button"
                        onClick={() => setIsExpandedPreview(true)}
                        className="text-slate-500 hover:text-[#0099ff] font-semibold ml-1 cursor-pointer"
                      >
                        ...ver más
                      </button>
                    )}
                  </>
                )}
              </div>

              {/* Adjunto Visual según Modelo */}
              {format === "image" && (
                <div className="bg-slate-100 dark:bg-slate-800/80 border-t border-slate-100 dark:border-slate-800 flex items-center justify-center overflow-hidden">
                  {previewImage ? (
                    <img src={previewImage} alt="Vista previa de portada" className="w-full max-h-[380px] object-contain" />
                  ) : (
                    <div className="py-12 px-4 text-center">
                      <ImageIcon className="size-8 text-slate-400 mx-auto mb-2 opacity-60" />
                      <p className="text-xs font-semibold text-slate-600 dark:text-slate-300">Sin portada adjunta aún</p>
                      <button
                        type="button"
                        onClick={handleOpenVisualStudio}
                        className="mt-2 text-xs font-bold text-[#0099ff] hover:underline"
                      >
                        + Diseñar portada en Editor Visual
                      </button>
                    </div>
                  )}
                </div>
              )}

              {format === "carousel" && (
                <div className="bg-slate-100 dark:bg-slate-800/80 border-t border-slate-100 dark:border-slate-800 overflow-hidden relative">
                  {carouselThumbnail || carouselPdfUrl ? (
                    <div>
                      <div className="relative aspect-4/5 w-full bg-slate-900 flex items-center justify-center">
                        {carouselThumbnail || previewImage ? (
                          <img
                            src={carouselThumbnail || previewImage || undefined}
                            alt="Diapositiva carrusel"
                            className="w-full h-full object-contain"
                          />
                        ) : (
                          <div className="text-center text-white/80 px-6">
                            <Layers className="size-10 mx-auto mb-2 opacity-70" />
                            <p className="text-xs font-semibold">Documento PDF adjunto</p>
                            <p className="text-[11px] text-white/60 mt-1">Sin vista previa de portada</p>
                          </div>
                        )}
                        {/* Badge de Documento PDF */}
                        <div className="absolute top-2.5 right-2.5 bg-black/70 text-white text-[10px] font-bold px-2 py-0.5 rounded-md backdrop-blur-xs flex items-center gap-1">
                          <Layers className="size-3" />
                          <span>1 / {carouselPageCount || 4}</span>
                        </div>
                      </div>
                      <div className="p-2 bg-slate-50 dark:bg-slate-800 flex items-center justify-between text-[11px] text-slate-600 dark:text-slate-300 px-3">
                        <span className="font-semibold line-clamp-1">Documento PDF · Carrusel LinkedIn</span>
                        <button
                          type="button"
                          onClick={handleOpenVisualStudio}
                          className="text-[#0099ff] font-bold hover:underline shrink-0"
                        >
                          Editar
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="py-12 px-4 text-center">
                      <Layers className="size-8 text-slate-400 mx-auto mb-2 opacity-60" />
                      <p className="text-xs font-semibold text-slate-600 dark:text-slate-300">Sin carrusel adjunto aún</p>
                      <button
                        type="button"
                        onClick={handleOpenVisualStudio}
                        className="mt-2 text-xs font-bold text-[#0099ff] hover:underline"
                      >
                        + Diseñar carrusel en Editor Visual
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Modal de Programación */}
      {showScheduleModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-slate-900 p-5 shadow-xl space-y-4">
            <h3 className="text-sm font-bold text-slate-800 dark:text-white flex items-center gap-2">
              <Calendar className="size-4 text-[#0099ff]" />
              Programar Publicación en LinkedIn
            </h3>
            <div className="space-y-3">
              <div>
                <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">Fecha:</label>
                <input
                  type="date"
                  value={scheduledDate}
                  onChange={(e) => setScheduledDate(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 p-2 text-xs"
                />
              </div>
              <div>
                <label className="block text-[10px] font-bold uppercase text-slate-400 mb-1">Hora:</label>
                <input
                  type="time"
                  value={scheduledTime}
                  onChange={(e) => setScheduledTime(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 p-2 text-xs"
                />
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowScheduleModal(false)}
                className="px-3 py-1.5 text-xs text-slate-500 hover:text-slate-800"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => {
                  if (!scheduledDate || !scheduledTime) {
                    setPublishFeedback({
                      type: "error",
                      message: "Selecciona una fecha y hora válidas para programar la publicación.",
                    });
                    return;
                  }
                  const parsed = new Date(`${scheduledDate}T${scheduledTime}:00`);
                  if (Number.isNaN(parsed.getTime())) {
                    setPublishFeedback({
                      type: "error",
                      message: "La fecha u hora seleccionada no es válida.",
                    });
                    return;
                  }
                  if (parsed.getTime() < Date.now() - 60000) {
                    setPublishFeedback({
                      type: "error",
                      message: "No puedes programar una publicación en el pasado.",
                    });
                    return;
                  }
                  setShowScheduleModal(false);
                  void handleSavePost("scheduled", parsed.toISOString());
                }}
                className="px-4 py-1.5 rounded-lg bg-[#0099ff] text-white text-xs font-bold"
              >
                Confirmar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal de Estudio Visual Integrado (Portada o Carrusel PDF) */}
      <VisualStudioModal
        isOpen={isVisualStudioOpen}
        onClose={handleCloseVisualStudio}
        mode={format === "carousel" ? "carousel" : "single"}
        initialTitle={parsePostHeader(content, referenceHook || topic).hook}
        initialSubtitle={parsePostHeader(content, referenceHook || topic).subtitle}
        initialHighlight={parsePostHeader(content, referenceHook || topic).highlight}
        initialText={content}
        initialImagePrompt={imagePrompt}
        initialSlides={slides}
        authorName={activeAccObj?.name || currentUser.name}
        authorHandle={`@${(activeAccObj?.name || currentUser.name).toLowerCase().replace(/[^a-z0-9]/g, "")}`}
        onApplyImage={(dataUrl) => {
          setPreviewImage(dataUrl);
          handleCloseVisualStudio();
          setPublishFeedback({
            type: "success",
            message: "¡Portada visual aplicada con éxito a la publicación!",
          });
          setTimeout(() => setPublishFeedback(null), 3000);
        }}
        onApplyCarousel={(result) => {
          setCarouselPdfUrl(result.pdfDataUrl);
          setCarouselPageCount(result.pageCount);
          setCarouselThumbnail(result.thumbnail);
          handleCloseVisualStudio();
          setPublishFeedback({
            type: "success",
            message: `¡Carrusel de ${result.pageCount} páginas en PDF generado y adjuntado con éxito!`,
          });
          setTimeout(() => setPublishFeedback(null), 3000);
        }}
      />
    </div>
  );
}
