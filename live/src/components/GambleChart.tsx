import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Gamble, Member } from "../session";
import { fmt, hm } from "../util";
import { signed } from "../valueMode";
import { OverlayScroll } from "./OverlayScroll";

/**
 * Gambles this session: win rate, net gold, a running total and every gamble as an up/down bar.
 * Filter by player. Identity is never colour-alone: players are named in the chips and table
 * (the colour dot is only a cue), and the bars' direction carries win/loss, the colour just repeats it.
 */
export function GambleChart({ gambles, members, initial, onClose }: { gambles: Gamble[]; members: Record<string, Member>; initial: string | null; onClose: () => void }) {
  const [who, setWho] = useState<string | null>(initial);
  useModal(onClose);

  const players = useMemo(() => {
    const m = new Map<string, Gamble[]>();
    for (const g of gambles) m.set(g.pid, [...(m.get(g.pid) ?? []), g]);
    return [...m.entries()].map(([pid, gs]) => ({ pid, ...stat(gs) })).sort((a, b) => b.net - a.net);
  }, [gambles]);
  const list = useMemo(() => (who ? gambles.filter((g) => g.pid === who) : gambles).slice().sort((a, b) => a.at - b.at), [gambles, who]);
  const st = stat(list);
  const name = (pid: string) => members[pid]?.name ?? `Player ${pid}`;

  return (
    <div className="gc-bg" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <OverlayScroll className="gc" bodyClassName="gc-body" role="dialog" aria-label="Gambles this session">
        <div className="gc-head">
          <h2>Gambles</h2>
          <button className="fclose" onClick={onClose} title="Close (Esc)">✕</button>
        </div>
        <div className="gc-filter" role="group" aria-label="Show gambles by">
          <button aria-pressed={!who} onClick={() => setWho(null)}>Everyone <small>{gambles.length}</small></button>
          {players.map((p) => (
            <button key={p.pid} aria-pressed={who === p.pid} onClick={() => setWho(p.pid)}>
              <i style={{ background: members[p.pid]?.color ?? "#888" }} />{name(p.pid)} <small>{p.n}</small>
            </button>
          ))}
        </div>

        <div className="gc-tiles">
          <div className="gc-hero"><b>{st.n ? `${Math.round(st.rate * 100)}%` : "—"}</b><small>win rate · {st.won} won, {st.n - st.won} lost</small></div>
          <div><b className={st.net >= 0 ? "up" : "down"}>{signed(st.net, 0)}g</b><small>net gold</small></div>
          <div><b>{st.best ? <span className="up">{signed(st.best.after - st.best.before, 0)}g</span> : "—"}</b><small>{st.best ? `best · ${st.best.fish}` : "best"}</small></div>
          <div><b>{st.worst ? <span className="down">{signed(st.worst.after - st.worst.before, 0)}g</span> : "—"}</b><small>{st.worst ? `worst · ${st.worst.fish}` : "worst"}</small></div>
          <div><b>{st.n ? `${signed(st.avgPct, 0)}%` : "—"}</b><small>average change</small></div>
        </div>

        {list.length === 0 ? <p className="hint">No gambles {who ? `by ${name(who)} ` : ""}this session.</p> : <>
          <h3 className="eyebrow">Running total{who ? ` · ${name(who)}` : ""}</h3>
          <RunningTotal list={list} name={name} />
          <h3 className="eyebrow">Each gamble · above the line won, below lost</h3>
          <Bars list={list} name={name} />
        </>}

        <table className="t gc-table">
          <thead><tr><th>Player</th><th className="n">Gambles</th><th className="n">Won</th><th className="n">Win rate</th><th className="n">Net</th><th className="n">Best</th></tr></thead>
          <tbody>
            {players.map((p) => (
              <tr key={p.pid} className={who === p.pid ? "on" : undefined} onClick={() => setWho(who === p.pid ? null : p.pid)} title="Show only this player">
                <td><span className="gc-name"><i style={{ background: members[p.pid]?.color ?? "#888" }} />{name(p.pid)}</span></td>
                <td className="n">{p.n}</td>
                <td className="n">{p.won}</td>
                <td className="n">{Math.round(p.rate * 100)}%</td>
                <td className={`n ${p.net >= 0 ? "up" : "down"}`}>{signed(p.net, 0)}g</td>
                <td className="n">{p.best ? `${signed(p.best.after - p.best.before, 0)}g` : "—"}</td>
              </tr>
            ))}
            {players.length > 1 && (
              <tr className="tot"><td>Everyone</td><td className="n">{gambles.length}</td><td className="n">{stat(gambles).won}</td><td className="n">{Math.round(stat(gambles).rate * 100)}%</td>
                <td className={`n ${stat(gambles).net >= 0 ? "up" : "down"}`}>{signed(stat(gambles).net, 0)}g</td><td /></tr>
            )}
          </tbody>
        </table>
      </OverlayScroll>
    </div>
  );
}

function stat(gs: Gamble[]) {
  const d = (g: Gamble) => g.after - g.before;
  const won = gs.filter((g) => d(g) > 0).length;
  const best = gs.reduce<Gamble | null>((a, g) => (!a || d(g) > d(a) ? g : a), null);
  const worst = gs.reduce<Gamble | null>((a, g) => (!a || d(g) < d(a) ? g : a), null);
  const pcts = gs.filter((g) => g.before > 0).map((g) => (d(g) / g.before) * 100);
  return {
    n: gs.length, won, rate: gs.length ? won / gs.length : 0, net: gs.reduce((a, g) => a + d(g), 0),
    best: best && d(best) > 0 ? best : null, worst: worst && d(worst) < 0 ? worst : null,
    avgPct: pcts.length ? pcts.reduce((a, b) => a + b, 0) / pcts.length : 0,
  };
}

/** while a modal is open: Esc closes it, and the page behind it doesn't scroll */
export function useModal(onClose: () => void) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    addEventListener("keydown", k);
    const html = document.documentElement, prev = [html.style.overflow, document.body.style.overflow, document.body.style.paddingRight];
    const bar = innerWidth - html.clientWidth; // keep the layout from jumping when the scrollbar goes away
    html.style.overflow = "hidden"; document.body.style.overflow = "hidden";
    if (bar > 0) document.body.style.paddingRight = `${bar}px`;
    return () => {
      removeEventListener("keydown", k);
      [html.style.overflow, document.body.style.overflow, document.body.style.paddingRight] = prev;
    };
  }, [onClose]);
}

// ---- charts (plain SVG, measured to the panel width)

export const H = 150, PAD = { l: 46, r: 12, t: 10, b: 22 };
export const clock = hm;

export function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(600);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(el.clientWidth));
    ro.observe(el);
    setW(el.clientWidth);
    return () => ro.disconnect();
  }, []);
  return [ref, w] as const;
}
/** round ticks covering [lo, hi] */
export function ticks(lo: number, hi: number) {
  const span = hi - lo || 1, raw = span / 4, mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((k) => k * mag).find((s) => span / s <= 5) ?? raw;
  const out: number[] = [];
  // round outward so the extremes (a big loss, the top of the total) always sit inside a labelled tick
  for (let v = Math.floor(lo / step) * step; v <= Math.ceil(hi / step) * step + 1e-9; v += step) out.push(Math.round(v * 1e6) / 1e6);
  return out;
}
function frame(list: Gamble[], w: number, lo: number, hi: number) {
  const t0 = list[0].at, t1 = list[list.length - 1].at;
  const x = (t: number) => PAD.l + (t1 > t0 ? ((t - t0) / (t1 - t0)) * (w - PAD.l - PAD.r) : (w - PAD.l - PAD.r) / 2);
  const y = (v: number) => PAD.t + ((hi - v) / (hi - lo || 1)) * (H - PAD.t - PAD.b);
  return { x, y, t0, t1 };
}
export function Axes({ w, y, ys, t0, t1 }: { w: number; y: (v: number) => number; ys: number[]; t0: number; t1: number }) {
  return (
    <g className="gc-axis">
      {ys.map((v) => (
        <g key={v}>
          <line x1={PAD.l} x2={w - PAD.r} y1={y(v)} y2={y(v)} className={v === 0 ? "zero" : undefined} />
          <text x={PAD.l - 6} y={y(v)} dy="0.32em" textAnchor="end">{v === 0 ? "0" : signed(v, 0)}</text>
        </g>
      ))}
      <text x={PAD.l} y={H - 6} textAnchor="start">{clock(t0)}</text>
      {t1 > t0 && <text x={w - PAD.r} y={H - 6} textAnchor="end">{clock(t1)}</text>}
    </g>
  );
}
export function Tip({ x, y, w, children }: { x: number; y: number; w: number; children: React.ReactNode }) {
  const left = x > w - 190;
  return <div className="gc-tip" style={{ left: left ? undefined : x + 12, right: left ? w - x + 12 : undefined, top: Math.max(0, y - 10) }}>{children}</div>;
}

function RunningTotal({ list, name }: { list: Gamble[]; name: (pid: string) => string }) {
  const [ref, w] = useWidth();
  const [hover, setHover] = useState<number | null>(null);
  const pts = useMemo(() => { let s = 0; return list.map((g) => ({ g, v: (s += g.after - g.before) })); }, [list]);
  const lo = Math.min(0, ...pts.map((p) => p.v)), hi = Math.max(0, ...pts.map((p) => p.v));
  const ys = ticks(lo, hi);
  const { x, y, t0, t1 } = frame(list, w, Math.min(lo, ys[0]), Math.max(hi, ys[ys.length - 1]));
  // a step line: the total holds until the next gamble
  const d = pts.map((p, i) => `${i ? `H${x(p.g.at)}` : `M${x(p.g.at)},${y(0)}V${y(p.v)}`}${i ? `V${y(p.v)}` : ""}`).join("");
  const last = pts[pts.length - 1];
  const onMove = (e: React.PointerEvent) => {
    const r = (e.currentTarget as SVGElement).getBoundingClientRect(), mx = e.clientX - r.left;
    let best = 0;
    pts.forEach((p, i) => { if (Math.abs(x(p.g.at) - mx) < Math.abs(x(pts[best].g.at) - mx)) best = i; });
    setHover(best);
  };
  const h = hover != null ? pts[hover] : null;
  return (
    <div className="gc-chart" ref={ref}>
      <svg width={w} height={H} onPointerMove={onMove} onPointerLeave={() => setHover(null)} role="img" aria-label={`Running gamble total, ending at ${signed(last.v, 0)} gold`}>
        <Axes w={w} y={y} ys={ys} t0={t0} t1={t1} />
        <path d={d} className="gc-line" />
        <circle cx={x(last.g.at)} cy={y(last.v)} r={4} className="gc-end" />
        <text x={x(last.g.at) - 6} y={y(last.v) - 9} textAnchor="end" className="gc-lbl">{signed(last.v, 0)}g</text>
        {h && <>
          <line x1={x(h.g.at)} x2={x(h.g.at)} y1={PAD.t} y2={H - PAD.b} className="gc-cross" />
          <circle cx={x(h.g.at)} cy={y(h.v)} r={4.5} className="gc-dot" />
        </>}
      </svg>
      {h && <Tip x={x(h.g.at)} y={y(h.v)} w={w}>
        <b>{signed(h.v, 0)}g</b> total after #{hover! + 1}<br />
        {name(h.g.pid)} · {h.g.fish} <span className={h.g.after >= h.g.before ? "up" : "down"}>{signed(h.g.after - h.g.before)}g</span><br />
        <small>{clock(h.g.at)}</small>
      </Tip>}
    </div>
  );
}

function Bars({ list, name }: { list: Gamble[]; name: (pid: string) => string }) {
  const [ref, w] = useWidth();
  const [hover, setHover] = useState<number | null>(null);
  const ds = list.map((g) => g.after - g.before);
  const lo = Math.min(0, ...ds), hi = Math.max(0, ...ds);
  const ys = ticks(lo, hi);
  const { y, t0, t1 } = frame(list, w, Math.min(lo, ys[0]), Math.max(hi, ys[ys.length - 1]));
  // evenly spaced in time order (gambles bunch up; spacing by time would overlap them)
  const inner = w - PAD.l - PAD.r, slot = inner / list.length, bw = Math.max(2, Math.min(18, slot - 2));
  const cx = (i: number) => PAD.l + slot * (i + 0.5);
  const h = hover != null ? list[hover] : null;
  return (
    <div className="gc-chart" ref={ref}>
      <svg width={w} height={H} onPointerLeave={() => setHover(null)} role="img" aria-label={`${list.length} gambles, ${ds.filter((d) => d > 0).length} won`}>
        <Axes w={w} y={y} ys={ys} t0={t0} t1={t1} />
        {list.map((g, i) => {
          const d = ds[i], top = y(Math.max(0, d)), bot = y(Math.min(0, d)), hgt = Math.max(1.5, bot - top);
          const r = Math.min(4, bw / 2, hgt);
          // rounded only at the data end, square on the zero line
          const path = d >= 0
            ? `M${cx(i) - bw / 2},${bot}V${top + r}Q${cx(i) - bw / 2},${top} ${cx(i) - bw / 2 + r},${top}H${cx(i) + bw / 2 - r}Q${cx(i) + bw / 2},${top} ${cx(i) + bw / 2},${top + r}V${bot}Z`
            : `M${cx(i) - bw / 2},${top}V${top + hgt - r}Q${cx(i) - bw / 2},${top + hgt} ${cx(i) - bw / 2 + r},${top + hgt}H${cx(i) + bw / 2 - r}Q${cx(i) + bw / 2},${top + hgt} ${cx(i) + bw / 2},${top + hgt - r}V${top}Z`;
          return (
            <g key={g.id} onPointerEnter={() => setHover(i)}>
              <rect x={cx(i) - slot / 2} y={PAD.t} width={slot} height={H - PAD.t - PAD.b} fill="transparent" />
              <path d={path} className={`gc-bar ${d >= 0 ? "won" : "lost"}${hover === i ? " hot" : ""}`} />
            </g>
          );
        })}
      </svg>
      {h && <Tip x={cx(hover!)} y={y(Math.max(0, ds[hover!]))} w={w}>
        <b className={ds[hover!] >= 0 ? "up" : "down"}>{signed(ds[hover!])}g</b> {h.before > 0 ? `(${signed((ds[hover!] / h.before) * 100, 0)}%)` : ""}<br />
        {name(h.pid)} · {h.fish}<br />
        <small>{fmt(h.before, 1)}g → {fmt(h.after, 1)}g · {clock(h.at)}</small>
      </Tip>}
    </div>
  );
}
