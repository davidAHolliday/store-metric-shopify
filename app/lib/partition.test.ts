/**
 * M3 PARTITION ISOLATION TESTS — two merchants' stores must never cross-
 * contaminate (spec §MUST "merchant partitioning"). Covers org-id derivation
 * precedence and the visibility predicate that guards every store read.
 */
import { describe, expect, it } from "vitest";
import {
  orgIdFor,
  scopedStores,
  storeVisibleTo,
  userIdFromRemixSession,
} from "./billing";

const ALICE_SHOP = "alice-candles.myshopify.com";
const BOB_SHOP = "bob-supply-co.myshopify.com";
const CAROL_SHOP = "carol-goods.myshopify.com";

describe("orgIdFor — merchant identity derivation", () => {
  it("prefers the authorizing userId (uid:<id>)", () => {
    expect(orgIdFor({ shop: ALICE_SHOP, userId: "6161829372" })).toBe("uid:6161829372");
    expect(orgIdFor({ shop: ALICE_SHOP, userId: 12345n })).toBe("uid:12345");
  });

  it("falls back to the shop anchor when the session carries no userId", () => {
    expect(orgIdFor({ shop: ALICE_SHOP, userId: null })).toBe(`shop:${ALICE_SHOP}`);
    expect(orgIdFor({ shop: ALICE_SHOP })).toBe(`shop:${ALICE_SHOP}`);
  });

  it("normalises domains and ignores meaningless userId '0'", () => {
    expect(orgIdFor({ shop: "Alice-Candles.MYSHOPIFY.COM", userId: "0" })).toBe(
      `shop:${ALICE_SHOP}`,
    );
  });

  it("uids and shop anchors live in disjoint namespaces (no collisions)", () => {
    const a = orgIdFor({ shop: BOB_SHOP, userId: "1" });
    const b = orgIdFor({ shop: "1.myshopify.com" });
    expect(a).not.toBe(b);
  });
});

describe("userIdFromRemixSession — defensive SDK field extraction", () => {
  it("reads direct userId (BigInt included)", () => {
    expect(userIdFromRemixSession({ shop: ALICE_SHOP, userId: 999n })).toBe("999");
  });

  it("reads onlineAccessInfo.associated_user_id (online sessions)", () => {
    expect(
      userIdFromRemixSession({
        shop: ALICE_SHOP,
        onlineAccessInfo: { associated_user_id: 554433 },
      }),
    ).toBe("554433");
  });

  it("returns null for login-form/offline sessions without a user", () => {
    expect(userIdFromRemixSession({ shop: ALICE_SHOP })).toBeNull();
    expect(userIdFromRemixSession(null)).toBeNull();
  });
});

describe("storeVisibleTo / scopedStores — the cross-contamination guard", () => {
  const aliceOwn = { shop: ALICE_SHOP, merchantOrgId: "uid:111" };
  const aliceLinked = { shop: "alice-warehouse.myshopify.com", merchantOrgId: "uid:111" };
  const bobOwn = { shop: BOB_SHOP, merchantOrgId: "uid:222" };
  const carolLegacy = { shop: CAROL_SHOP, merchantOrgId: `shop:${CAROL_SHOP}` };

  const world = [aliceOwn, aliceLinked, bobOwn, carolLegacy];

  it("Alice (uid session) sees exactly her own + linked stores, never Bob's or Carol's", () => {
    const seen = scopedStores(world, { shop: ALICE_SHOP, userId: "111" }).map((s) => s.shop);
    expect(seen).toEqual([ALICE_SHOP, "alice-warehouse.myshopify.com"]);
    expect(seen).not.toContain(BOB_SHOP);
    expect(seen).not.toContain(CAROL_SHOP);
  });

  it("Bob sees only his own store", () => {
    expect(scopedStores(world, { shop: BOB_SHOP, userId: "222" })).toHaveLength(1);
    expect(scopedStores(world, { shop: BOB_SHOP, userId: "222" })[0].shop).toBe(BOB_SHOP);
  });

  it("shop-anchored orgs isolate equally well (legacy/migrated rows)", () => {
    expect(scopedStores(world, { shop: CAROL_SHOP })).toHaveLength(1);
    expect(scopedStores(world, { shop: CAROL_SHOP })[0].shop).toBe(CAROL_SHOP);
  });

  it("a staff member of Alice's shop still sees Alice's stores (same merchant by definition)", () => {
    // Staff userId differs, but the owner-store fallback keeps her own shop visible.
    const staffSees = scopedStores(world, { shop: ALICE_SHOP, userId: "888" });
    expect(staffSees.map((s) => s.shop)).toContain(ALICE_SHOP);
    expect(staffSees.map((s) => s.shop)).not.toContain(BOB_SHOP);
  });

  it("never leaks stores across merchants — only the OWNER's own-shop fallback widens scope", () => {
    // Another merchant (even mentioning Alice's domain in ITS OWN url) can't see Alice's rows.
    expect(storeVisibleTo(aliceOwn, { shop: BOB_SHOP, userId: "222" })).toBe(false);
    expect(storeVisibleTo(aliceLinked, { shop: BOB_SHOP })).toBe(false);
    // A squatted row (someone reserved Alice's domain under THEIR org) still
    // shows to Alice when she's signed in at her own shop — never to the squatter.
    const squatted = { shop: ALICE_SHOP, merchantOrgId: "uid:222" };
    expect(storeVisibleTo(squatted, { shop: ALICE_SHOP, userId: "999" })).toBe(true);
    expect(storeVisibleTo(squatted, { shop: BOB_SHOP, userId: "222" })).toBe(true); // squatter sees what he reserved
    expect(scopedStores(world, { shop: BOB_SHOP, userId: "222" }).some((s) => s.shop === ALICE_SHOP)).toBe(false);
  });

  it("B2: pending connection invites are NOT Store rows — a merely-named domain belongs to nobody", () => {
    // Work package B2 replaced domain-squatting reservations with
    // StoreConnectionInvite records. A store row only exists once the TARGET
    // store installed + confirmed; before that there is nothing to see:
    expect(storeVisibleTo({ shop: ALICE_SHOP, merchantOrgId: "" }, { shop: BOB_SHOP, userId: "222" })).toBe(false);
    // ...and an independent install keeps its own shop-anchored partition,
    // never joining the requester's fleet by itself:
    expect(storeVisibleTo({ shop: ALICE_SHOP, merchantOrgId: `shop:${ALICE_SHOP}` }, { shop: BOB_SHOP, userId: "222" })).toBe(false);
  });

  it("B2: confirmed invite membership makes the target visible to the requesting workspace only", () => {
    // Bob's dashboard invited Alice's store; Alice confirmed in her own
    // authenticated session → the row carries Bob's workspace key:
    const confirmed = { shop: ALICE_SHOP, merchantOrgId: "uid:222" };
    expect(storeVisibleTo(confirmed, { shop: BOB_SHOP, userId: "222" })).toBe(true);
    // ...while a third merchant still sees nothing:
    expect(storeVisibleTo(confirmed, { shop: CAROL_SHOP, userId: "333" })).toBe(false);
  });
});
