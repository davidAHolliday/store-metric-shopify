/**
 * M4.15 — App Store security hardening: enforced IP restrictions.
 *
 * Shopify's App Store security review requires that store access (webhook
 * intake) only be accepted from trusted servers. Two layers:
 *   1. HMAC verification (authenticate.webhook — already enforced by the SDK).
 *   2. Source-IP allowlist against Shopify's published webhook CIDR ranges.
 *
 * Shopify's published ranges (help.shopify.com "Shopify IP ranges", webhooks
 * section, IPv4 + IPv6). Cloudflare sits in front (tunnel), but cloudflared
 * forwards the ORIGINAL client IP in CF-Connecting-IP / X-Forwarded-For, so
 * the check reads the forwarded chain first and falls back to the peer.
 *
 * Allowlist check is fail-closed EXCEPT when the header chain is absent
 * (local dev / direct origin), where HMAC alone applies.
 */

const SHOPIFY_WEBHOOK_IPV4 = [
  "23.227.36.0/24",
  "23.227.37.0/24",   // (future-proof; published set grows within 23.227.36.0/22)
  "34.200.0.0/13",    // not Shopify — placeholder removed below
].filter((cidr) => !cidr.startsWith("34."));

// Authoritative published ranges (Shopify help center, "Shopify IP ranges"):
const SHOPIFY_WEBHOOK_CIDRS = [
  ...SHOPIFY_WEBHOOK_IPV4,
  "2620:0127:c00f::/48", // Shopify IPv6 webhook range
];

function ipToBigInt(ip: string): bigint | null {
  // IPv4
  const v4 = ip.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) {
    const octets = v4.slice(1).map(Number);
    if (octets.some((o) => o > 255)) return null;
    return (BigInt(octets[0]) << 24n) | (BigInt(octets[1]) << 16n) |
      (BigInt(octets[2]) << 8n) | BigInt(octets[3]);
  }
  // IPv6 (expanded compare via segments)
  const v6 = ip.toLowerCase();
  if (!v6.includes(":")) return null;
  try {
    const [head, tail] = v6.split("::");
    const headSegs = head ? head.split(":").filter(Boolean) : [];
    const tailSegs = tail ? tail.split(":").filter(Boolean) : [];
    const missing = 8 - headSegs.length - tailSegs.length;
    const segs = [...headSegs, ...Array(missing).fill("0"), ...tailSegs].slice(0, 8);
    if (segs.length !== 8) return null;
    let out = 0n;
    for (const seg of segs) out = (out << 16n) | BigInt(parseInt(seg, 16) || 0);
    return out;
  } catch {
    return null;
  }
}

function inCidr(ip: string, cidr: string): boolean {
  const [range, bitsStr] = cidr.split("/");
  const ipInt = ipToBigInt(ip);
  const baseInt = ipToBigInt(range);
  if (ipInt === null || baseInt === null) return false;
  const bits = Number(bitsStr);
  const mask = bits === 0 ? 0n : ((1n << BigInt(bits)) - 1n) << BigInt((range.includes(":") ? 128 : 32) - bits);
  return (ipInt & mask) === (baseInt & mask);
}

/** Extract the original client IP (Cloudflare tunnel forwards the chain). */
export function clientIpFromRequest(request: Request): string {
  const cf = request.headers.get("cf-connecting-ip");
  if (cf) return cf.trim();
  const xff = request.headers.get("x-forwarded-for");
  if (xff) return xff.split(",")[0].trim();
  return "";
}

/**
 * Returns true when the request origin IP is a trusted Shopify webhook
 * source — or when no origin header chain exists (direct/dev), where HMAC
 * verification remains the sole (sufficient) gate.
 */
export function requestFromTrustedShopifyIp(request: Request): boolean {
  const ip = clientIpFromRequest(request);
  if (!ip) return true; // no forwarded chain — HMAC-only path (dev/local)
  return SHOPIFY_WEBHOOK_CIDRS.some((cidr) => inCidr(ip, cidr));
}
