import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { BAIT_SCORE, MAPS, loadMarkers, worldToPct, type MapId, type MapInfo, type Marker, type SpotTier } from "../gameData";
import type { Catch, Gamble, Member } from "../session";
import { clock, lb } from "../util";
import { iconKind, MarkerIcon } from "./MapIcons";
import { baitImgFor, enemyImgFor } from "../mapImages";
import { CatchCard, cardOpensBelow } from "./CatchCard";
import { MarkerCard } from "./MarkerCard";
import { DepthLegend, ValueCard, ValueLegend } from "./ValueCard";

interface Tab { id: MapId; name: string; color: string; on: boolean; count?: number; here?: boolean; pick: () => void }
interface Props { map: MapId; catches: Catch[]; members: Record<string, Member>; focusId?: number | null; selected?: string | null; tabs?: Tab[]; overlay?: ReactNode; insetLeft?: number; stats?: ReactNode;
  /** fly to markers whose label matches (e.g. the gambling pool); `n` changes to fly again */
  spot?: { match: string; n: number } | null;
  /** where the layer toggles start (defaults to insetLeft) */
  toolsLeft?: number;
  /** this session's gambles (the gambling pool's card sums them up) */
  gambles?: Gamble[] }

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
const DEFAULT_VIS: Vis = { structure: true, custom: true, vehicle: true, bait: true, enemy: true, depth: true, heat: true, labels: true, value: false };
const loadVis = (): Vis => { try { return { ...DEFAULT_VIS, ...JSON.parse(localStorage.getItem(VIS_KEY) || "{}") }; } catch { return { ...DEFAULT_VIS }; } };
const START_ZOOM = 1.6; // one '+' step in from 'whole map'

export function MapView({ map, catches, members, focusId, selected, tabs = [], overlay, insetLeft = 0, stats, spot, toolsLeft, gambles = [] }: Props) {
  const cardRef = useRef<HTMLDivElement>(null);
  const slack = useRef(0); // extra room to pan past the edges (so a catch card can be brought into view)
  const [pop, setPopRaw] = useState<number | null>(null); // catch whose detail card is open on the map
  const [mpop, setMpopRaw] = useState<number | null>(null); // map marker whose info card is open
  const [vpop, setVpopRaw] = useState<number | null>(null); // gold spot whose card is open
  const setPop = (v: number | null) => { setPopRaw(v); if (v != null) { setMpopRaw(null); setVpopRaw(null); } };
  const setMpop = (v: number | null) => { setMpopRaw(v); if (v != null) { setPopRaw(null); setVpopRaw(null); } };
  const setVpop = (v: number | null) => { setVpopRaw(v); if (v != null) { setPopRaw(null); setMpopRaw(null); } };
  const [spotHl, setSpotHl] = useState<string | null>(null);
  const inset = useRef(insetLeft);
  inset.current = insetLeft;
  const viewRef = useRef<HTMLDivElement>(null);
  const innerRef = useRef<HTMLDivElement>(null);
  const t = useRef({ s: 1, tx: 0, ty: 0, base: 0 });
  const touched = useRef(false); // user has panned/zoomed: stop auto-framing
  const [markers, setMarkers] = useState<Marker[]>([]);
  const [info, setInfo] = useState<MapInfo | null>(null); // depth bands, gold spots
  const extRef = useRef<[number, number, number, number]>([0, 0, 100, 100]); // charted area, % of the picture (may reach past it)
  extRef.current = info?.ext ?? [0, 0, 100, 100];
  const extStyle = (e?: [number, number, number, number]) => (e ? { left: `${e[0]}%`, top: `${e[1]}%`, width: `${e[2] - e[0]}%`, height: `${e[3] - e[1]}%`, right: "auto", bottom: "auto" } : {});
  // ---- depth finder: hover anywhere to read the depth there (from <map>-depth.bin, loaded when first used)
  const [finder, setFinder] = useState(false);
  // which depth chart: the bottom (deepest catches) or where catches usually are (what your own catches read)
  const [depthMode, setDepthModeRaw] = useState<"bottom" | "typical">(() => (localStorage.getItem("gfl-depthmode") === "typical" ? "typical" : "bottom"));
  const setDepthMode = (m: "bottom" | "typical") => { setDepthModeRaw(m); localStorage.setItem("gfl-depthmode", m); };
  const gridRef = useRef<{ map: string; data: Uint8Array } | null>(null);
  const readoutRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!finder || !info?.depthGrid || gridRef.current?.map === map) return;
    let gone = false;
    fetch(`/maps/${map}-depth.bin`).then((r) => r.arrayBuffer()).then((b) => { if (!gone) gridRef.current = { map, data: new Uint8Array(b) }; }).catch(() => {});
    return () => { gone = true; };
  }, [finder, map, info]);
  /** [bottom, typical catch depth] at a point (% of the picture); null = no data there, undefined = still loading */
  const depthAt = (px: number, py: number): [number, number | null] | null | undefined => {
    const g = info?.depthGrid, e = info?.ext ?? [0, 0, 100, 100], d = gridRef.current;
    if (!g || !d || d.map !== map) return undefined;
    const gx = Math.floor((px - e[0]) / g.cell), gy = Math.floor((py - e[1]) / g.cell);
    if (gx < 0 || gy < 0 || gx >= g.w || gy >= g.h) return null;
    const k = g.layers?.length ?? 1, i = (gy * g.w + gx) * k;
    const b = d.data[i], t = k > 1 ? d.data[i + 1] : 0;
    return b ? [(b - 1) * g.unit, t ? (t - 1) * g.unit : null] : null;
  };
  const probe = (e: React.PointerEvent) => {
    const r = readoutRef.current, inner = innerRef.current, v = viewRef.current;
    if (!finder || !r || !inner || !v) return;
    if ((e.target as HTMLElement).closest(".mapctl,.mapoverlay,.mapopts,.cpop,.maplegend")) { r.hidden = true; return; }
    const ir = inner.getBoundingClientRect(), vr = v.getBoundingClientRect();
    const d = depthAt(((e.clientX - ir.left) / ir.width) * 100, ((e.clientY - ir.top) / ir.height) * 100);
    const bands = info?.depthBands ?? [];
    const shown = d ? (depthMode === "typical" && d[1] != null ? d[1] : d[0]) : null; // the chart on screen sets the colour
    const bi = shown == null ? -1 : bands.findIndex(([lim]) => lim == null || shown < lim);
    const n = (x: number) => (x >= 1000 ? (Math.round(x / 50) * 50).toLocaleString() : String(Math.round(x / 10) * 10));
    r.hidden = false;
    r.style.transform = `translate(${Math.round(e.clientX - vr.left + 16)}px,${Math.round(e.clientY - vr.top + 14)}px)`;
    r.innerHTML = d === undefined ? "Loading depths…" : d == null ? "<span class=\"dnone\">No depth data here</span>"
      : `<i style="background:${bands[bi]?.[1] ?? "#888"}"></i><span class="dl"><b>≈${n(d[0])}</b><small>bottom</small></span>`
        + (d[1] != null ? `<span class="dl"><b>≈${n(d[1])}</b><small>usual catch</small></span>` : "");
    v.querySelectorAll(".dbands i").forEach((el, i) => el.classList.toggle("on", i === bi));
  };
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

  useEffect(() => { setBait(null); setVpopRaw(null); loadMarkers().then((m) => { setMarkers(m[map]?.markers ?? []); setInfo(m[map] ?? null); }); }, [map]);
  const value = info?.value;
  const showValue = !!value && vis.value;
  // gold / silver / bronze spots (best areas for top, mid and basic bait): which tiers are shown
  const [tiers, setTiersRaw] = useState<SpotTier[]>(() => { try { return JSON.parse(localStorage.getItem("gfl-spottiers") || "") as SpotTier[]; } catch { return ["gold", "silver", "bronze"]; } });
  const toggleTier = (t: SpotTier) => setTiersRaw((cur) => { const n = cur.includes(t) ? cur.filter((x) => x !== t) : [...cur, t]; localStorage.setItem("gfl-spottiers", JSON.stringify(n)); return n; });
  const TIER_ORDER: SpotTier[] = ["bronze", "silver", "gold"]; // drawn bottom to top
  const spots = useMemo(() => (value?.spots ?? []).map((sp, i) => ({ sp, i })).filter(({ sp }) => !sp.tier || tiers.includes(sp.tier))
    .sort((a, b) => TIER_ORDER.indexOf(a.sp.tier ?? "gold") - TIER_ORDER.indexOf(b.sp.tier ?? "gold")), [value, tiers]); // eslint-disable-line react-hooks/exhaustive-deps
  const [useBait, setUseBait] = useState<string | null>(null); // a bait whose usage areas are outlined
  useEffect(() => setUseBait(null), [map]);
  const use = useBait ? value?.baitAreas?.[useBait] : null;
  const tierName = (t?: SpotTier) => (t === "silver" ? "Silver" : t === "bronze" ? "Bronze" : "Gold");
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
    const mx = Math.min(140, vw * 0.15) + slack.current, my = Math.min(140, vh * 0.15) + slack.current;
    // zoomed in: the map's left edge may come right out to the middle of the area beside the feed,
    // so the empty space past the map's west side can be viewed (zoomed out keeps the small margin)
    // ...and past every edge as far as the charted area reaches (people fish out in the open sea beyond the picture):
    // any point of it can be brought to the middle of the view
    const [e0, e1, e2, e3] = extRef.current, midX = inset.current + (vw - inset.current) * 0.5;
    const maxLeft = Math.max(mx, midX + slack.current, midX - (W * e0) / 100 + slack.current);
    const minLeft = Math.min(vw - W - mx, midX - W - slack.current, midX - (W * e2) / 100 - slack.current);
    const maxTop = Math.max(my, vh * 0.5 - (W * e1) / 100 + slack.current);
    const minTop = Math.min(vh - W - my, vh * 0.5 - W - slack.current, vh * 0.5 - (W * e3) / 100 - slack.current);
    k.tx = W <= vw ? Math.min(Math.max(k.tx, -mx), vw - W + mx) : Math.min(Math.max(k.tx, minLeft), maxLeft);
    k.ty = W <= vh ? Math.min(Math.max(k.ty, -my), vh - W + my) : Math.min(Math.max(k.ty, minTop), maxTop);
  };
  const apply = () => {
    const inner = innerRef.current;
    if (!inner) return;
    const k = t.current;
    clamp(k);
    // whole-pixel size and position: a fractional offset blurs every edge drawn on the map layer
    k.tx = Math.round(k.tx); k.ty = Math.round(k.ty);
    inner.style.width = inner.style.height = `${Math.round(k.base * k.s)}px`;
    inner.style.transform = `translate(${k.tx}px,${k.ty}px)`;
    inner.style.setProperty("--z", String(k.s)); // picture markers size with the zoom level
    const cl = cardRef.current;
    if (cl) { cl.style.width = cl.style.height = `${Math.round(k.base * k.s)}px`; cl.style.transform = `translate(${k.tx}px,${k.ty}px)`; }
    dispatchEvent(new Event("gfl-mapmove")); // open cards snap back to whole pixels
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
  const goTo = (s: number, tx: number, ty: number, animate: boolean, extra = 0) => {
    finishFly();
    slack.current = extra;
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
      const ftx = x0 + (to.tx - x0) * e, fty = y0 + (to.ty - y0) * e;
      inner.style.transform = `translate(${ftx}px,${fty}px) scale(${sc / s0})`;
      const cl = cardRef.current; // the card layer is resized, not scaled, so the card itself stays sharp
      if (cl) { cl.style.width = cl.style.height = `${k.base * sc}px`; cl.style.transform = `translate(${ftx}px,${fty}px)`; }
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
  /** put map point (px, py %) in the middle of the free area; `yFrac` places it lower (room for a card above it) */
  const centerOn = (px: number, py: number, s: number, animate = false, extra = 0, yFrac = 0.5) => {
    const v = viewRef.current!; const k = t.current; const ns = Math.min(MAXS, Math.max(MINS, s));
    goTo(ns, inset.current + (v.clientWidth - inset.current) / 2 - (px / 100) * k.base * ns, v.clientHeight * yFrac - (py / 100) * k.base * ns, animate, extra);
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
    const inOverlay = (e: Event) => !!(e.target as HTMLElement).closest(".mapoverlay,.mapopts,.maplegend");
    const onWheel = (e: WheelEvent) => { if (inOverlay(e)) return; e.preventDefault(); const r = v.getBoundingClientRect(); const d = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY; zoomAt(t.current.s * Math.exp(-d * 0.0018), e.clientX - r.left, e.clientY - r.top); };
    v.addEventListener("wheel", onWheel, { passive: false });
    const ptrs = new Map<number, { x: number; y: number }>();
    let last = { x: 0, y: 0 }, pinch: { d: number; s: number } | null = null, downAt = { x: -99, y: -99 };
    const down = (e: PointerEvent) => {
      if ((e.target as HTMLElement).closest(".mapctl,.mapoverlay,.mapopts,.cdot,.cpop,.mk,.vspot,.vareas path,.maplegend")) return;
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
      if ((e.target as HTMLElement).closest(".mapctl,.mapoverlay,.mapopts,.cdot,.cpop,.mk,.vspot,.vareas path,.maplegend")) return;
      if (Math.hypot(e.clientX - downAt.x, e.clientY - downAt.y) < 5) { setPop(null); setMpop(null); setVpopRaw(null); }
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
    // centre the detail card (which opens above the catch), not the catch itself
    if (d) {
      touched.current = true;
      const vh = viewRef.current?.clientHeight ?? 800, CARD = 402; // the catch card's usual height
      const off = (CARD / 2 + 16) / vh; // card opens above the catch, or below it near the map's top
      centerOn(d.p.x, d.p.y, Math.max(3, t.current.s), true, 600, cardOpensBelow(d.p.y) ? Math.max(0.1, 0.5 - off) : Math.min(0.9, 0.5 + off));
      setPop(d.c.id);
    }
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
  useLayoutEffect(() => {
    if ((pop == null && mpop == null && vpop == null) || fly.current) return; // a glide is already bringing it into view
    const v = viewRef.current, card = cardRef.current?.querySelector(".cpop") as HTMLElement | null;
    if (!v || !card) return;
    const vr = v.getBoundingClientRect(), cr = card.getBoundingClientRect(), m = 10;
    const left = vr.left + inset.current + m, top = Math.max(vr.top, 0) + m, bottom = Math.min(vr.bottom, innerHeight) - m, right = innerWidth - m;
    let dx = 0, dy = 0;
    if (cr.left < left) dx = left - cr.left; else if (cr.right > right) dx = right - cr.right;
    if (cr.top < top) dy = top - cr.top; else if (cr.bottom > bottom) dy = bottom - cr.bottom;
    if (!dx && !dy) return;
    const k = t.current;
    goTo(k.s, k.tx + dx, k.ty + dy, true, Math.max(Math.abs(dx), Math.abs(dy)) + 40);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pop, mpop, vpop]);
  useEffect(() => {
    if (pop == null && mpop == null && vpop == null) return;
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") { setPop(null); setMpop(null); setVpopRaw(null); } };
    addEventListener("keydown", k);
    return () => removeEventListener("keydown", k);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pop, mpop, vpop]);

  const describe = (c: Catch) => `${members[c.pid]?.name ?? c.pid}: ${c.fish} · ${lb(c.weight)} · ${c.bait ?? "?"}${c.depth != null ? ` · depth ${Math.round(c.depth)}` : ""} · day ${c.day} · ${clock(c.at)}`;

  return (
    <div className="mapbox">
      <div className="mapbar">
        {tabs.length ? <MapPicker tabs={tabs} /> : <h2>{MAPS[map].name}</h2>}
        {stats}
      </div>
      <div className={`mapview${finder ? " finding" : ""}`} ref={viewRef} onPointerMove={finder ? probe : undefined} onPointerLeave={() => { if (readoutRef.current) readoutRef.current.hidden = true; }}>
        <div className="mapclip">
        <div className="mapinner" ref={innerRef}>
          <img className="bg" src={`/maps/${map}.webp`} alt={`Top-down map of the ${MAPS[map].name}`} draggable={false} />
          <img className="depth" src={`/maps/${map}-depth${depthMode === "typical" && info?.depthGrid?.layers ? "-typical" : ""}.webp`} alt="" draggable={false} style={{ ...extStyle(info?.ext), opacity: vis.heat || finder ? 0.6 : 0 }} />
          {showValue && (
            <svg className="vareas" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
              {spots.map(({ sp, i }) => (
                <path key={i} className={`t-${sp.tier ?? "gold"}${vpop === i ? " on" : ""}`} d={sp.poly.map((r) => `M${r.map(([x, y]) => `${x} ${y}`).join("L")}Z`).join("")}
                  onClick={() => setVpop(vpop === i ? null : i)}><title>{`${tierName(sp.tier)} spot #${sp.rank}: ≈${sp.gph} gold/hour${sp.baits[0] ? ` · best bait ${sp.baits[0].b}` : ""}`}</title></path>
              ))}
              {use && use.areas.map((a, i) => (
                <path key={`u${i}`} className={`buse t-${use.tier}`} d={a.poly.map((r) => `M${r.map(([x, y]) => `${x} ${y}`).join("L")}Z`).join("")} />
              ))}
            </svg>
          )}
          {showValue && use && use.areas.map((a, i) => (
            <span key={`ul${i}`} className={`buselbl t-${use.tier}`} style={{ left: `${a.x}%`, top: `${a.y}%` }}
              title={`${useBait}: ${a.n} catches by ${a.players} players here${a.gph ? ` · ≈${a.gph} gold/h` : ""}${a.depth != null ? ` · usually ${a.depth} deep` : ""}`}>
              {useBait}<small>{a.n} · {a.gph ? `${a.gph >= 1000 ? `${(a.gph / 1000).toFixed(1)}k` : a.gph}/h` : "?"}{a.depth != null ? ` · ↓${a.depth >= 1000 ? `${(a.depth / 1000).toFixed(1)}k` : a.depth}` : ""}</small>
            </span>
          ))}
          {showValue && spots.map(({ sp, i }) => (
            <button key={i} className={`vspot t-${sp.tier ?? "gold"}${vpop === i ? " on" : ""}`} style={{ left: `${sp.x}%`, top: `${sp.y}%` }}
              title={`${tierName(sp.tier)} spot #${sp.rank}: ≈${sp.gph} gold/hour${sp.baits[0] ? ` · best bait ${sp.baits[0].b}` : ""}`} onClick={() => setVpop(vpop === i ? null : i)}>
              {sp.rank}<small>{sp.gph >= 1000 ? `${(sp.gph / 1000).toFixed(1)}k` : sp.gph}/h</small>
            </button>
          ))}
          {markers.map((m, i) => {
            const hl = bait != null && m.c === "bait" && baitKey(m.l) === bait;
            if ((!vis[m.c] || (m.c === "bait" && hiddenBait.has(baitKey(m.l)))) && !hl) return null;
            const kind = iconKind(m);
            const pic = m.c === "bait" ? baitImgFor(m.l) : m.c === "enemy" ? enemyImgFor(m.l) : null;
            return (
              <span key={i}>
                <button className={`mk ${m.c} k-${kind}${pic ? " pic" : ""}${hl || (spotHl && new RegExp(spotHl, "i").test(m.l)) ? " hl" : ""}`} style={{ left: `${m.x}%`, top: `${m.y}%`, ["--c" as string]: MK[m.c]?.[1] ?? "#fff" }}
                  title={m.l} aria-label={m.l} onClick={() => setMpop(mpop === i ? null : i)}>{pic ? <img src={pic} alt="" loading="lazy" draggable={false} /> : <MarkerIcon kind={kind} />}</button>
                {(vis.labels && LABELLED.has(m.c) || kind === "maincabin") && <span className={`mlabel ${m.c} k-${kind}`} style={{ left: `${m.x}%`, top: `${m.y}%` }}>{labelText(m)}</span>}
              </span>
            );
          })}
          {dots.slice().reverse().sort((a, b) => Number(a.c.pid === selected) - Number(b.c.pid === selected)).map(({ c, p }) => {
            const size = 10 + 14 * Math.sqrt(c.weight / maxW);
            const fresh = c.fresh && Date.now() - c.fresh < 60_000;
            return (
              <button key={c.id} data-cid={c.id} className={`cdot${fresh ? " fresh" : ""}${c.id === focusId || c.id === pop ? " focus" : ""}${selected && c.pid !== selected ? " dim" : ""}`} title={describe(c)} aria-label={describe(c)}
                onClick={() => setPop(pop === c.id ? null : c.id)}
                style={{ left: `${p.x}%`, top: `${p.y}%`, width: size, height: size, background: members[c.pid]?.color ?? "#fff" }} />
            );
          })}
        </div>
        </div>
        {overlay && <div className="mapoverlay">{overlay}</div>}
        {/* catch card: its own layer (not clipped by the map frame) moving with the map */}
        <div className="cardlayer">
          <div className="cardinner" ref={cardRef}>
            {(() => {
              const d = pop != null ? dots.find((x) => x.c.id === pop) : null;
              return d ? <CatchCard c={d.c} m={members[d.c.pid]} x={d.p.x} y={d.p.y} onClose={() => setPop(null)} /> : null;
            })()}
            {mpop != null && markers[mpop] && (() => {
              const mk = markers[mpop];
              return <MarkerCard m={mk} kind={iconKind(mk)} gambles={gambles} onClose={() => setMpop(null)} />;
            })()}
            {showValue && vpop != null && value.spots[vpop] && <ValueCard s={value.spots[vpop]} v={value} onClose={() => setVpopRaw(null)} />}
          </div>
        </div>
        <div className="mapopts" style={{ left: (toolsLeft ?? insetLeft) + 10 }}>
          {cats.map((k) => k !== "bait" || !baits.length
            ? <button key={k} className="tg" style={{ ["--c" as string]: MK[k][1] }} aria-pressed={vis[k]} onClick={() => toggle(k)}><i />{MK[k][0]}</button>
            : (
              <span key={k} className="tgsplit" ref={baitRef} style={{ ["--c" as string]: MK[k][1] }}>
                <button className="tg" aria-pressed={vis[k]} onClick={() => toggle(k)}
                  title={`${vis[k] ? "Hide" : "Show"} bait spawns. ${baits.filter(([b]) => !hiddenBait.has(b)).length} of the ${baits.length} kinds of bait that spawn on this map are shown${hiddenBait.size ? ` (by default only bait worth ${MIN_BAIT_SCORE}+ is shown)` : ""}. Use ▾ to pick which.`}>
                  <i />{MK[k][0]}{hiddenBait.size > 0 && baits.some(([b]) => hiddenBait.has(b)) ? <small className="cnt">{baits.filter(([b]) => !hiddenBait.has(b)).length}/{baits.length}</small> : null}</button>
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
          <span className="tgsplit dmode" style={{ ["--c" as string]: "#facc15" }}>
            <button className="tg" aria-pressed={vis.heat} onClick={() => toggle("heat")}
              title={depthMode === "typical" ? "Depth chart: how deep catches here usually are (what your own catches mostly read)" : "Depth chart: how deep the water is (the deepest hooks there; your catches are usually shallower)"}>Depth chart</button>
            {vis.heat && info?.depthGrid?.layers && <>
              <button className="tg seg" aria-pressed={depthMode === "bottom"} onClick={() => setDepthMode("bottom")} title="How deep the water is: the deepest catches there">Bottom</button>
              <button className="tg seg" aria-pressed={depthMode === "typical"} onClick={() => setDepthMode("typical")} title="How deep catches there usually are: what your own catches will mostly read">Usual catch</button>
            </>}
          </span>
          {value && (
            <span className="tgsplit vtiers" style={{ ["--c" as string]: "#f59e0b" }}>
              <button className="tg" aria-pressed={vis.value} onClick={() => toggle("value")}
                title="Where people make the most gold per hour on this map, and the best bait there: gold for top bait (60+), silver for mid (25-59), bronze for basic (under 25)">Best spots</button>
              {vis.value && value.tiers && value.tiers.map((t) => (
                <button key={t.tier} className={`tg seg t-${t.tier}`} aria-pressed={tiers.includes(t.tier)} onClick={() => toggleTier(t.tier)}
                  title={`${tierName(t.tier)} spots: best areas with ${t.label.toLowerCase()} · ${value.spots.filter((s) => s.tier === t.tier).length} found`}>
                  <i />{value.spots.filter((s) => s.tier === t.tier).length}
                </button>
              ))}
            </span>
          )}
          <button className="tg" aria-pressed={vis.labels} onClick={() => toggle("labels")}>Labels</button>
        </div>
        {finder && <div className="dreadout" ref={readoutRef} hidden />}
        {(showValue || (finder && info?.depthBands)) && (
          <div className="maplegends" style={{ left: (toolsLeft ?? insetLeft) + 10 }}>
            {finder && info?.depthBands && <DepthLegend bands={info.depthBands} title={depthMode === "typical" && info.depthGrid?.layers ? "Depth: usual catch" : "Depth: bottom"} />}
            {showValue && <ValueLegend v={value} bait={useBait} onBait={setUseBait} />}
          </div>
        )}
        <div className="mapctl">
          <button title="Zoom in" onClick={() => { touched.current = true; const v = viewRef.current!; zoomAt(fly.current ? fly.current.to.s * 1.6 : t.current.s * 1.6, v.clientWidth / 2, v.clientHeight / 2, true); }}>+</button>
          <button title="Zoom out" onClick={() => { touched.current = true; const v = viewRef.current!; zoomAt(fly.current ? fly.current.to.s / 1.6 : t.current.s / 1.6, v.clientWidth / 2, v.clientHeight / 2, true); }}>−</button>
          <button title="Whole map" onClick={() => { touched.current = true; fit(true); }}>⤢</button>
          {info?.depthGrid && (
            <button className={`dfind${finder ? " on" : ""}`} aria-pressed={finder} title={finder ? "Depth finder on: hover the map to read the depth there · click to turn off" : "Depth finder: hover the map to read the depth there"}
              onClick={() => setFinder((f) => !f)}>
              <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><path d="M9 3v6l4 3" /><path d="M3.5 9a5.5 5.5 0 1 0 11 0 5.5 5.5 0 0 0-11 0" opacity=".55" /><path d="M1 9a8 8 0 1 0 16 0" opacity=".3" /></svg>
            </button>
          )}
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
