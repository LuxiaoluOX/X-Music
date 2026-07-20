import type { Route } from "./+types/admin-roles";
import { data, Link, useFetcher } from "react-router";
import { authorizationContext, can } from "../lib/authorization";
import { requirePermission, requireSameOrigin } from "../lib/authorization.server";
import { db } from "../lib/db.server";
import { createCustomRole, WorkspaceServiceError } from "../lib/workspace.server";

export async function loader({ context }: Route.LoaderArgs) {
  const auth = context.get(authorizationContext)!;
  requirePermission(auth, "role.view");
  const roles = await db.workspaceRole.findMany({
    where: { workspaceId: auth.workspace.id },
    include: { permissions: true, _count: { select: { members: true } } },
    orderBy: [{ kind: "asc" }, { name: "asc" }],
  });
  return { auth, roles };
}

export async function action({ request, context }: Route.ActionArgs) {
  requireSameOrigin(request);
  const auth = context.get(authorizationContext)!;
  requirePermission(auth, "role.manage");
  const form = await request.formData();
  try {
    const template = await db.workspaceRole.findFirst({
      where: { id: String(form.get("templateId") ?? ""), workspaceId: auth.workspace.id },
      include: { permissions: true },
    });
    await createCustomRole({
      workspaceId: auth.workspace.id,
      workspaceType: auth.workspace.type,
      actorId: auth.user.id,
      name: String(form.get("name") ?? ""),
      description: String(form.get("description") ?? ""),
      permissions: template?.permissions.map((item) => item.permissionKey) ?? [],
      request,
    });
    return { ok: true, message: "Custom role created." };
  } catch (error) {
    return data({ ok: false, error: error instanceof WorkspaceServiceError ? error.message : "Unable to create the role. The name may already be in use." }, { status: 400 });
  }
}

export default function Roles({ loaderData }: Route.ComponentProps) {
  return (
    <div className="mx-auto max-w-6xl">
      <p className="xm-kicker">权限集合 <span>Permission sets</span></p>
      <h1 className="mt-2 text-3xl font-extrabold tracking-[-0.04em]">角色 <span className="font-medium text-white/35">Roles</span></h1>
      <p className="mt-2 text-sm text-white/42">系统角色受保护，自定义角色是模板的可编辑快照。 Custom roles are editable template snapshots.</p>
      {can(loaderData.auth, "role.manage") ? <CreateRole templates={loaderData.roles} /> : null}
      <section className="mt-8 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {loaderData.roles.map((role) => <Link className="rounded-3xl border border-white/8 bg-white/[0.04] p-6 transition hover:border-white/18 hover:bg-white/[0.06]" key={role.id} to={`/admin/${loaderData.auth.workspace.slug}/roles/${role.id}`}>
          <div className="flex items-center justify-between"><span className={`rounded-full px-3 py-1 text-xs ${role.kind === "SYSTEM" ? "bg-[#7fd1ff]/10 text-[#a7e0ff]" : "bg-violet-400/10 text-violet-200"}`}>{role.kind}</span><span className="text-xs text-white/30">{role._count.members} assignments</span></div>
          <h2 className="mt-6 text-xl font-medium">{role.name}</h2><p className="mt-2 min-h-10 text-sm leading-5 text-white/42">{role.description ?? "No description"}</p><p className="mt-6 text-xs text-white/30">{role.permissions.length} permissions</p>
        </Link>)}
      </section>
    </div>
  );
}

function CreateRole({ templates }: { templates: Array<{ id: string; name: string }> }) {
  const fetcher = useFetcher<typeof action>();
  return <fetcher.Form className="mt-8 grid gap-4 rounded-3xl border border-white/8 bg-white/[0.045] p-6 md:grid-cols-[1fr_1fr_1fr_auto] md:items-end" method="post">
    <label className="text-xs text-white/45">Role name<input className="mt-2 w-full rounded-xl border border-white/10 bg-black/20 px-4 py-3 text-sm" maxLength={60} name="name" required /></label>
    <label className="text-xs text-white/45">Description<input className="mt-2 w-full rounded-xl border border-white/10 bg-black/20 px-4 py-3 text-sm" maxLength={160} name="description" /></label>
    <label className="text-xs text-white/45">Copy permissions from<select className="mt-2 w-full rounded-xl border border-white/10 bg-black/20 px-4 py-3 text-sm" name="templateId">{templates.map((role) => <option className="bg-[#0a111f]" key={role.id} value={role.id}>{role.name}</option>)}</select></label>
    <button className="xm-primary rounded-xl px-5 py-3 text-sm" type="submit">创建角色 Create</button>
    {fetcher.data && !fetcher.data.ok && "error" in fetcher.data ? <p className="text-sm text-red-200 md:col-span-4">{fetcher.data.error}</p> : null}
  </fetcher.Form>;
}
