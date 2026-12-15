import "server-only";
import { recordEmailLog } from "@/lib/billing/billing-db";

export interface SendEmailInput {
  to: string | string[];
  subject: string;
  html: string;
  text?: string;
  replyTo?: string;
  template?: string;
  workspaceId?: string;
}

export interface SendEmailResult {
  ok: boolean;
  id?: string;
  error?: string;
  skipped?: boolean;
}

export function isResendConfigured(): boolean {
  return Boolean(process.env.RESEND_API_KEY?.trim());
}

export function getResendFromEmail(): string {
  return (
    process.env.RESEND_FROM_EMAIL?.trim() ||
    "InhubFlow <no-reply@inhubflow.online>"
  );
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#039;");
}

function renderBrandedEmailLayout(title: string, bodyHtml: string): string {
  return `<!DOCTYPE html>
<html lang="es">
  <body style="margin:0;padding:24px;background-color:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#0f172a;">
    <div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden;">
      <div style="background:#222222;padding:20px 28px;color:#ffffff;">
        <span style="font-size:18px;font-weight:700;letter-spacing:-0.02em;">InhubFlow</span>
        <span style="font-size:12px;color:#94a3b8;margin-left:8px;">Social Selling Suite</span>
      </div>
      <div style="padding:28px;">
        <h1 style="margin:0 0 16px;font-size:20px;font-weight:700;color:#0f172a;">${escapeHtml(title)}</h1>
        ${bodyHtml}
      </div>
      <div style="padding:16px 28px;background:#f8fafc;border-top:1px solid #e2e8f0;font-size:12px;color:#64748b;">
        InhubFlow | AI-Powered Social Selling Assistant
      </div>
    </div>
  </body>
</html>`;
}

export async function sendResendEmail(input: SendEmailInput): Promise<SendEmailResult> {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const recipientStr = Array.isArray(input.to) ? input.to.join(", ") : input.to;
  if (!apiKey) {
    recordEmailLog({
      workspaceId: input.workspaceId,
      recipient: recipientStr,
      template: input.template || "general",
      subject: input.subject,
      status: "skipped",
      errorMessage: "RESEND_API_KEY no configurada.",
    });
    return { ok: false, skipped: true, error: "RESEND_API_KEY no configurada." };
  }

  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        from: getResendFromEmail(),
        to: Array.isArray(input.to) ? input.to : [input.to],
        subject: input.subject,
        html: input.html,
        ...(input.text ? { text: input.text } : {}),
        ...(input.replyTo ? { reply_to: input.replyTo } : {}),
      }),
    });

    const data = (await res.json().catch(() => ({}))) as { id?: string; message?: string; error?: { message?: string } };
    if (!res.ok) {
      const msg = data?.message || data?.error?.message || `HTTP ${res.status}`;
      console.error("[Resend] Error enviando email:", msg);
      recordEmailLog({
        workspaceId: input.workspaceId,
        recipient: recipientStr,
        template: input.template || "general",
        subject: input.subject,
        status: "failed",
        errorMessage: msg,
      });
      return { ok: false, error: msg };
    }

    recordEmailLog({
      workspaceId: input.workspaceId,
      recipient: recipientStr,
      template: input.template || "general",
      subject: input.subject,
      status: "sent",
      resendId: data.id || null,
    });
    return { ok: true, id: data.id };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("[Resend] Error de red:", msg);
    recordEmailLog({
      workspaceId: input.workspaceId,
      recipient: recipientStr,
      template: input.template || "general",
      subject: input.subject,
      status: "failed",
      errorMessage: msg,
    });
    return { ok: false, error: msg };
  }
}

export async function sendPasswordResetEmail(params: {
  to: string;
  name?: string;
  resetUrl: string;
}): Promise<SendEmailResult> {
  const safeName = escapeHtml(params.name || params.to.split("@")[0]);
  const safeUrl = escapeHtml(params.resetUrl);
  const html = renderBrandedEmailLayout(
    "Restablecer tu contraseña",
    `
      <p style="margin:0 0 14px;font-size:14px;line-height:1.6;color:#334155;">
        Hola <strong>${safeName}</strong>, recibimos una solicitud para restablecer la contraseña de tu cuenta en InhubFlow.
      </p>
      <p style="margin:0 0 22px;font-size:14px;line-height:1.6;color:#334155;">
        Haz clic en el siguiente botón para definir una nueva contraseña (este enlace vence en 1 hora):
      </p>
      <p style="margin:0 0 22px;">
        <a href="${safeUrl}" style="display:inline-block;background:#0099ff;color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;padding:12px 22px;border-radius:8px;">
          Restablecer contraseña
        </a>
      </p>
      <p style="margin:0;font-size:12px;line-height:1.5;color:#64748b;">
        Si no solicitaste este cambio, puedes ignorar este correo de forma segura.
      </p>
    `
  );

  return sendResendEmail({
    to: params.to,
    subject: "Restablece tu contraseña de InhubFlow",
    html,
    text: `Restablece tu contraseña de InhubFlow usando este enlace (válido por 1 hora): ${params.resetUrl}`,
    template: "password_reset",
  });
}

export async function sendTeamInviteEmail(params: {
  to: string;
  companyName?: string;
  inviterName?: string;
  activateUrl: string;
}): Promise<SendEmailResult> {
  const company = escapeHtml(params.companyName || "InhubFlow");
  const inviter = escapeHtml(params.inviterName || "tu Administrador");
  const safeUrl = escapeHtml(params.activateUrl);
  const html = renderBrandedEmailLayout(
    `Te invitaron a ${company}`,
    `
      <p style="margin:0 0 14px;font-size:14px;line-height:1.6;color:#334155;">
        <strong>${inviter}</strong> te agregó al equipo de <strong>${company}</strong> en InhubFlow.
      </p>
      <p style="margin:0 0 22px;font-size:14px;line-height:1.6;color:#334155;">
        Ingresa con este correo electrónico y define tu contraseña para comenzar a operar tu cuenta asignada:
      </p>
      <p style="margin:0 0 22px;">
        <a href="${safeUrl}" style="display:inline-block;background:#0099ff;color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;padding:12px 22px;border-radius:8px;">
          Activar mi acceso
        </a>
      </p>
    `
  );

  return sendResendEmail({
    to: params.to,
    subject: `Invitación al equipo de ${params.companyName || "InhubFlow"}`,
    html,
    text: `${params.inviterName || "Tu Administrador"} te invitó a ${params.companyName || "InhubFlow"}. Activa tu acceso en: ${params.activateUrl}`,
    template: "team_invite",
  });
}

export async function sendSupportTicketNotificationEmail(params: {
  ticketId: string;
  workspaceId: string;
  userEmail: string;
  userName: string;
  subject: string;
  category: string;
  priority: string;
  description: string;
}): Promise<SendEmailResult> {
  const notifyTo = process.env.SUPPORT_NOTIFY_EMAIL?.trim() || "inhubflow@gmail.com";
  const html = renderBrandedEmailLayout(
    `Nuevo ticket de soporte: ${params.ticketId}`,
    `
      <p style="margin:0 0 10px;font-size:14px;color:#334155;">
        <strong>Usuario:</strong> ${escapeHtml(params.userName)} (${escapeHtml(params.userEmail)})
      </p>
      <p style="margin:0 0 10px;font-size:14px;color:#334155;">
        <strong>Workspace:</strong> ${escapeHtml(params.workspaceId)} · <strong>Categoría:</strong> ${escapeHtml(params.category)} · <strong>Prioridad:</strong> ${escapeHtml(params.priority)}
      </p>
      <p style="margin:0 0 10px;font-size:14px;color:#334155;">
        <strong>Asunto:</strong> ${escapeHtml(params.subject)}
      </p>
      <div style="margin-top:14px;padding:12px 14px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;font-size:13px;color:#334155;white-space:pre-wrap;">${escapeHtml(params.description || "(Sin descripción adicional)")}</div>
    `
  );

  return sendResendEmail({
    to: notifyTo,
    subject: `[Soporte ${params.ticketId}] ${params.subject}`,
    html,
    replyTo: params.userEmail || undefined,
    template: "support_ticket",
    workspaceId: params.workspaceId,
  });
}

const WELCOME_EMAIL_COPY = {
  es: {
    subject: (company: string) => `¡Bienvenido a InhubFlow! Activa tu acceso (${company})`,
    heading: "¡Bienvenido a InhubFlow!",
    greeting: (name: string) => `Hola <strong>${name}</strong>, tu suscripción ya está activa y tu workspace está listo para operar.`,
    summaryTitle: "Resumen de tu cuenta",
    planLabel: "Plan contratado",
    slotsLabel: "Cuentas de LinkedIn",
    emailLabel: "Correo de acceso",
    dashboardLabel: "URL del Dashboard",
    ctaDesc: "Haz clic en el siguiente botón para crear tu contraseña personal e ingresar de inmediato (enlace válido por 72 horas):",
    ctaBtn: "Crear mi contraseña y entrar al Dashboard",
    stepsTitle: "Primeros 3 pasos recomendados:",
    step1: "1. Conecta tu cuenta de LinkedIn en Cuentas LinkedIn.",
    step2: "2. Configura tu zona horaria y horario laboral en Ajustes.",
    step3: "3. Activa tu primer Monitor de Señales o Campaña de Prospección.",
    supportNote: "Si necesitas ayuda en tu onboarding, responde directamente a este correo.",
  },
  en: {
    subject: (company: string) => `Welcome to InhubFlow! Activate your access (${company})`,
    heading: "Welcome to InhubFlow!",
    greeting: (name: string) => `Hi <strong>${name}</strong>, your subscription is now active and your workspace is ready.`,
    summaryTitle: "Account summary",
    planLabel: "Active plan",
    slotsLabel: "LinkedIn accounts",
    emailLabel: "Login email",
    dashboardLabel: "Dashboard URL",
    ctaDesc: "Click the button below to create your personal password and access your workspace right away (link valid for 72 hours):",
    ctaBtn: "Create my password & enter Dashboard",
    stepsTitle: "Recommended first 3 steps:",
    step1: "1. Connect your LinkedIn account under LinkedIn Accounts.",
    step2: "2. Set your timezone and working hours in Settings.",
    step3: "3. Launch your first Intent Signal Monitor or Outreach Campaign.",
    supportNote: "If you need help getting started, simply reply to this email.",
  },
  "pt-BR": {
    subject: (company: string) => `Bem-vindo ao InhubFlow! Ative seu acesso (${company})`,
    heading: "Bem-vindo ao InhubFlow!",
    greeting: (name: string) => `Olá <strong>${name}</strong>, sua assinatura está ativa e seu workspace está pronto para uso.`,
    summaryTitle: "Resumo da sua conta",
    planLabel: "Plano contratado",
    slotsLabel: "Contas do LinkedIn",
    emailLabel: "E-mail de acesso",
    dashboardLabel: "URL do Dashboard",
    ctaDesc: "Clique no botão abaixo para criar sua senha pessoal e entrar agora mesmo (link válido por 72 horas):",
    ctaBtn: "Criar minha senha e acessar o Dashboard",
    stepsTitle: "Primeiros 3 passos recomendados:",
    step1: "1. Conecte sua conta do LinkedIn em Contas LinkedIn.",
    step2: "2. Configure seu fuso horário e horário comercial em Configurações.",
    step3: "3. Ative seu primeiro Monitor de Sinais ou Campanha de Prospecção.",
    supportNote: "Se precisar de ajuda no onboarding, responda diretamente a este e-mail.",
  },
} as const;

export async function sendSubscriptionWelcomeEmail(params: {
  to: string;
  name?: string;
  companyName?: string;
  planName: string;
  slots: number;
  loginUrl: string;
  activateUrl: string;
  locale?: "es" | "en" | "pt-BR";
}): Promise<SendEmailResult> {
  const lang = params.locale && WELCOME_EMAIL_COPY[params.locale] ? params.locale : "es";
  const copy = WELCOME_EMAIL_COPY[lang];
  const safeName = escapeHtml(params.name || params.companyName || params.to.split("@")[0]);
  const safeCompany = escapeHtml(params.companyName || "InhubFlow");
  const safePlan = escapeHtml(params.planName);
  const safeEmail = escapeHtml(params.to);
  const safeLoginUrl = escapeHtml(params.loginUrl);
  const safeActivateUrl = escapeHtml(params.activateUrl);
  const supportEmail = process.env.SUPPORT_NOTIFY_EMAIL?.trim() || "inhubflow@gmail.com";

  const html = renderBrandedEmailLayout(
    copy.heading,
    `
      <p style="margin:0 0 16px;font-size:14px;line-height:1.6;color:#334155;">
        ${copy.greeting(safeName)}
      </p>
      <div style="margin:0 0 20px;padding:14px 16px;background:#f8fafc;border:1px solid #e2e8f0;border-radius:10px;font-size:13px;color:#334155;">
        <div style="font-weight:700;color:#0f172a;margin-bottom:8px;">${copy.summaryTitle} · ${safeCompany}</div>
        <div style="margin-bottom:4px;"><strong>${copy.planLabel}:</strong> ${safePlan}</div>
        <div style="margin-bottom:4px;"><strong>${copy.slotsLabel}:</strong> ${params.slots}</div>
        <div style="margin-bottom:4px;"><strong>${copy.emailLabel}:</strong> ${safeEmail}</div>
        <div><strong>${copy.dashboardLabel}:</strong> <a href="${safeLoginUrl}" style="color:#0099ff;text-decoration:none;">${safeLoginUrl}</a></div>
      </div>
      <p style="margin:0 0 18px;font-size:14px;line-height:1.6;color:#334155;">
        ${copy.ctaDesc}
      </p>
      <p style="margin:0 0 22px;">
        <a href="${safeActivateUrl}" style="display:inline-block;background:#0099ff;color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;padding:12px 22px;border-radius:8px;">
          ${copy.ctaBtn}
        </a>
      </p>
      <div style="margin:0 0 16px;padding:12px 16px;background:#f0f9ff;border:1px solid #bae6fd;border-radius:8px;font-size:12px;line-height:1.6;color:#0c4a6e;">
        <div style="font-weight:700;margin-bottom:4px;">${copy.stepsTitle}</div>
        <div>${copy.step1}</div>
        <div>${copy.step2}</div>
        <div>${copy.step3}</div>
      </div>
      <p style="margin:0;font-size:12px;line-height:1.5;color:#64748b;">
        ${copy.supportNote}
      </p>
    `
  );

  return sendResendEmail({
    to: params.to,
    subject: copy.subject(params.companyName || "InhubFlow"),
    html,
    text: `${copy.heading} (${params.planName} - ${params.slots} slots). ${copy.emailLabel}: ${params.to}. ${copy.ctaBtn}: ${params.activateUrl}`,
    replyTo: supportEmail,
    template: "welcome",
  });
}

export async function sendPaymentReceiptEmail(params: {
  to: string;
  name?: string;
  companyName?: string;
  planName: string;
  amountFormatted: string;
  currency?: string;
  invoiceUrl?: string | null;
  nextBillingDate?: string | null;
  locale?: "es" | "en" | "pt-BR";
  workspaceId?: string;
}): Promise<SendEmailResult> {
  const lang = params.locale || "es";
  const safeName = escapeHtml(params.name || params.companyName || params.to.split("@")[0]);
  const safePlan = escapeHtml(params.planName);
  const safeAmount = escapeHtml(`${params.amountFormatted} ${(params.currency || "USD").toUpperCase()}`);
  const safeNext = params.nextBillingDate
    ? escapeHtml(new Date(params.nextBillingDate).toLocaleDateString(lang === "en" ? "en-US" : lang === "pt-BR" ? "pt-BR" : "es-ES"))
    : null;
  const supportEmail = process.env.SUPPORT_NOTIFY_EMAIL?.trim() || "inhubflow@gmail.com";

  const copy =
    lang === "en"
      ? {
          subject: `Payment receipt · ${params.planName}`,
          title: "Payment confirmed",
          body: `Hi <strong>${safeName}</strong>, we received your payment of <strong>${safeAmount}</strong> for <strong>${safePlan}</strong>.`,
          nextLabel: "Next billing date",
          btn: "Download receipt / invoice",
        }
      : lang === "pt-BR"
      ? {
          subject: `Comprovante de pagamento · ${params.planName}`,
          title: "Pagamento confirmado",
          body: `Olá <strong>${safeName}</strong>, confirmamos seu pagamento de <strong>${safeAmount}</strong> referente ao <strong>${safePlan}</strong>.`,
          nextLabel: "Próxima cobrança",
          btn: "Baixar recibo / fatura",
        }
      : {
          subject: `Comprobante de pago · ${params.planName}`,
          title: "Pago confirmado",
          body: `Hola <strong>${safeName}</strong>, confirmamos tu pago de <strong>${safeAmount}</strong> correspondiente a <strong>${safePlan}</strong>.`,
          nextLabel: "Próximo cobro",
          btn: "Descargar recibo / factura",
        };

  const html = renderBrandedEmailLayout(
    copy.title,
    `
      <p style="margin:0 0 16px;font-size:14px;line-height:1.6;color:#334155;">${copy.body}</p>
      ${
        safeNext
          ? `<p style="margin:0 0 18px;font-size:13px;color:#475569;"><strong>${copy.nextLabel}:</strong> ${safeNext}</p>`
          : ""
      }
      ${
        params.invoiceUrl
          ? `<p style="margin:0 0 20px;"><a href="${escapeHtml(params.invoiceUrl)}" style="display:inline-block;background:#0099ff;color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;padding:11px 20px;border-radius:8px;">${copy.btn}</a></p>`
          : ""
      }
    `
  );

  return sendResendEmail({
    to: params.to,
    subject: copy.subject,
    html,
    replyTo: supportEmail,
    template: "payment_receipt",
    workspaceId: params.workspaceId,
  });
}

export async function sendPaymentFailedEmail(params: {
  to: string;
  name?: string;
  companyName?: string;
  planName: string;
  billingUrl: string;
  graceDays?: number;
  locale?: "es" | "en" | "pt-BR";
  workspaceId?: string;
}): Promise<SendEmailResult> {
  const lang = params.locale || "es";
  const safeName = escapeHtml(params.name || params.companyName || params.to.split("@")[0]);
  const safePlan = escapeHtml(params.planName);
  const safeUrl = escapeHtml(params.billingUrl);
  const grace = params.graceDays ?? 7;
  const supportEmail = process.env.SUPPORT_NOTIFY_EMAIL?.trim() || "inhubflow@gmail.com";

  const copy =
    lang === "en"
      ? {
          subject: `Action required: Payment failed for ${params.planName}`,
          title: "We couldn't process your payment",
          body: `Hi <strong>${safeName}</strong>, your latest renewal for <strong>${safePlan}</strong> failed. Please update your payment method within ${grace} days to avoid interruption of your LinkedIn campaigns.`,
          btn: "Update payment method",
        }
      : lang === "pt-BR"
      ? {
          subject: `Ação necessária: Falha no pagamento de ${params.planName}`,
          title: "Não foi possível processar seu pagamento",
          body: `Olá <strong>${safeName}</strong>, a renovação do <strong>${safePlan}</strong> falhou. Atualize seu método de pagamento em até ${grace} dias para evitar a suspensão das suas campanhas.`,
          btn: "Atualizar forma de pagamento",
        }
      : {
          subject: `Acción requerida: Falló el pago de ${params.planName}`,
          title: "No pudimos procesar tu pago",
          body: `Hola <strong>${safeName}</strong>, el cobro de renovación de <strong>${safePlan}</strong> falló. Actualiza tu método de pago dentro de los próximos ${grace} días para evitar la pausa de tus campañas y cuentas.`,
          btn: "Actualizar método de pago",
        };

  const html = renderBrandedEmailLayout(
    copy.title,
    `
      <p style="margin:0 0 20px;font-size:14px;line-height:1.6;color:#334155;">${copy.body}</p>
      <p style="margin:0 0 20px;">
        <a href="${safeUrl}" style="display:inline-block;background:#d97706;color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;padding:12px 22px;border-radius:8px;">
          ${copy.btn}
        </a>
      </p>
    `
  );

  return sendResendEmail({
    to: params.to,
    subject: copy.subject,
    html,
    replyTo: supportEmail,
    template: "payment_failed",
    workspaceId: params.workspaceId,
  });
}

export async function sendPlanChangedEmail(params: {
  to: string;
  name?: string;
  companyName?: string;
  previousPlanName?: string;
  newPlanName: string;
  newSlots: number;
  dashboardUrl: string;
  locale?: "es" | "en" | "pt-BR";
  workspaceId?: string;
}): Promise<SendEmailResult> {
  const lang = params.locale || "es";
  const safeName = escapeHtml(params.name || params.companyName || params.to.split("@")[0]);
  const safeNewPlan = escapeHtml(params.newPlanName);
  const safeUrl = escapeHtml(params.dashboardUrl);
  const supportEmail = process.env.SUPPORT_NOTIFY_EMAIL?.trim() || "inhubflow@gmail.com";

  const copy =
    lang === "en"
      ? {
          subject: `Your plan is now ${params.newPlanName}`,
          title: "Plan updated",
          body: `Hi <strong>${safeName}</strong>, your workspace is now on <strong>${safeNewPlan}</strong> with <strong>${params.newSlots}</strong> LinkedIn account slots.`,
          btn: "Open Dashboard",
        }
      : lang === "pt-BR"
      ? {
          subject: `Seu plano agora é ${params.newPlanName}`,
          title: "Plano atualizado",
          body: `Olá <strong>${safeName}</strong>, seu workspace foi atualizado para o <strong>${safeNewPlan}</strong> com <strong>${params.newSlots}</strong> slots de contas LinkedIn.`,
          btn: "Abrir Dashboard",
        }
      : {
          subject: `Tu plan ahora es ${params.newPlanName}`,
          title: "Plan actualizado",
          body: `Hola <strong>${safeName}</strong>, tu workspace se actualizó a <strong>${safeNewPlan}</strong> con <strong>${params.newSlots}</strong> slots de cuentas de LinkedIn.`,
          btn: "Ir al Dashboard",
        };

  const html = renderBrandedEmailLayout(
    copy.title,
    `
      <p style="margin:0 0 20px;font-size:14px;line-height:1.6;color:#334155;">${copy.body}</p>
      <p style="margin:0 0 20px;">
        <a href="${safeUrl}" style="display:inline-block;background:#0099ff;color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;padding:12px 22px;border-radius:8px;">
          ${copy.btn}
        </a>
      </p>
    `
  );

  return sendResendEmail({
    to: params.to,
    subject: copy.subject,
    html,
    replyTo: supportEmail,
    template: "plan_changed",
    workspaceId: params.workspaceId,
  });
}

export async function sendSubscriptionCanceledEmail(params: {
  to: string;
  name?: string;
  companyName?: string;
  planName: string;
  endsAt?: string | null;
  reactivateUrl: string;
  locale?: "es" | "en" | "pt-BR";
  workspaceId?: string;
}): Promise<SendEmailResult> {
  const lang = params.locale || "es";
  const safeName = escapeHtml(params.name || params.companyName || params.to.split("@")[0]);
  const safePlan = escapeHtml(params.planName);
  const safeUrl = escapeHtml(params.reactivateUrl);
  const supportEmail = process.env.SUPPORT_NOTIFY_EMAIL?.trim() || "inhubflow@gmail.com";

  const copy =
    lang === "en"
      ? {
          subject: `Subscription canceled · ${params.planName}`,
          title: "Subscription canceled",
          body: `Hi <strong>${safeName}</strong>, your <strong>${safePlan}</strong> subscription has been canceled or suspended. Your leads and workspace settings remain safely stored if you decide to reactivate.`,
          btn: "Reactivate subscription",
        }
      : lang === "pt-BR"
      ? {
          subject: `Assinatura cancelada · ${params.planName}`,
          title: "Assinatura cancelada",
          body: `Olá <strong>${safeName}</strong>, sua assinatura do <strong>${safePlan}</strong> foi cancelada ou suspensa. Seus leads e configurações continuam salvos caso queira reativar.`,
          btn: "Reativar assinatura",
        }
      : {
          subject: `Suscripción cancelada · ${params.planName}`,
          title: "Suscripción cancelada",
          body: `Hola <strong>${safeName}</strong>, tu suscripción de <strong>${safePlan}</strong> fue cancelada o suspendida. Conservamos tus leads y configuración intactos por si decides reactivarla.`,
          btn: "Reactivar suscripción",
        };

  const html = renderBrandedEmailLayout(
    copy.title,
    `
      <p style="margin:0 0 20px;font-size:14px;line-height:1.6;color:#334155;">${copy.body}</p>
      <p style="margin:0 0 20px;">
        <a href="${safeUrl}" style="display:inline-block;background:#0099ff;color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;padding:12px 22px;border-radius:8px;">
          ${copy.btn}
        </a>
      </p>
    `
  );

  return sendResendEmail({
    to: params.to,
    subject: copy.subject,
    html,
    replyTo: supportEmail,
    template: "subscription_canceled",
    workspaceId: params.workspaceId,
  });
}
