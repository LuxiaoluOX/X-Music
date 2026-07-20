import { createCookieSessionStorage } from "react-router";
import { db } from "./db.server";

type SessionData = {
  userId: string;
};

const configuredSecret = process.env.SESSION_SECRET;

if (process.env.NODE_ENV === "production" && !configuredSecret) {
  throw new Error("SESSION_SECRET must be set in production.");
}

const { getSession, commitSession, destroySession } =
  createCookieSessionStorage<SessionData>({
    cookie: {
      name: "__x_music_session",
      httpOnly: true,
      maxAge: 60 * 60 * 24 * 30,
      path: "/",
      sameSite: "lax",
      secrets: [configuredSecret ?? "x-music-local-development-only"],
      secure: process.env.NODE_ENV === "production",
    },
  });

export async function getCurrentUserSession(request: Request) {
  const sessionUser = await getSessionUser(request);

  if (sessionUser?.status === "ACTIVE") {
    return { user: sessionUser, headers: undefined };
  }

  const guestUser = await db.user.create({
    data: {
      displayName: "Guest Listener",
    },
  });

  const session = await getSession(request.headers.get("Cookie"));
  session.set("userId", guestUser.id);

  return {
    user: guestUser,
    headers: {
      "Set-Cookie": await commitSession(session),
    },
  };
}

export async function getSessionUser(request: Request) {
  const session = await getSession(request.headers.get("Cookie"));
  const userId = session.get("userId");
  return userId ? db.user.findUnique({ where: { id: userId } }) : null;
}

export async function createUserSession(request: Request, userId: string) {
  const session = await getSession(request.headers.get("Cookie"));
  session.set("userId", userId);
  return commitSession(session);
}

export async function destroyUserSession(request: Request) {
  const session = await getSession(request.headers.get("Cookie"));
  return destroySession(session);
}
