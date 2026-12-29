import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth/session";

export async function POST(req: NextRequest) {
  const auth = await requireAuth(req);
  if (!auth.ok) return auth.response;

  try {
    const body = await req.json().catch(() => ({}));
    const postContent = String(body?.postContent || "").trim();
    const topic = String(body?.topic || "").trim();

    if (postContent.length < 15) {
      return NextResponse.json(
        { ok: false, error: "Escribe primero un poco de tu post para poder sugerir el primer comentario." },
        { status: 400 }
      );
    }

    const fallbackComments = {
      es: "Un dato extra que dejé fuera para no alargar el post: la parte que más cuesta no es empezar, sino sostener el hábito dos semanas seguidas. ¿A ti qué te frena más hoy?",
      pt: "Um detalhe extra que deixei de fora para não alongar o post: o mais difícil não é começar, mas manter a consistência por duas semanas seguidas. O que mais te trava hoje?",
      en: "One extra note I left out to keep the post short: the hardest part isn't starting, it's staying consistent for two straight weeks. What's holding you back most right now?",
    };

    const detectFallbackLang = (text: string): "es" | "pt" | "en" => {
      const lower = ` ${text.toLowerCase()} `;
      const ptScore = [" não ", " você ", " com ", " para ", " uma ", " mais ", " isso ", " também ", " são "].filter((w) =>
        lower.includes(w)
      ).length;
      const esScore = [" que ", " con ", " para ", " una ", " más ", " esto ", " también ", " pero ", " qué "].filter((w) =>
        lower.includes(w)
      ).length;
      const enScore = [" the ", " and ", " with ", " that ", " this ", " your ", " from ", " have ", " about "].filter((w) =>
        lower.includes(w)
      ).length;
      if (ptScore > esScore && ptScore > enScore) return "pt";
      if (enScore > esScore && enScore > ptScore) return "en";
      return "es";
    };

    const fallbackComment = fallbackComments[detectFallbackLang(postContent)];

    const apiKey = (
      process.env.GEMINI_API_KEY ||
      process.env.GOOGLE_GENERATIVE_AI_API_KEY ||
      process.env.GOOGLE_API_KEY ||
      ""
    ).trim();

    if (!apiKey) {
      return NextResponse.json({ ok: true, comment: fallbackComment, source: "fallback" });
    }

    const primaryModel = (process.env.GEMINI_MODEL || "gemini-2.5-flash").trim();
    const modelsToTry = Array.from(new Set([primaryModel, "gemini-2.5-flash", "gemini-2.0-flash"]));
    const prompt = `Eres un estratega de crecimiento en LinkedIn. El autor acaba de redactar el siguiente post${
      topic ? ` sobre "${topic}"` : ""
    } y necesita un PRIMER COMENTARIO PROPIO (auto-comentario) para publicarlo justo debajo de su post.

Objetivo estratégico: abrir un sub-hilo de conversación (una respuesta a un comentario empuja mucho el alcance en LinkedIn) aportando UN detalle extra, una mini-anécdota, un matiz honesto o una pregunta corta que invite a debatir.

Reglas estrictas:
- Responde en el MISMO IDIOMA del post.
- Entre 25 y 55 palabras, en 2 frases ágiles.
- Sin comillas alrededor, sin hashtags, sin clichés vacíos, sin introducciones tipo "Aquí tienes:".
- Devuelve únicamente el texto listo para publicar.

POST DEL AUTOR:
"""
${postContent.slice(0, 1800)}
"""`;

    for (const model of modelsToTry) {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 6000);
      try {
        const res = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            signal: controller.signal,
            body: JSON.stringify({
              contents: [{ role: "user", parts: [{ text: prompt }] }],
              generationConfig: {
                temperature: 0.6,
                maxOutputTokens: 160,
              },
            }),
          }
        );

        if (!res.ok) {
          continue;
        }

        const data = await res.json();
        const raw = String(data?.candidates?.[0]?.content?.parts?.[0]?.text || "")
          .replace(/^["'«“]|["'»”]$/g, "")
          .trim();

        if (raw.length >= 15) {
          return NextResponse.json({
            ok: true,
            comment: raw,
            source: "gemini",
            model,
          });
        }
      } catch (attemptErr) {
        console.warn(`[first-comment] Model ${model} failed:`, attemptErr);
      } finally {
        clearTimeout(timeoutId);
      }
    }

    return NextResponse.json({ ok: true, comment: fallbackComment, source: "fallback" });
  } catch (err) {
    console.error("[first-comment] Error:", err);
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "No se pudo sugerir el primer comentario." },
      { status: 500 }
    );
  }
}
