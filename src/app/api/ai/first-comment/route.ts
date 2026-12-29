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

    const fallbackComment =
      "Un dato extra que dejé fuera para no alargar el post: la parte que más cuesta no es empezar, sino sostener el hábito dos semanas seguidas. ¿A ti qué te frena más hoy?";

    const apiKey = (
      process.env.GEMINI_API_KEY ||
      process.env.GOOGLE_GENERATIVE_AI_API_KEY ||
      process.env.GOOGLE_API_KEY ||
      ""
    ).trim();

    if (!apiKey) {
      return NextResponse.json({ ok: true, comment: fallbackComment, source: "fallback" });
    }

    const model = process.env.GEMINI_MODEL || "gemini-2.5-flash";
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

    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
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
      return NextResponse.json({ ok: true, comment: fallbackComment, source: "fallback" });
    }

    const data = await res.json();
    const raw = String(data?.candidates?.[0]?.content?.parts?.[0]?.text || "")
      .replace(/^["'«“]|["'»”]$/g, "")
      .trim();

    return NextResponse.json({
      ok: true,
      comment: raw.length >= 15 ? raw : fallbackComment,
      source: raw.length >= 15 ? "gemini" : "fallback",
    });
  } catch (err) {
    console.error("[first-comment] Error:", err);
    return NextResponse.json(
      { ok: false, error: err instanceof Error ? err.message : "No se pudo sugerir el primer comentario." },
      { status: 500 }
    );
  }
}
