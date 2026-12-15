import "server-only";
import type { BillingProvider } from "@/lib/billing/provider";

const PROVIDERS = new Map<string, BillingProvider>();

/**
 * Registra adaptadores de pasarela de pago.
 * Cuando se confirme la plataforma definitiva (ej. Stripe, Paddle, MercadoPago, Asaas),
 * solo se importa e instancia su clase BillingProvider aquí.
 */
export function registerBillingProvider(provider: BillingProvider): void {
  PROVIDERS.set(provider.id.toLowerCase(), provider);
}

export function getBillingProvider(providerId?: string | null): BillingProvider | null {
  if (!providerId) return null;
  return PROVIDERS.get(providerId.trim().toLowerCase()) || null;
}

export function getActiveBillingProvider(): BillingProvider | null {
  const activeId = process.env.BILLING_PROVIDER?.trim().toLowerCase();
  if (!activeId) return null;
  return PROVIDERS.get(activeId) || null;
}

export function listRegisteredBillingProviders(): string[] {
  return Array.from(PROVIDERS.keys());
}
