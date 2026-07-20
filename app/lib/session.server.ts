import { createCookieSessionStorage } from "react-router";
import { createHash, randomBytes } from "node:crypto";
import { db } from "./db.server";

type SessionData = {
  sessionToken: string;
};

const SESSION_MAX_AGE_SECONDS = 60 * 60 * 24 * 30;

const configuredSecret = process.env.SESSION_SECRET;

if (process.env.NODE_ENV === "production" && !configuredSecret) {
  throw new Error("SESSION_SECRET must be set in production.");
}

const { getSession, commitSession, destroySession } =
  createCookieSessionStorage<SessionData>({
    cookie: {
      name: "__x_music_session",
      httpOnly: true,
      maxAge: SESSION_MAX_AGE_SECONDS,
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

  const sessionToken = await createDatabaseSession(guestUser.id);

  const session = await getSession(request.headers.get("Cookie"));
  session.set("sessionToken", sessionToken);

  return {
    user: guestUser,
    headers: {
      "Set-Cookie": await commitSession(session),
    },
  };
}

export async function getSessionUser(request: Request) {
  const session = await getSession(request.headers.get("Cookie"));
  const sessionToken = session.get("sessionToken");
  if (!sessionToken) return null;

  const databaseSession = await db.session.findFirst({
    where: {
      tokenHash: hashSessionToken(sessionToken),
      revokedAt: null,
      expiresAt: { gt: new Date() },
    },
    include: { user: true },
  });

  return databaseSession?.user ?? null;
}

export async function createUserSession(request: Request, userId: string) {
  const session = await getSession(request.headers.get("Cookie"));
  await revokeDatabaseSession(session.get("sessionToken"));
  session.set("sessionToken", await createDatabaseSession(userId));
  return commitSession(session);
}

export async function destroyUserSession(request: Request) {
  const session = await getSession(request.headers.get("Cookie"));
  await revokeDatabaseSession(session.get("sessionToken"));
  return destroySession(session);
}

async function createDatabaseSession(userId: string) {
  const sessionToken = randomBytes(32).toString("base64url");
  await db.session.create({
    data: {
      tokenHash: hashSessionToken(sessionToken),
      userId,
      expiresAt: new Date(Date.now() + SESSION_MAX_AGE_SECONDS * 1000),
    },
  });
  return sessionToken;
}

async function revokeDatabaseSession(sessionToken: string | undefined) {
  if (!sessionToken) return;
  await db.session.updateMany({
    where: { tokenHash: hashSessionToken(sessionToken), revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

function hashSessionToken(sessionToken: string) {
  return createHash("sha256").update(sessionToken).digest("hex");
}
