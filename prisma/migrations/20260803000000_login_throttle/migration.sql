-- CreateTable
CREATE TABLE "LoginThrottleBucket" (
    "id" TEXT NOT NULL,
    "scope" TEXT NOT NULL,
    "keyHash" TEXT NOT NULL,
    "failureCount" INTEGER NOT NULL,
    "windowStartedAt" TIMESTAMP(3) NOT NULL,
    "blockedUntil" TIMESTAMP(3),
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "LoginThrottleBucket_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "LoginThrottleBucket_scope_keyHash_key"
ON "LoginThrottleBucket"("scope", "keyHash");

-- CreateIndex
CREATE INDEX "LoginThrottleBucket_expiresAt_idx"
ON "LoginThrottleBucket"("expiresAt");
