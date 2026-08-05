import { createHmac, randomUUID } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { db } from "./db.server";
import { normalizePhone } from "./auth.server";

const WINDOW_MS = 15 * 60 * 1000;
const IDENTIFIER_FAILURE_LIMIT = 5;
const NETWORK_FAILURE_LIMIT = 20;

type ThrottleScope = "identifier" | "network";
type ThrottleClient = Prisma.TransactionClient;

export type LoginThrottleKeys = {
  identifierHash: string;
  networkHash: string | null;
};

export type LoginThrottleState = {
  blocked: boolean;
  retryAfterSeconds: number;
};

export function createLoginThrottleKeys(request: Request, identifier: string): LoginThrottleKeys {
  const normalizedIdentifier = normalizePhone(identifier) ?? identifier.trim().toLowerCase();
  const networkSource = getClientNetworkSource(request);

  return {
    identifierHash: hashThrottleKey("identifier", normalizedIdentifier),
    networkHash: networkSource ? hashThrottleKey("network", networkSource) : null,
  };
}

export async function getLoginThrottleState(
  keys: LoginThrottleKeys,
  now = new Date(),
): Promise<LoginThrottleState> {
  await cleanupExpiredLoginThrottleBuckets(now);
  const keyFilters: Array<{ scope: ThrottleScope; keyHash: string }> = [
    { scope: "identifier", keyHash: keys.identifierHash },
  ];
  if (keys.networkHash) keyFilters.push({ scope: "network", keyHash: keys.networkHash });

  const buckets = await db.loginThrottleBucket.findMany({
    where: { OR: keyFilters },
    select: { blockedUntil: true },
  });
  const blockedUntil = buckets.reduce<Date | null>((latest, bucket) => {
    if (!bucket.blockedUntil || bucket.blockedUntil <= now) return latest;
    return !latest || bucket.blockedUntil > latest ? bucket.blockedUntil : latest;
  }, null);

  return {
    blocked: Boolean(blockedUntil),
    retryAfterSeconds: blockedUntil
      ? Math.max(1, Math.ceil((blockedUntil.getTime() - now.getTime()) / 1000))
      : 0,
  };
}

export async function recordFailedLoginAttempt(
  keys: LoginThrottleKeys,
  now = new Date(),
): Promise<LoginThrottleState> {
  const expiresAt = new Date(now.getTime() + WINDOW_MS);

  return db.$transaction(async (transaction) => {
    const identifier = await incrementBucket(
      transaction,
      "identifier",
      keys.identifierHash,
      IDENTIFIER_FAILURE_LIMIT,
      now,
      expiresAt,
    );
    const network = keys.networkHash
      ? await incrementBucket(
          transaction,
          "network",
          keys.networkHash,
          NETWORK_FAILURE_LIMIT,
          now,
          expiresAt,
        )
      : null;
    const blockedUntil = [identifier.blockedUntil, network?.blockedUntil]
      .filter((value): value is Date => Boolean(value && value > now))
      .sort((left, right) => right.getTime() - left.getTime())[0] ?? null;

    return {
      blocked: Boolean(blockedUntil),
      retryAfterSeconds: blockedUntil
        ? Math.max(1, Math.ceil((blockedUntil.getTime() - now.getTime()) / 1000))
        : 0,
    };
  });
}

export function clearSuccessfulLoginThrottle(keys: LoginThrottleKeys) {
  return db.loginThrottleBucket.deleteMany({
    where: { scope: "identifier", keyHash: keys.identifierHash },
  });
}

export function cleanupExpiredLoginThrottleBuckets(now = new Date()) {
  return db.loginThrottleBucket.deleteMany({ where: { expiresAt: { lte: now } } });
}

export function getClientNetworkSource(request: Request) {
  const candidates = [
    request.headers.get("cf-connecting-ip"),
    request.headers.get("x-forwarded-for")?.split(",")[0],
    request.headers.get("x-real-ip"),
  ];
  return candidates.map((value) => value?.trim()).find(Boolean) ?? null;
}

function hashThrottleKey(scope: ThrottleScope, value: string) {
  return createHmac("sha256", getThrottleSecret())
    .update(`${scope}\0${value}`)
    .digest("hex");
}

function getThrottleSecret() {
  const secret = process.env.LOGIN_THROTTLE_SECRET ?? process.env.SESSION_SECRET;
  if (secret) return secret;
  if (process.env.NODE_ENV === "production") {
    throw new Error("LOGIN_THROTTLE_SECRET or SESSION_SECRET must be set in production.");
  }
  return "x-music-login-throttle-local-development-only";
}

async function incrementBucket(
  transaction: ThrottleClient,
  scope: ThrottleScope,
  keyHash: string,
  limit: number,
  now: Date,
  resetExpiresAt: Date,
) {
  const [bucket] = await transaction.$queryRaw<Array<{
    failureCount: number;
    blockedUntil: Date | null;
  }>>`
    INSERT INTO "LoginThrottleBucket" (
      "id", "scope", "keyHash", "failureCount", "windowStartedAt",
      "blockedUntil", "expiresAt", "createdAt", "updatedAt"
    ) VALUES (
      ${randomUUID()}, ${scope}, ${keyHash}, 1, ${now},
      ${limit <= 1 ? resetExpiresAt : null}, ${resetExpiresAt}, ${now}, ${now}
    )
    ON CONFLICT ("scope", "keyHash") DO UPDATE SET
      "failureCount" = CASE
        WHEN "LoginThrottleBucket"."expiresAt" <= ${now} THEN 1
        ELSE "LoginThrottleBucket"."failureCount" + 1
      END,
      "windowStartedAt" = CASE
        WHEN "LoginThrottleBucket"."expiresAt" <= ${now} THEN ${now}
        ELSE "LoginThrottleBucket"."windowStartedAt"
      END,
      "blockedUntil" = CASE
        WHEN "LoginThrottleBucket"."expiresAt" <= ${now} THEN NULL
        WHEN "LoginThrottleBucket"."failureCount" + 1 >= ${limit}
          THEN "LoginThrottleBucket"."expiresAt"
        ELSE "LoginThrottleBucket"."blockedUntil"
      END,
      "expiresAt" = CASE
        WHEN "LoginThrottleBucket"."expiresAt" <= ${now} THEN ${resetExpiresAt}
        ELSE "LoginThrottleBucket"."expiresAt"
      END,
      "updatedAt" = ${now}
    RETURNING "failureCount", "blockedUntil"
  `;
  return bucket;
}
