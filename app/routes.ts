import { type RouteConfig, index, route } from "@react-router/dev/routes";

export default [
  index("routes/home.tsx"),
  route("health", "routes/health.tsx"),
  route("login", "routes/login.tsx"),
  route("register", "routes/register.tsx"),
  route("logout", "routes/logout.tsx"),
  route("invitations", "routes/invitations.tsx"),
  route("admin", "routes/admin-index.tsx"),
  route("admin/:workspaceSlug", "routes/admin-workspace.tsx", [
    index("routes/admin-dashboard.tsx"),
    route("members", "routes/admin-members.tsx"),
    route("roles", "routes/admin-roles.tsx"),
    route("roles/:roleId", "routes/admin-role-detail.tsx"),
    route("artists", "routes/admin-artists.tsx"),
    route("audit", "routes/admin-audit.tsx"),
    route("workspaces", "routes/admin-platform-workspaces.tsx"),
    route("accounts", "routes/admin-platform-accounts.tsx"),
  ]),
] satisfies RouteConfig;
