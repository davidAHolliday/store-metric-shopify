# Review note: Connect-a-store flow (req 2.3.1)

## Context
MultiStore Metrics installs via standard Shopify OAuth (100% Shopify-owned
surface: merchant clicks Install in the App Store / admin). Requirement 2.3.1
"initiate installation from a Shopify-owned surface" is satisfied for INSTALL.

## The Connect-a-store flow (fleet-add, post-install)
After install, a merchant with multiple stores can consolidate them. The
Connected-stores page asks for the additional store's myshopify.com address,
then generates a secure per-store install URL
(`/oauth/install?client_id=...` routed through Shopify's own authorize
endpoint). The merchant completes OAuth ON SHOPIFY's consent screen.

## Why manual entry exists
Cross-store discovery has no first-class Shopify surface for standalone apps:
the app cannot enumerate a merchant's other stores without a platform API for
it (the SHOPS/locations APIs cover locations, not sibling stores), and the
merchant is the only reliable source of which stores belong to their fleet.
The typed domain is validated (MYSHOP_RE), never trusted blindly, and every
subsequent step (authorization, token exchange, data access) happens on
Shopify-owned surfaces with merchant consent.

## If required, migration path (documented, ~1 day)
Replace manual entry with per-store install deep links generated from the
merchant's own input OR direct the merchant to install the app from each
store's admin (the standard multi-store pattern for pre-App-Pricing apps),
then auto-discover via the shared merchant-org anchor on first OAuth.

## Status
Accepted risk for v1 submission; documented mitigation ready if review flags it.
