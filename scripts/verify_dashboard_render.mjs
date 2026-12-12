/**
 * M2.4 verification: render the /app dashboard without ANY browser cookie by
 * minting the same signed `shopify_app_session` cookie pair the SDK issues on
 * OAuth callback (HKDF-derived HMAC key, see shopify-api runtime/http/cookies.js),
 * plus the cookie-less loop-breaker paths.
 *
 * Usage: node scripts/verify_dashboard_render.mjs [baseUrl]
 * Prints PASS/FAIL per probe; exits non-zero if any FAIL.
 */
import { readFileSync } from "node:fs";

const BASE = process.argv[2] || "http://localhost:6833";
const SHOP = process.env.SHOPIFY_MM_DEV_STORE || "research-engine.myshopify.com";
const SESSION_ID = `offline_${SHOP}`;

const secret = (() => {
  for (const line of readFileSync(".env", "utf8").split("\n")) {
    const m = line.match(/^SHOPIFY_MM_SECRET=(.*)$/);
    if (m) return m[1].trim().replace(/^["']|["']$/g, "");
  }
  throw new Error("SHOPIFY_MM_SECRET not found in .env");
})();

const enc = new TextEncoder();
const signingKeyRaw = await crypto.subtle
  .importKey("raw", enc.encode(secret), "HKDF", false, ["deriveBits"])
  .then((km) =>
    crypto.subtle.deriveBits(
      { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(0), info: enc.encode("shopify-app-js/cookie-signing/v1") },
      km,
      256,
    ),
  );
const hmacKey = await crypto.subtle.importKey("raw", signingKeyRaw, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
const sigBuf = await crypto.subtle.sign("HMAC", hmacKey, enc.encode(SESSION_ID));
const SIG = Buffer.from(sigBuf).toString("base64");

const COOKIE = `shopify_app_session=${SESSION_ID}; shopify_app_session.sig=${SIG}`;
// Undici sends no User-Agent by default, and the SDK rejects agent-less
// requests with 410 Gone (isbot) before auth even runs.
const UA = {
  "User-Agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131 Safari/537.36",
};

let failures = 0;
function report(label, ok, detail) {
  console.log(`${ok ? "PASS" : "FAIL"}  ${label}  ${detail}`);
  if (!ok) failures++;
}

// Probe 1: cookie-less /app?shop=... → loop-breaker must render 200 dashboard
{
  const r = await fetch(`${BASE}/app?shop=${SHOP}&hmac=x&host=y&session=STALE_PURGED_ID`, {
    redirect: "manual",
    headers: UA,
  });
  const body = r.ok ? await r.text() : "";
  const ok =
    r.status === 200 &&
    body.includes("MultiStore Metrics") &&
    (body.includes("All stores consolidated") || body.includes("Connect your first store"));
  report("probe1 /app?shop (NO cookie, stale session param)", ok, `status=${r.status} len=${body.length}`);
}

// Probe 2: WITH signed cookie → 200 dashboard
{
  const r = await fetch(`${BASE}/app?shop=${SHOP}`, {
    redirect: "manual",
    headers: { Cookie: COOKIE, ...UA },
  });
  const body = r.ok ? await r.text() : "";
  const ok = r.status === 200 && body.includes("MultiStore Metrics");
  report("probe2 /app?shop (signed cookie)", ok, `status=${r.status} len=${body.length}`);
}

// Probe 3: / with signed cookie → 302 to /app?shop=
{
  const r = await fetch(`${BASE}/`, {
    redirect: "manual",
    headers: { Cookie: COOKIE, ...UA },
  });
  const loc = r.headers.get("location") || "";
  const ok = r.status === 302 && loc.startsWith(`/app?shop=${SHOP}`);
  report("probe3 / (signed cookie)", ok, `status=${r.status} loc=${loc}`);
}

// Probe 4: / with stale params incl. session=STALE → 302 /app?shop= only
{
  const r = await fetch(
    `${BASE}/?hmac=deadbeef&host=${encodeURIComponent("admin.shopify.com/store/x")}&session=STALE_PURGED_ID&timestamp=1&shop=${SHOP}`,
    { redirect: "manual", headers: UA },
  );
  const loc = r.headers.get("location") || "";
  const ok = r.status === 302 && loc === `/app?shop=${SHOP}`;
  report("probe4 / (stale hmac/host/session + shop)", ok, `status=${r.status} loc=${loc}`);
}

// Probe 5: bare / no params no cookie → single connected store ⇒ 302 /app?shop=
{
  const r = await fetch(`${BASE}/`, { redirect: "manual", headers: UA });
  const loc = r.headers.get("location") || "";
  const ok = r.status === 302 && loc === `/app?shop=${SHOP}`;
  report("probe5 / bare (single-store loop-breaker)", ok, `status=${r.status} loc=${loc}`);
}

console.log(failures === 0 ? "ALL PROBES PASSED" : `${failures} PROBE(S) FAILED`);
process.exit(failures === 0 ? 0 : 1);
