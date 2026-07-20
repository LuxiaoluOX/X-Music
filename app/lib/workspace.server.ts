import type { ArtistAccess, Prisma, SystemRoleKey, WorkspaceType } from "@prisma/client";
import { db } from "./db.server";
import { auditRequestMetadata } from "./authorization.server";
import { normalizePhone } from "./auth.server";
import {
  permissionsForSystemRole,
  sanitizeCustomPermissions,
  type PermissionKey,
} from "./permissions";

type Transaction = Prisma.TransactionClient;

const SYSTEM_ROLES: Array<{ key: SystemRoleKey; name: string; description: string }> = [
  { key: "OWNER", name: "Owner", description: "Full control, including ownership and workspace deletion." },
  { key: "ADMIN", name: "Administrator", description: "Manages members, roles, settings, and content." },
  { key: "EDITOR", name: "Editor", description: "Creates, edits, and publishes music content." },
  { key: "VIEWER", name: "Viewer", description: "Read-only access to workspace content and analytics." },
];

export async function createSystemRoles(tx: Transaction, workspaceId: string, workspaceType: WorkspaceType) {
  const roles = new Map<SystemRoleKey, string>();
  for (const template of SYSTEM_ROLES) {
    const role = await tx.workspaceRole.create({
      data: {
        workspaceId,
        name: template.name,
        description: template.description,
        kind: "SYSTEM",
        systemKey: template.key,
        permissions: {
          create: permissionsForSystemRole(template.key, workspaceType).map((permissionKey) => ({ permissionKey })),
        },
      },
    });
    roles.set(template.key, role.id);
  }
  return roles;
}

export async function createWorkspaceWithOwner(input: {
  actorId: string;
  ownerUserId: string;
  name: string;
  slug: string;
  type: WorkspaceType;
  artistId?: string;
  request: Request;
}) {
  return db.$transaction(async (tx) => {
    if (input.type === "PLATFORM") {
      const existing = await tx.workspace.findFirst({ where: { type: "PLATFORM" } });
      if (existing) throw new WorkspaceServiceError("A platform workspace already exists.");
    }
    const workspace = await tx.workspace.create({
      data: {
        name: input.name.trim(),
        slug: normalizeSlug(input.slug),
        type: input.type,
        createdById: input.actorId,
      },
    });
    const roles = await createSystemRoles(tx, workspace.id, workspace.type);
    if (workspace.type === "ARTIST") {
      if (!input.artistId) throw new WorkspaceServiceError("Choose the artist managed by this artist workspace.");
      const artist = await tx.artist.findUnique({ where: { id: input.artistId } });
      if (!artist) throw new WorkspaceServiceError("Artist not found.");
      await tx.workspaceArtist.create({
        data: { workspaceId: workspace.id, artistId: artist.id, access: "MANAGE" },
      });
    }
    const membership = await tx.workspaceMembership.create({
      data: {
        workspaceId: workspace.id,
        userId: input.ownerUserId,
        invitedById: input.actorId,
        status: "ACTIVE",
        acceptedAt: new Date(),
        roles: { create: { roleId: roles.get("OWNER")! } },
      },
    });
    await tx.auditLog.create({
      data: {
        workspaceId: workspace.id,
        actorId: input.actorId,
        action: "workspace.created",
        targetType: "Workspace",
        targetId: workspace.id,
        afterState: { name: workspace.name, slug: workspace.slug, type: workspace.type, ownerUserId: input.ownerUserId },
        ...auditRequestMetadata(input.request),
      },
    });
    return { workspace, membership };
  });
}

export async function inviteWorkspaceMember(input: {
  workspaceId: string;
  actorId: string;
  identifier: string;
  roleIds: string[];
  request: Request;
}) {
  const normalizedUsername = input.identifier.trim().toLowerCase();
  const phone = normalizePhone(input.identifier);
  return db.$transaction(async (tx) => {
    const user = await tx.user.findFirst({
      where: {
        status: "ACTIVE",
        passwordHash: { not: null },
        OR: [{ username: normalizedUsername }, ...(phone ? [{ phone }] : [])],
      },
    });
    if (!user) throw new WorkspaceServiceError("No active account matches that exact username or phone number.");
    const roles = await tx.workspaceRole.findMany({
      where: { id: { in: [...new Set(input.roleIds)] }, workspaceId: input.workspaceId },
    });
    if (roles.length === 0 || roles.length !== new Set(input.roleIds).size) {
      throw new WorkspaceServiceError("Select at least one valid workspace role.");
    }
    const existing = await tx.workspaceMembership.findUnique({
      where: { workspaceId_userId: { workspaceId: input.workspaceId, userId: user.id } },
    });
    if (existing?.status === "ACTIVE") throw new WorkspaceServiceError("This account is already a member.");

    const membership = existing
      ? await tx.workspaceMembership.update({
          where: { id: existing.id },
          data: {
            status: "INVITED",
            invitedById: input.actorId,
            invitedAt: new Date(),
            invitationExpiresAt: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000),
            acceptedAt: null,
            suspendedAt: null,
            roles: { deleteMany: {}, create: roles.map((role) => ({ roleId: role.id })) },
          },
        })
      : await tx.workspaceMembership.create({
          data: {
            workspaceId: input.workspaceId,
            userId: user.id,
            invitedById: input.actorId,
            status: "INVITED",
            invitationExpiresAt: new Date(Date.now() + 14 * 24 * 60 * 60 * 1000),
            roles: { create: roles.map((role) => ({ roleId: role.id })) },
          },
        });
    await tx.auditLog.create({
      data: {
        workspaceId: input.workspaceId,
        actorId: input.actorId,
        action: "member.invited",
        targetType: "WorkspaceMembership",
        targetId: membership.id,
        afterState: { userId: user.id, roleIds: roles.map((role) => role.id) },
        ...auditRequestMetadata(input.request),
      },
    });
    return membership;
  });
}

export async function respondToInvitation(input: {
  membershipId: string;
  userId: string;
  accept: boolean;
  request: Request;
}) {
  return db.$transaction(async (tx) => {
    const membership = await tx.workspaceMembership.findFirst({
      where: { id: input.membershipId, userId: input.userId, status: "INVITED" },
    });
    if (!membership) throw new WorkspaceServiceError("Invitation not found.");
    if (membership.invitationExpiresAt && membership.invitationExpiresAt <= new Date()) {
      throw new WorkspaceServiceError("This invitation has expired.");
    }
    if (!input.accept) {
      await tx.auditLog.create({
        data: {
          workspaceId: membership.workspaceId,
          actorId: input.userId,
          action: "member.invitation_declined",
          targetType: "WorkspaceMembership",
          targetId: membership.id,
          ...auditRequestMetadata(input.request),
        },
      });
      await tx.workspaceMembership.delete({ where: { id: membership.id } });
      return null;
    }
    const active = await tx.workspaceMembership.update({
      where: { id: membership.id },
      data: { status: "ACTIVE", acceptedAt: new Date(), invitationExpiresAt: null },
    });
    await tx.auditLog.create({
      data: {
        workspaceId: membership.workspaceId,
        actorId: input.userId,
        action: "member.invitation_accepted",
        targetType: "WorkspaceMembership",
        targetId: membership.id,
        ...auditRequestMetadata(input.request),
      },
    });
    return active;
  });
}

export async function createCustomRole(input: {
  workspaceId: string;
  workspaceType: WorkspaceType;
  actorId: string;
  name: string;
  description?: string;
  permissions: string[];
  request: Request;
}) {
  const permissions = sanitizeCustomPermissions(input.permissions, input.workspaceType);
  return db.$transaction(async (tx) => {
    const role = await tx.workspaceRole.create({
      data: {
        workspaceId: input.workspaceId,
        name: input.name.trim(),
        description: input.description?.trim() || null,
        kind: "CUSTOM",
        permissions: { create: permissions.map((permissionKey) => ({ permissionKey })) },
      },
      include: { permissions: true },
    });
    await tx.auditLog.create({
      data: {
        workspaceId: input.workspaceId,
        actorId: input.actorId,
        action: "role.created",
        targetType: "WorkspaceRole",
        targetId: role.id,
        afterState: { name: role.name, permissions },
        ...auditRequestMetadata(input.request),
      },
    });
    return role;
  });
}

export async function updateCustomRole(input: {
  workspaceId: string;
  workspaceType: WorkspaceType;
  roleId: string;
  actorId: string;
  name: string;
  description?: string;
  permissions: string[];
  request: Request;
}) {
  const permissions = sanitizeCustomPermissions(input.permissions, input.workspaceType);
  return db.$transaction(async (tx) => {
    const before = await tx.workspaceRole.findFirst({
      where: { id: input.roleId, workspaceId: input.workspaceId, kind: "CUSTOM" },
      include: { permissions: true },
    });
    if (!before) throw new WorkspaceServiceError("Custom role not found.");
    const role = await tx.workspaceRole.update({
      where: { id: before.id },
      data: {
        name: input.name.trim(),
        description: input.description?.trim() || null,
        permissions: { deleteMany: {}, create: permissions.map((permissionKey) => ({ permissionKey })) },
      },
      include: { permissions: true },
    });
    await tx.auditLog.create({
      data: {
        workspaceId: input.workspaceId,
        actorId: input.actorId,
        action: "role.updated",
        targetType: "WorkspaceRole",
        targetId: role.id,
        beforeState: { name: before.name, permissions: before.permissions.map((item) => item.permissionKey) },
        afterState: { name: role.name, permissions },
        ...auditRequestMetadata(input.request),
      },
    });
    return role;
  });
}

export async function updateMembership(input: {
  workspaceId: string;
  membershipId: string;
  actorId: string;
  roleIds: string[];
  status: "ACTIVE" | "SUSPENDED";
  request: Request;
}) {
  return db.$transaction(async (tx) => {
    const before = await tx.workspaceMembership.findFirst({
      where: { id: input.membershipId, workspaceId: input.workspaceId },
      include: { roles: { include: { role: true } } },
    });
    if (!before) throw new WorkspaceServiceError("Member not found.");
    const roles = await tx.workspaceRole.findMany({
      where: { id: { in: [...new Set(input.roleIds)] }, workspaceId: input.workspaceId },
    });
    if (roles.length === 0 || roles.length !== new Set(input.roleIds).size) {
      throw new WorkspaceServiceError("Select at least one valid role.");
    }
    const wasOwner = before.roles.some((assignment) => assignment.role.systemKey === "OWNER");
    const remainsOwner = input.status === "ACTIVE" && roles.some((role) => role.systemKey === "OWNER");
    if (wasOwner && !remainsOwner) {
      const otherOwners = await tx.workspaceMembership.count({
        where: {
          workspaceId: input.workspaceId,
          status: "ACTIVE",
          id: { not: before.id },
          roles: { some: { role: { systemKey: "OWNER" } } },
        },
      });
      if (otherOwners === 0) throw new WorkspaceServiceError("A workspace must keep at least one active owner.");
    }
    const membership = await tx.workspaceMembership.update({
      where: { id: before.id },
      data: {
        status: input.status,
        suspendedAt: input.status === "SUSPENDED" ? new Date() : null,
        roles: { deleteMany: {}, create: roles.map((role) => ({ roleId: role.id })) },
      },
      include: { roles: { include: { role: true } } },
    });
    await tx.auditLog.create({
      data: {
        workspaceId: input.workspaceId,
        actorId: input.actorId,
        action: "member.updated",
        targetType: "WorkspaceMembership",
        targetId: membership.id,
        beforeState: { status: before.status, roleIds: before.roles.map((item) => item.roleId) },
        afterState: { status: membership.status, roleIds: roles.map((role) => role.id) },
        ...auditRequestMetadata(input.request),
      },
    });
    return membership;
  });
}

export async function deleteCustomRole(input: {
  workspaceId: string;
  roleId: string;
  actorId: string;
  request: Request;
}) {
  return db.$transaction(async (tx) => {
    const role = await tx.workspaceRole.findFirst({
      where: { id: input.roleId, workspaceId: input.workspaceId, kind: "CUSTOM" },
      include: { _count: { select: { members: true } } },
    });
    if (!role) throw new WorkspaceServiceError("Custom role not found.");
    if (role._count.members > 0) throw new WorkspaceServiceError("Replace this role on every member and invitation before deleting it.");
    await tx.workspaceRole.delete({ where: { id: role.id } });
    await tx.auditLog.create({
      data: {
        workspaceId: input.workspaceId,
        actorId: input.actorId,
        action: "role.deleted",
        targetType: "WorkspaceRole",
        targetId: role.id,
        beforeState: { name: role.name },
        ...auditRequestMetadata(input.request),
      },
    });
  });
}

export async function setWorkspaceArtistAccess(input: {
  workspaceId: string;
  actorId: string;
  artistId: string;
  access: ArtistAccess | "REMOVE";
  request: Request;
}) {
  return db.$transaction(async (tx) => {
    const workspace = await tx.workspace.findUnique({ where: { id: input.workspaceId } });
    if (!workspace) throw new WorkspaceServiceError("Workspace not found.");
    const existing = await tx.workspaceArtist.findUnique({
      where: { workspaceId_artistId: { workspaceId: input.workspaceId, artistId: input.artistId } },
    });
    if (input.access === "REMOVE") {
      if (workspace.type === "ARTIST") throw new WorkspaceServiceError("An artist workspace must keep its artist assignment.");
      if (existing) await tx.workspaceArtist.delete({ where: { workspaceId_artistId: { workspaceId: input.workspaceId, artistId: input.artistId } } });
    } else {
      if (workspace.type === "ARTIST") {
        const other = await tx.workspaceArtist.findFirst({ where: { workspaceId: input.workspaceId, artistId: { not: input.artistId } } });
        if (other) throw new WorkspaceServiceError("An artist workspace can only manage one artist.");
      }
      await tx.workspaceArtist.upsert({
        where: { workspaceId_artistId: { workspaceId: input.workspaceId, artistId: input.artistId } },
        create: { workspaceId: input.workspaceId, artistId: input.artistId, access: input.access },
        update: { access: input.access },
      });
    }
    await tx.auditLog.create({
      data: {
        workspaceId: input.workspaceId,
        actorId: input.actorId,
        action: input.access === "REMOVE" ? "artist.unlinked" : "artist.access_updated",
        targetType: "Artist",
        targetId: input.artistId,
        beforeState: existing ? { access: existing.access } : undefined,
        afterState: input.access === "REMOVE" ? undefined : { access: input.access },
        ...auditRequestMetadata(input.request),
      },
    });
  });
}

export function normalizeSlug(value: string) {
  const slug = value.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  if (slug.length < 2 || slug.length > 48) throw new WorkspaceServiceError("Use a slug between 2 and 48 characters.");
  return slug;
}

export class WorkspaceServiceError extends Error {}

export function permissionStrings(values: FormDataEntryValue[]) {
  return values.filter((value): value is string => typeof value === "string") as PermissionKey[];
}
