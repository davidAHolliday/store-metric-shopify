-- CreateTable
CREATE TABLE "DigestRun" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "digestDate" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "transport" TEXT,
    "recipients" TEXT NOT NULL DEFAULT '',
    "storeCount" INTEGER NOT NULL DEFAULT 0,
    "subject" TEXT NOT NULL DEFAULT '',
    "html" TEXT NOT NULL DEFAULT '',
    "error" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "WidgetSetting" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "storeId" INTEGER NOT NULL,
    "displayName" TEXT NOT NULL,
    "themeColor" TEXT NOT NULL DEFAULT '#2e74e9',
    "updatedAt" DATETIME NOT NULL
);

-- CreateIndex
CREATE UNIQUE INDEX "DigestRun_digestDate_key" ON "DigestRun"("digestDate");

-- CreateIndex
CREATE UNIQUE INDEX "WidgetSetting_storeId_key" ON "WidgetSetting"("storeId");

-- CreateIndex
CREATE INDEX "RefundFact_storeId_createdAt_idx" ON "RefundFact"("storeId", "createdAt");

-- Note: Subscription.shop unique already enforced by sqlite_autoindex; redefinition dropped (P3018).
