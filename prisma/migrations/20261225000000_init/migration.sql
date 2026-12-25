-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "Role" AS ENUM ('fan', 'admin');

-- CreateEnum
CREATE TYPE "MatchStatus" AS ENUM ('scheduled', 'live', 'completed');

-- CreateEnum
CREATE TYPE "SimulatorStatus" AS ENUM ('running', 'stopped');

-- CreateEnum
CREATE TYPE "PredictionStatus" AS ENUM ('pending', 'settled', 'void');

-- CreateEnum
CREATE TYPE "CommentaryStatus" AS ENUM ('generated', 'fallback');

-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "role" "Role" NOT NULL DEFAULT 'fan',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Match" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "teamA" TEXT NOT NULL,
    "teamB" TEXT NOT NULL,
    "teamAShort" TEXT NOT NULL,
    "teamBShort" TEXT NOT NULL,
    "status" "MatchStatus" NOT NULL DEFAULT 'scheduled',
    "format" TEXT NOT NULL DEFAULT 'T20',
    "venue" TEXT NOT NULL,
    "currentInnings" INTEGER NOT NULL DEFAULT 1,
    "cycle" INTEGER NOT NULL DEFAULT 1,
    "cycleStartSeq" INTEGER NOT NULL DEFAULT 1,
    "lastSeq" INTEGER NOT NULL DEFAULT 0,
    "lastBallAt" TIMESTAMP(3),
    "state" JSONB NOT NULL,
    "seed" INTEGER NOT NULL,
    "simulator" "SimulatorStatus" NOT NULL DEFAULT 'stopped',
    "simulatorOwner" TEXT,
    "simulatorLease" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Match_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Ball" (
    "id" TEXT NOT NULL,
    "matchId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "cycle" INTEGER NOT NULL,
    "innings" INTEGER NOT NULL,
    "overNumber" INTEGER NOT NULL,
    "ballNumber" INTEGER NOT NULL,
    "batter" TEXT NOT NULL,
    "nonStriker" TEXT NOT NULL,
    "bowler" TEXT NOT NULL,
    "batterRuns" INTEGER NOT NULL,
    "extras" INTEGER NOT NULL,
    "totalRuns" INTEGER NOT NULL,
    "extraType" TEXT,
    "isLegal" BOOLEAN NOT NULL,
    "isWicket" BOOLEAN NOT NULL,
    "wicketType" TEXT,
    "dismissedBatter" TEXT,
    "inningsRuns" INTEGER NOT NULL,
    "inningsWickets" INTEGER NOT NULL,
    "inningsLegalBalls" INTEGER NOT NULL,
    "timestamp" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Ball_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Commentary" (
    "id" TEXT NOT NULL,
    "matchId" TEXT NOT NULL,
    "ballSeq" INTEGER NOT NULL,
    "text" TEXT NOT NULL,
    "status" "CommentaryStatus" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Commentary_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InningsState" (
    "id" TEXT NOT NULL,
    "matchId" TEXT NOT NULL,
    "cycle" INTEGER NOT NULL,
    "innings" INTEGER NOT NULL,
    "battingTeam" TEXT NOT NULL,
    "runs" INTEGER NOT NULL,
    "wickets" INTEGER NOT NULL,
    "legalBalls" INTEGER NOT NULL,
    "target" INTEGER,
    "completed" BOOLEAN NOT NULL DEFAULT false,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "InningsState_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OverResult" (
    "id" TEXT NOT NULL,
    "matchId" TEXT NOT NULL,
    "cycle" INTEGER NOT NULL,
    "innings" INTEGER NOT NULL,
    "overNumber" INTEGER NOT NULL,
    "runs" INTEGER NOT NULL,
    "bucket" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OverResult_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Prediction" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "matchId" TEXT NOT NULL,
    "cycle" INTEGER NOT NULL,
    "innings" INTEGER NOT NULL,
    "overNumber" INTEGER NOT NULL,
    "bucket" TEXT NOT NULL,
    "status" "PredictionStatus" NOT NULL DEFAULT 'pending',
    "pointsAwarded" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Prediction_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChatMessage" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "matchId" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "moderationStatus" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChatMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "InningsSummary" (
    "id" TEXT NOT NULL,
    "matchId" TEXT NOT NULL,
    "cycle" INTEGER NOT NULL,
    "innings" INTEGER NOT NULL,
    "overview" TEXT NOT NULL,
    "highlights" JSONB NOT NULL,
    "status" "CommentaryStatus" NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "InningsSummary_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE INDEX "Ball_matchId_cycle_idx" ON "Ball"("matchId", "cycle");

-- CreateIndex
CREATE UNIQUE INDEX "Ball_matchId_seq_key" ON "Ball"("matchId", "seq");

-- CreateIndex
CREATE UNIQUE INDEX "Commentary_matchId_ballSeq_key" ON "Commentary"("matchId", "ballSeq");

-- CreateIndex
CREATE UNIQUE INDEX "InningsState_matchId_cycle_innings_key" ON "InningsState"("matchId", "cycle", "innings");

-- CreateIndex
CREATE UNIQUE INDEX "OverResult_matchId_cycle_innings_overNumber_key" ON "OverResult"("matchId", "cycle", "innings", "overNumber");

-- CreateIndex
CREATE INDEX "Prediction_matchId_cycle_innings_overNumber_status_idx" ON "Prediction"("matchId", "cycle", "innings", "overNumber", "status");

-- CreateIndex
CREATE UNIQUE INDEX "Prediction_userId_matchId_cycle_innings_overNumber_key" ON "Prediction"("userId", "matchId", "cycle", "innings", "overNumber");

-- CreateIndex
CREATE INDEX "ChatMessage_matchId_createdAt_idx" ON "ChatMessage"("matchId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "InningsSummary_matchId_cycle_innings_key" ON "InningsSummary"("matchId", "cycle", "innings");

-- AddForeignKey
ALTER TABLE "Ball" ADD CONSTRAINT "Ball_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "Match"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Commentary" ADD CONSTRAINT "Commentary_matchId_ballSeq_fkey" FOREIGN KEY ("matchId", "ballSeq") REFERENCES "Ball"("matchId", "seq") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InningsState" ADD CONSTRAINT "InningsState_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "Match"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "OverResult" ADD CONSTRAINT "OverResult_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "Match"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Prediction" ADD CONSTRAINT "Prediction_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Prediction" ADD CONSTRAINT "Prediction_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "Match"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatMessage" ADD CONSTRAINT "ChatMessage_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChatMessage" ADD CONSTRAINT "ChatMessage_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "Match"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "InningsSummary" ADD CONSTRAINT "InningsSummary_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "Match"("id") ON DELETE CASCADE ON UPDATE CASCADE;

