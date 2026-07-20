-- This read-only preflight must remain before BEGIN and before every migration write.
DO $duration_format_preflight$
DECLARE
  invalid_count BIGINT;
  invalid_details TEXT;
BEGIN
  SELECT count(*)
  INTO invalid_count
  FROM "Track"
  WHERE btrim("durationLabel") = ''
     OR "durationLabel" !~ '^[0-9]+:[0-5][0-9]$';

  SELECT string_agg(
    format(
      '%s (length=%s, summary=%L%s; %s)',
      "id",
      char_length("durationLabel"),
      left("durationLabel", 64),
      CASE WHEN char_length("durationLabel") > 64 THEN ' [summary truncated]' ELSE ' [summary complete]' END,
      validation_error
    ),
    '; ' ORDER BY "id"
  )
  INTO invalid_details
  FROM (
    SELECT
      "id",
      "durationLabel",
      CASE
        WHEN btrim("durationLabel") = '' THEN 'empty value'
        ELSE 'unsupported format; expected M:SS with seconds from 00 to 59'
      END AS validation_error
    FROM "Track"
    WHERE btrim("durationLabel") = ''
       OR "durationLabel" !~ '^[0-9]+:[0-5][0-9]$'
    ORDER BY "id"
    LIMIT 20
  ) AS validation
  ;

  IF invalid_count > 0 THEN
    RAISE EXCEPTION USING
      MESSAGE = format(
        'Invalid legacy Track.durationLabel values. Supported format: M:SS, with non-negative minutes, exactly two second digits, and a total duration from 0:01 through 2147483.647 seconds. Invalid record count: %s. Showing up to 20 record summaries: %s',
        invalid_count,
        invalid_details
      );
  END IF;
END
$duration_format_preflight$;

-- A value with more than five minute digits can never fit in PostgreSQL INTEGER
-- milliseconds. Reject it lexically before any numeric conversion.
DO $duration_length_preflight$
DECLARE
  invalid_count BIGINT;
  invalid_details TEXT;
BEGIN
  SELECT count(*)
  INTO invalid_count
  FROM "Track"
  WHERE length(split_part("durationLabel", ':', 1)) > 5;

  SELECT string_agg(
    format(
      '%s (length=%s, summary=%L%s; minute component exceeds five digits)',
      "id",
      char_length("durationLabel"),
      left("durationLabel", 64),
      CASE WHEN char_length("durationLabel") > 64 THEN ' [summary truncated]' ELSE ' [summary complete]' END
    ),
    '; ' ORDER BY "id"
  )
  INTO invalid_details
  FROM "Track"
  WHERE "id" IN (
    SELECT "id"
    FROM "Track"
    WHERE length(split_part("durationLabel", ':', 1)) > 5
    ORDER BY "id"
    LIMIT 20
  );

  IF invalid_count > 0 THEN
    RAISE EXCEPTION USING
      MESSAGE = format(
        'Invalid legacy Track.durationLabel values. Supported format: M:SS, with a minute component of at most five digits and a total duration that fits Prisma Int/PostgreSQL INTEGER milliseconds. Invalid record count: %s. Showing up to 20 record summaries: %s',
        invalid_count,
        invalid_details
      );
  END IF;
END
$duration_length_preflight$;

-- The preceding blocks guarantee both components are safe to cast and multiply
-- as BIGINT. Keep conversion in a separate statement so evaluation order cannot
-- bypass the lexical checks.
DO $duration_range_preflight$
DECLARE
  invalid_count BIGINT;
  invalid_details TEXT;
BEGIN
  SELECT count(*)
  INTO invalid_count
  FROM (
    SELECT
      split_part("durationLabel", ':', 1)::BIGINT * 60000
        + split_part("durationLabel", ':', 2)::BIGINT * 1000 AS duration_ms
    FROM "Track"
  ) AS parsed
  WHERE duration_ms < 1 OR duration_ms > 2147483647;

  SELECT string_agg(
    format(
      '%s (length=%s, summary=%L%s; %s)',
      "id",
      char_length("durationLabel"),
      left("durationLabel", 64),
      CASE WHEN char_length("durationLabel") > 64 THEN ' [summary truncated]' ELSE ' [summary complete]' END,
      validation_error
    ),
    '; ' ORDER BY "id"
  )
  INTO invalid_details
  FROM (
    SELECT *
    FROM (
      SELECT
        "id",
        "durationLabel",
        CASE
          WHEN duration_ms < 1 THEN 'duration must be greater than 0:00'
          WHEN duration_ms > 2147483647 THEN 'duration exceeds the Prisma Int/PostgreSQL INTEGER limit'
          ELSE NULL
        END AS validation_error
      FROM (
        SELECT
          "id",
          "durationLabel",
          split_part("durationLabel", ':', 1)::BIGINT * 60000
            + split_part("durationLabel", ':', 2)::BIGINT * 1000 AS duration_ms
        FROM "Track"
      ) AS parsed
    ) AS validation
    WHERE validation_error IS NOT NULL
    ORDER BY "id"
    LIMIT 20
  ) AS limited_validation;

  IF invalid_count > 0 THEN
    RAISE EXCEPTION USING
      MESSAGE = format(
        'Invalid legacy Track.durationLabel values. Supported format: M:SS, with non-negative minutes, exactly two second digits, and a total duration from 0:01 through 2147483.647 seconds. Invalid record count: %s. Showing up to 20 record summaries: %s',
        invalid_count,
        invalid_details
      );
  END IF;
END
$duration_range_preflight$;

BEGIN;

CREATE TYPE "TrackStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'UNLISTED');

ALTER TABLE "Track"
ADD COLUMN "durationMs" INTEGER,
ADD COLUMN "coverUrl" TEXT,
ADD COLUMN "status" "TrackStatus" NOT NULL DEFAULT 'DRAFT',
ADD COLUMN "publishedAt" TIMESTAMP(3);

UPDATE "Track"
SET
  "durationMs" = (
    split_part("durationLabel", ':', 1)::BIGINT * 60000
    + split_part("durationLabel", ':', 2)::BIGINT * 1000
  )::INTEGER,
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
WHERE item."id" = ranked_items."id"
  AND item."position" IS DISTINCT FROM ranked_items."normalizedPosition";

CREATE UNIQUE INDEX "PlaylistItem_playlistId_position_key" ON "PlaylistItem"("playlistId", "position");

ALTER TABLE "Session" ADD CONSTRAINT "Session_userId_fkey"
FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "Track"
ADD CONSTRAINT "Track_durationMs_check" CHECK ("durationMs" > 0),
ADD CONSTRAINT "Track_publishedAt_check" CHECK ("status" <> 'PUBLISHED' OR "publishedAt" IS NOT NULL);

ALTER TABLE "LyricLine"
ADD CONSTRAINT "LyricLine_timing_check" CHECK ("startMs" >= 0 AND "endMs" >= "startMs");

ALTER TABLE "PlayHistory"
ADD CONSTRAINT "PlayHistory_progressMs_check" CHECK ("progressMs" >= 0),
ADD CONSTRAINT "PlayHistory_playCount_check" CHECK ("playCount" >= 0);

ALTER TABLE "PlaylistItem"
ADD CONSTRAINT "PlaylistItem_position_check" CHECK ("position" >= 0);

COMMIT;
