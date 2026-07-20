import { createContext } from "react-router";
import type { PermissionKey } from "./permissions";

export type AuthorizationContext = {
  user: {
    id: string;
    displayName: string;
    username: string | null;
  };
  workspace: {
    id: string;
    slug: string;
    name: string;
    type: "PLATFORM" | "LABEL" | "ARTIST";
  };
  membershipId: string | null;
  permissions: PermissionKey[];
  artistAccess: Record<string, "VIEW" | "MANAGE">;
  hasPlatformAccess: boolean;
};

export const authorizationContext = createContext<AuthorizationContext | null>(null);

export function can(context: AuthorizationContext, permission: PermissionKey) {
  return context.permissions.includes(permission);
}
