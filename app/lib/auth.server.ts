import { db } from "./db.server";
import { hashPassword, verifyPassword } from "./password.server";

const INVALID_ACCOUNT_PASSWORD_HASH =
  "scrypt$c9f1e6e52c6d3e0a7b7b11d00f5ca9c1$41b451987c2362f46e4464959635181f1a766d6ab9dd37c30938ec9499cba784d057f57656d33b1ae123c68d7ee4a636afaa2476a4fa7ae0033424643f2b2681";

export async function authenticateUser(identifier: string, password: string) {
  const normalizedIdentifier = identifier.trim().toLowerCase();
  const normalizedPhone = normalizePhone(identifier);
  const user = await db.user.findFirst({
    where: {
      status: "ACTIVE",
      passwordHash: { not: null },
      OR: [
        { username: normalizedIdentifier },
        ...(normalizedPhone ? [{ phone: normalizedPhone }] : []),
      ],
    },
  });

  const passwordMatches = await verifyPassword(
    password,
    user?.passwordHash ?? INVALID_ACCOUNT_PASSWORD_HASH,
  );
  if (!user?.passwordHash || !passwordMatches) {
    return null;
  }

  return user;
}

export async function registerUser(input: {
  username: string;
  phone?: string;
  password: string;
  displayName: string;
}) {
  const username = input.username.trim().toLowerCase();
  const phone = input.phone ? normalizePhone(input.phone) : null;
  if (!/^[a-z0-9][a-z0-9_-]{2,29}$/.test(username)) {
    throw new RegistrationError("Use 3–30 lowercase letters, numbers, underscores, or dashes for the username.");
  }
  if (input.phone && !phone) throw new RegistrationError("Enter a valid international phone number.");
  if (input.password.length < 12 || input.password.length > 128) {
    throw new RegistrationError("Use a password between 12 and 128 characters.");
  }
  const existing = await db.user.findFirst({
    where: { OR: [{ username }, ...(phone ? [{ phone }] : [])] },
    select: { username: true, phone: true },
  });
  if (existing?.username === username) throw new RegistrationError("That username is already in use.");
  if (phone && existing?.phone === phone) throw new RegistrationError("That phone number is already in use.");

  return db.user.create({
    data: {
      username,
      phone,
      displayName: input.displayName.trim().slice(0, 60) || username,
      passwordHash: await hashPassword(input.password),
      status: "ACTIVE",
    },
  });
}

export async function mergeGuestLibrary(guestUserId: string, accountUserId: string) {
  if (guestUserId === accountUserId) return;

  await db.$transaction(async (transaction) => {
    const guest = await transaction.user.findUnique({ where: { id: guestUserId } });
    if (!guest || guest.username || guest.phone || guest.passwordHash) return;

    const [favorites, playHistory] = await Promise.all([
      transaction.favorite.findMany({ where: { userId: guestUserId } }),
      transaction.playHistory.findMany({ where: { userId: guestUserId } }),
    ]);

    if (favorites.length > 0) {
      await transaction.favorite.createMany({
        data: favorites.map((favorite) => ({
          userId: accountUserId,
          trackId: favorite.trackId,
          createdAt: favorite.createdAt,
        })),
        skipDuplicates: true,
      });
    }

    for (const history of playHistory) {
      const existing = await transaction.playHistory.findUnique({
        where: {
          userId_trackId: {
            userId: accountUserId,
            trackId: history.trackId,
          },
        },
      });

      if (!existing) {
        await transaction.playHistory.create({
          data: {
            userId: accountUserId,
            trackId: history.trackId,
            progressMs: history.progressMs,
            playCount: history.playCount,
            completed: history.completed,
            lastPlayedAt: history.lastPlayedAt,
          },
        });
        continue;
      }

      const guestIsNewer = history.lastPlayedAt > existing.lastPlayedAt;
      await transaction.playHistory.update({
        where: { id: existing.id },
        data: {
          playCount: existing.playCount + history.playCount,
          ...(guestIsNewer
            ? {
                progressMs: history.progressMs,
                completed: history.completed,
                lastPlayedAt: history.lastPlayedAt,
              }
            : {}),
        },
      });
    }

    await transaction.playlist.updateMany({
      where: { ownerId: guestUserId },
      data: { ownerId: accountUserId },
    });
    await transaction.user.delete({ where: { id: guestUserId } });
  });
}

export function normalizePhone(value: string) {
  const normalized = value.trim().replace(/[\s()-]/g, "");
  return /^\+?[1-9]\d{6,14}$/.test(normalized) ? normalized : null;
}

export function safeReturnTo(value: string | null, fallback = "/") {
  return value && value.startsWith("/") && !value.startsWith("//") ? value : fallback;
}

export class RegistrationError extends Error {}
