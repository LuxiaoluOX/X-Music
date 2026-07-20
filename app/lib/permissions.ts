export const permissionCatalog = {
  "platform.workspaces.view": { group: "Platform", label: "View workspaces" },
  "platform.workspaces.create": { group: "Platform", label: "Create workspaces", highRisk: true },
  "platform.workspaces.update": { group: "Platform", label: "Manage workspaces", highRisk: true },
  "platform.workspaces.archive": { group: "Platform", label: "Archive workspaces", highRisk: true },
  "platform.accounts.view": { group: "Platform", label: "View accounts" },
  "platform.accounts.suspend": { group: "Platform", label: "Suspend accounts", highRisk: true },
  "platform.artists.create": { group: "Platform", label: "Create artists" },
  "platform.artists.link": { group: "Platform", label: "Link artists to workspaces", highRisk: true },
  "platform.audit.view": { group: "Platform", label: "View platform audit log" },
  "workspace.view": { group: "Workspace", label: "View workspace" },
  "workspace.update": { group: "Workspace", label: "Update workspace" },
  "workspace.delete": { group: "Workspace", label: "Delete workspace", highRisk: true, ownerOnly: true },
  "workspace.owner.transfer": { group: "Workspace", label: "Transfer ownership", highRisk: true, ownerOnly: true },
  "member.view": { group: "Members", label: "View members" },
  "member.invite": { group: "Members", label: "Invite members" },
  "member.manage": { group: "Members", label: "Manage members", highRisk: true },
  "role.view": { group: "Roles", label: "View roles" },
  "role.manage": { group: "Roles", label: "Manage custom roles", highRisk: true },
  "workspace.settings.update": { group: "Workspace", label: "Update workspace settings", highRisk: true },
  "artist.view": { group: "Content", label: "View artists" },
  "artist.edit": { group: "Content", label: "Edit artists" },
  "track.view": { group: "Content", label: "View tracks" },
  "track.create": { group: "Content", label: "Create tracks" },
  "track.edit": { group: "Content", label: "Edit tracks" },
  "track.delete": { group: "Content", label: "Delete tracks", highRisk: true },
  "track.publish": { group: "Content", label: "Publish tracks" },
  "lyrics.view": { group: "Content", label: "View lyrics" },
  "lyrics.edit": { group: "Content", label: "Edit lyrics" },
  "lyrics.publish": { group: "Content", label: "Publish lyrics" },
  "playlist.view": { group: "Content", label: "View curated playlists" },
  "playlist.edit": { group: "Content", label: "Edit curated playlists" },
  "playlist.publish": { group: "Content", label: "Publish curated playlists" },
  "analytics.view": { group: "Analytics", label: "View analytics" },
  "analytics.export": { group: "Analytics", label: "Export analytics", highRisk: true },
  "audit.view": { group: "Security", label: "View audit log" },
} as const;

export type PermissionKey = keyof typeof permissionCatalog;

export const allPermissionKeys = Object.keys(permissionCatalog) as PermissionKey[];
export const platformPermissionKeys = allPermissionKeys.filter((key) => key.startsWith("platform."));
export const workspacePermissionKeys = allPermissionKeys.filter((key) => !key.startsWith("platform."));
export const ownerOnlyPermissionKeys = allPermissionKeys.filter((key) => "ownerOnly" in permissionCatalog[key] && permissionCatalog[key].ownerOnly === true);

const readPermissions: PermissionKey[] = [
  "workspace.view",
  "member.view",
  "role.view",
  "artist.view",
  "track.view",
  "lyrics.view",
  "playlist.view",
  "analytics.view",
];

const editorPermissions: PermissionKey[] = [
  ...readPermissions,
  "artist.edit",
  "track.create",
  "track.edit",
  "track.publish",
  "lyrics.edit",
  "lyrics.publish",
  "playlist.edit",
  "playlist.publish",
];

const adminPermissions = workspacePermissionKeys.filter((key) => !ownerOnlyPermissionKeys.includes(key));

export function permissionsForSystemRole(
  systemKey: "OWNER" | "ADMIN" | "EDITOR" | "VIEWER",
  workspaceType: "PLATFORM" | "LABEL" | "ARTIST",
): PermissionKey[] {
  const base = systemKey === "OWNER"
    ? workspacePermissionKeys
    : systemKey === "ADMIN"
      ? adminPermissions
      : systemKey === "EDITOR"
        ? editorPermissions
        : readPermissions;

  if (workspaceType !== "PLATFORM") return [...base];
  if (systemKey === "OWNER" || systemKey === "ADMIN") return [...base, ...platformPermissionKeys];
  if (systemKey === "EDITOR") {
    return [...base, "platform.workspaces.view", "platform.artists.create", "platform.artists.link"];
  }
  return [...base, "platform.workspaces.view", "platform.accounts.view", "platform.audit.view"];
}

export function sanitizeCustomPermissions(keys: string[], workspaceType: "PLATFORM" | "LABEL" | "ARTIST") {
  const unique = [...new Set(keys)].filter((key): key is PermissionKey => key in permissionCatalog);
  return unique.filter((key) => {
    if (ownerOnlyPermissionKeys.includes(key)) return false;
    if (workspaceType !== "PLATFORM" && key.startsWith("platform.")) return false;
    return true;
  });
}

export function isPermissionKey(value: string): value is PermissionKey {
  return value in permissionCatalog;
}

export function mergePermissionSets(...sets: Iterable<string>[]) {
  const merged = new Set<PermissionKey>();
  for (const set of sets) {
    for (const value of set) if (isPermissionKey(value)) merged.add(value);
  }
  return [...merged];
}
