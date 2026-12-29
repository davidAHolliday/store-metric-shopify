/**
 * Work package B1/B2 — tenant authorization integration tests.
 *
 * Route-level: the REAL action handlers from app.stores / app._index /
 * app.connect.confirm run against a stubbed Prisma surface and a stubbed
 * authenticateStandaloneAdmin, with synthetic tenants A (Alice) and B (Bob).
 * No production DB, no credentials, no network (reconcileStore etc. are
 * mocked at the ingest.server boundary).
 */
import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";

// --- hoisted stubs (vi.mock factories are hoisted above imports) -----------
const prismaStub = vi.hoisted(() => ({
  store: {
    findMany: vi.fn(),
    findFirst: vi.fn(),
    findUnique: vi.fn(),
    upsert: vi.fn(),
    delete: vi.fn(),
    update: vi.fn(),
  },
  subscription: { findUnique: vi.fn() },
  storeConnectionInvite: {
    create: vi.fn(),
    updateMany: vi.fn(),
    findUnique: vi.fn(),
  },
  aggregateHour: { deleteMany: vi.fn() },
  refundFact: { deleteMany: vi.fn() },
  orderFact: { deleteMany: vi.fn() },
}));

const authStub = vi.hoisted(() => vi.fn());
const sessionStorageStub = vi.hoisted(() => ({ findSessionsByShop: vi.fn() }));
const ingestMocks = vi.hoisted(() => ({
  reconcileStore: vi.fn(),
  backfillStore: vi.fn(),
  ensureWebhooks: vi.fn(),
  reconcileIfStale: vi.fn(),
}));

vi.mock("../shopify.server", () => ({
  authenticateStandaloneAdmin: authStub,
  sessionStorage: sessionStorageStub,
}));
vi.mock("../db.server", () => ({ default: prismaStub }));
vi.mock("../lib/ingest.server", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, ...ingestMocks };
});

import { action as storesAction } from "../routes/app.stores";
import { action as confirmAction } from "../routes/app.connect.confirm";
import { action as dashboardAction } from "../routes/app._index";
import { confirmConnectionInvite, hashInviteToken } from "./connect.server";
import { storeVisibleTo } from "./billing";

const ALICE = "alice-candles.myshopify.com";
const BOB = "bob-supply-co.myshopify.com";
const ALICE2 = "alice-warehouse.myshopify.com";

function asSession(shop: string, userId?: string) {
  return userId ? { shop, userId, accessToken: "sess-token" } : { shop };
}

function postAction(
  path: string,
  fields: Record<string, string>,
): Parameters<typeof storesAction>[0] {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  return {
    request: new Request(`https://app.test${path}`, { method: "POST", body: fd }),
    params: {},
    context: {},
  } as Parameters<typeof storesAction>[0];
}

async function jsonOf(resp: Response) {
  return { status: resp.status, body: (await resp.json()) as Record<string, unknown> };
}

beforeEach(() => {
  vi.clearAllMocks();
  authStub.mockImplementation(async (req: Request) => ({
    session: asSession(ALICE, "111"),
  }));
  prismaStub.subscription.findUnique.mockResolvedValue(null);
  prismaStub.store.findFirst.mockResolvedValue(null);
});

// ---------------------------------------------------------------------------
// B1 — cross-tenant disconnect / recalc are blocked
// ---------------------------------------------------------------------------

describe("B1: forget-store is scoped to the verified fleet", () => {
  it("404s a store outside the fleet and deletes nothing (no info leak)", async () => {
    prismaStub.store.findMany.mockResolvedValue([
      { id: 1, shop: ALICE, merchantOrgId: "uid:111", createdAt: new Date() },
    ]);
    const { status, body } = await jsonOf(
      await storesAction(postAction("/app/stores", { intent: "forget-store", shop: BOB })),
    );
    expect(status).toBe(404);
    expect(body.ok).toBe(false);
    expect(JSON.stringify(body)).not.toContain(BOB.replace(".myshopify.com", ""));
    expect(prismaStub.store.delete).not.toHaveBeenCalled();
    expect(prismaStub.orderFact.deleteMany).not.toHaveBeenCalled();
  });

  it("disconnects an in-fleet store by the authorized row's ID", async () => {
    prismaStub.store.findMany.mockResolvedValue([
      { id: 1, shop: ALICE, merchantOrgId: "uid:111", createdAt: new Date() },
      { id: 2, shop: ALICE2, merchantOrgId: "uid:111", createdAt: new Date() },
    ]);
    prismaStub.store.findUnique.mockResolvedValue({
      id: 2,
      shop: ALICE2,
      merchantOrgId: "uid:111",
    });
    const { status, body } = await jsonOf(
      await storesAction(postAction("/app/stores", { intent: "forget-store", shop: ALICE2 })),
    );
    expect(status).toBe(200);
    expect(body.ok).toBe(true);
    expect(prismaStub.store.findUnique).toHaveBeenCalledWith({ where: { id: 2 } });
    expect(prismaStub.store.delete).toHaveBeenCalledWith({ where: { id: 2 } });
  });

  it("still refuses disconnecting the store you're viewing from", async () => {
    const { body } = await jsonOf(
      await storesAction(postAction("/app/stores", { intent: "forget-store", shop: ALICE })),
    );
    expect(body.ok).toBe(false);
    expect(prismaStub.store.delete).not.toHaveBeenCalled();
  });
});

describe("B1: recalc-store is scoped to the verified fleet", () => {
  it("404s a cross-merchant storeId before any session lookup or reconcile", async () => {
    prismaStub.store.findMany.mockResolvedValue([
      { id: 1, shop: ALICE, merchantOrgId: "uid:111", createdAt: new Date() },
    ]);
    const { status } = await jsonOf(
      await dashboardAction(
        postAction("/app", { intent: "recalc-store", storeId: "77" }),
      ),
    );
    expect(status).toBe(404);
    expect(sessionStorageStub.findSessionsByShop).not.toHaveBeenCalled();
    expect(ingestMocks.reconcileStore).not.toHaveBeenCalled();
  });

  it("recalcs an in-fleet store using its offline token (never exposing it)", async () => {
    prismaStub.store.findMany.mockResolvedValue([
      { id: 1, shop: ALICE, merchantOrgId: "uid:111", createdAt: new Date() },
      { id: 2, shop: ALICE2, merchantOrgId: "uid:111", createdAt: new Date() },
    ]);
    sessionStorageStub.findSessionsByShop.mockResolvedValue([
      { isOnline: true, accessToken: "online-token", expires: new Date() },
      { isOnline: false, accessToken: "offline-token", expires: new Date() },
    ]);
    ingestMocks.reconcileStore.mockResolvedValue({
      ordersRefreshed: 3,
      driftFound: 0,
      driftDetail: "no drift",
      reconciledAt: new Date().toISOString(),
    });
    const { body } = await jsonOf(
      await dashboardAction(postAction("/app", { intent: "recalc-store", storeId: "2" })),
    );
    expect(body.ok).toBe(true);
    expect(ingestMocks.reconcileStore).toHaveBeenCalledWith(
      ALICE2,
      "offline-token",
      { forceFull: true },
    );
    expect(JSON.stringify(body)).not.toContain("offline-token");
  });
});

// ---------------------------------------------------------------------------
// B2 — invites replace unverified store reservation
// ---------------------------------------------------------------------------

describe("B2: connect-store creates an invite, never a Store row", () => {
  it("stores only a hash, returns install + confirmation links, and does not touch prisma.store", async () => {
    prismaStub.store.findMany.mockResolvedValue([]); // FREE cap: 0 of 1 connected
    prismaStub.storeConnectionInvite.create.mockImplementation(async ({ data }: any) => ({
      id: 1,
      ...data,
    }));
    const { body } = await jsonOf(
      await storesAction(postAction("/app/stores", { intent: "connect-store", shop: BOB })),
    );
    expect(body.ok).toBe(true);
    expect(prismaStub.store.upsert).not.toHaveBeenCalled();
    const created = (prismaStub.storeConnectionInvite.create as Mock).mock.calls[0][0].data;
    expect(created.targetShop).toBe(BOB);
    expect(created.requestingWorkspaceKey).toBe("uid:111");
    expect(created.inviteTokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(created.inviteTokenHash).not.toContain(body.shop as string);
    expect(String(body.installUrl)).toContain("admin.shopify.com/store/bob-supply-co");
    expect(String(body.confirmUrl)).toContain("/app/connect/confirm?invite=");
  });

  it("rejects a malformed domain without creating anything", async () => {
    const { body } = await jsonOf(
      await storesAction(
        postAction("/app/stores", { intent: "connect-store", shop: "https://evil.example.com" }),
      ),
    );
    expect(body.ok).toBe(false);
    expect(prismaStub.storeConnectionInvite.create).not.toHaveBeenCalled();
    expect(prismaStub.store.upsert).not.toHaveBeenCalled();
  });

  it("an independent install stays OUTSIDE the requester's fleet", async () => {
    // After the invite (no Store row), Bob installs independently: webhook
    // ensureStore creates a shop-anchored row. Alice must not see it.
    prismaStub.store.findMany.mockResolvedValue([
      { id: 9, shop: BOB, merchantOrgId: `shop:${BOB}`, createdAt: new Date() },
    ]);
    const stores = await prismaStub.store.findMany();
    const aliceSees = (stores as Array<{ shop: string; merchantOrgId: string }>).filter((s) =>
      storeVisibleTo(s, { shop: ALICE, userId: "111" }),
    );
    expect(aliceSees).toHaveLength(0);
  });
});

describe("B2: authenticated invite confirmation (app.connect.confirm)", () => {
  const TOKEN = "invite-token-abc123";
  const pendingRow = (over: Partial<Record<string, unknown>> = {}) => ({
    id: 5,
    requestingWorkspaceKey: "uid:111",
    targetShop: ALICE2,
    inviteTokenHash: hashInviteToken(TOKEN),
    status: "PENDING",
    expiresAt: new Date(Date.now() + 86400_000),
    ...over,
  });

  function aliceStoreSession(shop = ALICE2) {
    return {
      request: new Request("https://app.test/app/connect/confirm", { method: "POST" }),
      params: {},
      context: {},
    } as Parameters<typeof confirmAction>[0];
  }

  beforeEach(() => {
    sessionStorageStub.findSessionsByShop.mockResolvedValue([]);
  });

  it("rejects an unknown/rejected invite token", async () => {
    prismaStub.storeConnectionInvite.findUnique.mockResolvedValue(null);
    const { body } = await jsonOf(
      await confirmAction(postAction("/app/connect/confirm", { invite: TOKEN })),
    );
    expect(body.result).toMatchObject({ ok: false, reason: "invalid_token" });
    expect(prismaStub.store.upsert).not.toHaveBeenCalled();
  });

  it("rejects a replayed (already-used) invite and does not re-bind membership", async () => {
    prismaStub.storeConnectionInvite.findUnique.mockResolvedValue(
      pendingRow({ status: "ACCEPTED" }),
    );
    const { body } = await jsonOf(
      await confirmAction(postAction("/app/connect/confirm", { invite: TOKEN })),
    );
    expect(body.result).toMatchObject({ ok: false, reason: "already_used" });
    expect(prismaStub.storeConnectionInvite.updateMany).not.toHaveBeenCalled();
    expect(prismaStub.store.upsert).not.toHaveBeenCalled();
  });

  it("rejects an expired invite and marks it REJECTED", async () => {
    prismaStub.storeConnectionInvite.findUnique.mockResolvedValue(
      pendingRow({ expiresAt: new Date(Date.now() - 1000) }),
    );
    prismaStub.storeConnectionInvite.updateMany.mockResolvedValue({ count: 1 });
    const { body } = await jsonOf(
      await confirmAction(postAction("/app/connect/confirm", { invite: TOKEN })),
    );
    expect(body.result).toMatchObject({ ok: false, reason: "expired" });
    expect(prismaStub.storeConnectionInvite.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: { status: "REJECTED" } }),
    );
    expect(prismaStub.store.upsert).not.toHaveBeenCalled();
  });

  it("rejects a target mismatch: Bob's session cannot confirm Alice's invite", async () => {
    prismaStub.storeConnectionInvite.findUnique.mockResolvedValue(pendingRow());
    const { body } = await jsonOf(
      await confirmAction(postAction("/app/connect/confirm", { invite: TOKEN })),
    );
    // authStub session shop is ALICE ( requester) — invite targets ALICE2.
    expect(body.result).toMatchObject({ ok: false, reason: "target_mismatch" });
    expect(JSON.stringify(body)).not.toContain("uid:111");
    expect(prismaStub.store.upsert).not.toHaveBeenCalled();
  });

  it("confirms in the target's own session: consumes once, binds membership", async () => {
    prismaStub.storeConnectionInvite.findUnique.mockResolvedValue(pendingRow());
    prismaStub.storeConnectionInvite.updateMany.mockResolvedValue({ count: 1 });
    prismaStub.store.findUnique.mockResolvedValue({
      id: 12,
      shop: ALICE2,
      merchantOrgId: "",
    });
    // Sign in AS the target store:
    authStub.mockResolvedValue({ session: asSession(ALICE2, "555") });
    const { body } = await jsonOf(
      await confirmAction(postAction("/app/connect/confirm", { invite: TOKEN })),
    );
    expect(body.result).toMatchObject({ ok: true, shop: ALICE2 });
    expect(prismaStub.storeConnectionInvite.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ status: "ACCEPTED" }) }),
    );
    expect(prismaStub.store.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { shop: ALICE2 },
        update: { merchantOrgId: "uid:111" },
      }),
    );
  });

  it("refuses a store that already belongs to an unrelated workspace", async () => {
    prismaStub.storeConnectionInvite.findUnique.mockResolvedValue(pendingRow());
    prismaStub.store.findUnique.mockResolvedValue({
      id: 12,
      shop: ALICE2,
      merchantOrgId: "uid:999",
    });
    authStub.mockResolvedValue({ session: asSession(ALICE2, "555") });
    const { body } = await jsonOf(
      await confirmAction(postAction("/app/connect/confirm", { invite: TOKEN })),
    );
    expect(body.result).toMatchObject({ ok: false, reason: "conflict" });
    expect(prismaStub.storeConnectionInvite.updateMany).not.toHaveBeenCalled();
    expect(prismaStub.store.upsert).not.toHaveBeenCalled();
  });

  it("service-level: consume-once race loses for the second concurrent confirm", async () => {
    // First confirm consumes (updateMany count 1); a racing second call sees
    // the updateMany return 0 → already_used, no double membership write.
    prismaStub.storeConnectionInvite.findUnique.mockResolvedValue(pendingRow());
    prismaStub.storeConnectionInvite.updateMany.mockResolvedValue({ count: 0 });
    prismaStub.store.findUnique.mockResolvedValue(null);
    const result = await confirmConnectionInvite(TOKEN, ALICE2);
    expect(result).toMatchObject({ ok: false, reason: "already_used" });
    expect(prismaStub.store.upsert).not.toHaveBeenCalled();
  });
});
