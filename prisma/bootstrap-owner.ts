import "dotenv/config";

import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { permissionsForSystemRole } from "../app/lib/permissions";

const identifier = process.argv[2]?.trim().toLowerCase();
const connectionString = process.env.DATABASE_URL;

if (!connectionString) throw new Error("DATABASE_URL is not set.");
if (!identifier) throw new Error("Usage: npm run auth:bootstrap-owner -- <username>");

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });

async function main() {
  const user = await prisma.user.findUnique({ where: { username: identifier } });
  if (!user?.passwordHash || user.status !== "ACTIVE") throw new Error("The username must belong to an active registered account.");

  await prisma.$transaction(async (tx) => {
    let workspace = await tx.workspace.findFirst({ where: { type: "PLATFORM" } });
    if (!workspace) {
      workspace = await tx.workspace.create({ data: { slug: "platform", name: "X Music Platform", type: "PLATFORM", createdById: user.id } });
      for (const [systemKey, name, description] of [
        ["OWNER", "Owner", "Full control, including ownership and workspace deletion."],
        ["ADMIN", "Administrator", "Manages members, roles, settings, and content."],
        ["EDITOR", "Editor", "Creates, edits, and publishes music content."],
        ["VIEWER", "Viewer", "Read-only access to workspace content and analytics."],
      ] as const) {
        await tx.workspaceRole.create({ data: { workspaceId: workspace.id, name, description, kind: "SYSTEM", systemKey, permissions: { create: permissionsForSystemRole(systemKey, "PLATFORM").map((permissionKey) => ({ permissionKey })) } } });
      }
    }
    const ownerRole = await tx.workspaceRole.findUnique({ where: { workspaceId_systemKey: { workspaceId: workspace.id, systemKey: "OWNER" } } });
    if (!ownerRole) throw new Error("The platform Owner role is missing.");
    const membership = await tx.workspaceMembership.upsert({
      where: { workspaceId_userId: { workspaceId: workspace.id, userId: user.id } },
      create: { workspaceId: workspace.id, userId: user.id, invitedById: user.id, status: "ACTIVE", acceptedAt: new Date() },
      update: { status: "ACTIVE", acceptedAt: new Date(), suspendedAt: null, invitationExpiresAt: null },
    });
    await tx.membershipRole.upsert({
      where: { membershipId_roleId: { membershipId: membership.id, roleId: ownerRole.id } },
      create: { membershipId: membership.id, roleId: ownerRole.id },
      update: {},
    });
    await tx.auditLog.create({ data: { workspaceId: workspace.id, actorId: user.id, action: "platform.owner_bootstrapped", targetType: "User", targetId: user.id } });
  });
  console.log(`Platform ownership granted to @${identifier}.`);
}

main().finally(() => prisma.$disconnect());
