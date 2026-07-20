import type { Route } from "./+types/admin-artists";
import { data, useFetcher } from "react-router";
import { authorizationContext, can } from "../lib/authorization";
import { auditRequestMetadata, requirePermission, requireSameOrigin } from "../lib/authorization.server";
import { db } from "../lib/db.server";
import { setWorkspaceArtistAccess, WorkspaceServiceError } from "../lib/workspace.server";

export async function loader({ context }: Route.LoaderArgs) {
  const auth = context.get(authorizationContext)!;
  requirePermission(auth, "artist.view");
  const [artists, workspaces] = await Promise.all([
    db.artist.findMany({
      where: auth.workspace.type === "PLATFORM" || auth.hasPlatformAccess
        ? undefined
        : { workspaceAccesses: { some: { workspaceId: auth.workspace.id } } },
      include: { workspaceAccesses: { where: { workspaceId: auth.workspace.id } }, _count: { select: { tracks: true } } },
      orderBy: { name: "asc" },
    }),
    can(auth, "platform.artists.link")
      ? db.workspace.findMany({ where: { type: { not: "PLATFORM" } }, select: { id: true, name: true, type: true }, orderBy: { name: "asc" } })
      : Promise.resolve([]),
  ]);
  return { auth, artists, workspaces };
}

export async function action({ request, context }: Route.ActionArgs) {
  requireSameOrigin(request);
  const auth = context.get(authorizationContext)!;
  const form = await request.formData();
  try {
    if (form.get("intent") === "create") {
      requirePermission(auth, "platform.artists.create");
      const name = String(form.get("name") ?? "").trim();
      if (name.length < 2 || name.length > 100) throw new WorkspaceServiceError("Use an artist name between 2 and 100 characters.");
      await db.$transaction(async (tx) => {
        const artist = await tx.artist.create({ data: { name } });
        await tx.auditLog.create({ data: { workspaceId: auth.workspace.id, actorId: auth.user.id, action: "artist.created", targetType: "Artist", targetId: artist.id, afterState: { name }, ...auditRequestMetadata(request) } });
      });
      return { ok: true, message: "Artist created." };
    }
    requirePermission(auth, "platform.artists.link");
    await setWorkspaceArtistAccess({
      workspaceId: String(form.get("workspaceId") ?? auth.workspace.id),
      actorId: auth.user.id,
      artistId: String(form.get("artistId") ?? ""),
      access: form.get("access") === "REMOVE" ? "REMOVE" : form.get("access") === "MANAGE" ? "MANAGE" : "VIEW",
      request,
    });
    return { ok: true, message: "Artist access updated." };
  } catch (error) {
    return data({ ok: false, error: error instanceof WorkspaceServiceError ? error.message : "Unable to update artist access." }, { status: 400 });
  }
}

export default function Artists({ loaderData }: Route.ComponentProps) {
  const fetcher = useFetcher<typeof action>();
  const platformManager = can(loaderData.auth, "platform.artists.link");
  return <div className="mx-auto max-w-6xl">
    <p className="xm-kicker">目录范围 <span>Catalog scope</span></p><h1 className="mt-2 text-3xl font-extrabold tracking-[-0.04em]">艺人 <span className="font-medium text-white/35">Artists</span></h1><p className="mt-2 text-sm text-white/42">角色授予操作能力，艺人范围限制可触达的数据。 Artist access limits which records an action can reach.</p>
    {can(loaderData.auth, "platform.artists.create") ? <fetcher.Form className="mt-8 flex flex-wrap gap-3 rounded-3xl border border-white/8 bg-white/[0.04] p-5" method="post"><input name="intent" type="hidden" value="create" /><input className="min-w-64 flex-1 rounded-xl border border-white/10 bg-black/20 px-4 py-3" name="name" placeholder="新艺人名称 New artist name" required /><button className="xm-primary rounded-xl px-5 py-3 text-sm" type="submit">创建艺人 Create</button></fetcher.Form> : null}
    {platformManager && loaderData.workspaces.length > 0 ? <fetcher.Form className="mt-4 grid gap-3 rounded-3xl border border-white/8 bg-white/[0.04] p-5 md:grid-cols-[1fr_1fr_0.7fr_auto]" method="post"><input name="intent" type="hidden" value="access" /><select className="rounded-xl border border-white/10 bg-black/20 px-4 py-3" name="workspaceId">{loaderData.workspaces.map((workspace) => <option className="bg-[#0a111f]" key={workspace.id} value={workspace.id}>{workspace.name} · {workspace.type}</option>)}</select><select className="rounded-xl border border-white/10 bg-black/20 px-4 py-3" name="artistId">{loaderData.artists.map((artist) => <option className="bg-[#0a111f]" key={artist.id} value={artist.id}>{artist.name}</option>)}</select><select className="rounded-xl border border-white/10 bg-black/20 px-4 py-3" name="access"><option value="VIEW">View</option><option value="MANAGE">Manage</option><option value="REMOVE">Remove</option></select><button className="rounded-xl border border-white/12 px-5 py-3 text-sm" type="submit">Update access</button></fetcher.Form> : null}
    {fetcher.data && !fetcher.data.ok && "error" in fetcher.data ? <p className="mt-4 text-sm text-red-200">{fetcher.data.error}</p> : null}
    <section className="mt-8 overflow-hidden rounded-3xl border border-white/8 bg-white/[0.035]"><div className="divide-y divide-white/6">{loaderData.artists.map((artist) => <div className="grid gap-3 px-6 py-5 sm:grid-cols-[1fr_auto_auto] sm:items-center" key={artist.id}><div><p className="font-medium">{artist.name}</p><p className="mt-1 text-xs text-white/35">{artist._count.tracks} tracks</p></div><span className="text-sm text-white/45">{loaderData.auth.workspace.type === "PLATFORM" ? "Platform managed" : artist.workspaceAccesses[0]?.access ?? "Not linked"}</span><span className="text-xs text-white/25">{artist.id}</span></div>)}</div></section>
  </div>;
}
