import { requireAuth } from "@/lib/auth/session";
import { INITIAL_KNOWLEDGE_SOURCES } from "@/lib/sdr/knowledge-data";
import { NextResponse } from "next/server";

export async function POST(req: Request) {
  const auth = await requireAuth(req);
  if (!auth.ok) return auth.response;

  try {
    const body = await req.json().catch(() => ({}));
    const {
      hook = "",
      originalContent = "",
      topic = "Social Selling B2B",
      format = "text",
      leadMagnetKeyword = "SISTEMA",
      tone = "Autoridad B2B directa y conversacional",
      targetLanguage = "es",
      includeLeadMagnet = false,
      knowledgeSources = null,
      voiceDna = null,
      contentAngle = "auto",
      haloReference = "",
    } = body;

    const normalizedLang = String(targetLanguage || "es").toLowerCase().startsWith("pt")
      ? "pt"
      : String(targetLanguage || "es").toLowerCase().startsWith("en")
      ? "en"
      : "es";
    const targetLangLabel =
      normalizedLang === "pt"
        ? "Portugués brasileño natural, profesional y persuasivo"
        : normalizedLang === "en"
        ? "Inglés profesional natural, directo y persuasivo"
        : "Español profesional natural y persuasivo";

    // 1. Integración Inteligente de la Base de Conocimiento (RAG Multi-Tenant para SaaS)
    const safeTopic = String(topic || "Social Selling B2B");
    const safeOriginalContent = String(originalContent || "");
    const safeHookInput = String(hook || "");
    const hasCustomKnowledge = Array.isArray(knowledgeSources) && knowledgeSources.length > 0;
    let ragContext = "";
    if (hasCustomKnowledge) {
      ragContext = knowledgeSources
        .map(
          (k: any) =>
            `### [DOCUMENTO ${k.category?.toUpperCase() || "OFICIAL"} DE LA EMPRESA]: ${k.title}\n${k.content}`
        )
        .join("\n\n");
    } else if (safeTopic.toLowerCase().includes("social selling") || safeTopic.toLowerCase().includes("b2b outbound")) {
      // Solo inyectar demo de InhubFlow si el tema es explícitamente Social Selling / Outreach B2B
      ragContext = INITIAL_KNOWLEDGE_SOURCES.filter((k) => k.status === "approved")
        .map(
          (k: any) =>
            `### [DOCUMENTO ${k.category?.toUpperCase() || "OFICIAL"}]: ${k.title}\n${k.content}`
        )
        .join("\n\n");
    }

    const cleanTopic = safeTopic.trim() || "Tendencias y Negocios";
    const cleanTopicWords = cleanTopic.split(/\s+/).filter(Boolean);
    const topicTag = cleanTopic.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-zA-Z0-9]/g, "");

    const voiceBlock =
      voiceDna && voiceDna.enabled
        ? `\nADN DE VOZ Y MEMORIA PERSONAL DEL AUTOR (SIGUE ESTO ESTRICTAMENTE PARA QUE SUENE 100% A ÉL/ELLA):
${voiceDna.toneSummary ? `- Tono y personalidad: ${voiceDna.toneSummary}` : ""}
${voiceDna.structureStyle ? `- Estructura y ritmo: ${voiceDna.structureStyle}` : ""}
${voiceDna.vocabularySignature ? `- Vocabulario y expresiones características: ${voiceDna.vocabularySignature}` : ""}
${voiceDna.emojiPolicy ? `- Uso de emojis: ${voiceDna.emojiPolicy}` : ""}
${voiceDna.avoidList ? `- Evitar estrictamente: ${voiceDna.avoidList}` : ""}
${
  Array.isArray(voiceDna.personalStories) && voiceDna.personalStories.length > 0
    ? `- Historias / casos reales del autor (puedes inspirarte en ellos de forma natural si encajan):\n${voiceDna.personalStories
        .slice(0, 6)
        .map((s: string) => `  • ${s}`)
        .join("\n")}`
    : ""
}\n`
        : "";

    const haloTarget = String(haloReference || "").trim();
    const ANGLE_DIRECTIVES: Record<string, string> = {
      auto: "",
      "pain-cost":
        "ÁNGULO ANTI-FATIGA (Costo de no actuar): Enfoca la historia y la lección en lo que el cliente pierde cada semana por quedarse quieto (tiempo, oportunidades, dinero y foco), contrastándolo con una solución concreta.",
      "before-after":
        "ÁNGULO ANTI-FATIGA (Antes vs. Después): Estructura la historia como una transformación clara (cómo era antes → qué cambió → resultado concreto y línea de tiempo realista).",
      "failure-lesson":
        "ÁNGULO ANTI-FATIGA (Error real / Aprendizaje): Empieza con una equivocación o tropiezo honesto y cercano que le ocurra también a la audiencia, y convierte esa lección en pasos accionables.",
      "halo-effect": `ÁNGULO EFECTO HALO (Referente/Marca): Analiza lo que hace bien ${
        haloTarget || "una marca o referente líder en B2B"
      } en este tema, extrae 3 principios prácticos y adáptalos para el cliente ideal sin sonar a fanatismo ni copiar literalmente.`,
      "real-urgency":
        "ÁNGULO ANTI-FATIGA (Urgencia real / Acción hoy): Muestra por qué esperar al próximo trimestre cuesta caro y da una razón genuina y clara para aplicar este paso o revisar la oferta ahora.",
    };
    const angleDirective = ANGLE_DIRECTIVES[String(contentAngle)] || "";

    const systemPrompt = `Eres un Master Copywriter en LinkedIn especializado en el framework SLAY (Story → Lesson → Actionable advice → You) y en formato visual ultra-escaneable de alto engagement.
Tu misión es crear una publicación 100% ORIGINAL inspirada en el ángulo del post de referencia, pero completamente adaptada al CONTEXTO DE LA EMPRESA, PROPUESTA DE VALOR E INDUSTRIA DEL CLIENTE: "${cleanTopic}".${voiceBlock}${
      angleDirective ? `\n${angleDirective}\n` : ""
    }

${
  ragContext
    ? `CONTEXTO REAL Y PROPUESTA DE VALOR DE LA EMPRESA DEL USUARIO (RAG - ÚSALO COMO BASE PRINCIPAL):
${ragContext}

INSTRUCCIÓN CLAVE DE NEGOCIO: Conecta la historia y la lección con el problema real que resuelve la empresa del usuario, su propuesta de valor y su cliente ideal, sin sonar a anuncio publicitario.`
    : `INSTRUCCIÓN CLAVE DE NEGOCIO: El usuario opera en "${cleanTopic}". Redacta desde la voz de un fundador o especialista en "${cleanTopic}", aportando perspectiva real y lecciones prácticas para sus clientes ideales.`
}

ESTRUCTURA OBLIGATORIA — FRAMEWORK SLAY (4 PARTES):
1. S — Story (Historia / Situación real): Empieza en las primeras 2–3 líneas con un gancho fuerte que frene el scroll antes del "ver más": una situación real con un cliente, un error concreto o un insight vivido.
2. L — Lesson (Lección clara): Extrae cuál fue el problema real detrás de la historia y cuál es la lección clave que aprendiste (en 1–2 frases contundentes).
3. A — Actionable advice (Consejo accionable): Da de 3 a 5 pasos, reglas o tácticas concretas en una lista fácil de aplicar con viñetas (• o →).
4. Y — You (Cierre directo al lector):
${
  includeLeadMagnet
    ? `   Termina hablando directamente al lector invitándolo a comentar la palabra clave "${leadMagnetKeyword}" para recibir una guía, plantilla o recurso práctico por mensaje privado.`
    : `   Termina hablando directamente al lector con UNA pregunta abierta, natural y reflexiva que invite a responder desde su propia experiencia (por ejemplo: "¿Cuánto tardas normalmente en...?" o "¿Qué cambiarías tú en este paso?").
   IMPORTANTE SOBRE CTA: NO incluyas "Comenta la palabra..." ni pidas palabras clave ni prometas enviar PDFs. Cierra con una pregunta conversacional genuina.`
}

FORMATO VISUAL OBLIGATORIO (ESTILO ESCANEABLE LINKEDIN):
- Frases cortas (una idea por línea, idealmente 6–14 palabras por línea).
- Usa saltos de línea frecuentes y espacio en blanco entre bloques (jamás párrafos largos de 4+ líneas).
- Listas con símbolos simples (• o →) y ritmo rápido.
- Tono: ${tone}.
- Idioma OBLIGATORIO de salida: ${targetLangLabel}. Todo el JSON debe escribirse estrictamente en ese idioma.
- PROHIBIDO COPIAR O PLAGIAR: NUNCA copies frases literales del post de referencia, ni menciones nombres de empresas o marcas ajenas, ni enlaces externos (como lnkd.in/...), ni ofertas de empleo. Usa solo la chispa temática y redáctalo 100% original con la identidad del usuario.

RESPONDE EXCLUSIVAMENTE CON UN OBJETO JSON VÁLIDO (sin bloques de markdown ni texto extra alrededor) con la siguiente estructura según el formato solicitado:

Si format == 'text':
{
  "title": "Titular representativo corto sobre ${cleanTopic} (máx 60 caracteres)",
  "hook": "Gancho de las primeras 2 líneas (Story) que frena el scroll",
  "content": "Cuerpo completo siguiendo S-L-A-Y con frases cortas, espacio en blanco, una idea por línea y cierre Y",
  "suggestedHashtags": ["#${topicTag}", "#${cleanTopicWords[0] || 'Liderazgo'}", "#Estrategia"]
}

Si format == 'image':
{
  "title": "Titular representativo corto sobre ${cleanTopic}",
  "hook": "Gancho de las primeras 2 líneas (Story)",
  "content": "Cuerpo completo siguiendo S-L-A-Y haciendo referencia a la imagen adjunta y cierre Y",
  "imagePrompt": "Prompt en inglés hiperdetallado para Midjourney/Flux describiendo una imagen conceptual y profesional 8k relacionada directamente con ${cleanTopic}",
  "suggestedHashtags": ["#${topicTag}", "#${cleanTopicWords[0] || 'Tendencias'}", "#Estrategia"]
}

Si format == 'carousel':
{
  "title": "Titular del carrusel sobre ${cleanTopic}",
  "hook": "Gancho S-L-A-Y que invita a deslizar el carrusel",
  "content": "Copy SLAY escaneable de acompañamiento invitando a deslizar y con cierre Y",
  "slides": [
    {
      "slideNumber": 1,
      "isCover": true,
      "title": "Título de Portada de Alto Impacto sobre ${cleanTopic}",
      "subtitle": "Subtítulo explicativo con la promesa de valor",
      "content": ["Guía práctica paso a paso", "Framework SLAY"],
      "footerText": "Desliza para continuar →"
    },
    {
      "slideNumber": 2,
      "title": "La Historia y el Error Común en ${cleanTopic}",
      "content": ["Situación real frecuente", "Por qué falla el enfoque tradicional", "La lección clave"],
      "footerText": "Paso 1: Historia y Lección"
    },
    {
      "slideNumber": 3,
      "title": "Consejos Accionables",
      "content": ["Táctica 1 concreta", "Táctica 2 concreta", "Táctica 3 concreta"],
      "footerText": "Paso 2: Ejecución"
    },
    {
      "slideNumber": 4,
      "title": "Cómo Aplicarlo Hoy",
      "content": ["Regla práctica número 1", "Regla práctica número 2", "Resultado esperado"],
      "footerText": "Paso 3: Impacto"
    },
    {
      "slideNumber": 5,
      "isCta": true,
      "title": "¿Cómo lo manejas en tu equipo?",
      "subtitle": "Comparte tu perspectiva en los comentarios",
      "content": [${includeLeadMagnet ? `"Comenta ${leadMagnetKeyword} para recibir la guía", "Te la envío por mensaje directo"` : `"¿Cuál de estos pasos aplicarías primero?", "Te leo abajo"`}],
      "footerText": "Conversemos"
    }
  ],
  "suggestedHashtags": ["#${topicTag}", "#${cleanTopicWords[0] || 'Estrategia'}", "#Liderazgo"]
}`;

    const userPrompt = `FORMATO SOLICITADO: ${format}
TEMA / NICHO DEL CLIENTE: ${cleanTopic}
PALABRA CLAVE DE LEAD MAGNET: ${leadMagnetKeyword}
GANCHO DE REFERENCIA A MODELAR (si existe): "${safeHookInput}"
CONTENIDO ORIGINAL DE REFERENCIA:
"${safeOriginalContent.slice(0, 2000)}"

Genera ahora el contenido modelado en JSON según las instrucciones, enfocado en el nicho de "${cleanTopic}".`;

    // 2. Ejecución con Failover Multi-Modelo de Google Gemini
    const apiKey = (
      process.env.GEMINI_API_KEY ||
      process.env.GOOGLE_GENERATIVE_AI_API_KEY ||
      process.env.GOOGLE_API_KEY ||
      ""
    ).trim();
    const configuredModel = (process.env.GEMINI_MODEL || "").trim();

    const candidateModels = Array.from(
      new Set(
        [
          configuredModel,
          "gemini-2.5-flash",
          "gemini-2.0-flash",
          "gemini-2.5-flash-lite",
          "gemini-flash-latest",
        ].filter(Boolean)
      )
    );

    if (apiKey) {
      for (const model of candidateModels) {
        try {
          const geminiUrl = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;

          const controller = new AbortController();
          const timeout = setTimeout(() => controller.abort(), 14000);

          const response = await fetch(geminiUrl, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              contents: [
                {
                  role: "user",
                  parts: [{ text: `${systemPrompt}\n\n${userPrompt}` }],
                },
              ],
              generationConfig: {
                temperature: 0.65,
                responseMimeType: "application/json",
              },
            }),
            signal: controller.signal,
          });

          clearTimeout(timeout);

          if (response.ok) {
            const data = await response.json();
            const rawText =
              data.candidates?.[0]?.content?.parts?.[0]?.text || "{}";

            let parsedResult;
            try {
              // Limpiar bloques de código markdown ```json si viniesen incluidos
              const cleaned = rawText
                .replace(/```json/gi, "")
                .replace(/```/g, "")
                .trim();
              parsedResult = JSON.parse(cleaned);
            } catch {
              parsedResult = null;
            }

            if (parsedResult && (parsedResult.content || parsedResult.slides)) {
              return NextResponse.json({
                success: true,
                modelUsed: model,
                engine: "gemini",
                ragIntegrated: true,
                result: parsedResult,
              });
            }
          } else {
            console.warn(
              `[Model Post API] Modelo ${model} devolvió status ${response.status}`
            );
          }
        } catch (geminiErr: any) {
          console.warn(`[Model Post API] Error en ${model}:`, geminiErr.message);
        }
      }
    }

    // 3. Generador de Respaldo RAG Inteligente (Si todas las APIs remotas fallasen o no hubiese API key)
    const fallbackResult = generateRagFallbackPost({
      format,
      topic: safeTopic,
      leadMagnetKeyword,
      hook: safeHookInput,
      originalContent: safeOriginalContent,
      targetLanguage: normalizedLang,
      includeLeadMagnet: Boolean(includeLeadMagnet),
    });

    return NextResponse.json({
      success: true,
      modelUsed: "rag-synthesizer",
      engine: "inhubflow-rag",
      ragIntegrated: true,
      result: fallbackResult,
    });
  } catch (error: any) {
    console.error("[Model Post AI API] Error:", error);
    return NextResponse.json(
      { error: error.message || "Error al modelar contenido con IA" },
      { status: 500 }
    );
  }
}

/**
 * Generador sintético de contingencia universal adaptado a cualquier nicho/tema del SaaS
 */
function generateRagFallbackPost(params: {
  format: string;
  topic: string;
  leadMagnetKeyword: string;
  hook?: string;
  originalContent?: string;
  targetLanguage?: "es" | "pt" | "en";
  includeLeadMagnet?: boolean;
}) {
  const { format, topic, leadMagnetKeyword, hook, targetLanguage = "es", includeLeadMagnet = false } = params;
  const cleanTopic = (topic || "Innovación y Estrategia").trim();
  const topicTag = cleanTopic.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-zA-Z0-9]/g, "");
  const words = cleanTopic.split(/\s+/).filter(Boolean);
  const safeHook =
    hook && !/http|lnkd\.in|buscando\s+(un\s+)?(sdr|bdr)/i.test(hook)
      ? hook
      : targetLanguage === "pt"
      ? `Qual é o maior erro que a maioria comete em ${cleanTopic}?`
      : targetLanguage === "en"
      ? `What is the biggest mistake most teams make with ${cleanTopic}?`
      : `¿Cuál es el mayor error que comete la mayoría al trabajar en ${cleanTopic}?`;
  const cleanHook = safeHook;

  if (format === "carousel") {
    const closingCarousel =
      targetLanguage === "pt"
        ? includeLeadMagnet
          ? `Comente "${leadMagnetKeyword}" abaixo e envio o documento completo em PDF por mensagem privada.`
          : `Qual desses passos você aplicaria primeiro em ${cleanTopic}? Conte nos comentários.`
        : targetLanguage === "en"
        ? includeLeadMagnet
          ? `Comment "${leadMagnetKeyword}" below and I'll send you the complete PDF playbook via DM.`
          : `Which of these steps would you apply first in ${cleanTopic}? Share below.`
        : includeLeadMagnet
        ? `Comenta "${leadMagnetKeyword}" abajo y te comparto el documento de trabajo completo en PDF por mensaje privado.`
        : `¿Cuál de estos pasos aplicarías primero en ${cleanTopic}? Te leo en los comentarios.`;

    const ctaSlideTitle =
      targetLanguage === "pt"
        ? includeLeadMagnet
          ? "Quer o Guia Completo em PDF?"
          : "Qual passo você aplica primeiro?"
        : targetLanguage === "en"
        ? includeLeadMagnet
          ? "Want the Full PDF Playbook?"
          : "Which step will you apply first?"
        : includeLeadMagnet
        ? "¿Quieres la Guía Completa en PDF?"
        : "¿Cómo lo manejas en tu equipo?";

    const ctaSlideBullets =
      targetLanguage === "pt"
        ? includeLeadMagnet
          ? [`Comente "${leadMagnetKeyword}" neste post`, "Enviamos diretamente por mensagem privada"]
          : ["Compartilhe sua experiência abaixo", "Salve este carrossel para consultar depois"]
        : targetLanguage === "en"
        ? includeLeadMagnet
          ? [`Comment "${leadMagnetKeyword}" on this post`, "We'll send it directly via DM"]
          : ["Share your perspective below", "Save this carousel for later"]
        : includeLeadMagnet
        ? [`Comenta "${leadMagnetKeyword}" en esta publicación`, "Te la enviamos directamente por mensaje privado"]
        : ["¿Cuál de estos pasos aplicarías primero?", "Te leo abajo"];

    return {
      title:
        targetLanguage === "pt"
          ? `Guia Prático de ${cleanTopic}: Framework em 4 Passos`
          : targetLanguage === "en"
          ? `${cleanTopic} Playbook: 4-Step Framework`
          : `Guía Maestra de ${cleanTopic}: El Framework en 4 Pasos`,
      hook: cleanHook,
      content: `${cleanHook}

${
  targetLanguage === "pt"
    ? `A maioria dos profissionais em ${cleanTopic} tenta resolver problemas com métodos que não funcionam mais.\n\nNeste carrossel mostramos o framework passo a passo para dominar ${cleanTopic} com clareza e consistência.\n\nDeslize para ver o guia completo.`
    : targetLanguage === "en"
    ? `Most teams in ${cleanTopic} still rely on outdated playbooks that stall results.\n\nThis carousel breaks down the step-by-step framework to master ${cleanTopic} with predictable execution.\n\nSwipe through for the full breakdown.`
    : `La mayoría de los profesionales en ${cleanTopic} intentan resolver los problemas con métodos obsoletos que ya no funcionan hoy.\n\nEn este carrusel te revelamos el framework paso a paso para dominar ${cleanTopic} con una metodología clara, predecible y orientada a resultados reales.\n\nDesliza para ver la guía completa.`
}

${closingCarousel}`,
      slides: [
        {
          slideNumber: 1,
          isCover: true,
          title:
            targetLanguage === "pt"
              ? `O Framework de ${cleanTopic}`
              : targetLanguage === "en"
              ? `The ${cleanTopic} Framework`
              : `El Framework Definitivo de ${cleanTopic}`,
          subtitle:
            targetLanguage === "pt"
              ? "Da tentativa e erro a resultados previsíveis"
              : targetLanguage === "en"
              ? "From guesswork to predictable outcomes"
              : "De la frustración a resultados predecibles y de alto impacto",
          content:
            targetLanguage === "pt"
              ? ["Guia passo a passo", "Metodologia Prática"]
              : targetLanguage === "en"
              ? ["Step-by-step guide", "Actionable methodology"]
              : ["Guía paso a paso", "Metodología de Autoridad"],
          footerText:
            targetLanguage === "pt"
              ? "Deslize para continuar →"
              : targetLanguage === "en"
              ? "Swipe to continue →"
              : "Desliza para continuar →",
        },
        {
          slideNumber: 2,
          title:
            targetLanguage === "pt"
              ? `O Erro Comum em ${cleanTopic}`
              : targetLanguage === "en"
              ? `The Common Mistake in ${cleanTopic}`
              : `El Gran Error en ${cleanTopic}`,
          content:
            targetLanguage === "pt"
              ? ["Aplicar táticas desatualizadas", "Não medir impacto real", "Falta de consistência semanal"]
              : targetLanguage === "en"
              ? ["Applying outdated tactics", "Not tracking real impact", "Lack of weekly consistency"]
              : [
                  "Aplicar tácticas tradicionales desactualizadas",
                  "No medir métricas reales de impacto y retorno",
                  "Falta de consistencia y diferenciación en el mercado",
                ],
          footerText:
            targetLanguage === "pt" ? "Passo 1: Diagnóstico" : targetLanguage === "en" ? "Step 1: Diagnosis" : "Paso 1: El Diagnóstico",
        },
        {
          slideNumber: 3,
          title:
            targetLanguage === "pt"
              ? "A Nova Abordagem Estratégica"
              : targetLanguage === "en"
              ? "The New Strategic Approach"
              : "El Nuevo Enfoque Estratégico",
          content:
            targetLanguage === "pt"
              ? ["1. Diagnóstico preciso do cenário atual", "2. Otimização orientada por dados", "3. Processos repetíveis"]
              : targetLanguage === "en"
              ? ["1. Accurate baseline diagnosis", "2. Data-backed iteration", "3. Repeatable execution systems"]
              : [
                  "1. Diagnóstico preciso de la situación actual",
                  "2. Optimización basada en datos comprobados",
                  "3. Multiplicar resultados con procesos estandarizados",
                ],
          footerText:
            targetLanguage === "pt" ? "Passo 2: Metodologia" : targetLanguage === "en" ? "Step 2: Methodology" : "Paso 2: La Metodología",
        },
        {
          slideNumber: 4,
          title:
            targetLanguage === "pt"
              ? "Implementação em 3 Fases"
              : targetLanguage === "en"
              ? "3-Phase Implementation"
              : "Implementación en 3 Fases",
          content:
            targetLanguage === "pt"
              ? ["Fase 1: Auditoria e correção", "Fase 2: Execução estruturada", "Fase 3: Escala previsível"]
              : targetLanguage === "en"
              ? ["Phase 1: Audit and fix friction", "Phase 2: Structured execution", "Phase 3: Predictable scale"]
              : [
                  "Fase 1: Auditoría y corrección de fricciones",
                  "Fase 2: Ejecución estructurada sin atajos",
                  "Fase 3: Escala predecible y retención a largo plazo",
                ],
          footerText:
            targetLanguage === "pt" ? "Passo 3: Execução" : targetLanguage === "en" ? "Step 3: Execution" : "Paso 3: Ejecución",
        },
        {
          slideNumber: 5,
          isCta: true,
          title: ctaSlideTitle,
          subtitle:
            targetLanguage === "pt"
              ? includeLeadMagnet
                ? "Receba o modelo pronto para aplicar"
                : "Compartilhe sua visão nos comentários"
              : targetLanguage === "en"
              ? includeLeadMagnet
                ? "Get the ready-to-use template"
                : "Share your take in the comments"
              : includeLeadMagnet
              ? "Recibe la plantilla de trabajo lista para aplicar"
              : "Comparte tu perspectiva en los comentarios",
          content: ctaSlideBullets,
          footerText:
            targetLanguage === "pt" ? "Vamos conversar" : targetLanguage === "en" ? "Let's discuss" : includeLeadMagnet ? "Recurso Exclusivo" : "Conversemos",
        },
      ],
      suggestedHashtags: [`#${topicTag}`, `#${words[0] || "Estrategia"}`, targetLanguage === "en" ? "#Leadership" : "#Liderazgo"],
    };
  }

  if (format === "image") {
    const closingImage =
      targetLanguage === "pt"
        ? includeLeadMagnet
          ? `Comente "${leadMagnetKeyword}" abaixo e envio o recurso completo em PDF por mensagem.`
          : `Qual desses 3 pontos faz mais diferença hoje em ${cleanTopic}?`
        : targetLanguage === "en"
        ? includeLeadMagnet
          ? `Comment "${leadMagnetKeyword}" below and I'll send the full PDF resource.`
          : `Which of these 3 levers matters most for your team in ${cleanTopic}?`
        : includeLeadMagnet
        ? `Comenta "${leadMagnetKeyword}" abajo y te comparto el recurso completo en PDF sin costo.`
        : `¿Cuál de estos 3 pilares priorizarías hoy en ${cleanTopic}?`;

    const imageBody =
      targetLanguage === "pt"
        ? `Em ${cleanTopic}, a diferença entre liderar e ficar para trás está em ter um método claro:\n\n1. Clareza de objetivo: foque nas alavancas de maior impacto.\n2. Execução consistente: priorize sistemas em vez de improviso.\n3. Resultados mensuráveis: ajuste com base em dados reais.\n\nConfira a imagem anexa para aplicar esse framework no seu dia a dia.`
        : targetLanguage === "en"
        ? `In ${cleanTopic}, the gap between leaders and laggards comes down to a repeatable method:\n\n1. Clear focus: prioritize the highest-leverage actions.\n2. Consistent execution: trust systems over improvisation.\n3. Measurable outcomes: adjust using real performance data.\n\nCheck the attached visual to apply this framework today.`
        : `En el sector de ${cleanTopic}, la diferencia entre quienes lideran el mercado y quienes se quedan atrás radica en tener un método comprobado:\n\n1. Claridad de objetivo: Identificar las palancas de mayor impacto en ${cleanTopic}.\n2. Ejecución consistente: Priorizar sistemas sobre la improvisación diaria.\n3. Resultados medibles: Ajustar con base en métricas reales de desempeño.\n\nRevisa la infografía adjunta para aplicar este framework en tu día a día.`;

    return {
      title:
        targetLanguage === "pt"
          ? `O Novo Padrão em ${cleanTopic}`
          : targetLanguage === "en"
          ? `The New Standard in ${cleanTopic}`
          : `El Nuevo Paradigma en ${cleanTopic}`,
      hook: cleanHook,
      content: `${cleanHook}\n\n${imageBody}\n\n${closingImage}`,
      imagePrompt: `Clean, modern visual breakdown infographic about ${cleanTopic}, minimal executive palette, high-contrast typography, crisp lighting, 8k photorealistic.`,
      suggestedHashtags: [`#${topicTag}`, `#${words[0] || "Tendencias"}`, targetLanguage === "en" ? "#Strategy" : "#Estrategia"],
    };
  }

  // Format == 'text' (Estructura SLAY escaneable)
  if (targetLanguage === "pt") {
    const closingPt = includeLeadMagnet
      ? `Quer o guia passo a passo que usamos aqui?\nComente "${leadMagnetKeyword}" abaixo e eu envio para você por mensagem.`
      : `Qual dessas 4 ações você aplicaria primeiro na sua rotina de ${cleanTopic}?`;
    return {
      title: `SLAY: Lição prática sobre ${cleanTopic}`,
      hook: cleanHook,
      content: `${cleanHook}

Passamos semanas testando abordagens diferentes até perceber onde estávamos perdendo atenção.

A lição ficou clara:
Não é falta de esforço. É falta de contexto e método antes de agir.

O que realmente funciona na prática:
• Diagnóstico antes do pitch: entenda a dor real primeiro
• Mensagens curtas e humanas: uma ideia por linha
• Consistência semanal: ritmo vale mais que volume
• Próximo passo simples: conversa real antes da venda

${closingPt}`,
      suggestedHashtags: [`#${topicTag}`, `#${words[0] || "Estrategia"}`, "#B2B", "#Crescimento"],
    };
  }

  if (targetLanguage === "en") {
    const closingEn = includeLeadMagnet
      ? `Want the step-by-step playbook we use for this?\nComment "${leadMagnetKeyword}" below and I'll send it over.`
      : `Which of these steps do you find hardest to keep consistent in ${cleanTopic}?`;
    return {
      title: `SLAY: Practical lesson on ${cleanTopic}`,
      hook: cleanHook,
      content: `${cleanHook}

We saw smart teams burn out chasing volume until one shift changed everything.

The lesson was clear:
Speed and relevance beat brute force every single time.

What works in practice:
• Start with real context before pitching
• Keep every message short and human
• Focus on repeatable daily habits over one-off spikes
• End every interaction with a clear next question

${closingEn}`,
      suggestedHashtags: [`#${topicTag}`, `#${words[0] || "Strategy"}`, "#B2B", "#Growth"],
    };
  }

  const closingEs = includeLeadMagnet
    ? `¿Quieres la guía práctica paso a paso?\nComenta "${leadMagnetKeyword}" abajo y te la comparto por mensaje privado.`
    : `¿Cuál de estos puntos sientes que más te cuesta sostener hoy en ${cleanTopic}?`;

  return {
    title: `SLAY: Lección práctica sobre ${cleanTopic}`,
    hook: cleanHook,
    content: `${cleanHook}

Hace un tiempo vimos exactamente por qué tantos equipos pierden oportunidades valiosas cada semana.

La lección fue directa:
El resultado no depende de hacer más ruido, sino de tener un método claro y constante.

Lo que sí funciona en la práctica:
• Diagnóstico previo antes de ofrecer nada
• Mensajes breves, claros y con contexto real
• Una idea por línea para facilitar la lectura
• Seguimiento constante sin improvisación

${closingEs}`,
    suggestedHashtags: [
      `#${topicTag}`,
      `#${words[0] || 'Estrategia'}`,
      "#Liderazgo",
    ],
  };
}
