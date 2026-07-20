# DEV-5 database migration

X-Music has not launched and has no production users. The move from the legacy
cookie payload (`userId`) to database-backed sessions is therefore an
intentional one-time forced sign-in. Permanent dual-read cookie compatibility
is out of scope for DEV-5.

## Release order

1. Back up PostgreSQL and verify that the backup can be read.
2. Run `npx prisma migrate deploy` with the release schema and migration files.
3. Publish the application build that uses database-backed sessions.
4. Run application and database health checks, including sign-in, sign-out,
   published-track loading, and playlist writes.

Do not publish the new application before the migration. Rolling the
application back without also accounting for the cookie format will force
another sign-in.

## Legacy duration preflight

The migration accepts only `M:SS`, where minutes are one or more non-negative
digits, seconds are exactly two digits from `00` through `59`, and the total
duration is between one second (`0:01`) and the maximum PostgreSQL `INTEGER`
value when converted to milliseconds. All three preflight stages run before
any schema or data write. Each stage reports a bounded summary of the invalid
records found by that stage; issues handled by later stages appear only after
the current stage has been repaired.

## Migration failure recovery

If `20260720000000_freeze_prisma_core_models` fails, do not continue deploying
the application or any later migration.

1. Save the complete Prisma CLI output and the corresponding PostgreSQL server
   logs before retrying anything.
2. Run `npx prisma migrate status`.
3. Inspect the migration record without modifying it:

   ```sql
   SELECT
     migration_name,
     started_at,
     finished_at,
     rolled_back_at,
     applied_steps_count,
     logs
   FROM "_prisma_migrations"
   WHERE migration_name = '20260720000000_freeze_prisma_core_models'
   ORDER BY started_at DESC;
   ```

4. Use the read-only diagnostics below to locate the invalid legacy data. The
   Prisma CLI may report only `current transaction is aborted`, hiding the
   original PostgreSQL constraint error. `_prisma_migrations.logs` may also be
   empty, so it must not be the only diagnostic source; correlate the CLI
   output, PostgreSQL logs, and these queries.
5. Confirm that every DEV-5 write inside its explicit `BEGIN`/`COMMIT` block
   has rolled back. The rollback verification queries below must show no DEV-5
   enum, table, columns, indexes, or constraints. Do not run `migrate resolve`
   until the database state has been checked.
6. Repair the invalid data or the pending migration code. Only after confirming
   the failed transaction was fully rolled back, run:

   ```bash
   npx prisma migrate resolve --rolled-back 20260720000000_freeze_prisma_core_models
   npx prisma migrate deploy
   ```

7. Run schema drift, application health, sign-in/sign-out, published-track,
   Session revocation, and playlist write checks.

If any partial DEV-5 database change exists, do not mark the migration as
rolled back. Stop and create a reviewed manual recovery plan for the observed
state first.

### Read-only failure diagnostics

These statements only select the IDs and fields required to identify offending
records. They do not repair or otherwise modify data.

```sql
-- LyricLine_timing_check
SELECT "id", "trackId", "startMs", "endMs"
FROM "LyricLine"
WHERE "startMs" < 0 OR "endMs" < "startMs"
ORDER BY "id";

-- PlayHistory_progressMs_check and PlayHistory_playCount_check
SELECT "id", "userId", "trackId", "progressMs", "playCount"
FROM "PlayHistory"
WHERE "progressMs" < 0 OR "playCount" < 0
ORDER BY "id";

-- PlaylistItem_position_check
SELECT "id", "playlistId", "position"
FROM "PlaylistItem"
WHERE "position" < 0
ORDER BY "playlistId", "id";

-- Duplicate positions that must be normalized before the unique index is built.
WITH duplicate_positions AS (
  SELECT "playlistId", "position"
  FROM "PlaylistItem"
  GROUP BY "playlistId", "position"
  HAVING count(*) > 1
)
SELECT item."id", item."playlistId", item."position"
FROM "PlaylistItem" AS item
JOIN duplicate_positions AS duplicate
  ON duplicate."playlistId" = item."playlistId"
 AND duplicate."position" = item."position"
ORDER BY item."playlistId", item."position", item."id";

-- durationLabel format and minute-length stages. The raw value is truncated in
-- diagnostic output for the same reason it is truncated in migration errors.
SELECT
  "id",
  char_length("durationLabel") AS "durationLabelLength",
  left("durationLabel", 64) AS "durationLabelSummary"
FROM "Track"
WHERE btrim("durationLabel") = ''
   OR "durationLabel" !~ '^[0-9]+:[0-5][0-9]$'
   OR length(split_part("durationLabel", ':', 1)) > 5
ORDER BY "id";

-- Run only after the preceding format/length query returns no rows. MATERIALIZED
-- keeps BIGINT conversion in a later evaluation stage.
WITH safely_formatted AS MATERIALIZED (
  SELECT "id", "durationLabel"
  FROM "Track"
  WHERE "durationLabel" ~ '^[0-9]+:[0-5][0-9]$'
    AND length(split_part("durationLabel", ':', 1)) <= 5
), parsed AS (
  SELECT
    "id",
    "durationLabel",
    split_part("durationLabel", ':', 1)::BIGINT * 60000
      + split_part("durationLabel", ':', 2)::BIGINT * 1000 AS "durationMs"
  FROM safely_formatted
)
SELECT "id", "durationLabel", "durationMs"
FROM parsed
WHERE "durationMs" < 1 OR "durationMs" > 2147483647
ORDER BY "id";
```

The following checks apply only if the rollback verification unexpectedly
shows that the new Track columns exist. Their returning rows indicate a partial
or manually modified database state and require a reviewed recovery plan:

```sql
SELECT "id", "durationMs"
FROM "Track"
WHERE "durationMs" IS NULL OR "durationMs" <= 0
ORDER BY "id";

SELECT "id", "status", "publishedAt"
FROM "Track"
WHERE "status" = 'PUBLISHED' AND "publishedAt" IS NULL
ORDER BY "id";
```

### Read-only rollback verification

After a failed deploy, the first query should report `NULL`/zero for every
DEV-5 object, while `legacyPlaylistPositionIndex` should remain non-NULL. The
following two queries should return no rows.

```sql
SELECT
  to_regtype('"TrackStatus"') AS "trackStatusType",
  to_regclass('"Session"') AS "sessionTable",
  to_regclass('"PlaylistItem_playlistId_position_idx"') AS "legacyPlaylistPositionIndex",
  (
    SELECT count(*)
    FROM information_schema.columns
    WHERE table_name = 'Track'
      AND column_name IN ('durationMs', 'coverUrl', 'status', 'publishedAt')
  ) AS "trackColumnCount",
  (
    SELECT count(*)
    FROM information_schema.columns
    WHERE table_name = 'LyricLine' AND column_name = 'spatialData'
  ) AS "lyricColumnCount";

SELECT indexname
FROM pg_indexes
WHERE schemaname = 'public'
  AND indexname IN (
    'Session_tokenHash_key',
    'Session_userId_expiresAt_idx',
    'Session_expiresAt_idx',
    'Track_status_createdAt_idx',
    'Favorite_trackId_idx',
    'PlayHistory_trackId_idx',
    'PlaylistItem_trackId_idx',
    'PlaylistItem_playlistId_position_key'
  )
ORDER BY indexname;

SELECT conname
FROM pg_constraint
WHERE conname IN (
  'Track_durationMs_check',
  'Track_publishedAt_check',
  'LyricLine_timing_check',
  'PlayHistory_progressMs_check',
  'PlayHistory_playCount_check',
  'PlaylistItem_position_check',
  'Session_userId_fkey'
)
ORDER BY conname;
```

## Operational notes

- Validate the migration against a recent non-production backup before release.
- The migration normalizes playlist positions deterministically by existing
  position, `addedAt`, and item ID before creating the unique position index.
- Measure the `Track` backfill and `PlaylistItem` index build on release-sized
  data; both can hold locks while the migration runs.
- Automatic deletion of expired and revoked Session rows is intentionally a
  follow-up task. The `Session.expiresAt` index supports batched cleanup.
