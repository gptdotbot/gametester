import dns from "node:dns/promises";
import net from "node:net";
import type { Target } from "../contracts/manifest.js";

export type TargetKind = "static-dir" | "local-url" | "https-url";

export interface EgressDecision {
  allowed: boolean;
  reason?: string;
}

export interface EgressPolicy {
  targetType: TargetKind;
  targetOrigin: string;
  /** Exact origins permitted (already normalized). */
  allowedOrigins: string[];
}

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  let n = 0;
  for (const p of parts) {
    if (!/^\d{1,3}$/.test(p)) return null;
    const v = Number(p);
    if (v > 255) return null;
    n = n * 256 + v;
  }
  return n;
}

function inV4Range(n: number, base: string, prefix: number): boolean {
  const b = ipv4ToInt(base);
  if (b === null) return false;
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  return ((n & mask) >>> 0) === ((b & mask) >>> 0);
}

const PRIVATE_V4_RANGES: ReadonlyArray<[string, number]> = [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
];

export function isPrivateIPv4(ip: string): boolean {
  const n = ipv4ToInt(ip);
  if (n === null) return false;
  return PRIVATE_V4_RANGES.some(([base, prefix]) => inV4Range(n, base, prefix));
}

function expandIPv6(ip: string): number[] | null {
  let addr = ip.toLowerCase();
  const zone = addr.indexOf("%");
  if (zone >= 0) addr = addr.slice(0, zone);
  // embedded IPv4 tail
  const lastColon = addr.lastIndexOf(":");
  if (lastColon >= 0 && addr.slice(lastColon + 1).includes(".")) {
    const v4 = ipv4ToInt(addr.slice(lastColon + 1));
    if (v4 === null) return null;
    const hi = (v4 >>> 16).toString(16);
    const lo = (v4 & 0xffff).toString(16);
    addr = `${addr.slice(0, lastColon)}:${hi}:${lo}`;
  }
  const halves = addr.split("::");
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0]!.split(":") : [];
  const right = halves.length === 2 && halves[1] ? halves[1]!.split(":") : [];
  const missing = 8 - (left.length + right.length);
  if (halves.length === 1 && missing !== 0) return null;
  if (missing < 0) return null;
  const groups = [...left, ...Array<string>(missing).fill("0"), ...right];
  if (groups.length !== 8) return null;
  const nums: number[] = [];
  for (const g of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
    nums.push(parseInt(g, 16));
  }
  return nums;
}

function embeddedIPv4(hi: number, lo: number): string {
  return `${hi >> 8}.${hi & 0xff}.${lo >> 8}.${lo & 0xff}`;
}

export function isPrivateIPv6(ip: string): boolean {
  const g = expandIPv6(ip);
  if (!g) return false;
  const allZeroPrefix = g.slice(0, 7).every((x) => x === 0);
  if (allZeroPrefix && (g[7] === 0 || g[7] === 1)) return true; // :: and ::1
  if ((g[0]! & 0xfe00) === 0xfc00) return true; // fc00::/7 unique local
  if ((g[0]! & 0xffc0) === 0xfe80) return true; // fe80::/10 link local
  if ((g[0]! & 0xff00) === 0xff00) return true; // multicast
  // IPv4-mapped ::ffff:a.b.c.d and IPv4-translated ::ffff:0:a.b.c.d
  if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) {
    return isPrivateIPv4(embeddedIPv4(g[6]!, g[7]!));
  }
  // IPv4-compatible ::a.b.c.d (deprecated, still routable on some stacks)
  if (g.slice(0, 6).every((x) => x === 0)) {
    return isPrivateIPv4(embeddedIPv4(g[6]!, g[7]!));
  }
  // NAT64 64:ff9b::/96 embeds an IPv4 address in the last 32 bits
  if (g[0] === 0x0064 && g[1] === 0xff9b && g.slice(2, 6).every((x) => x === 0)) {
    return isPrivateIPv4(embeddedIPv4(g[6]!, g[7]!));
  }
  // 6to4 2002::/16 embeds an IPv4 address in groups 1-2
  if (g[0] === 0x2002) {
    return isPrivateIPv4(embeddedIPv4(g[1]!, g[2]!));
  }
  return false;
}

export function isPrivateAddress(ip: string): boolean {
  if (net.isIPv4(ip)) return isPrivateIPv4(ip);
  if (net.isIPv6(ip)) return isPrivateIPv6(ip);
  return false;
}

const RESERVED_HOSTNAMES = new Set([
  "localhost",
  "localhost.localdomain",
  "metadata.google.internal",
  "metadata",
  "instance-data",
]);

export function isReservedHostname(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (RESERVED_HOSTNAMES.has(h)) return true;
  if (h.endsWith(".localhost") || h.endsWith(".local") || h.endsWith(".internal")) return true;
  return false;
}

export function buildEgressPolicy(
  target: Target,
  resolvedUrl: string,
): EgressPolicy {
  const targetOrigin = new URL(resolvedUrl).origin;
  if (target.type === "https-url") {
    return {
      targetType: "https-url",
      targetOrigin,
      allowedOrigins: target.allowedOrigins.map((o) => new URL(o).origin),
    };
  }
  // local-url / static-dir: only the exact loopback origin is permitted.
  return {
    targetType: target.type,
    targetOrigin,
    allowedOrigins: [targetOrigin],
  };
}

function parseUrl(raw: string): URL | null {
  try {
    return new URL(raw);
  } catch {
    return null;
  }
}

/**
 * Synchronous egress check: scheme, exact origin allowlist, literal private
 * address / reserved hostname blocking. DNS resolution is layered on in
 * evaluateEgress().
 */
export function checkEgressUrl(policy: EgressPolicy, rawUrl: string): EgressDecision {
  const u = parseUrl(rawUrl);
  if (!u) return { allowed: false, reason: "invalid_url" };
  if (u.protocol !== "http:" && u.protocol !== "https:") {
    // data:/blob: are page-internal resources, not network egress.
    if (u.protocol === "data:" || u.protocol === "blob:" || u.protocol === "about:") {
      return { allowed: true };
    }
    return { allowed: false, reason: `blocked_scheme:${u.protocol}` };
  }
  if (u.username || u.password) {
    return { allowed: false, reason: "credentials_in_url" };
  }
  const origin = u.origin;
  if (!policy.allowedOrigins.includes(origin)) {
    return { allowed: false, reason: `origin_not_allowed:${origin}` };
  }
  if (policy.targetType === "https-url") {
    const host = u.hostname.replace(/^\[|\]$/g, "");
    if (isReservedHostname(host)) {
      return { allowed: false, reason: `blocked_private_host:${host}` };
    }
    if (net.isIP(host) && isPrivateAddress(host)) {
      return { allowed: false, reason: `blocked_private_ip:${host}` };
    }
  }
  return { allowed: true };
}

export type DnsLookup = (
  host: string,
) => Promise<ReadonlyArray<{ address: string; family?: number }>>;

/**
 * Async egress check with DNS resolution for https targets. Every resolved
 * address (A and AAAA) must be public; mixed public/private answers are
 * rejected to blunt DNS rebinding. Redirect targets are re-evaluated because
 * every browser request (including redirect hops) passes through the route
 * handler that calls this function.
 */
export async function evaluateEgress(
  policy: EgressPolicy,
  rawUrl: string,
  options: { lookup?: DnsLookup } = {},
): Promise<EgressDecision> {
  const sync = checkEgressUrl(policy, rawUrl);
  if (!sync.allowed) return sync;
  const u = parseUrl(rawUrl)!;
  if (policy.targetType !== "https-url") return sync;
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (net.isIP(host)) return sync;
  try {
    const lookup = options.lookup ?? ((h: string) => dns.lookup(h, { all: true, verbatim: true }));
    const addrs = await lookup(host);
    if (addrs.length === 0) return { allowed: false, reason: `dns_lookup_failed:${host}` };
    for (const a of addrs) {
      if (isPrivateAddress(a.address)) {
        return { allowed: false, reason: `blocked_private_dns:${host}->${a.address}` };
      }
    }
  } catch {
    return { allowed: false, reason: `dns_lookup_failed:${host}` };
  }
  return sync;
}
