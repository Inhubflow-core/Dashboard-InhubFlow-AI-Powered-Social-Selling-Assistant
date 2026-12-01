import "server-only";
import { getCandidateGeminiModels } from "@/lib/bot/agent-helpers";
import type { BotLocale } from "@/lib/bot/i18n";
import {
  AGENT_GEMINI_TOOLS,
  executeAgentTool,
  getToolProgressLabel,
  type AgentCard,
  type AgentToolContext,
} from "./tools";

export interface AgentStreamEvent {
  type: "status" | "delta" | "cards" | "done" | "error";
  text?: string;
  cards?: AgentCard[];
  emotion?: "idle" | "talking" | "thinking" | "happy" | "excited";
  reply?: string;
  spokenText?: string;
  modelUsed?: string;
}

interface RawGeminiPart {
  text?: string;
  inline_data?: { mime_type: string; data: string };
  functionCall?: { name: string; args?: Record<string, unknown> };
  functionResponse?: { name: string; response: Record<string, unknown> };
}

interface RawGeminiContent {
  role: "user" | "model";
  parts: RawGeminiPart[];
}

function getGeminiApiKey(): string {
  return (
    process.env.GEMINI_API_KEY ||
    process.env.GOOGLE_GENERATIVE_AI_API_KEY ||
    process.env.GOOGLE_API_KEY ||
    ""
  ).trim();
}

function buildSmartSpokenText(reply: string): string {
  const clean = reply
    .replace(/```[\s\S]*?```/g, "")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/https?:\/\/\S+/gi, "")
    .replace(/[*_#`~>]+/g, "")
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, "")
    .replace(/\s+/g, " ")
    .trim();

  if (clean.length <= 650) return clean;
  // Cortar en el límite de oración completo más cercano antes de 650 caracteres (nunca a mitad de palabra)
  const slice = clean.slice(0, 650);
  const lastSentenceEnd = Math.max(slice.lastIndexOf(". "), slice.lastIndexOf("! "), slice.lastIndexOf("? "));
  if (lastSentenceEnd > 180) {
    return slice.slice(0, lastSentenceEnd + 1).trim();
  }
  return slice.trim();
}

async function resolveWorkingModel(
  apiKey: string,
  systemPrompt: string,
  contents: RawGeminiContent[],
  useTools: boolean
): Promise<{
  ok: boolean;
  model?: string;
  response?: any;
  lastError?: string;
}> {
  const candidates = getCandidateGeminiModels(false);
  let lastError = "";

  for (const model of candidates) {
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 16000);
      const body: Record<string, unknown> = {
        system_instruction: { parts: [{ text: systemPrompt }] },
        contents,
        generationConfig: {
          temperature: 0.72,
          maxOutputTokens: 2048,
        },
      };
      if (useTools) {
        body.tools = AGENT_GEMINI_TOOLS;
      }

      const resp = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
          signal: controller.signal,
        }
      );
      clearTimeout(timeout);

      if (resp.ok) {
        const data = await resp.json();
        return { ok: true, model, response: data };
      }

      const errText = await resp.text().catch(() => "");
      lastError = `${model}: HTTP ${resp.status} ${errText.slice(0, 140)}`;
      console.warn("[InhubAgent] Model fallback:", lastError);
    } catch (err) {
      lastError = `${model}: ${err instanceof Error ? err.message : String(err)}`;
      console.warn("[InhubAgent] Model exception:", lastError);
    }
  }

  return { ok: false, lastError };
}

async function streamFinalTurn(params: {
  apiKey: string;
  model: string;
  systemPrompt: string;
  contents: RawGeminiContent[];
  onDelta: (chunk: string) => void;
}): Promise<string> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 25000);
  try {
    const resp = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${params.model}:streamGenerateContent?alt=sse&key=${params.apiKey}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          system_instruction: { parts: [{ text: params.systemPrompt }] },
          contents: params.contents,
          generationConfig: {
            temperature: 0.72,
            maxOutputTokens: 2048,
          },
        }),
        signal: controller.signal,
      }
    );
    clearTimeout(timeout);

    if (!resp.ok || !resp.body) {
      return "";
    }

    const reader = resp.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let fullText = "";

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() || "";

      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line.startsWith("data:")) continue;
        const jsonStr = line.slice(5).trim();
        if (!jsonStr || jsonStr === "[DONE]") continue;
        try {
          const evt = JSON.parse(jsonStr);
          const parts = evt?.candidates?.[0]?.content?.parts || [];
          for (const part of parts) {
            if (typeof part?.text === "string" && part.text.length > 0) {
              fullText += part.text;
              params.onDelta(part.text);
            }
          }
        } catch {}
      }
    }

    return fullText.trim();
  } catch (err) {
    clearTimeout(timeout);
    console.warn("[InhubAgent] Stream fallback error:", err);
    return "";
  }
}

/**
 * Ejecuta el ciclo agéntico completo con Gemini Native Function Calling + Streaming SSE.
 */
export async function runInhubAgentStream(params: {
  systemPrompt: string;
  history: Array<{ sender: "user" | "bot"; text: string }>;
  userMessage: string;
  attachment?: { base64: string; mimeType: string; fileName?: string };
  toolCtx: AgentToolContext;
  emit: (event: AgentStreamEvent) => void;
}): Promise<{
  reply: string;
  spokenText: string;
  cards: AgentCard[];
  emotion: "idle" | "talking" | "thinking" | "happy" | "excited";
  modelUsed?: string;
}> {
  const apiKey = getGeminiApiKey();
  const locale: BotLocale = params.toolCtx.locale;

  if (!apiKey) {
    const fallback =
      locale === "en"
        ? "Gemini API key is not configured on the server. Please configure `GEMINI_API_KEY`."
        : locale === "pt-BR"
          ? "A chave da API Gemini não está configurada no servidor."
          : "La clave `GEMINI_API_KEY` no está configurada en el servidor.";
    params.emit({ type: "delta", text: fallback });
    return { reply: fallback, spokenText: fallback, cards: [], emotion: "thinking" };
  }

  // 1. Construir historial multi-turno (hasta 24 mensajes previos)
  const contents: RawGeminiContent[] = [];
  for (const h of params.history.slice(-24)) {
    const text = String(h.text || "").trim();
    if (!text) continue;
    const role: "user" | "model" = h.sender === "user" ? "user" : "model";
    const last = contents[contents.length - 1];
    if (last && last.role === role) {
      last.parts.push({ text });
    } else {
      contents.push({ role, parts: [{ text }] });
    }
  }

  // 2. Construir turno actual (texto + imagen/PDF/doc opcional)
  const currentParts: RawGeminiPart[] = [];
  if (params.attachment?.base64 && params.attachment?.mimeType) {
    const mime = params.attachment.mimeType.toLowerCase();
    if (mime.startsWith("image/") || mime === "application/pdf") {
      currentParts.push({
        inline_data: {
          mime_type: params.attachment.mimeType,
          data: params.attachment.base64,
        },
      });
    } else {
      try {
        const decoded = Buffer.from(params.attachment.base64, "base64")
          .toString("utf8")
          .slice(0, 12000);
        currentParts.push({
          text: `[Archivo adjunto: ${params.attachment.fileName || "documento"}]\n"""\n${decoded}\n"""`,
        });
      } catch {}
    }
  }
  const effectiveUserText =
    params.userMessage.trim() ||
    (params.attachment
      ? "Analiza este archivo adjunto y dime cómo podemos aprovecharlo o modelarlo en un post de autoridad para LinkedIn."
      : "Hola");
  currentParts.push({ text: effectiveUserText });

  const lastTurn = contents[contents.length - 1];
  if (lastTurn && lastTurn.role === "user") {
    lastTurn.parts.push(...currentParts);
  } else {
    contents.push({ role: "user", parts: currentParts });
  }

  const collectedCards: AgentCard[] = [];
  let emotion: "idle" | "talking" | "thinking" | "happy" | "excited" = "talking";
  let modelUsed: string | undefined;
  let finalReply = "";

  // 3. Loop agéntico (hasta 4 rondas de Function Calling)
  const MAX_TOOL_ROUNDS = 4;
  let hadToolCalls = false;

  for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
    const turnRes = await resolveWorkingModel(apiKey, params.systemPrompt, contents, true);
    if (!turnRes.ok || !turnRes.response) {
      break;
    }
    modelUsed = turnRes.model;

    const candidate = turnRes.response?.candidates?.[0];
    const parts: RawGeminiPart[] = candidate?.content?.parts || [];
    const fnCalls = parts.filter((p) => Boolean(p.functionCall?.name));

    if (fnCalls.length === 0) {
      // No pidió herramientas: tenemos la respuesta directa
      const directText = parts
        .map((p) => (typeof p.text === "string" ? p.text : ""))
        .join("")
        .trim();

      if (directText) {
        finalReply = directText;
        // Emitir en chunks suaves para sensación viva instantánea
        const words = directText.split(/(\s+)/);
        let acc = "";
        for (const w of words) {
          acc += w;
          if (acc.length >= 24) {
            params.emit({ type: "delta", text: acc });
            acc = "";
          }
        }
        if (acc) params.emit({ type: "delta", text: acc });
      }
      break;
    }

    // Ejecutó una o más herramientas
    hadToolCalls = true;
    contents.push({ role: "model", parts });

    const fnResponseParts: RawGeminiPart[] = [];
    for (const fcPart of fnCalls) {
      const fnName = fcPart.functionCall!.name;
      const fnArgs = (fcPart.functionCall!.args || {}) as Record<string, unknown>;

      params.emit({
        type: "status",
        text: getToolProgressLabel(fnName, locale),
      });

      try {
        const exec = await executeAgentTool(fnName, fnArgs, params.toolCtx);
        if (exec.cards && exec.cards.length > 0) {
          collectedCards.push(...exec.cards);
        }
        if (exec.emotion) emotion = exec.emotion;

        fnResponseParts.push({
          functionResponse: {
            name: fnName,
            response: { result: exec.result },
          },
        });
      } catch (err) {
        fnResponseParts.push({
          functionResponse: {
            name: fnName,
            response: {
              error: err instanceof Error ? err.message : "Error ejecutando herramienta",
            },
          },
        });
      }
    }

    contents.push({ role: "user", parts: fnResponseParts });

    // Si ya se recogieron tarjetas nuevas, las enviamos al cliente pronto
    if (collectedCards.length > 0) {
      params.emit({ type: "cards", cards: collectedCards });
    }

    // Si es la penúltima o última ronda y ya tenemos resultados, hacemos streaming real de la síntesis final
    if (round >= 0) {
      // Comprobar si en el siguiente turno quiere más tools o ya redacta respuesta
      // Para respuestas tras 1 sola ronda de tools (90% de los casos), podemos hacer streaming si no requiere otra ronda,
      // pero si dejamos que el loop continúe una iteración más, el modelo puede encadenar 2 tools (ej. search_viral_inspiration -> prepare_post_draft).
      if (round === MAX_TOOL_ROUNDS - 1 && modelUsed) {
        finalReply = await streamFinalTurn({
          apiKey,
          model: modelUsed,
          systemPrompt: params.systemPrompt,
          contents,
          onDelta: (chunk) => params.emit({ type: "delta", text: chunk }),
        });
      }
    }
  }

  // Si hubo llamadas a herramientas pero el loop salió sin texto (o si queremos streaming real tras tools)
  if (!finalReply && hadToolCalls && modelUsed) {
    finalReply = await streamFinalTurn({
      apiKey,
      model: modelUsed,
      systemPrompt: params.systemPrompt,
      contents,
      onDelta: (chunk) => params.emit({ type: "delta", text: chunk }),
    });
  }

  if (!finalReply) {
    finalReply =
      locale === "en"
        ? "I had a temporary connection issue with the AI model. Could you repeat that?"
        : locale === "pt-BR"
          ? "Tive um problema temporário de conexão com o modelo de IA. Pode repetir?"
          : "Tuve un pequeño corte al conectar con el modelo de IA. ¿Me lo repites para retomarlo al instante?";
    params.emit({ type: "delta", text: finalReply });
    emotion = "thinking";
  }

  const spokenText = buildSmartSpokenText(finalReply);

  return {
    reply: finalReply,
    spokenText,
    cards: collectedCards,
    emotion,
    modelUsed,
  };
}
