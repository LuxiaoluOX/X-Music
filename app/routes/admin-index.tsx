import type { Route } from "./+types/admin-index";
import { Link } from "react-router";
import { requireAuthenticatedUser, getEffectivePermissions } from "../lib/authorization.server";
import { db } from "../lib/db.server";

export function meta() {
  return [{ title: "Workspaces | X Music" }];
}

export async function loader({ request }: Route.LoaderArgs) {
  const user = await requireAuthenticatedUser(request);
  const platform = await db.workspace.findFirst({ where: { type: "PLATFORM" } });
  const effective = platform ? await getEffectivePermissions(user.id, platform.id) : null;
  const globalAccess = effective?.permissions.includes("platform.workspaces.view") ?? false;
  const workspaces = await db.workspace.findMany({
    where: globalAccess
      ? undefined
      : { memberships: { some: { userId: user.id, status: "ACTIVE" } } },
    include: {
      _count: { select: { memberships: { where: { status: "ACTIVE" } }, artists: true } },
    },
    orderBy: [{ type: "asc" }, { name: "asc" }],
  });
  const invitationCount = await db.workspaceMembership.count({
    where: { userId: user.id, status: "INVITED", invitationExpiresAt: { gt: new Date() } },
  });
  return { user: { displayName: user.displayName }, workspaces, invitationCount };
}

export default function AdminIndex({ loaderData }: Route.ComponentProps) {
  return (
    <main className="min-h-screen bg-[#050914] px-6 py-10 text-white sm:px-10">
      <div className="mx-auto max-w-6xl">
        <div className="flex flex-wrap items-end justify-between gap-6">
          <div>
            <Link className="text-sm text-white/45 hover:text-white" to="/">← Player</Link>
            <p className="mt-8 text-xs uppercase tracking-[0.3em] text-[#7fd1ff]">X Music administration</p>
            <h1 className="mt-3 text-4xl font-semibold tracking-tight">Choose a workspace</h1>
            <p className="mt-3 text-white/50">Welcome back, {loaderData.user.displayName}.</p>
          </div>
          <Link className="rounded-2xl border border-white/10 bg-white/5 px-5 py-3 text-sm hover:bg-white/10" to="/invitations">
            Invitations{loaderData.invitationCount ? ` (${loaderData.invitationCount})` : ""}
          </Link>
        </div>
        <section className="mt-10 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {loaderData.workspaces.map((workspace) => (
            <Link className="group rounded-[28px] border border-white/10 bg-white/[0.055] p-6 transition hover:-translate-y-1 hover:border-white/20 hover:bg-white/[0.08]" key={workspace.id} to={`/admin/${workspace.slug}`}>
              <div className="flex items-center justify-between gap-4">
                <span className="rounded-full bg-white/8 px-3 py-1 text-xs text-white/55">{workspace.type}</span>
                <span className="text-white/25 transition group-hover:text-white/70">↗</span>
              </div>
              <h2 className="mt-8 text-2xl font-medium">{workspace.name}</h2>
              <p className="mt-2 text-sm text-white/42">{workspace._count.memberships} members · {workspace.type === "PLATFORM" ? "All artists" : `${workspace._count.artists} artists`}</p>
            </Link>
          ))}
        </section>
        {loaderData.workspaces.length === 0 ? <p className="mt-16 rounded-3xl border border-dashed border-white/15 p-10 text-center text-white/45">You do not belong to an active workspace yet.</p> : null}
      </div>
    </main>
  );
}
