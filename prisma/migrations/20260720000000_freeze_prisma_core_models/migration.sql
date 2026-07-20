CREATE TYPE "TrackStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'UNLISTED');

ALTER TABLE "Track"
ADD COLUMN "durationMs" INTEGER,
ADD COLUMN "coverUrl" TEXT,
ADD COLUMN "status" "TrackStatus" NOT NULL DEFAULT 'DRAFT',
ADD COLUMN "publishedAt" TIMESTAMP(3);

UPDATE "Track"
SET
  "durationMs" = (
    split_part("durationLabel", ':', 1)::INTEGER * 60
    + split_part("durationLabel", ':', 2)::INTEGER
  ) * 1000,
  "status" = 'PUBLISHED',
  "publishedAt" = "createdAt";

ALTER TABLE "Track"
ALTER COLUMN "durationMs" SET NOT NULL;

ALTER TABLE "LyricLine"
ADD COLUMN "spatialData" JSONB;

CREATE TABLE "Session" (
  "id" TEXT NOT NULL,
  "tokenHash" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "revokedAt" TIMESTAMP(3),
  "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Session_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Session_tokenHash_key" ON "Session"("tokenHash");
CREATE INDEX "Session_userId_expiresAt_idx" ON "Session"("userId", "expiresAt");
CREATE INDEX "Session_expiresAt_idx" ON "Session"("expiresAt");
CREATE INDEX "Track_status_createdAt_idx" ON "Track"("status", "createdAt");
CREATE INDEX "Favorite_trackId_idx" ON "Favorite"("trackId");
CREATE INDEX "PlayHistory_trackId_idx" ON "PlayHistory"("trackId");
CREATE INDEX "PlaylistItem_trackId_idx" ON "PlaylistItem"("trackId");
DROP INDEX "PlaylistItem_playlistId_position_idx";

WITH ranked_items AS (
  SELECT
    "id",
    row_number() OVER (
      PARTITION BY "playlistId"
      ORDER BY "position", "addedAt", "id"
    ) - 1 AS "normalizedPosition"
  FROM "PlaylistItem"
)
UPDATE "PlaylistItem" AS item
SET "position" = ranked_items."normalizedPosition"
FROM ranked_items
WHERE item."id" = ranked_items."id";

CREATE UNIQUE INDEX "PlaylistItem_playlistId_position_key" ON "PlaylistItem"("playlistId", "position");

ALTER TABLE "Session" ADD CONSTRAINT "Session_userId_fkey"
FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Track"
ADD CONSTRAINT "Track_durationMs_check" CHECK ("durationMs" > 0);

ALTER TABLE "LyricLine"
ADD CONSTRAINT "LyricLine_timing_check" CHECK ("startMs" >= 0 AND "endMs" >= "startMs");

ALTER TABLE "PlayHistory"
ADD CONSTRAINT "PlayHistory_progressMs_check" CHECK ("progressMs" >= 0),
ADD CONSTRAINT "PlayHistory_playCount_check" CHECK ("playCount" >= 0);

ALTER TABLE "PlaylistItem"
ADD CONSTRAINT "PlaylistItem_position_check" CHECK ("position" >= 0);
