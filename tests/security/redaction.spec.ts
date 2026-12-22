import { describe, expect, it } from "vitest";
import { redactHeaders, redactText, redactUrl, sanitizeForLog } from "../../src/security/redaction.js";

describe("secret redaction", () => {
  it("redacts sensitive query parameters and credentials in URLs", () => {
    const url = "https://user:pass@example.com/game?token=abc123&api_key=xyz&bug=clip&session=zzz";
    const out = redactUrl(url);
    expect(out).not.toContain("abc123");
    expect(out).not.toContain("xyz");
    expect(out).not.toContain("zzz");
    expect(out).not.toContain("user:pass");
    expect(out).toContain("bug=clip");
    expect(out).toContain("token=%5BREDACTED%5D");
  });

  it("redacts authorization, cookie and api-key headers", () => {
    const out = redactHeaders({
      Authorization: "Bearer abcdefghijklmnop",
      Cookie: "session=secret",
      "X-Api-Key": "key123",
      "Content-Type": "application/json",
    });
    expect(out["Authorization"]).toBe("[REDACTED]");
    expect(out["Cookie"]).toBe("[REDACTED]");
    expect(out["X-Api-Key"]).toBe("[REDACTED]");
    expect(out["Content-Type"]).toBe("application/json");
  });

  it("redacts JWTs, bearer tokens and key=value secrets in free text", () => {
    const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcdefghijklmnop";
    const text = `token ${jwt} Authorization: Bearer supersecrettoken123 password=hunter2`;
    const out = redactText(text);
    expect(out).not.toContain(jwt);
    expect(out).not.toContain("supersecrettoken123");
    expect(out).not.toContain("hunter2");
    expect(out).toContain("[REDACTED");
  });

  it("redacts PEM private keys, auth_token, pwd and Basic auth", () => {
    const begin = "-----BEGIN " + "RSA PRIVATE KEY-----";
    const end = "-----END " + "RSA PRIVATE KEY-----";
    const pem = `${begin}\nMIIEowIBAAKCAQEAtotallysecret\n${end}`;
    const text = `key=${pem} auth_token=abc123 pwd=hunter2 Authorization: Basic dXNlcjpwYXNz`;
    const out = redactText(text);
    expect(out).not.toContain("totallysecret");
    expect(out).not.toContain("abc123");
    expect(out).not.toContain("hunter2");
    expect(out).not.toContain("dXNlcjpwYXNz");
    expect(out).toContain("[REDACTED_PRIVATE_KEY]");
  });

  it("redacts sensitive query params regardless of case", () => {
    const out = redactUrl("https://example.com/?ACCESS_TOKEN=abc&Secret=xyz&page=2");
    expect(out).not.toContain("abc");
    expect(out).not.toContain("xyz");
    expect(out).toContain("page=2");
  });

  it("strips control characters and truncates logs", () => {
    const out = sanitizeForLog(`ok\u0000\u0007line\nsecond`, 8);
    expect(out).not.toContain("\u0000");
    expect(out.length).toBeLessThanOrEqual(9);
  });
});
