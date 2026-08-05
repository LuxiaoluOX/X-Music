-- PlaybackSession is additive and does not change existing PlayHistory rows.
-- Rollback: DROP TABLE "PlaybackSession"; this removes only saved playback scenes.

CREATE TABLE "PlaybackSession" (
    "userId" TEXT NOT NULL,
    "currentTrackId" TEXT,
    "progressMs" INTEGER NOT NULL DEFAULT 0,
    "completed" BOOLEAN NOT NULL DEFAULT false,
    "queueTrackIds" JSONB NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PlaybackSession_pkey" PRIMARY KEY ("userId"),
    CONSTRAINT "PlaybackSession_progressMs_check" CHECK ("progressMs" >= 0),
    CONSTRAINT "PlaybackSession_version_check" CHECK ("version" >= 1),
    CONSTRAINT "PlaybackSession_queueTrackIds_check" CHECK (
        jsonb_typeof("queueTrackIds") = 'array'
        AND jsonb_array_length("queueTrackIds") <= 200
    )
);

CREATE INDEX "PlaybackSession_currentTrackId_idx"
ON "PlaybackSession"("currentTrackId");

ALTER TABLE "PlaybackSession"
ADD CONSTRAINT "PlaybackSession_userId_fkey"
FOREIGN KEY ("userId") REFERENCES "User"("id")
ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "PlaybackSession"
ADD CONSTRAINT "PlaybackSession_currentTrackId_fkey"
FOREIGN KEY ("currentTrackId") REFERENCES "Track"("id")
ON DELETE SET NULL ON UPDATE CASCADE;
