"use client";

import { useEffect, useRef, useState } from "react";
import { Form, Link, useFetcher } from "react-router";
import { Pause, Play, SkipBack, SkipForward } from "@phosphor-icons/react";
import type { PlayerUser, Track, UserLibrary } from "../lib/music";

type MusicPlayerProps = {
  tracks: Track[];
  user: PlayerUser;
  library: UserLibrary;
};

type PlayerActionData = {
  ok: boolean;
  intent?: string | null;
  error?: string;
};

type RepeatMode = "off" | "all" | "one";
type AudioStatus = "loading" | "ready" | "buffering" | "error";

export function MusicPlayer(props: MusicPlayerProps) {
  if (props.tracks.length === 0) {
    return <EmptyLibraryState />;
  }

  return <Player {...props} />;
}

function Player({ tracks, user, library }: MusicPlayerProps) {
  const [currentTrackIndex, setCurrentTrackIndex] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [audioStatus, setAudioStatus] = useState<AudioStatus>("loading");
  const [audioError, setAudioError] = useState<string | null>(null);
  const [volume, setVolume] = useState(0.8);
  const [isMuted, setIsMuted] = useState(false);
  const [shuffleEnabled, setShuffleEnabled] = useState(false);
  const [repeatMode, setRepeatMode] = useState<RepeatMode>("off");
  const [queueTrackIds, setQueueTrackIds] = useState(() => tracks.map((track) => track.id));
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const createPlaylistFormRef = useRef<HTMLFormElement | null>(null);
  const currentTimeRef = useRef(0);
  const currentTrackIndexRef = useRef(0);
  const isPlayingRef = useRef(false);
  const queueTrackIdsRef = useRef(queueTrackIds);
  const repeatModeRef = useRef<RepeatMode>(repeatMode);
  const controlsRef = useRef({
    togglePlayback: () => {},
    playPrevious: () => {},
    playNext: () => {},
    seekBy: (_seconds: number) => {},
    changeVolume: (_amount: number) => {},
  });
  const favoriteFetcher = useFetcher<PlayerActionData>();
  const historyFetcher = useFetcher<PlayerActionData>();
  const progressFetcher = useFetcher<PlayerActionData>();
  const playlistFetcher = useFetcher<PlayerActionData>();
  const createPlaylistFetcher = useFetcher<PlayerActionData>();

  const currentTrack = tracks[currentTrackIndex];
  const trackIdsKey = tracks.map((track) => track.id).join("|");
  const orderedTracks = queueTrackIds
    .map((trackId) => tracks.find((track) => track.id === trackId))
    .filter((track): track is Track => Boolean(track));
  const progress = duration > 0 ? (currentTime / duration) * 100 : 0;
  const activeLyricIndex = currentTrack.lyrics.findIndex(
    (line) => currentTime * 1000 >= line.startMs && currentTime * 1000 < line.endMs,
  );
  const pendingFavoriteTrackId = favoriteFetcher.formData?.get("trackId");
  const pendingFavorite = favoriteFetcher.formData?.get("favorite") === "true";
  const favoriteTrackIds = typeof pendingFavoriteTrackId === "string"
    ? pendingFavorite
      ? [pendingFavoriteTrackId, ...library.favoriteTrackIds.filter((trackId) => trackId !== pendingFavoriteTrackId)]
      : library.favoriteTrackIds.filter((trackId) => trackId !== pendingFavoriteTrackId)
    : library.favoriteTrackIds;
  const favoriteTracks = favoriteTrackIds
    .map((trackId) => tracks.find((track) => track.id === trackId))
    .filter((track): track is Track => Boolean(track));
  const isFavorite = favoriteTrackIds.includes(currentTrack.id);
  const resumeProgressMs = library.playHistory.find(
    (entry) => entry.trackId === currentTrack.id && !entry.completed,
  )?.progressMs ?? 0;

  currentTimeRef.current = currentTime;
  currentTrackIndexRef.current = currentTrackIndex;
  isPlayingRef.current = isPlaying;
  queueTrackIdsRef.current = queueTrackIds;
  repeatModeRef.current = repeatMode;

  useEffect(() => {
    const audio = new Audio(currentTrack.audioUrl);
    audio.preload = "metadata";
    audioRef.current = audio;
    setCurrentTime(0);
    setDuration(0);
    setAudioStatus("loading");
    setAudioError(null);

    const handleLoadedMetadata = () => {
      setDuration(audio.duration || 0);
      if (resumeProgressMs > 0 && resumeProgressMs < audio.duration * 1000) {
        audio.currentTime = resumeProgressMs / 1000;
        setCurrentTime(audio.currentTime);
      }
      setAudioStatus("ready");
    };

    const handleTimeUpdate = () => {
      setCurrentTime(audio.currentTime);
    };

    const handleEnded = () => {
      if (repeatModeRef.current === "one") {
        audio.currentTime = 0;
        setCurrentTime(0);
        saveProgress(currentTrack.id, 0);
        void audio.play();
        return;
      }

      const nextIndex = getAdjacentTrackIndex(
        tracks,
        queueTrackIdsRef.current,
        currentTrackIndexRef.current,
        1,
        repeatModeRef.current === "all",
      );
      saveProgress(currentTrack.id, audio.duration, true);

      if (nextIndex === null) {
        setIsPlaying(false);
        setCurrentTime(audio.duration || 0);
        return;
      }

      recordPlayStart(tracks[nextIndex].id, 0);
      setCurrentTrackIndex(nextIndex);
      setIsPlaying(true);
    };

    const handleCanPlay = () => setAudioStatus("ready");
    const handleWaiting = () => setAudioStatus("buffering");
    const handlePlaying = () => setAudioStatus("ready");
    const handleError = () => {
      setAudioStatus("error");
      setAudioError("This track could not be loaded. Try another track or check the audio source.");
      setIsPlaying(false);
    };

    audio.addEventListener("loadedmetadata", handleLoadedMetadata);
    audio.addEventListener("timeupdate", handleTimeUpdate);
    audio.addEventListener("ended", handleEnded);
    audio.addEventListener("canplay", handleCanPlay);
    audio.addEventListener("waiting", handleWaiting);
    audio.addEventListener("playing", handlePlaying);
    audio.addEventListener("error", handleError);

    if (isPlayingRef.current) {
      void audio.play().catch(() => {
        setIsPlaying(false);
      });
    }

    return () => {
      audio.pause();
      audio.removeEventListener("loadedmetadata", handleLoadedMetadata);
      audio.removeEventListener("timeupdate", handleTimeUpdate);
      audio.removeEventListener("ended", handleEnded);
      audio.removeEventListener("canplay", handleCanPlay);
      audio.removeEventListener("waiting", handleWaiting);
      audio.removeEventListener("playing", handlePlaying);
      audio.removeEventListener("error", handleError);
    };
  }, [currentTrack.audioUrl, currentTrack.id, currentTrackIndex, tracks.length, user.id]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;

    if (isPlaying) {
      void audio.play().catch(() => {
        setIsPlaying(false);
      });
      return;
    }

    audio.pause();
  }, [isPlaying]);

  useEffect(() => {
    const storedVolume = Number(window.localStorage.getItem("x-music-volume"));
    const storedMuted = window.localStorage.getItem("x-music-muted") === "true";
    if (Number.isFinite(storedVolume) && storedVolume >= 0 && storedVolume <= 1) {
      setVolume(storedVolume);
    }
    setIsMuted(storedMuted);
  }, []);

  useEffect(() => {
    const audio = audioRef.current;
    if (audio) {
      audio.volume = volume;
      audio.muted = isMuted;
    }
    window.localStorage.setItem("x-music-volume", String(volume));
    window.localStorage.setItem("x-music-muted", String(isMuted));
  }, [volume, isMuted, currentTrack.id]);

  useEffect(() => {
    setQueueTrackIds(tracks.map((track) => track.id));
    setShuffleEnabled(false);
  }, [trackIdsKey]);

  useEffect(() => {
    if (!isPlaying) return;

    const intervalId = window.setInterval(() => {
      saveProgress(currentTrack.id, currentTimeRef.current);
    }, 15_000);

    return () => window.clearInterval(intervalId);
  }, [currentTrack.id, isPlaying, user.id]);

  useEffect(() => {
    const handlePortalToggle = () => controlsRef.current.togglePlayback();
    window.addEventListener("xmusic-toggle-playback", handlePortalToggle);
    window.dispatchEvent(new CustomEvent("xmusic-playback-state", { detail: isPlaying }));
    return () => window.removeEventListener("xmusic-toggle-playback", handlePortalToggle);
  }, [isPlaying]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        target?.isContentEditable ||
        target?.tagName === "INPUT" ||
        target?.tagName === "TEXTAREA" ||
        target?.tagName === "SELECT"
      ) {
        return;
      }

      if (event.code === "Space") {
        event.preventDefault();
        controlsRef.current.togglePlayback();
      } else if (event.code === "ArrowLeft") {
        controlsRef.current.seekBy(-5);
      } else if (event.code === "ArrowRight") {
        controlsRef.current.seekBy(5);
      } else if (event.code === "ArrowUp") {
        event.preventDefault();
        controlsRef.current.changeVolume(0.05);
      } else if (event.code === "ArrowDown") {
        event.preventDefault();
        controlsRef.current.changeVolume(-0.05);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  useEffect(() => {
    if (!("mediaSession" in navigator)) return;

    if ("MediaMetadata" in window) {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: currentTrack.title,
        artist: currentTrack.artist,
        album: currentTrack.album,
      });
    }
    setMediaAction("play", () => {
      if (!isPlayingRef.current) controlsRef.current.togglePlayback();
    });
    setMediaAction("pause", () => {
      if (isPlayingRef.current) controlsRef.current.togglePlayback();
    });
    setMediaAction("previoustrack", () => controlsRef.current.playPrevious());
    setMediaAction("nexttrack", () => controlsRef.current.playNext());
    setMediaAction("seekbackward", (details) =>
      controlsRef.current.seekBy(-(details.seekOffset ?? 10)),
    );
    setMediaAction("seekforward", (details) =>
      controlsRef.current.seekBy(details.seekOffset ?? 10),
    );
    setMediaAction("seekto", (details) => {
      if (details.seekTime == null) return;
      seekToTime(details.seekTime);
    });

    return () => {
      for (const action of MEDIA_ACTIONS) {
        setMediaAction(action, null);
      }
    };
  }, [currentTrack.id, duration]);

  useEffect(() => {
    if (!("mediaSession" in navigator) || !duration) return;
    navigator.mediaSession.playbackState = isPlaying ? "playing" : "paused";
    try {
      navigator.mediaSession.setPositionState({
        duration,
        playbackRate: 1,
        position: Math.min(currentTime, duration),
      });
    } catch {
      // Some browsers reject position updates before media is fully ready.
    }
  }, [currentTime, duration, isPlaying]);

  useEffect(() => {
    if (createPlaylistFetcher.data?.ok) {
      createPlaylistFormRef.current?.reset();
    }
  }, [createPlaylistFetcher.data]);

  useEffect(() => {
    const saveWhenHidden = () => {
      if (document.hidden && isPlayingRef.current) {
        saveProgress(currentTrack.id, currentTimeRef.current);
      }
    };

    document.addEventListener("visibilitychange", saveWhenHidden);
    return () => document.removeEventListener("visibilitychange", saveWhenHidden);
  }, [currentTrack.id, user.id]);

  function togglePlayback() {
    if (isPlaying) {
      saveProgress(currentTrack.id, currentTime);
    } else {
      recordPlayStart(currentTrack.id, currentTime);
    }
    setIsPlaying((playing) => !playing);
  }

  function selectTrack(index: number) {
    switchTrack(index);
  }

  function switchTrack(index: number) {
    if (index === currentTrackIndex) {
      if (!isPlaying) {
        recordPlayStart(currentTrack.id, currentTime);
        setIsPlaying(true);
      }
      return;
    }

    if (currentTime > 0) {
      saveProgress(currentTrack.id, currentTime);
    }
    const nextTrack = tracks[index];
    const nextProgressMs = library.playHistory.find(
      (entry) => entry.trackId === nextTrack.id && !entry.completed,
    )?.progressMs ?? 0;
    recordPlayStart(nextTrack.id, nextProgressMs / 1000);
    setCurrentTrackIndex(index);
    setIsPlaying(true);
  }

  function playPrevious() {
    if (currentTime > 3) {
      seekToTime(0);
      return;
    }

    const previousIndex = getAdjacentTrackIndex(
      tracks,
      queueTrackIds,
      currentTrackIndex,
      -1,
      true,
    );
    if (previousIndex !== null) switchTrack(previousIndex);
  }

  function playNext() {
    const nextIndex = getAdjacentTrackIndex(
      tracks,
      queueTrackIds,
      currentTrackIndex,
      1,
      true,
    );
    if (nextIndex !== null) switchTrack(nextIndex);
  }

  function seekTo(nextPercent: number) {
    const audio = audioRef.current;
    if (!audio || !duration) return;

    const nextTime = (nextPercent / 100) * duration;
    audio.currentTime = nextTime;
    setCurrentTime(nextTime);
  }

  function seekToTime(nextTime: number) {
    const audio = audioRef.current;
    if (!audio || !duration) return;
    const safeTime = Math.min(Math.max(nextTime, 0), duration);
    audio.currentTime = safeTime;
    setCurrentTime(safeTime);
  }

  function seekBy(seconds: number) {
    seekToTime(currentTimeRef.current + seconds);
  }

  function changeVolume(amount: number) {
    setVolume((currentVolume) => clamp(currentVolume + amount, 0, 1));
    if (amount > 0) setIsMuted(false);
  }

  function setVolumeLevel(nextVolume: number) {
    const safeVolume = clamp(nextVolume, 0, 1);
    setVolume(safeVolume);
    setIsMuted(safeVolume === 0);
  }

  function toggleMute() {
    setIsMuted((muted) => !muted);
  }

  function toggleShuffle() {
    setShuffleEnabled((enabled) => {
      if (enabled) {
        setQueueTrackIds(tracks.map((track) => track.id));
        return false;
      }

      const remainingTrackIds = tracks
        .filter((track) => track.id !== currentTrack.id)
        .map((track) => track.id);
      setQueueTrackIds([currentTrack.id, ...shuffle(remainingTrackIds)]);
      return true;
    });
  }

  function cycleRepeatMode() {
    setRepeatMode((mode) => (mode === "off" ? "all" : mode === "all" ? "one" : "off"));
  }

  function recordPlayStart(trackId: string, progressSeconds: number) {
    historyFetcher.submit(
      {
        intent: "record-play",
        trackId,
        progressMs: String(Math.round(progressSeconds * 1000)),
      },
      { method: "post" },
    );
  }

  function saveProgress(trackId: string, progressSeconds: number, completed = false) {
    progressFetcher.submit(
      {
        intent: "save-progress",
        trackId,
        progressMs: String(Math.round(progressSeconds * 1000)),
        completed: String(completed),
      },
      { method: "post" },
    );
  }

  function toggleFavorite() {
    favoriteFetcher.submit(
      {
        intent: "favorite",
        trackId: currentTrack.id,
        favorite: String(!isFavorite),
      },
      { method: "post" },
    );
  }

  controlsRef.current = {
    togglePlayback,
    playPrevious,
    playNext,
    seekBy,
    changeVolume,
  };

  return (
    <div className="relative overflow-hidden rounded-3xl border border-white/[0.08] bg-[#0d131e] text-white">
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_20%_0,rgba(141,119,232,0.08),transparent_34%),radial-gradient(circle_at_90%_90%,rgba(83,214,197,0.05),transparent_30%)]" />
      <div className="relative mx-auto flex w-full flex-col gap-5 p-4 lg:flex-row lg:p-5">
        <section className="flex flex-1 flex-col justify-between gap-6 rounded-2xl border border-white/[0.075] bg-white/[0.025] p-5 lg:self-start">
          <div className="space-y-6">
            <div className="flex items-center justify-between text-sm text-white/60">
              <div className="flex items-center gap-3">
                  <span className="text-xs font-semibold">{user.displayName}</span>
                {user.isGuest ? (
                  <Link
                    className="rounded-full border border-white/12 px-3 py-1.5 text-xs text-white/65 transition hover:bg-white/8 hover:text-white"
                    to="/login"
                  >
                    登录 Sign in
                  </Link>
                ) : (
                  <Form action="/logout" method="post">
                    <button
                      className="rounded-full border border-white/12 px-3 py-1.5 text-xs text-white/65 transition hover:bg-white/8 hover:text-white"
                      type="submit"
                    >
                      退出 Sign out
                    </button>
                  </Form>
                )}
              </div>
              <span className="text-xs">{getAudioStatusLabel(audioStatus)}</span>
            </div>

            <div className="relative aspect-square w-full overflow-hidden rounded-2xl shadow-[0_30px_90px_rgba(0,0,0,0.35)]">
              <img alt={`${currentTrack.title} album cover`} className="absolute inset-0 h-full w-full object-cover" src={getTrackCover(currentTrack)} />
              <div className="absolute inset-0 bg-[linear-gradient(180deg,rgba(0,0,0,.05),rgba(0,0,0,.8))]" />
              <div className="relative flex h-full flex-col justify-between p-5">
                <span className="text-xs uppercase tracking-[0.35em] text-white/60">
                  {currentTrack.album}
                </span>
                <div className="space-y-3">
                  <div>
                    <h1 className="text-3xl font-semibold tracking-tight">{currentTrack.title}</h1>
                    <p className="text-base text-white/72">{currentTrack.artist}</p>
                  </div>
                </div>
              </div>
            </div>

            <div className="space-y-3">
              <input
                aria-label="Playback progress"
                className="player-range"
                max={100}
                min={0}
                step={0.1}
                type="range"
                value={progress}
                onChange={(event) => seekTo(Number(event.target.value))}
              />
              <div className="flex items-center justify-between text-sm text-white/60">
                <span>{formatTime(currentTime)}</span>
                <span>{duration ? formatTime(duration) : currentTrack.durationLabel}</span>
              </div>
              {audioError ? (
                <p className="rounded-2xl border border-[#ff8868]/25 bg-[#ff8868]/10 px-4 py-3 text-sm text-[#ffc4b5]">
                  {audioError}
                </p>
              ) : null}
            </div>
          </div>

          <div className="space-y-6">
            <div className="flex items-center justify-center gap-4">
              <PlayerButton label="Previous" onClick={playPrevious}>
                <SkipBackIcon />
              </PlayerButton>
              <button
                aria-label={isPlaying ? "Pause" : "Play"}
                className="flex h-18 w-18 items-center justify-center rounded-full bg-white text-[#07111f] transition hover:scale-[1.03]"
                disabled={audioStatus === "error"}
                onClick={togglePlayback}
              >
                {isPlaying ? <PauseIcon /> : <PlayIcon />}
              </button>
              <PlayerButton label="Next" onClick={playNext}>
                <SkipForwardIcon />
              </PlayerButton>
            </div>

            <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
              <button
                aria-pressed={shuffleEnabled}
                className={getModeButtonClass(shuffleEnabled)}
                onClick={toggleShuffle}
                type="button"
              >
                {shuffleEnabled ? "Shuffle on" : "Shuffle"}
              </button>
              <button
                aria-label={`Repeat mode: ${repeatMode}`}
                className={getModeButtonClass(repeatMode !== "off")}
                onClick={cycleRepeatMode}
                type="button"
              >
                {repeatMode === "off"
                  ? "Repeat"
                  : repeatMode === "all"
                    ? "Repeat all"
                    : "Repeat one"}
              </button>
              <div className="col-span-2 flex items-center gap-3 rounded-2xl border border-white/8 bg-black/15 px-3 py-2 sm:col-span-1">
                <button
                  aria-label={isMuted ? "Unmute" : "Mute"}
                  className="min-w-12 text-xs text-white/65 transition hover:text-white"
                  onClick={toggleMute}
                  type="button"
                >
                  {isMuted ? "Muted" : "Volume"}
                </button>
                <input
                  aria-label="Volume"
                  className="volume-range"
                  max={100}
                  min={0}
                  onChange={(event) => setVolumeLevel(Number(event.target.value) / 100)}
                  type="range"
                  value={Math.round(volume * 100)}
                />
              </div>
            </div>

            <p className="text-center text-[10px] text-white/32">
              空格播放 · 左右快进 · 上下调节音量
            </p>

            <div className="grid grid-cols-3 gap-3 text-sm text-white/70">
                <StatCard label="队列 Queue" value={`${tracks.length} tracks`} />
                <StatCard label="歌词 Lyrics" value="Synced" />
                <StatCard label="历史 History" value={`${library.playHistory.length} recent`} />
            </div>
          </div>
        </section>

        <section className="flex flex-[1.2] flex-col gap-4">
          <div className="rounded-2xl border border-white/[0.075] bg-white/[0.025] p-5">
            <div className="mb-5 flex items-center justify-between">
              <div>
                <p className="xm-kicker">正在播放 <span>Now playing</span></p>
                <h2 className="mt-2 text-2xl font-semibold">{currentTrack.title}</h2>
              </div>
              <div className="flex items-center gap-2">
                <button
                  aria-pressed={isFavorite}
                  className={`rounded-full border px-4 py-2 text-sm transition ${
                    isFavorite
                      ? "border-[#ff8868]/45 bg-[#ff8868]/15 text-[#ffc4b5]"
                      : "border-white/12 text-white/65 hover:bg-white/8"
                  }`}
                  disabled={favoriteFetcher.state !== "idle"}
                  onClick={toggleFavorite}
                >
                  {isFavorite ? "已收藏 Favorited" : "收藏 Favorite"}
                </button>
                <div className="rounded-full border border-white/12 px-4 py-2 text-sm text-white/65">
                  {user.isGuest ? "访客 Guest" : "账户 Account"}
                </div>
              </div>
            </div>

            {favoriteFetcher.data?.error ? (
              <p className="mb-4 rounded-xl border border-[#ff8868]/25 bg-[#ff8868]/10 px-4 py-3 text-sm text-[#ffad98]" role="alert">
                {favoriteFetcher.data.error}
              </p>
            ) : null}

            <div className="space-y-3">
              {currentTrack.lyrics.map((line, index) => {
                const isActive = index === activeLyricIndex;
                const isPassed = activeLyricIndex > -1 && index < activeLyricIndex;

                return (
                  <button
                    key={line.id}
                    className={`w-full rounded-2xl border px-4 py-4 text-left transition ${
                      isActive
                        ? "border-white/30 bg-white/14 text-white shadow-[0_0_40px_rgba(255,255,255,0.08)]"
                        : isPassed
                          ? "border-white/6 bg-white/4 text-white/45"
                          : "border-white/8 bg-transparent text-white/72 hover:bg-white/6"
                    }`}
                    onClick={() => seekTo((line.startMs / 1000 / Math.max(duration, 1)) * 100)}
                  >
                    <div className="flex items-center justify-between gap-4">
                      <span className="text-base">{line.text}</span>
                      <span className="text-xs text-white/45">{formatMs(line.startMs)}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="scroll-mt-5 rounded-2xl border border-white/[0.075] bg-white/[0.025] p-5" id="favorites">
            <div className="mb-4 flex items-start justify-between gap-4">
              <div>
                <p className="xm-kicker">你的音乐库 <span>Your library</span></p>
                <h3 className="mt-2 text-lg font-semibold">收藏夹 Favorites</h3>
              </div>
              <span className="rounded-full border border-white/12 px-3 py-1.5 text-xs text-white/55">
                {favoriteTracks.length} tracks
              </span>
            </div>

            {favoriteTracks.length === 0 ? (
              <p className="rounded-2xl border border-dashed border-white/10 px-4 py-6 text-center text-sm text-white/45">
                还没有收藏歌曲。选择一首已发布歌曲并点击收藏。
              </p>
            ) : (
              <div className="space-y-3">
                {favoriteTracks.map((track) => {
                  const trackIndex = tracks.findIndex((candidate) => candidate.id === track.id);
                  return (
                    <button
                      className="flex w-full items-center justify-between rounded-2xl border border-white/8 px-4 py-4 text-left transition hover:bg-white/6"
                      key={track.id}
                      onClick={() => selectTrack(trackIndex)}
                      type="button"
                    >
                      <div className="flex min-w-0 items-center gap-4">
                        <img alt="" className="h-11 w-11 shrink-0 rounded-xl object-cover" src={getTrackCover(track)} />
                        <div className="min-w-0">
                          <p className="truncate font-medium text-white">{track.title}</p>
                          <p className="truncate text-sm text-white/55">{track.artist}</p>
                        </div>
                      </div>
                      <span className="ml-4 shrink-0 text-sm text-white/50">{track.durationLabel}</span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          <div className="rounded-2xl border border-white/[0.075] bg-white/[0.025] p-5">
            <div className="mb-4 flex items-center justify-between">
              <h3 className="text-lg font-semibold">接下来 Up next</h3>
              <span className="text-sm text-white/45">
                {shuffleEnabled ? "Shuffled queue" : `${repeatMode === "off" ? "Play once" : `Repeat ${repeatMode}`}`}
              </span>
            </div>

            <div className="space-y-3">
              {orderedTracks.map((track) => {
                const trackIndex = tracks.findIndex((candidate) => candidate.id === track.id);
                const isCurrent = track.id === currentTrack.id;

                return (
                  <button
                    key={track.id}
                    className={`flex w-full items-center justify-between rounded-2xl border px-4 py-4 text-left transition ${
                      isCurrent
                        ? "border-white/18 bg-white/12"
                        : "border-white/8 bg-transparent hover:bg-white/6"
                    }`}
                    onClick={() => selectTrack(trackIndex)}
                  >
                    <div className="flex items-center gap-4">
                      <img alt="" className="h-11 w-11 rounded-xl object-cover" src={getTrackCover(track)} />
                      <div>
                        <p className="font-medium text-white">{track.title}</p>
                        <p className="text-sm text-white/55">{track.artist}</p>
                      </div>
                    </div>
                    <span className="text-sm text-white/50">{track.durationLabel}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="rounded-2xl border border-white/[0.075] bg-white/[0.025] p-5">
            <div className="mb-5 flex items-start justify-between gap-4">
              <div>
                <p className="xm-kicker">你的音乐库 <span>Your library</span></p>
                <h3 className="mt-2 text-lg font-semibold">歌单 Playlists</h3>
              </div>
              <span className="rounded-full border border-white/12 px-3 py-1.5 text-xs text-white/55">
                {library.playlists.length} total
              </span>
            </div>

            <createPlaylistFetcher.Form
              className="flex gap-3"
              method="post"
              ref={createPlaylistFormRef}
            >
              <input name="intent" type="hidden" value="create-playlist" />
              <input
                aria-label="New playlist name"
                className="min-w-0 flex-1 rounded-2xl border border-white/10 bg-black/20 px-4 py-3 text-sm text-white outline-none placeholder:text-white/35 focus:border-white/30"
                maxLength={60}
                name="name"
                placeholder="New playlist name"
                required
              />
              <button
                className="rounded-2xl bg-white px-5 py-3 text-sm font-medium text-[#07111f] transition hover:bg-white/90 disabled:opacity-55"
                disabled={createPlaylistFetcher.state !== "idle"}
                type="submit"
              >
                {createPlaylistFetcher.state === "idle" ? "Create" : "Creating"}
              </button>
            </createPlaylistFetcher.Form>

            {createPlaylistFetcher.data?.error ? (
              <p className="mt-3 text-sm text-[#ffad98]">{createPlaylistFetcher.data.error}</p>
            ) : null}

            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              {library.playlists.map((playlist) => {
                const containsTrack = playlist.trackIds.includes(currentTrack.id);
                const isPending =
                  playlistFetcher.state !== "idle" &&
                  playlistFetcher.formData?.get("playlistId") === playlist.id;

                return (
                  <playlistFetcher.Form
                    className="flex items-center justify-between gap-3 rounded-2xl border border-white/8 bg-black/12 px-4 py-4"
                    key={playlist.id}
                    method="post"
                  >
                    <input name="intent" type="hidden" value="add-to-playlist" />
                    <input name="playlistId" type="hidden" value={playlist.id} />
                    <input name="trackId" type="hidden" value={currentTrack.id} />
                    <div className="min-w-0">
                      <p className="truncate font-medium text-white">{playlist.name}</p>
                      <p className="mt-1 text-xs text-white/45">{playlist.trackIds.length} tracks</p>
                    </div>
                    <button
                      className="shrink-0 rounded-full border border-white/12 px-3 py-2 text-xs text-white/65 transition hover:bg-white/8 disabled:cursor-default disabled:opacity-50"
                      disabled={containsTrack || isPending}
                      type="submit"
                    >
                      {containsTrack ? "Added" : isPending ? "Adding" : "Add current"}
                    </button>
                  </playlistFetcher.Form>
                );
              })}
            </div>

            {library.playlists.length === 0 ? (
              <p className="mt-4 rounded-2xl border border-dashed border-white/10 px-4 py-5 text-sm text-white/45">
                Create your first playlist, then add the current track without leaving the player.
              </p>
            ) : null}
            {playlistFetcher.data?.error ? (
              <p className="mt-3 text-sm text-[#ffad98]">{playlistFetcher.data.error}</p>
            ) : null}
          </div>
        </section>
      </div>
    </div>
  );
}

function EmptyLibraryState() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-[#07111f] px-6 text-white">
      <div className="max-w-2xl rounded-[32px] border border-white/10 bg-white/6 p-8 backdrop-blur-xl">
        <p className="text-sm uppercase tracking-[0.3em] text-white/45">Library empty</p>
        <h1 className="mt-3 text-3xl font-semibold tracking-tight">PostgreSQL is connected, but there are no tracks yet.</h1>
        <p className="mt-4 text-base leading-7 text-white/68">
          Run the Prisma migration and seed flow to populate the first demo songs, then refresh this page.
        </p>
        <pre className="mt-6 overflow-x-auto rounded-2xl border border-white/10 bg-black/30 p-4 text-sm text-white/78">
          <code>cp .env.example .env{"\n"}docker compose up -d{"\n"}npx prisma migrate deploy{"\n"}npm run db:seed</code>
        </pre>
      </div>
    </main>
  );
}

function PlayerButton({
  children,
  label,
  onClick,
}: {
  children: React.ReactNode;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      aria-label={label}
      className="flex h-14 w-14 items-center justify-center rounded-full border border-white/12 bg-white/8 text-white transition hover:bg-white/14"
      onClick={onClick}
    >
      {children}
    </button>
  );
}

function StatCard({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl border border-white/8 bg-black/15 px-4 py-4">
      <p className="text-xs uppercase tracking-[0.24em] text-white/40">{label}</p>
      <p className="mt-2 text-base font-medium text-white">{value}</p>
    </div>
  );
}

function formatTime(value: number) {
  if (!Number.isFinite(value)) return "0:00";

  const totalSeconds = Math.floor(value);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;

  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

function formatMs(value: number) {
  return formatTime(value / 1000);
}

const MEDIA_ACTIONS = [
  "play",
  "pause",
  "previoustrack",
  "nexttrack",
  "seekbackward",
  "seekforward",
  "seekto",
] as const;

function setMediaAction(
  action: MediaSessionAction,
  handler: ((details: MediaSessionActionDetails) => void) | null,
) {
  try {
    navigator.mediaSession.setActionHandler(action, handler);
  } catch {
    // Browsers may expose Media Session while omitting individual actions.
  }
}

function getAdjacentTrackIndex(
  tracks: Track[],
  queueTrackIds: string[],
  currentTrackIndex: number,
  direction: -1 | 1,
  wrap: boolean,
) {
  const currentTrackId = tracks[currentTrackIndex]?.id;
  const queuePosition = queueTrackIds.indexOf(currentTrackId);
  if (queuePosition === -1) return null;

  let nextPosition = queuePosition + direction;
  if (nextPosition < 0 || nextPosition >= queueTrackIds.length) {
    if (!wrap) return null;
    nextPosition = direction === 1 ? 0 : queueTrackIds.length - 1;
  }

  const nextTrackId = queueTrackIds[nextPosition];
  const nextTrackIndex = tracks.findIndex((track) => track.id === nextTrackId);
  return nextTrackIndex === -1 ? null : nextTrackIndex;
}

function shuffle<T>(values: T[]) {
  const shuffled = [...values];
  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const randomIndex = Math.floor(Math.random() * (index + 1));
    [shuffled[index], shuffled[randomIndex]] = [shuffled[randomIndex], shuffled[index]];
  }
  return shuffled;
}

function clamp(value: number, minimum: number, maximum: number) {
  return Math.min(Math.max(value, minimum), maximum);
}

function getAudioStatusLabel(status: AudioStatus) {
  if (status === "buffering") return "Buffering";
  if (status === "error") return "Audio unavailable";
  if (status === "ready") return "Ready";
  return "Loading audio";
}

function getModeButtonClass(active: boolean) {
  return `rounded-2xl border px-4 py-3 transition ${
    active
      ? "border-white/24 bg-white/14 text-white"
      : "border-white/8 bg-black/15 text-white/55 hover:bg-white/8 hover:text-white"
  }`;
}

function PlayIcon() {
  return <Play aria-hidden="true" className="translate-x-0.5" size={27} weight="fill" />;
}

function PauseIcon() {
  return <Pause aria-hidden="true" size={27} weight="fill" />;
}

function SkipBackIcon() {
  return <SkipBack aria-hidden="true" size={20} weight="fill" />;
}

function SkipForwardIcon() {
  return <SkipForward aria-hidden="true" size={20} weight="fill" />;
}

function getTrackCover(track: Track) {
  return track.title === "Night Drive" ? "/images/music/night-drive.png" : "/images/music/pulse.png";
}
