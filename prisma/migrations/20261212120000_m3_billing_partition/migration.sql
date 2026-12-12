-- M3: merchant partitioning + billing state (MultiStore Metrics)

-- 1) Partition key on Store. Backfill precedent: any Session row for the same
--    shop that carries a userId wins (uid:<id>); otherwise the shop itself is
--    the merchant-org anchor (shop:<domain>). Both forms are globally unique
--    per merchant, so two merchants can never collide.
ALTER TABLE "Store" ADD COLUMN "merchantOrgId" TEXT NOT NULL DEFAULT '';

UPDATE "Store"
   SET "merchantOrgId" = COALESCE(
         (SELECT 'uid:' || CAST(s."userId" AS TEXT)
            FROM "Session" s
           WHERE LOWER(s."shop") = LOWER("Store"."shop")
             AND s."userId" IS NOT NULL
           LIMIT 1),
         'shop:' || LOWER("Store"."shop"));

CREATE INDEX "Store_merchantOrgId_idx" ON "Store"("merchantOrgId");

-- 2) Local billing-state mirror (kept in sync from Shopify webhooks + GraphQL).
CREATE TABLE "Subscription" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "shop" TEXT NOT NULL,
    "plan" TEXT NOT NULL DEFAULT 'FREE',
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "appSubscriptionId" TEXT,
    "confirmationUrl" TEXT,
    "trialEndsAt" DATETIME,
    "currentPeriodEnd" DATETIME,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Subscription_shop_key" UNIQUE ("shop")
);
