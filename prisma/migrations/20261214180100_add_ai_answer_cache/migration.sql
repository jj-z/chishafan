-- CreateTable
CREATE TABLE "ai_answer_cache" (
    "id" TEXT NOT NULL,
    "cacheKey" TEXT NOT NULL,
    "day" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "dishIds" TEXT NOT NULL,
    "mealLabel" TEXT,
    "grounded" BOOLEAN NOT NULL DEFAULT false,
    "knowledgeMiss" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_answer_cache_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ai_answer_cache_cacheKey_day_key" ON "ai_answer_cache"("cacheKey", "day");

-- CreateIndex
CREATE INDEX "ai_answer_cache_day_idx" ON "ai_answer_cache"("day");
