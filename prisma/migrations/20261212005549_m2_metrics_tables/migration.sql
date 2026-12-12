-- CreateTable
CREATE TABLE "Store" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "shop" TEXT NOT NULL,
    "displayName" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSyncedAt" DATETIME,
    "lastReconciledAt" DATETIME,
    "driftFlag" BOOLEAN NOT NULL DEFAULT false,
    "driftDetail" TEXT
);

-- CreateTable
CREATE TABLE "OrderFact" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "storeId" INTEGER NOT NULL,
    "shopifyOrderId" TEXT NOT NULL,
    "orderNumber" TEXT,
    "placedAt" DATETIME NOT NULL,
    "lastUpdatedAt" DATETIME,
    "grossRevenue" REAL NOT NULL,
    "refundedAmount" REAL NOT NULL DEFAULT 0,
    "units" INTEGER NOT NULL DEFAULT 0,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "tags" TEXT NOT NULL DEFAULT '',
    "cancelled" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "RefundFact" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "storeId" INTEGER NOT NULL,
    "shopifyOrderId" TEXT NOT NULL,
    "refundId" TEXT NOT NULL,
    "amount" REAL NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "AggregateHour" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "storeId" INTEGER NOT NULL,
    "hourBucket" DATETIME NOT NULL,
    "metric" TEXT NOT NULL,
    "value" REAL NOT NULL,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "ViewSetting" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "shop" TEXT NOT NULL,
    "view" TEXT NOT NULL,
    "payload" TEXT NOT NULL,
    "updatedAt" DATETIME NOT NULL
);

-- CreateTable
CREATE TABLE "WebhookReceipt" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "topic" TEXT NOT NULL,
    "receivedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateIndex
CREATE UNIQUE INDEX "Store_shop_key" ON "Store"("shop");

-- CreateIndex
CREATE INDEX "OrderFact_storeId_placedAt_idx" ON "OrderFact"("storeId", "placedAt");

-- CreateIndex
CREATE UNIQUE INDEX "OrderFact_storeId_shopifyOrderId_key" ON "OrderFact"("storeId", "shopifyOrderId");

-- CreateIndex
CREATE INDEX "RefundFact_storeId_shopifyOrderId_idx" ON "RefundFact"("storeId", "shopifyOrderId");

-- CreateIndex
CREATE UNIQUE INDEX "RefundFact_storeId_refundId_key" ON "RefundFact"("storeId", "refundId");

-- CreateIndex
CREATE INDEX "AggregateHour_storeId_metric_idx" ON "AggregateHour"("storeId", "metric");

-- CreateIndex
CREATE UNIQUE INDEX "AggregateHour_storeId_hourBucket_metric_key" ON "AggregateHour"("storeId", "hourBucket", "metric");

-- CreateIndex
CREATE UNIQUE INDEX "ViewSetting_shop_view_key" ON "ViewSetting"("shop", "view");
