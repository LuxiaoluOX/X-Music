import type { Route } from "./+types/admin-platform-workspaces";
import { data, useFetcher } from "react-router";
import { authorizationContext } from "../lib/authorization";
import { requirePermission, requireSameOrigin } from "../lib/authorization.server";
import { db } from "../lib/db.server";
import { normalizePhone } from "../lib/auth.server";
import { createWorkspaceWithOwner, WorkspaceServiceError } from "../lib/workspace.server";

export async function loader({ context }: Route.LoaderArgs) {
  const auth = context.get(authorizationContext)!;
  requirePermission(auth, "platform.workspaces.view");
  const [workspaces, artists] = await Promise.all([
    db.workspace.findMany({ include: { _count: { select: { memberships: true, artists: true } } }, orderBy: [{ type: "asc" }, { name: "asc" }] }),
    db.artist.findMany({ select: { id: true, name: true }, orderBy: { name: "asc" } }),
  ]);
  return { auth, workspaces, artists };
}

export async function action({ request, context }: Route.ActionArgs) {
  requireSameOrigin(request);
  const auth = context.get(authorizationContext)!;
  requirePermission(auth, "platform.workspaces.create");
  const form = await request.formData();
  const identifier = String(form.get("owner") ?? "").trim();
  const phone = normalizePhone(identifier);
  try {
    const owner = await db.user.findFirst({ where: { status: "ACTIVE", passwordHash: { not: null }, OR: [{ username: identifier.toLowerCase() }, ...(phone ? [{ phone }] : [])] } });
    if (!owner) throw new WorkspaceServiceError("No active account matches the owner identifier.");
    const type = form.get("type") === "ARTIST" ? "ARTIST" : "LABEL";
    await createWorkspaceWithOwner({ actorId: auth.user.id, ownerUserId: owner.id, name: String(form.get("name") ?? ""), slug: String(form.get("slug") ?? ""), type, artistId: type === "ARTIST" ? String(form.get("artistId") ?? "") : undefined, request });
    return { ok: true, message: "Workspace created." };
  } catch (error) {
    return data({ ok: false, error: error instanceof WorkspaceServiceError ? error.message : "Unable to create the workspace." }, { status: 400 });
  }
}

export default function PlatformWorkspaces({ loaderData }: Route.ComponentProps) {
  const fetcher = useFetcher<typeof action>();
  return <div className="mx-auto max-w-6xl"><p className="xm-kicker">平台管理 <span>Platform administration</span></p><h1 className="mt-2 text-3xl font-extrabold tracking-[-0.04em]">工作区 <span className="font-medium text-white/35">Workspaces</span></h1><p className="mt-2 text-sm text-white/42">创建厂牌或艺人团队，并指定首位所有者。 Create a team and assign its first owner.</p>
    {loaderData.auth.permissions.includes("platform.workspaces.create") ? <fetcher.Form className="mt-8 grid gap-3 rounded-3xl border border-white/8 bg-white/[0.04] p-5 md:grid-cols-2 xl:grid-cols-3" method="post"><input className="rounded-xl border border-white/10 bg-black/20 px-4 py-3" name="name" placeholder="Workspace name" required /><input className="rounded-xl border border-white/10 bg-black/20 px-4 py-3" name="slug" placeholder="workspace-slug" required /><select className="rounded-xl border border-white/10 bg-black/20 px-4 py-3" name="type"><option value="LABEL">Label</option><option value="ARTIST">Artist</option></select><input className="rounded-xl border border-white/10 bg-black/20 px-4 py-3" name="owner" placeholder="Owner username or phone" required /><select className="rounded-xl border border-white/10 bg-black/20 px-4 py-3" name="artistId"><option value="">Artist (required for artist workspaces)</option>{loaderData.artists.map((artist) => <option className="bg-[#0a111f]" key={artist.id} value={artist.id}>{artist.name}</option>)}</select><button className="rounded-xl bg-white px-5 py-3 text-sm font-medium text-[#07111f]" type="submit">Create</button>{fetcher.data && !fetcher.data.ok && "error" in fetcher.data ? <p className="text-sm text-red-200 md:col-span-2 xl:col-span-3">{fetcher.data.error}</p> : null}</fetcher.Form> : null}
    <section className="mt-8 grid gap-4 md:grid-cols-2">{loaderData.workspaces.map((workspace) => <a className="rounded-3xl border border-white/8 bg-white/[0.035] p-6 hover:bg-white/[0.055]" href={`/admin/${workspace.slug}`} key={workspace.id}><div className="flex justify-between"><span className="rounded-full bg-white/7 px-3 py-1 text-xs text-white/50">{workspace.type}</span><span className="text-white/25">↗</span></div><h2 className="mt-5 text-xl font-medium">{workspace.name}</h2><p className="mt-2 text-sm text-white/35">{workspace._count.memberships} members · {workspace._count.artists} linked artists</p></a>)}</section>
  </div>;
}
