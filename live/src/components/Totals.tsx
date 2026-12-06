import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { GambleChart } from "./GambleChart";
import { GoldChart } from "./GoldChart";
import { FishChart } from "./FishChart";
import { FISH, tierLabel } from "../gameData";
import { session, useSession, type Catch, type Gamble, type Member } from "../session";
import { Ago } from "./Ago";
import { dateFmt, duration, fmt, lb } from "../util";
import { gambleNet, sumGold } from "../value";
import { signed } from "../valueMode";

/** session stats on one line (shown in the map's tab row; scrolls sideways when it doesn't fit) */
export function GroupTotals({ catches, gambles, allCatches, allGambles, selected, members, start, now, label }: { catches: Catch[]; gambles: Gamble[]; allCatches?: Catch[]; allGambles?: Gamble[]; selected?: string | null; members: Record<string, Member>; start: number; now: number; label?: string }) {
  const [chart, setChart] = useState(false);
  const [goldOpen, setGoldOpen] = useState(false);
  const [fishOpen, setFishOpen] = useState(false);
  const t = useMemo(() => {
    const best = catches.reduce<Catch | null>((a, c) => (!a || c.weight > a.weight ? c : a), null);
    const won = gambles.filter((g) => g.after > g.before).length;
    return { catchGold: sumGold(catches), gnet: gambleNet(gambles), gn: gambles.length, won, n: catches.length, w: catches.reduce((a, c) => a + c.weight, 0), species: new Set(catches.map((c) => c.fish)).size, best };
  }, [catches, gambles]);
  // right-aligned: when it doesn't fit, keep the right end (session time) in view unless you've scrolled it yourself
  const ref = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  useLayoutEffect(() => { const el = ref.current; if (el && pinned.current) el.scrollLeft = el.scrollWidth; });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => { if (pinned.current) el.scrollLeft = el.scrollWidth; });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <div className="sstrip" title={label} ref={ref} onScroll={(e) => { const el = e.currentTarget; pinned.current = el.scrollLeft + el.clientWidth >= el.scrollWidth - 4; }}>
      <span className="ss" title={t.best ? `${t.best.fish} · ${lb(t.best.weight)} by ${members[t.best.pid]?.name ?? "?"}` : undefined}>
        <b>{t.best ? `${t.best.fish} ${lb(t.best.weight)}` : "—"}</b><small>biggest{t.best ? ` · ${members[t.best.pid]?.name ?? "?"}` : ""}</small>
      </span>
      <span className="ss ssbox">
        <button className="ssbtn" aria-haspopup="dialog" onClick={() => setGoldOpen(true)}
          title={`Catches ≈${fmt(t.catchGold, 0)} · gambles ${signed(t.gnet, 0)} · total ≈${fmt(t.catchGold + t.gnet, 0)}
Catch value is trader gold before cooking and totem buffs, from the game's price curves.`}>
          <b className="gold">≈{fmt(t.catchGold + t.gnet, 0)}</b><small>gold</small><BarsIcon />
        </button>
      </span>
      {t.gn > 0 && <span className="ss ssbox">
        <button className="ssbtn" onClick={() => setChart(true)} title={`${t.gn} gambles: ${t.won} won, ${t.gn - t.won} lost · open the chart`}>
          <b className={t.gnet >= 0 ? "up" : "down"}>{signed(t.gnet, 0)}</b><small>gambles</small><BarsIcon />
        </button>
      </span>}
      {chart && createPortal(<GambleChart gambles={allGambles ?? gambles} members={members} initial={selected ?? null} onClose={() => setChart(false)} />, document.body)}
      {goldOpen && createPortal(<GoldChart catches={allCatches ?? catches} gambles={allGambles ?? gambles} members={members} onClose={() => setGoldOpen(false)} />, document.body)}
      <span className="ss ssbox">
        <button className="ssbtn" onClick={() => setFishOpen(true)} title={`${t.n} fish, ${t.species} species · open the breakdown`}><b>{t.n}</b><small>fish</small><BarsIcon /></button>
      </span>
      {fishOpen && createPortal(<FishChart catches={allCatches ?? catches} members={members} initial={selected ?? null} onClose={() => setFishOpen(false)} />, document.body)}
      <span className="ss"><b>{fmt(t.w, 0)}</b><small>lb</small></span>
      <SessionInfo start={start} now={now} catches={catches} />
    </div>
  );
}

export function SpeciesTable({ catches, members }: { catches: Catch[]; members: Record<string, Member> }) {
  const rows = useMemo(() => {
    const m = new Map<string, Catch[]>();
    catches.forEach((c) => m.set(c.fish, [...(m.get(c.fish) ?? []), c]));
    return [...m.entries()].map(([fish, cs]) => {
      const best = cs.reduce((a, c) => (c.weight > a.weight ? c : a));
      const who = new Map<string, number>();
      cs.forEach((c) => who.set(c.pid, (who.get(c.pid) ?? 0) + 1));
      return { fish, n: cs.length, w: cs.reduce((a, c) => a + c.weight, 0), best, who: [...who.entries()].sort((a, b) => b[1] - a[1]) };
    }).sort((a, b) => b.n - a.n || b.w - a.w);
  }, [catches]);
  if (!rows.length) return <p className="hint">No fish yet this session.</p>;
  return (
    <div className="tablewrap">
      <table className="t">
        <thead><tr><th>Fish</th><th>Tier</th><th className="n">Caught</th><th className="n">Total</th><th className="n">Biggest</th><th>By</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.fish}>
              <td className="nm">{r.fish}</td>
              <td><span className={`tier ${FISH[r.fish]?.tier ?? ""}`}>{tierLabel(r.fish)}</span></td>
              <td className="n">{r.n}</td>
              <td className="n">{lb(r.w)}</td>
              <td className="n">{lb(r.best.weight)} <small style={{ color: members[r.best.pid]?.color }}>{members[r.best.pid]?.name}</small></td>
              <td><span className="who">{r.who.map(([pid, n]) => <span key={pid} className="chip" style={{ borderColor: members[pid]?.color }}><i style={{ background: members[pid]?.color }} />{members[pid]?.name} ×{n}</span>)}</span></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** small bar-chart glyph: "this opens a chart" */
const BarsIcon = () => (
  <svg className="ssic" width="13" height="12" viewBox="0 0 13 12" aria-hidden="true">
    <rect x="1" y="6" width="3" height="5" rx="1" /><rect x="5" y="2" width="3" height="9" rx="1" /><rect x="9" y="4" width="3" height="7" rx="1" />
  </svg>
);

/** "2 h 17 min session": hover (or click to keep it open) for when it started, mode, status and the session controls */
function SessionInfo({ start, now, catches }: { start: number; now: number; catches: Catch[] }) {
  const s = useSession();
  const [hover, setHover] = useState(false);
  const [pinned, setPinned] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const card = useRef<HTMLDivElement>(null);
  const hideT = useRef(0);
  const open = hover || pinned;
  useEffect(() => {
    if (!pinned) return;
    const off = (e: PointerEvent) => { if (!btn.current?.contains(e.target as Node) && !card.current?.contains(e.target as Node)) setPinned(false); };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setPinned(false);
    addEventListener("pointerdown", off); addEventListener("keydown", esc);
    return () => { removeEventListener("pointerdown", off); removeEventListener("keydown", esc); };
  }, [pinned]);
  const enter = () => { clearTimeout(hideT.current); setHover(true); };
  const leave = () => { hideT.current = window.setTimeout(() => setHover(false), 180); };
  const r = btn.current?.getBoundingClientRect();
  const viewing = !!s.viewId;
  const last = catches.reduce((a, c) => Math.max(a, c.at), 0);
  const full = (t: number) => dateFmt({ weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(t);
  const crew = Object.values(s.members).filter((m) => m.status !== "ignored").length;
  const live = !viewing && last > 0 && now - last < 45 * 60_000;
  return (
    <>
      <button ref={btn} className={`ss sess ssinfo${open ? " on" : ""}`} onClick={() => setPinned((p) => !p)} onMouseEnter={enter} onMouseLeave={leave} aria-expanded={open} aria-haspopup="dialog">
        <b>{duration(now - start)}</b><small>session</small>
      </button>
      {open && r && createPortal(
        <div ref={card} className="sinfo" role="dialog" aria-label="Session details" style={{ top: r.bottom + 8, right: Math.max(8, innerWidth - r.right) }} onMouseEnter={enter} onMouseLeave={leave}>
          <div className="si-head">
            <b>{viewing ? "Past session" : live ? "Session in progress" : "No catches lately"}</b>
            {!viewing && <span className={`si-status ${s.status}`}>{s.status === "live" ? `Live · ${s.ratePerMin} catches/min game-wide` : s.status === "reconnecting" ? "Reconnecting…" : s.status === "error" ? s.error ?? "Error" : "Loading…"}</span>}
          </div>
          <dl className="si-grid">
            <div><dt>Started</dt><dd>{full(start)}</dd></div>
            <div><dt>{viewing ? "Ended" : "Last catch"}</dt><dd>{last ? <>{full(last)}{!viewing && <small> · <Ago t={last} /></small>}</> : "—"}</dd></div>
            <div><dt>Length</dt><dd>{duration(now - start)}</dd></div>
            <div><dt>Catches</dt><dd>{catches.length} by {new Set(catches.map((c) => c.pid)).size || crew} player{(new Set(catches.map((c) => c.pid)).size || crew) === 1 ? "" : "s"}</dd></div>
            {!viewing && <div><dt>Counting from</dt><dd>{s.sessionMode === "auto" ? "your first catch after a 45-minute break (auto)" : "when you pressed New session"}</dd></div>}
            {!viewing && s.myMap && <div><dt>You're on</dt><dd>{s.myMap.replace(/^The /, "")}, in-game day {s.myDay}</dd></div>}
          </dl>
          {!viewing && (
            <div className="si-actions">
              <button className="btn" onClick={() => { void session.newSession("manual"); setPinned(false); setHover(false); }} title="Only count catches from now on">New session</button>
              {s.sessionMode === "manual" && <button className="btn ghost" onClick={() => { void session.newSession("auto"); setPinned(false); setHover(false); }} title="Start from your first catch after your last 45-minute break">Back to auto</button>}
            </div>
          )}
          <p className="si-foot">Live data from the public <a href="https://gonefishing.gg" target="_blank" rel="noreferrer">gonefishing.gg</a> API · unofficial fan tool</p>
        </div>, document.body)}
    </>
  );
}
