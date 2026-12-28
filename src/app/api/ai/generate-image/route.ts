import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth/session";
import { getSocialSellingDb } from "@/lib/persistence/db";
import { getPlanConfig } from "@/lib/saas/plans";

export type AiImageStyle = "photo" | "editorial" | "3d" | "abstract" | "cinematic";
export type AiAspectRatio = "4:5" | "1:1" | "4:3" | "1.91:1" | "4:1";
export type AiSafeZone = "auto" | "top" | "bottom" | "left" | "right";

interface PostContextInput {
  title?: string;
  subtitle?: string;
  text?: string;
  imagePrompt?: string;
}

interface SlideInput {
  pageId: string;
  index: number;
  title?: string;
  body?: string;
}

interface GeneratedImageResult {
  id: string;
  pageId?: string;
  slideIndex?: number;
  dataUrl: string;
  style: AiImageStyle;
  aspectRatio: AiAspectRatio;
  promptUsed: string;
}

const MAX_AI_ATTEMPTS_PER_POST = 5;
const postAttemptsStore = new Map<string, number>();

function getCurrentMonthKey(): string {
  const now = new Date();
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
}

function ensureAiImageUsageSchema(): void {
  const db = getSocialSellingDb();
  db.exec(`
    CREATE TABLE IF NOT EXISTS ai_image_usage_v1 (
      workspace_id TEXT NOT NULL,
      month_key TEXT NOT NULL,
      used_count INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (workspace_id, month_key)
    );
  `);
}

function getMonthlyImageUsage(workspaceId: string, planTier: string, isSuperAdmin: boolean) {
  ensureAiImageUsageSchema();
  const db = getSocialSellingDb();
  const monthKey = getCurrentMonthKey();
  const row = db
    .prepare("SELECT used_count FROM ai_image_usage_v1 WHERE workspace_id = ? AND month_key = ?")
    .get(workspaceId, monthKey) as { used_count: number } | undefined;
  const used = row?.used_count ?? 0;
  const plan = getPlanConfig((planTier || "starter") as any);
  const limit = plan?.limits?.aiImageGenerationMonthly ?? 25;
  const unlimited = isSuperAdmin || planTier === "custom";
  return {
    used,
    limit,
    remaining: unlimited ? 99999 : Math.max(0, limit - used),
    unlimited,
    planTier: planTier || "starter",
    monthKey,
  };
}

function incrementMonthlyImageUsage(workspaceId: string, delta: number): void {
  ensureAiImageUsageSchema();
  const db = getSocialSellingDb();
  const monthKey = getCurrentMonthKey();
  db.prepare(`
    INSERT INTO ai_image_usage_v1 (workspace_id, month_key, used_count, updated_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT(workspace_id, month_key)
    DO UPDATE SET used_count = used_count + excluded.used_count, updated_at = excluded.updated_at
  `).run(workspaceId, monthKey, delta, new Date().toISOString());
}

export async function GET(req: NextRequest) {
  const auth = await requireAuth(req);
  if (!auth.ok) return auth.response;
  const monthlyUsage = getMonthlyImageUsage(
    auth.workspaceId,
    auth.effectiveUser.planTier,
    auth.isSuperAdmin
  );
  return NextResponse.json({ success: true, monthlyUsage });
}

const IMAGE_MODELS = [
  "gemini-3.1-flash-image",
  "gemini-2.5-flash-image",
  "gemini-3.1-flash-lite-image",
];

const STYLE_DIRECTIVES: Record<AiImageStyle, string> = {
  photo:
    "High-end editorial magazine photography (Monocle / Harvard Business Review / Kinfolk corporate aesthetic), shot on a full-frame 35mm f/1.8 lens, warm directional window or golden-hour side lighting, authentic candid human moment or tactile workspace, rich natural shadows, subtle organic film grain, zero plastic AI sheen, zero over-saturation.",
  editorial:
    "Award-winning contemporary editorial illustration (New Yorker / Stripe / Notion art direction), expressive refined geometric forms, cohesive muted warm-and-slate palette, subtle paper grain texture, strong storytelling metaphor, museum-quality minimal composition.",
  "3d":
    "Art-directed minimalist 3D still life render, soft architectural studio lighting, tactile matte ceramic, brushed aluminum, and frosted glass materials, subtle depth of field, calm contemporary palette, sculptural business metaphor, ultra-refined composition.",
  abstract:
    "Atmospheric architectural abstract background, soft layered light gradients through ribbed glass or concrete textures, deep calm tonal harmony, refined depth, generous uncluttered negative space designed for crisp editorial typography overlays.",
  cinematic:
    "Moody cinematic editorial photography (50mm f/1.4 anamorphic feel), deep slate, charcoal, and amber rim lighting, rich directional shadows, calm executive atmosphere, authentic film texture, strong dark tonal negative space ideal for bright white headlines.",
};

const ANTI_CLICHE_RULE =
  "STRICT ANTI-CLICHE: Avoid glowing blue brains, holographic HUDs, neon sci-fi circuits, cheesy handshakes, robots/cyborgs/androids, people smiling stiffly at the camera, or sterile white empty offices. Every scene must feel authentic, grounded, tactile, and magazine-worthy.";

const SEAMLESS_SINGLE_FRAME_RULE =
  "ONE single continuous seamless full-frame image. Strictly NO split screen, NO diptych, NO collage, NO vertical or horizontal divider line, NO seam between subject and background.";

function getSafeZoneDirective(safeZone: AiSafeZone, aspectRatio: AiAspectRatio): string {
  if (aspectRatio === "4:1" && safeZone === "auto") {
    return `${BANNER_COMPOSITION_RULE} ${SEAMLESS_SINGLE_FRAME_RULE}`;
  }
  switch (safeZone) {
    case "top":
      return `COMPOSITION SAFE ZONE: Frame the main subject naturally in the lower third of ONE continuous environment, leaving smooth, naturally out-of-focus open space (ceiling, sky, or soft background) in the upper area for a headline. ${SEAMLESS_SINGLE_FRAME_RULE}`;
    case "bottom":
      return `COMPOSITION SAFE ZONE: Frame the main subject naturally in the upper area of ONE continuous environment, leaving smooth, naturally out-of-focus open space in the lower area for a headline. ${SEAMLESS_SINGLE_FRAME_RULE}`;
    case "left":
      return `COMPOSITION SAFE ZONE: Frame the main subject naturally on the right third of ONE continuous room/scene, letting the natural depth of field fall softly into calm, uncluttered background on the left side for a headline. ${SEAMLESS_SINGLE_FRAME_RULE}`;
    case "right":
      return `COMPOSITION SAFE ZONE: Frame the main subject naturally on the left third of ONE continuous room/scene, letting the natural depth of field fall softly into calm, uncluttered background on the right side for a headline. ${SEAMLESS_SINGLE_FRAME_RULE}`;
    default:
      return `COMPOSITION SAFE ZONE: Use natural rule-of-thirds framing within ONE continuous room/scene, placing the main focal point off-center with generous softly out-of-focus negative space for a headline. ${SEAMLESS_SINGLE_FRAME_RULE}`;
  }
}

async function runEditorialArtDirector(params: {
  apiKey: string;
  sceneContext: string;
  style: AiImageStyle;
  aspectRatio: AiAspectRatio;
  safeZone: AiSafeZone;
}): Promise<string> {
  const model = process.env.GEMINI_MODEL || "gemini-2.5-flash";
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 4500);

  const instruction = `You are a world-class editorial Art Director (Monocle, Stripe Press, Harvard Business Review).
Transform the LinkedIn post context below into ONE vivid, concrete, magazine-grade English visual prompt (65-95 words) for an AI image generator.

Post context: "${params.sceneContext.slice(0, 600)}"
Chosen style: ${params.style}
Canvas aspect ratio: ${params.aspectRatio}
Text-free safe zone requirement: ${getSafeZoneDirective(params.safeZone, params.aspectRatio)}

Mandatory rules:
1. Convert abstract business concepts into a tangible, lived-in visual scene with authentic human energy, tactile objects (wood, paper, coffee, glass, warm metal, notebooks, architecture), and emotional storytelling.
2. Specify real lighting direction (e.g., soft golden-hour side light through tall windows, warm tungsten practicals, gentle diffused daylight) and lens feel (35mm f/1.8 or 50mm f/1.4 shallow depth of field).
3. ${ANTI_CLICHE_RULE}
4. ${SEAMLESS_SINGLE_FRAME_RULE}
5. Strictly NO text, letters, numbers, logos, watermarks, or readable screens.
6. Output ONLY the visual prompt paragraph in English, nothing else.`;

  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(params.apiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: instruction }] }],
          generationConfig: {
            temperature: 0.7,
            maxOutputTokens: 220,
          },
        }),
      }
    );

    if (!res.ok) return params.sceneContext;
    const data = await res.json();
    const text = String(data?.candidates?.[0]?.content?.parts?.[0]?.text || "").trim();
    if (text.length >= 25) return text;
  } catch {
    // Si falla o hay timeout, usar el contexto base directamente
  } finally {
    clearTimeout(timeout);
  }

  return params.sceneContext;
}

const STRICT_NO_TEXT_RULE =
  "IMPORTANT: Generate ONLY the background visual scene. Strictly NO text, NO letters, NO numbers, NO words, NO logos, NO watermarks, NO typography, NO UI screenshots with readable text of any kind. Leave clean negative space so overlay text remains highly readable.";

const BANNER_COMPOSITION_RULE =
  "COMPOSITION: Ultra-wide 4:1 LinkedIn profile banner. Keep the bottom-left area calm, uncluttered, and visually quiet (reserved for the circular profile photo overlay). Place the main subtle visual interest on the center-right or spread softly across the top/right background.";

function resolveImageAspectRatioForModel(model: string, ratio: AiAspectRatio): string {
  if (ratio === "4:1") {
    return model.startsWith("gemini-2.5") ? "21:9" : "4:1";
  }
  if (ratio === "1.91:1") {
    return "16:9";
  }
  return ratio;
}

function cleanSnippet(value?: string, max = 320): string {
  return String(value || "")
    .replace(/\s+/g, " ")
    .replace(/[{}]/g, "")
    .trim()
    .slice(0, max);
}

function buildBaseContextPrompt(userPrompt?: string, ctx?: PostContextInput): string {
  const manual = cleanSnippet(userPrompt, 500);
  const existingImgPrompt = cleanSnippet(ctx?.imagePrompt, 400);
  const title = cleanSnippet(ctx?.title, 200);
  const subtitle = cleanSnippet(ctx?.subtitle, 240);
  const body = cleanSnippet(ctx?.text, 500);

  if (manual) {
    const extra = title ? ` (Related LinkedIn post theme: "${title}")` : "";
    return `${manual}${extra}`;
  }

  if (existingImgPrompt) {
    return existingImgPrompt;
  }

  const parts = [title, subtitle, body].filter(Boolean);
  if (parts.length > 0) {
    return `A conceptual, visually compelling background scene illustrating this LinkedIn B2B post theme: ${parts.join(" — ")}`;
  }

  return "A modern, clean, minimalist B2B workspace and strategic growth visual concept with soft natural light and refined negative space";
}

function composeFinalPrompt(params: {
  scenePrompt: string;
  style: AiImageStyle;
  aspectRatio: AiAspectRatio;
  safeZone: AiSafeZone;
}): string {
  const pieces = [
    params.scenePrompt.trim(),
    STYLE_DIRECTIVES[params.style],
    getSafeZoneDirective(params.safeZone, params.aspectRatio),
    ANTI_CLICHE_RULE,
    STRICT_NO_TEXT_RULE,
  ].filter(Boolean);

  return pieces.join("\n\n");
}

async function callGeminiImage(params: {
  apiKey: string;
  prompt: string;
  aspectRatio: AiAspectRatio;
}): Promise<string> {
  const errors: string[] = [];

  for (const model of IMAGE_MODELS) {
    const apiRatio = resolveImageAspectRatioForModel(model, params.aspectRatio);
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(params.apiKey)}`;

    try {
      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [
            {
              role: "user",
              parts: [{ text: params.prompt }],
            },
          ],
          generationConfig: {
            responseModalities: ["IMAGE"],
            imageConfig: {
              aspectRatio: apiRatio,
            },
          },
        }),
      });

      if (!response.ok) {
        const errText = await response.text().catch(() => "");
        errors.push(`${model} (${response.status}): ${errText.slice(0, 180)}`);
        continue;
      }

      const data = await response.json();
      const parts = data?.candidates?.[0]?.content?.parts;
      if (Array.isArray(parts)) {
        for (const part of parts) {
          const inline = part?.inlineData || part?.inline_data;
          if (inline?.data) {
            const mimeType = inline.mimeType || inline.mime_type || "image/png";
            return `data:${mimeType};base64,${inline.data}`;
          }
        }
      }

      errors.push(`${model}: la respuesta no incluyó imagen.`);
    } catch (err) {
      errors.push(
        `${model}: ${err instanceof Error ? err.message : "Error de red inesperado"}`
      );
    }
  }

  throw new Error(
    errors.length > 0
      ? `No se pudo generar la imagen con IA. Detalle: ${errors[0]}`
      : "No se pudo generar la imagen con IA."
  );
}

async function generateCarouselArtDirection(params: {
  apiKey: string;
  slides: SlideInput[];
  postContext?: PostContextInput;
  style: AiImageStyle;
  userPrompt?: string;
}): Promise<string[]> {
  const fallback = params.slides.map((s, idx) => {
    const title = cleanSnippet(s.title, 160);
    const body = cleanSnippet(s.body, 220);
    const theme = cleanSnippet(params.userPrompt || params.postContext?.title || "B2B social selling strategy", 180);
    return `Slide ${idx + 1} visual metaphor for a cohesive LinkedIn carousel about "${theme}". Specific focus for this slide: ${[title, body].filter(Boolean).join(" — ") || `Step ${idx + 1} conceptual visual`}. Keep consistent palette, lighting, and atmosphere with the rest of the carousel.`;
  });

  const model = process.env.GEMINI_MODEL || "gemini-2.5-flash";
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(params.apiKey)}`;

  const slideSummary = params.slides
    .map(
      (s, i) =>
        `Slide ${i + 1}: title="${cleanSnippet(s.title, 120)}" | content="${cleanSnippet(s.body, 200)}"`
    )
    .join("\n");

  const instruction = `You are a senior B2B editorial art director (Monocle / Stripe / Harvard Business Review) designing a cohesive LinkedIn carousel background set.
Visual style: ${params.style}.
Overall post context: "${cleanSnippet(params.userPrompt || params.postContext?.title || params.postContext?.text, 300)}".

Slides:
${slideSummary}

Rules:
- Return ONLY a JSON array of exactly ${params.slides.length} vivid English scene descriptions (one per slide, 30-45 words each).
- Every slide must depict a unique, lived-in visual scene matching its content while sharing ONE cohesive color palette, real directional lighting, and photographic/editorial mood across the entire set.
- ${ANTI_CLICHE_RULE}
- Do NOT ask for any text, words, letters, numbers, or logos in the scenes.`;

  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: instruction }] }],
        generationConfig: {
          temperature: 0.6,
          responseMimeType: "application/json",
        },
      }),
    });

    if (!res.ok) return fallback;
    const data = await res.json();
    const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (!text) return fallback;

    const parsed = JSON.parse(text);
    if (Array.isArray(parsed) && parsed.length === params.slides.length) {
      return parsed.map((item, idx) =>
        typeof item === "string" && item.trim().length > 8 ? item.trim() : fallback[idx]
      );
    }
  } catch {
    // Fallback determinístico si falla la dirección de arte previa
  }

  return fallback;
}

async function runWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;

  async function next(): Promise<void> {
    while (cursor < items.length) {
      const current = cursor++;
      results[current] = await worker(items[current], current);
    }
  }

  const runners = Array.from({ length: Math.min(limit, items.length) }, () => next());
  await Promise.all(runners);
  return results;
}

export async function POST(req: NextRequest) {
  const auth = await requireAuth(req);
  if (!auth.ok) return auth.response;

  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    return NextResponse.json(
      {
        success: false,
        error: "Falta configurar GEMINI_API_KEY en el servidor para generar imágenes con IA.",
      },
      { status: 500 }
    );
  }

  try {
    const body = await req.json();
    const postContext: PostContextInput | undefined = body?.postContext;
    const rawPostKey = String(
      body?.postKey || postContext?.title || body?.prompt || "standalone"
    )
      .trim()
      .toLowerCase()
      .slice(0, 120);
    const limitKey = `${auth.sessionUser.id}:${rawPostKey}`;
    const usedAttempts = postAttemptsStore.get(limitKey) ?? 0;
    const requestedMode: "single" | "carousel" =
      body?.mode === "carousel" ? "carousel" : "single";
    const requestedSlidesCount =
      requestedMode === "carousel" && Array.isArray(body?.slides) && body.slides.length > 1
        ? Math.min(body.slides.length, 5)
        : 1;

    const monthlyBefore = getMonthlyImageUsage(
      auth.workspaceId,
      auth.effectiveUser.planTier,
      auth.isSuperAdmin
    );
    if (!monthlyBefore.unlimited && monthlyBefore.used + requestedSlidesCount > monthlyBefore.limit) {
      return NextResponse.json(
        {
          success: false,
          code: "MONTHLY_AI_LIMIT_REACHED",
          error: `Has alcanzado tu cupo mensual de ${monthlyBefore.limit} imágenes IA del plan ${monthlyBefore.planTier}. Usa Stock photos o mejora tu plan.`,
          monthlyUsage: monthlyBefore,
        },
        { status: 429 }
      );
    }

    if (usedAttempts >= MAX_AI_ATTEMPTS_PER_POST) {
      return NextResponse.json(
        {
          success: false,
          code: "AI_LIMIT_REACHED",
          error:
            "Has alcanzado el límite máximo de 5 intentos de generación con IA para este post.",
          usage: {
            used: MAX_AI_ATTEMPTS_PER_POST,
            limit: MAX_AI_ATTEMPTS_PER_POST,
            remaining: 0,
          },
        },
        { status: 429 }
      );
    }

    const styleInput = String(body?.style || "photo") as AiImageStyle;
    const style: AiImageStyle =
      styleInput in STYLE_DIRECTIVES ? styleInput : "photo";

    const ratioInput = String(body?.aspectRatio || "4:5") as AiAspectRatio;
    const validRatios: AiAspectRatio[] = ["4:5", "1:1", "4:3", "1.91:1", "4:1"];
    const aspectRatio: AiAspectRatio = validRatios.includes(ratioInput)
      ? ratioInput
      : "4:5";

    const safeZoneInput = String(body?.safeZone || "auto") as AiSafeZone;
    const validSafeZones: AiSafeZone[] = ["auto", "top", "bottom", "left", "right"];
    const safeZone: AiSafeZone = validSafeZones.includes(safeZoneInput)
      ? safeZoneInput
      : "auto";

    const mode: "single" | "carousel" =
      body?.mode === "carousel" ? "carousel" : "single";
    const userPrompt = typeof body?.prompt === "string" ? body.prompt : undefined;
    const rawSlides: SlideInput[] = Array.isArray(body?.slides) ? body.slides : [];

    if (mode === "carousel" && rawSlides.length > 1) {
      const slides = rawSlides.slice(0, 5);
      const scenePrompts = await generateCarouselArtDirection({
        apiKey,
        slides,
        postContext,
        style,
        userPrompt,
      });

      const images = await runWithConcurrency<SlideInput, GeneratedImageResult>(
        slides,
        3,
        async (slide, idx) => {
          const finalPrompt = composeFinalPrompt({
            scenePrompt: scenePrompts[idx],
            style,
            aspectRatio,
            safeZone,
          });
          const dataUrl = await callGeminiImage({
            apiKey,
            prompt: finalPrompt,
            aspectRatio,
          });
          return {
            id: `ai-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 7)}`,
            pageId: slide.pageId,
            slideIndex: slide.index ?? idx,
            dataUrl,
            style,
            aspectRatio,
            promptUsed: scenePrompts[idx],
          };
        }
      );

      const nextUsed = usedAttempts + 1;
      postAttemptsStore.set(limitKey, nextUsed);
      incrementMonthlyImageUsage(auth.workspaceId, images.length);
      const monthlyUsage = getMonthlyImageUsage(
        auth.workspaceId,
        auth.effectiveUser.planTier,
        auth.isSuperAdmin
      );

      return NextResponse.json({
        success: true,
        images,
        usage: {
          used: nextUsed,
          limit: MAX_AI_ATTEMPTS_PER_POST,
          remaining: Math.max(0, MAX_AI_ATTEMPTS_PER_POST - nextUsed),
        },
        monthlyUsage,
      });
    }

    const baseScene = buildBaseContextPrompt(userPrompt, postContext);
    const directedScene = await runEditorialArtDirector({
      apiKey,
      sceneContext: baseScene,
      style,
      aspectRatio,
      safeZone,
    });
    const finalPrompt = composeFinalPrompt({
      scenePrompt: directedScene,
      style,
      aspectRatio,
      safeZone,
    });

    const dataUrl = await callGeminiImage({
      apiKey,
      prompt: finalPrompt,
      aspectRatio,
    });

    const image: GeneratedImageResult = {
      id: `ai-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      dataUrl,
      style,
      aspectRatio,
      promptUsed: directedScene,
    };

    const nextUsed = usedAttempts + 1;
    postAttemptsStore.set(limitKey, nextUsed);
    incrementMonthlyImageUsage(auth.workspaceId, 1);
    const monthlyUsage = getMonthlyImageUsage(
      auth.workspaceId,
      auth.effectiveUser.planTier,
      auth.isSuperAdmin
    );

    return NextResponse.json({
      success: true,
      images: [image],
      usage: {
        used: nextUsed,
        limit: MAX_AI_ATTEMPTS_PER_POST,
        remaining: Math.max(0, MAX_AI_ATTEMPTS_PER_POST - nextUsed),
      },
      monthlyUsage,
    });
  } catch (err) {
    console.error("[AI Generate Image] Error:", err);
    return NextResponse.json(
      {
        success: false,
        error:
          err instanceof Error
            ? err.message
            : "Ocurrió un error al generar la imagen con IA.",
      },
      { status: 500 }
    );
  }
}
