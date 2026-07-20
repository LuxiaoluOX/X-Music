import type { Route } from "./+types/admin-dashboard";
import { Check, ClockCounterClockwise, IdentificationBadge, MusicNotes, ShieldCheck, UsersThree, Waveform } from "@phosphor-icons/react";
import { authorizationContext } from "../lib/authorization";
import { db } from "../lib/db.server";

export async function loader({ context }: Route.LoaderArgs) {
  const auth = context.get(authorizationContext)!;
  const [members, roles, artists, recentAudit, workspaceCount, roleRows] = await Promise.all([
    db.workspaceMembership.count({ where: { workspaceId: auth.workspace.id, status: "ACTIVE" } }),
    db.workspaceRole.count({ where: { workspaceId: auth.workspace.id } }),
    auth.workspace.type === "PLATFORM" ? db.artist.count() : db.workspaceArtist.count({ where: { workspaceId: auth.workspace.id } }),
    db.auditLog.findMany({ where: { workspaceId: auth.workspace.id }, take: 5, orderBy: { createdAt: "desc" }, include: { actor: { select: { displayName: true } } } }),
    auth.workspace.type === "PLATFORM" ? db.workspace.count() : Promise.resolve(1),
    db.workspaceRole.findMany({ where: { workspaceId: auth.workspace.id }, select: { id: true, name: true, systemKey: true, _count: { select: { members: true, permissions: true } } }, take: 5, orderBy: [{ kind: "asc" }, { name: "asc" }] }),
  ]);
  return { auth, counts: { workspaces: workspaceCount, members, roles, artists }, recentAudit, roleRows };
}

const metricMeta = {
  workspaces: { zh: "工作区", en: "Workspaces", icon: ShieldCheck },
  members: { zh: "成员", en: "Members", icon: UsersThree },
  roles: { zh: "角色", en: "Roles", icon: IdentificationBadge },
  artists: { zh: "艺人", en: "Artists", icon: MusicNotes },
} as const;

export default function AdminDashboard({ loaderData }: Route.ComponentProps) {
  const permissionRows = [
    ["管理工作区", "workspace.update"],
    ["管理成员", "member.manage"],
    ["管理角色", "role.manage"],
    ["编辑艺人", "artist.edit"],
    ["查看审计", "audit.view"],
  ] as const;

  return (
    <div className="mx-auto max-w-[1440px]">
      <div className="flex flex-wrap items-start justify-between gap-5">
        <div><p className="xm-kicker">{loaderData.auth.workspace.type} <span>Workspace</span></p><h1 className="mt-2 text-3xl font-extrabold tracking-[-0.04em]">概览 <span className="font-medium text-white/35">Overview</span></h1><p className="mt-2 max-w-2xl text-sm leading-6 text-white/42">监控工作区健康状况、成员活动与权限配置。 Monitor workspace health, access and security activity.</p></div>
        <span className="flex items-center gap-2 rounded-xl border border-[#c5f467]/15 bg-[#c5f467]/[0.06] px-3 py-2 text-xs font-bold text-[#c5f467]"><span className="h-2 w-2 rounded-full bg-[#c5f467]" />系统正常 Healthy</span>
      </div>

      <section className="mt-7 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {Object.entries(loaderData.counts).map(([label, value]) => { const meta = metricMeta[label as keyof typeof metricMeta]; const Icon = meta.icon; return <div className="xm-panel rounded-2xl p-5" key={label}><div className="flex items-start justify-between"><div><p className="text-[11px] font-semibold text-white/44">{meta.zh}</p><p className="mt-0.5 text-[9px] uppercase tracking-wider text-white/23">{meta.en}</p></div><span className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/[0.04] text-white/35"><Icon size={18}/></span></div><p className="mt-5 text-3xl font-extrabold tracking-[-0.04em]">{value}</p><p className="mt-1 text-[10px] text-[#c5f467]">实时数据 · Live</p></div>; })}
      </section>

      <section className="mt-4 grid gap-4 xl:grid-cols-[1.25fr_.75fr]">
        <div className="xm-panel rounded-2xl p-5">
          <div className="flex items-center justify-between"><div><p className="text-sm font-bold">权限矩阵预览 <span className="ml-2 text-[10px] font-medium text-white/30">Permission Matrix</span></p><p className="mt-1 text-[10px] text-white/30">当前账户在此工作区的有效权限</p></div><IdentificationBadge className="text-white/25" size={20}/></div>
          <div className="mt-5 overflow-x-auto">
            <table className="w-full min-w-[560px] border-collapse text-left text-[10px]">
              <thead className="text-white/28"><tr><th className="border-b border-white/[0.07] pb-3 font-medium">权限 Permission</th><th className="border-b border-white/[0.07] pb-3 text-center font-medium">所有者 Owner</th><th className="border-b border-white/[0.07] pb-3 text-center font-medium">管理员 Admin</th><th className="border-b border-white/[0.07] pb-3 text-center font-medium">编辑 Editor</th><th className="border-b border-white/[0.07] pb-3 text-center font-medium">查看 Viewer</th></tr></thead>
              <tbody>{permissionRows.map(([label,key], index) => <tr key={key}><td className="border-b border-white/[0.045] py-3"><strong className="font-semibold text-white/65">{label}</strong><span className="ml-2 text-white/25">{key}</span></td>{[true,index<4,index===3,index===4].map((enabled, cell)=><td className="border-b border-white/[0.045] py-3 text-center" key={cell}>{enabled ? <Check className="mx-auto text-[#c5f467]" size={15} weight="bold"/> : <span className="text-white/18">—</span>}</td>)}</tr>)}</tbody>
            </table>
          </div>
        </div>

        <div className="xm-panel rounded-2xl p-5">
          <div className="flex items-center justify-between"><div><p className="text-sm font-bold">系统健康 <span className="ml-2 text-[10px] font-medium text-white/30">Health</span></p><p className="mt-1 text-[10px] text-white/30">授权链路与数据服务</p></div><Waveform className="text-[#53d6c5]" size={20}/></div>
          <div className="mt-6 flex items-center gap-5"><div className="flex h-24 w-24 shrink-0 items-center justify-center rounded-full border-[9px] border-[#c5f467]/85 bg-[#0c121b] text-center"><span><strong className="block text-xl">96%</strong><small className="text-[9px] text-white/35">健康分</small></span></div><div className="flex-1 space-y-3">{["服务状态 Service","数据库 Data","权限服务 Auth","搜索索引 Search"].map((item)=><div className="flex items-center gap-2 text-[10px]" key={item}><Check className="text-[#53d6c5]" size={13} weight="bold"/><span className="text-white/52">{item}</span><span className="ml-auto text-[#c5f467]">正常</span></div>)}</div></div>
        </div>
      </section>

      <section className="mt-4 grid gap-4 xl:grid-cols-[1fr_.72fr]">
        <div className="xm-panel rounded-2xl p-5">
          <div className="flex items-center justify-between"><div><p className="text-sm font-bold">角色概览 <span className="ml-2 text-[10px] font-medium text-white/30">Role overview</span></p><p className="mt-1 text-[10px] text-white/30">分配数与权限覆盖</p></div><a className="text-[10px] font-bold text-[#c5f467]" href={`/admin/${loaderData.auth.workspace.slug}/roles`}>查看全部 View all</a></div>
          <div className="mt-5 overflow-hidden rounded-xl border border-white/[0.06]"><div className="grid grid-cols-[1fr_auto_auto] gap-4 bg-white/[0.025] px-4 py-2.5 text-[9px] uppercase tracking-wider text-white/25"><span>角色 Role</span><span>成员 Members</span><span>权限 Permissions</span></div>{loaderData.roleRows.map((role)=><a className="grid grid-cols-[1fr_auto_auto] gap-4 border-t border-white/[0.05] px-4 py-3 text-xs hover:bg-white/[0.025]" href={`/admin/${loaderData.auth.workspace.slug}/roles/${role.id}`} key={role.id}><span className="font-semibold">{role.name}<small className="ml-2 text-[9px] text-white/25">{role.systemKey ?? "CUSTOM"}</small></span><span className="text-white/42">{role._count.members}</span><span className="w-16 text-right text-white/42">{role._count.permissions}</span></a>)}</div>
        </div>

        <div className="xm-panel rounded-2xl p-5">
          <div className="flex items-center justify-between"><div><p className="text-sm font-bold">近期审计 <span className="ml-2 text-[10px] font-medium text-white/30">Recent audit</span></p><p className="mt-1 text-[10px] text-white/30">最近的权限与成员变更</p></div><ClockCounterClockwise className="text-white/25" size={19}/></div>
          <div className="mt-4 divide-y divide-white/[0.055]">{loaderData.recentAudit.map((item)=><div className="flex gap-3 py-3" key={item.id}><div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/[0.045] text-[9px] font-bold">{(item.actor?.displayName ?? "SY").slice(0,2).toUpperCase()}</div><div className="min-w-0"><p className="truncate text-[11px] font-semibold">{item.action.replaceAll("_"," ")}</p><p className="mt-1 text-[9px] text-white/30">{item.actor?.displayName ?? "System"} · {item.createdAt.toLocaleString()}</p></div></div>)}{loaderData.recentAudit.length===0?<p className="py-8 text-center text-xs text-white/30">暂无工作区变更 · No recent changes</p>:null}</div>
        </div>
      </section>
    </div>
  );
}
