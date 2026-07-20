import type { Route } from "./+types/admin-platform-accounts";
import { data, Form } from "react-router";
import { authorizationContext } from "../lib/authorization";
import { auditRequestMetadata, requirePermission, requireSameOrigin } from "../lib/authorization.server";
import { db } from "../lib/db.server";
import { WorkspaceServiceError } from "../lib/workspace.server";

export async function loader({ request, context }: Route.LoaderArgs) {
  const auth = context.get(authorizationContext)!;
  requirePermission(auth, "platform.accounts.view");
  const query = new URL(request.url).searchParams.get("q")?.trim() ?? "";
  const accounts = await db.user.findMany({
    where: { passwordHash: { not: null }, ...(query ? { OR: [{ username: { contains: query.toLowerCase() } }, { displayName: { contains: query, mode: "insensitive" } }] } : {}) },
    select: { id: true, username: true, displayName: true, phone: true, status: true, createdAt: true, _count: { select: { memberships: true } } },
    take: 100,
    orderBy: { createdAt: "desc" },
  });
  return { auth, accounts, query };
}

export async function action({ request, context }: Route.ActionArgs) {
  requireSameOrigin(request);
  const auth = context.get(authorizationContext)!;
  requirePermission(auth, "platform.accounts.suspend");
  const form = await request.formData();
  const userId = String(form.get("userId") ?? "");
  const status = form.get("status") === "ACTIVE" ? "ACTIVE" : "SUSPENDED";
  try {
    if (userId === auth.user.id && status === "SUSPENDED") throw new WorkspaceServiceError("You cannot suspend your own account.");
    await db.$transaction(async (tx) => {
      const user = await tx.user.findUnique({ where: { id: userId } });
      if (!user) throw new WorkspaceServiceError("Account not found.");
      if (status === "SUSPENDED") {
        const platform = await tx.workspace.findFirst({ where: { type: "PLATFORM" } });
        if (platform) {
          const isOwner = await tx.workspaceMembership.findFirst({ where: { workspaceId: platform.id, userId, status: "ACTIVE", roles: { some: { role: { systemKey: "OWNER" } } } } });
          if (isOwner) {
            const owners = await tx.workspaceMembership.count({ where: { workspaceId: platform.id, status: "ACTIVE", userId: { not: userId }, roles: { some: { role: { systemKey: "OWNER" } } } } });
            if (owners === 0) throw new WorkspaceServiceError("The last platform owner cannot be suspended.");
          }
        }
      }
      await tx.user.update({ where: { id: user.id }, data: { status } });
      await tx.auditLog.create({ data: { workspaceId: auth.workspace.id, actorId: auth.user.id, action: "account.status_updated", targetType: "User", targetId: user.id, beforeState: { status: user.status }, afterState: { status }, ...auditRequestMetadata(request) } });
    });
    return { ok: true };
  } catch (error) {
    return data({ ok: false, error: error instanceof WorkspaceServiceError ? error.message : "Unable to update the account." }, { status: 400 });
  }
}

export default function PlatformAccounts({ loaderData, actionData }: Route.ComponentProps) {
  return <div className="mx-auto max-w-6xl"><p className="xm-kicker">平台管理 <span>Platform administration</span></p><h1 className="mt-2 text-3xl font-extrabold tracking-[-0.04em]">账户 <span className="font-medium text-white/35">Accounts</span></h1><Form className="mt-7 flex gap-3" method="get"><input className="min-w-0 flex-1 rounded-xl border border-white/10 bg-black/20 px-4 py-3" defaultValue={loaderData.query} name="q" placeholder="搜索用户名或显示名称 Search accounts" /><button className="rounded-xl border border-white/10 px-5 py-3 text-sm">搜索 Search</button></Form>{actionData && !actionData.ok && "error" in actionData ? <p className="mt-4 text-sm text-red-200">{actionData.error}</p> : null}
    <section className="mt-6 overflow-hidden rounded-3xl border border-white/8 bg-white/[0.035]"><div className="divide-y divide-white/6">{loaderData.accounts.map((account) => <div className="grid gap-3 px-6 py-5 md:grid-cols-[1.2fr_0.7fr_0.6fr_auto] md:items-center" key={account.id}><div><p className="font-medium">{account.displayName}</p><p className="mt-1 text-xs text-white/35">@{account.username} · {account.phone ?? "No phone"}</p></div><span className="text-sm text-white/45">{account._count.memberships} workspaces</span><span className={account.status === "ACTIVE" ? "text-sm text-emerald-200" : "text-sm text-red-200"}>{account.status}</span>{loaderData.auth.permissions.includes("platform.accounts.suspend") ? <Form method="post"><input name="userId" type="hidden" value={account.id} /><input name="status" type="hidden" value={account.status === "ACTIVE" ? "SUSPENDED" : "ACTIVE"} /><button className="rounded-xl border border-white/10 px-3 py-2 text-xs" type="submit">{account.status === "ACTIVE" ? "Suspend" : "Activate"}</button></Form> : null}</div>)}</div></section>
  </div>;
}
