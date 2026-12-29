-- Work package B2: pending connection requests move out of Store rows into
-- dedicated invite records (one-use hashed token, expiry, status). Created
-- with prisma migrate dev --create-only semantics; applied with
-- `prisma migrate deploy` (new-table only, no destructive ops).
CREATE TABLE "StoreConnectionInvite" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "requestingWorkspaceKey" TEXT NOT NULL,
    "targetShop" TEXT NOT NULL,
    "inviteTokenHash" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "expiresAt" DATETIME NOT NULL,
    "acceptedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

CREATE UNIQUE INDEX "StoreConnectionInvite_inviteTokenHash_key" ON "StoreConnectionInvite"("inviteTokenHash");

CREATE INDEX "StoreConnectionInvite_targetShop_status_idx" ON "StoreConnectionInvite"("targetShop", "status");
