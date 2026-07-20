import { db } from "./db.server";

export async function getUserLibrary(userId: string) {
  return db.user.findUniqueOrThrow({
    where: { id: userId },
    select: {
      favorites: {
        select: { trackId: true },
        orderBy: { createdAt: "desc" },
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

  await db.favorite.upsert({
    where: { userId_trackId: { userId, trackId } },
    create: { userId, trackId },
    update: {},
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
) {
  return db.$transaction(async (transaction) => {
    const playlist = await transaction.$queryRaw<Array<{ id: string }>>`
      SELECT "id"
      FROM "Playlist"
      WHERE "id" = ${playlistId} AND "ownerId" = ${ownerId}
      FOR UPDATE
    `;

    if (playlist.length === 0) {
      return null;
    }

    const lastItem = await transaction.playlistItem.findFirst({
      where: { playlistId },
      orderBy: { position: "desc" },
      select: { position: true },
    });

    const item = await transaction.playlistItem.upsert({
      where: { playlistId_trackId: { playlistId, trackId } },
      create: {
        playlistId,
        trackId,
        position: (lastItem?.position ?? -1) + 1,
      },
      update: {},
    });

    await transaction.playlist.update({
      where: { id: playlistId },
      data: { updatedAt: new Date() },
    });

    return item;
  });
}
