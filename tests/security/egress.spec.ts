import { describe, expect, it } from "vitest";
import {
  buildEgressPolicy,
  checkEgressUrl,
  evaluateEgress,
  isPrivateAddress,
  isPrivateIPv4,
  isPrivateIPv6,
  isReservedHostname,
} from "../../src/security/egress.js";

describe("private address classification", () => {
  it("blocks private, loopback, link-local and metadata IPv4 ranges", () => {
    for (const ip of [
      "10.0.0.1",
      "10.255.255.255",
      "172.16.0.1",
      "172.31.255.255",
      "192.168.1.1",
      "127.0.0.1",
      "127.8.9.10",
      "169.254.169.254",
      "0.0.0.0",
      "100.64.0.1",
      "224.0.0.1",
    ]) {
      expect(isPrivateIPv4(ip), ip).toBe(true);
    }
    for (const ip of ["8.8.8.8", "1.1.1.1", "172.32.0.1", "192.169.0.1", "203.0.113.10"]) {
      expect(isPrivateIPv4(ip), ip).toBe(false);
    }
  });

  it("blocks IPv6 loopback, ULA, link-local, mapped IPv4 and multicast", () => {
    for (const ip of [
      "::1",
      "::",
      "fc00::1",
      "fd12:3456::1",
      "fe80::1",
      "::ffff:127.0.0.1",
      "::ffff:10.0.0.5",
      "ff02::1",
    ]) {
      expect(isPrivateIPv6(ip), ip).toBe(true);
    }
    expect(isPrivateIPv6("2001:db8::1")).toBe(false);
    expect(isPrivateIPv6("2606:4700:4700::1111")).toBe(false);
    expect(isPrivateAddress("::ffff:192.168.1.5")).toBe(true);
    // IPv4-compatible, NAT64 and 6to4 forms embedding private IPv4
    expect(isPrivateIPv6("::127.0.0.1")).toBe(true);
    expect(isPrivateIPv6("::10.0.0.5")).toBe(true);
    expect(isPrivateIPv6("64:ff9b::7f00:1")).toBe(true);
    expect(isPrivateIPv6("2002:7f00:1::1")).toBe(true);
    expect(isPrivateIPv6("64:ff9b::808:808")).toBe(false);
  });

  it("flags reserved hostnames", () => {
    expect(isReservedHostname("localhost")).toBe(true);
    expect(isReservedHostname("metadata.google.internal")).toBe(true);
    expect(isReservedHostname("game.local")).toBe(true);
    expect(isReservedHostname("example.com")).toBe(false);
  });
});

describe("egress origin policy", () => {
  it("allows only the exact local-url origin (other local ports blocked)", () => {
    const policy = buildEgressPolicy(
      { id: "local", type: "local-url", url: "http://127.0.0.1:5173/index.html" },
      "http://127.0.0.1:5173/index.html",
    );
    expect(checkEgressUrl(policy, "http://127.0.0.1:5173/assets/app.js").allowed).toBe(true);
    const otherPort = checkEgressUrl(policy, "http://127.0.0.1:5174/secret");
    expect(otherPort.allowed).toBe(false);
    expect(otherPort.reason).toContain("origin_not_allowed");
    expect(checkEgressUrl(policy, "http://localhost:5173/x").allowed).toBe(false);
    expect(checkEgressUrl(policy, "https://example.com/x").allowed).toBe(false);
  });

  it("blocks third-party origins for https-url targets", () => {
    const policy = buildEgressPolicy(
      {
        id: "remote",
        type: "https-url",
        url: "https://game.example.com/play",
        allowedOrigins: ["https://game.example.com", "https://cdn.example.com"],
      },
      "https://game.example.com/play",
    );
    expect(checkEgressUrl(policy, "https://game.example.com/a.js").allowed).toBe(true);
    expect(checkEgressUrl(policy, "https://cdn.example.com/a.png").allowed).toBe(true);
    const analytics = checkEgressUrl(policy, "https://analytics.thirdparty.com/track");
    expect(analytics.allowed).toBe(false);
    expect(analytics.reason).toContain("origin_not_allowed");
  });

  it("blocks private/loopback literals even if an origin is allowlisted", () => {
    const policy = buildEgressPolicy(
      {
        id: "remote",
        type: "https-url",
        url: "https://game.example.com/",
        allowedOrigins: ["https://game.example.com", "https://127.0.0.1:8443", "https://169.254.169.254"],
      },
      "https://game.example.com/",
    );
    expect(checkEgressUrl(policy, "https://127.0.0.1:8443/").allowed).toBe(false);
    expect(checkEgressUrl(policy, "https://169.254.169.254/latest/meta-data/").allowed).toBe(false);
    // embedded credentials are rejected
    const creds = checkEgressUrl(policy, "https://user:pass@game.example.com/");
    expect(creds.allowed).toBe(false);
    expect(creds.reason).toBe("credentials_in_url");
  });

  it("blocks non-http(s) schemes except page-internal data/blob/about", () => {
    const policy = buildEgressPolicy(
      { id: "s", type: "static-dir", dir: ".", entry: "index.html" },
      "http://127.0.0.1:9999/",
    );
    expect(checkEgressUrl(policy, "file:///etc/passwd").allowed).toBe(false);
    expect(checkEgressUrl(policy, "ftp://127.0.0.1:9999/x").allowed).toBe(false);
    expect(checkEgressUrl(policy, "data:image/png;base64,AAA").allowed).toBe(true);
    expect(checkEgressUrl(policy, "blob:http://127.0.0.1:9999/abc").allowed).toBe(true);
  });

  it("resolves DNS and rejects hosts resolving to private addresses", async () => {
    const policy = buildEgressPolicy(
      {
        id: "remote",
        type: "https-url",
        url: "https://example.com/",
        allowedOrigins: ["https://example.com"],
      },
      "https://example.com/",
    );
    // localhost resolves to loopback -> blocked even when allowlisted
    const localPolicy = buildEgressPolicy(
      {
        id: "remote",
        type: "https-url",
        url: "https://localhost/",
        allowedOrigins: ["https://localhost"],
      },
      "https://localhost/",
    );
    const res = await evaluateEgress(localPolicy, "https://localhost/");
    expect(res.allowed).toBe(false);
    // literal private IP fails synchronously
    const sync = await evaluateEgress(policy, "https://10.0.0.1/");
    expect(sync.allowed).toBe(false);
  });

  it("rejects mixed public/private DNS answers and empty/failed lookups", async () => {
    const policy = buildEgressPolicy(
      {
        id: "remote",
        type: "https-url",
        url: "https://game.example.com/",
        allowedOrigins: ["https://game.example.com"],
      },
      "https://game.example.com/",
    );
    const publicOnly = await evaluateEgress(policy, "https://game.example.com/a.js", {
      lookup: async () => [{ address: "93.184.216.34", family: 4 }],
    });
    expect(publicOnly.allowed).toBe(true);

    // DNS rebinding style answer: one public + one loopback -> blocked.
    const mixed = await evaluateEgress(policy, "https://game.example.com/a.js", {
      lookup: async () => [
        { address: "93.184.216.34", family: 4 },
        { address: "127.0.0.1", family: 4 },
      ],
    });
    expect(mixed.allowed).toBe(false);
    expect(mixed.reason).toContain("blocked_private_dns");

    const ipv6Private = await evaluateEgress(policy, "https://game.example.com/a.js", {
      lookup: async () => [{ address: "::1", family: 6 }],
    });
    expect(ipv6Private.allowed).toBe(false);

    const empty = await evaluateEgress(policy, "https://game.example.com/a.js", { lookup: async () => [] });
    expect(empty.allowed).toBe(false);
    expect(empty.reason).toContain("dns_lookup_failed");

    const failed = await evaluateEgress(policy, "https://game.example.com/a.js", {
      lookup: async () => {
        throw new Error("NXDOMAIN");
      },
    });
    expect(failed.allowed).toBe(false);
    expect(failed.reason).toContain("dns_lookup_failed");
  });

  it("blocks redirect targets that are not on the allowlist", () => {
    const policy = buildEgressPolicy(
      {
        id: "remote",
        type: "https-url",
        url: "https://game.example.com/",
        allowedOrigins: ["https://game.example.com", "https://cdn.example.com"],
      },
      "https://game.example.com/",
    );
    const redirect = checkEgressUrl(policy, "https://evil.example.net/landing");
    expect(redirect.allowed).toBe(false);
    expect(redirect.reason).toContain("origin_not_allowed");
  });
});
