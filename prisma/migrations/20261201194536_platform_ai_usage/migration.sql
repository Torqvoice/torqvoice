-- CreateTable
CREATE TABLE "platform_ai_usage" (
    "organizationId" TEXT NOT NULL,
    "day" TEXT NOT NULL,
    "requests" INTEGER NOT NULL DEFAULT 0,
    "inputTokens" BIGINT NOT NULL DEFAULT 0,
    "outputTokens" BIGINT NOT NULL DEFAULT 0,
    "costMicros" BIGINT NOT NULL DEFAULT 0,
    "lastUsedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "platform_ai_usage_pkey" PRIMARY KEY ("organizationId","day")
);

-- CreateTable
CREATE TABLE "platform_ai_month" (
    "month" TEXT NOT NULL,
    "costMicros" BIGINT NOT NULL DEFAULT 0,

    CONSTRAINT "platform_ai_month_pkey" PRIMARY KEY ("month")
);
