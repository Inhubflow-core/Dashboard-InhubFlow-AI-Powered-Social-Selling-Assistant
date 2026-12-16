import "server-only";
import type Database from "better-sqlite3";
import { toSdrScopedKey } from "@/lib/bot/agent-helpers";
import type {
  KnowledgeSource,
  SdrAgentConfig,
  SdrProductProfile,
} from "./types";

export type ProductMatchReason = "product_id" | "campaign" | "account" | "default";

export interface ResolvedSdrProduct {
  product: SdrProductProfile;
  matchedBy: ProductMatchReason;
}

export function cleanAccountId(raw?: unknown): string {
  return String(raw || "")
    .trim()
    .replace(/^acc-li-/, "");
}

function normalizeToken(raw?: unknown): string {
  return String(raw || "").trim().toLowerCase();
}

export function getWorkspaceProductProfiles(
  db: Database.Database,
  workspaceId: string
): SdrProductProfile[] {
  try {
    const key = toSdrScopedKey(workspaceId, "products");
    const row = db
      .prepare("SELECT payload_json FROM sdr_state_v2 WHERE key = ? AND workspace_id = ?")
      .get(key, workspaceId) as { payload_json?: string } | undefined;
    if (!row?.payload_json) return [];
    const parsed = JSON.parse(row.payload_json);
    return Array.isArray(parsed) ? (parsed as SdrProductProfile[]) : [];
  } catch {
    return [];
  }
}

function findProductByIdOrSlug(
  products: SdrProductProfile[],
  candidate?: string | null
): SdrProductProfile | null {
  const token = normalizeToken(candidate);
  if (!token) return null;
  return (
    products.find(
      (p) => normalizeToken(p.id) === token || normalizeToken(p.slug) === token
    ) || null
  );
}

/**
 * Resuelve automáticamente el perfil de producto/oferta activo para una conversación,
 * campaña o cuenta (slot) siguiendo una jerarquía determinista:
 * 1. productId / productKey explícito
 * 2. Campaña de origen (campaignId o inferida desde crm_leads_360 / historial)
 * 3. Cuenta de LinkedIn (slot) asignada al producto
 * 4. Producto marcado por defecto (isDefault)
 */
export function resolveSdrProductContext(
  db: Database.Database,
  workspaceId: string,
  params: {
    productId?: string;
    productKey?: string;
    campaignId?: string;
    accountId?: string;
    leadId?: string;
  }
): ResolvedSdrProduct | null {
  const products = getWorkspaceProductProfiles(db, workspaceId);
  if (products.length === 0) return null;

  // 1. Coincidencia explícita por productId o productKey/slug
  const direct =
    findProductByIdOrSlug(products, params.productId) ||
    findProductByIdOrSlug(products, params.productKey);
  if (direct) {
    return { product: direct, matchedBy: "product_id" };
  }

  // 2. Inferir campaignId / productKey desde el lead si no llegó explícito
  let inferredCampaignId = (params.campaignId || "").trim();
  let inferredAccountId = cleanAccountId(params.accountId);

  if (params.leadId && !inferredCampaignId) {
    try {
      const leadRow = db
        .prepare("SELECT metadata_json FROM crm_leads_360 WHERE id = ? AND workspace_id = ?")
        .get(params.leadId, workspaceId) as { metadata_json?: string } | undefined;
      if (leadRow?.metadata_json) {
        const meta = JSON.parse(leadRow.metadata_json) as Record<string, unknown>;
        const fromLead =
          findProductByIdOrSlug(products, String(meta.productId || "")) ||
          findProductByIdOrSlug(products, String(meta.productKey || ""));
        if (fromLead) {
          return { product: fromLead, matchedBy: "campaign" };
        }
        if (typeof meta.campaignId === "string" && meta.campaignId.trim()) {
          inferredCampaignId = meta.campaignId.trim();
        }
        if (!inferredAccountId) {
          inferredAccountId = cleanAccountId(
            meta.accountId || meta.assignedAccountId || meta.ownerAccountId
          );
        }
      }
    } catch {
      // ignore
    }

    if (!inferredCampaignId) {
      try {
        const histRow = db
          .prepare(
            `SELECT product_key, campaign_id, owner_account_id
             FROM workspace_prospect_product_history
             WHERE workspace_id = ? AND person_key = ?
             ORDER BY last_contact_at DESC
             LIMIT 1`
          )
          .get(workspaceId, params.leadId) as
          | { product_key?: string; campaign_id?: string; owner_account_id?: string }
          | undefined;
        if (histRow) {
          const fromHist = findProductByIdOrSlug(products, histRow.product_key);
          if (fromHist) {
            return { product: fromHist, matchedBy: "campaign" };
          }
          if (histRow.campaign_id) inferredCampaignId = histRow.campaign_id;
          if (!inferredAccountId && histRow.owner_account_id) {
            inferredAccountId = cleanAccountId(histRow.owner_account_id);
          }
        }
      } catch {
        // ignore
      }
    }
  }

  // Consultar metadata de la campaña si tenemos campaignId
  if (inferredCampaignId) {
    try {
      const campRow = db
        .prepare("SELECT metadata_json FROM linear_campaigns WHERE id = ? AND workspace_id = ?")
        .get(inferredCampaignId, workspaceId) as { metadata_json?: string } | undefined;
      if (campRow?.metadata_json) {
        const meta = JSON.parse(campRow.metadata_json) as Record<string, unknown>;
        const fromCamp =
          findProductByIdOrSlug(products, String(meta.productId || "")) ||
          findProductByIdOrSlug(products, String(meta.productKey || "")) ||
          findProductByIdOrSlug(products, String(meta.productName || ""));
        if (fromCamp) {
          return { product: fromCamp, matchedBy: "campaign" };
        }
        if (!inferredAccountId) {
          inferredAccountId = cleanAccountId(
            meta.accountId || meta.senderAccountId || meta.linkedinAccountId || meta.assignedAccountId
          );
        }
      }
    } catch {
      // ignore
    }
  }

  // 3. Coincidencia por cuenta de LinkedIn (Slot asignado)
  if (inferredAccountId) {
    const byAccount = products.find((p) =>
      Array.isArray(p.assignedAccountIds) &&
      p.assignedAccountIds.some((acc) => cleanAccountId(acc) === inferredAccountId)
    );
    if (byAccount) {
      return { product: byAccount, matchedBy: "account" };
    }
  }

  // 4. Producto por defecto
  const defaultProduct = products.find((p) => p.isDefault);
  if (defaultProduct) {
    return { product: defaultProduct, matchedBy: "default" };
  }

  return null;
}

/**
 * Aplica el perfil de producto al config y filtra la base de conocimiento
 * dejando únicamente documentos globales (!doc.productId) + documentos propios de ese producto.
 */
export function applyProductProfileToSdr(
  config: SdrAgentConfig,
  knowledgeSources: KnowledgeSource[],
  product: SdrProductProfile | null
): {
  config: SdrAgentConfig;
  knowledgeSources: KnowledgeSource[];
  activeProductName?: string;
} {
  if (!product) {
    return { config, knowledgeSources };
  }

  const contextLines = [
    `Producto / Oferta: ${product.name}`,
    product.valueProposition,
    product.targetAudience ? `ICP / Audiencia: ${product.targetAudience}` : "",
  ].filter(Boolean);

  const combinedInstructions = [product.customInstructions, config.customInstructions]
    .map((s) => (s || "").trim())
    .filter(Boolean)
    .join("\n\n");

  const effectiveConfig: SdrAgentConfig = {
    ...config,
    companyContext: contextLines.join("\n") || config.companyContext,
    customInstructions: combinedInstructions || config.customInstructions,
    conversionGoalType: product.conversionGoalType || config.conversionGoalType,
    bookingLink: product.bookingLink?.trim() || config.bookingLink,
    targetUrl: product.targetUrl?.trim() || config.targetUrl,
    targetUrlTitle: product.targetUrlTitle?.trim() || config.targetUrlTitle,
    ctaPitchText: product.ctaPitchText?.trim() || config.ctaPitchText,
  };

  const filteredKnowledge = knowledgeSources.filter(
    (doc) => !doc.productId || doc.productId === product.id
  );

  return {
    config: effectiveConfig,
    knowledgeSources: filteredKnowledge,
    activeProductName: product.name,
  };
}
