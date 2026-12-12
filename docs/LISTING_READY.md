# LISTING_READY.md — Shopify App Store submission pack (M4)

Single-source manifest for the App Store submission form. Everything below is
banked in-repo; nothing else is produced at submission time. Final copy lives
in `docs/listing_copy.md` (paste-ready, char-counted).

## 0. Submission checklist (fast path)

| # | Form field | Value / pointer | Status |
| --- | --- | --- | --- |
| 1 | App name | MultiStore Metrics | ✅ (Partner dashboard) |
| 2 | App URL | `https://zoning-cultural-regards-wage.trycloudflare.com` (CURRENT — M4-ops; rotates on tunnel restart, see RUNBOOK §3) | ✅ live; see RUNBOOK §3 for named-tunnel upgrade (submission-critical: Shopify reviewer access must survive review-window uptime) |
| 3 | Allowed redirection URL | `<App URL>/auth/callback` | ✅ in `shopify.app.toml` |
| 4 | App description | `docs/listing_copy.md` → "App details (≤500)" | ✅ |
| 5 | Tagline | `docs/listing_copy.md` → "App card subtitle" | ✅ |
| 6 | Features bullets | `docs/listing_copy.md` → "Features" 1–5 | ✅ |
| 7 | App icon 1200×1200 | `assets/doctech-icon-1200.png` | ✅ |
| 8 | App icon 512 | `assets/doctech-icon-512.png` | ✅ |
| 9 | App icon favicon 180 | `assets/doctech-icon-180.png` | ✅ |
| 10 | Feature media 1600×900 | `assets/screenshots/feature-media-1600x900.png` | ✅ NEW (M4.7, vision-QA'd ×3 rounds) |
| 11 | Screenshot 1 | `assets/screenshots/s1-consolidated.png` (1600×900) | ✅ re-rendered M4.7 (chip-glyph fix) |
| 12 | Screenshot 2 | `assets/screenshots/s2-drilldown.png` | ✅ re-rendered |
| 13 | Screenshot 3 | `assets/screenshots/s3-tags-filter.png` | ✅ re-rendered |
| 14 | Pricing | Free / Pro $9.99 mo (14-day trial) / Scale $19.99 mo — Shopify App Pricing (hosted picker) | ✅ (unchanged; verifier parity tracked in Partner-API notes) |
| 15 | Privacy policy URL | `<App URL>/privacy` | ✅ LIVE (M4.2) |
| 16 | Terms of service URL | `<App URL>/terms` | ✅ LIVE (M4.2) |
| 17 | Support email | dochollidaymedia@gmail.com | ✅ (also in-app + privacy page) |
| 18 | Support phone | 956-926-9082 (optional) | ✅ |
| 19 | Integrations | `docs/listing_copy.md` → "Integrations" | ✅ |
| 20 | Requires Online Store / POS | "doesn't require" | ✅ |
| 21 | Demo store URL | optional — leave blank this round | ✅ decided |
| 22 | Data protection | GDPR/CCPA webhooks implemented (`webhooks.gdpr.$topic`); privacy page documents collection/purge | ✅ |

## 1. Asset inventory (exact files)

```
assets/doctech-icon-1200.png          1200×1200  listing icon (main)
assets/doctech-icon-512.png            512×512   alt size
assets/doctech-icon-180.png            180×180   favicon size
assets/screenshots/feature-media-1600x900.png  1600×900  FEATURE MEDIA (hero)
assets/screenshots/s1-consolidated.png         1600×900  dashboard, 3 stores, 30d
assets/screenshots/s2-drilldown.png            1600×900  per-store drilldown
assets/screenshots/s3-tags-filter.png          1600×900  tag filters (Pro)
```

Regeneration (deterministic, no server needed):

```bash
python3 scripts/make_screenshots.py       # s1–s3 from /tmp/dash_assets.json seeds
python3 scripts/make_feature_media.py     # hero from icon + s1
```

Freshness note (M4.7): screenshots re-rendered after a chip-width
measurement bug fix (bold font measured as regular → trailing glyphs
clipped on tag chips); feature media composited from the fixed s1 and
passed three vision-QA rounds (clipping/overlap verdicts logged in-session).

## 2. Copy freeze points

- Any copy change after submission ⇒ re-check char limits in listing_copy.md
  header comment (counts included there).
- The tagline's two variants exist because the card field sometimes hard-caps
  at 62 chars — pick per the form's live counter.

## 3. Reviewer-facing availability (copy into review notes)

- App URL reachable over HTTPS (Cloudflare tunnel). If the hostname changed
  after this document was written: `grep SHOPIFY_APP_URL .env` is canonical.
- Stores already OAuth-connected for review; a fresh install path also works
  end-to-end (M3 verify scripts prove install → sync → billing → uninstall).
- Test data: three stores with 30 days of seeded orders/refunds/tags.
- Review credentials: none needed (public listing flow + app is
  non-embedded until `docs/RE_EMBED_CHECKLIST.md` executes; classic OAuth).

## 4. Known-parity notes (transparency, none blocking)

- Partner-API entitlement verifier runs in mirror-fallback mode until Rob
  creates the Partner API client (docs in `app/lib/partner-entitlement.server.ts`
  header + M3.12 commit notes). Merchant-facing billing is NOT affected —
  Shopify App Pricing is the source of truth via hosted picker + webhook.
- Embedded-mode restoration is post-consent work (`docs/RE_EMBED_CHECKLIST.md`)
  and does not gate listing submission (App Distribution currently
  non-embedded at runtime; toml `embedded=true` divergence documented).

## 5. Submit sequence

1. `npx shopify app deploy` (confirm config hash unchanged in review output).
2. Partner dashboard → Distribution → submit, uploading §1 assets + §0 copy.
3. Immediately after submission: watch `/var/log/mm-digest.log`-style uptime —
   reviewers usually hit the app URL within 24–72 h. Quick-tunnel uptime is
   the ONLY fragile dependency (RUNBOOK §3) — consider the named-tunnel
   upgrade BEFORE submitting if a stable DNS name is achievable same-day.
