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

const sessionGalleryStore = new Map<string, AiGeneratedItem[]>();
const autoTriggeredKeys = new Set<string>();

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

  const contextKey = useMemo(() => {
    const raw = [
      sessionKey,
      meta?.postTitle || "",
      meta?.postSubtitle || "",
      meta?.postImagePrompt || "",
      doc.pages.length,
    ].join("|");
    return raw;
  }, [sessionKey, meta?.postTitle, meta?.postSubtitle, meta?.postImagePrompt, doc.pages.length]);

  const pageSize = editor.pageSizeOf(activePageId);
  const aspectRatio = detectAspectRatio(pageSize.width, pageSize.height);
  const isCarousel = doc.pages.length > 1;

  const [style, setStyle] = useState<AiImageStyle>("photo");
  const [prompt, setPrompt] = useState<string>("");
  const [items, setItems] = useState<AiGeneratedItem[]>(
    () => sessionGalleryStore.get(sessionKey) || []
  );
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
      const targetPageId = opts?.overridePageId || activePageId;
      const targetPage = doc.pages.find((p) => p.id === targetPageId);
      const slideText = targetPage ? extractPageTextSummary(targetPage) : { title: "", body: "" };

      setError(null);
      if (opts?.overridePageId) {
        setRegeneratingPageId(opts.overridePageId);
      } else {
        setIsGenerating(true);
        setGeneratingLabel("Generando imagen con IA...");
      }

      try {
        const res = await fetch("/api/ai/generate-image", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            prompt: opts?.overridePrompt ?? (prompt.trim() || undefined),
            style,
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
        if (!res.ok || !data?.success || !Array.isArray(data?.images) || data.images.length === 0) {
          throw new Error(data?.error || "No se pudo generar la imagen con IA.");
        }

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
          editor.toast("Fondo del slide regenerado", "info");
          const current = sessionGalleryStore.get(sessionKey) || [];
          const next = current.some((x) => x.pageId === opts.overridePageId)
            ? current.map((x) => (x.pageId === opts.overridePageId ? generated : x))
            : [generated, ...current];
          persistItems(next);
        } else {
          const current = sessionGalleryStore.get(sessionKey) || [];
          persistItems([generated, ...current]);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : "Error al generar la imagen.");
      } finally {
        setIsGenerating(false);
        setGeneratingLabel(null);
        setRegeneratingPageId(null);
      }
    },
    [activePageId, doc.pages, prompt, style, aspectRatio, meta, editor, sessionKey, persistItems]
  );

  const generateCarouselSet = useCallback(async () => {
    if (doc.pages.length <= 1) {
      await generateSingle();
      return;
    }

    setError(null);
    setIsGenerating(true);
    setGeneratingLabel(`Generando set visual (${doc.pages.length} slides)...`);

    try {
      const slidesPayload = doc.pages.slice(0, 8).map((page, index) => {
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
          prompt: prompt.trim() || undefined,
          style,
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
      if (!res.ok || !data?.success || !Array.isArray(data?.images) || data.images.length === 0) {
        throw new Error(data?.error || "No se pudo generar el set de imágenes.");
      }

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
      editor.toast(`Set de ${generatedList.length} fondos aplicado al carrusel`, "info");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Error al generar el carrusel.");
    } finally {
      setIsGenerating(false);
      setGeneratingLabel(null);
    }
  }, [doc.pages, generateSingle, prompt, style, aspectRatio, meta, editor, sessionKey, persistItems]);

  // Opción 2: Generación automática al abrir la pestaña "Crear con IA" cuando hay contexto de post
  useEffect(() => {
    if (!hasPostContext) return;
    if (autoTriggeredKeys.has(contextKey)) return;
    autoTriggeredKeys.add(contextKey);

    if (isCarousel) {
      void generateCarouselSet();
    } else {
      void generateSingle();
    }
  }, [hasPostContext, contextKey, isCarousel, generateCarouselSet, generateSingle]);

  const quickPrompts = aspectRatio === "4:1" ? BANNER_QUICK_PROMPTS : POST_QUICK_PROMPTS;
  const styleLabelMap = useMemo(
    () => Object.fromEntries(STYLE_OPTIONS.map((o) => [o.id, o.label])),
    []
  );

  return (
    <div className={styles.aiWrap}>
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
              disabled={isGenerating}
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
                  : `Generar set (${Math.min(doc.pages.length, 8)} slides)`}
              </span>
            </button>
            <button
              type="button"
              className={`${ed.btn} ${ed.ghost} ${styles.aiFullBtn}`}
              disabled={isGenerating}
              onClick={() => void generateSingle()}
            >
              <Sparkles size={13} aria-hidden="true" />
              <span>Solo esta página</span>
            </button>
          </>
        ) : (
          <button
            type="button"
            className={`${ed.btn} ${ed.primary} ${styles.aiFullBtn}`}
            disabled={isGenerating}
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
                : "Generar imagen IA"}
            </span>
          </button>
        )}
      </div>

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
                        disabled={isRegeneratingThis || isGenerating}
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
