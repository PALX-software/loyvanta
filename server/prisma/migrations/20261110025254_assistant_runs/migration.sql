-- CreateTable
CREATE TABLE "AssistantRun" (
    "id" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "question" TEXT NOT NULL,
    "reply" TEXT,
    "model" TEXT NOT NULL,
    "latencyMs" INTEGER NOT NULL,
    "modelLatencyMs" INTEGER NOT NULL,
    "toolLatencyMs" INTEGER NOT NULL,
    "steps" INTEGER NOT NULL,
    "inputTokens" INTEGER NOT NULL DEFAULT 0,
    "outputTokens" INTEGER NOT NULL DEFAULT 0,
    "cacheReadTokens" INTEGER NOT NULL DEFAULT 0,
    "cacheWriteTokens" INTEGER NOT NULL DEFAULT 0,
    "costUsd" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "toolCalls" JSONB NOT NULL,
    "sources" JSONB NOT NULL,
    "stopReason" TEXT,
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AssistantRun_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AssistantRun_createdAt_idx" ON "AssistantRun"("createdAt");

-- CreateIndex
CREATE INDEX "AssistantRun_role_createdAt_idx" ON "AssistantRun"("role", "createdAt");
