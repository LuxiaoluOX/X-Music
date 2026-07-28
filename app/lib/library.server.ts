import type { Prisma, PrismaClient } from "@prisma/client";
import { db } from "./db.server";

const POSTGRES_INT_MAX = 2_147_483_647;

type PlaylistLockTestEvent = {
  phase: "before-lock" | "after-lock";
  backendPid: number;
  playlistId: string;
};

type PlaylistLockTestHook = (event: PlaylistLockTestEvent) => Promise<void> | void;

let playlistLockTestHook: PlaylistLockTestHook | undefined;

export class FavoriteMutationError extends Error {}

export function setPlaylistLockTestHook(hook: PlaylistLockTestHook | undefined) {
  if (process.env.NODE_ENV !== "test") {
    throw new Error("Playlist lock test hooks are only available in the test environment.");
  }
  playlistLockTestHook = hook;
}

export async function getUserLibrary(userId: string) {
  return db.user.findUniqueOrThrow({
    where: { id: userId },
    select: {
      favorites: {
        select: { trackId: true },
        where: {
          track: {
            is: {
              status: "PUBLISHED",
              publishedAt: { not: null },
            },
          },
        },
        orderBy: [{ createdAt: "desc" }, { trackId: "asc" }],
      },
      playHistory: {
        select: {
          trackId: true,
          progressMs: true,
          completed: true,
        },
        orderBy: { lastPlayedAt: "desc" },
        take: 50,
      },
      playlists: {
        select: {
          id: true,
          name: true,
          description: true,
          items: {
            select: { trackId: true },
            orderBy: [{ position: "asc" }, { id: "asc" }],
          },
        },
        orderBy: { updatedAt: "desc" },
      },
    },
  });
}

export async function setFavorite(userId: string, trackId: string, favorite: boolean) {
  if (!favorite) {
    await db.favorite.deleteMany({ where: { userId, trackId } });
    return false;
  }

  await db.$transaction(async (transaction) => {
    const publishedTrack = await transaction.track.findFirst({
      where: {
        id: trackId,
        status: "PUBLISHED",
        publishedAt: { not: null },
      },
      select: { id: true },
    });
    if (!publishedTrack) {
      throw new FavoriteMutationError("Only published songs can be favorited.");
    }

    await transaction.favorite.upsert({
      where: { userId_trackId: { userId, trackId } },
      create: { userId, trackId },
      update: {},
    });
  });

  return true;
}

export async function recordPlay(
  userId: string,
  trackId: string,
  progressMs: number,
  completed = false,
) {
  const safeProgressMs = Math.max(0, Math.round(progressMs));

  return db.playHistory.upsert({
    where: { userId_trackId: { userId, trackId } },
    create: {
      userId,
      trackId,
      progressMs: safeProgressMs,
      completed,
    },
    update: {
      progressMs: safeProgressMs,
      completed,
      lastPlayedAt: new Date(),
      playCount: { increment: 1 },
    },
  });
}

export async function savePlaybackProgress(
  userId: string,
  trackId: string,
  progressMs: number,
  completed = false,
) {
  const safeProgressMs = Math.max(0, Math.round(progressMs));

  return db.playHistory.upsert({
    where: { userId_trackId: { userId, trackId } },
    create: {
      userId,
      trackId,
      progressMs: safeProgressMs,
      completed,
    },
    update: {
      progressMs: safeProgressMs,
      completed,
      lastPlayedAt: new Date(),
    },
  });
}

export async function createPlaylist(
  ownerId: string,
  name: string,
  description?: string,
) {
  return db.playlist.create({
    data: {
      ownerId,
      name: name.trim(),
      description: description?.trim() || null,
    },
  });
}

export async function addTrackToPlaylist(
  ownerId: string,
  playlistId: string,
  trackId: string,
  client: PrismaClient = db,
) {
  return client.$transaction(async (transaction) => {
    if (!(await lockOwnedPlaylist(transaction, ownerId, playlistId))) return null;

    const existing = await transaction.playlistItem.findUnique({
      where: { playlistId_trackId: { playlistId, trackId } },
    });
    if (existing) return existing;

    const items = await getPlaylistItems(transaction, playlistId);
    if (!items.every((item, index) => item.position === index)) {
      await assignPlaylistPositions(
        transaction,
        items,
        items.map((item) => item.id),
      );
    }
    if (items.length > POSTGRES_INT_MAX) {
      throw new PlaylistMutationError("The playlist has reached its maximum size.");
    }

    const item = await transaction.playlistItem.create({
      data: { playlistId, trackId, position: items.length },
    });

    await transaction.playlist.update({
      where: { id: playlistId },
      data: { updatedAt: new Date() },
    });

    return item;
  });
}

export async function removeTrackFromPlaylist(
  ownerId: string,
  playlistId: string,
  trackId: string,
  client: PrismaClient = db,
) {
  return client.$transaction(async (transaction) => {
    if (!(await lockOwnedPlaylist(transaction, ownerId, playlistId))) return null;

    const removed = await transaction.playlistItem.deleteMany({
      where: { playlistId, trackId },
    });
    if (removed.count === 0) return false;

    const remainingItems = await getPlaylistItems(transaction, playlistId);
    await assignPlaylistPositions(
      transaction,
      remainingItems,
      remainingItems.map((item) => item.id),
    );
    await touchPlaylist(transaction, playlistId);
    return true;
  });
}

export async function reorderPlaylistItems(
  ownerId: string,
  playlistId: string,
  orderedItemIds: string[],
  client: PrismaClient = db,
) {
  return client.$transaction(async (transaction) => {
    if (!(await lockOwnedPlaylist(transaction, ownerId, playlistId))) return null;

    const items = await getPlaylistItems(transaction, playlistId);
    validatePlaylistOrder(items, orderedItemIds);
    await assignPlaylistPositions(transaction, items, orderedItemIds);
    await touchPlaylist(transaction, playlistId);
    return true;
  });
}

async function lockOwnedPlaylist(
  transaction: Prisma.TransactionClient,
  ownerId: string,
  playlistId: string,
) {
  await notifyPlaylistLockTestHook(transaction, "before-lock", playlistId);
  const rows = await transaction.$queryRaw<Array<{ id: string }>>`
    SELECT "id"
    FROM "Playlist"
    WHERE "id" = ${playlistId} AND "ownerId" = ${ownerId}
    FOR UPDATE
  `;
  await notifyPlaylistLockTestHook(transaction, "after-lock", playlistId);
  return rows.length === 1;
}

async function notifyPlaylistLockTestHook(
  transaction: Prisma.TransactionClient,
  phase: PlaylistLockTestEvent["phase"],
  playlistId: string,
) {
  if (!playlistLockTestHook) return;
  const [connection] = await transaction.$queryRaw<Array<{ backendPid: number }>>`
    SELECT pg_backend_pid()::INTEGER AS "backendPid"
  `;
  await playlistLockTestHook({ phase, backendPid: connection.backendPid, playlistId });
}

function getPlaylistItems(
  transaction: Prisma.TransactionClient,
  playlistId: string,
) {
  return transaction.playlistItem.findMany({
    where: { playlistId },
    orderBy: [{ position: "asc" }, { id: "asc" }],
    select: { id: true, position: true },
  });
}

function validatePlaylistOrder(
  items: Array<{ id: string }>,
  orderedItemIds: string[],
) {
  if (orderedItemIds.length !== items.length) {
    throw new PlaylistMutationError("The new order must include every playlist item.");
  }
  const requestedIds = new Set(orderedItemIds);
  if (requestedIds.size !== orderedItemIds.length) {
    throw new PlaylistMutationError("The new order contains duplicate playlist items.");
  }
  if (items.some((item) => !requestedIds.has(item.id))) {
    throw new PlaylistMutationError("The new order contains unknown playlist items.");
  }
}

async function assignPlaylistPositions(
  transaction: Prisma.TransactionClient,
  items: Array<{ id: string; position: number }>,
  orderedItemIds: string[],
) {
  if (items.length === 0) return;
  if (items.length > POSTGRES_INT_MAX) {
    throw new PlaylistMutationError("The playlist is too large to reorder safely.");
  }

  const reservedPositions = new Set<number>([
    ...items.map((item) => item.position),
    ...orderedItemIds.map((_, index) => index),
  ]);
  const temporaryPositions: number[] = [];
  for (
    let candidate = POSTGRES_INT_MAX;
    temporaryPositions.length < items.length;
    candidate -= 1
  ) {
    if (candidate < 0) {
      throw new PlaylistMutationError("Unable to reserve safe temporary positions.");
    }
    if (!reservedPositions.has(candidate)) {
      temporaryPositions.push(candidate);
      reservedPositions.add(candidate);
    }
  }

  for (const [index, item] of items.entries()) {
    await transaction.playlistItem.update({
      where: { id: item.id },
      data: { position: temporaryPositions[index] },
    });
  }
  for (const [position, itemId] of orderedItemIds.entries()) {
    await transaction.playlistItem.update({
      where: { id: itemId },
      data: { position },
    });
  }
}

function touchPlaylist(
  transaction: Prisma.TransactionClient,
  playlistId: string,
) {
  return transaction.playlist.update({
    where: { id: playlistId },
    data: { updatedAt: new Date() },
  });
}

export class PlaylistMutationError extends Error {}
