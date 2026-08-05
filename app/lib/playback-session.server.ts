import { Prisma, type PrismaClient } from "@prisma/client";

import { db } from "./db.server";
import {
  parsePlaybackSessionInput,
  PlaybackSessionValidationError,
  type PlaybackSessionInput,
} from "./playback-session";

export type PlaybackSessionSnapshot = {
  currentTrackId: string | null;
  progressMs: number;
  completed: boolean;
  queueTrackIds: string[];
  version: number;
  updatedAt: Date;
};

type PlaybackClearTestHook = () => Promise<void> | void;

let playbackClearTestHook: PlaybackClearTestHook | undefined;

export class PlaybackSessionConflictError extends Error {
  constructor(public readonly latest: PlaybackSessionSnapshot | null) {
    super("Playback session version is stale.");
  }
}

export function setPlaybackClearTestHook(hook: PlaybackClearTestHook | undefined) {
  if (process.env.NODE_ENV !== "test") {
    throw new Error("Playback clear test hooks are only available in the test environment.");
  }
  playbackClearTestHook = hook;
}

export async function getPlaybackSession(
  userId: string,
  client: PrismaClient = db,
): Promise<PlaybackSessionSnapshot | null> {
  const stored = await client.playbackSession.findUnique({ where: { userId } });
  if (!stored) return null;

  const queueTrackIds = readStoredQueue(stored.queueTrackIds);
  const candidateIds = [...new Set([
    ...(stored.currentTrackId ? [stored.currentTrackId] : []),
    ...queueTrackIds,
  ])];
  const playableTracks = candidateIds.length === 0
    ? []
    : await client.track.findMany({
        where: {
          id: { in: candidateIds },
          status: "PUBLISHED",
          publishedAt: { not: null },
        },
        select: { id: true },
      });
  const playableIds = new Set(playableTracks.map((track) => track.id));

  return {
    currentTrackId: stored.currentTrackId && playableIds.has(stored.currentTrackId)
      ? stored.currentTrackId
      : null,
    progressMs: stored.progressMs,
    completed: stored.completed,
    queueTrackIds: queueTrackIds.filter((trackId) => playableIds.has(trackId)),
    version: stored.version,
    updatedAt: stored.updatedAt,
  };
}

export async function savePlaybackSession(
  userId: string,
  inputValue: unknown,
  client: PrismaClient = db,
) {
  const input = parsePlaybackSessionInput(inputValue);
  await validatePlayableTracks(input, client);

  const updated = await client.playbackSession.updateMany({
    where: { userId, version: input.expectedVersion },
    data: {
      currentTrackId: input.currentTrackId,
      progressMs: input.progressMs,
      completed: input.completed,
      queueTrackIds: input.queueTrackIds,
      version: { increment: 1 },
    },
  });

  if (updated.count === 1) {
    return getPlaybackSessionOrThrow(userId, client);
  }

  const existing = await getPlaybackSession(userId, client);
  if (existing || input.expectedVersion !== 0) {
    throw new PlaybackSessionConflictError(existing);
  }

  try {
    await client.playbackSession.create({
      data: {
        userId,
        currentTrackId: input.currentTrackId,
        progressMs: input.progressMs,
        completed: input.completed,
        queueTrackIds: input.queueTrackIds,
      },
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      throw new PlaybackSessionConflictError(await getPlaybackSession(userId, client));
    }
    throw error;
  }

  return getPlaybackSessionOrThrow(userId, client);
}

export async function clearPlaybackData(userId: string, client: PrismaClient = db) {
  return client.$transaction(async (transaction) => {
    const history = await transaction.playHistory.deleteMany({ where: { userId } });
    await playbackClearTestHook?.();
    const session = await transaction.playbackSession.deleteMany({ where: { userId } });
    return { historyCount: history.count, sessionCount: session.count };
  });
}

async function validatePlayableTracks(input: PlaybackSessionInput, client: PrismaClient) {
  const requestedIds = [...new Set([input.currentTrackId, ...input.queueTrackIds])];
  const tracks = await client.track.findMany({
    where: {
      id: { in: requestedIds },
      status: "PUBLISHED",
      publishedAt: { not: null },
    },
    select: { id: true, durationMs: true },
  });
  const tracksById = new Map(tracks.map((track) => [track.id, track]));
  const invalidIds = requestedIds.filter((trackId) => !tracksById.has(trackId));
  if (invalidIds.length > 0) {
    throw new PlaybackSessionValidationError("Playback session contains unavailable tracks.");
  }

  const currentTrack = tracksById.get(input.currentTrackId);
  if (!currentTrack || input.progressMs > currentTrack.durationMs) {
    throw new PlaybackSessionValidationError("progressMs exceeds the current track duration.");
  }
  if (input.completed && input.progressMs !== currentTrack.durationMs) {
    throw new PlaybackSessionValidationError(
      "A completed playback session must be saved at the track duration.",
    );
  }
}

async function getPlaybackSessionOrThrow(userId: string, client: PrismaClient) {
  const session = await getPlaybackSession(userId, client);
  if (!session) throw new Error("Playback session was not persisted.");
  return session;
}

function readStoredQueue(value: Prisma.JsonValue) {
  if (!Array.isArray(value)) return [];
  return value.filter((trackId): trackId is string =>
    typeof trackId === "string" && trackId.trim() !== "");
}
