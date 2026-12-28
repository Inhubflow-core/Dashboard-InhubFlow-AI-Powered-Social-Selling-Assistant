import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth/session";
import { UnipileClient } from "@/lib/unipile/client";

export async function POST(req: NextRequest) {
  const auth = await requireAuth(req);
  if (!auth.ok) return auth.response;

  try {
    const body = await req.json().catch(() => ({}));
    const accountId = String(body?.accountId || "").trim();
    const identifier = String(body?.identifier || "me").trim();
    const manualSamples: string[] = Array.isArray(body?.manualSamples)
      ? body.manualSamples
          .map((s: unknown) => String(s || "").trim())
          .filter((s: string) => s.length >= 25)
      : [];

    const samples: string[] = [...manualSamples];

    if (accountId) {
      try {
        const unipile = new UnipileClient();
        const posts = await unipile.getUserPosts({
          account_id: accountId,
          identifier: identifier || "me",
          limit: 12,
        });
        for (const p of posts || []) {
          const text = String((p as any)?.text || (p as any)?.content || "").trim();
          if (text.length >= 30) {
            samples.push(text.slice(0, 1200));
          }
        }
      } catch (err) {
        console.warn("[analyze-voice] No se pudieron leer posts desde Unipile:", err);
      }
    }

    if (samples.length === 0) {
      return NextResponse.json(
        {
          success: false,
          error:
            "No encontramos posts recientes en tu cuenta de LinkedIn. Pega 2 o 3 posts tuyos en el cuadro manual para clonar tu voz.",
        },
        { status: 400 }
      );
    }

    const apiKey = (
      process.env.GEMINI_API_KEY ||
      process.env.GOOGLE_GENERATIVE_AI_API_KEY ||
      process.env.GOOGLE_API_KEY ||
      ""
    ).trim();
    if (!apiKey) {
      return NextResponse.json(
        {
          success: false,
          error: "Falta configurar GEMINI_API_KEY para analizar tu estilo.",
        },
        { status: 500 }
      );
    }

    const model = process.env.GEMINI_MODEL || "gemini-2.5-flash";
    const joinedSamples = samples
      .slice(0, 12)
      .map((s, idx) => `--- POST ${idx + 1} ---\n${s}`)
      .join("\n\n");

    const instruction = `Analiza el estilo de escritura real del siguiente autor en LinkedIn y extrae su "ADN de Voz" para replicarlo fielmente en futuros posts.

${joinedSamples}

Responde EXCLUSIVAMENTE con un objeto JSON válido (sin markdown extra) en español con esta estructura exacta:
{
  "toneSummary": "Resumen en 1-2 frases de su tono, actitud y cercanía con la audiencia",
  "structureStyle": "Cómo abre sus posts (gancho), longitud de líneas, uso de saltos de línea, listas y cómo cierra",
  "vocabularySignature": "Expresiones, palabras recurrentes, ritmo o jerga profesional característica",
  "emojiPolicy": "Cómo usa emojis (ninguno, pocos estratégicos, frecuentes) y qué tipo",
  "avoidList": "Qué cosas NO encajan con su voz y deben evitarse"
}`;

    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: instruction }] }],
          generationConfig: {
            temperature: 0.3,
            responseMimeType: "application/json",
          },
        }),
      }
    );

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new Error(`Error analizando voz (${res.status}): ${errText.slice(0, 160)}`);
    }

    const data = await res.json();
    const rawJson = String(data?.candidates?.[0]?.content?.parts?.[0]?.text || "{}")
      .replace(/```json/gi, "")
      .replace(/```/g, "")
      .trim();
    const parsed = JSON.parse(rawJson);

    return NextResponse.json({
      success: true,
      dna: {
        toneSummary: String(parsed?.toneSummary || "Directo, profesional y cercano.").trim(),
        structureStyle: String(
          parsed?.structureStyle || "Frases cortas, buen espacio en blanco y cierre con pregunta."
        ).trim(),
        vocabularySignature: String(parsed?.vocabularySignature || "").trim(),
        emojiPolicy: String(parsed?.emojiPolicy || "Mínimo y estratégico (0–2 por post)").trim(),
        avoidList: String(
          parsed?.avoidList || "Evitar clichés de IA y lenguaje de anuncio genérico."
        ).trim(),
        samplePostsCount: Math.min(samples.length, 12),
      },
    });
  } catch (err) {
    console.error("[analyze-voice] Error:", err);
    return NextResponse.json(
      {
        success: false,
        error: err instanceof Error ? err.message : "No se pudo analizar el estilo de voz.",
      },
      { status: 500 }
    );
  }
}
