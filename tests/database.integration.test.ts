import "dotenv/config";

import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";
import { createHash, randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import path from "node:path";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import {
  requireLocalDatabaseUrl,
  runCleanupTasks,
  runWithCleanup,
  TemporaryDatabaseManager,
  withDatabase,
} from "./database-test-helpers";

type SessionModule = typeof import("../app/lib/session.server");
type LibraryModule = typeof import("../app/lib/library.server");
type AccountsModule = typeof import("../app/lib/accounts.server");
type AuthModule = typeof import("../app/lib/auth.server");
type LoginRouteModule = typeof import("../app/routes/login/route");
type LoginThrottleModule = typeof import("../app/lib/login-throttle.server");
type PlaybackSessionModule = typeof import("../app/lib/playback-session.server");
type PlaybackSessionRouteModule = typeof import("../app/routes/playback-session/route");

const execFileAsync = promisify(execFile);
const projectPath = fileURLToPath(new URL("..", import.meta.url));
const migrationsPath = path.join(projectPath, "prisma/migrations");
const legacyMigrationNames = [
  "20260713000000_initial_library",
  "20260713010000_account_phone_login",
  "20260716000000_multitenant_permissions",
];
const dev5MigrationName = "20260720000000_freeze_prisma_core_models";

let originalDatabaseUrl: string;
let adminClient: pg.Client;
let databases: TemporaryDatabaseManager;
let integrationDatabaseName: string;
let integrationDatabaseUrl: string;
let db: PrismaClient;
let sessions: SessionModule;
let library: LibraryModule;
let accounts: AccountsModule;
let auth: AuthModule;
let loginRoute: LoginRouteModule;
let loginThrottle: LoginThrottleModule;
let playbackSession: PlaybackSessionModule;
let playbackSessionRoute: PlaybackSessionRouteModule;

beforeAll(async () => {
  originalDatabaseUrl = requireLocalDatabaseUrl();
  adminClient = new pg.Client({
    connectionString: withDatabase(originalDatabaseUrl, "postgres"),
  });
  await adminClient.connect();
  databases = new TemporaryDatabaseManager(adminClient, originalDatabaseUrl);

  const core = await databases.createInitialized("core", async ({ connectionString }) => {
    await prismaMigrateDeploy(connectionString);
  });
  integrationDatabaseName = core.name;
  integrationDatabaseUrl = core.connectionString;

  process.env.DATABASE_URL = integrationDatabaseUrl;
  ({ db } = await import("../app/lib/db.server"));
  sessions = await import("../app/lib/session.server");
  library = await import("../app/lib/library.server");
  accounts = await import("../app/lib/accounts.server");
  auth = await import("../app/lib/auth.server");
  loginRoute = await import("../app/routes/login/route");
  loginThrottle = await import("../app/lib/login-throttle.server");
  playbackSession = await import("../app/lib/playback-session.server");
  playbackSessionRoute = await import("../app/routes/playback-session/route");
}, 120_000);

afterAll(async () => {
  process.env.DATABASE_URL = originalDatabaseUrl;
  const cleanupFailures = await runCleanupTasks([
    {
      label: "reset playlist lock hook",
      run: () => library?.setPlaylistLockTestHook(undefined),
    },
    {
      label: "reset playback clear hook",
      run: () => playbackSession?.setPlaybackClearTestHook(undefined),
    },
    { label: "disconnect Prisma", run: () => db?.$disconnect() },
    {
      label: "delete run temporary databases",
      run: async () => {
        if (!databases) return;
        await databases.cleanupRun();
        if (databases.trackedDatabaseCount() !== 0) {
          throw new Error("Temporary database manager still tracks databases after cleanup.");
        }
      },
    },
    { label: "close PostgreSQL admin client", run: () => adminClient?.end() },
  ]);
  if (cleanupFailures.length > 0) {
    throw new AggregateError(
      cleanupFailures.map((failure) => failure.error),
      `Integration cleanup failed: ${cleanupFailures.map((failure) => failure.label).join(", ")}`,
    );
  }
}, 60_000);

describe.sequential("database-backed sessions and account status", () => {
  test("creates a high-entropy token and stores only its unique hash", async () => {
    const user = await createUser("session-hash");
    const token = await sessions.createDatabaseSession(user.id);
    const tokenHash = createHash("sha256").update(token).digest("hex");
    const stored = await db.session.findUniqueOrThrow({ where: { tokenHash } });

    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(stored.tokenHash).toBe(tokenHash);
    expect(stored.tokenHash).not.toBe(token);
    expect(stored.expiresAt.getTime()).toBeGreaterThan(Date.now());
  });

  test("rejects expired sessions and invalidates the old token on logout", async () => {
    const user = await createUser("session-expiry");
    const firstCookie = cookieHeader(
      await sessions.createUserSession(new Request("http://localhost/login"), user.id),
    );
    expect((await sessions.getSessionUser(requestWithCookie(firstCookie)))?.id).toBe(user.id);

    const firstSession = await db.session.findFirstOrThrow({
      where: { userId: user.id, revokedAt: null },
      orderBy: { createdAt: "desc" },
    });
    await db.session.update({
      where: { id: firstSession.id },
      data: { expiresAt: new Date(Date.now() - 1_000) },
    });
    expect(await sessions.getSessionUser(requestWithCookie(firstCookie))).toBeNull();

    const logoutCookie = cookieHeader(
      await sessions.createUserSession(new Request("http://localhost/login"), user.id),
    );
    await sessions.destroyUserSession(requestWithCookie(logoutCookie));
    expect(await sessions.getSessionUser(requestWithCookie(logoutCookie))).toBeNull();
  });

  test("revokeAllUserSessions accepts the ordinary Prisma client and leaves expired sessions unchanged", async () => {
    const user = await createUser("session-revoke-all");
    await sessions.createDatabaseSession(user.id);
    const expiredToken = await sessions.createDatabaseSession(user.id);
    const expiredHash = createHash("sha256").update(expiredToken).digest("hex");
    await db.session.update({
      where: { tokenHash: expiredHash },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });

    const result = await sessions.revokeAllUserSessions(user.id, db);
    expect(result.count).toBe(1);
    const expired = await db.session.findUniqueOrThrow({ where: { tokenHash: expiredHash } });
    expect(expired.revokedAt).toBeNull();
  });

  test("real account status service updates status, revokes active sessions, and audits atomically", async () => {
    const actor = await createUser("account-actor");
    const target = await createUser("account-target");
    const workspace = await db.workspace.create({
      data: {
        slug: `account-service-${randomUUID()}`,
        name: "Account service integration",
        type: "LABEL",
        createdById: actor.id,
      },
    });
    await Promise.all([
      sessions.createDatabaseSession(target.id),
      sessions.createDatabaseSession(target.id),
    ]);
    const expiredToken = await sessions.createDatabaseSession(target.id);
    const expiredHash = createHash("sha256").update(expiredToken).digest("hex");
    await db.session.update({
      where: { tokenHash: expiredHash },
      data: { expiresAt: new Date(Date.now() - 60_000) },
    });

    await accounts.updatePlatformAccountStatus({
      userId: target.id,
      status: "SUSPENDED",
      actorId: actor.id,
      workspaceId: workspace.id,
      auditMetadata: { ipAddress: "127.0.0.1", userAgent: "integration-test" },
    });

    expect((await db.user.findUniqueOrThrow({ where: { id: target.id } })).status)
      .toBe("SUSPENDED");
    expect(await db.session.count({
      where: { userId: target.id, expiresAt: { gt: new Date() }, revokedAt: null },
    })).toBe(0);
    expect((await db.session.findUniqueOrThrow({ where: { tokenHash: expiredHash } })).revokedAt)
      .toBeNull();
    const audit = await db.auditLog.findFirstOrThrow({
      where: { action: "account.status_updated", targetId: target.id },
      orderBy: { createdAt: "desc" },
    });
    expect(audit).toMatchObject({
      workspaceId: workspace.id,
      actorId: actor.id,
      beforeState: { status: "ACTIVE" },
      afterState: { status: "SUSPENDED" },
      ipAddress: "127.0.0.1",
      userAgent: "integration-test",
    });
  });

  test("audit failure rolls back account status and active session revocation", async () => {
    const actor = await createUser("account-rollback-actor");
    const target = await createUser("account-rollback-target");
    await Promise.all([
      sessions.createDatabaseSession(target.id),
      sessions.createDatabaseSession(target.id),
    ]);

    await expect(accounts.updatePlatformAccountStatus({
      userId: target.id,
      status: "SUSPENDED",
      actorId: actor.id,
      workspaceId: `missing-workspace-${randomUUID()}`,
      auditMetadata: { ipAddress: "127.0.0.1", userAgent: "rollback-test" },
    })).rejects.toThrow();

    expect((await db.user.findUniqueOrThrow({ where: { id: target.id } })).status)
      .toBe("ACTIVE");
    expect(await db.session.count({
      where: { userId: target.id, revokedAt: null, expiresAt: { gt: new Date() } },
    })).toBe(2);
    expect(await db.auditLog.count({
      where: { action: "account.status_updated", targetId: target.id },
    })).toBe(0);
  });
});

describe.sequential("database-backed login throttling", () => {
  test("returns the same credential error for unknown accounts and wrong passwords", async () => {
    const username = integrationUsername("generic-error");
    await auth.registerUser({
      username,
      displayName: "Generic Error",
      password: "correct-password-123",
    });

    const unknownResponse = await loginAction(loginRequest(
      integrationUsername("missing"),
      "wrong-password-123",
      "203.0.113.10",
    ));
    const wrongResponse = await loginAction(loginRequest(
      username,
      "wrong-password-123",
      "203.0.113.11",
    ));

    expect(loginActionStatus(unknownResponse)).toBe(400);
    expect(loginActionStatus(wrongResponse)).toBe(400);
    expect((await loginActionData(unknownResponse)).error)
      .toBe((await loginActionData(wrongResponse)).error);
  });

  test("blocks the fifth account failure, returns Retry-After, and stores only digests", async () => {
    const username = integrationUsername("account-limit");
    const ipAddress = "203.0.113.20";
    const keys = loginThrottle.createLoginThrottleKeys(loginRequest(username, "wrong-password-123", ipAddress), username);

    for (let attempt = 1; attempt <= 5; attempt += 1) {
      const response = await loginAction(loginRequest(username, "wrong-password-123", ipAddress));
      expect(loginActionStatus(response)).toBe(attempt < 5 ? 400 : 429);
      if (attempt === 5) {
        expect(Number(loginActionHeaders(response).get("Retry-After"))).toBeGreaterThan(0);
      }
    }

    const buckets = await db.loginThrottleBucket.findMany({
      where: { OR: [
        { scope: "identifier", keyHash: keys.identifierHash },
        { scope: "network", keyHash: keys.networkHash! },
      ] },
      orderBy: { scope: "asc" },
    });
    expect(buckets).toHaveLength(2);
    expect(buckets.find((bucket) => bucket.scope === "identifier")?.keyHash).toBe(keys.identifierHash);
    expect(buckets.find((bucket) => bucket.scope === "network")?.keyHash).toBe(keys.networkHash);
    expect(JSON.stringify(buckets)).not.toContain(username);
    expect(JSON.stringify(buckets)).not.toContain(ipAddress);
  });

  test("enforces the network limit across identifiers", async () => {
    const ipAddress = "203.0.113.30";
    for (let attempt = 1; attempt <= 20; attempt += 1) {
      const response = await loginAction(loginRequest(
        integrationUsername(`network-${attempt}`),
        "wrong-password-123",
        ipAddress,
      ));
      expect(loginActionStatus(response)).toBe(attempt < 20 ? 400 : 429);
    }
  });

  test("counts concurrent failures atomically without losing updates", async () => {
    const username = integrationUsername("concurrent");
    const ipAddress = "203.0.113.31";
    const responses = await Promise.all(Array.from({ length: 5 }, () =>
      loginAction(loginRequest(username, "wrong-password-123", ipAddress))));
    const keys = loginThrottle.createLoginThrottleKeys(
      loginRequest(username, "wrong-password-123", ipAddress),
      username,
    );
    const bucket = await db.loginThrottleBucket.findUniqueOrThrow({
      where: { scope_keyHash: { scope: "identifier", keyHash: keys.identifierHash } },
    });

    expect(bucket.failureCount).toBe(5);
    expect(bucket.blockedUntil).not.toBeNull();
    expect(responses.map(loginActionStatus).filter((status) => status === 429)).toHaveLength(1);
  });

  test("successful login clears the account bucket and keeps sessions isolated", async () => {
    const firstUsername = integrationUsername("success-a");
    const secondUsername = integrationUsername("success-b");
    const password = "correct-password-123";
    const [first, second] = await Promise.all([
      auth.registerUser({ username: firstUsername, displayName: "First", password }),
      auth.registerUser({ username: secondUsername, displayName: "Second", password }),
    ]);
    const ipAddress = "203.0.113.40";

    await loginAction(loginRequest(firstUsername, "wrong-password-123", ipAddress));
    await loginAction(loginRequest(firstUsername, "wrong-password-123", ipAddress));
    const firstResponse = await loginAction(loginRequest(firstUsername, password, ipAddress));
    const secondResponse = await loginAction(loginRequest(secondUsername, password, ipAddress));

    expect(loginActionStatus(firstResponse)).toBe(302);
    expect(loginActionStatus(secondResponse)).toBe(302);
    const firstCookie = cookieHeader(loginActionHeaders(firstResponse).get("Set-Cookie")!);
    const secondCookie = cookieHeader(loginActionHeaders(secondResponse).get("Set-Cookie")!);
    expect((await sessions.getSessionUser(requestWithCookie(firstCookie)))?.id).toBe(first.id);
    expect((await sessions.getSessionUser(requestWithCookie(secondCookie)))?.id).toBe(second.id);
    expect(firstCookie).not.toBe(secondCookie);

    const firstKeys = loginThrottle.createLoginThrottleKeys(
      loginRequest(firstUsername, password, ipAddress),
      firstUsername,
    );
    expect(await db.loginThrottleBucket.findUnique({
      where: { scope_keyHash: { scope: "identifier", keyHash: firstKeys.identifierHash } },
    })).toBeNull();
  });

  test("cleans expired buckets and rejects cross-origin login posts", async () => {
    const username = integrationUsername("expired");
    const request = loginRequest(username, "wrong-password-123", "203.0.113.50");
    const keys = loginThrottle.createLoginThrottleKeys(request, username);
    await loginThrottle.recordFailedLoginAttempt(keys, new Date(Date.now() - 20 * 60 * 1000));

    expect(await db.loginThrottleBucket.count()).toBeGreaterThan(0);
    expect(await loginThrottle.getLoginThrottleState(keys)).toEqual({ blocked: false, retryAfterSeconds: 0 });
    expect(await db.loginThrottleBucket.count({
      where: { OR: [
        { scope: "identifier", keyHash: keys.identifierHash },
        { scope: "network", keyHash: keys.networkHash! },
      ] },
    })).toBe(0);

    await expect(loginRoute.action({
      request: loginRequest(username, "wrong-password-123", "203.0.113.51", "https://evil.example"),
    } as never)).rejects.toMatchObject({ init: { status: 403 } });
  });
});

describe.sequential("favorite persistence and publication rules", () => {
  test("persists published-track favorites idempotently and isolates each user's library", async () => {
    const user = await createUser("favorite-owner");
    const otherUser = await createUser("favorite-other");
    const firstTrack = await createTrack("favorite-first", "PUBLISHED");
    const secondTrack = await createTrack("favorite-second", "PUBLISHED");

    await library.setFavorite(user.id, firstTrack.id, true);
    await library.setFavorite(user.id, firstTrack.id, true);
    await library.setFavorite(user.id, secondTrack.id, true);
    await db.favorite.update({
      where: { userId_trackId: { userId: user.id, trackId: firstTrack.id } },
      data: { createdAt: new Date("2026-01-01T00:00:00.000Z") },
    });
    await db.favorite.update({
      where: { userId_trackId: { userId: user.id, trackId: secondTrack.id } },
      data: { createdAt: new Date("2026-01-02T00:00:00.000Z") },
    });

    expect(await db.favorite.count({ where: { userId: user.id } })).toBe(2);
    expect((await library.getUserLibrary(user.id)).favorites.map((favorite) => favorite.trackId))
      .toEqual([secondTrack.id, firstTrack.id]);
    expect((await library.getUserLibrary(otherUser.id)).favorites).toEqual([]);

    await library.setFavorite(user.id, firstTrack.id, false);
    await library.setFavorite(user.id, firstTrack.id, false);
    expect((await library.getUserLibrary(user.id)).favorites.map((favorite) => favorite.trackId))
      .toEqual([secondTrack.id]);
  });

  test("rejects unpublished tracks while keeping removal idempotent", async () => {
    const user = await createUser("favorite-publication-guard");
    const draft = await createTrack("favorite-draft", "DRAFT");
    const unlisted = await createTrack("favorite-unlisted", "UNLISTED");

    await expect(library.setFavorite(user.id, draft.id, true))
      .rejects.toThrow("Only published songs can be favorited.");
    await expect(library.setFavorite(user.id, unlisted.id, true))
      .rejects.toThrow("Only published songs can be favorited.");
    await expect(library.setFavorite(user.id, `missing-${randomUUID()}`, true))
      .rejects.toThrow("Only published songs can be favorited.");
    await expect(library.setFavorite(user.id, draft.id, false)).resolves.toBe(false);
    expect(await db.favorite.count({ where: { userId: user.id } })).toBe(0);
  });

  test("hides an unpublished favorite without deleting it and restores it after republication", async () => {
    const user = await createUser("favorite-visibility");
    const track = await createTrack("favorite-visibility-track", "PUBLISHED");
    await library.setFavorite(user.id, track.id, true);

    await db.track.update({
      where: { id: track.id },
      data: { status: "UNLISTED", publishedAt: null },
    });
    expect((await library.getUserLibrary(user.id)).favorites).toEqual([]);
    expect(await db.favorite.count({ where: { userId: user.id, trackId: track.id } })).toBe(1);

    await db.track.update({
      where: { id: track.id },
      data: { status: "PUBLISHED", publishedAt: new Date() },
    });
    expect((await library.getUserLibrary(user.id)).favorites.map((favorite) => favorite.trackId))
      .toEqual([track.id]);
  });
});

describe.sequential("playback session persistence and concurrency contract", () => {
  test("keeps one versioned scene per user and isolates users", async () => {
    const [firstUser, secondUser] = await Promise.all([
      createUser("playback-owner-a"),
      createUser("playback-owner-b"),
    ]);
    const [firstTrack, secondTrack] = await Promise.all([
      createTrack("playback-track-a", "PUBLISHED"),
      createTrack("playback-track-b", "PUBLISHED"),
    ]);

    const first = await playbackSession.savePlaybackSession(firstUser.id, {
      currentTrackId: firstTrack.id,
      progressMs: 0,
      completed: false,
      queueTrackIds: [firstTrack.id, secondTrack.id],
      expectedVersion: 0,
    });
    const second = await playbackSession.savePlaybackSession(secondUser.id, {
      currentTrackId: secondTrack.id,
      progressMs: 1_000,
      completed: false,
      queueTrackIds: [secondTrack.id],
      expectedVersion: 0,
    });

    expect(first).toMatchObject({ currentTrackId: firstTrack.id, version: 1 });
    expect(second).toMatchObject({ currentTrackId: secondTrack.id, version: 1 });
    expect(await db.playbackSession.count()).toBeGreaterThanOrEqual(2);
    expect(await playbackSession.getPlaybackSession(firstUser.id)).toMatchObject({
      currentTrackId: firstTrack.id,
      queueTrackIds: [firstTrack.id, secondTrack.id],
    });
    expect(await playbackSession.getPlaybackSession(secondUser.id)).toMatchObject({
      currentTrackId: secondTrack.id,
      queueTrackIds: [secondTrack.id],
    });
  });

  test("rejects stale writes with the latest version and preserves the newer scene", async () => {
    const user = await createUser("playback-conflict");
    const track = await createTrack("playback-conflict-track", "PUBLISHED");
    await playbackSession.savePlaybackSession(user.id, playbackInput(track.id, 0, 0));
    const latest = await playbackSession.savePlaybackSession(user.id, playbackInput(track.id, 5_000, 1));

    await expect(playbackSession.savePlaybackSession(
      user.id,
      playbackInput(track.id, 2_000, 1),
    )).rejects.toMatchObject({
      latest: expect.objectContaining({ version: 2, progressMs: 5_000 }),
    });
    expect(await playbackSession.getPlaybackSession(user.id)).toMatchObject(latest);
  });

  test("allows only one of two concurrent writes to advance the same version", async () => {
    const user = await createUser("playback-concurrent");
    const track = await createTrack("playback-concurrent-track", "PUBLISHED");
    await playbackSession.savePlaybackSession(user.id, playbackInput(track.id, 0, 0));
    const firstClient = createPrismaClient(integrationDatabaseUrl);
    const secondClient = createPrismaClient(integrationDatabaseUrl);

    const results = await runWithCleanup(
      () => Promise.allSettled([
        playbackSession.savePlaybackSession(
          user.id,
          playbackInput(track.id, 10_000, 1),
          firstClient,
        ),
        playbackSession.savePlaybackSession(
          user.id,
          playbackInput(track.id, 20_000, 1),
          secondClient,
        ),
      ]),
      [
        { label: "disconnect first playback client", run: () => firstClient.$disconnect() },
        { label: "disconnect second playback client", run: () => secondClient.$disconnect() },
      ],
    );

    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((result) => result.status === "rejected")).toHaveLength(1);
    const rejected = results.find((result) => result.status === "rejected");
    expect(rejected).toMatchObject({
      reason: expect.objectContaining({
        latest: expect.objectContaining({ version: 2 }),
      }),
    });
    expect(await playbackSession.getPlaybackSession(user.id)).toMatchObject({ version: 2 });
  });

  test("accepts start, near-end, and completed positions while rejecting invalid scenes", async () => {
    const user = await createUser("playback-boundaries");
    const current = await createTrack("playback-boundary-current", "PUBLISHED");
    const draft = await createTrack("playback-boundary-draft", "DRAFT");

    await expect(playbackSession.savePlaybackSession(user.id, {
      ...playbackInput(current.id, 0, 0),
      queueTrackIds: [current.id, draft.id],
    })).rejects.toThrow("unavailable tracks");
    await expect(playbackSession.savePlaybackSession(
      user.id,
      playbackInput(current.id, current.durationMs + 1, 0),
    )).rejects.toThrow("exceeds the current track duration");
    await expect(playbackSession.savePlaybackSession(user.id, {
      ...playbackInput(current.id, current.durationMs - 1, 0),
      completed: true,
    })).rejects.toThrow("must be saved at the track duration");

    expect(await playbackSession.savePlaybackSession(
      user.id,
      playbackInput(current.id, 0, 0),
    )).toMatchObject({ progressMs: 0, completed: false, version: 1 });
    expect(await playbackSession.savePlaybackSession(
      user.id,
      playbackInput(current.id, current.durationMs - 1, 1),
    )).toMatchObject({ progressMs: current.durationMs - 1, completed: false, version: 2 });
    expect(await playbackSession.savePlaybackSession(user.id, {
      ...playbackInput(current.id, current.durationMs, 2),
      completed: true,
    })).toMatchObject({ progressMs: current.durationMs, completed: true, version: 3 });
  });

  test("filters unpublished and deleted tracks when a saved scene is read", async () => {
    const user = await createUser("playback-filter");
    const [current, queued] = await Promise.all([
      createTrack("playback-filter-current", "PUBLISHED"),
      createTrack("playback-filter-queued", "PUBLISHED"),
    ]);
    await playbackSession.savePlaybackSession(user.id, {
      ...playbackInput(current.id, 1_000, 0),
      queueTrackIds: [current.id, queued.id],
    });

    await db.track.update({
      where: { id: queued.id },
      data: { status: "UNLISTED", publishedAt: null },
    });
    expect(await playbackSession.getPlaybackSession(user.id)).toMatchObject({
      currentTrackId: current.id,
      queueTrackIds: [current.id],
    });

    await db.track.delete({ where: { id: current.id } });
    expect(await playbackSession.getPlaybackSession(user.id)).toMatchObject({
      currentTrackId: null,
      queueTrackIds: [],
    });
  });

  test("clears history and the scene atomically", async () => {
    const user = await createUser("playback-clear");
    const track = await createTrack("playback-clear-track", "PUBLISHED");
    await library.recordPlay(user.id, track.id, 1_000);
    await playbackSession.savePlaybackSession(user.id, playbackInput(track.id, 1_000, 0));

    try {
      playbackSession.setPlaybackClearTestHook(() => {
        throw new Error("intentional playback clear failure");
      });
      await expect(playbackSession.clearPlaybackData(user.id))
        .rejects.toThrow("intentional playback clear failure");
    } finally {
      playbackSession.setPlaybackClearTestHook(undefined);
    }
    expect(await db.playHistory.count({ where: { userId: user.id } })).toBe(1);
    expect(await db.playbackSession.count({ where: { userId: user.id } })).toBe(1);

    await expect(playbackSession.clearPlaybackData(user.id)).resolves.toEqual({
      historyCount: 1,
      sessionCount: 1,
    });
    expect(await db.playHistory.count({ where: { userId: user.id } })).toBe(0);
    expect(await db.playbackSession.count({ where: { userId: user.id } })).toBe(0);
  });

  test("requires login and same-origin writes on the resource route", async () => {
    await expect(playbackSessionRoute.loader({
      request: new Request("http://localhost/playback-session"),
    } as never)).rejects.toMatchObject({ status: 302 });

    const user = await createAuthenticatedUser("playback-route");
    const track = await createTrack("playback-route-track", "PUBLISHED");
    const cookie = cookieHeader(
      await sessions.createUserSession(new Request("http://localhost/login"), user.id),
    );
    await expect(playbackSessionRoute.action({
      request: playbackSessionRequest(cookie, track.id, "https://evil.example"),
    } as never)).rejects.toMatchObject({ init: { status: 403 } });

    const saved = await playbackSessionRoute.action({
      request: playbackSessionRequest(cookie, track.id),
    } as never);
    expect(readRouteStatus(saved)).toBe(200);
    expect(readRouteData(saved)).toMatchObject({
      ok: true,
      session: { currentTrackId: track.id, version: 1 },
    });

    const loaded = await playbackSessionRoute.loader({
      request: new Request("http://localhost/playback-session", {
        headers: { Cookie: cookie },
      }),
    } as never);
    expect(readRouteData(loaded)).toMatchObject({
      ok: true,
      session: { currentTrackId: track.id, version: 1 },
    });

    const stale = await playbackSessionRoute.action({
      request: playbackSessionRequest(cookie, track.id),
    } as never);
    expect(readRouteStatus(stale)).toBe(409);
    expect(readRouteData(stale)).toMatchObject({
      ok: false,
      latest: { currentTrackId: track.id, version: 1 },
    });
  });

  test("enforces database constraints for progress, version, and queue size", async () => {
    const user = await createUser("playback-database-constraints");
    const track = await createTrack("playback-database-constraints-track", "PUBLISHED");
    const base = {
      userId: user.id,
      currentTrackId: track.id,
      queueTrackIds: [track.id],
    };

    await expect(db.playbackSession.create({
      data: { ...base, progressMs: -1 },
    })).rejects.toThrow();
    await expect(db.playbackSession.create({
      data: { ...base, version: 0 },
    })).rejects.toThrow();
    await expect(db.playbackSession.create({
      data: {
        ...base,
        queueTrackIds: Array.from({ length: 201 }, (_, index) => `track-${index}`),
      },
    })).rejects.toThrow();
    expect(await db.playbackSession.count({ where: { userId: user.id } })).toBe(0);
  });

  test("documents an isolated rollback that leaves PlayHistory intact", async () => {
    const temporary = await databases.createInitialized("playback_rollback", async ({ connectionString }) => {
      await prismaMigrateDeploy(connectionString);
      const client = new pg.Client({ connectionString });
      await client.connect();
      return client;
    });

    await runWithCleanup(async () => {
      await temporary.value.query(`
        INSERT INTO "User" ("id", "displayName", "createdAt", "updatedAt")
        VALUES ('rollback-user', 'Rollback User', NOW(), NOW());
        INSERT INTO "Artist" ("id", "name", "createdAt", "updatedAt")
        VALUES ('rollback-artist', 'Rollback Artist', NOW(), NOW());
        INSERT INTO "Track" (
          "id", "title", "artistId", "album", "durationMs", "durationLabel",
          "coverGradient", "audioUrl", "accent", "status", "publishedAt", "createdAt", "updatedAt"
        ) VALUES (
          'rollback-track', 'Rollback Track', 'rollback-artist', 'Rollback', 60000, '1:00',
          'none', 'https://example.com/rollback.mp3', '#000', 'PUBLISHED', NOW(), NOW(), NOW()
        );
        INSERT INTO "PlayHistory" (
          "id", "userId", "trackId", "progressMs", "playCount", "completed",
          "lastPlayedAt", "createdAt", "updatedAt"
        ) VALUES ('rollback-history', 'rollback-user', 'rollback-track', 1000, 1, false, NOW(), NOW(), NOW());
        INSERT INTO "PlaybackSession" (
          "userId", "currentTrackId", "progressMs", "completed", "queueTrackIds",
          "version", "createdAt", "updatedAt"
        ) VALUES (
          'rollback-user', 'rollback-track', 1000, false, '["rollback-track"]'::jsonb, 1, NOW(), NOW()
        );
        DROP TABLE "PlaybackSession";
      `);
      const history = await temporary.value.query(
        `SELECT "id" FROM "PlayHistory" WHERE "id" = 'rollback-history'`,
      );
      expect(history.rows).toEqual([{ id: "rollback-history" }]);
    }, [
      { label: "close playback rollback client", run: () => temporary.value.end() },
      { label: "drop playback rollback database", run: () => databases.drop(temporary.name) },
    ]);
  }, 60_000);
});

describe.sequential("playlist position integrity", () => {
  test("deterministically proves two independent clients contend for the same row lock", async () => {
    const fixture = await createPlaylistFixture(2);
    const firstClient = createPrismaClient(integrationDatabaseUrl);
    const secondClient = createPrismaClient(integrationDatabaseUrl);
    const firstLocked = deferred<void>();
    const secondAtLock = deferred<void>();
    const releaseFirst = deferred<void>();
    let firstPid: number | undefined;
    let secondPid: number | undefined;

    library.setPlaylistLockTestHook(async (event) => {
      if (event.playlistId !== fixture.playlistId) return;
      if (event.phase === "after-lock" && firstPid === undefined) {
        firstPid = event.backendPid;
        firstLocked.resolve();
        await releaseFirst.promise;
      } else if (event.phase === "before-lock" && firstPid !== undefined) {
        secondPid = event.backendPid;
        secondAtLock.resolve();
      }
    });

    await runWithCleanup(async () => {
      const firstAppend = library.addTrackToPlaylist(
        fixture.ownerId,
        fixture.playlistId,
        fixture.trackIds[0],
        firstClient,
      );
      await waitForBarrier("first append did not acquire the playlist row lock", firstLocked.promise, firstAppend);
      const secondAppend = library.addTrackToPlaylist(
        fixture.ownerId,
        fixture.playlistId,
        fixture.trackIds[1],
        secondClient,
      );
      await waitForBarrier("second append did not enter the playlist lock window", secondAtLock.promise, secondAppend);

      expect(firstPid).toBeTypeOf("number");
      expect(secondPid).toBeTypeOf("number");
      expect(secondPid).not.toBe(firstPid);
      const waitState = await waitForRowLock(secondPid!, firstPid!);
      expect(waitState.wait_event_type).toBe("Lock");
      expect(waitState.blocking_pids).toContain(firstPid);

      releaseFirst.resolve();
      await Promise.all([firstAppend, secondAppend]);
    }, [
      {
        label: "release playlist lock and reset test hook",
        run: () => {
          releaseFirst.resolve();
          library.setPlaylistLockTestHook(undefined);
        },
      },
      { label: "disconnect first playlist client", run: () => firstClient.$disconnect() },
      { label: "disconnect second playlist client", run: () => secondClient.$disconnect() },
    ]);

    const items = await playlistItems(fixture.playlistId);
    expect(items.map((item) => item.position)).toEqual([0, 1]);
    expect(new Set(items.map((item) => item.trackId))).toEqual(new Set(fixture.trackIds));
  }, 30_000);

  test("handles empty and single-item reorder operations", async () => {
    const empty = await createPlaylistFixture(0);
    await expect(library.reorderPlaylistItems(empty.ownerId, empty.playlistId, []))
      .resolves.toBe(true);
    expect(await playlistItems(empty.playlistId)).toEqual([]);

    const single = await createPlaylistFixture(1);
    await library.addTrackToPlaylist(single.ownerId, single.playlistId, single.trackIds[0]);
    const [item] = await playlistItems(single.playlistId);
    await expect(library.reorderPlaylistItems(single.ownerId, single.playlistId, [item.id]))
      .resolves.toBe(true);
    expect((await playlistItems(single.playlistId)).map((entry) => entry.position)).toEqual([0]);
  });

  test("rejects missing, duplicate, and unknown reorder IDs without changing positions", async () => {
    const fixture = await createPlaylistFixture(2);
    for (const trackId of fixture.trackIds) {
      await library.addTrackToPlaylist(fixture.ownerId, fixture.playlistId, trackId);
    }
    const original = await playlistItems(fixture.playlistId);
    await expect(library.reorderPlaylistItems(fixture.ownerId, fixture.playlistId, [original[0].id]))
      .rejects.toThrow("include every playlist item");
    await expect(library.reorderPlaylistItems(fixture.ownerId, fixture.playlistId, [original[0].id, original[0].id]))
      .rejects.toThrow("duplicate playlist items");
    await expect(library.reorderPlaylistItems(fixture.ownerId, fixture.playlistId, [original[0].id, "unknown-item-id"]))
      .rejects.toThrow("unknown playlist items");
    expect(await playlistItems(fixture.playlistId)).toEqual(original);
  });

  test("handles unknown playlists and tracks and normalizes positions after removal", async () => {
    const fixture = await createPlaylistFixture(3);
    await expect(library.addTrackToPlaylist(fixture.ownerId, "unknown-playlist", fixture.trackIds[0]))
      .resolves.toBeNull();
    await expect(library.removeTrackFromPlaylist(fixture.ownerId, fixture.playlistId, "unknown-track"))
      .resolves.toBe(false);
    for (const trackId of fixture.trackIds) {
      await library.addTrackToPlaylist(fixture.ownerId, fixture.playlistId, trackId);
    }
    await library.removeTrackFromPlaylist(fixture.ownerId, fixture.playlistId, fixture.trackIds[1]);
    const items = await playlistItems(fixture.playlistId);
    expect(items.map((item) => item.position)).toEqual([0, 1]);
    expect(items.map((item) => item.trackId)).toEqual([fixture.trackIds[0], fixture.trackIds[2]]);
  });
});

describe.sequential("DEV-5 migration safety through prisma migrate deploy", () => {
  test("temporary database helper cleans up its own failed initialization", async () => {
    let failedDatabaseName = "";
    const originalError = new Error("intentional initialization failure");
    await expect(databases.createInitialized("helper_failure", async ({ name }) => {
      failedDatabaseName = name;
      throw originalError;
    })).rejects.toBe(originalError);
    const database = await adminClient.query(
      `SELECT 1 FROM pg_database WHERE datname = $1`,
      [failedDatabaseName],
    );
    expect(database.rowCount).toBe(0);
  });

  test("blank database deploy applied every migration successfully", async () => {
    const rows = await db.$queryRaw<Array<{ migration_name: string; finished_at: Date | null }>>`
      SELECT migration_name, finished_at
      FROM "_prisma_migrations"
      ORDER BY migration_name
    `;
    expect(rows.map((row) => row.migration_name)).toContain(dev5MigrationName);
    expect(rows.every((row) => row.finished_at instanceof Date)).toBe(true);
  });

  test("deployed schema has no drift from prisma/schema.prisma", async () => {
    const result = await execFileAsync(
      "npx",
      [
        "prisma",
        "migrate",
        "diff",
        "--exit-code",
        "--from-config-datasource",
        "--to-schema",
        "prisma/schema.prisma",
      ],
      {
        cwd: projectPath,
        env: { ...process.env, DATABASE_URL: integrationDatabaseUrl },
        maxBuffer: 10 * 1024 * 1024,
      },
    );
    expect(result.stdout).toContain("No difference detected");
  }, 30_000);

  test("migration uses an explicit transaction and contains no transaction-incompatible index", async () => {
    const sql = await migrationSql(dev5MigrationName);
    expect(sql.indexOf("BEGIN;")).toBeGreaterThan(sql.indexOf("$duration_range_preflight$;"));
    expect(sql.trimEnd().endsWith("COMMIT;")).toBe(true);
    expect(sql).not.toMatch(/CREATE\s+(?:UNIQUE\s+)?INDEX\s+CONCURRENTLY/i);
    expect(sql).not.toMatch(/\b(?:VACUUM|ALTER\s+SYSTEM|CREATE\s+DATABASE)\b/i);
    expect(sql).not.toMatch(/\bREINDEX\b[^;]*\bCONCURRENTLY\b/i);
  });

  test("backfills valid durations and deterministically normalizes duplicate positions", async () => {
    await withLegacyDatabase("valid_upgrade", async (temporary) => {
      await insertLegacyTrack(temporary.client, "track-a", "6:13");
      await insertLegacyTrack(temporary.client, "track-b", "5:48");
      await insertLegacyPlaylistWithDuplicatePositions(temporary.client);
      await prismaMigrateDeploy(temporary.connectionString);

      const tracks = await temporary.client.query(
        `SELECT "id", "durationMs", "status", "publishedAt" IS NOT NULL AS published FROM "Track" ORDER BY "id"`,
      );
      const items = await temporary.client.query(
        `SELECT "id", "position" FROM "PlaylistItem" ORDER BY "position"`,
      );
      expect(tracks.rows).toEqual([
        { id: "track-a", durationMs: 373_000, status: "PUBLISHED", published: true },
        { id: "track-b", durationMs: 348_000, status: "PUBLISHED", published: true },
      ]);
      expect(items.rows).toEqual([{ id: "item-a", position: 0 }, { id: "item-b", position: 1 }]);
    });
  }, 60_000);

  test("rejects malformed duration labels before the first write", async () => {
    await withLegacyDatabase("invalid_format", async (temporary) => {
      for (const [id, label] of [
        ["duration-empty", ""],
        ["duration-nonnumeric", "abc"],
        ["duration-segments", "1:02:03"],
        ["duration-unit", "6:13 min"],
      ] as const) {
        await insertLegacyTrack(temporary.client, id, label);
      }
      const message = await failedDeployMessage(temporary.connectionString);
      expect(message).toContain("Supported format: M:SS");
      await expectNoMigrationWrites(temporary.client);
    });
  }, 60_000);

  test("rejects minute strings far beyond NUMERIC range with the project-defined error", async () => {
    await withLegacyDatabase("extreme_duration", async (temporary) => {
      const extremeDuration = `${"9".repeat(2_000)}:59`;
      await insertLegacyTrack(temporary.client, "duration-extreme", extremeDuration);
      const message = await failedDeployMessage(temporary.connectionString);
      expect(message).toContain("minute component exceeds five digits");
      expect(message).toContain("duration-extreme");
      expect(message).toContain("Invalid record count: 1");
      expect(message).toContain("length=2003");
      expect(message).toContain("[summary truncated]");
      expect(message).not.toContain(extremeDuration);
      expect(message.length).toBeLessThan(10_000);
      expect(message.toLowerCase()).not.toContain("numeric field overflow");
      expect(message.toLowerCase()).not.toContain("bigint out of range");
      await expectNoMigrationWrites(temporary.client);
    });
  }, 60_000);

  test("rejects zero and integer-overflow durations after safe BIGINT parsing", async () => {
    for (const [label, duration, expected] of [
      ["zero_duration", "0:00", "duration must be greater than 0:00"],
      ["integer_overflow_duration", "35791:24", "duration exceeds the Prisma Int/PostgreSQL INTEGER limit"],
    ] as const) {
      await withLegacyDatabase(label, async (temporary) => {
        await insertLegacyTrack(temporary.client, label, duration);
        expect(await failedDeployMessage(temporary.connectionString)).toContain(expected);
        await expectNoMigrationWrites(temporary.client);
      });
    }
  }, 90_000);

  test("rolls back every earlier write when a later CHECK constraint fails", async () => {
    await withLegacyDatabase("atomic_rollback", async (temporary) => {
      await insertLegacyTrack(temporary.client, "rollback-track-a", "1:23");
      await insertLegacyTrack(temporary.client, "rollback-track-b", "2:34");
      await insertLegacyPlaylistWithDuplicatePositions(
        temporary.client,
        "rollback-track-a",
        "rollback-track-b",
      );
      await temporary.client.query(
        `INSERT INTO "LyricLine" ("id", "trackId", "startMs", "endMs", "text", "sortOrder", "createdAt", "updatedAt")
         VALUES ('invalid-lyric', 'rollback-track-a', 2000, 1000, 'invalid timing', 0, NOW(), NOW())`,
      );
      const message = await failedDeployMessage(temporary.connectionString);
      expect(message).toContain("current transaction is aborted");

      await expectNoMigrationWrites(temporary.client);
      const legacyTrack = await temporary.client.query(
        `SELECT "id", "durationLabel" FROM "Track" WHERE "id" LIKE 'rollback-track-%' ORDER BY "id"`,
      );
      expect(legacyTrack.rows).toEqual([
        { id: "rollback-track-a", durationLabel: "1:23" },
        { id: "rollback-track-b", durationLabel: "2:34" },
      ]);
      const invalidLyric = await temporary.client.query(
        `SELECT "startMs", "endMs" FROM "LyricLine" WHERE "id" = 'invalid-lyric'`,
      );
      expect(invalidLyric.rows).toEqual([{ startMs: 2_000, endMs: 1_000 }]);
      const originalPlaylistPositions = await temporary.client.query(
        `SELECT "id", "position" FROM "PlaylistItem" WHERE "playlistId" = 'legacy-playlist' ORDER BY "id"`,
      );
      expect(originalPlaylistPositions.rows).toEqual([
        { id: "item-a", position: 4 },
        { id: "item-b", position: 4 },
      ]);
      const indexes = await temporary.client.query<{ indexname: string }>(
        `SELECT indexname FROM pg_indexes WHERE schemaname = 'public'`,
      );
      const indexNames = indexes.rows.map((row) => row.indexname);
      expect(indexNames).toContain("PlaylistItem_playlistId_position_idx");
      for (const newIndex of [
        "Session_tokenHash_key",
        "Session_userId_expiresAt_idx",
        "Session_expiresAt_idx",
        "Track_status_createdAt_idx",
        "Favorite_trackId_idx",
        "PlayHistory_trackId_idx",
        "PlaylistItem_trackId_idx",
        "PlaylistItem_playlistId_position_key",
      ]) {
        expect(indexNames).not.toContain(newIndex);
      }

      const constraints = await temporary.client.query<{ conname: string }>(
        `SELECT conname
         FROM pg_constraint
         WHERE conname = ANY($1::TEXT[])
         ORDER BY conname`,
        [[
          "Track_durationMs_check",
          "Track_publishedAt_check",
          "LyricLine_timing_check",
          "PlayHistory_progressMs_check",
          "PlayHistory_playCount_check",
          "PlaylistItem_position_check",
        ]],
      );
      expect(constraints.rows).toEqual([]);

      const history = await temporary.client.query(
        `SELECT "finished_at", "rolled_back_at", "logs" FROM "_prisma_migrations" WHERE "migration_name" = $1`,
        [dev5MigrationName],
      );
      expect(history.rowCount).toBe(1);
      expect(history.rows[0].finished_at).toBeNull();
      expect(history.rows[0].rolled_back_at).toBeNull();
    });
  }, 60_000);

  test("database CHECK constraints reject invalid core values", async () => {
    const fixture = await createPlaylistFixture(1);
    const artistId = `artist-check-${randomUUID()}`;
    await db.artist.create({ data: { id: artistId, name: artistId } });
    await expect(db.track.create({ data: {
      title: "Invalid duration", artistId, album: "Checks", durationMs: 0,
      durationLabel: "0:00", coverGradient: "none",
      audioUrl: "https://example.com/invalid.mp3", accent: "#000",
    } })).rejects.toThrow();
    await expect(db.playlistItem.create({ data: {
      playlistId: fixture.playlistId, trackId: fixture.trackIds[0], position: -1,
    } })).rejects.toThrow();
    await expect(db.lyricLine.create({ data: {
      trackId: fixture.trackIds[0], startMs: 2_000, endMs: 1_000,
      text: "Invalid timing", sortOrder: 0,
    } })).rejects.toThrow();
    await expect(db.playHistory.create({ data: {
      userId: fixture.ownerId, trackId: fixture.trackIds[0], playCount: -1,
    } })).rejects.toThrow();
  });
});

async function createUser(label: string) {
  return db.user.create({ data: { displayName: `${label}-${randomUUID()}` } });
}

async function createAuthenticatedUser(label: string) {
  return db.user.create({
    data: {
      displayName: `${label}-${randomUUID()}`,
      passwordHash: "integration-test-password-hash",
    },
  });
}

async function createTrack(label: string, status: "DRAFT" | "PUBLISHED" | "UNLISTED") {
  const suffix = randomUUID();
  const artist = await db.artist.create({ data: { name: `${label}-artist-${suffix}` } });
  return db.track.create({
    data: {
      title: `${label}-${suffix}`,
      artistId: artist.id,
      album: "Integration",
      durationMs: 60_000,
      durationLabel: "1:00",
      coverGradient: "none",
      audioUrl: `https://example.com/${suffix}.mp3`,
      accent: "#000",
      status,
      publishedAt: status === "PUBLISHED" ? new Date() : null,
    },
  });
}

async function createPlaylistFixture(trackCount: number) {
  const suffix = randomUUID();
  const owner = await db.user.create({ data: { displayName: `Owner ${suffix}` } });
  const artist = await db.artist.create({ data: { name: `Artist ${suffix}` } });
  const tracks = [];
  for (let index = 0; index < trackCount; index += 1) {
    tracks.push(await db.track.create({ data: {
      title: `Track ${index}`, artistId: artist.id, album: "Integration",
      durationMs: 60_000, durationLabel: "1:00", coverGradient: "none",
      audioUrl: `https://example.com/${suffix}-${index}.mp3`, accent: "#000",
    } }));
  }
  const playlist = await db.playlist.create({
    data: { ownerId: owner.id, name: `Playlist ${suffix}` },
  });
  return { ownerId: owner.id, playlistId: playlist.id, trackIds: tracks.map((track) => track.id) };
}

function playlistItems(playlistId: string) {
  return db.playlistItem.findMany({
    where: { playlistId },
    orderBy: [{ position: "asc" }, { id: "asc" }],
  });
}

function createPrismaClient(connectionString: string) {
  return new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
}

function requestWithCookie(cookie: string) {
  return new Request("http://localhost/", { headers: { Cookie: cookie } });
}

function cookieHeader(setCookie: string) {
  return setCookie.split(";", 1)[0];
}

function integrationUsername(label: string) {
  return `${label}-${randomUUID().slice(0, 8)}`.slice(0, 30);
}

function loginRequest(identifier: string, password: string, ipAddress: string, origin = "http://localhost") {
  return new Request("http://localhost/login", {
    method: "POST",
    headers: {
      Origin: origin,
      "Content-Type": "application/x-www-form-urlencoded",
      "x-forwarded-for": ipAddress,
    },
    body: new URLSearchParams({ identifier, password }),
  });
}

function playbackInput(trackId: string, progressMs: number, expectedVersion: number) {
  return {
    currentTrackId: trackId,
    progressMs,
    completed: false,
    queueTrackIds: [trackId],
    expectedVersion,
  };
}

function playbackSessionRequest(cookie: string, trackId: string, origin = "http://localhost") {
  return new Request("http://localhost/playback-session", {
    method: "PUT",
    headers: {
      Cookie: cookie,
      Origin: origin,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(playbackInput(trackId, 1_000, 0)),
  });
}

function readRouteStatus(result: unknown) {
  if (result instanceof Response) return result.status;
  return Number((result as { init?: { status?: number } }).init?.status ?? 200);
}

function readRouteData(result: unknown) {
  if (result instanceof Response) throw new Error("Expected a typed route data result.");
  return (result as { data: unknown }).data;
}

async function loginAction(request: Request) {
  return loginRoute.action({ request } as never);
}

type LoginActionResult = Awaited<ReturnType<typeof loginAction>>;

function loginActionStatus(result: LoginActionResult) {
  return result instanceof Response ? result.status : Number(result.init?.status ?? 200);
}

function loginActionHeaders(result: LoginActionResult) {
  return result instanceof Response ? result.headers : new Headers(result.init?.headers);
}

async function loginActionData(result: LoginActionResult) {
  if (result instanceof Response) return result.json() as Promise<{ error: string }>;
  return result.data;
}

function deferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

async function waitForBarrier(
  timeoutMessage: string,
  barrier: Promise<void>,
  operation: Promise<unknown>,
  timeoutMs = 5_000,
) {
  let timeout: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timeout = setTimeout(
      () => reject(new Error(`${timeoutMessage} within ${timeoutMs}ms.`)),
      timeoutMs,
    );
  });
  const earlyOperationEnd = operation.then<never>(
    () => { throw new Error(`${timeoutMessage}: append completed before the barrier.`); },
    (error: unknown) => {
      throw new Error(`${timeoutMessage}: append failed before the barrier.`, { cause: error });
    },
  );
  try {
    await Promise.race([barrier, earlyOperationEnd, timeoutPromise]);
  } finally {
    if (timeout) clearTimeout(timeout);
  }
}

async function waitForRowLock(waitingPid: number, blockingPid: number) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const result = await adminClient.query<{
      wait_event_type: string | null;
      wait_event: string | null;
      blocking_pids: number[];
    }>(
      `SELECT wait_event_type, wait_event, pg_blocking_pids(pid) AS blocking_pids
       FROM pg_stat_activity WHERE pid = $1`,
      [waitingPid],
    );
    const row = result.rows[0];
    if (row?.wait_event_type === "Lock" && row.blocking_pids.includes(blockingPid)) return row;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(`Backend ${waitingPid} never waited for playlist lock held by ${blockingPid}.`);
}

async function prismaMigrateDeploy(connectionString: string) {
  return execFileAsync("npx", ["prisma", "migrate", "deploy"], {
    cwd: projectPath,
    env: { ...process.env, DATABASE_URL: connectionString },
    maxBuffer: 10 * 1024 * 1024,
  });
}

async function prismaMigrateResolve(connectionString: string, migrationName: string) {
  return execFileAsync("npx", ["prisma", "migrate", "resolve", "--applied", migrationName], {
    cwd: projectPath,
    env: { ...process.env, DATABASE_URL: connectionString },
    maxBuffer: 10 * 1024 * 1024,
  });
}

async function failedDeployMessage(connectionString: string) {
  try {
    await prismaMigrateDeploy(connectionString);
  } catch (error) {
    if (error instanceof Error) {
      const details = error as Error & { stdout?: string; stderr?: string };
      return [details.message, details.stdout, details.stderr].filter(Boolean).join("\n");
    }
    return String(error);
  }
  throw new Error("Expected prisma migrate deploy to fail.");
}

async function migrationSql(migrationName: string) {
  return readFile(path.join(migrationsPath, migrationName, "migration.sql"), "utf8");
}

async function applyLegacyMigrations(connectionString: string) {
  const client = new pg.Client({ connectionString });
  await client.connect();
  try {
    for (const migrationName of legacyMigrationNames) {
      await client.query(await migrationSql(migrationName));
      await prismaMigrateResolve(connectionString, migrationName);
    }
  } finally {
    await client.end();
  }
}

async function createLegacyDatabase(label: string) {
  return databases.createInitialized(label, async ({ connectionString }) => {
    await applyLegacyMigrations(connectionString);
    const client = new pg.Client({ connectionString });
    try {
      await client.connect();
      await client.query(
        `INSERT INTO "Artist" ("id", "name", "createdAt", "updatedAt") VALUES ('legacy-artist', 'Legacy Artist', NOW(), NOW())`,
      );
      return client;
    } catch (error) {
      await client.end().catch(() => undefined);
      throw error;
    }
  }).then(({ name, connectionString, value: client }) => ({ name, connectionString, client }));
}

async function withLegacyDatabase<T>(
  label: string,
  operation: (temporary: Awaited<ReturnType<typeof createLegacyDatabase>>) => Promise<T>,
) {
  const temporary = await createLegacyDatabase(label);
  return runWithCleanup(
    () => operation(temporary),
    [{ label: `delete ${temporary.name}`, run: () => destroyLegacyDatabase(temporary) }],
  );
}

async function destroyLegacyDatabase(temporary: { name: string; client: pg.Client }) {
  const failures = await runCleanupTasks([
    { label: `close client for ${temporary.name}`, run: () => temporary.client.end() },
    { label: `drop ${temporary.name}`, run: () => databases.drop(temporary.name) },
  ]);
  if (failures.length > 0) {
    throw new AggregateError(
      failures.map((failure) => failure.error),
      `Legacy database cleanup failed: ${failures.map((failure) => failure.label).join(", ")}`,
    );
  }
}

async function expectNoMigrationWrites(client: pg.Client) {
  const artifacts = await client.query(
    `SELECT
       to_regtype('"TrackStatus"') IS NOT NULL AS enum_exists,
       to_regclass('"Session"') IS NOT NULL AS session_exists,
       (SELECT count(*)::INTEGER FROM information_schema.columns
        WHERE table_name = 'Track'
          AND column_name IN ('durationMs', 'coverUrl', 'status', 'publishedAt')) AS track_write_column_count,
       EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'LyricLine' AND column_name = 'spatialData') AS spatial_exists`,
  );
  expect(artifacts.rows[0]).toEqual({
    enum_exists: false,
    session_exists: false,
    track_write_column_count: 0,
    spatial_exists: false,
  });
}

async function insertLegacyTrack(client: pg.Client, id: string, durationLabel: string) {
  await client.query(
    `INSERT INTO "Track" ("id", "title", "artistId", "album", "durationLabel", "coverGradient", "audioUrl", "accent", "createdAt", "updatedAt")
     VALUES ($1, $2, 'legacy-artist', 'Legacy Album', $3, 'none', $4, '#000', NOW(), NOW())`,
    [id, id, durationLabel, `https://example.com/${id}.mp3`],
  );
}

async function insertLegacyPlaylistWithDuplicatePositions(
  client: pg.Client,
  firstTrackId = "track-a",
  secondTrackId = "track-b",
) {
  await client.query(
    `INSERT INTO "User" ("id", "displayName", "createdAt", "updatedAt")
     VALUES ('legacy-user', 'Legacy User', NOW(), NOW())`,
  );
  await client.query(
    `INSERT INTO "Playlist" ("id", "ownerId", "name", "createdAt", "updatedAt")
     VALUES ('legacy-playlist', 'legacy-user', 'Legacy Playlist', NOW(), NOW())`,
  );
  await client.query(
    `INSERT INTO "PlaylistItem" ("id", "playlistId", "trackId", "position", "addedAt") VALUES
       ('item-b', 'legacy-playlist', $2, 4, TIMESTAMP '2026-01-01 00:00:00'),
       ('item-a', 'legacy-playlist', $1, 4, TIMESTAMP '2026-01-01 00:00:00')`,
    [firstTrackId, secondTrackId],
  );
}
