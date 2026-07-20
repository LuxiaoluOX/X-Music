import { data, redirect } from "react-router";
import { db } from "./db.server";
import type { AuthorizationContext } from "./authorization";
import { mergePermissionSets, type PermissionKey } from "./permissions";
import { getSessionUser } from "./session.server";

export async function requireAuthenticatedUser(request: Request) {
  const user = await getSessionUser(request);
  if (!user?.passwordHash) {
    const url = new URL(request.url);
    throw redirect(`/login?returnTo=${encodeURIComponent(url.pathname + url.search)}`);
  }
  if (user.status !== "ACTIVE") {
    throw data("This account is suspended.", { status: 403 });
  }
  return user;
}

export async function getEffectivePermissions(userId: string, workspaceId: string) {
  const memberships = await db.workspaceMembership.findMany({
    where: {
      userId,
      status: "ACTIVE",
      OR: [
        { workspaceId },
        { workspace: { type: "PLATFORM" } },
      ],
    },
    include: {
      workspace: true,
      roles: { include: { role: { include: { permissions: true } } } },
    },
  });

  const permissionSets: string[][] = [];
  for (const membership of memberships) {
    for (const assignment of membership.roles) {
      permissionSets.push(assignment.role.permissions.map((permission) => permission.permissionKey));
    }
  }
  return { permissions: mergePermissionSets(...permissionSets), memberships };
}

export async function requireWorkspaceAccess(request: Request, workspaceSlug: string): Promise<AuthorizationContext> {
  const user = await requireAuthenticatedUser(request);
  const workspace = await db.workspace.findUnique({
    where: { slug: workspaceSlug },
    include: { artists: true },
  });
  if (!workspace) throw data("Workspace not found.", { status: 404 });

  const effective = await getEffectivePermissions(user.id, workspace.id);
  const targetMembership = effective.memberships.find((item) => item.workspaceId === workspace.id) ?? null;
  const platformMembership = effective.memberships.find((item) => item.workspace.type === "PLATFORM") ?? null;
  const hasPlatformAccess = Boolean(platformMembership);
  if (!targetMembership && !effective.permissions.includes("platform.workspaces.view")) {
    throw data("You do not have access to this workspace.", { status: 403 });
  }

  return {
    user: { id: user.id, displayName: user.displayName, username: user.username },
    workspace: { id: workspace.id, slug: workspace.slug, name: workspace.name, type: workspace.type },
    membershipId: targetMembership?.id ?? null,
    permissions: effective.permissions,
    artistAccess: Object.fromEntries(workspace.artists.map((item) => [item.artistId, item.access])),
    hasPlatformAccess,
  };
}

export function requirePermission(context: AuthorizationContext, permission: PermissionKey) {
  if (!context.permissions.includes(permission)) {
    throw data("You do not have permission to perform this action.", { status: 403 });
  }
}

export function requireArtistPermission(
  context: AuthorizationContext,
  permission: PermissionKey,
  artistId: string,
) {
  requirePermission(context, permission);
  if (context.hasPlatformAccess || context.workspace.type === "PLATFORM") return;
  const granted = context.artistAccess[artistId];
  const requiresManage = !permission.endsWith(".view") && permission !== "analytics.view";
  if (!granted || (requiresManage && granted !== "MANAGE")) {
    throw data("Artist not found.", { status: 404 });
  }
}

export function requireSameOrigin(request: Request) {
  if (["GET", "HEAD", "OPTIONS"].includes(request.method)) return;
  const origin = request.headers.get("Origin");
  const expected = new URL(request.url).origin;
  if (!origin || origin !== expected) {
    throw data("Invalid request origin.", { status: 403 });
  }
}

export function auditRequestMetadata(request: Request) {
  return {
    ipAddress: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null,
    userAgent: request.headers.get("user-agent")?.slice(0, 500) ?? null,
  };
}
