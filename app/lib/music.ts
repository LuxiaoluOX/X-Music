export type LyricLine = {
  id: string;
  startMs: number;
  endMs: number;
  text: string;
};

export type Track = {
  id: string;
  title: string;
  artist: string;
  album: string;
  durationMs: number;
  durationLabel: string;
  coverGradient: string;
  audioUrl: string;
  accent: string;
  lyrics: LyricLine[];
};

export type PlayerUser = {
  id: string;
  displayName: string;
  isGuest: boolean;
};

export type PlaybackState = {
  trackId: string;
  progressMs: number;
  completed: boolean;
};

export type PlaylistSummary = {
  id: string;
  name: string;
  description: string | null;
  trackIds: string[];
};

export type UserLibrary = {
  favoriteTrackIds: string[];
  playHistory: PlaybackState[];
  playlists: PlaylistSummary[];
};
