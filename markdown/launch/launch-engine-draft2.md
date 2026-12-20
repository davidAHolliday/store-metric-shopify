# Launch Engine — Draft set 2
# In-app review prompt spec + community engagement hit-list template

## A. In-app review prompt (feature spec for M4.23)

**Trigger logic:**
- Fire after the merchant's 3rd *distinct-day* dashboard load (habit formed,
  happy moment) AND at least 1 order ingested in the last 7 days (value proven)
- Never fire if: a bootstrap error banner is visible, or a previous
  "maybe later" was shown < 30 days ago
- Never show more than once per 30 days total

**UI (Polaris Banner, dismissible):**
> "Enjoying MultiStore Metrics? A review helps other multi-store merchants
> find us — and helps us keep building." [Leave a review] [Maybe later]

- [Leave a review] → opens Shopify's review flow:
  `https://apps.shopify.com/<handle>/reviews/new` (external tab)
- [Maybe later] → sets snooze flag (30 days), stores in ViewSetting/meta
- Dismiss (X) → same as maybe later

**Implementation notes:**
- Client component in app._index; flag persisted per-shop in DB
  (ReviewPromptState table or ViewSetting payload key)
- Track impression count to enforce once-per-30d even across caches
- ~1 day of work including tests

**Why 3rd load + fresh orders:** asking before value is proven generates
"meh" 3-star reviews. Asking after the data has proven itself generates
5-star reviews from merchants who already feel the win.

---

## B. Community engagement hit-list (how to find where to answer)

**Live search queries (run weekly, answer within 24h of question posting):**
- site:community.shopify.dev "multiple stores" dashboard
- site:community.shopify.dev "see all my stores" sales
- site:reddit.com/r/shopify "multiple stores" analytics
- site:reddit.com/r/shopify "consolidate" stores revenue
- "multi store" shopify reporting forum answer needed

**Where to show up weekly:**
1. Shopify Community → Ecommerce Discussions → "Analytics & Reports" tag
2. r/shopify (1.2M members) — search "multiple stores", sort by new
3. r/shopifyDev — technical angles (GraphQL multi-store patterns)
4. Facebook groups: "Shopify Entrepreneurs", "Shopify Beginners" (search
   multi-store threads)
5. X/Twitter: search "shopify multiple stores dashboard" — reply with value

**Answer template (value-first, link-last, never spammy):**
1. Diagnose their actual problem (silos, refunds, currencies, tags — pick
   the one their post implies)
2. Explain the general solution pattern (2-3 sentences of genuine education)
3. THEN: "This is exactly why we built MultiStore Metrics — [one feature
   sentence]." Link only if the platform allows, else profile-link.

**Cadence:** 30 minutes, twice a week (Tue/Fri). 4-6 genuine answers per
session. This compounds — old forum threads rank on Google for years.

---

## C. Launch-week checklist (for the day approval lands)

- [ ] Verify live listing renders correctly (all assets, copy, plan selector)
- [ ] Install on a fresh test store as a "customer" — full first-run QA
- [ ] Post the screencast as a Short + regular video (YouTube)
- [ ] Publish SEO draft 1 to Rob's site; drafts 2-3 to Hashnode/Medium
- [ ] First community answer session (30 min)
- [ ] Email the beta-tester friends for honest reviews
- [ ] Start in-app review prompt (M4.23) — deploy same day
- [ ] Set up a weekly Monday metrics ritual: installs, reviews, MRR, traffic
      sources → Rob's Telegram

---

## D. Agency outreach mini-playbook (highest-LTV channel)

**Who:** small Shopify agencies (1-10 people) managing 3+ client stores
**Where to find:** Shopify Partner directory, agency listings, LinkedIn
search "Shopify agency" filtered by city/country, Twitter/X bio search
**The offer:** Free Scale plan (10 stores) for agencies managing 5+ client
stores, in exchange for feedback (not reviews — feedback first, reviews
organically)

**Outreach message skeleton:**
"Hey [name] — saw you manage Shopify stores for clients. We built a
multi-store analytics dashboard (one view across all client stores,
refund-aware, tag filters for client promos). Offering your agency a free
Scale plan if you'd put it through its paces and tell us what's missing.
Worth a look?"

**Why agencies:** one agency installs on 5-20 client stores = instant
installation volume + high-retention users (they bill clients for reporting)
+ feature feedback from power users.
