import "server-only";
import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";

const databaseGlobal = globalThis as typeof globalThis & {
  inhubflowDb?: Database.Database;
};

export function getSocialSellingDataDir(): string {
  const databasePath = process.env.INHUBFLOW_DB_PATH
    ? path.resolve(/*turbopackIgnore: true*/ process.env.INHUBFLOW_DB_PATH)
    : path.join(process.cwd(), "data", "social-selling.db");
  return path.dirname(databasePath);
}

function openDatabase(): Database.Database {
  const databasePath = process.env.INHUBFLOW_DB_PATH
    ? path.resolve(/*turbopackIgnore: true*/ process.env.INHUBFLOW_DB_PATH)
    : path.join(process.cwd(), "data", "social-selling.db");
  fs.mkdirSync(path.dirname(databasePath), { recursive: true });
  const db = new Database(databasePath);
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  db.pragma("busy_timeout = 5000");
  db.exec(`
    CREATE TABLE IF NOT EXISTS app_schema_migrations (
      version INTEGER PRIMARY KEY,
      applied_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);
  applyInitialSchema(db);
  ensureViralPostsSchema(db);
  ensureSignalMonitorsSchema(db);
  ensureLeadsCrmSchema(db);
  ensureLinearCampaignsSchema(db);
  ensureInboxSchema(db);
  ensureSdrSchema(db);
  ensureWorkspaceSettingsSchema(db);
  ensureTeamSchema(db);
  ensureLinkedInAccountsV2Schema(db);
  ensurePipelineSchema(db);
  ensureSaasSubscribersSchema(db);
  ensureAgentSessionsSchema(db);
  ensureProspectRegistrySchema(db);
  ensureNotificationsSchema(db);
  ensureHarvestQueueSchema(db);
  ensureAvatarCacheSchema(db);
  ensureValueCommentsSchema(db);
  if (process.env.INHUBFLOW_DEMO_PERSISTENCE === "true") {
    const { seedDemoWorkspace } = require("./demo-seed") as typeof import("./demo-seed");
    seedDemoWorkspace(db);
  }
  return db;
}

function applyInitialSchema(db: Database.Database): void {
  const migration = db.prepare("SELECT version FROM app_schema_migrations WHERE version = 1").get();
  if (migration) return;

  db.transaction(() => {
    db.exec(`
      CREATE TABLE IF NOT EXISTS workspaces (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE IF NOT EXISTS workspace_members (
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL,
        role TEXT NOT NULL CHECK(role IN ('owner', 'admin', 'member')),
        PRIMARY KEY (workspace_id, user_id)
      );
      CREATE TABLE IF NOT EXISTS linkedin_accounts (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        owner_user_id TEXT NOT NULL,
        unipile_account_id TEXT,
        name TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'CONNECTING',
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE (workspace_id, unipile_account_id)
      );
      CREATE TABLE IF NOT EXISTS leads (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        account_id TEXT REFERENCES linkedin_accounts(id) ON DELETE SET NULL,
        provider_id TEXT,
        profile_url TEXT,
        full_name TEXT NOT NULL,
        headline TEXT,
        source TEXT NOT NULL DEFAULT 'manual',
        stage TEXT NOT NULL DEFAULT 'captured',
        metadata_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE (workspace_id, provider_id)
      );
      CREATE TABLE IF NOT EXISTS conversations (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        account_id TEXT NOT NULL REFERENCES linkedin_accounts(id) ON DELETE CASCADE,
        lead_id TEXT REFERENCES leads(id) ON DELETE SET NULL,
        external_chat_id TEXT NOT NULL,
        last_message TEXT NOT NULL DEFAULT '',
        last_message_at TEXT NOT NULL DEFAULT (datetime('now')),
        unread INTEGER NOT NULL DEFAULT 0,
        UNIQUE (account_id, external_chat_id)
      );
      CREATE TABLE IF NOT EXISTS conversation_messages (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
        external_message_id TEXT NOT NULL,
        direction TEXT NOT NULL CHECK(direction IN ('inbound', 'outbound')),
        sender_name TEXT,
        body TEXT NOT NULL DEFAULT '',
        sent_at TEXT NOT NULL,
        metadata_json TEXT NOT NULL DEFAULT '{}',
        UNIQUE (workspace_id, external_message_id)
      );
      CREATE TABLE IF NOT EXISTS webhook_events (
        id TEXT PRIMARY KEY,
        workspace_id TEXT,
        provider TEXT NOT NULL,
        external_event_id TEXT,
        event_type TEXT NOT NULL,
        payload_json TEXT NOT NULL,
        result_json TEXT,
        status TEXT NOT NULL DEFAULT 'received' CHECK(status IN ('received', 'processed', 'ignored', 'failed')),
        attempts INTEGER NOT NULL DEFAULT 0,
        received_at TEXT NOT NULL DEFAULT (datetime('now')),
        processed_at TEXT,
        error_message TEXT
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_webhook_events_external_id
        ON webhook_events(provider, external_event_id) WHERE external_event_id IS NOT NULL;
      CREATE TABLE IF NOT EXISTS campaign_workflows (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        name TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'draft',
        workflow_json TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE IF NOT EXISTS campaign_executions (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        workflow_id TEXT NOT NULL REFERENCES campaign_workflows(id) ON DELETE CASCADE,
        account_id TEXT NOT NULL REFERENCES linkedin_accounts(id) ON DELETE CASCADE,
        lead_id TEXT NOT NULL REFERENCES leads(id) ON DELETE CASCADE,
        state TEXT NOT NULL DEFAULT 'pending',
        current_node_id TEXT,
        next_step_at TEXT,
        history_json TEXT NOT NULL DEFAULT '[]',
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE (workflow_id, lead_id)
      );
      CREATE TABLE IF NOT EXISTS campaign_execution_logs (
        id TEXT PRIMARY KEY,
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        execution_id TEXT REFERENCES campaign_executions(id) ON DELETE SET NULL,
        node_id TEXT,
        status TEXT NOT NULL,
        message TEXT NOT NULL,
        details_json TEXT NOT NULL DEFAULT '{}',
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      );
      CREATE TABLE IF NOT EXISTS account_daily_pacing (
        workspace_id TEXT NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
        account_id TEXT NOT NULL REFERENCES linkedin_accounts(id) ON DELETE CASCADE,
        action_date TEXT NOT NULL,
        invitations_sent INTEGER NOT NULL DEFAULT 0,
        messages_sent INTEGER NOT NULL DEFAULT 0,
        profiles_visited INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (account_id, action_date)
      );
      CREATE INDEX IF NOT EXISTS idx_leads_workspace_stage ON leads(workspace_id, stage);
      CREATE INDEX IF NOT EXISTS idx_conversations_workspace_account ON conversations(workspace_id, account_id);
      CREATE INDEX IF NOT EXISTS idx_messages_conversation_time ON conversation_messages(conversation_id, sent_at);
      CREATE INDEX IF NOT EXISTS idx_webhook_workspace_received ON webhook_events(workspace_id, received_at);
      CREATE INDEX IF NOT EXISTS idx_executions_workspace_state ON campaign_executions(workspace_id, state);
    `);
    db.prepare("INSERT INTO app_schema_migrations(version) VALUES (1)").run();
  })();
}

function ensureWorkspaceIdColumn(
  db: Database.Database,
  tableName: string,
  indexName?: string
): void {
  const columns = db.prepare(`PRAGMA table_info(${tableName})`).all() as Array<{ name: string }>;
  if (!columns.some((col) => col.name === "workspace_id")) {
    db.exec(`ALTER TABLE ${tableName} ADD COLUMN workspace_id TEXT NOT NULL DEFAULT 'default';`);
  }
  if (indexName) {
    db.exec(`CREATE INDEX IF NOT EXISTS ${indexName} ON ${tableName}(workspace_id);`);
  }
}

function ensureViralPostsSchema(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS viral_posts (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL DEFAULT 'default',
      title TEXT NOT NULL,
      format TEXT NOT NULL DEFAULT 'text',
      content TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'draft',
      scheduled_at TEXT,
      published_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      target_account_id TEXT,
      target_language TEXT,
      linkedin_post_id TEXT,
      post_url TEXT,
      lead_magnet_keyword TEXT,
      auto_dm_enabled INTEGER NOT NULL DEFAULT 0,
      auto_dm_message TEXT,
      auto_like_comment INTEGER NOT NULL DEFAULT 1,
      metadata_json TEXT NOT NULL DEFAULT '{}'
    );
    CREATE INDEX IF NOT EXISTS idx_viral_posts_status_scheduled ON viral_posts(status, scheduled_at);
  `);
}

function ensureSignalMonitorsSchema(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS signal_monitors (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL DEFAULT 'default',
      level TEXT NOT NULL,
      title TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active',
      leads_count INTEGER NOT NULL DEFAULT 0,
      last_scan_at TEXT,
      last_scan_at_iso TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      metadata_json TEXT NOT NULL DEFAULT '{}'
    );
    CREATE INDEX IF NOT EXISTS idx_signal_monitors_level_status ON signal_monitors(level, status);
  `);
  ensureWorkspaceIdColumn(db, "signal_monitors", "idx_signal_monitors_ws");
}

function ensureLeadsCrmSchema(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS crm_lead_lists (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL DEFAULT 'default',
      name TEXT NOT NULL,
      signal_level TEXT NOT NULL DEFAULT 'level_1',
      leads_count INTEGER NOT NULL DEFAULT 0,
      assigned_campaign TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      metadata_json TEXT NOT NULL DEFAULT '{}'
    );
    CREATE TABLE IF NOT EXISTS crm_leads_360 (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL DEFAULT 'default',
      list_id TEXT,
      full_name TEXT NOT NULL,
      linkedin_url TEXT,
      stage TEXT NOT NULL DEFAULT 'lead_captured',
      sequence_status TEXT NOT NULL DEFAULT 'in_progress',
      intent_score INTEGER NOT NULL DEFAULT 80,
      language TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      metadata_json TEXT NOT NULL DEFAULT '{}'
    );
    CREATE INDEX IF NOT EXISTS idx_crm_leads_list_stage ON crm_leads_360(list_id, stage);
  `);
  ensureWorkspaceIdColumn(db, "crm_lead_lists", "idx_crm_lead_lists_ws");
  ensureWorkspaceIdColumn(db, "crm_leads_360", "idx_crm_leads_360_ws");
}

function ensureLinearCampaignsSchema(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS linear_campaigns (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL DEFAULT 'default',
      name TEXT NOT NULL,
      code TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      metadata_json TEXT NOT NULL DEFAULT '{}'
    );
    CREATE TABLE IF NOT EXISTS campaign_daily_pacing_v2 (
      account_id TEXT NOT NULL,
      action_date TEXT NOT NULL,
      invitations_sent INTEGER NOT NULL DEFAULT 0,
      dms_sent INTEGER NOT NULL DEFAULT 0,
      profiles_visited INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (account_id, action_date)
    );
    CREATE TABLE IF NOT EXISTS campaign_execution_logs_v2 (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL DEFAULT 'default',
      campaign_id TEXT NOT NULL,
      lead_id TEXT NOT NULL,
      lead_name TEXT NOT NULL,
      node_id TEXT NOT NULL,
      node_label TEXT NOT NULL,
      node_type TEXT NOT NULL,
      timestamp TEXT NOT NULL,
      status TEXT NOT NULL,
      message TEXT NOT NULL,
      details_json TEXT NOT NULL DEFAULT '{}'
    );
    CREATE INDEX IF NOT EXISTS idx_campaign_logs_v2_time ON campaign_execution_logs_v2(timestamp DESC);
  `);
  ensureWorkspaceIdColumn(db, "linear_campaigns", "idx_linear_campaigns_ws");
  ensureWorkspaceIdColumn(db, "campaign_execution_logs_v2", "idx_campaign_logs_v2_ws");
}

function ensureInboxSchema(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS inbox_conversations_v2 (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL DEFAULT 'default',
      lead_id TEXT,
      lead_name TEXT NOT NULL,
      unipile_chat_id TEXT,
      crm_stage_id TEXT,
      unread INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL,
      metadata_json TEXT NOT NULL DEFAULT '{}'
    );
    CREATE INDEX IF NOT EXISTS idx_inbox_conv_v2_updated ON inbox_conversations_v2(updated_at DESC);
  `);
  ensureWorkspaceIdColumn(db, "inbox_conversations_v2", "idx_inbox_conv_v2_ws");
}

function ensureSdrSchema(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS sdr_state_v2 (
      key TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL DEFAULT 'default',
      updated_at TEXT NOT NULL,
      payload_json TEXT NOT NULL DEFAULT '{}'
    );
  `);
  ensureWorkspaceIdColumn(db, "sdr_state_v2", "idx_sdr_state_v2_ws");
}

function ensureWorkspaceSettingsSchema(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS workspace_settings_v2 (
      key TEXT PRIMARY KEY,
      updated_at TEXT NOT NULL,
      payload_json TEXT NOT NULL DEFAULT '{}'
    );
  `);
}

function ensureTeamSchema(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS team_members_v2 (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL DEFAULT 'default',
      email TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      payload_json TEXT NOT NULL DEFAULT '{}'
    );
    CREATE TABLE IF NOT EXISTS team_invitations_v2 (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL DEFAULT 'default',
      email TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      updated_at TEXT NOT NULL,
      payload_json TEXT NOT NULL DEFAULT '{}'
    );
  `);
}

function ensureLinkedInAccountsV2Schema(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS linkedin_accounts_v2 (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL DEFAULT 'default',
      unipile_account_id TEXT,
      name TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'OK',
      updated_at TEXT NOT NULL,
      payload_json TEXT NOT NULL DEFAULT '{}'
    );
  `);
  ensureWorkspaceIdColumn(db, "linkedin_accounts_v2", "idx_linkedin_accounts_v2_ws");

  const jimmyPayload = JSON.stringify({
    id: "acc-li-acc_01m87cbk01fvqa4n010bz6kak5",
    unipileAccountId: "acc_01m87cbk01fvqa4n010bz6kak5",
    name: "Jimmy Guerra",
    email: "jimmyrafael310@gmail.com",
    headline: "Perfil LinkedIn Conectado",
    publicProfileUrl: "https://www.linkedin.com",
    profilePictureUrl: "/images/user/owner.png",
    status: "OK",
    authMode: "hosted",
    connectedAt: "2026-11-24T18:16:28.502Z",
    lastSyncAt: "Sincronizado con InhubFlow Cloud (Unipile v2)",
    dailyActionsCount: { invitationsSent: 0, messagesSent: 0, profilesVisited: 0 },
    daily_connection_limit: 20,
    daily_message_limit: 20,
    daily_visit_limit: 20,
    active_hours_start: 9,
    active_hours_end: 18,
    timezone: "America/Sao_Paulo",
    working_days: "1,2,3,4,5",
    targetLanguage: "pt",
    ownerId: "usr-client-jimmy-guerra",
    assignedUserId: "usr-client-jimmy-guerra",
    assignedUserName: "Jimmy Guerra",
  });

  db.prepare(`
    INSERT OR IGNORE INTO linkedin_accounts_v2 (
      id, workspace_id, unipile_account_id, name, status, updated_at, payload_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(
    "acc-li-acc_01m87cbk01fvqa4n010bz6kak5",
    "usr-client-jimmy-guerra",
    "acc_01m87cbk01fvqa4n010bz6kak5",
    "Jimmy Guerra",
    "OK",
    "2026-11-24T18:16:28.502Z",
    jimmyPayload
  );

  // Backfill workspace_id para cuentas existentes según ownerId en payload_json
  const rows = db
    .prepare("SELECT id, workspace_id, payload_json FROM linkedin_accounts_v2 WHERE workspace_id = 'default'")
    .all() as Array<{ id: string; workspace_id: string; payload_json: string }>;
  for (const r of rows) {
    try {
      const parsed = JSON.parse(r.payload_json) as { ownerId?: string };
      if (parsed.ownerId && parsed.ownerId.trim() && parsed.ownerId !== "default") {
        db.prepare("UPDATE linkedin_accounts_v2 SET workspace_id = ? WHERE id = ?").run(
          parsed.ownerId.trim(),
          r.id
        );
      }
    } catch {
      // ignore malformed json
    }
  }
}

function ensurePipelineSchema(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS pipeline_deals_v2 (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL DEFAULT 'default',
      lead_id TEXT,
      stage_id TEXT NOT NULL DEFAULT 'lead_captured',
      updated_at TEXT NOT NULL,
      payload_json TEXT NOT NULL DEFAULT '{}'
    );
    CREATE INDEX IF NOT EXISTS idx_pipeline_deals_v2_stage ON pipeline_deals_v2(stage_id);
  `);
  ensureWorkspaceIdColumn(db, "pipeline_deals_v2", "idx_pipeline_deals_v2_ws");
}

function ensureSaasSubscribersSchema(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS saas_subscribers (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'client_admin' CHECK(role IN ('super_admin', 'client_admin', 'member')),
      company_name TEXT,
      plan_tier TEXT NOT NULL DEFAULT 'starter',
      slots_limit INTEGER NOT NULL DEFAULT 1,
      subscription_status TEXT NOT NULL DEFAULT 'active',
      lemon_subscription_id TEXT,
      lemon_customer_id TEXT,
      billing_period TEXT DEFAULT 'monthly',
      avatar_url TEXT,
      assigned_account_id TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_saas_subscribers_email ON saas_subscribers(email);
    CREATE INDEX IF NOT EXISTS idx_saas_subscribers_lemon_sub ON saas_subscribers(lemon_subscription_id);
  `);

  const columns = db.prepare("PRAGMA table_info(saas_subscribers)").all() as { name: string }[];
  const existingCols = new Set(columns.map((c) => c.name));
  const extraCols: Array<[string, string]> = [
    ["password_hash", "TEXT"],
    ["parent_workspace_id", "TEXT"],
    ["phone", "TEXT"],
    ["country", "TEXT"],
    ["tax_id", "TEXT"],
    ["billing_name", "TEXT"],
    ["billing_address", "TEXT"],
    ["payment_method_label", "TEXT"],
    ["next_billing_date", "TEXT"],
    ["admin_notes", "TEXT"],
    ["billing_provider", "TEXT"],
    ["provider_customer_id", "TEXT"],
    ["provider_subscription_id", "TEXT"],
    ["cancel_at_period_end", "INTEGER DEFAULT 0"],
    ["trial_ends_at", "TEXT"],
    ["grace_period_ends_at", "TEXT"],
    ["payment_method_brand", "TEXT"],
    ["payment_method_last4", "TEXT"],
    ["payment_method_exp", "TEXT"],
  ];
  for (const [colName, colType] of extraCols) {
    if (!existingCols.has(colName)) {
      db.exec(`ALTER TABLE saas_subscribers ADD COLUMN ${colName} ${colType};`);
    }
  }

  db.exec(`
    CREATE TABLE IF NOT EXISTS password_reset_tokens_v2 (
      token_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      email TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      used_at TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_password_reset_tokens_email ON password_reset_tokens_v2(email);

    CREATE TABLE IF NOT EXISTS support_tickets_v2 (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL DEFAULT 'default',
      user_id TEXT,
      user_email TEXT,
      user_name TEXT,
      subject TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'technical',
      priority TEXT NOT NULL DEFAULT 'medium',
      status TEXT NOT NULL DEFAULT 'open',
      description TEXT NOT NULL DEFAULT '',
      last_reply TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_support_tickets_ws ON support_tickets_v2(workspace_id);

    CREATE TABLE IF NOT EXISTS billing_invoices_v2 (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL,
      provider TEXT NOT NULL DEFAULT 'manual',
      provider_invoice_id TEXT,
      amount_cents INTEGER NOT NULL DEFAULT 0,
      currency TEXT NOT NULL DEFAULT 'USD',
      status TEXT NOT NULL DEFAULT 'paid',
      description TEXT NOT NULL DEFAULT '',
      invoice_pdf_url TEXT,
      hosted_invoice_url TEXT,
      period_start TEXT,
      period_end TEXT,
      paid_at TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_billing_invoices_ws ON billing_invoices_v2(workspace_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS email_logs_v2 (
      id TEXT PRIMARY KEY,
      workspace_id TEXT,
      recipient TEXT NOT NULL,
      template TEXT NOT NULL DEFAULT 'general',
      subject TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'sent',
      resend_id TEXT,
      error_message TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_email_logs_recipient ON email_logs_v2(recipient, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_email_logs_ws ON email_logs_v2(workspace_id, created_at DESC);
  `);

  const countRow = db.prepare("SELECT COUNT(*) as total FROM saas_subscribers").get() as { total: number };
  if (countRow.total === 0) {
    const insert = db.prepare(`
      INSERT INTO saas_subscribers (
        id, email, name, role, company_name, plan_tier, slots_limit,
        subscription_status, avatar_url, assigned_account_id, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    insert.run(
      "usr-super-admin-01",
      "inhubflow@gmail.com",
      "SuperAdmin",
      "super_admin",
      "InhubFlow Headquarters",
      "custom",
      999,
      "active",
      "/images/user/owner.png",
      null,
      "2026-09-01T08:00:00.000Z",
      "2026-10-19T08:00:00.000Z"
    );
    insert.run(
      "usr-client-roberto-agencia",
      "robertoorse.agencia@gmail.com",
      "Roberto OrSe Agencia",
      "client_admin",
      "Roberto OrSe Agencia",
      "business",
      10,
      "active",
      "https://media.licdn.com/dms/image/v2/D4E03AQETqM_x3Dg7UA/profile-displayphoto-shrink_800_800/B4EZkzyXuFGwAc-/0/1757510466710?e=1793836800&v=beta&t=ti_Vff5L4ZlFHs8iYo8trtcyT1hKT4EikEtlwieUi0U",
      "acc-li-acc_01m87cbk01fvqa4n010bz6kak5",
      "2026-10-01T08:00:00.000Z",
      "2026-11-17T08:00:00.000Z"
    );
  }

  db.prepare(`
    INSERT OR IGNORE INTO saas_subscribers (
      id, email, name, role, company_name, plan_tier, slots_limit,
      subscription_status, avatar_url, assigned_account_id, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    "usr-client-jimmy-guerra",
    "jimmyrafael310@gmail.com",
    "Jimmy Guerra",
    "client_admin",
    "Jimmy Guerra",
    "business",
    10,
    "active",
    "/images/user/owner.png",
    "acc-li-acc_01m87cbk01fvqa4n010bz6kak5",
    "2026-11-24T18:16:28.502Z",
    "2026-11-24T18:16:28.502Z"
  );
}

export function ensureAgentSessionsSchema(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS agent_sessions_v1 (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL DEFAULT 'default',
      user_id TEXT NOT NULL,
      title TEXT NOT NULL DEFAULT 'Nueva conversación',
      locale TEXT NOT NULL DEFAULT 'es',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_agent_sessions_ws_user
      ON agent_sessions_v1(workspace_id, user_id, updated_at DESC);

    CREATE TABLE IF NOT EXISTS agent_messages_v1 (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL REFERENCES agent_sessions_v1(id) ON DELETE CASCADE,
      workspace_id TEXT NOT NULL DEFAULT 'default',
      sender TEXT NOT NULL CHECK(sender IN ('user', 'bot')),
      text TEXT NOT NULL DEFAULT '',
      cards_json TEXT,
      meta_json TEXT,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_agent_messages_session_time
      ON agent_messages_v1(session_id, created_at ASC);
  `);
}

export function ensureProspectRegistrySchema(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS workspace_prospect_registry (
      workspace_id TEXT NOT NULL,
      person_key TEXT NOT NULL,
      full_name TEXT,
      linkedin_url TEXT,
      provider_id TEXT,
      owner_account_id TEXT,
      owner_user_id TEXT,
      status TEXT NOT NULL DEFAULT 'available',
      active_campaign_id TEXT,
      active_product_key TEXT,
      last_touch_at TEXT,
      cooldown_until TEXT,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (workspace_id, person_key)
    );
    CREATE INDEX IF NOT EXISTS idx_prospect_registry_status
      ON workspace_prospect_registry(workspace_id, status);
    CREATE TABLE IF NOT EXISTS workspace_prospect_product_history (
      workspace_id TEXT NOT NULL,
      person_key TEXT NOT NULL,
      product_key TEXT NOT NULL,
      campaign_id TEXT,
      owner_account_id TEXT,
      first_contact_at TEXT NOT NULL,
      last_contact_at TEXT NOT NULL,
      PRIMARY KEY (workspace_id, person_key, product_key)
    );
    CREATE TABLE IF NOT EXISTS prospect_step_locks (
      workspace_id TEXT NOT NULL,
      person_key TEXT NOT NULL,
      campaign_id TEXT NOT NULL,
      step_id TEXT NOT NULL,
      account_id TEXT,
      locked_at TEXT NOT NULL,
      PRIMARY KEY (workspace_id, person_key, campaign_id, step_id)
    );
  `);
}

export function ensureNotificationsSchema(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS workspace_notifications_v1 (
      id TEXT PRIMARY KEY,
      workspace_id TEXT NOT NULL,
      target_user_id TEXT,
      target_account_id TEXT,
      category TEXT NOT NULL,
      severity TEXT NOT NULL DEFAULT 'info',
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      action_url TEXT,
      entity_key TEXT,
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_notifications_ws_created
      ON workspace_notifications_v1(workspace_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_notifications_ws_read
      ON workspace_notifications_v1(workspace_id, is_read);
  `);
}

export function ensureHarvestQueueSchema(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS post_harvest_cursors_v1 (
      workspace_id TEXT NOT NULL,
      monitor_id TEXT NOT NULL,
      post_id TEXT NOT NULL,
      post_label TEXT,
      comments_cursor TEXT,
      reactions_cursor TEXT,
      total_available INTEGER NOT NULL DEFAULT 0,
      harvested_count INTEGER NOT NULL DEFAULT 0,
      exhausted INTEGER NOT NULL DEFAULT 0,
      last_harvest_at TEXT NOT NULL,
      PRIMARY KEY (workspace_id, monitor_id, post_id)
    );
    CREATE INDEX IF NOT EXISTS idx_post_harvest_ws
      ON post_harvest_cursors_v1(workspace_id, exhausted);

    CREATE TABLE IF NOT EXISTS account_daily_harvest_v1 (
      workspace_id TEXT NOT NULL,
      account_id TEXT NOT NULL,
      action_date TEXT NOT NULL,
      leads_harvested INTEGER NOT NULL DEFAULT 0,
      daily_limit INTEGER NOT NULL DEFAULT 50,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (workspace_id, account_id, action_date)
    );
  `);
}

export function ensureAvatarCacheSchema(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS prospect_avatar_cache_v1 (
      profile_key TEXT PRIMARY KEY,
      avatar_hash TEXT NOT NULL,
      source_url TEXT,
      file_ext TEXT NOT NULL DEFAULT 'jpg',
      content_type TEXT NOT NULL DEFAULT 'image/jpeg',
      byte_size INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_avatar_cache_hash
      ON prospect_avatar_cache_v1(avatar_hash);
  `);
}

export function ensureValueCommentsSchema(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS account_daily_value_comments_v1 (
      workspace_id TEXT NOT NULL,
      account_id TEXT NOT NULL,
      action_date TEXT NOT NULL,
      comments_count INTEGER NOT NULL DEFAULT 0,
      daily_limit INTEGER NOT NULL DEFAULT 12,
      updated_at TEXT NOT NULL,
      PRIMARY KEY (workspace_id, account_id, action_date)
    );

    CREATE TABLE IF NOT EXISTS value_commented_posts_v1 (
      workspace_id TEXT NOT NULL,
      account_id TEXT NOT NULL,
      post_key TEXT NOT NULL,
      post_url TEXT,
      comment_preview TEXT,
      commented_at TEXT NOT NULL,
      PRIMARY KEY (workspace_id, account_id, post_key)
    );
    CREATE INDEX IF NOT EXISTS idx_value_commented_ws_acc
      ON value_commented_posts_v1(workspace_id, account_id);
  `);
}

export function getSocialSellingDb(): Database.Database {
  if (!databaseGlobal.inhubflowDb) databaseGlobal.inhubflowDb = openDatabase();
  return databaseGlobal.inhubflowDb;
}
