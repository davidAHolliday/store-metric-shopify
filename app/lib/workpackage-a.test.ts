import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  addDocumentResponseHeaders,
  IS_EMBEDDED,
} from "../shopify.server";

// Work package A regression tests (A2–A6 remediation handoff).
// Source-level assertions guard against reintroducing the removed
// loop/reauth/CSP/log-hygiene patterns; behavior-level assertion verifies the
// SDK supplies the per-shop frame-ancestors policy (A5).

const repoRoot = resolve(__dirname, "../..");
const read = (p: string) => readFileSync(resolve(repoRoot, p), "utf8");

describe("A2: shopify.app.toml", () => {
  it("pins use_legacy_install_flow = false under [access_scopes]", () => {
    const toml = read("shopify.app.toml");
    expect(toml).toMatch(/\[access_scopes\][^\[]*use_legacy_install_flow\s*=\s*false/s);
  });
});

describe("A3: single embedded configuration", () => {
  it("exports IS_EMBEDDED and fails closed in production without MM_EMBEDDED=1", () => {
    const src = read("app/shopify.server.ts");
    expect(src).toContain('export const IS_EMBEDDED = process.env.MM_EMBEDDED === "1"');
    expect(src).toContain('production" && !IS_EMBEDDED');
  });

  it("no longer ships the M2.4 standalone loop-breaker", () => {
    const src = read("app/shopify.server.ts");
    expect(src).not.toContain("usableOfflineSession");
    expect(src).not.toContain("hasSessionCookie");
  });

  it("authenticateStandaloneAdmin is a pure pass-through to authenticate.admin", () => {
    const src = read("app/shopify.server.ts");
    expect(src).toMatch(
      /export async function authenticateStandaloneAdmin\(request: Request\) \{\s*return authenticate\.admin\(request\);\s*\}/,
    );
  });

  it("app.tsx feeds IS_EMBEDDED to AppProvider", () => {
    const src = read("app/routes/app.tsx");
    expect(src).toContain("IS_EMBEDDED");
    expect(src).not.toContain('process.env.MM_EMBEDDED === "1"');
  });
});

describe("A4: no custom billing reauth loop", () => {
  it("dashboard route has no vendored App Bridge reauth helper or broad 4xx branch", () => {
    const src = read("app/routes/app._index.tsx");
    expect(src).not.toContain("throwAppBridgeReauth");
    expect(src).not.toContain("REAUTH_URL_HEADER");
    expect(src).not.toContain("X-Shopify-API-Request-Failure-Reauthorize-Url");
    // billing sync itself is retained
    expect(src).toContain("syncSubscriptionFromShopify(shop, session.accessToken)");
  });
});

describe("A5: SDK-supplied frame policy", () => {
  it("SDK addDocumentResponseHeaders sets a per-shop frame-ancestors for embedded docs", () => {
    const headers = new Headers();
    const request = new Request("https://app.example.com/app?shop=demo.myshopify.com");
    addDocumentResponseHeaders(request, headers);
    expect(headers.get("Content-Security-Policy")).toContain(
      "frame-ancestors https://demo.myshopify.com https://admin.shopify.com",
    );
    expect(headers.get("X-Frame-Options")).toBeNull();
  });

  it("entry.server.tsx no longer overwrites the SDK CSP with a static list", () => {
    const src = read("app/entry.server.tsx");
    expect(src).not.toMatch(/responseHeaders\.set\(\s*["']Content-Security-Policy/);
    expect(src).toContain("addDocumentResponseHeaders");
  });
});

describe("A6: sanitized auth-hop logging", () => {
  it("auth splat and login routes log metadata only — no cookies, URLs-with-query or shop text", () => {
    for (const p of ["app/routes/auth.$.tsx", "app/routes/auth.login/route.tsx"]) {
      const src = read(p);
      expect(src).not.toMatch(/headers\.get\(["']cookie/);
      expect(src).not.toMatch(/\.search(?![a-zA-Z])/); // no raw query-string logging
      expect(src).not.toContain("user-agent");
      expect(src).toContain("hasCookie");
    }
  });
});
