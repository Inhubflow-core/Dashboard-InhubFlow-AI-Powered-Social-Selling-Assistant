// src/lib/ai/post-comment-generator.ts
// Generador de comentarios inteligentes y de alto relacionamiento para LinkedIn usando Google Gemini API
// Analiza el contenido real de la publicación del prospecto y genera una respuesta ejecutiva peer-to-peer calibrada.

export interface GenerateSmartCommentParams {
  postText: string;
  leadName?: string;
  company?: string;
  companyName?: string;
  valueProposition?: string;
  language?: string;
}

const CANDIDATE_MODELS = [
  "gemini-3.5-flash",
  "gemini-3.6-flash",
  "gemini-3-flash-preview",
  "gemini-flash-latest",
];

/**
 * Lee la publicación de LinkedIn de un prospecto y redacta un comentario de alto impacto relacional
 * Calibrado estrictamente entre 42 y 46 palabras (~240-275 caracteres) en 2 oraciones.
 */
export async function generateSmartPostComment(
  params: GenerateSmartCommentParams
): Promise<string | null> {
  const { postText, leadName, company, companyName, valueProposition } = params;
  const cleanPost = (postText || "").trim();

  if (!cleanPost || cleanPost.length < 20) {
    return null;
  }

  const apiKey = (process.env.GEMINI_API_KEY || "").trim();
  if (!apiKey) {
    console.warn("[AI Comment] GEMINI_API_KEY no está configurada en .env");
    return null;
  }

  const authorName = leadName ? leadName.split(" ")[0] : "el autor";

  const prompt = `Eres un estratega senior de Social Selling en LinkedIn y consultor B2B de alto nivel.
Tu objetivo es escribir un COMENTARIO DE ALTO IMPACTO Y VALOR para la publicación de un prospecto en LinkedIn (${authorName}${company ? ` de ${company}` : ""}).

DIRECTRICES CRUCIALES DE SOCIAL SELLING:
1. ANÁLISIS PROFUNDO: Identifica la idea central del autor y valida su tesis con criterio estratégico de negocio.
2. CERO CLICHÉS: Queda estrictamente prohibido usar frases vacías como "Excelente post", "Gran visión", "100% de acuerdo", "Muy interesante", "Totalmente alineado".
3. APORTE DE VALOR: Añade una perspectiva complementaria o una pregunta inteligente que invite a debatir de igual a igual (conversación peer-to-peer de nivel ejecutivo).
4. IDIOMA NATIVO: Responde en el MISMO IDIOMA de la publicación del prospecto (si está en portugués, responde en portugués fluido y profesional; si está en español, en español; si en inglés, en inglés).
5. LONGITUD ESTRICTA: Debe tener OBLIGATORIAMENTE entre 42 y 46 palabras (aproximadamente entre 230 y 275 caracteres con espacios), estructurado en exactamente 2 oraciones ágiles. Asegúrate de contar las palabras antes de responder para mantenerte estrictamente en el rango de 42 a 46 palabras.
6. FORMATO LIMPIO: NO incluyas hashtags, ni links, ni menciones con @, ni introducciones explicativas como "Aquí tienes el comentario:".
7. SALIDA: Devuelve ÚNICAMENTE el texto final del comentario listo para publicar en LinkedIn.
${
  valueProposition
    ? `\nPROPUESTA DE VALOR DEL USUARIO (${companyName || "nuestra empresa"}) — intégrala de forma sutil solo si aporta valor natural al tema (ZERO pitch directo):\n"""\n${valueProposition.slice(0, 700)}\n"""`
    : ""
}

PUBLICACIÓN DEL PROSPECTO:
"""
${cleanPost.slice(0, 1500)}
"""`;

  for (const model of CANDIDATE_MODELS) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;
      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0.5,
          },
        }),
      });

      if (response.ok) {
        const data = await response.json();
        const candidateText = data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
        if (candidateText && candidateText.length >= 25) {
          // Limpiar comillas iniciales o finales si el modelo las agregó
          const sanitized = candidateText.replace(/^["'«“]|["'»”]$/g, "").trim();
          return sanitized;
        }
      } else {
        const errDetail = await response.text();
        console.warn(`[AI Comment] Fallo en modelo ${model} (${response.status}):`, errDetail.slice(0, 150));
      }
    } catch (err) {
      console.warn(`[AI Comment] Excepción llamando a ${model}:`, err);
    }
  }

  return null;
}

export interface ValueCommentSuggestion {
  id: string;
  angle: "experience" | "complement" | "curiosity";
  angleLabel: string;
  text: string;
}

export interface GenerateValueCommentsParams {
  postText: string;
  authorName?: string;
  topic?: string;
  companyName?: string;
  valueProposition?: string;
  customFocus?: string;
  language?: string;
}

function inferPostLangSimple(text: string): "es" | "pt" | "en" {
  const lower = ` ${text.toLowerCase()} `;
  const ptHits = [" você ", " não ", " para ", " com ", " uma ", " mais ", " vendas ", " clientes "].filter((w) =>
    lower.includes(w)
  ).length;
  const enHits = [" the ", " and ", " with ", " your ", " that ", " sales ", " team ", " growth "].filter((w) =>
    lower.includes(w)
  ).length;
  const esHits = [" que ", " para ", " con ", " los ", " las ", " una ", " ventas ", " clientes "].filter((w) =>
    lower.includes(w)
  ).length;
  if (ptHits > esHits && ptHits >= enHits) return "pt";
  if (enHits > esHits && enHits > ptHits) return "en";
  return "es";
}

function buildFallbackValueComments(params: GenerateValueCommentsParams): ValueCommentSuggestion[] {
  const cleanPost = (params.postText || "").trim();
  const lang = (params.language as "es" | "pt" | "en") || inferPostLangSimple(cleanPost);
  const snippetTopic =
    (params.topic || "").trim() ||
    cleanPost
      .split(/[.!?\n]/)[0]
      .trim()
      .slice(0, 65) ||
    "este tema";
  const comp = (params.companyName || "nuestro equipo").trim();

  if (lang === "en") {
    return [
      {
        id: "val-exp",
        angle: "experience",
        angleLabel: "Experiencia práctica",
        text: `What stood out to me about ${snippetTopic} is how often execution breaks down in the day-to-day workflow, not the strategy itself.\n\nWhen we help teams structure this at ${comp}, simplifying the first two steps usually unlocks the biggest jump in consistency.`,
      },
      {
        id: "val-comp",
        angle: "complement",
        angleLabel: "La pieza que falta",
        text: `Strong angle on ${snippetTopic}. The missing piece many teams overlook is measuring signal quality before scaling volume.\n\nAt ${comp} we've seen that tightening that filter early saves weeks of wasted effort later.`,
      },
      {
        id: "val-cur",
        angle: "curiosity",
        angleLabel: "Perspectiva y debate",
        text: `The point you raised around ${snippetTopic} hits a nerve we see constantly with B2B teams.\n\nIn your experience, what has been the hardest bottleneck to fix first: process clarity or team adoption?`,
      },
    ];
  }

  if (lang === "pt") {
    return [
      {
        id: "val-exp",
        angle: "experience",
        angleLabel: "Experiencia práctica",
        text: `O ponto sobre ${snippetTopic} reflete exatamente o que vemos na prática: raramente o problema é falta de esforço, e sim falta de cadência clara.\n\nQuando estruturamos isso na ${comp}, ajustar os dois primeiros passos já muda completamente a consistência dos resultados.`,
      },
      {
        id: "val-comp",
        angle: "complement",
        angleLabel: "La pieza que falta",
        text: `Ótima leitura sobre ${snippetTopic}. Um detalhe que muita gente ignora é validar a qualidade do sinal antes de aumentar o volume.\n\nNa ${comp} percebemos que esse filtro inicial evita semanas de trabalho sem retorno.`,
      },
      {
        id: "val-cur",
        angle: "curiosity",
        angleLabel: "Perspectiva y debate",
        text: `Esse ponto sobre ${snippetTopic} toca em um gargalo bem comum nas operações B2B hoje.\n\nNa sua visão, o que pesa mais para destravar isso rápido: clareza no processo ou disciplina do time no dia a dia?`,
      },
    ];
  }

  return [
    {
      id: "val-exp",
      angle: "experience",
      angleLabel: "Experiencia práctica",
      text: `Lo que planteas sobre ${snippetTopic} se repite mucho en la práctica: casi nunca falla la intención, sino la falta de un sistema repetible detrás.\n\nCuando trabajamos esto desde ${comp}, ordenar los primeros dos pasos del flujo suele ser lo que destraba la consistencia.`,
    },
    {
      id: "val-comp",
      angle: "complement",
      angleLabel: "La pieza que falta",
      text: `Muy buen punto sobre ${snippetTopic}. La pieza que muchos pasan por alto es filtrar la calidad de la señal antes de intentar escalar el volumen.\n\nEn ${comp} hemos visto que ajustar ese criterio al inicio ahorra semanas de esfuerzo sin retorno.`,
    },
    {
      id: "val-cur",
      angle: "curiosity",
      angleLabel: "Perspectiva y debate",
      text: `Eso que mencionas de ${snippetTopic} toca justo el cuello de botella que más frena a los equipos B2B hoy.\n\nEn tu experiencia, qué cuesta más resolver primero: la claridad del proceso o la constancia diaria del equipo?`,
    },
  ];
}

/**
 * Genera 3 comentarios de valor estilo micro-contenido (Lara Acosta) que conectan
 * con el post real e integran sutilmente la propuesta de valor del workspace para generar curiosidad.
 */
export async function generateValueCommentSuggestions(
  params: GenerateValueCommentsParams
): Promise<ValueCommentSuggestion[]> {
  const cleanPost = (params.postText || "").trim();
  if (!cleanPost || cleanPost.length < 10) {
    return buildFallbackValueComments(params);
  }

  const apiKey = (process.env.GEMINI_API_KEY || "").trim();
  if (!apiKey) {
    console.warn("[AI Value Comments] GEMINI_API_KEY no configurada; usando borradores de respaldo.");
    return buildFallbackValueComments(params);
  }

  const authorName = params.authorName ? params.authorName.trim() : "el autor";
  const companyName = (params.companyName || "nuestra empresa").trim();
  const valueProp = (params.valueProposition || "").trim();
  const customFocus = (params.customFocus || "").trim();

  const prompt = `Eres un estratega experto en marca personal y Social Selling en LinkedIn (metodología de micro-contenido estilo Lara Acosta).
Tu misión es redactar 3 opciones de COMENTARIO DE ALTO VALOR para una publicación de LinkedIn de ${authorName}${params.topic ? ` sobre "${params.topic}"` : ""}.

REGLAS ESTRICTAS:
1. CONEXIÓN REAL CON EL POST: Toma una idea, dato o frase concreta del texto del post. Demuestra que lo leíste de verdad.
2. PROPUESTA DE VALOR SUTIL (CURIOSIDAD, ZERO PITCH): Integra de forma natural y sutil lo que resuelve la empresa del usuario ("${companyName}"), desde la experiencia práctica ("En nuestro día a día ayudando a...", "Lo vemos mucho cuando...", "Desde ${companyName} solemos ver..."), SIN vender, SIN pedir reunión, SIN links, SIN hashtags y SIN menciones con @.
3. CERO CLICHÉS DE IA: Prohibido empezar o usar frases vacías como "Excelente post", "Gran aporte", "Totalmente de acuerdo", "Muy interesante", "Gracias por compartir", "100% alineado", "Me encantó".
4. FORMATO HUMANO Y ESCANEABLE: Cada comentario debe tener entre 2 y 4 líneas cortas (35 a 65 palabras), tono conversacional cercano y ejecutivo (peer-to-peer).
5. IDIOMA NATIVO: Escribe en el MISMO IDIOMA exacto del post original.
6. 3 ÁNGULOS DISTINTOS:
   - "experience": Aporta un aprendizaje práctico o caso real vivido desde la propuesta de valor.
   - "complement": Valida la tesis del autor y suma "la pieza táctica que falta" ligada al problema que resuelve la propuesta de valor.
   - "curiosity": Comparte una perspectiva aguda y cierra con una pregunta inteligente que invite al autor y a otros lectores a responder (y visitar el perfil).
${customFocus ? `7. MATIZ DEL USUARIO: Ten muy en cuenta esta indicación del usuario: "${customFocus}"` : ""}

PROPUESTA DE VALOR DE LA EMPRESA DEL USUARIO (${companyName}):
"""
${valueProp.slice(0, 1200)}
"""

TEXTO DEL POST EN LINKEDIN:
"""
${cleanPost.slice(0, 1800)}
"""

Devuelve ÚNICAMENTE un JSON válido (sin markdown, sin \`\`\`json) con esta estructura exacta:
{
  "suggestions": [
    { "angle": "experience", "angleLabel": "Experiencia práctica", "text": "..." },
    { "angle": "complement", "angleLabel": "La pieza que falta", "text": "..." },
    { "angle": "curiosity", "angleLabel": "Perspectiva y debate", "text": "..." }
  ]
}`;

  for (const model of CANDIDATE_MODELS) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;
      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(15000),
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0.7,
            responseMimeType: "application/json",
          },
        }),
      });

      if (!response.ok) continue;
      const data = await response.json();
      const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
      if (!rawText) continue;

      const cleanedJson = rawText
        .replace(/^```json\s*/i, "")
        .replace(/^```\s*/i, "")
        .replace(/```$/i, "")
        .trim();
      const parsed = JSON.parse(cleanedJson) as {
        suggestions?: Array<{ angle?: string; angleLabel?: string; text?: string }>;
      };
      const list = Array.isArray(parsed?.suggestions) ? parsed.suggestions : [];
      const normalized: ValueCommentSuggestion[] = list
        .filter((item) => typeof item?.text === "string" && item.text.trim().length >= 20)
        .slice(0, 3)
        .map((item, idx) => {
          const angle =
            item.angle === "complement" || item.angle === "curiosity" ? item.angle : "experience";
          const defaultLabels: Record<ValueCommentSuggestion["angle"], string> = {
            experience: "Experiencia práctica",
            complement: "La pieza que falta",
            curiosity: "Perspectiva y debate",
          };
          return {
            id: `val-${angle}-${idx}`,
            angle,
            angleLabel: (item.angleLabel || defaultLabels[angle]).trim(),
            text: item.text!.replace(/^["'«“]|["'»”]$/g, "").trim(),
          };
        });

      if (normalized.length > 0) {
        return normalized;
      }
    } catch (err) {
      console.warn(`[AI Value Comments] Error con modelo ${model}:`, err instanceof Error ? err.message : err);
    }
  }

  return buildFallbackValueComments(params);
}

export interface GenerateSmartCommentReplyParams {
  commentText: string;
  postTitle?: string;
  leadName?: string;
  company?: string;
  companyName?: string;
  valueProposition?: string;
  language?: string;
}

/**
 * Genera una respuesta breve y humana para responder directamente al comentario
 * que dejó un prospecto en una publicación ajena de LinkedIn (calentamiento orgánico).
 */
export async function generateSmartCommentReply(
  params: GenerateSmartCommentReplyParams
): Promise<string | null> {
  const cleanComment = (params.commentText || "").trim();
  if (!cleanComment || cleanComment.length < 20) {
    return null;
  }

  const apiKey = (process.env.GEMINI_API_KEY || "").trim();
  if (!apiKey) {
    return null;
  }

  const firstName = params.leadName ? params.leadName.split(" ")[0] : "";
  const companyCtx = params.company ? ` (${params.company})` : "";
  const valuePropBlock = params.valueProposition
    ? `\nPROPUESTA DE VALOR DEL USUARIO (${params.companyName || "nuestro equipo"}) — conéctala muy sutilmente desde la experiencia práctica sin vender ni pedir reunión:\n"""\n${params.valueProposition.slice(0, 700)}\n"""`
    : "";

  const prompt = `Eres un profesional B2B conversando de igual a igual en los comentarios de LinkedIn.
Tu objetivo es RESPONDER directamente al comentario que dejó ${firstName || "este profesional"}${companyCtx} en una publicación${params.postTitle ? ` sobre "${params.postTitle}"` : ""}.

REGLAS ESTRICTAS:
1. CONCORDAR Y APORTAR: Valida un punto concreto de lo que comentó (demuestra que lo leíste) y suma un matiz práctico breve.
2. CERO CLICHÉS: Prohibido usar "Excelente comentario", "Totalmente de acuerdo", "Muy buen punto", "Gran aporte", "100%".
3. SUTIL Y NATURAL (ZERO PITCH): Si encaja naturalmente, deja entrever lo que resuelve la propuesta de valor sin vender, sin links, sin hashtags y sin @.
4. LONGITUD BREVE: Entre 22 y 45 palabras (1 a 2 oraciones naturales, tono humano cercano).
5. IDIOMA NATIVO: Responde en el MISMO IDIOMA exacto del comentario del prospecto.
6. SALIDA: Devuelve ÚNICAMENTE el texto de la respuesta, sin comillas ni prefijos.
${valuePropBlock}

COMENTARIO DEL PROSPECTO:
"""
${cleanComment.slice(0, 1000)}
"""`;

  for (const model of CANDIDATE_MODELS) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;
      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(12000),
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.6 },
        }),
      });
      if (!response.ok) continue;
      const data = await response.json();
      const text = data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
      if (text && text.length >= 20) {
        return text.replace(/^["'«“]|["'»”]$/g, "").trim();
      }
    } catch {
      // Intentar siguiente modelo
    }
  }

  return null;
}

export interface GenerateContextualDmParams {
  dmStage: "dm1" | "dm2" | "dm3";
  leadName: string;
  company?: string;
  topic?: string;
  leadCommentText?: string;
  sourceAuthorName?: string;
  warmupSummary?: string;
  companyName?: string;
  valueProposition?: string;
  fallbackTemplate: string;
  language?: string;
}

/**
 * Redacta DM 1 (reconexión cálida sin preguntas), DM 2 (pregunta de diagnóstico)
 * o DM 3 (propuesta de valor + CTA suave) usando la propuesta de valor del workspace.
 */
export async function generateContextualSequenceDm(
  params: GenerateContextualDmParams
): Promise<string | null> {
  const apiKey = (process.env.GEMINI_API_KEY || "").trim();
  if (!apiKey) return null;

  const firstName = (params.leadName || "").trim().split(/\s+/)[0] || "Hola";
  const langLabel =
    params.language === "en" ? "inglés" : params.language === "pt" ? "portugués" : "español";

  const stageRules: Record<GenerateContextualDmParams["dmStage"], string> = {
    dm1: `ETAPA: DM 1 — RECONEXIÓN CÁLIDA (0% VENTA, 0 PREGUNTAS).
- Conecta en 1 frase con el comentario o publicación previa del prospecto${params.warmupSummary ? ` (${params.warmupSummary})` : ""}.
- Cierra ÚNICAMENTE con una frase amable de bienvenida tipo "¡Qué gusto que ahora estemos conectados!".
- ESTRICTAMENTE PROHIBIDO hacer preguntas (NO uses signos de interrogación "?"), prohibido ofrecer demos, enlaces o vender.
- Máximo 35 palabras.`,
    dm2: `ETAPA: DM 2 — PREGUNTA DE DIAGNÓSTICO.
- Saludo breve con el nombre (${firstName}) + 1 SOLA pregunta directa y amigable de diagnóstico para saber si sufre el dolor específico que resuelve la propuesta de valor.
- NO menciones producto, precio ni pidas reunión todavía.
- Máximo 40 palabras.`,
    dm3: `ETAPA: DM 3 — PROPUESTA DE VALOR + CTA SUAVE.
- Conecta brevemente el dolor/tema con lo que resuelve ${params.companyName || "nuestro equipo"}.
- Ofrece enviarle un enlace breve (VSL / presentación / página de producto) o coordinar 15 min, pidiendo permiso sin presión.
- Máximo 55 palabras.`,
  };

  const prompt = `Eres un asesor B2B escribiendo un mensaje directo humano y breve en LinkedIn para ${firstName}${params.company ? ` (${params.company})` : ""}.

${stageRules[params.dmStage]}

CONTEXTO DEL PROSPECTO:
- Tema / Señal: ${params.topic || "Social Selling / Negocio"}
- Autor del post original (si aplica): ${params.sourceAuthorName || "N/A"}
- Comentario previo del prospecto (si aplica): ${params.leadCommentText ? `"${params.leadCommentText.slice(0, 350)}"` : "N/A"}

PROPUESTA DE VALOR DEL USUARIO (${params.companyName || "nuestro equipo"}):
"""
${(params.valueProposition || "").slice(0, 900)}
"""

PLANTILLA BASE DE REFERENCIA:
"""
${params.fallbackTemplate}
"""

REGLAS GENERALES:
- Escribe en ${langLabel} natural y cercano.
- Cero frases robóticas, cero hashtags, cero comillas envolventes.
- Devuelve ÚNICAMENTE el texto final del mensaje listo para enviar.`;

  for (const model of CANDIDATE_MODELS) {
    try {
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;
      const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(12000),
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: prompt }] }],
          generationConfig: { temperature: 0.55 },
        }),
      });
      if (!response.ok) continue;
      const data = await response.json();
      const raw = data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
      if (!raw || raw.length < 15) continue;
      const cleaned = raw.replace(/^["'«“]|["'»”]$/g, "").trim();
      // Garantía dura: DM1 nunca debe llevar signos de interrogación
      if (params.dmStage === "dm1" && cleaned.includes("?")) {
        continue;
      }
      return cleaned;
    } catch {
      // Probar siguiente modelo
    }
  }

  return null;
}
