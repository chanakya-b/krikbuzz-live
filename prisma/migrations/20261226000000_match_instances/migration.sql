-- AlterTable
ALTER TABLE "Match" ADD COLUMN "nextBallAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "MatchInstance" (
    "id" TEXT NOT NULL,
    "matchId" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "status" "MatchStatus" NOT NULL DEFAULT 'live',
    "startSeq" INTEGER NOT NULL,
    "endSeq" INTEGER,
    "result" TEXT,
    "state" JSONB,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "MatchInstance_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "MatchInstance_matchId_number_key" ON "MatchInstance"("matchId", "number");

-- AddForeignKey
ALTER TABLE "MatchInstance" ADD CONSTRAINT "MatchInstance_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "Match"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AlterTable
ALTER TABLE "ChatMessage" ADD COLUMN "cycle" INTEGER NOT NULL DEFAULT 1;

-- Existing messages belong to the match that was being played when they were sent.
UPDATE "ChatMessage" c SET "cycle" = b."cycle"
FROM (
  SELECT m."id", (SELECT x."cycle" FROM "Ball" x WHERE x."matchId" = m."matchId" AND x."timestamp" <= m."createdAt" ORDER BY x."seq" DESC LIMIT 1) AS "cycle"
  FROM "ChatMessage" m
) b WHERE b."id" = c."id" AND b."cycle" IS NOT NULL;

-- DropIndex
DROP INDEX "ChatMessage_matchId_createdAt_idx";

-- CreateIndex
CREATE INDEX "ChatMessage_matchId_cycle_createdAt_idx" ON "ChatMessage"("matchId", "cycle", "createdAt");
