export const SESSION_COOKIE_NAME = "inhubflow_session";

export interface SessionPayload {
  userId: string;
  email: string;
  role: string;
  actingUserId?: string;
  iat: number;
  exp: number;
}

function getSessionSecret(): string {
  const configured =
    process.env.AUTH_SESSION_SECRET?.trim() ||
    process.env.UNIPILE_WEBHOOK_SECRET?.trim() ||
    process.env.LEMONSQUEEZY_WEBHOOK_SECRET?.trim();
  if (configured) return configured;

  if (process.env.NODE_ENV === "production") {
    console.error(
      "[CRITICAL SECURITY] AUTH_SESSION_SECRET no está configurado en producción. Configura AUTH_SESSION_SECRET en variables de entorno inmediatamente."
    );
  }
  return "inhubflow-social-selling-dev-session-secret-change-me";
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function fromBase64Url(value: string): Uint8Array {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  const pad = normalized.length % 4;
  const padded = pad ? normalized + "=".repeat(4 - pad) : normalized;
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function importHmacKey(): Promise<CryptoKey> {
  const enc = new TextEncoder();
  return crypto.subtle.importKey(
    "raw",
    enc.encode(getSessionSecret()),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"]
  );
}

export async function signSessionToken(
  input: Omit<SessionPayload, "iat" | "exp">,
  ttlSeconds: number
): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const payload: SessionPayload = {
    ...input,
    iat: now,
    exp: now + ttlSeconds,
  };

  const payloadBytes = new TextEncoder().encode(JSON.stringify(payload));
  const payloadB64 = toBase64Url(payloadBytes);
  const key = await importHmacKey();
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(payloadB64)
  );
  const sigB64 = toBase64Url(new Uint8Array(signature));
  return `${payloadB64}.${sigB64}`;
}

export async function verifySessionToken(
  token: string | undefined | null
): Promise<SessionPayload | null> {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;

  const [payloadB64, sigB64] = parts;
  if (!payloadB64 || !sigB64) return null;

  try {
    const key = await importHmacKey();
    const sigBytes = fromBase64Url(sigB64);
    const valid = await crypto.subtle.verify(
      "HMAC",
      key,
      sigBytes.buffer as ArrayBuffer,
      new TextEncoder().encode(payloadB64)
    );
    if (!valid) return null;

    const payloadJson = new TextDecoder().decode(fromBase64Url(payloadB64));
    const parsed = JSON.parse(payloadJson) as SessionPayload;
    if (!parsed?.userId || !parsed?.email || !parsed?.exp) return null;

    const now = Math.floor(Date.now() / 1000);
    if (parsed.exp <= now) return null;

    return parsed;
  } catch {
    return null;
  }
}
