import "dotenv/config";

import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { mockTracks } from "../app/lib/mock-tracks";
import { hashPassword } from "../app/lib/password.server";
import { permissionsForSystemRole } from "../app/lib/permissions";

const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
  throw new Error("DATABASE_URL is not set. Copy .env.example to .env before running the seed.");
}

const adapter = new PrismaPg({ connectionString });
const prisma = new PrismaClient({ adapter });

async function main() {
  await prisma.auditLog.deleteMany();
  await prisma.membershipRole.deleteMany();
  await prisma.rolePermission.deleteMany();
  await prisma.workspaceRole.deleteMany();
  await prisma.workspaceArtist.deleteMany();
  await prisma.workspaceMembership.deleteMany();
  await prisma.workspace.deleteMany();
  await prisma.playlistItem.deleteMany();
  await prisma.playlist.deleteMany();
  await prisma.favorite.deleteMany();
  await prisma.playHistory.deleteMany();
  await prisma.user.deleteMany();
  await prisma.lyricLine.deleteMany();
  await prisma.track.deleteMany();
  await prisma.artist.deleteMany();

  const seededTracks = [];

  for (const track of mockTracks) {
    const seededTrack = await prisma.track.create({
      data: {
        title: track.title,
        artist: {
          connectOrCreate: {
            where: { name: track.artist },
            create: { name: track.artist },
          },
        },
        album: track.album,
        durationMs: track.durationMs,
        durationLabel: track.durationLabel,
        coverGradient: track.coverGradient,
        audioUrl: track.audioUrl,
        accent: track.accent,
        status: "PUBLISHED",
        publishedAt: new Date(),
        lyrics: {
          create: track.lyrics.map((line, index) => ({
            startMs: line.startMs,
            endMs: line.endMs,
            text: line.text,
            sortOrder: index,
          })),
        },
      },
    });

    seededTracks.push(seededTrack);
  }

  const demoUser = await prisma.user.create({
    data: {
      username: "demo",
      phone: "+8613800000000",
      email: "listener@example.com",
      passwordHash: await hashPassword("xmusic123"),
      displayName: "X Music Listener",
      status: "ACTIVE",
    },
  });

  await prisma.$transaction(async (transaction) => {
    const workspace = await transaction.workspace.create({
      data: {
        slug: "platform",
        name: "X Music Platform",
        type: "PLATFORM",
        createdById: demoUser.id,
      },
    });
    const systemRoles = [
      ["OWNER", "Owner", "Full control, including ownership and workspace deletion."],
      ["ADMIN", "Administrator", "Manages members, roles, settings, and content."],
      ["EDITOR", "Editor", "Creates, edits, and publishes music content."],
      ["VIEWER", "Viewer", "Read-only access to workspace content and analytics."],
    ] as const;
    let ownerRoleId = "";
    for (const [systemKey, name, description] of systemRoles) {
      const role = await transaction.workspaceRole.create({
        data: {
          workspaceId: workspace.id,
          name,
          description,
          kind: "SYSTEM",
          systemKey,
          permissions: {
            create: permissionsForSystemRole(systemKey, "PLATFORM").map((permissionKey) => ({ permissionKey })),
          },
        },
      });
      if (systemKey === "OWNER") ownerRoleId = role.id;
    }
    await transaction.workspaceMembership.create({
      data: {
        workspaceId: workspace.id,
        userId: demoUser.id,
        invitedById: demoUser.id,
        status: "ACTIVE",
        acceptedAt: new Date(),
        roles: { create: { roleId: ownerRoleId } },
      },
    });
  });

  if (seededTracks.length > 0) {
    await prisma.favorite.create({
      data: {
        userId: demoUser.id,
        trackId: seededTracks[0].id,
      },
    });

    await prisma.playHistory.create({
      data: {
        userId: demoUser.id,
        trackId: seededTracks[0].id,
        progressMs: 42_000,
        playCount: 3,
      },
    });

    await prisma.playlist.create({
      data: {
        ownerId: demoUser.id,
        name: "Night Drive",
        description: "A seeded playlist for local development.",
        items: {
          create: seededTracks.slice(0, 3).map((track, position) => ({
            trackId: track.id,
            position,
          })),
        },
      },
    });
  }
}

main()
  .then(async () => {
    await prisma.$disconnect();
  })
  .catch(async (error) => {
    console.error(error);
    await prisma.$disconnect();
    process.exit(1);
  });
