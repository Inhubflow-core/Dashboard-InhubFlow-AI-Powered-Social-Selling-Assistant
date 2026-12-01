import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth/session";
import { isResendConfigured } from "@/lib/email/resend";
import { getSocialSellingDb } from "@/lib/persistence/db";
import { unipile } from "@/lib/unipile/client";

export async function GET(req: NextRequest) {
  const auth = await requireAuth(req);
  if (!auth.ok) return auth.response;

  const startMs = Date.now();
  let dbOk = false;
  let dbLatencyMs = 0;

  try {
    const t0 = Date.now();
    const db = getSocialSellingDb();
    db.prepare("SELECT 1").get();
    dbLatencyMs = Math.max(1, Date.now() - t0);
    dbOk = true;
  } catch {
    dbOk = false;
  }

  const unipileOk = unipile.isConfigured();
  const geminiOk = Boolean(process.env.GEMINI_API_KEY?.trim());
  const resendOk = isResendConfigured();
  const cronEnabled = process.env.ENABLE_SERVER_CRON !== "false";
  const billingOk = Boolean(process.env.LEMONSQUEEZY_WEBHOOK_SECRET?.trim());

  const services = [
    {
      name: "Base de Datos SQLite Multi-Tenant",
      category: "Persistencia & Aislamiento",
      status: dbOk ? "operational" : "degraded",
      latency: dbOk ? `${dbLatencyMs} ms` : "N/A",
      detail: dbOk ? "Lectura/escritura activa" : "Error de conexión",
    },
    {
      name: "InhubFlow LinkedIn Gateway (Unipile)",
      category: "Mensajería & Radar",
      status: unipileOk ? "operational" : "degraded",
      latency: unipileOk ? "Configurado" : "Pendiente",
      detail: unipileOk ? "Credenciales activas" : "Falta configurar UNIPILE_*",
    },
    {
      name: "Gemini AI Engine (SDR & Posts)",
      category: "Inteligencia Artificial",
      status: geminiOk ? "operational" : "degraded",
      latency: geminiOk ? (process.env.GEMINI_MODEL || "gemini-3.6-flash") : "Pendiente",
      detail: geminiOk ? "API Key configurada" : "Falta GEMINI_API_KEY",
    },
    {
      name: "Scheduler Cron 24/7",
      category: "Campañas & Posts Programados",
      status: cronEnabled ? "operational" : "degraded",
      latency: cronEnabled ? "Activo (60s)" : "Pausado",
      detail: cronEnabled ? "Ejecución en segundo plano" : "ENABLE_SERVER_CRON=false",
    },
    {
      name: "Notificaciones Email (Resend)",
      category: "Recuperación & Soporte",
      status: resendOk ? "operational" : "degraded",
      latency: resendOk ? "Configurado" : "Pendiente",
      detail: resendOk ? "Envío transaccional activo" : "Falta RESEND_API_KEY",
    },
    {
      name: "Billing & Webhooks (Lemon Squeezy)",
      category: "Suscripciones SaaS",
      status: billingOk ? "operational" : "degraded",
      latency: billingOk ? "HMAC activo" : "Pendiente",
      detail: billingOk ? "Firma obligatoria en webhook" : "Falta LEMONSQUEEZY_WEBHOOK_SECRET",
    },
  ];

  const allOperational = services.every((s) => s.status === "operational");

  return NextResponse.json({
    ok: true,
    overallStatus: allOperational ? "operational" : "partial",
    checkedAt: new Date().toISOString(),
    checkDurationMs: Math.max(1, Date.now() - startMs),
    uptimeSeconds: Math.floor(process.uptime()),
    dbLatencyMs,
    services,
  });
}
