import type { Route } from "./+types/admin-workspace";
import { NavLink, Outlet } from "react-router";
import {
  BellSimple,
  Buildings,
  ChartLineUp,
  CirclesFour,
  Command,
  GearSix,
  IdentificationBadge,
  List,
  MagnifyingGlass,
  MusicNotes,
  Plus,
  Scroll,
  ShieldCheck,
  SignOut,
  UsersThree,
  Waveform,
  X,
} from "@phosphor-icons/react";
import { authorizationContext, can } from "../lib/authorization";
import { requireWorkspaceAccess } from "../lib/authorization.server";
import { db } from "../lib/db.server";
import type { PermissionKey } from "../lib/permissions";

export const middleware: Route.MiddlewareFunction[] = [
  async ({ request, params, context }) => {
    const auth = await requireWorkspaceAccess(request, params.workspaceSlug);
    context.set(authorizationContext, auth);
  },
];

export async function loader({ context }: Route.LoaderArgs) {
  const auth = context.get(authorizationContext);
  if (!auth) throw new Response("Authorization context is unavailable.", { status: 500 });
  const workspaces = await db.workspace.findMany({
    where: auth.hasPlatformAccess ? undefined : { memberships: { some: { userId: auth.user.id, status: "ACTIVE" } } },
    select: { slug: true, name: true, type: true },
    orderBy: { name: "asc" },
  });
  return { auth, workspaces };
}

const iconByLabel = {
  Overview: CirclesFour,
  Members: UsersThree,
  Roles: IdentificationBadge,
  Artists: MusicNotes,
  Audit: Scroll,
  Workspaces: Buildings,
  Accounts: ShieldCheck,
} as const;

export default function AdminWorkspace({ loaderData }: Route.ComponentProps) {
  const { auth } = loaderData;
  const nav: Array<readonly [string, string, string, PermissionKey]> = [
    ["Overview", "概览", `/admin/${auth.workspace.slug}`, "workspace.view"],
    ["Members", "成员", `/admin/${auth.workspace.slug}/members`, "member.view"],
    ["Roles", "角色", `/admin/${auth.workspace.slug}/roles`, "role.view"],
    ["Artists", "艺人", `/admin/${auth.workspace.slug}/artists`, "artist.view"],
    ["Audit", "审计", `/admin/${auth.workspace.slug}/audit`, "audit.view"],
  ];
  if (auth.workspace.type === "PLATFORM") {
    nav.splice(1, 0, ["Workspaces", "工作区", "/admin/platform/workspaces", "platform.workspaces.view"]);
    nav.push(["Accounts", "账户", "/admin/platform/accounts", "platform.accounts.view"]);
  }

  return (
    <div className="admin-shell text-[#f5f7f4]">
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-64 flex-col border-r border-white/[0.075] bg-[#090e17] lg:flex">
        <div className="px-6 pt-7">
          <a className="flex items-baseline gap-2" href="/admin"><span className="text-xl font-extrabold tracking-[-0.04em]">X Music</span><span className="text-[10px] font-semibold uppercase tracking-[.16em] text-white/35">Admin</span></a>
          <p className="mt-8 xm-kicker">当前工作区 <span>Workspace</span></p>
          <label className="relative mt-3 block">
            <span className="sr-only">Workspace</span>
            <select className="xm-field w-full appearance-none rounded-xl px-3 py-3 pr-9 text-xs font-semibold" defaultValue={auth.workspace.slug} onChange={(event) => { window.location.href = `/admin/${event.currentTarget.value}`; }}>
              {loaderData.workspaces.map((workspace) => <option className="bg-[#0b111b]" key={workspace.slug} value={workspace.slug}>{workspace.name}</option>)}
            </select>
            <Buildings className="pointer-events-none absolute right-3 top-3 text-white/35" size={16} />
          </label>
        </div>

        <nav className="mt-6 space-y-1 px-4" aria-label="管理导航">
          {nav.filter((item) => can(auth, item[3])).map(([label, zh, to]) => {
            const Icon = iconByLabel[label as keyof typeof iconByLabel];
            return <NavLink className={({ isActive }) => `flex items-center gap-3 rounded-xl px-3 py-2.5 text-xs transition ${isActive ? "bg-white/[0.085] text-white" : "text-white/45 hover:bg-white/[0.04] hover:text-white/75"}`} end={label === "Overview"} key={to} to={to}><Icon className="shrink-0" size={17} /><span className="font-bold">{zh}</span><span className="ml-auto text-[10px] text-white/28">{label}</span></NavLink>;
          })}
        </nav>

        <div className="mt-8 px-6"><p className="xm-kicker">分析洞察 <span>Insights</span></p></div>
        <div className="mt-3 space-y-1 px-4 text-xs text-white/34">
          <span className="flex items-center gap-3 rounded-xl px-3 py-2.5"><ChartLineUp size={17} /> 使用统计 <small className="ml-auto text-[9px]">Usage</small></span>
          <span className="flex items-center gap-3 rounded-xl px-3 py-2.5"><Waveform size={17} /> 系统健康 <small className="ml-auto text-[9px]">Health</small></span>
          <span className="flex items-center gap-3 rounded-xl px-3 py-2.5"><GearSix size={17} /> 设置 <small className="ml-auto text-[9px]">Settings</small></span>
        </div>

        <div className="mt-auto px-4 pb-5">
          <a className="xm-panel block rounded-2xl p-3.5 transition hover:border-white/15" href="/">
            <div className="flex items-center gap-3"><img alt="Night Drive" className="h-10 w-10 rounded-xl object-cover" src="/images/music/night-drive.png" /><div className="min-w-0"><p className="truncate text-xs font-bold">Night Drive</p><p className="text-[9px] text-white/35">返回产品门户 Player</p></div><Waveform className="ml-auto text-[#c5f467]" size={17} /></div>
          </a>
          <div className="mt-3 flex items-center gap-3 rounded-xl px-2 py-2"><div className="flex h-8 w-8 items-center justify-center rounded-full bg-[#252f3d] text-[10px] font-bold">{auth.user.displayName.slice(0, 2).toUpperCase()}</div><div className="min-w-0"><p className="truncate text-xs font-bold">{auth.user.displayName}</p><p className="text-[9px] text-white/32">{auth.user.username ? `@${auth.user.username}` : "Administrator"}</p></div><SignOut className="ml-auto text-white/28" size={15} /></div>
        </div>
      </aside>

      <div className="lg:ml-64">
        <header className="sticky top-0 z-30 flex h-17 items-center gap-3 border-b border-white/[0.065] bg-[#080c14]/92 px-4 backdrop-blur-xl sm:px-6 lg:px-8">
          <details className="group lg:hidden"><summary aria-label="打开管理导航 Open navigation" className="xm-icon-button flex h-10 w-10 cursor-pointer list-none rounded-xl items-center justify-center"><List size={20} /></summary><div className="fixed left-3 top-3 z-50 w-[calc(100vw-1.5rem)] rounded-2xl border border-white/10 bg-[#0c121c] p-4 shadow-2xl"><div className="flex items-center justify-between"><strong>X Music Admin</strong><span className="xm-icon-button flex h-8 w-8 items-center justify-center rounded-lg"><X size={16} /></span></div><div className="mt-4 space-y-1">{nav.filter((item) => can(auth,item[3])).map(([label,zh,to])=><a className="block rounded-xl px-3 py-3 text-sm text-white/60 hover:bg-white/5" href={to} key={to}>{zh} <span className="ml-2 text-xs text-white/25">{label}</span></a>)}</div></div></details>
          <label className="xm-field flex min-w-0 max-w-xl flex-1 items-center gap-3 rounded-xl px-4 py-2.5"><MagnifyingGlass size={16}/><input className="min-w-0 flex-1 bg-transparent text-xs outline-none" placeholder="全局命令 / 搜索成员、角色或工作区"/><Command className="text-white/25" size={15}/></label>
          <a className="xm-primary ml-auto hidden rounded-xl px-4 py-2.5 text-xs sm:flex" href={`/admin/${auth.workspace.slug}/members`}><Plus size={15} weight="bold"/>邀请成员 <span className="font-medium opacity-60">Invite</span></a>
          <button aria-label="通知 Notifications" className="xm-icon-button h-10 w-10 rounded-xl"><BellSimple size={17}/></button>
        </header>
        <main className="admin-content min-h-[calc(100vh-68px)] px-4 py-6 sm:px-6 lg:px-8 lg:py-8"><Outlet /></main>
      </div>
    </div>
  );
}
