/**
 * Work package B2 — verified store connections.
 *
 * The old "connect a store" flow created a pending Store row stamped with the
 * requester's merchantOrgId on an ARBITRARY submitted domain. That was not
 * proof of permission: it let one merchant squat another's shop row (and
 * ensureStore's upsert then preserved the squatter's partition when the real
 * merchant installed).
 *
 * New flow:
 *  1. Requesting dashboard calls createConnectionInvite → a StoreConnectionInvite
 *     row (one-use random token stored ONLY as sha256, 7-day expiry). No Store
 *     row is created, so pending requests expose no metrics/sessions/billing.
 *  2. The target store installs the app (Shopify-authorized install link) and
 *     opens the confirmation route IN ITS OWN authenticated session.
 *  3. confirmConnectionInvite verifies token hash + authenticated target
 *     domain + expiry + unused state server-side, consumes the invite
 *     atomically (updateMany PENDING→ACCEPTED, count===1), and only then sets
 *     Store.merchantOrgId to the requesting workspace — refusing stores that
 *     already belong to an unrelated workspace.
 *
 * Independent installs never touch invites at all: ensureStore keeps them in
 * their own shop-anchored partition, so a pending invite can never bind a
 * store to another merchant by itself.
 */
import { createHash, randomBytes } from "node:crypto";
import prisma from "../db.server";
import { orgIdForSession, type AdminSessionLike } from "./billing.server";

export const INVITE_TTL_MS = 7 * 86400_000;

const MYSHOP_RE = /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/i;

export function normalizeShopDomain(raw: unknown): string | null {
  const domain = String(raw ?? "").trim().toLowerCase();
  return MYSHOP_RE.test(domain) ? domain : null;
}

/** Bearer token → its stored form. Only the hash ever touches the database. */
export function hashInviteToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export interface ConnectInviteResult {
  ok: boolean;
  message?: string;
  shop?: string;
  installUrl?: string;
  /** Authenticated confirmation link to hand to the target store's admin. */
  confirmUrl?: string;
}

function appUrl(): string {
  return process.env.SHOPIFY_APP_URL || "http://localhost:6833";
}

export function connectConfirmUrl(token: string): string {
  return `${appUrl()}/app/connect/confirm?invite=${encodeURIComponent(token)}`;
}

export function targetInstallUrl(domain: string): string {
  const slug = encodeURIComponent(domain.replace(/\.myshopify\.com$/, ""));
  return `https://admin.shopify.com/store/${slug}/oauth/install?client_id=${
    process.env.SHOPIFY_MM_CLIENT_ID ?? ""
  }`;
}

/**
 * Create a pending connection invite. Supersedes any earlier PENDING invite
 * from the same workspace for the same target (one live invite per pair).
 */
export async function createConnectionInvite(
  session: AdminSessionLike,
  rawDomain: unknown,
): Promise<ConnectInviteResult> {
  const domain = normalizeShopDomain(rawDomain);
  if (!domain) {
    return {
      ok: false,
      message:
        "Enter the store’s *.myshopify.com address, e.g. your-store.myshopify.com.",
    };
  }

  const requestingWorkspaceKey = orgIdForSession(session);
  await prisma.storeConnectionInvite.updateMany({
    where: {
      requestingWorkspaceKey,
      targetShop: domain,
      status: "PENDING",
    },
    data: { status: "REJECTED" },
  });

  const token = randomBytes(32).toString("base64url");
  await prisma.storeConnectionInvite.create({
    data: {
      requestingWorkspaceKey,
      targetShop: domain,
      inviteTokenHash: hashInviteToken(token),
      expiresAt: new Date(Date.now() + INVITE_TTL_MS),
    },
  });

  return {
    ok: true,
    shop: domain,
    installUrl: targetInstallUrl(domain),
    confirmUrl: connectConfirmUrl(token),
  };
}

export type InviteConfirmation =
  | { ok: true; shop: string; workspaceKey: string }
  | {
      ok: false;
      reason:
        | "invalid_token"
        | "already_used"
        | "expired"
        | "target_mismatch"
        | "conflict";
      message: string;
    };

/**
 * Authenticated post-install confirmation, run in the TARGET store's session.
 * Verifies everything server-side; consumes the invite exactly once and
 * creates the verified membership atomically with that consumption.
 */
export async function confirmConnectionInvite(
  token: unknown,
  authenticatedShop: string,
): Promise<InviteConfirmation> {
  if (typeof token !== "string" || token.length === 0) {
    return { ok: false, reason: "invalid_token", message: "No invitation token supplied." };
  }

  const invite = await prisma.storeConnectionInvite.findUnique({
    where: { inviteTokenHash: hashInviteToken(token) },
  });
  if (!invite) {
    return { ok: false, reason: "invalid_token", message: "This invitation is not valid." };
  }
  if (invite.status !== "PENDING") {
    return {
      ok: false,
      reason: "already_used",
      message: "This invitation was already used or withdrawn.",
    };
  }
  if (invite.expiresAt.getTime() <= Date.now()) {
    await prisma.storeConnectionInvite.updateMany({
      where: { id: invite.id, status: "PENDING" },
      data: { status: "REJECTED" },
    });
    return { ok: false, reason: "expired", message: "This invitation has expired — request a new one." };
  }

  const authenticatedDomain = normalizeShopDomain(authenticatedShop);
  if (!authenticatedDomain || authenticatedDomain !== invite.targetShop.toLowerCase()) {
    // The session's VERIFIED shop is not the invited store: never disclose
    // who requested the invite or for which other domain.
    return {
      ok: false,
      reason: "target_mismatch",
      message: "You are signed in to a different store than this invitation is for.",
    };
  }

  const existing = await prisma.store.findUnique({ where: { shop: invite.targetShop } });
  if (
    existing &&
    existing.merchantOrgId &&
    existing.merchantOrgId !== invite.requestingWorkspaceKey &&
    existing.merchantOrgId !== `shop:${existing.shop}`
  ) {
    return {
      ok: false,
      reason: "conflict",
      message:
        "This store already belongs to a different workspace. Disconnect it there first.",
    };
  }

  // Atomic one-time consumption: only a PENDING row transitions, so replays
  // and races lose (count 0).
  const consumed = await prisma.storeConnectionInvite.updateMany({
    where: { id: invite.id, status: "PENDING" },
    data: { status: "ACCEPTED", acceptedAt: new Date() },
  });
  if (consumed.count !== 1) {
    return {
      ok: false,
      reason: "already_used",
      message: "This invitation was already used or withdrawn.",
    };
  }

  await prisma.store.upsert({
    where: { shop: invite.targetShop },
    create: {
      shop: invite.targetShop,
      merchantOrgId: invite.requestingWorkspaceKey,
    },
    update: { merchantOrgId: invite.requestingWorkspaceKey },
  });

  return { ok: true, shop: invite.targetShop, workspaceKey: invite.requestingWorkspaceKey };
}
