import crypto from "node:crypto";
import dns from "node:dns/promises";
import net from "node:net";
import { requireAdminOrSuperAdmin, requireAuth } from "@/lib/auth/session";
import { getSocialSellingDb } from "@/lib/persistence/db";
import { NextRequest, NextResponse } from "next/server";

export interface WorkspaceSettingsPayload {
  companyName: string;
  billingEmail: string;
  timezone: string;
  workingStart: string;
  workingEnd: string;
  workingDays: string[];
  webhookUrl: string;
  notifyOnReply: boolean;
  notifyOnMeeting: boolean;
  apiKey: string;
  updatedAt?: string;
}

const DEFAULT_SETTINGS_KEY = "workspace_default";

function generateApiKey(): string {
  return `ihf_live_sk_${crypto.randomBytes(16).toString("hex")}`;
}

function getDefaultSettings(): WorkspaceSettingsPayload {
  return {
    companyName: "InhubFlow Workspace",
    billingEmail: "",
    timezone: "America/Sao_Paulo",
    workingStart: "09:00",
    workingEnd: "18:00",
    workingDays: ["1", "2", "3", "4", "5"],
    webhookUrl: "",
    notifyOnReply: true,
    notifyOnMeeting: true,
    apiKey: generateApiKey(),
    updatedAt: new Date().toISOString(),
  };
}

function readSettings(key: string): WorkspaceSettingsPayload {
  const db = getSocialSellingDb();
  const row = db
    .prepare("SELECT payload_json FROM workspace_settings_v2 WHERE key = ?")
    .get(key) as { payload_json: string } | undefined;

  if (!row) {
    const defaults = getDefaultSettings();
    db.prepare(
      "INSERT OR REPLACE INTO workspace_settings_v2 (key, updated_at, payload_json) VALUES (?, ?, ?)"
    ).run(key, defaults.updatedAt!, JSON.stringify(defaults));
    return defaults;
  }

  try {
    const parsed = JSON.parse(row.payload_json) as Partial<WorkspaceSettingsPayload>;
    const defaults = getDefaultSettings();
    return {
      ...defaults,
      ...parsed,
      apiKey: parsed.apiKey || defaults.apiKey,
      workingDays: Array.isArray(parsed.workingDays) ? parsed.workingDays : defaults.workingDays,
    };
  } catch {
    return getDefaultSettings();
  }
}

function resolveSettingsKey(workspaceId: string): string {
  return workspaceId === "default" ? DEFAULT_SETTINGS_KEY : workspaceId;
}

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);
    const auth = await requireAuth(req, searchParams.get("workspaceId"));
    if (!auth.ok) return auth.response;

    const settingsKey = resolveSettingsKey(auth.workspaceId);
    const settings = readSettings(settingsKey);
    const safeSettings =
      !auth.isSuperAdmin && auth.effectiveUser.role === "member"
        ? { ...settings, apiKey: "ihf_live_sk_••••••••" }
        : settings;

    return NextResponse.json({ ok: true, settings: safeSettings });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Error al cargar configuración";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const requestedWs =
      typeof body.workspaceId === "string" && body.workspaceId.trim()
        ? body.workspaceId.trim()
        : null;
    const auth = await requireAdminOrSuperAdmin(req, requestedWs);
    if (!auth.ok) return auth.response;

    const workspaceId = resolveSettingsKey(auth.workspaceId);

    const current = readSettings(workspaceId);
    const updated: WorkspaceSettingsPayload = {
      companyName:
        typeof body.companyName === "string" ? body.companyName.trim() : current.companyName,
      billingEmail:
        typeof body.billingEmail === "string" ? body.billingEmail.trim() : current.billingEmail,
      timezone: typeof body.timezone === "string" ? body.timezone.trim() : current.timezone,
      workingStart:
        typeof body.workingStart === "string" ? body.workingStart : current.workingStart,
      workingEnd: typeof body.workingEnd === "string" ? body.workingEnd : current.workingEnd,
      workingDays: Array.isArray(body.workingDays)
        ? body.workingDays.map((d: unknown) => String(d))
        : current.workingDays,
      webhookUrl: typeof body.webhookUrl === "string" ? body.webhookUrl.trim() : current.webhookUrl,
      notifyOnReply:
        typeof body.notifyOnReply === "boolean" ? body.notifyOnReply : current.notifyOnReply,
      notifyOnMeeting:
        typeof body.notifyOnMeeting === "boolean"
          ? body.notifyOnMeeting
          : current.notifyOnMeeting,
      apiKey: current.apiKey,
      updatedAt: new Date().toISOString(),
    };

    const db = getSocialSellingDb();
    db.prepare(
      "INSERT OR REPLACE INTO workspace_settings_v2 (key, updated_at, payload_json) VALUES (?, ?, ?)"
    ).run(workspaceId, updated.updatedAt!, JSON.stringify(updated));

    return NextResponse.json({ ok: true, settings: updated });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Error al guardar configuración";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const requestedWs =
      typeof body.workspaceId === "string" && body.workspaceId.trim()
        ? body.workspaceId.trim()
        : null;
    const auth = await requireAdminOrSuperAdmin(req, requestedWs);
    if (!auth.ok) return auth.response;

    const workspaceId = resolveSettingsKey(auth.workspaceId);
    const action = String(body.action || "");

    if (action === "regenerate_api_key") {
      const current = readSettings(workspaceId);
      const updated: WorkspaceSettingsPayload = {
        ...current,
        apiKey: generateApiKey(),
        updatedAt: new Date().toISOString(),
      };
      const db = getSocialSellingDb();
      db.prepare(
        "INSERT OR REPLACE INTO workspace_settings_v2 (key, updated_at, payload_json) VALUES (?, ?, ?)"
      ).run(workspaceId, updated.updatedAt!, JSON.stringify(updated));

      return NextResponse.json({ ok: true, settings: updated });
    }

    if (action === "test_webhook") {
      const targetUrl =
        typeof body.webhookUrl === "string" && body.webhookUrl.trim()
          ? body.webhookUrl.trim()
          : readSettings(workspaceId).webhookUrl;

      if (!targetUrl) {
        return NextResponse.json(
          { ok: false, error: "Configura una URL de webhook antes de probar." },
          { status: 400 }
        );
      }

      let parsedUrl: URL;
      try {
        parsedUrl = new URL(targetUrl);
        if (parsedUrl.protocol !== "https:" && parsedUrl.protocol !== "http:") {
          return NextResponse.json(
            { ok: false, error: "La URL del webhook debe iniciar con http:// o https://" },
            { status: 400 }
          );
        }
      } catch {
        return NextResponse.json({ ok: false, error: "URL de webhook inválida." }, { status: 400 });
      }

      const isPrivateOrLoopbackIp = (ip: string): boolean => {
        const cleanIp = ip.toLowerCase().trim();
        if (cleanIp.startsWith("::ffff:")) {
          return isPrivateOrLoopbackIp(cleanIp.slice(7));
        }
        if (net.isIPv4(cleanIp)) {
          const [a, b] = cleanIp.split(".").map(Number);
          if (a === 10 || a === 127 || a === 0) return true;
          if (a === 169 && b === 254) return true;
          if (a === 172 && b >= 16 && b <= 31) return true;
          if (a === 192 && b === 168) return true;
          if (a === 100 && b >= 64 && b <= 127) return true;
          return false;
        }
        if (net.isIPv6(cleanIp)) {
          if (cleanIp === "::1" || cleanIp === "::") return true;
          if (cleanIp.startsWith("fc") || cleanIp.startsWith("fd") || cleanIp.startsWith("fe80")) {
            return true;
          }
          return false;
        }
        return true;
      };

      const hostname = parsedUrl.hostname.toLowerCase();
      if (
        hostname === "localhost" ||
        hostname.endsWith(".local") ||
        hostname.endsWith(".internal") ||
        hostname.endsWith(".localhost")
      ) {
        return NextResponse.json(
          { ok: false, error: "No se permiten direcciones internas o locales para webhooks." },
          { status: 400 }
        );
      }

      if (net.isIP(hostname)) {
        if (isPrivateOrLoopbackIp(hostname)) {
          return NextResponse.json(
            { ok: false, error: "No se permiten IPs privadas o de loopback para webhooks." },
            { status: 400 }
          );
        }
      } else {
        try {
          const resolved = await dns.lookup(hostname, { all: true });
          if (!resolved.length || resolved.some((entry) => isPrivateOrLoopbackIp(entry.address))) {
            return NextResponse.json(
              { ok: false, error: "El dominio del webhook resuelve a una red privada no permitida." },
              { status: 400 }
            );
          }
        } catch {
          return NextResponse.json(
            { ok: false, error: "No se pudo resolver el dominio del webhook." },
            { status: 400 }
          );
        }
      }

      const pingRes = await fetch(targetUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          event: "inhubflow.webhook.test",
          workspaceId,
          timestamp: new Date().toISOString(),
        }),
        redirect: "error",
        signal: AbortSignal.timeout(5000),
      });

      return NextResponse.json({
        ok: pingRes.ok,
        status: pingRes.status,
        error: pingRes.ok ? undefined : `El endpoint respondió con HTTP ${pingRes.status}`,
      });
    }

    return NextResponse.json({ ok: false, error: "Acción no soportada" }, { status: 400 });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Error al procesar acción";
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  }
}
