import "server-only";
import { getSocialSellingDb } from "@/lib/persistence/db";

export interface BillingInvoiceRecord {
  id: string;
  workspaceId: string;
  provider: string;
  providerInvoiceId?: string | null;
  amountCents: number;
  currency: string;
  status: "paid" | "open" | "failed" | "refunded" | string;
  description: string;
  invoicePdfUrl?: string | null;
  hostedInvoiceUrl?: string | null;
  periodStart?: string | null;
  periodEnd?: string | null;
  paidAt?: string | null;
  createdAt: string;
}

export interface EmailLogRecord {
  id: string;
  workspaceId?: string | null;
  recipient: string;
  template: string;
  subject: string;
  status: "sent" | "failed" | "skipped" | string;
  resendId?: string | null;
  errorMessage?: string | null;
  createdAt: string;
}

export interface WorkspaceTeamMemberInfo {
  id: string;
  email: string;
  name: string;
  assignedAccountId: string | null;
  hasPassword: boolean;
  createdAt: string;
}

export interface WorkspaceLinkedInAccountInfo {
  id: string;
  unipileAccountId: string | null;
  name: string;
  status: string;
  updatedAt: string;
}

interface InvoiceRow {
  id: string;
  workspace_id: string;
  provider: string;
  provider_invoice_id: string | null;
  amount_cents: number;
  currency: string;
  status: string;
  description: string;
  invoice_pdf_url: string | null;
  hosted_invoice_url: string | null;
  period_start: string | null;
  period_end: string | null;
  paid_at: string | null;
  created_at: string;
}

interface EmailLogRow {
  id: string;
  workspace_id: string | null;
  recipient: string;
  template: string;
  subject: string;
  status: string;
  resend_id: string | null;
  error_message: string | null;
  created_at: string;
}

function mapInvoiceRow(row: InvoiceRow): BillingInvoiceRecord {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    provider: row.provider,
    providerInvoiceId: row.provider_invoice_id,
    amountCents: Number(row.amount_cents || 0),
    currency: row.currency || "USD",
    status: row.status || "paid",
    description: row.description || "",
    invoicePdfUrl: row.invoice_pdf_url,
    hostedInvoiceUrl: row.hosted_invoice_url,
    periodStart: row.period_start,
    periodEnd: row.period_end,
    paidAt: row.paid_at,
    createdAt: row.created_at,
  };
}

function mapEmailLogRow(row: EmailLogRow): EmailLogRecord {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    recipient: row.recipient,
    template: row.template,
    subject: row.subject,
    status: row.status,
    resendId: row.resend_id,
    errorMessage: row.error_message,
    createdAt: row.created_at,
  };
}

export function listBillingInvoicesByWorkspace(
  workspaceId: string,
  limit = 50
): BillingInvoiceRecord[] {
  const db = getSocialSellingDb();
  const rows = db
    .prepare(
      `SELECT * FROM billing_invoices_v2
       WHERE workspace_id = ?
       ORDER BY COALESCE(paid_at, created_at) DESC
       LIMIT ?`
    )
    .all(workspaceId, limit) as InvoiceRow[];
  return rows.map(mapInvoiceRow);
}

export function createBillingInvoice(input: {
  workspaceId: string;
  provider?: string;
  providerInvoiceId?: string | null;
  amountCents: number;
  currency?: string;
  status?: string;
  description?: string;
  invoicePdfUrl?: string | null;
  hostedInvoiceUrl?: string | null;
  periodStart?: string | null;
  periodEnd?: string | null;
  paidAt?: string | null;
}): BillingInvoiceRecord {
  const db = getSocialSellingDb();
  const now = new Date().toISOString();
  const id = `inv-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

  db.prepare(
    `INSERT INTO billing_invoices_v2 (
      id, workspace_id, provider, provider_invoice_id, amount_cents, currency,
      status, description, invoice_pdf_url, hosted_invoice_url, period_start,
      period_end, paid_at, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    input.workspaceId,
    input.provider || "manual",
    input.providerInvoiceId || null,
    Math.max(0, Math.round(input.amountCents)),
    (input.currency || "USD").toUpperCase(),
    input.status || "paid",
    (input.description || "Suscripción InhubFlow").trim(),
    input.invoicePdfUrl || null,
    input.hostedInvoiceUrl || null,
    input.periodStart || null,
    input.periodEnd || null,
    input.paidAt || now,
    now
  );

  const row = db
    .prepare("SELECT * FROM billing_invoices_v2 WHERE id = ?")
    .get(id) as InvoiceRow;
  return mapInvoiceRow(row);
}

export function recordEmailLog(input: {
  workspaceId?: string | null;
  recipient: string;
  template?: string;
  subject: string;
  status: "sent" | "failed" | "skipped" | string;
  resendId?: string | null;
  errorMessage?: string | null;
}): void {
  try {
    const db = getSocialSellingDb();
    const now = new Date().toISOString();
    const id = `eml-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    db.prepare(
      `INSERT INTO email_logs_v2 (
        id, workspace_id, recipient, template, subject, status, resend_id, error_message, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      id,
      input.workspaceId || null,
      input.recipient.trim().toLowerCase(),
      input.template || "general",
      input.subject,
      input.status,
      input.resendId || null,
      input.errorMessage || null,
      now
    );
  } catch (err) {
    console.warn("[billing-db] Error guardando email_logs_v2:", err);
  }
}

export function listEmailLogsForSubscriber(
  workspaceId: string,
  email: string,
  limit = 40
): EmailLogRecord[] {
  const db = getSocialSellingDb();
  const cleanEmail = email.trim().toLowerCase();
  const rows = db
    .prepare(
      `SELECT * FROM email_logs_v2
       WHERE workspace_id = ? OR LOWER(recipient) = LOWER(?)
       ORDER BY created_at DESC
       LIMIT ?`
    )
    .all(workspaceId, cleanEmail, limit) as EmailLogRow[];
  return rows.map(mapEmailLogRow);
}

export function listWorkspaceTeamAndAccounts(workspaceId: string): {
  teamMembers: WorkspaceTeamMemberInfo[];
  linkedinAccounts: WorkspaceLinkedInAccountInfo[];
} {
  const db = getSocialSellingDb();

  const memberRows = db
    .prepare(
      `SELECT id, email, name, assigned_account_id, password_hash, created_at
       FROM saas_subscribers
       WHERE parent_workspace_id = ? AND role = 'member'
       ORDER BY created_at DESC`
    )
    .all(workspaceId) as Array<{
      id: string;
      email: string;
      name: string;
      assigned_account_id: string | null;
      password_hash: string | null;
      created_at: string;
    }>;

  const accountRows = db
    .prepare(
      `SELECT id, unipile_account_id, name, status, updated_at
       FROM linkedin_accounts_v2
       WHERE workspace_id = ?
       ORDER BY updated_at DESC`
    )
    .all(workspaceId) as Array<{
      id: string;
      unipile_account_id: string | null;
      name: string;
      status: string;
      updated_at: string;
    }>;

  return {
    teamMembers: memberRows.map((m) => ({
      id: m.id,
      email: m.email,
      name: m.name,
      assignedAccountId: m.assigned_account_id,
      hasPassword: Boolean(m.password_hash && m.password_hash.trim().length > 0),
      createdAt: m.created_at,
    })),
    linkedinAccounts: accountRows.map((a) => ({
      id: a.id,
      unipileAccountId: a.unipile_account_id,
      name: a.name,
      status: a.status,
      updatedAt: a.updated_at,
    })),
  };
}
