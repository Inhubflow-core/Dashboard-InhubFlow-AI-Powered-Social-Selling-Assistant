import {
  ImagePlus,
  Layers,
  Loader2,
  RefreshCw,
  Sparkles,
  Wallpaper,
} from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useDocument, useEditor, useEditorState } from "../context";
import type { PanelProps } from "../panels/registry";
import ed from "../chrome/ed.module.css";
import styles from "./Drawers.module.css";

type AiImageStyle = "photo" | "editorial" | "3d" | "abstract" | "cinematic";
type AiAspectRatio = "4:5" | "1:1" | "4:3" | "1.91:1" | "4:1";
type AiSafeZone = "auto" | "top" | "bottom" | "left" | "right";

const SAFE_ZONE_OPTIONS: Array<{ id: AiSafeZone; label: string }> = [
  { id: "auto", label: "Auto" },
  { id: "top", label: "Arriba" },
  { id: "bottom", label: "Abajo" },
  { id: "left", label: "Izquierda" },
  { id: "right", label: "Derecha" },
];

interface AiGeneratedItem {
  id: string;
  pageId?: string;
  slideIndex?: number;
  dataUrl: string;
  style: AiImageStyle;
  aspectRatio: AiAspectRatio;
  promptUsed: string;
}

const STYLE_OPTIONS: Array<{ id: AiImageStyle; label: string }> = [
  { id: "photo", label: "Fotografía" },
  { id: "editorial", label: "Ilustración" },
  { id: "3d", label: "3D Minimal" },
  { id: "abstract", label: "Abstracto" },
  { id: "cinematic", label: "Oscuro" },
];

const BANNER_QUICK_PROMPTS = [
  "Banner tech minimalista con espacio limpio a la izquierda",
  "Oficina moderna con iluminación cálida y espacio negativo",
  "Fondo abstracto azul marino y celeste corporativo B2B",
];

const POST_QUICK_PROMPTS = [
  "Reunión estratégica B2B en oficina moderna luminosa",
  "Escritorio minimalista ejecutivo con luz natural",
  "Fondo abstracto tecnológico suave para colocar texto",
];

const MAX_ATTEMPTS_PER_POST = 5;
const ATTEMPTS_STORAGE_KEY = "inhubflow_ai_image_attempts_v1";

function readAttemptsMap(): Record<string, number> {
  if (typeof window === "undefined") return {};
  try {
    const raw = localStorage.getItem(ATTEMPTS_STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function saveAttemptsCount(postKey: string, count: number): void {
  if (typeof window === "undefined") return;
  try {
    const map = readAttemptsMap();
    map[postKey] = count;
    localStorage.setItem(ATTEMPTS_STORAGE_KEY, JSON.stringify(map));
  } catch {}
}

const sessionGalleryStore = new Map<string, AiGeneratedItem[]>();

function detectAspectRatio(width: number, height: number): AiAspectRatio {
  if (!width || !height) return "4:5";
  const r = width / height;
  if (Math.abs(r - 1584 / 396) < 0.35) return "4:1";
  if (Math.abs(r - 1200 / 627) < 0.15) return "1.91:1";
  if (Math.abs(r - 1200 / 900) < 0.15) return "4:3";
  if (Math.abs(r - 1) < 0.12) return "1:1";
  return "4:5";
}

function extractPageTextSummary(page: { objects?: any[] }): {
  title: string;
  body: string;
} {
  const texts = (page.objects || [])
    .filter((o) => o && (o.type === "Textbox" || o.kind === "text") && typeof o.text === "string" && o.text.trim())
    .map((o) => String(o.text).replace(/\s+/g, " ").trim());

  return {
    title: texts[0] || "",
    body: texts.slice(1).join(" · ").slice(0, 260),
  };
}

export function AiImageTab({ close: _close }: PanelProps) {
  const editor = useEditor();
  const doc = useDocument();
  const activePageId = useEditorState((s) => s.activePageId);

  const meta = editor.meta;
  const sessionKey = meta?.id || "default-session";

  const hasPostContext = Boolean(
    meta?.postTitle?.trim() ||
      meta?.postSubtitle?.trim() ||
      meta?.postText?.trim() ||
      meta?.postImagePrompt?.trim()
  );

  const postLimitKey = useMemo(() => {
    const accountScope = (meta?.authorHandle || meta?.authorName || "")
      .trim()
      .toLowerCase();
    const postId = (meta?.postTitle || meta?.postText?.slice(0, 80) || meta?.id || "standalone")
      .trim()
      .toLowerCase();
    return accountScope ? `${accountScope}:${postId}` : postId;
  }, [meta?.authorHandle, meta?.authorName, meta?.postTitle, meta?.postText, meta?.id]);

  const pageSize = editor.pageSizeOf(activePageId);
  const aspectRatio = detectAspectRatio(pageSize.width, pageSize.height);
  const isCarousel = doc.pages.length > 1;

  const [style, setStyle] = useState<AiImageStyle>("photo");
  const [safeZone, setSafeZone] = useState<AiSafeZone>("auto");
  const [prompt, setPrompt] = useState<string>("");
  const [items, setItems] = useState<AiGeneratedItem[]>(
    () => sessionGalleryStore.get(sessionKey) || []
  );
  const [attemptsUsed, setAttemptsUsed] = useState<number>(() => {
    const map = readAttemptsMap();
    return Math.min(MAX_ATTEMPTS_PER_POST, Number(map[postLimitKey] || 0));
  });
  const [monthlyUsage, setMonthlyUsage] = useState<{
    used: number;
    limit: number;
    remaining: number;
    unlimited: boolean;
  } | null>(null);

  useEffect(() => {
    let active = true;
    fetch("/api/ai/generate-image")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (active && data?.monthlyUsage) {
          setMonthlyUsage(data.monthlyUsage);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const monthlyExhausted = Boolean(monthlyUsage && !monthlyUsage.unlimited && monthlyUsage.remaining <= 0);
  const limitReached = attemptsUsed >= MAX_ATTEMPTS_PER_POST || monthlyExhausted;
  const remainingAttempts = Math.max(0, MAX_ATTEMPTS_PER_POST - attemptsUsed);
  const [isGenerating, setIsGenerating] = useState(false);
  const [generatingLabel, setGeneratingLabel] = useState<string | null>(null);
  const [regeneratingPageId, setRegeneratingPageId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const persistItems = useCallback(
    (next: AiGeneratedItem[]) => {
      sessionGalleryStore.set(sessionKey, next);
      setItems(next);
    },
    [sessionKey]
  );

  const applyAsBackground = useCallback(
    (dataUrl: string, targetPageId?: string) => {
      const pageId = targetPageId || activePageId;
      editor.pages.setBackground(pageId, {
        type: "image",
        src: dataUrl,
        fit: "cover",
      });
      editor.toast("Imagen aplicada como fondo", "info");
    },
    [editor, activePageId]
  );

  const addToCanvas = useCallback(
    (item: AiGeneratedItem) => {
      const size = editor.pageSizeOf(activePageId);
      void editor.insert.imageFromAsset({
        id: item.id,
        url: item.dataUrl,
        thumbUrl: item.dataUrl,
        width: size.width,
        height: size.height,
        name: "Imagen IA",
        kind: "image",
      });
    },
    [editor, activePageId]
  );

  const generateSingle = useCallback(
    async (opts?: { overridePrompt?: string; overridePageId?: string; autoSlideIndex?: number }) => {
      if (monthlyExhausted) {
        setError(
          `Has alcanzado tu cupo mensual de ${monthlyUsage?.limit ?? 0} imágenes IA del plan. Usa Stock photos o mejora tu plan.`
        );
        return;
      }
      if (attemptsUsed >= MAX_ATTEMPTS_PER_POST) {
        setError("Has alcanzado el límite máximo de 5 intentos IA para este post.");
        return;
      }

      const targetPageId = opts?.overridePageId || activePageId;
      const targetPage = doc.pages.find((p) => p.id === targetPageId);
      const slideText = targetPage ? extractPageTextSummary(targetPage) : { title: "", body: "" };

      setError(null);
      if (opts?.overridePageId) {
        setRegeneratingPageId(opts.overridePageId);
      } else {
        setIsGenerating(true);
        setGeneratingLabel("Director de Arte creando escena...");
      }

      try {
        const res = await fetch("/api/ai/generate-image", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            postKey: postLimitKey,
            prompt: opts?.overridePrompt ?? (prompt.trim() || undefined),
            style,
            safeZone,
            aspectRatio,
            mode: "single",
            postContext: {
              title: meta?.postTitle || slideText.title || undefined,
              subtitle: meta?.postSubtitle || slideText.body || undefined,
              text: meta?.postText || undefined,
              imagePrompt: meta?.postImagePrompt || undefined,
            },
          }),
        });

        const data = await res.json();
        if (data?.code === "MONTHLY_AI_LIMIT_REACHED") {
          if (data?.monthlyUsage) {
            setMonthlyUsage(data.monthlyUsage);
          } else {
            setMonthlyUsage((prev) => (prev ? { ...prev, remaining: 0 } : prev));
          }
          throw new Error(
            data?.error || "Has alcanzado tu cupo mensual de imágenes IA de tu plan."
          );
        }
        if (res.status === 429 || data?.code === "AI_LIMIT_REACHED") {
          setAttemptsUsed(MAX_ATTEMPTS_PER_POST);
          saveAttemptsCount(postLimitKey, MAX_ATTEMPTS_PER_POST);
          throw new Error(
            data?.error || "Has alcanzado el límite máximo de 5 intentos IA para este post."
          );
        }
        if (!res.ok || !data?.success || !Array.isArray(data?.images) || data.images.length === 0) {
          throw new Error(data?.error || "No se pudo generar la imagen con IA.");
        }

        const nextUsed =
          typeof data?.usage?.used === "number"
            ? Math.min(MAX_ATTEMPTS_PER_POST, data.usage.used)
            : Math.min(MAX_ATTEMPTS_PER_POST, attemptsUsed + 1);
        const nextRemaining = Math.max(0, MAX_ATTEMPTS_PER_POST - nextUsed);
        setAttemptsUsed(nextUsed);
        saveAttemptsCount(postLimitKey, nextUsed);
        if (data?.monthlyUsage) setMonthlyUsage(data.monthlyUsage);

        const generated: AiGeneratedItem = {
          ...data.images[0],
          pageId: opts?.overridePageId,
          slideIndex: opts?.autoSlideIndex,
        };

        if (opts?.overridePageId) {
          editor.pages.setBackground(opts.overridePageId, {
            type: "image",
            src: generated.dataUrl,
            fit: "cover",
          });
          editor.toast(`Fondo regenerado · quedan ${nextRemaining} de ${MAX_ATTEMPTS_PER_POST} intentos`, "info");
          const current = sessionGalleryStore.get(sessionKey) || [];
          const next = current.some((x) => x.pageId === opts.overridePageId)
            ? current.map((x) => (x.pageId === opts.overridePageId ? generated : x))
            : [generated, ...current];
          persistItems(next);
        } else {
          const current = sessionGalleryStore.get(sessionKey) || [];
          persistItems([generated, ...current]);
          editor.toast(`Imagen generada · quedan ${nextRemaining} de ${MAX_ATTEMPTS_PER_POST} intentos`, "info");
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "Error al generar la imagen.");
      } finally {
        setIsGenerating(false);
        setGeneratingLabel(null);
        setRegeneratingPageId(null);
      }
    },
    [attemptsUsed, monthlyExhausted, monthlyUsage?.limit, postLimitKey, activePageId, doc.pages, prompt, style, safeZone, aspectRatio, meta, editor, sessionKey, persistItems]
  );

  const generateCarouselSet = useCallback(async () => {
    if (monthlyExhausted) {
      setError(
        `Has alcanzado tu cupo mensual de ${monthlyUsage?.limit ?? 0} imágenes IA del plan. Usa Stock photos o mejora tu plan.`
      );
      return;
    }
    if (attemptsUsed >= MAX_ATTEMPTS_PER_POST) {
      setError("Has alcanzado el límite máximo de 5 intentos IA para este post.");
      return;
    }

    if (doc.pages.length <= 1) {
      await generateSingle();
      return;
    }

    setError(null);
    setIsGenerating(true);
    setGeneratingLabel(`Generando set visual (${Math.min(doc.pages.length, 5)} slides)...`);

    try {
      const slidesPayload = doc.pages.slice(0, 5).map((page, index) => {
        const text = extractPageTextSummary(page);
        return {
          pageId: page.id,
          index,
          title: text.title,
          body: text.body,
        };
      });

      const res = await fetch("/api/ai/generate-image", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          postKey: postLimitKey,
          prompt: prompt.trim() || undefined,
          style,
          safeZone,
          aspectRatio,
          mode: "carousel",
          slides: slidesPayload,
          postContext: {
            title: meta?.postTitle || undefined,
            subtitle: meta?.postSubtitle || undefined,
            text: meta?.postText || undefined,
            imagePrompt: meta?.postImagePrompt || undefined,
          },
        }),
      });

      const data = await res.json();
      if (data?.code === "MONTHLY_AI_LIMIT_REACHED") {
        if (data?.monthlyUsage) {
          setMonthlyUsage(data.monthlyUsage);
        } else {
          setMonthlyUsage((prev) => (prev ? { ...prev, remaining: 0 } : prev));
        }
        throw new Error(
          data?.error || "Has alcanzado tu cupo mensual de imágenes IA de tu plan."
        );
      }
      if (res.status === 429 || data?.code === "AI_LIMIT_REACHED") {
        setAttemptsUsed(MAX_ATTEMPTS_PER_POST);
        saveAttemptsCount(postLimitKey, MAX_ATTEMPTS_PER_POST);
        throw new Error(
          data?.error || "Has alcanzado el límite máximo de 5 intentos IA para este post."
        );
      }
      if (!res.ok || !data?.success || !Array.isArray(data?.images) || data.images.length === 0) {
        throw new Error(data?.error || "No se pudo generar el set de imágenes.");
      }

      const nextUsed =
        typeof data?.usage?.used === "number"
          ? Math.min(MAX_ATTEMPTS_PER_POST, data.usage.used)
          : Math.min(MAX_ATTEMPTS_PER_POST, attemptsUsed + 1);
      const nextRemaining = Math.max(0, MAX_ATTEMPTS_PER_POST - nextUsed);
      setAttemptsUsed(nextUsed);
      saveAttemptsCount(postLimitKey, nextUsed);
      if (data?.monthlyUsage) setMonthlyUsage(data.monthlyUsage);

      const generatedList: AiGeneratedItem[] = data.images;
      for (const img of generatedList) {
        if (img.pageId) {
          editor.pages.setBackground(img.pageId, {
            type: "image",
            src: img.dataUrl,
            fit: "cover",
          });
        }
      }

      const existing = (sessionGalleryStore.get(sessionKey) || []).filter(
        (prev) => !generatedList.some((g) => g.pageId && g.pageId === prev.pageId)
      );
      persistItems([...generatedList, ...existing]);
      editor.toast(
        `Set de ${generatedList.length} fondos aplicado · quedan ${nextRemaining} de ${MAX_ATTEMPTS_PER_POST} intentos`,
        "info"
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error al generar el carrusel.");
    } finally {
      setIsGenerating(false);
      setGeneratingLabel(null);
    }
  }, [attemptsUsed, monthlyExhausted, monthlyUsage?.limit, postLimitKey, doc.pages, generateSingle, prompt, style, safeZone, aspectRatio, meta, editor, sessionKey, persistItems]);

  const quickPrompts = aspectRatio === "4:1" ? BANNER_QUICK_PROMPTS : POST_QUICK_PROMPTS;
  const styleLabelMap = useMemo(
    () => Object.fromEntries(STYLE_OPTIONS.map((o) => [o.id, o.label])),
    []
  );

  return (
    <div className={styles.aiWrap}>
      {/* Contador de intentos IA por post (máximo 5) */}
      <div className={styles.aiQuotaBox}>
        <div className={styles.aiQuotaRow}>
          <span>Intentos IA (este post)</span>
          <span
            className={`${styles.aiQuotaCount} ${
              limitReached
                ? styles.aiQuotaMax
                : attemptsUsed >= 4
                ? styles.aiQuotaWarn
                : ""
            }`}
          >
            {attemptsUsed} / {MAX_ATTEMPTS_PER_POST}
          </span>
        </div>
        <div className={styles.aiQuotaBar}>
          <div
            className={`${styles.aiQuotaFill} ${
              limitReached
                ? styles.aiQuotaMax
                : attemptsUsed >= 4
                ? styles.aiQuotaWarn
                : ""
            }`}
            style={{ width: `${Math.min(100, (attemptsUsed / MAX_ATTEMPTS_PER_POST) * 100)}%` }}
          />
        </div>
        {monthlyUsage ? (
          <div className={styles.aiQuotaRow} style={{ marginTop: 6, marginBottom: 0 }}>
            <span>Cupo mensual (plan)</span>
            <span className={monthlyExhausted ? styles.aiQuotaMax : styles.aiQuotaCount}>
              {monthlyUsage.unlimited
                ? `${monthlyUsage.used} / ∞`
                : `${monthlyUsage.used} / ${monthlyUsage.limit}`}
            </span>
          </div>
        ) : null}
      </div>

      {/* Contexto detectado automáticamente desde el post */}
      {hasPostContext ? (
        <div className={styles.aiContextBox}>
          <div className={styles.aiContextHeader}>
            <Sparkles size={13} aria-hidden="true" />
            <span>Contexto del post detectado</span>
          </div>
          <p className={styles.aiContextText}>
            {meta?.postTitle || meta?.postSubtitle || meta?.postText?.slice(0, 110)}
          </p>
        </div>
      ) : null}

      {/* Selector de estilo visual */}
      <p className={ed.sectionTitle}>Estilo visual (solo fondo, sin texto)</p>
      <div className={styles.aiStyles} role="group" aria-label="Estilo visual">
        {STYLE_OPTIONS.map((opt) => (
          <button
            key={opt.id}
            type="button"
            className={`${styles.aiStylePill} ${style === opt.id ? styles.aiStylePillActive : ""}`}
            aria-pressed={style === opt.id}
            onClick={() => setStyle(opt.id)}
          >
            {opt.label}
          </button>
        ))}
      </div>

      {/* Selector de zona libre para plantilla / texto */}
      <p className={ed.sectionTitle} style={{ marginTop: 10 }}>
        Zona libre para texto
      </p>
      <div className={styles.aiStyles} role="group" aria-label="Zona libre para texto">
        {SAFE_ZONE_OPTIONS.map((zone) => (
          <button
            key={zone.id}
            type="button"
            className={`${styles.aiStylePill} ${safeZone === zone.id ? styles.aiStylePillActive : ""}`}
            aria-pressed={safeZone === zone.id}
            onClick={() => setSafeZone(zone.id)}
          >
            {zone.label}
          </button>
        ))}
      </div>

      {/* Campo de idea editable */}
      <p className={ed.sectionTitle} style={{ marginTop: 12 }}>
        {hasPostContext ? "Ajustar idea (opcional)" : "Describe la imagen o fondo"}
      </p>
      <textarea
        className={styles.aiTextarea}
        rows={3}
        value={prompt}
        onChange={(e) => setPrompt(e.target.value)}
        placeholder={
          hasPostContext
            ? "Opcional: añade detalles extra (colores, ambiente, objetos)..."
            : aspectRatio === "4:1"
            ? "Ej: Fondo minimalista corporativo azul oscuro con luz sutil a la derecha..."
            : "Ej: Foto editorial de equipo B2B en oficina moderna..."
        }
      />

      {/* Chips rápidos cuando no hay contexto de post */}
      {!hasPostContext ? (
        <div className={styles.aiChips}>
          {quickPrompts.map((chip) => (
            <button
              key={chip}
              type="button"
              className={styles.aiChip}
              onClick={() => setPrompt(chip)}
            >
              {chip}
            </button>
          ))}
        </div>
      ) : null}

      {/* Botones de acción */}
      <div className={styles.aiActions}>
        {isCarousel ? (
          <>
            <button
              type="button"
              className={`${ed.btn} ${ed.primary} ${styles.aiFullBtn}`}
              disabled={isGenerating || limitReached}
              onClick={() => void generateCarouselSet()}
            >
              {isGenerating ? (
                <Loader2 size={14} className={styles.aiSpin} aria-hidden="true" />
              ) : (
                <Layers size={14} aria-hidden="true" />
              )}
              <span>
                {isGenerating && generatingLabel
                  ? generatingLabel
                  : monthlyExhausted
                  ? "Cupo mensual agotado"
                  : limitReached
                  ? "Límite alcanzado (5/5)"
                  : `Generar set (${Math.min(doc.pages.length, 5)} slides)`}
              </span>
            </button>
            <button
              type="button"
              className={`${ed.btn} ${ed.ghost} ${styles.aiFullBtn}`}
              disabled={isGenerating || limitReached}
              onClick={() => void generateSingle()}
            >
              <Sparkles size={13} aria-hidden="true" />
              <span>Solo esta página ({remainingAttempts} disp.)</span>
            </button>
          </>
        ) : (
          <button
            type="button"
            className={`${ed.btn} ${ed.primary} ${styles.aiFullBtn}`}
            disabled={isGenerating || limitReached}
            onClick={() => void generateSingle()}
          >
            {isGenerating ? (
              <Loader2 size={14} className={styles.aiSpin} aria-hidden="true" />
            ) : (
              <Sparkles size={14} aria-hidden="true" />
            )}
            <span>
              {isGenerating && generatingLabel
                ? generatingLabel
                : monthlyExhausted
                ? "Cupo mensual agotado"
                : limitReached
                ? "Límite alcanzado (5/5)"
                : `Generar imagen IA (${remainingAttempts} disp.)`}
            </span>
          </button>
        )}
      </div>

      {limitReached ? (
        <p className={styles.aiLimitNotice} role="status">
          {monthlyExhausted
            ? "Cupo mensual de imágenes IA agotado para tu plan. Puedes elegir una foto en Stock photos, subir una en Uploads o mejorar tu plan."
            : "Límite de 5 intentos IA alcanzado para este post. Puedes elegir una foto en Stock photos o subir una en Uploads."}
        </p>
      ) : null}

      {/* Estado de carga */}
      {isGenerating ? (
        <div className={styles.status} role="status">
          <span className={styles.spinner} aria-hidden="true" />
          <span>{generatingLabel || "Creando visual sin texto..."}</span>
        </div>
      ) : null}

      {/* Error */}
      {error ? (
        <p className={styles.error} role="alert">
          {error}
        </p>
      ) : null}

      {/* Galería de resultados generados en la sesión */}
      {items.length > 0 ? (
        <div className={styles.aiGallery}>
          <p className={ed.sectionTitle} style={{ marginTop: 14 }}>
            Generadas ({items.length})
          </p>
          <div className={styles.aiGrid}>
            {items.map((item) => {
              const isRegeneratingThis = regeneratingPageId === item.pageId;
              const pageIdx =
                item.pageId !== undefined
                  ? doc.pages.findIndex((p) => p.id === item.pageId)
                  : -1;
              const badgeLabel =
                pageIdx >= 0
                  ? `Slide ${pageIdx + 1}`
                  : styleLabelMap[item.style] || item.style;

              return (
                <div key={item.id} className={styles.aiCard}>
                  <div className={styles.aiCardMedia}>
                    <img src={item.dataUrl} alt="Visual generado con IA" />
                    <span className={styles.aiBadge}>{badgeLabel}</span>
                    {item.pageId ? (
                      <button
                        type="button"
                        className={styles.aiRegenBtn}
                        title="Regenerar solo este slide"
                        aria-label="Regenerar solo este slide"
                        disabled={isRegeneratingThis || isGenerating || limitReached}
                        onClick={() =>
                          void generateSingle({
                            overridePageId: item.pageId,
                            autoSlideIndex: pageIdx >= 0 ? pageIdx : item.slideIndex,
                            overridePrompt: item.promptUsed,
                          })
                        }
                      >
                        <RefreshCw
                          size={12}
                          className={isRegeneratingThis ? styles.aiSpin : undefined}
                        />
                      </button>
                    ) : null}
                  </div>
                  <div className={styles.aiCardBtns}>
                    <button
                      type="button"
                      className={styles.aiCardBtn}
                      onClick={() => applyAsBackground(item.dataUrl, item.pageId)}
                    >
                      <Wallpaper size={12} aria-hidden="true" />
                      <span>Fondo</span>
                    </button>
                    <button
                      type="button"
                      className={styles.aiCardBtn}
                      onClick={() => addToCanvas(item)}
                    >
                      <ImagePlus size={12} aria-hidden="true" />
                      <span>Añadir</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : null}
    </div>
  );
}
