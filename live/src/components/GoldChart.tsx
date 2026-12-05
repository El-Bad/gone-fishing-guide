import { useMemo, useState } from "react";
import type { Catch, Gamble, Member } from "../session";
import { fmt } from "../util";
import { catchGold } from "../value";
import { signed, useValueMode, type ValueMode } from "../valueMode";
import { Axes, H, PAD, Tip, clock, ticks, useModal, useWidth } from "./GambleChart";

/**
 * Where the session's gold came from: each player's share, the species that paid, and the running total.
 * Counts gold the same way as the Players panel (Total / Catches / Gambles, one shared setting).
 */
export function GoldChart({ catches, gambles, members, onClose }: { catches: Catch[]; gambles: Gamble[]; members: Record<string, Member>; onClose: () => void }) {
  const mode = useValueMode(); // counts gold the way the Players panel is set (Total / Catches / Gambles)
  useModal(onClose);
  const name = (pid: string) => members[pid]?.name ?? `Player ${pid}`;
  const val = (catchG: number, gambleG: number, m: ValueMode = mode) => (m === "catches" ? catchG : m === "gambles" ? gambleG : catchG + gambleG);

  const players = useMemo(() => {
    const m = new Map<string, { pid: string; n: number; c: number; g: number; gn: number }>();
    const row = (pid: string) => { let r = m.get(pid); if (!r) m.set(pid, (r = { pid, n: 0, c: 0, g: 0, gn: 0 })); return r; };
    for (const c of catches) { const r = row(c.pid); r.n++; r.c += catchGold(c) ?? 0; }
    for (const g of gambles) { const r = row(g.pid); r.gn++; r.g += g.after - g.before; }
    return [...m.values()];
  }, [catches, gambles]);
  const catchTotal = players.reduce((a, p) => a + p.c, 0), gambleTotal = players.reduce((a, p) => a + p.g, 0);
  const total = val(catchTotal, gambleTotal);
  const rows = players.map((p) => ({ ...p, v: val(p.c, p.g) })).sort((a, b) => b.v - a.v);
  const maxAbs = Math.max(1e-9, ...rows.map((r) => Math.abs(r.v)));
  const posSum = rows.reduce((a, r) => a + Math.max(0, r.v), 0);

  // species: catch gold by fish, gamble result by fish
  const species = useMemo(() => {
    const m = new Map<string, { fish: string; n: number; c: number; g: number }>();
    const row = (fish: string) => { let r = m.get(fish); if (!r) m.set(fish, (r = { fish, n: 0, c: 0, g: 0 })); return r; };
    for (const c of catches) { const r = row(c.fish); r.n++; r.c += catchGold(c) ?? 0; }
    for (const g of gambles) row(g.fish).g += g.after - g.before;
    return [...m.values()];
  }, [catches, gambles]);
  const spRows = species.map((s) => ({ ...s, v: val(s.c, s.g) })).filter((s) => s.v !== 0).sort((a, b) => Math.abs(b.v) - Math.abs(a.v));
  const spTop = spRows.slice(0, 8), spRest = spRows.slice(8);
  const spMax = Math.max(1e-9, ...spTop.map((s) => Math.abs(s.v)));
  const top = rows[0];

  return (
    <div className="gc-bg" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="gc" role="dialog" aria-label="Where the gold came from">
        <div className="gc-head">
          <h2>Gold</h2>
          <button className="fclose" onClick={onClose} title="Close (Esc)">✕</button>
        </div>

        <div className="gc-tiles">
          <div className="gc-hero"><b className={mode === "gambles" ? (total >= 0 ? "up" : "down") : "gold"}>{mode === "gambles" ? signed(total, 0) : `≈${fmt(total, 0)}`}g</b><small>{mode === "total" ? "total gold" : mode === "catches" ? "from catches" : "from gambles"}</small></div>
          <div><b>{top && top.v > 0 ? `${Math.round((top.v / (posSum || 1)) * 100)}%` : "—"}</b><small>{top && top.v > 0 ? `top · ${name(top.pid)}` : "top earner"}</small></div>
          <div><b>{catches.length ? `≈${fmt(total / catches.length, 1)}g` : "—"}</b><small>per fish</small></div>
          <div><b>{rows.length ? `≈${fmt(total / rows.length, 0)}g` : "—"}</b><small>per player</small></div>
          <div><b>{catches.length}</b><small>fish</small></div>
        </div>

        <h3 className="eyebrow">Who earned it</h3>
        {rows.every((r) => r.v >= 0) && posSum > 0
          ? <ShareDonut rows={rows} members={members} name={name} total={posSum} />
          : <div className="gshare">{/* someone lost gold: a pie can't show that, so up/down bars */}
          {rows.map((r) => (
            <div key={r.pid} className="gsrow" title={`${name(r.pid)}: ${mode === "gambles" ? signed(r.v, 0) : `≈${fmt(r.v, 0)}`}g · ${r.n} fish`}>
              <span className="gc-name"><i style={{ background: members[r.pid]?.color ?? "#888" }} />{name(r.pid)}</span>
              <span className="gsbar"><i className={r.v < 0 ? "neg" : mode === "gambles" ? "pos" : undefined} style={{ width: `${(Math.abs(r.v) / maxAbs) * 100}%` }} /></span>
              <span className={`gsv ${mode === "gambles" || r.v < 0 ? (r.v >= 0 ? "up" : "down") : "gold"}`}>{mode === "gambles" || r.v < 0 ? signed(r.v, 0) : `≈${fmt(r.v, 0)}`}g</span>
              <span className="gsp">{r.v > 0 && posSum > 0 ? `${Math.round((r.v / posSum) * 100)}%` : "—"}</span>
            </div>
          ))}
          </div>}

        <RunningGold catches={catches} gambles={gambles} mode={mode} name={name} />

        {spTop.length > 0 && <>
          <h3 className="eyebrow">Where it came from · by fish</h3>
          <div className="gshare">
            {spTop.map((s) => (
              <div key={s.fish} className="gsrow" title={`${s.fish}: ${s.n} caught · ${mode === "gambles" ? signed(s.v, 0) : `≈${fmt(s.v, 0)}`}g`}>
                <span className="gc-name">{s.fish} <small>×{s.n}</small></span>
                <span className="gsbar"><i className={s.v < 0 ? "neg" : mode === "gambles" ? "pos" : undefined} style={{ width: `${(Math.abs(s.v) / spMax) * 100}%` }} /></span>
                <span className={`gsv ${mode === "gambles" || s.v < 0 ? (s.v >= 0 ? "up" : "down") : "gold"}`}>{mode === "gambles" || s.v < 0 ? signed(s.v, 0) : `≈${fmt(s.v, 0)}`}g</span>
                <span className="gsp">{s.v > 0 && total > 0 ? `${Math.round((s.v / total) * 100)}%` : "—"}</span>
              </div>
            ))}
            {spRest.length > 0 && <p className="hint">+ {spRest.length} more species, ≈{fmt(spRest.reduce((a, s) => a + s.v, 0), 0)}g together</p>}
          </div>
        </>}

        <table className="t gc-table">
          <thead><tr><th>Player</th><th className="n">Fish</th><th className="n">Gold</th><th className="n">Share</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.pid} className="static">
                <td><span className="gc-name"><i style={{ background: members[r.pid]?.color ?? "#888" }} />{name(r.pid)}</span></td>
                <td className="n">{r.n}</td>
                <td className={`n ${r.v < 0 ? "down" : "gold"}`}>{r.v < 0 || mode === "gambles" ? signed(r.v, 0) : `≈${fmt(r.v, 0)}`}g</td>
                <td className="n">{r.v > 0 && posSum > 0 ? `${Math.round((r.v / posSum) * 100)}%` : "—"}</td>
              </tr>
            ))}
            {rows.length > 1 && <tr className="tot"><td>Everyone</td><td className="n">{catches.length}</td><td className="n">{mode === "gambles" ? signed(total, 0) : `≈${fmt(total, 0)}`}g</td><td className="n">100%</td></tr>}
          </tbody>
        </table>
        <p className="hint">Counted as set under Value in Players ({mode === "total" ? "catches plus gamble results" : mode === "catches" ? "catches only" : "gamble results only"}). Catch gold is the trader price before cooking and totem buffs.</p>
      </div>
    </div>
  );
}

/** the group's gold through the session (one line: catches and/or gamble results, by the chosen setting) */
function RunningGold({ catches, gambles, mode, name }: { catches: Catch[]; gambles: Gamble[]; mode: ValueMode; name: (pid: string) => string }) {
  const [ref, w] = useWidth();
  const [hover, setHover] = useState<number | null>(null);
  const pts = useMemo(() => {
    const ev = [
      ...(mode === "gambles" ? [] : catches.map((c) => ({ at: c.at, d: catchGold(c) ?? 0, what: `${c.fish} caught`, pid: c.pid }))),
      ...(mode === "catches" ? [] : gambles.map((g) => ({ at: g.at, d: g.after - g.before, what: `${g.fish} gamble`, pid: g.pid }))),
    ].sort((a, b) => a.at - b.at);
    let s = 0;
    return ev.map((e) => ({ ...e, v: (s += e.d) }));
  }, [catches, gambles, mode]);
  if (pts.length < 2) return null;
  const lo = Math.min(0, ...pts.map((p) => p.v)), hi = Math.max(0, ...pts.map((p) => p.v));
  const ys = ticks(lo, hi);
  const yLo = Math.min(lo, ys[0]), yHi = Math.max(hi, ys[ys.length - 1]);
  const t0 = pts[0].at, t1 = pts[pts.length - 1].at;
  const x = (t: number) => PAD.l + (t1 > t0 ? ((t - t0) / (t1 - t0)) * (w - PAD.l - PAD.r) : 0);
  const y = (v: number) => PAD.t + ((yHi - v) / (yHi - yLo || 1)) * (H - PAD.t - PAD.b);
  const d = `M${x(t0)},${y(0)}` + pts.map((p) => `H${x(p.at)}V${y(p.v)}`).join("");
  const last = pts[pts.length - 1];
  const h = hover != null ? pts[hover] : null;
  const onMove = (e: React.PointerEvent) => {
    const mx = e.clientX - (e.currentTarget as SVGElement).getBoundingClientRect().left;
    let best = 0;
    pts.forEach((p, i) => { if (Math.abs(x(p.at) - mx) < Math.abs(x(pts[best].at) - mx)) best = i; });
    setHover(best);
  };
  return (
    <>
      <h3 className="eyebrow">Through the session</h3>
      <div className="gc-chart" ref={ref}>
        <svg width={w} height={H} onPointerMove={onMove} onPointerLeave={() => setHover(null)} role="img" aria-label={`Gold through the session, ending at ${fmt(last.v, 0)}`}>
          <Axes w={w} y={y} ys={ys} t0={t0} t1={t1} />
          <path d={d} className="gc-line gold" />
          <circle cx={x(last.at)} cy={y(last.v)} r={4} className="gc-end gold" />
          <text x={x(last.at) - 6} y={y(last.v) - 9} textAnchor="end" className="gc-lbl">{mode === "gambles" ? signed(last.v, 0) : `≈${fmt(last.v, 0)}`}g</text>
          {h && <>
            <line x1={x(h.at)} x2={x(h.at)} y1={PAD.t} y2={H - PAD.b} className="gc-cross" />
            <circle cx={x(h.at)} cy={y(h.v)} r={4.5} className="gc-dot gold" />
          </>}
        </svg>
        {h && <Tip x={x(h.at)} y={y(h.v)} w={w}>
          <b>{mode === "gambles" ? signed(h.v, 0) : `≈${fmt(h.v, 0)}`}g</b> by {clock(h.at)}<br />
          {name(h.pid)} · {h.what} <span className={h.d >= 0 ? "up" : "down"}>{signed(h.d)}g</span>
        </Tip>}
      </div>
    </>
  );
}

/** each player's share as a donut in their colour, with a legend that names them (colour is never the only cue) */
function ShareDonut({ rows, members, name, total }: { rows: { pid: string; v: number; n: number }[]; members: Record<string, Member>; name: (pid: string) => string; total: number }) {
  const [hot, setHot] = useState<string | null>(null);
  const R = 84, r = 54, C = 92, GAP = 2; // outer/inner radius, centre, px gap between slices
  let a0 = -Math.PI / 2;
  const slices = rows.filter((x) => x.v > 0).map((x) => {
    const span = (x.v / total) * Math.PI * 2;
    const s = { ...x, a0, a1: a0 + span };
    a0 += span;
    return s;
  });
  const arc = (s: { a0: number; a1: number }) => {
    if (slices.length === 1) return `M${C},${C - R}A${R},${R} 0 1 1 ${C - 0.01},${C - R}ZM${C},${C - r}A${r},${r} 0 1 0 ${C + 0.01},${C - r}Z`;
    const po = GAP / 2 / R, pi = GAP / 2 / r; // trim each edge so neighbours sit a fixed gap apart
    const o0 = s.a0 + po, o1 = s.a1 - po, i0 = s.a0 + pi, i1 = s.a1 - pi;
    if (o1 <= o0) return "";
    const large = o1 - o0 > Math.PI ? 1 : 0;
    const p = (a: number, rad: number) => `${C + rad * Math.cos(a)},${C + rad * Math.sin(a)}`;
    return `M${p(o0, R)}A${R},${R} 0 ${large} 1 ${p(o1, R)}L${p(i1, r)}A${r},${r} 0 ${large} 0 ${p(i0, r)}Z`;
  };
  const h = slices.find((x) => x.pid === hot);
  return (
    <div className="donut">
      <svg width={C * 2} height={C * 2} viewBox={`0 0 ${C * 2} ${C * 2}`} role="img" aria-label="Share of gold by player">
        {slices.map((x) => (
          <path key={x.pid} d={arc(x)} fill={members[x.pid]?.color ?? "#888"} className={hot && hot !== x.pid ? "dim" : undefined}
            onPointerEnter={() => setHot(x.pid)} onPointerLeave={() => setHot(null)}>
            <title>{`${name(x.pid)}: ≈${fmt(x.v, 0)}g (${Math.round((x.v / total) * 100)}%)`}</title>
          </path>
        ))}
        <text x={C} y={C - 4} textAnchor="middle" className="dn-big">{h ? `${Math.round((h.v / total) * 100)}%` : `≈${fmt(total, 0)}`}</text>
        <text x={C} y={C + 15} textAnchor="middle" className="dn-sub">{h ? name(h.pid) : "gold"}</text>
      </svg>
      <ol className="dn-legend">
        {slices.map((x, i) => {
          const m = members[x.pid];
          return (
            <li key={x.pid} className={hot === x.pid ? "hot" : hot ? "dim" : undefined} onPointerEnter={() => setHot(x.pid)} onPointerLeave={() => setHot(null)}>
              <span className="dn-sw" style={{ background: m?.color ?? "#888" }} />
              {m?.avatar ? <img src={m.avatar} alt="" referrerPolicy="no-referrer" /> : <span className="dn-av" style={{ background: m?.color ?? "#888" }}>{name(x.pid).charAt(0).toUpperCase()}</span>}
              <span className="dn-name"><small>#{i + 1}</small> {name(x.pid)}</span>
              <span className="dn-g">≈{fmt(x.v, 0)}g</span>
              <span className="dn-p">{Math.round((x.v / total) * 100)}%</span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
