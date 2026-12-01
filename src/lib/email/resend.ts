import "server-only";

export interface SendEmailInput {
  to: string | string[];
  subject: string;
  html: string;
  text?: string;
  replyTo?: string;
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
  if (!apiKey) {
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
      return { ok: false, error: msg };
    }

    return { ok: true, id: data.id };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("[Resend] Error de red:", msg);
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
  });
}
