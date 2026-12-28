import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth/session";

export async function POST(req: NextRequest) {
  const auth = await requireAuth(req);
  if (!auth.ok) return auth.response;

  try {
    const body = await req.json().catch(() => ({}));
    const roleOrNiche = String(body?.roleOrNiche || "").trim();
    const targetAudience = String(body?.targetAudience || "").trim();
    const coreOffer = String(body?.coreOffer || "").trim();
    const proofMetrics = String(body?.proofMetrics || "").trim();
    const uniqueMethod = String(body?.uniqueMethod || "").trim();
    const language = String(body?.language || "es").toLowerCase();

    if (!roleOrNiche && !coreOffer && !targetAudience) {
      return NextResponse.json(
        {
          success: false,
          error: "Completa al menos tu nicho, audiencia objetivo o propuesta de valor.",
        },
        { status: 400 }
      );
    }

    const apiKey = process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) {
      return NextResponse.json(
        {
          success: false,
          error: "Falta configurar GEMINI_API_KEY en el servidor.",
        },
        { status: 500 }
      );
    }

    const langLabel = language.startsWith("pt")
      ? "Portugués brasileño natural y persuasivo"
      : language.startsWith("en")
      ? "Inglés profesional natural y directo"
      : "Español profesional natural y directo";

    const model = process.env.GEMINI_MODEL || "gemini-2.5-flash";
    const prompt = `Eres un estratega senior de marca personal en LinkedIn. Tu misión es convertir el perfil de este usuario en una **landing page de alta conversión** (no un CV corporativo), aplicando la fórmula: **Prueba + Promesa + Para quién**.

Datos del usuario:
- Rol / Nicho: ${roleOrNiche || "No especificado"}
- Audiencia ideal (ICP): ${targetAudience || "No especificado"}
- Oferta / Transformación principal: ${coreOffer || "No especificado"}
- Prueba social / Resultados / Métricas: ${proofMetrics || "No especificado"}
- Método o sistema propio (opcional): ${uniqueMethod || "No especificado"}

Idioma obligatorio de salida: ${langLabel}.

Responde EXCLUSIVAMENTE con un objeto JSON válido con esta estructura exacta:
{
  "headlines": [
    { "label": "Autoridad + Prueba", "text": "Titular <= 220 caracteres con Prueba + Promesa + Para quién" },
    { "label": "Directo a Beneficio", "text": "Titular <= 220 caracteres orientado a resultado medible" },
    { "label": "Conversacional / Marca", "text": "Titular <= 220 caracteres claro, humano y memorable" }
  ],
  "bannerCopy": {
    "headline": "Frase corta de alto impacto para Banner LinkedIn 1584x396 (máx 7 palabras)",
    "subtitle": "Subtítulo claro explicando para quién y qué resultado logras (máx 14 palabras)",
    "cta": "Llamado a la acción breve (máx 5 palabras)"
  },
  "aboutSection": "Texto completo para la sección 'Acerca de' estructurado como landing page: gancho del dolor, historia breve/credibilidad, método en 3 pasos con viñetas, prueba social y CTA final.",
  "featuredIdeas": [
    { "title": "Idea destacada 1", "description": "Qué poner en Destacados (recurso gratuito, caso de éxito o agenda)" },
    { "title": "Idea destacada 2", "description": "Segundo elemento clave para convertir visitantes en leads" },
    { "title": "Idea destacada 3", "description": "Tercer elemento para reforzar autoridad" }
  ]
}`;

    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0.6,
            responseMimeType: "application/json",
          },
        }),
      }
    );

    if (!res.ok) {
      const errText = await res.text().catch(() => "");
      throw new Error(`Error generando optimización (${res.status}): ${errText.slice(0, 160)}`);
    }

    const data = await res.json();
    const rawText = String(data?.candidates?.[0]?.content?.parts?.[0]?.text || "{}");
    const parsed = JSON.parse(rawText);

    return NextResponse.json({
      success: true,
      result: {
        headlines: Array.isArray(parsed?.headlines) ? parsed.headlines.slice(0, 3) : [],
        bannerCopy: parsed?.bannerCopy || { headline: "", subtitle: "", cta: "" },
        aboutSection: String(parsed?.aboutSection || ""),
        featuredIdeas: Array.isArray(parsed?.featuredIdeas) ? parsed.featuredIdeas.slice(0, 3) : [],
      },
    });
  } catch (err) {
    console.error("[optimize-profile] Error:", err);
    return NextResponse.json(
      {
        success: false,
        error: err instanceof Error ? err.message : "No se pudo optimizar el perfil.",
      },
      { status: 500 }
    );
  }
}
