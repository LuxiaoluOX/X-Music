import type { Route } from "./+types/admin-role-detail";
import { data, Form, Link, redirect, useNavigation } from "react-router";
import { authorizationContext, can } from "../lib/authorization";
import { requirePermission, requireSameOrigin } from "../lib/authorization.server";
import { db } from "../lib/db.server";
import { permissionCatalog, type PermissionKey } from "../lib/permissions";
import { deleteCustomRole, updateCustomRole, WorkspaceServiceError } from "../lib/workspace.server";

export async function loader({ params, context }: Route.LoaderArgs) {
  const auth = context.get(authorizationContext)!;
  requirePermission(auth, "role.view");
  const role = await db.workspaceRole.findFirst({
    where: { id: params.roleId, workspaceId: auth.workspace.id },
    include: { permissions: true, _count: { select: { members: true } } },
  });
  if (!role) throw data("Role not found.", { status: 404 });
  return { auth, role, catalog: permissionCatalog };
}

export async function action({ request, params, context }: Route.ActionArgs) {
  requireSameOrigin(request);
  const auth = context.get(authorizationContext)!;
  requirePermission(auth, "role.manage");
  const form = await request.formData();
  try {
    if (form.get("intent") === "delete") {
      await deleteCustomRole({ workspaceId: auth.workspace.id, roleId: params.roleId, actorId: auth.user.id, request });
      return redirect(`/admin/${auth.workspace.slug}/roles`);
    }
    await updateCustomRole({
      workspaceId: auth.workspace.id,
      workspaceType: auth.workspace.type,
      roleId: params.roleId,
      actorId: auth.user.id,
      name: String(form.get("name") ?? ""),
      description: String(form.get("description") ?? ""),
      permissions: form.getAll("permission").map(String),
      request,
    });
    return { ok: true, message: "Role updated." };
  } catch (error) {
    return data({ ok: false, error: error instanceof WorkspaceServiceError ? error.message : "Unable to update the role." }, { status: 400 });
  }
}

export default function RoleDetail({ loaderData, actionData }: Route.ComponentProps) {
  const role = loaderData.role;
  const editable = role.kind === "CUSTOM" && can(loaderData.auth, "role.manage");
  const selected = new Set(role.permissions.map((item) => item.permissionKey));
  const groups = Object.entries(loaderData.catalog).reduce<Record<string, Array<[PermissionKey, (typeof permissionCatalog)[PermissionKey]]>>>((result, [key, meta]) => {
    const permission = key as PermissionKey;
    (result[meta.group] ??= []).push([permission, meta]);
    return result;
  }, {});
  const navigation = useNavigation();
  return <div className="mx-auto max-w-5xl">
    <Link className="text-sm text-white/40 hover:text-white" to={`/admin/${loaderData.auth.workspace.slug}/roles`}>← Roles</Link>
    <div className="mt-7 flex flex-wrap items-start justify-between gap-5"><div><p className="text-xs uppercase tracking-widest text-[#7fd1ff]">{role.kind} role</p><h1 className="mt-3 text-4xl font-semibold">{role.name}</h1><p className="mt-3 text-white/42">{role._count.members} active or pending assignments</p></div>{!editable ? <span className="rounded-full border border-white/10 px-4 py-2 text-sm text-white/45">Protected system role</span> : null}</div>
    <Form className="mt-8" method="post">
      <div className="grid gap-4 rounded-3xl border border-white/8 bg-white/[0.04] p-6 md:grid-cols-2"><label className="text-xs text-white/45">Name<input className="mt-2 w-full rounded-xl border border-white/10 bg-black/20 px-4 py-3 text-sm disabled:opacity-50" defaultValue={role.name} disabled={!editable} name="name" required /></label><label className="text-xs text-white/45">Description<input className="mt-2 w-full rounded-xl border border-white/10 bg-black/20 px-4 py-3 text-sm disabled:opacity-50" defaultValue={role.description ?? ""} disabled={!editable} name="description" /></label></div>
      <div className="mt-6 grid gap-5 md:grid-cols-2">{Object.entries(groups).map(([group, entries]) => <fieldset className="rounded-3xl border border-white/8 bg-white/[0.035] p-6" key={group}><legend className="px-2 text-sm font-medium">{group}</legend><div className="mt-2 space-y-3">{entries.map(([key, meta]) => { const highRisk = "highRisk" in meta && meta.highRisk === true; const ownerOnly = "ownerOnly" in meta && meta.ownerOnly === true; return <label className={`flex items-start gap-3 text-sm ${highRisk ? "text-amber-100" : "text-white/65"}`} key={key}><input defaultChecked={selected.has(key)} disabled={!editable || ownerOnly || (key.startsWith("platform.") && loaderData.auth.workspace.type !== "PLATFORM")} name="permission" type="checkbox" value={key} /><span>{meta.label}{highRisk ? <small className="ml-2 text-[10px] uppercase tracking-wider text-amber-300/60">High risk</small> : null}</span></label>; })}</div></fieldset>)}</div>
      {actionData && !actionData.ok && "error" in actionData ? <p className="mt-5 text-sm text-red-200">{actionData.error}</p> : null}
      {actionData?.ok && "message" in actionData ? <p className="mt-5 text-sm text-emerald-200">{actionData.message}</p> : null}
      {editable ? <div className="mt-7 flex flex-wrap justify-between gap-4"><button className="rounded-xl border border-red-300/20 px-5 py-3 text-sm text-red-200 disabled:opacity-40" disabled={role._count.members > 0 || navigation.state !== "idle"} name="intent" type="submit" value="delete">Delete unused role</button><button className="rounded-xl bg-white px-6 py-3 font-medium text-[#07111f] disabled:opacity-50" disabled={navigation.state !== "idle"} type="submit">Save role</button></div> : null}
    </Form>
  </div>;
}
