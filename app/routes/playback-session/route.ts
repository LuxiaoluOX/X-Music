import { data } from "react-router";

import type { Route } from "./+types/route";
import { requireAuthenticatedUser, requireSameOrigin } from "~/lib/authorization.server";
import {
  clearPlaybackData,
  getPlaybackSession,
  PlaybackSessionConflictError,
  savePlaybackSession,
} from "~/lib/playback-session.server";
import { PlaybackSessionValidationError } from "~/lib/playback-session";

export async function loader({ request }: Route.LoaderArgs) {
  const user = await requireAuthenticatedUser(request);
  return data({ ok: true, session: await getPlaybackSession(user.id) });
}

export async function action({ request }: Route.ActionArgs) {
  requireSameOrigin(request);
  const user = await requireAuthenticatedUser(request);

  if (request.method === "DELETE") {
    return data({ ok: true, cleared: await clearPlaybackData(user.id) });
  }
  if (request.method !== "PUT") {
    return data(
      { ok: false, error: "Method not allowed." },
      { status: 405, headers: { Allow: "DELETE, GET, PUT" } },
    );
  }

  try {
    const session = await savePlaybackSession(user.id, await request.json());
    return data({ ok: true, session });
  } catch (error) {
    if (error instanceof PlaybackSessionValidationError) {
      return data({ ok: false, error: error.message }, { status: 400 });
    }
    if (error instanceof PlaybackSessionConflictError) {
      return data(
        { ok: false, error: error.message, latest: error.latest },
        { status: 409 },
      );
    }
    if (error instanceof SyntaxError) {
      return data({ ok: false, error: "Request body must be valid JSON." }, { status: 400 });
    }
    throw error;
  }
}
