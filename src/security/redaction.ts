const SENSITIVE_QUERY_KEY =
  /^(?:token|access_?token|id_?token|refresh_?token|api_?key|key|auth|authorization|password|passwd|secret|client_?secret|session|session_?id|sid|sig|signature|code|jwt|bearer)$/i;

const SENSITIVE_HEADERS = new Set([
  "authorization",
  "proxy-authorization",
  "cookie",
  "set-cookie",
  "x-api-key",
  "x-auth-token",
]);

/** Strip credentials and redact sensitive query parameters from a URL. */
export function redactUrl(raw: string): string {
  try {
    const u = new URL(raw);
    u.username = "";
    u.password = "";
    for (const key of [...u.searchParams.keys()]) {
      if (SENSITIVE_QUERY_KEY.test(key)) {
        u.searchParams.set(key, "[REDACTED]");
      }
    }
    return u.toString();
  } catch {
    return redactText(raw);
  }
}

export function redactHeaders(headers: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers)) {
    out[k] = SENSITIVE_HEADERS.has(k.toLowerCase()) ? "[REDACTED]" : redactText(v);
  }
  return out;
}

const JWT_RE = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g;
const BEARER_RE = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi;
const KV_SECRET_RE =
  /\b(token|access_token|auth_token|api_?key|password|passwd|pwd|secret|secret_key|private_key|authorization|cookie)\s*([=:])\s*("[^"]*"|'[^']*'|[^\s,;]+)/gi;
const PEM_BLOCK_RE = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g;

/** Redact common secret shapes from free text. */
export function redactText(text: string): string {
  return text
    .replace(PEM_BLOCK_RE, "[REDACTED_PRIVATE_KEY]")
    .replace(JWT_RE, "[REDACTED_JWT]")
    .replace(BEARER_RE, "$1 [REDACTED]")
    .replace(KV_SECRET_RE, (_m, key: string, sep: string) => `${key}${sep}[REDACTED]`);
}

export function sanitizeForLog(text: string, maxLen = 1000): string {
  const clean = redactText(text).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");
  return clean.length > maxLen ? `${clean.slice(0, maxLen)}…` : clean;
}
