import type { Route } from "./+types/admin-members";
import { data, useFetcher } from "react-router";
import { authorizationContext, can } from "../lib/authorization";
import { requirePermission, requireSameOrigin } from "../lib/authorization.server";
import { db } from "../lib/db.server";
import {
  inviteWorkspaceMember,
  updateMembership,
  WorkspaceServiceError,
} from "../lib/workspace.server";

export async function loader({ context }: Route.LoaderArgs) {
  const auth = context.get(authorizationContext)!;
  requirePermission(auth, "member.view");
  const [members, roles] = await Promise.all([
    db.workspaceMembership.findMany({
      where: { workspaceId: auth.workspace.id },
      include: {
        user: { select: { id: true, displayName: true, username: true, phone: true, status: true } },
        roles: { include: { role: true } },
        invitedBy: { select: { displayName: true } },
      },
      orderBy: [{ status: "asc" }, { createdAt: "asc" }],
    }),
    db.workspaceRole.findMany({ where: { workspaceId: auth.workspace.id }, orderBy: [{ kind: "asc" }, { name: "asc" }] }),
  ]);
  return { auth, members, roles };
}

export async function action({ request, context }: Route.ActionArgs) {
  requireSameOrigin(request);
  const auth = context.get(authorizationContext)!;
  const form = await request.formData();
  const intent = form.get("intent");
  try {
    if (intent === "invite") {
      requirePermission(auth, "member.invite");
      await inviteWorkspaceMember({
        workspaceId: auth.workspace.id,
        actorId: auth.user.id,
        identifier: String(form.get("identifier") ?? ""),
        roleIds: form.getAll("roleId").map(String),
        request,
      });
      return { ok: true, message: "Invitation created." };
    }
    if (intent === "update") {
      requirePermission(auth, "member.manage");
      await updateMembership({
        workspaceId: auth.workspace.id,
        membershipId: String(form.get("membershipId") ?? ""),
        actorId: auth.user.id,
        roleIds: form.getAll("roleId").map(String),
        status: form.get("status") === "SUSPENDED" ? "SUSPENDED" : "ACTIVE",
        request,
      });
      return { ok: true, message: "Member updated." };
    }
    return data({ ok: false, error: "Unknown member action." }, { status: 400 });
  } catch (error) {
    return data({ ok: false, error: error instanceof WorkspaceServiceError ? error.message : "Unable to update members." }, { status: 400 });
  }
}

export default function Members({ loaderData }: Route.ComponentProps) {
  const canInvite = can(loaderData.auth, "member.invite");
  const canManage = can(loaderData.auth, "member.manage");
  return (
    <div className="mx-auto max-w-6xl">
      <p className="xm-kicker">人员与访问 <span>People and access</span></p>
      <h1 className="mt-2 text-3xl font-extrabold tracking-[-0.04em]">成员 <span className="font-medium text-white/35">Members</span></h1>
      <p className="mt-2 text-sm text-white/42">成员可以拥有多个角色，权限在当前工作区内叠加。 Permissions are additive inside this workspace.</p>
      {canInvite ? <InviteMember roles={loaderData.roles} /> : null}
      <section className="mt-8 overflow-hidden rounded-3xl border border-white/8 bg-white/[0.035]">
        <div className="hidden grid-cols-[1.5fr_0.8fr_1.2fr_auto] gap-4 border-b border-white/8 px-6 py-4 text-xs uppercase tracking-wider text-white/35 md:grid">
          <span>Account</span><span>Status</span><span>Roles</span><span>Actions</span>
        </div>
        <div className="divide-y divide-white/6">
          {loaderData.members.map((membership) => (
            <div className="grid gap-4 px-6 py-5 md:grid-cols-[1.5fr_0.8fr_1.2fr_auto] md:items-center" key={membership.id}>
              <div><p className="font-medium">{membership.user.displayName}</p><p className="mt-1 text-xs text-white/38">{membership.user.username ? `@${membership.user.username}` : membership.user.phone ?? "Account"}</p></div>
              <div><span className={`rounded-full px-3 py-1 text-xs ${membership.status === "ACTIVE" ? "bg-emerald-400/10 text-emerald-200" : membership.status === "INVITED" ? "bg-amber-300/10 text-amber-100" : "bg-red-400/10 text-red-200"}`}>{membership.status}</span></div>
              <p className="text-sm text-white/55">{membership.roles.map((item) => item.role.name).join(", ") || "No role"}</p>
              <div>{canManage && membership.status !== "INVITED" ? <MemberEditor membership={membership} roles={loaderData.roles} /> : membership.status === "INVITED" ? <span className="text-xs text-white/30">Awaiting acceptance</span> : null}</div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

function InviteMember({ roles }: { roles: Array<{ id: string; name: string; systemKey: string | null }> }) {
  const fetcher = useFetcher<typeof action>();
  return (
    <fetcher.Form className="mt-8 rounded-3xl border border-white/8 bg-white/[0.045] p-6" method="post">
      <input name="intent" type="hidden" value="invite" />
      <h2 className="text-lg font-bold">邀请已有账户 <span className="text-sm font-medium text-white/35">Invite an existing account</span></h2>
      <p className="mt-2 text-sm text-white/40">输入精确用户名或手机号，接受邀请后权限才会生效。 Access starts after acceptance.</p>
      <div className="mt-5 grid gap-4 lg:grid-cols-[1fr_1.4fr_auto] lg:items-end">
        <label className="space-y-2"><span className="text-xs text-white/50">Username or phone</span><input className="w-full rounded-xl border border-white/10 bg-black/20 px-4 py-3 outline-none focus:border-white/30" name="identifier" required /></label>
        <fieldset><legend className="mb-2 text-xs text-white/50">Roles</legend><div className="flex flex-wrap gap-2">{roles.map((role) => <label className="cursor-pointer rounded-xl border border-white/8 bg-white/5 px-3 py-2 text-sm text-white/60" key={role.id}><input className="mr-2" name="roleId" type="checkbox" value={role.id} />{role.name}</label>)}</div></fieldset>
        <button className="xm-primary rounded-xl px-5 py-3 text-sm disabled:opacity-50" disabled={fetcher.state !== "idle"} type="submit">{fetcher.state === "idle" ? "邀请 Invite" : "邀请中 Inviting"}</button>
      </div>
      {fetcher.data && !fetcher.data.ok && "error" in fetcher.data ? <p className="mt-4 text-sm text-red-200">{fetcher.data.error}</p> : null}
      {fetcher.data?.ok && "message" in fetcher.data ? <p className="mt-4 text-sm text-emerald-200">{fetcher.data.message}</p> : null}
    </fetcher.Form>
  );
}

function MemberEditor({ membership, roles }: {
  membership: { id: string; status: string; roles: Array<{ roleId: string }> };
  roles: Array<{ id: string; name: string }>;
}) {
  const fetcher = useFetcher<typeof action>();
  const selected = new Set(membership.roles.map((item) => item.roleId));
  return (
    <details className="relative">
      <summary className="cursor-pointer list-none rounded-xl border border-white/10 px-3 py-2 text-sm text-white/55 hover:text-white">Edit</summary>
      <fetcher.Form className="mt-3 w-full min-w-72 rounded-2xl border border-white/10 bg-[#0a111f] p-4 shadow-2xl md:absolute md:right-0 md:z-20" method="post">
        <input name="intent" type="hidden" value="update" /><input name="membershipId" type="hidden" value={membership.id} />
        <label className="text-xs text-white/45">Status<select className="mt-2 w-full rounded-xl border border-white/10 bg-black/25 px-3 py-2 text-sm" defaultValue={membership.status} name="status"><option value="ACTIVE">Active</option><option value="SUSPENDED">Suspended</option></select></label>
        <fieldset className="mt-4 space-y-2"><legend className="mb-2 text-xs text-white/45">Roles</legend>{roles.map((role) => <label className="block text-sm text-white/65" key={role.id}><input className="mr-2" defaultChecked={selected.has(role.id)} name="roleId" type="checkbox" value={role.id} />{role.name}</label>)}</fieldset>
        <button className="mt-4 w-full rounded-xl bg-white px-4 py-2 text-sm font-medium text-[#07111f]" type="submit">Save member</button>
        {fetcher.data && !fetcher.data.ok && "error" in fetcher.data ? <p className="mt-3 text-xs text-red-200">{fetcher.data.error}</p> : null}
      </fetcher.Form>
    </details>
  );
}
