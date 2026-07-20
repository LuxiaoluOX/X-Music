import { db } from "./db.server";
import type { Track } from "./music";

export async function getTracks(): Promise<Track[]> {
  const tracks = await db.track.findMany({
    where: { status: "PUBLISHED", publishedAt: { not: null } },
    include: {
      artist: true,
      lyrics: {
        orderBy: {
          sortOrder: "asc",
        },
      },
    },
    orderBy: {
      createdAt: "asc",
    },
  });

  return tracks.map((track) => ({
    id: track.id,
    title: track.title,
    artist: track.artist.name,
    album: track.album,
    durationMs: track.durationMs,
    durationLabel: track.durationLabel,
    coverGradient: track.coverGradient,
    audioUrl: track.audioUrl,
    accent: track.accent,
    lyrics: track.lyrics.map((line) => ({
      id: line.id,
      startMs: line.startMs,
      endMs: line.endMs,
      text: line.text,
    })),
  }));
}
