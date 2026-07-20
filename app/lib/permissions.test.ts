import { describe, expect, it } from "vitest";
import type { AuthorizationContext } from "./authorization";
import { requireArtistPermission } from "./authorization.server";
import {
  mergePermissionSets,
  permissionsForSystemRole,
  sanitizeCustomPermissions,
} from "./permissions";

describe("permission templates", () => {
  it("keeps owner-only permissions out of custom roles", () => {
    expect(sanitizeCustomPermissions([
      "workspace.view",
      "workspace.delete",
      "workspace.owner.transfer",
      "platform.accounts.suspend",
    ], "LABEL")).toEqual(["workspace.view"]);
  });

  it("only grants platform permissions inside the platform workspace", () => {
    expect(permissionsForSystemRole("ADMIN", "LABEL").some((key) => key.startsWith("platform."))).toBe(false);
    expect(permissionsForSystemRole("ADMIN", "PLATFORM")).toContain("platform.workspaces.create");
  });

  it("combines multiple role permission sets without duplicates or unknown keys", () => {
    expect(mergePermissionSets(
      ["workspace.view", "track.view"],
      ["track.view", "track.edit", "not.a.permission"],
    )).toEqual(["workspace.view", "track.view", "track.edit"]);
  });
});

describe("artist scope", () => {
  const base: AuthorizationContext = {
    user: { id: "user", displayName: "Editor", username: "editor" },
    workspace: { id: "workspace", slug: "label", name: "Label", type: "LABEL" },
    membershipId: "membership",
    permissions: ["artist.view", "artist.edit"],
    artistAccess: { viewed: "VIEW", managed: "MANAGE" },
    hasPlatformAccess: false,
  };

  it("allows reads with VIEW access and writes with MANAGE access", () => {
    expect(() => requireArtistPermission(base, "artist.view", "viewed")).not.toThrow();
    expect(() => requireArtistPermission(base, "artist.edit", "managed")).not.toThrow();
  });

  it("hides artists outside the workspace and blocks writes through VIEW access", () => {
    expect(() => requireArtistPermission(base, "artist.view", "missing")).toThrow();
    expect(() => requireArtistPermission(base, "artist.edit", "viewed")).toThrow();
  });

  it("treats platform access as a global artist scope", () => {
    expect(() => requireArtistPermission({ ...base, hasPlatformAccess: true }, "artist.edit", "missing")).not.toThrow();
  });
});
