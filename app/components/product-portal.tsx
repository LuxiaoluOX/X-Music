"use client";

import { useEffect, useState } from "react";
import { Link } from "react-router";
import {
  BellSimple,
  ClockCounterClockwise,
  Compass,
  Heart,
  House,
  MagnifyingGlass,
  MusicNotes,
  Pause,
  Play,
  Plus,
  Queue,
  Shuffle,
  SkipBack,
  SkipForward,
  SpeakerHigh,
  Sparkle,
} from "@phosphor-icons/react";

const recommendations = [
  { title: "每日推荐", subtitle: "Daily Mix", image: "/images/music/daily-mix.png", mood: "柔和氛围" },
  { title: "氛围：夜间驾驶", subtitle: "Night Drive", image: "/images/music/night-drive.png", mood: "城市夜色" },
  { title: "独立精选", subtitle: "Indie Picks", image: "/images/music/indie-picks.png", mood: "开阔公路" },
  { title: "节奏律动", subtitle: "Pulse", image: "/images/music/pulse.png", mood: "电子脉冲" },
];

const navItems = [
  { id: "discover", label: "发现", en: "Discover", icon: House },
  { id: "search", label: "搜索", en: "Search", icon: MagnifyingGlass },
  { id: "library", label: "音乐库", en: "Library", icon: MusicNotes },
  { id: "personal", label: "个性化", en: "For You", icon: Sparkle },
] as const;

export function ProductPortal({ children, userName }: { children: React.ReactNode; userName: string }) {
  const [active, setActive] = useState<(typeof navItems)[number]["id"]>("discover");
  const [query, setQuery] = useState("");
  const [isPlaying, setIsPlaying] = useState(false);

  useEffect(() => {
    const handlePlaybackState = (event: Event) => setIsPlaying((event as CustomEvent<boolean>).detail);
    window.addEventListener("xmusic-playback-state", handlePlaybackState);
    return () => window.removeEventListener("xmusic-playback-state", handlePlaybackState);
  }, []);

  function togglePortalPlayback() {
    window.dispatchEvent(new Event("xmusic-toggle-playback"));
  }

  return (
    <main className="min-h-screen bg-[#080c14] text-[#f5f7f4]">
      <div className="mx-auto grid min-h-screen max-w-[1720px] lg:grid-cols-[230px_minmax(0,1fr)]">
        <aside className="xm-desktop-only sticky top-0 flex h-screen flex-col border-r border-white/[0.075] bg-[#090e17] px-5 py-7">
          <Link className="flex items-baseline gap-2 px-2" to="/">
            <span className="text-xl font-extrabold tracking-[-0.04em]">X Music</span>
            <span className="text-[10px] font-semibold uppercase tracking-[0.18em] text-white/35">Listener</span>
          </Link>

          <nav className="mt-10 space-y-1.5" aria-label="主要导航">
            {navItems.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  className={`flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm transition ${active === item.id ? "bg-white/[0.085] text-white" : "text-white/48 hover:bg-white/[0.045] hover:text-white/75"}`}
                  key={item.id}
                  onClick={() => setActive(item.id)}
                  type="button"
                >
                  <Icon className={active === item.id ? "text-[#c5f467]" : ""} size={18} weight={active === item.id ? "fill" : "regular"} />
                  <span className="font-semibold">{item.label}</span>
                  <span className="ml-auto text-[10px] text-white/30">{item.en}</span>
                </button>
              );
            })}
          </nav>

          <div className="mt-9 px-2">
            <p className="xm-kicker">我的歌单 <span>Playlists</span></p>
            <div className="mt-4 space-y-3">
              <a className="flex w-full items-center gap-3 text-left text-sm text-white/48 hover:text-white" href="#favorites">
                <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-white/[0.045]"><Heart size={15} /></span>
                <span><strong className="block text-xs font-semibold text-white/70">收藏夹</strong><small className="text-[10px] text-white/28">Favorites</small></span>
              </a>
              {[
                ["晚安", "Good Night", ClockCounterClockwise],
                ["驾车", "Drive Mode", Compass],
                ["新建歌单", "New Playlist", Plus],
              ].map(([label, en, Icon]) => (
                <button className="flex w-full items-center gap-3 text-left text-sm text-white/48 hover:text-white" key={String(label)} type="button">
                  <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-white/[0.045]"><Icon size={15} /></span>
                  <span><strong className="block text-xs font-semibold text-white/70">{String(label)}</strong><small className="text-[10px] text-white/28">{String(en)}</small></span>
                </button>
              ))}
            </div>
          </div>

          <a className="xm-panel mt-auto rounded-2xl p-3.5" href="#listening-room">
            <p className="xm-kicker">正在播放 <span>Now Playing</span></p>
            <div className="mt-3 flex items-center gap-3">
              <img alt="Night Drive album cover" className="h-11 w-11 rounded-xl object-cover" src="/images/music/night-drive.png" />
              <div className="min-w-0"><p className="truncate text-sm font-bold">Night Drive</p><p className="text-[10px] text-white/40">Open Skies · 6:13</p></div>
              <Play className="ml-auto text-[#c5f467]" size={16} weight="fill" />
            </div>
          </a>

          <div className="mt-3 flex items-center gap-3 rounded-xl px-2 py-2">
            <div className="flex h-8 w-8 items-center justify-center rounded-full bg-[#272f3d] text-xs font-bold">XM</div>
            <div className="min-w-0"><p className="truncate text-xs font-bold">{userName}</p><p className="text-[10px] text-white/32">@demo.listener</p></div>
          </div>
        </aside>

        <div className="min-w-0 pb-28">
          <header className="sticky top-0 z-30 flex items-center gap-4 border-b border-white/[0.06] bg-[#080c14]/90 px-5 py-4 backdrop-blur-xl lg:px-8">
            <Link className="text-base font-extrabold lg:hidden" to="/">X Music</Link>
            <label className="xm-field flex min-w-0 max-w-xl flex-1 items-center gap-3 rounded-xl px-4 py-2.5">
              <MagnifyingGlass size={17} />
              <input className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-white/28" onChange={(event) => setQuery(event.target.value)} placeholder="搜索音乐、艺人、歌词或播客 Search music..." value={query} />
              <kbd className="hidden rounded border border-white/10 px-1.5 py-0.5 text-[9px] text-white/30 sm:block">⌘ K</kbd>
            </label>
            <button aria-label="通知 Notifications" className="xm-icon-button h-10 w-10 rounded-xl" type="button"><BellSimple size={18} /></button>
            <Link className="hidden rounded-xl border border-white/8 px-3 py-2 text-xs text-white/55 transition hover:bg-white/5 hover:text-white sm:block" to="/admin">管理后台 Admin</Link>
          </header>

          <div className="px-5 py-7 lg:px-8 lg:py-8">
            <section aria-labelledby="listen-now-title">
              <div className="flex items-end justify-between gap-5">
                <div><p className="xm-kicker">为你推荐 <span>Made for you</span></p><h1 className="mt-2 text-3xl font-bold tracking-[-0.04em]" id="listen-now-title">听见此刻的你</h1><p className="mt-1 text-sm text-white/38">根据你的口味与聆听习惯生成 · Tailored to your listening rhythm</p></div>
                <div className="hidden gap-2 sm:flex"><button aria-label="上一组" className="xm-icon-button h-9 w-9 rounded-xl">‹</button><button aria-label="下一组" className="xm-icon-button h-9 w-9 rounded-xl">›</button></div>
              </div>

              <div className="mt-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                {recommendations.filter((item) => !query || `${item.title}${item.subtitle}${item.mood}`.toLowerCase().includes(query.toLowerCase())).map((item, index) => (
                  <a className="group xm-panel relative min-h-72 overflow-hidden rounded-2xl" href="#listening-room" key={item.title}>
                    <img alt={`${item.title} cover`} className="absolute inset-0 h-full w-full object-cover transition duration-500 group-hover:scale-[1.035]" src={item.image} />
                    <div className="absolute inset-0 bg-[linear-gradient(180deg,transparent_34%,rgba(7,10,16,.88)_100%)]" />
                    <div className="absolute inset-x-0 bottom-0 flex items-end justify-between gap-4 p-4">
                      <div><p className="text-base font-bold">{item.title}</p><p className="mt-0.5 text-[11px] text-white/55">{item.subtitle} · {item.mood}</p></div>
                      {index === 0 ? <span className="flex h-9 w-9 items-center justify-center rounded-full bg-white text-[#0a0f17]"><Play size={16} weight="fill" /></span> : null}
                    </div>
                  </a>
                ))}
              </div>
            </section>

            <section className="mt-10 grid gap-4 xl:grid-cols-[1.3fr_.7fr]">
              <div>
                <div className="flex items-center justify-between"><div><p className="xm-kicker">最近播放 <span>Recently played</span></p><h2 className="mt-2 text-xl font-bold">继续你的聆听旅程</h2></div><button className="text-xs font-semibold text-[#c5f467]">查看全部 View all</button></div>
                <div className="xm-panel mt-4 overflow-hidden rounded-2xl divide-y divide-white/[0.06]">
                  {recommendations.map((item, index) => <a className="flex items-center gap-3 px-4 py-3 transition hover:bg-white/[0.035]" href="#listening-room" key={item.subtitle}><span className="w-4 text-center text-[10px] text-white/25">{index + 1}</span><img alt="" className="h-10 w-10 rounded-lg object-cover" src={item.image} /><div><p className="text-sm font-bold">{index === 0 ? "Night Drive" : item.subtitle}</p><p className="text-[10px] text-white/38">{index === 0 ? "Open Skies" : item.mood}</p></div><span className="ml-auto text-xs text-white/35">{["6:13","5:48","4:21","3:59"][index]}</span></a>)}
                </div>
              </div>
              <div className="xm-panel rounded-2xl p-5">
                <div className="flex items-center justify-between"><p className="xm-kicker">听歌趋势 <span>Past 7 days</span></p><Queue size={18} className="text-white/30" /></div>
                <p className="mt-5 text-4xl font-extrabold tracking-[-0.05em]">18.6<span className="ml-2 text-sm font-semibold text-white/35">小时 · hours</span></p>
                <div className="mt-8 flex h-28 items-end gap-3" aria-label="7 天听歌趋势">
                  {[46,78,55,68,49,62,86].map((height, index) => <div className="flex h-full flex-1 flex-col items-center justify-end gap-2" key={index}><div className="w-full rounded-t-md bg-gradient-to-t from-[#6b59c9] to-[#53d6c5]" style={{height:`${height}%`}} /><span className="text-[9px] text-white/28">{["一","二","三","四","五","六","日"][index]}</span></div>)}
                </div>
              </div>
            </section>

            <section className="mt-10 scroll-mt-24" id="listening-room">
              <div className="mb-4"><p className="xm-kicker">播放空间 <span>Listening Room</span></p><h2 className="mt-2 text-2xl font-bold">歌词、队列与收藏</h2></div>
              {children}
            </section>
          </div>
        </div>
      </div>

      <div className="fixed bottom-0 left-0 right-0 z-40 hidden h-[78px] items-center border-t border-white/[0.08] bg-[#0c121c]/96 px-6 shadow-[0_-18px_50px_rgba(0,0,0,.28)] backdrop-blur-xl lg:left-[230px] lg:flex">
        <a className="flex min-w-52 items-center gap-3" href="#listening-room"><img alt="Night Drive album cover" className="h-12 w-12 rounded-xl object-cover" src="/images/music/night-drive.png"/><div><p className="text-sm font-bold">Night Drive</p><p className="text-[10px] text-white/35">Open Skies</p></div></a>
        <div className="mx-auto flex min-w-0 max-w-xl flex-1 items-center gap-4"><button aria-label="随机播放 Shuffle" className="text-white/35 hover:text-white"><Shuffle size={17}/></button><button aria-label="上一首 Previous" className="text-white/55 hover:text-white"><SkipBack size={18} weight="fill"/></button><button aria-label={isPlaying ? "暂停 Pause" : "播放 Play"} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-white text-[#0a0f17] transition hover:scale-105" onClick={togglePortalPlayback}>{isPlaying?<Pause size={19} weight="fill"/>:<Play className="translate-x-px" size={19} weight="fill"/>}</button><button aria-label="下一首 Next" className="text-white/55 hover:text-white"><SkipForward size={18} weight="fill"/></button><div className="ml-2 flex min-w-0 flex-1 items-center gap-3"><span className="text-[9px] text-white/30">0:00</span><div className="h-[3px] flex-1 overflow-hidden rounded-full bg-white/10"><div className="h-full w-[18%] rounded-full bg-gradient-to-r from-[#c5f467] to-[#53d6c5]"/></div><span className="text-[9px] text-white/30">6:13</span></div></div>
        <div className="flex min-w-36 items-center gap-3 text-white/35"><SpeakerHigh size={17}/><div className="h-[3px] flex-1 rounded-full bg-white/10"><div className="h-full w-[70%] rounded-full bg-[#53d6c5]"/></div><Queue size={18}/></div>
      </div>

      <nav className="fixed inset-x-3 bottom-3 z-50 flex items-center justify-around rounded-2xl border border-white/10 bg-[#101722]/95 p-2 shadow-2xl backdrop-blur-xl lg:hidden" aria-label="移动端导航">
        {navItems.slice(0, 4).map((item) => { const Icon = item.icon; return <button aria-label={item.label} className={`flex min-w-16 flex-col items-center gap-1 rounded-xl py-2 text-[9px] ${active === item.id ? "bg-white/8 text-[#c5f467]" : "text-white/42"}`} key={item.id} onClick={() => setActive(item.id)}><Icon size={18} /><span>{item.label}</span></button>; })}
      </nav>
    </main>
  );
}
