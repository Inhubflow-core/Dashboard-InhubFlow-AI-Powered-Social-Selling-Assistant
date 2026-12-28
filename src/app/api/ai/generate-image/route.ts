import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth/session";

export type AiImageStyle = "photo" | "editorial" | "3d" | "abstract" | "cinematic";
export type AiAspectRatio = "4:5" | "1:1" | "4:3" | "1.91:1" | "4:1";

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

const IMAGE_MODELS = [
  "gemini-3.1-flash-image",
  "gemini-2.5-flash-image",
  "gemini-3.1-flash-lite-image",
];

const STYLE_DIRECTIVES: Record<AiImageStyle, string> = {
  photo:
    "Editorial B2B lifestyle photography, shot on a full-frame 35mm lens, natural soft lighting, shallow depth of field, authentic modern business environment, crisp high-resolution realistic photo aesthetic, refined color grading.",
  editorial:
    "Modern editorial vector-inspired illustration, clean geometric shapes, refined business magazine style (similar to Notion / The Economist / Stripe editorial art), balanced color palette, subtle grain texture, crisp minimal composition.",
  "3d":
    "Clean minimalist 3D render, soft studio global illumination, smooth matte and frosted glass materials, subtle floating geometric metaphors representing business growth and technology, calm contemporary palette, ultra-clean composition.",
  abstract:
    "Sophisticated abstract corporate tech background, smooth layered gradients, subtle light ribbons, faint geometric glass textures, calm modern depth, generous open negative space ideal for clean typography overlays.",
  cinematic:
    "Moody high-contrast cinematic photography, deep slate and navy shadows, subtle directional rim lighting, refined atmospheric depth, sleek executive tone, strong dark tonal space ideal for bright white overlay text.",
};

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
}): string {
  const pieces = [
    params.scenePrompt.trim(),
    STYLE_DIRECTIVES[params.style],
    params.aspectRatio === "4:1" ? BANNER_COMPOSITION_RULE : "",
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

  const instruction = `You are a senior B2B art director designing a cohesive LinkedIn carousel background set.
Visual style: ${params.style}.
Overall post context: "${cleanSnippet(params.userPrompt || params.postContext?.title || params.postContext?.text, 300)}".

Slides:
${slideSummary}

Return ONLY a JSON array of exactly ${params.slides.length} concise English scene descriptions (one per slide).
Each description must depict a unique visual scene matching its slide while sharing ONE cohesive color palette, lighting mood, and aesthetic across the entire set.
Do NOT ask for any text, words, letters, numbers, or logos in the scenes.`;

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

      return NextResponse.json({
        success: true,
        images,
        usage: {
          used: nextUsed,
          limit: MAX_AI_ATTEMPTS_PER_POST,
          remaining: Math.max(0, MAX_AI_ATTEMPTS_PER_POST - nextUsed),
        },
      });
    }

    const baseScene = buildBaseContextPrompt(userPrompt, postContext);
    const finalPrompt = composeFinalPrompt({
      scenePrompt: baseScene,
      style,
      aspectRatio,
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
      promptUsed: baseScene,
    };

    const nextUsed = usedAttempts + 1;
    postAttemptsStore.set(limitKey, nextUsed);

    return NextResponse.json({
      success: true,
      images: [image],
      usage: {
        used: nextUsed,
        limit: MAX_AI_ATTEMPTS_PER_POST,
        remaining: Math.max(0, MAX_AI_ATTEMPTS_PER_POST - nextUsed),
      },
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
