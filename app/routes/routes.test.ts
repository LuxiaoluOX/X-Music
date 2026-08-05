import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";

interface ManifestRoute {
  id: string;
  file: string;
  path?: string;
  index?: boolean;
  children?: ManifestRoute[];
}

function readRouteManifest() {
  const output = execFileSync(
    process.execPath,
    ["node_modules/@react-router/dev/bin.cjs", "routes", "--json"],
    { cwd: process.cwd(), encoding: "utf8" },
  );
  return JSON.parse(output) as ManifestRoute[];
}

function flattenRoutes(
  routes: ManifestRoute[],
  parentId: string | null = null,
): Array<Pick<ManifestRoute, "file" | "id" | "index" | "path"> & { parentId: string | null }> {
  return routes.flatMap((route) => [
    {
      id: route.id,
      file: route.file,
      index: route.index,
      path: route.path,
      parentId,
    },
    ...flattenRoutes(route.children ?? [], route.id),
  ]);
}

describe("file-system route manifest", () => {
  it("preserves the existing route paths and layout hierarchy", () => {
    const [root] = readRouteManifest();
    expect(root).toMatchObject({ id: "root", path: "", file: "root.tsx" });

    const routes = flattenRoutes(root.children ?? [], root.id);
    expect(routes).toHaveLength(17);
    expect(routes).toEqual(expect.arrayContaining([
      { id: "routes/_index", file: "routes/_index/route.tsx", index: true, path: undefined, parentId: "root" },
      { id: "routes/admin.$workspaceSlug", file: "routes/admin.$workspaceSlug/route.tsx", index: undefined, path: "admin/:workspaceSlug", parentId: "root" },
      { id: "routes/admin.$workspaceSlug._index", file: "routes/admin.$workspaceSlug._index/route.tsx", index: true, path: undefined, parentId: "routes/admin.$workspaceSlug" },
      { id: "routes/admin.$workspaceSlug.accounts", file: "routes/admin.$workspaceSlug.accounts/route.tsx", index: undefined, path: "accounts", parentId: "routes/admin.$workspaceSlug" },
      { id: "routes/admin.$workspaceSlug.artists", file: "routes/admin.$workspaceSlug.artists/route.tsx", index: undefined, path: "artists", parentId: "routes/admin.$workspaceSlug" },
      { id: "routes/admin.$workspaceSlug.audit", file: "routes/admin.$workspaceSlug.audit/route.tsx", index: undefined, path: "audit", parentId: "routes/admin.$workspaceSlug" },
      { id: "routes/admin.$workspaceSlug.members", file: "routes/admin.$workspaceSlug.members/route.tsx", index: undefined, path: "members", parentId: "routes/admin.$workspaceSlug" },
      { id: "routes/admin.$workspaceSlug.roles", file: "routes/admin.$workspaceSlug.roles/route.tsx", index: undefined, path: "roles", parentId: "routes/admin.$workspaceSlug" },
      { id: "routes/admin.$workspaceSlug.roles_.$roleId", file: "routes/admin.$workspaceSlug.roles_.$roleId/route.tsx", index: undefined, path: "roles/:roleId", parentId: "routes/admin.$workspaceSlug" },
      { id: "routes/admin.$workspaceSlug.workspaces", file: "routes/admin.$workspaceSlug.workspaces/route.tsx", index: undefined, path: "workspaces", parentId: "routes/admin.$workspaceSlug" },
      { id: "routes/admin_", file: "routes/admin_/route.tsx", index: undefined, path: "admin", parentId: "root" },
      { id: "routes/health", file: "routes/health/route.ts", index: undefined, path: "health", parentId: "root" },
      { id: "routes/invitations", file: "routes/invitations/route.tsx", index: undefined, path: "invitations", parentId: "root" },
      { id: "routes/login", file: "routes/login/route.tsx", index: undefined, path: "login", parentId: "root" },
      { id: "routes/logout", file: "routes/logout/route.tsx", index: undefined, path: "logout", parentId: "root" },
      { id: "routes/playback-session", file: "routes/playback-session/route.ts", index: undefined, path: "playback-session", parentId: "root" },
      { id: "routes/register", file: "routes/register/route.tsx", index: undefined, path: "register", parentId: "root" },
    ]));
    expect(routes.every(({ file }) => !/\.(test|spec)\.[jt]sx?$/.test(file))).toBe(true);
  });
});
