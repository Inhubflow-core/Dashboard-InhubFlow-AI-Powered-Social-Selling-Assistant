import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth/session";
import { MsEdgeTTS, OUTPUT_FORMAT } from "msedge-tts";
import { getBotLocale } from "@/lib/bot/i18n";
import {
  cleanTextForSpeech,
  getFallbackVoiceChain,
  resolveNeuralVoiceId,
} from "@/lib/bot/voice-engine";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

async function synthesizeWithEdgeVoice(voiceId: string, text: string): Promise<Buffer> {
  const tts = new MsEdgeTTS();
  try {
    await tts.setMetadata(voiceId, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
    const { audioStream } = tts.toStream(text);
    const chunks: Buffer[] = [];
    for await (const chunk of audioStream) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    const buf = Buffer.concat(chunks);
    if (buf.length === 0) {
      throw new Error("Empty audio buffer");
    }
    return buf;
  } finally {
    try {
      tts.close();
    } catch {}
  }
}

export async function POST(req: NextRequest) {
  const auth = await requireAuth(req);
  if (!auth.ok) return auth.response;

  try {
    const body = await req.json();
    const rawText = typeof body?.text === "string" ? body.text : "";
    const locale = getBotLocale(typeof body?.locale === "string" ? body.locale : undefined);
    const requestedVoice = resolveNeuralVoiceId(
      locale,
      typeof body?.voiceId === "string" ? body.voiceId : undefined
    );

    const clean = cleanTextForSpeech(rawText).slice(0, 1200);
    if (!clean) {
      return NextResponse.json({ error: "Empty text" }, { status: 400 });
    }

    // Failover automático entre voces neuronales gratuitas ($0) si algún stream de Edge se corta
    const voiceChain = getFallbackVoiceChain(locale, requestedVoice);
    let audioBuffer: Buffer | null = null;
    let voiceUsed = requestedVoice;
    let lastError: unknown = null;

    for (const candidateVoice of voiceChain) {
      try {
        audioBuffer = await synthesizeWithEdgeVoice(candidateVoice, clean);
        voiceUsed = candidateVoice;
        break;
      } catch (err) {
        lastError = err;
        console.warn(`[API /bot/tts] Voice ${candidateVoice} failed, trying fallback:`, err instanceof Error ? err.message : err);
      }
    }

    if (!audioBuffer || audioBuffer.length === 0) {
      console.error("[API /bot/tts] All neural voices failed:", lastError);
      return NextResponse.json({ error: "TTS synthesis failed" }, { status: 502 });
    }

    return new NextResponse(new Uint8Array(audioBuffer), {
      status: 200,
      headers: {
        "Content-Type": "audio/mpeg",
        "Content-Length": String(audioBuffer.length),
        "X-TTS-Voice": voiceUsed,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    console.error("[API /bot/tts] Error synthesizing speech:", err);
    return NextResponse.json({ error: "TTS synthesis failed" }, { status: 500 });
  }
}
