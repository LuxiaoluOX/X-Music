import type { Route } from "./+types/home";
import { data } from "react-router";
import { MusicPlayer } from "../components/music-player";
import { ProductPortal } from "../components/product-portal";
import {
  addTrackToPlaylist,
  createPlaylist,
  FavoriteMutationError,
  getUserLibrary,
  recordPlay,
  savePlaybackProgress,
  setFavorite,
} from "../lib/library.server";
import { getCurrentUserSession } from "../lib/session.server";
import { getTracks } from "../lib/tracks.server";
import { requireSameOrigin } from "../lib/authorization.server";

export function meta({}: Route.MetaArgs) {
  return [
    { title: "X Music Player" },
    {
      name: "description",
      content: "A foundation music player with queue control and synced lyrics.",
    },
  ];
}

export async function loader({ request }: Route.LoaderArgs) {
  const { user, headers } = await getCurrentUserSession(request);
  const [tracks, library] = await Promise.all([getTracks(), getUserLibrary(user.id)]);

  return data(
    {
      tracks,
      user: {
        id: user.id,
        displayName: user.displayName,
        isGuest: !user.passwordHash,
      },
      library: {
        favoriteTrackIds: library.favorites.map((favorite) => favorite.trackId),
        playHistory: library.playHistory,
        playlists: library.playlists.map((playlist) => ({
          id: playlist.id,
          name: playlist.name,
          description: playlist.description,
          trackIds: playlist.items.map((item) => item.trackId),
        })),
      },
    },
    { headers },
  );
}

export async function action({ request }: Route.ActionArgs) {
  requireSameOrigin(request);
  const { user, headers } = await getCurrentUserSession(request);
  const formData = await request.formData();
  const intent = formData.get("intent");

  try {
    switch (intent) {
      case "favorite": {
        const trackId = readRequiredString(formData, "trackId");
        const favorite = formData.get("favorite") === "true";
        await setFavorite(user.id, trackId, favorite);
        return data({ ok: true, intent }, { headers });
      }
      case "record-play": {
        const trackId = readRequiredString(formData, "trackId");
        const progressMs = readProgress(formData);
        await recordPlay(user.id, trackId, progressMs);
        return data({ ok: true, intent }, { headers });
      }
      case "save-progress": {
        const trackId = readRequiredString(formData, "trackId");
        const progressMs = readProgress(formData);
        const completed = formData.get("completed") === "true";
        await savePlaybackProgress(user.id, trackId, progressMs, completed);
        return data({ ok: true, intent }, { headers });
      }
      case "create-playlist": {
        const name = readRequiredString(formData, "name").trim();
        if (name.length > 60) {
          return data({ ok: false, intent, error: "Playlist names can use up to 60 characters." }, { status: 400, headers });
        }
        await createPlaylist(user.id, name);
        return data({ ok: true, intent }, { headers });
      }
      case "add-to-playlist": {
        const playlistId = readRequiredString(formData, "playlistId");
        const trackId = readRequiredString(formData, "trackId");
        const item = await addTrackToPlaylist(user.id, playlistId, trackId);
        if (!item) {
          throw new PlayerActionError("Playlist not found.");
        }
        return data({ ok: true, intent }, { headers });
      }
      default:
        return data({ ok: false, error: "Unknown player action." }, { status: 400, headers });
    }
  } catch (error) {
    if (!(error instanceof PlayerActionError) && !(error instanceof FavoriteMutationError)) {
      console.error("Player action failed", error);
    }
    const message = error instanceof PlayerActionError || error instanceof FavoriteMutationError
      ? error.message
      : "Unable to update your music library.";
    return data({ ok: false, intent: typeof intent === "string" ? intent : null, error: message }, { status: 400, headers });
  }
}

export default function Home({ loaderData }: Route.ComponentProps) {
  return (
    <ProductPortal userName={loaderData.user.displayName}>
      <MusicPlayer
        library={loaderData.library}
        tracks={loaderData.tracks}
        user={loaderData.user}
      />
    </ProductPortal>
  );
}

function readRequiredString(formData: FormData, key: string) {
  const value = formData.get(key);
  if (typeof value !== "string" || value.trim() === "") {
    throw new PlayerActionError(`${key} is required.`);
  }
  return value;
}

function readProgress(formData: FormData) {
  const value = Number(formData.get("progressMs"));
  if (!Number.isFinite(value) || value < 0 || value > 86_400_000) {
    throw new PlayerActionError("Playback progress is invalid.");
  }
  return value;
}

class PlayerActionError extends Error {}
