import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { BAIT_SCORE, MAPS, loadMarkers, worldToPct, type MapId, type Marker } from "../gameData";
import type { Catch, Member } from "../session";
import { clock, lb } from "../util";
import { iconKind, MarkerIcon } from "./MapIcons";
import { CatchCard } from "./CatchCard";

interface Tab { id: MapId; name: string; color: string; on: boolean; count?: number; here?: boolean; pick: () => void }
interface Props { map: MapId; catches: Catch[]; members: Record<string, Member>; focusId?: number | null; selected?: string | null; tabs?: Tab[]; overlay?: ReactNode; insetLeft?: number; stats?: ReactNode;
  /** fly to markers whose label matches (e.g. the gambling pool); `n` changes to fly again */
  spot?: { match: string; n: number } | null }

const MAXS = 8;
const MINS = 0.5; // "whole map" may shrink below the view's short side so it fits beside the catch feed
// same marker set and colours as the field guide's map
const MK: Record<string, [label: string, color: string]> = {
  structure: ["Structures", "#0ea5e9"], custom: ["Clinket's shop", "#22d3ee"], vehicle: ["Boat", "#a855f7"],
  bait: ["Bait spawns", "#10b981"], enemy: ["Enemies", "#f43f5e"], depth: ["Deepest water", "#ef4444"],
};
const LABELLED = new Set(["structure", "custom", "vehicle", "depth", "bait"]);
// bait spawns are labelled with what spawns there ("Worm Bait" -> "Worm")
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const labelText = (m: Marker) => (m.c === "bait" ? cap(m.l.replace(/\s*\bbait\b/i, "").trim() || m.l) : m.l);
const baitKey = (l: string) => l.replace(/\(.*?\)/g, "").replace(/\bbait\b/gi, "").replace(/inside.*$/i, "").trim().toLowerCase().replace(/s$/, "") || l.toLowerCase();
// bait score for a spawn label like "Penguin, Baby Penguin" (best of what spawns there); map labels that
// differ from the bait names in data.js are aliased
const BAIT_ALIAS: Record<string, string> = {
  frog: "bull frog", roach: "cockroach", anteater: "ant eater", "dart frog": "dart", "desert tortoise": "desert turtle",
  "baby gator": "croc bait", gorilla: "gorilla",
};
function baitScore(label: string): number | null {
  let best: number | null = null;
  for (const part of label.split(",")) {
    const n = part.replace(/\(.*?\)/g, "").replace(/\bbait\b/gi, "").replace(/inside.*$/i, "").trim().toLowerCase();
    const k = BAIT_ALIAS[n] ?? n;
    const v = BAIT_SCORE[k] ?? BAIT_SCORE[k.replace(/s$/, "")];
    if (v != null && (best == null || v > best)) best = v;
  }
  return best;
}
const BAIT_CHOICE_KEY = "gfl-baitshow";
const MIN_BAIT_SCORE = 30; // by default only bait worth 30+ is shown (unscored spawns count as below)
type Vis = Record<string, boolean>;
const VIS_KEY = "gfl-mapview";
const DEFAULT_VIS: Vis = { structure: true, custom: true, vehicle: true, bait: true, enemy: true, depth: true, heat: true, labels: true };
const loadVis = (): Vis => { try { return { ...DEFAULT_VIS, ...JSON.parse(localStorage.getItem(VIS_KEY) || "{}") }; } catch { return { ...DEFAULT_VIS }; } };
const START_ZOOM = 1.6; // one '+' step in from 'whole map'

export function MapView({ map, catches, members, focusId, selected, tabs = [], overlay, insetLeft = 0, stats, spot }: Props) {
  const [pop, setPop] = useState<number | null>(null); // catch whose detail card is open on the map
  const [spotHl, setSpotHl] = useState<string | null>(null);
  const inset = useRef(insetLeft);
  inset.current = insetLeft;
  const viewRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  const t = useRef({ s: 1, tx: 0, ty: 0, base: 0 });
  const touched = useRef(false); // user has panned/zoomed: stop auto-framing
  const [markers, setMarkers] = useState<Marker[]>([]);
  const [vis, setVis] = useState<Vis>(loadVis); // everything on by default, like the field guide
  const toggle = (k: string) => setVis((v) => { const n = { ...v, [k]: !v[k] }; localStorage.setItem(VIS_KEY, JSON.stringify(n)); return n; });
  const [bait, setBait] = useState<string | null>(null);
  const [baitOpen, setBaitOpen] = useState(false);
  // your own show/hide choices per bait type; anything you haven't chosen follows the default (MIN_BAIT_SCORE)
  const [baitChoice, setBaitChoice] = useState<Record<string, boolean>>(() => { try { return JSON.parse(localStorage.getItem(BAIT_CHOICE_KEY) || "{}"); } catch { return {}; } });
  const saveChoice = (c: Record<string, boolean>) => { setBaitChoice(c); localStorage.setItem(BAIT_CHOICE_KEY, JSON.stringify(c)); };
  const baitRef = useRef<HTMLSpanElement>(null);
  useEffect(() => { // close the bait list when clicking anywhere else
    if (!baitOpen) return;
    const off = (e: MouseEvent) => { if (!baitRef.current?.contains(e.target as Node)) setBaitOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setBaitOpen(false); };
    document.addEventListener("mousedown", off); document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", off); document.removeEventListener("keydown", esc); };
  }, [baitOpen]);
  const findBait = (k: string) => {
    if (bait === k) { setBait(null); return; }
    setBait(k);
    const ms = markers.filter((m) => m.c === "bait" && baitKey(m.l) === k);
    if (!ms.length) return;
    const xs = ms.map((m) => m.x), ys = ms.map((m) => m.y);
    const span = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys), 12);
    touched.current = true;
    centerOn((Math.max(...xs) + Math.min(...xs)) / 2, (Math.max(...ys) + Math.min(...ys)) / 2, Math.min(4, 70 / span), true);
  };

  useEffect(() => { setBait(null); loadMarkers().then((m) => setMarkers(m[map]?.markers ?? [])); }, [map]);
  const cats = useMemo(() => Object.keys(MK).filter((k) => markers.some((m) => m.c === k)), [markers]);
  const baits = useMemo(() => {
    const g = new Map<string, { label: string; n: number; score: number | null }>();
    for (const m of markers) if (m.c === "bait") { const k = baitKey(m.l); const e = g.get(k) ?? { label: cap(m.l.replace(/\s*\(.*?\)/, "").replace(/\s*bait$/i, "")), n: 0, score: baitScore(m.l) }; e.n++; g.set(k, e); }
    // most valuable bait first; unknown scores last
    return [...g.entries()].sort((a, b) => (b[1].score ?? -1) - (a[1].score ?? -1) || a[1].label.localeCompare(b[1].label));
  }, [markers]);
  const hiddenBait = useMemo(
    () => new Set(baits.filter(([b, g]) => !(baitChoice[b] ?? (g.score ?? 0) >= MIN_BAIT_SCORE)).map(([b]) => b)),
    [baits, baitChoice],
  );
  const toggleBait = (k: string) => saveChoice({ ...baitChoice, [k]: hiddenBait.has(k) });
  const setAllBait = (show: boolean) => saveChoice({ ...baitChoice, ...Object.fromEntries(baits.map(([b]) => [b, show])) });

  const dots = useMemo(() => catches.filter((c) => c.x != null && c.y != null).map((c) => ({ c, p: worldToPct(map, c.x!, c.y!) })), [catches, map]);
  const maxW = Math.max(1, ...dots.map((d) => d.c.weight));
  // where the crew is fishing: median position (ignores the odd far-away catch); map centre if no catches yet
  const median = (a: number[]) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.floor(s.length / 2)] : 50; };
  const home = useRef({ x: 50, y: 50 });
  home.current = { x: median(dots.map((d) => d.p.x)), y: median(dots.map((d) => d.p.y)) };

  // ---- pan / zoom (imperative for smoothness)
  /** keep the map in view: dragging may go a little past its edges (15% of the view, max 140px) */
  const clamp = (k: { base: number; s: number; tx: number; ty: number }) => {
    const v = viewRef.current;
    if (!v) return;
    const W = k.base * k.s, vw = v.clientWidth, vh = v.clientHeight;
    const mx = Math.min(140, vw * 0.15), my = Math.min(140, vh * 0.15);
    k.tx = W <= vw ? Math.min(Math.max(k.tx, -mx), vw - W + mx) : Math.min(Math.max(k.tx, vw - W - mx), mx);
    k.ty = W <= vh ? Math.min(Math.max(k.ty, -my), vh - W + my) : Math.min(Math.max(k.ty, vh - W - my), my);
  };
  const apply = () => {
    const inner = innerRef.current;
    if (!inner) return;
    const k = t.current;
    clamp(k);
    inner.style.width = inner.style.height = `${k.base * k.s}px`;
    inner.style.transform = `translate(${k.tx}px,${k.ty}px)`;
  };
  // ---- glide to a new view: only transform changes per frame (cheap), the real size is set once at the end
  const fly = useRef<{ raf: number; to: { s: number; tx: number; ty: number } } | null>(null);
  const finishFly = () => {
    const f = fly.current;
    if (!f) return;
    cancelAnimationFrame(f.raf);
    fly.current = null;
    Object.assign(t.current, f.to);
    if (innerRef.current) innerRef.current.style.willChange = "";
    apply();
  };
  const goTo = (s: number, tx: number, ty: number, animate: boolean) => {
    finishFly();
    const k = t.current, to = { base: k.base, s: Math.min(MAXS, Math.max(MINS, s)), tx, ty };
    clamp(to);
    const inner = innerRef.current;
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!animate || !inner || reduce || (Math.abs(to.s - k.s) < 0.01 && Math.hypot(to.tx - k.tx, to.ty - k.ty) < 2)) { Object.assign(k, to); apply(); return; }
    const s0 = k.s, x0 = k.tx, y0 = k.ty, t0 = performance.now();
    const ms = Math.min(700, 380 + Math.abs(Math.log(to.s / s0)) * 120);
    inner.style.transformOrigin = "0 0";
    inner.style.willChange = "transform"; // composited while gliding; dropped after so the map stays sharp
    const step = (now: number) => {
      const p = Math.min(1, (now - t0) / ms), e = 1 - Math.pow(1 - p, 3); // ease-out
      // zoom interpolated in log space so it feels even; translation follows
      const sc = s0 * Math.pow(to.s / s0, e);
      inner.style.transform = `translate(${x0 + (to.tx - x0) * e}px,${y0 + (to.ty - y0) * e}px) scale(${sc / s0})`;
      if (p < 1) fly.current!.raf = requestAnimationFrame(step);
      else finishFly();
    };
    fly.current = { raf: requestAnimationFrame(step), to: { s: to.s, tx: to.tx, ty: to.ty } };
  };
  const fit = (animate = false) => {
    const v = viewRef.current!; const k = t.current;
    k.base = Math.min(v.clientWidth, v.clientHeight);
    const free = v.clientWidth - inset.current; // the part of the map the catch feed doesn't cover
    const ns = Math.min(1, Math.min(free, v.clientHeight) / k.base) * 0.98;
    const W = k.base * ns;
    goTo(ns, inset.current + (free - W) / 2, (v.clientHeight - W) / 2, animate);
  };
  const zoomAt = (ns: number, mx: number, my: number, animate = false) => { finishFly(); const k = t.current; ns = Math.min(MAXS, Math.max(MINS, ns)); goTo(ns, mx - ((mx - k.tx) * ns) / k.s, my - ((my - k.ty) * ns) / k.s, animate); };
  const centerOn = (px: number, py: number, s: number, animate = false) => {
    const v = viewRef.current!; const k = t.current; const ns = Math.min(MAXS, Math.max(MINS, s));
    goTo(ns, inset.current + (v.clientWidth - inset.current) / 2 - (px / 100) * k.base * ns, v.clientHeight / 2 - (py / 100) * k.base * ns, animate);
  };

  const startView = (animate = false) => { const v = viewRef.current!; t.current.base = Math.min(v.clientWidth, v.clientHeight); centerOn(home.current.x, home.current.y, START_ZOOM, animate); };

  useLayoutEffect(() => {
    const v = viewRef.current!;
    touched.current = false;
    fit();
    const intro = requestAnimationFrame(() => startView(true)); // a new map opens whole, then glides in to where the fishing is
    const ro = new ResizeObserver(() => { if (fly.current) return; if (!touched.current) startView(); else { t.current.base = Math.min(v.clientWidth, v.clientHeight); apply(); } });
    const touch = (e: Event) => { if (!inOverlay(e)) { touched.current = true; finishFly(); } }; // grabbing the map ends a glide
    v.addEventListener("wheel", touch, { passive: true }); v.addEventListener("pointerdown", touch); v.addEventListener("dblclick", touch);
    ro.observe(v);
    const inOverlay = (e: Event) => !!(e.target as HTMLElement).closest(".mapoverlay,.mapopts");
    const onWheel = (e: WheelEvent) => { if (inOverlay(e)) return; e.preventDefault(); const r = v.getBoundingClientRect(); const d = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY; zoomAt(t.current.s * Math.exp(-d * 0.0018), e.clientX - r.left, e.clientY - r.top); };
    v.addEventListener("wheel", onWheel, { passive: false });
    const ptrs = new Map<number, { x: number; y: number }>();
    let last = { x: 0, y: 0 }, pinch: { d: number; s: number } | null = null, downAt = { x: -99, y: -99 };
    const down = (e: PointerEvent) => {
      if ((e.target as HTMLElement).closest(".mapctl,.mapoverlay,.mapopts,.cdot,.cpop")) return;
      downAt = { x: e.clientX, y: e.clientY };
      ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY }); v.setPointerCapture(e.pointerId); last = { x: e.clientX, y: e.clientY }; v.classList.add("dragging");
      if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, s: t.current.s }; }
    };
    const move = (e: PointerEvent) => {
      if (!ptrs.has(e.pointerId)) return;
      ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (ptrs.size === 2 && pinch) { const [a, b] = [...ptrs.values()], r = v.getBoundingClientRect(); zoomAt((pinch.s * Math.hypot(a.x - b.x, a.y - b.y)) / pinch.d, (a.x + b.x) / 2 - r.left, (a.y + b.y) / 2 - r.top); return; }
      t.current.tx += e.clientX - last.x; t.current.ty += e.clientY - last.y; last = { x: e.clientX, y: e.clientY }; apply();
    };
    const up = (e: PointerEvent) => { ptrs.delete(e.pointerId); if (ptrs.size < 2) pinch = null; if (!ptrs.size) v.classList.remove("dragging"); else last = [...ptrs.values()][0]; };
    // a click on the bare map (not the end of a drag) closes a catch card; double-click does nothing
    const dbl = (e: MouseEvent) => {
      if ((e.target as HTMLElement).closest(".mapctl,.mapoverlay,.mapopts,.cdot,.cpop")) return;
      if (Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) < 5) setPop(null);
    };
    v.addEventListener("pointerdown", down); v.addEventListener("pointermove", move); v.addEventListener("pointerup", up); v.addEventListener("pointercancel", up); v.addEventListener("click", dbl);
    return () => { cancelAnimationFrame(intro); if (fly.current) cancelAnimationFrame(fly.current.raf); fly.current = null; ro.disconnect(); v.removeEventListener("wheel", touch); v.removeEventListener("pointerdown", touch); v.removeEventListener("dblclick", touch); v.removeEventListener("wheel", onWheel); v.removeEventListener("pointerdown", down); v.removeEventListener("pointermove", move); v.removeEventListener("pointerup", up); v.removeEventListener("pointercancel", up); v.removeEventListener("click", dbl); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [map]);

  useEffect(() => { if (!touched.current && viewRef.current) startView(true); // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dots.length > 0, Math.round(home.current.x), Math.round(home.current.y), insetLeft]);

  // fly to a catch picked from the list
  useEffect(() => {
    if (focusId == null) return;
    const d = dots.find((x) => x.c.id === focusId);
    if (d) { touched.current = true; centerOn(d.p.x, d.p.y, Math.max(3, t.current.s), true); setPop(d.c.id); }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusId]);

  useEffect(() => {
    if (!spot) return;
    const re = new RegExp(spot.match, "i");
    const ms = markers.filter((m) => re.test(m.l));
    if (!ms.length) return;
    const xs = ms.map((m) => m.x), ys = ms.map((m) => m.y);
    const span = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys), 10);
    touched.current = true;
    centerOn((Math.max(...xs) + Math.min(...xs)) / 2, (Math.max(...ys) + Math.min(...ys)) / 2, Math.min(4, 60 / span), true);
    setSpotHl(spot.match);
    const tm = setTimeout(() => setSpotHl(null), 2600);
    return () => clearTimeout(tm);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spot?.n, markers]);
  useEffect(() => {
    if (pop == null) return;
    const k = (e: KeyboardEvent) => e.key === "Escape" && setPop(null);
    addEventListener("keydown", k);
    return () => removeEventListener("keydown", k);
  }, [pop]);

  const describe = (c: Catch) => `${members[c.pid]?.name ?? c.pid}: ${c.fish} · ${lb(c.weight)} · ${c.bait ?? "?"}${c.depth != null ? ` · depth ${Math.round(c.depth)}` : ""} · day ${c.day} · ${clock(c.at)}`;

  return (
    <div className="mapbox">
      <div className="mapbar">
        {tabs.length ? <MapPicker tabs={tabs} /> : <h2>{MAPS[map].name}</h2>}
        {stats}
      </div>
      <div className="mapview" ref={viewRef}>
        <div className="mapinner" ref={innerRef}>
          <img className="bg" src={`/maps/${map}.webp`} alt={`Top-down map of the ${MAPS[map].name}`} draggable={false} />
          <img className="depth" src={`/maps/${map}-depth.webp`} alt="" draggable={false} style={{ opacity: vis.heat ? 0.6 : 0 }} />
          {markers.map((m, i) => {
            const hl = bait != null && m.c === "bait" && baitKey(m.l) === bait;
            if ((!vis[m.c] || (m.c === "bait" && hiddenBait.has(baitKey(m.l)))) && !hl) return null;
            const kind = iconKind(m);
            return (
              <span key={i}>
                <button className={`mk ${m.c} k-${kind}${hl || (spotHl && new RegExp(spotHl, "i").test(m.l)) ? " hl" : ""}`} style={{ left: `${m.x}%`, top: `${m.y}%`, ["--c" as string]: MK[m.c]?.[1] ?? "#fff" }}
                  title={m.l} aria-label={m.l}><MarkerIcon kind={kind} /></button>
                {(vis.labels && LABELLED.has(m.c) || kind === "maincabin") && <span className={`mlabel ${m.c} k-${kind}`} style={{ left: `${m.x}%`, top: `${m.y}%` }}>{labelText(m)}</span>}
              </span>
            );
          })}
          {dots.slice().reverse().sort((a, b) => Number(a.c.pid === selected) - Number(b.c.pid === selected)).map(({ c, p }) => {
            const size = 10 + 14 * Math.sqrt(c.weight / maxW);
            const fresh = c.fresh && Date.now() - c.fresh < 60_000;
            return (
              <button key={c.id} className={`cdot${fresh ? " fresh" : ""}${c.id === focusId || c.id === pop ? " focus" : ""}${selected && c.pid !== selected ? " dim" : ""}`} title={describe(c)} aria-label={describe(c)}
                onClick={() => setPop(pop === c.id ? null : c.id)}
                style={{ left: `${p.x}%`, top: `${p.y}%`, width: size, height: size, background: members[c.pid]?.color ?? "#fff" }} />
            );
          })}
          {(() => {
            const d = pop != null ? dots.find((x) => x.c.id === pop) : null;
            return d ? <CatchCard c={d.c} m={members[d.c.pid]} x={d.p.x} y={d.p.y} onClose={() => setPop(null)} /> : null;
          })()}
        </div>
        {overlay && <div className="mapoverlay">{overlay}</div>}
        <div className="mapopts" style={{ left: insetLeft + 10 }}>
          {cats.map((k) => k !== "bait" || !baits.length
            ? <button key={k} className="tg" style={{ ["--c" as string]: MK[k][1] }} aria-pressed={vis[k]} onClick={() => toggle(k)}><i />{MK[k][0]}</button>
            : (
              <span key={k} className="tgsplit" ref={baitRef} style={{ ["--c" as string]: MK[k][1] }}>
                <button className="tg" aria-pressed={vis[k]} onClick={() => toggle(k)}><i />{MK[k][0]}{hiddenBait.size > 0 && baits.some(([b]) => hiddenBait.has(b)) ? <small className="cnt">{baits.filter(([b]) => !hiddenBait.has(b)).length}/{baits.length}</small> : null}</button>
                <button className="tg caret" aria-pressed={vis[k]} aria-haspopup="true" aria-expanded={baitOpen} title="Choose which bait spawns to show" onClick={() => setBaitOpen((o) => !o)}>▾</button>
                {baitOpen && (
                  <div className="baitmenu" role="group" aria-label="Bait spawns to show">
                    <div className="bmhead">
                      <span className="eyebrow">Sorted by bait value</span>
                      <button onClick={() => setAllBait(true)}>All</button>
                      <button onClick={() => setAllBait(false)}>None</button>
                    </div>
                    {baits.map(([b, g]) => (
                      <div key={b} className={`bmrow${bait === b ? " on" : ""}`}>
                        <label>
                          <input type="checkbox" checked={!hiddenBait.has(b)} onChange={() => toggleBait(b)} />
                          <span className="bmname">{g.label}</span>
                          {g.n > 1 && <small>×{g.n}</small>}
                        </label>
                        <span className="bmscore" title="Bait value (score)">{g.score ?? "?"}</span>
                        <button className="bmfind" title={bait === b ? "Stop highlighting" : `Zoom to ${g.label}`} aria-pressed={bait === b} onClick={() => findBait(b)}>⌖</button>
                      </div>
                    ))}
                  </div>
                )}
              </span>
            ))}
          <button className="tg" style={{ ["--c" as string]: "#facc15" }} aria-pressed={vis.heat} onClick={() => toggle("heat")}>Depth chart</button>
          <button className="tg" aria-pressed={vis.labels} onClick={() => toggle("labels")}>Labels</button>
        </div>
        <div className="mapctl">
          <button title="Zoom in" onClick={() => { touched.current = true; const v = viewRef.current!; zoomAt(fly.current ? fly.current.to.s * 1.6 : t.current.s * 1.6, v.clientWidth / 2, v.clientHeight / 2, true); }}>+</button>
          <button title="Zoom out" onClick={() => { touched.current = true; const v = viewRef.current!; zoomAt(fly.current ? fly.current.to.s / 1.6 : t.current.s / 1.6, v.clientWidth / 2, v.clientHeight / 2, true); }}>−</button>
          <button title="Whole map" onClick={() => { touched.current = true; fit(true); }}>⤢</button>
        </div>
      </div>
    </div>
  );
}

/** the map in view as one tab-styled button; click it to pick another map */
function MapPicker({ tabs }: { tabs: Tab[] }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const off = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    addEventListener("pointerdown", off); addEventListener("keydown", esc);
    return () => { removeEventListener("pointerdown", off); removeEventListener("keydown", esc); };
  }, [open]);
  const cur = tabs.find((t) => t.on) ?? tabs[0];
  const label = (t: Tab) => <>{t.here && <i className="here" />}{t.name}{t.count ? <small>{t.count}</small> : null}</>;
  return (
    <div className="mappick" ref={ref}>
      <button className="maptab cur" aria-haspopup="listbox" aria-expanded={open} style={{ ["--mc" as string]: cur.color }} onClick={() => setOpen((o) => !o)}
        title={`${cur.name}${cur.here ? " (where you are)" : ""} · pick another map`}>
        {label(cur)}<svg className="mpcar" width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M2 3.5 5 6.5 8 3.5" /></svg>
      </button>
      {open && (
        <div className="mapmenu" role="listbox" aria-label="Map">
          {tabs.map((t) => (
            <button key={t.id} role="option" aria-selected={t.on} className="maptab" style={{ ["--mc" as string]: t.color }} onClick={() => { t.pick(); setOpen(false); }}
              title={`${t.name}${t.here ? " (where you are)" : ""}${t.count ? `: ${t.count} catches this session` : ""}`}>{label(t)}</button>
          ))}
        </div>
      )}
    </div>
  );
}
