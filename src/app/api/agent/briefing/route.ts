import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/auth/session";
import { getBotLocale, type BotLocale } from "@/lib/bot/i18n";
import { toSdrScopedKey } from "@/lib/bot/agent-helpers";
import { getSocialSellingDb } from "@/lib/persistence/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export interface BriefingChip {
  id: string;
  label: string;
  prompt: string;
  tone: "info" | "warn" | "success";
}

function t(locale: BotLocale, es: string, en: string, pt: string): string {
  if (locale === "en") return en;
  if (locale === "pt-BR") return pt;
  return es;
}

export async function GET(req: NextRequest) {
  const auth = await requireAuth(req);
  if (!auth.ok) return auth.response;

  const { searchParams } = new URL(req.url);
  const locale = getBotLocale(searchParams.get("locale") || undefined);
  const ws = auth.workspaceId;
  const db = getSocialSellingDb();

  const count = (table: string, extraWhere = ""): number => {
    try {
      const where = extraWhere ? `workspace_id = ? AND (${extraWhere})` : `workspace_id = ?`;
      const row = db
        .prepare(`SELECT COUNT(*) as c FROM ${table} WHERE ${where}`)
        .get(ws) as { c: number } | undefined;
      return Number(row?.c || 0);
    } catch {
      return 0;
    }
  };

  let activeAccounts = 0;
  try {
    const accs = db
      .prepare("SELECT status FROM linkedin_accounts_v2 WHERE workspace_id = ?")
      .all(ws) as Array<{ status: string }>;
    activeAccounts = accs.filter((a) =>
      ["OK", "CONNECTED", "active", "ACTIVE", "RUNNING"].includes(String(a.status || ""))
    ).length;
  } catch {}

  let pendingSdr = 0;
  try {
    const pendingKey = toSdrScopedKey(ws, "pending");
    const row = db
      .prepare("SELECT payload_json FROM sdr_state_v2 WHERE key = ? AND workspace_id = ?")
      .get(pendingKey, ws) as { payload_json?: string } | undefined;
    if (row?.payload_json) {
      const parsed = JSON.parse(row.payload_json);
      if (Array.isArray(parsed)) {
        pendingSdr = parsed.filter((p: any) => p && p.status === "pending").length;
      }
    }
  } catch {}

  const scheduledPosts = count("viral_posts", "status = 'scheduled'");
  const activeMonitors = count("signal_monitors", "status = 'active'");
  const activeCampaigns = count("linear_campaigns", "status = 'active'");
  const hotLeads = count("crm_leads_360", "intent_score >= 80");

  const chips: BriefingChip[] = [];

  if (pendingSdr > 0) {
    chips.push({
      id: "sdr-pending",
      tone: "warn",
      label: t(
        locale,
        `Aprobar ${pendingSdr} borrador${pendingSdr > 1 ? "es" : ""} del SDR`,
        `Review ${pendingSdr} pending SDR draft${pendingSdr > 1 ? "s" : ""}`,
        `Revisar ${pendingSdr} rascunho${pendingSdr > 1 ? "s" : ""} do SDR`
      ),
      prompt: t(
        locale,
        "Muéstrame los borradores pendientes del Asistente SDR IA para revisarlos.",
        "Show me the pending AI SDR drafts so I can review them.",
        "Mostre os rascunhos pendentes do Assistente SDR IA para eu revisar."
      ),
    });
  }

  if (activeAccounts === 0) {
    chips.push({
      id: "account-check",
      tone: "warn",
      label: t(
        locale,
        "Verificar cuenta de LinkedIn",
        "Check LinkedIn account",
        "Verificar conta do LinkedIn"
      ),
      prompt: t(
        locale,
        "Verifica el estado de mi cuenta de LinkedIn y dime qué necesito para dejarla activa.",
        "Check my LinkedIn account status and tell me what I need to activate it.",
        "Verifique o status da minha conta do LinkedIn e me diga o que preciso para ativá-la."
      ),
    });
  }

  if (scheduledPosts === 0) {
    chips.push({
      id: "plan-week-posts",
      tone: "info",
      label: t(
        locale,
        "Planificar mis 3 posts de esta semana",
        "Plan my 3 posts for this week",
        "Planejar meus 3 posts desta semana"
      ),
      prompt: t(
        locale,
        "Ayúdame a diseñar un plan de 3 posts para esta semana (dolor, carrusel PDF y Lead Magnet) usando mi Base de Conocimiento.",
        "Help me design a 3-post plan for this week (pain point, PDF carousel, and Lead Magnet) using my Knowledge Base.",
        "Me ajude a montar um plano de 3 posts para esta semana (dor, carrossel PDF e Lead Magnet) usando minha Base de Conhecimento."
      ),
    });
  }

  if (hotLeads > 0 && activeCampaigns === 0) {
    chips.push({
      id: "activate-hot-leads",
      tone: "success",
      label: t(
        locale,
        `Activar campaña para ${hotLeads} leads calientes`,
        `Launch campaign for ${hotLeads} hot leads`,
        `Ativar campanha para ${hotLeads} leads quentes`
      ),
      prompt: t(
        locale,
        "Tengo leads calientes sin campaña activa. Propón una secuencia segura 2-Step para contactarlos sin spam.",
        "I have hot leads with no active campaign. Propose a safe 2-Step sequence to reach out without spam.",
        "Tenho leads quentes sem campanha ativa. Proponha uma sequência segura 2-Step para abordá-los sem spam."
      ),
    });
  }

  if (activeMonitors > 0 && chips.length < 3) {
    chips.push({
      id: "scan-radar",
      tone: "info",
      label: t(
        locale,
        `Escanear ${activeMonitors} monitor${activeMonitors > 1 ? "es" : ""} de Signal Radar`,
        `Scan ${activeMonitors} Signal Radar monitor${activeMonitors > 1 ? "s" : ""}`,
        `Escanear ${activeMonitors} monitor${activeMonitors > 1 ? "es" : ""} do Signal Radar`
      ),
      prompt: t(
        locale,
        "Ejecuta un escaneo en vivo en mis monitores de Signal Radar y dime si aparecieron nuevas señales.",
        "Run a live scan on my Signal Radar monitors and tell me if new signals appeared.",
        "Execute um escaneamento ao vivo nos meus monitores do Signal Radar e me diga se surgiram novos sinais."
      ),
    });
  }

  if (chips.length < 3) {
    chips.push({
      id: "audit-profile",
      tone: "info",
      label: t(
        locale,
        "Optimizar mi perfil de LinkedIn",
        "Optimize my LinkedIn profile",
        "Otimizar meu perfil do LinkedIn"
      ),
      prompt: t(
        locale,
        "Quiero hacer una auditoría rápida de mi Titular y Acerca de en LinkedIn para atraer más clientes B2B.",
        "I want a quick audit of my LinkedIn Headline and About section to attract more B2B clients.",
        "Quero fazer uma auditoria rápida do meu Título e Sobre no LinkedIn para atrair mais clientes B2B."
      ),
    });
  }

  return NextResponse.json({
    ok: true,
    chips: chips.slice(0, 3),
    stats: {
      activeAccounts,
      pendingSdr,
      scheduledPosts,
      activeMonitors,
      activeCampaigns,
      hotLeads,
    },
  });
}
