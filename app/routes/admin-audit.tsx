import type { Route } from "./+types/admin-audit";
import { Form } from "react-router";
import { authorizationContext } from "../lib/authorization";
import { requirePermission } from "../lib/authorization.server";
import { db } from "../lib/db.server";

export async function loader({ request, context }: Route.LoaderArgs) {
  const auth = context.get(authorizationContext)!;
  requirePermission(auth, auth.workspace.type === "PLATFORM" && auth.permissions.includes("platform.audit.view") ? "platform.audit.view" : "audit.view");
  const url = new URL(request.url);
  const action = url.searchParams.get("action")?.trim() ?? "";
  const logs = await db.auditLog.findMany({
    where: {
      ...(auth.workspace.type === "PLATFORM" && auth.permissions.includes("platform.audit.view") ? {} : { workspaceId: auth.workspace.id }),
      ...(action ? { action: { contains: action, mode: "insensitive" } } : {}),
    },
    include: { actor: { select: { displayName: true, username: true } }, workspace: { select: { name: true } } },
    take: 100,
    orderBy: { createdAt: "desc" },
  });
  return { logs, action, global: auth.workspace.type === "PLATFORM" };
}

export default function Audit({ loaderData }: Route.ComponentProps) {
  return <div className="mx-auto max-w-6xl"><p className="xm-kicker">安全历史 <span>Security history</span></p><h1 className="mt-2 text-3xl font-extrabold tracking-[-0.04em]">审计日志 <span className="font-medium text-white/35">Audit log</span></h1><p className="mt-2 text-sm text-white/42">不可变更的访问与管理操作记录。 Immutable records of access and administration changes.</p>
    <Form className="mt-7 flex gap-3" method="get"><input className="min-w-0 flex-1 rounded-xl border border-white/10 bg-black/20 px-4 py-3" defaultValue={loaderData.action} name="action" placeholder="Filter by action, e.g. role.updated" /><button className="rounded-xl border border-white/10 px-5 py-3 text-sm" type="submit">Filter</button></Form>
    <section className="mt-6 overflow-hidden rounded-3xl border border-white/8 bg-white/[0.035]"><div className="divide-y divide-white/6">{loaderData.logs.map((log) => <article className="grid gap-3 px-6 py-5 lg:grid-cols-[1.2fr_1fr_1fr_auto] lg:items-center" key={log.id}><div><p className="font-medium">{log.action}</p><p className="mt-1 text-xs text-white/35">{log.targetType}{log.targetId ? ` · ${log.targetId}` : ""}</p></div><p className="text-sm text-white/50">{log.actor?.displayName ?? "System"}</p><p className="text-sm text-white/40">{log.workspace?.name ?? "Platform"}</p><time className="text-xs text-white/30">{new Date(log.createdAt).toLocaleString()}</time></article>)}{loaderData.logs.length === 0 ? <p className="p-10 text-center text-white/40">No audit records match this filter.</p> : null}</div></section>
  </div>;
}
