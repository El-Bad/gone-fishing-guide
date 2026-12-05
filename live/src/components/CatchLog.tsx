import { memo, useMemo, useState } from "react";
import { FISH, MAPS, mapId, tierLabel } from "../gameData";
import { fishImg } from "../fishImage";
import type { Catch, Gamble, Member } from "../session";
import { sizeOf } from "../size";
import { clock, dateFmt, fmt, lb } from "../util";
import { catchGold } from "../value";
import { signed } from "../valueMode";
import { Ago } from "./Ago";
import { useModal } from "./GambleChart";
import { OverlayScroll } from "./OverlayScroll";

type Row = { kind: "catch"; c: Catch; at: number } | { kind: "gamble"; g: Gamble; at: number };
type Sort = "new" | "weight" | "gold";
const MD = { month: "short", day: "numeric" } as const;

/** The full catch feed: every catch and gamble with all its details, filterable and sortable. Click a catch to see it on the map. */
export function CatchLog({ catches, gambles, members, initial, onPick, onClose }: {
  catches: Catch[]; gambles: Gamble[]; members: Record<string, Member>; initial: string | null; onPick: (c: Catch) => void; onClose: () => void;
}) {
  useModal(onClose);
  const [who, setWho] = useState<string | null>(initial);
  const [map, setMap] = useState<string>("all");
  const [kind, setKind] = useState<"all" | "catch" | "gamble">("all");
  const [q, setQ] = useState("");
  const [sort, setSort] = useState<Sort>("new");
  const name = (pid: string) => members[pid]?.name ?? `Player ${pid}`;

  const players = useMemo(() => {
    const m = new Map<string, number>();
    for (const c of catches) m.set(c.pid, (m.get(c.pid) ?? 0) + 1);
    for (const g of gambles) if (!m.has(g.pid)) m.set(g.pid, 0);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [catches, gambles]);
  const maps = useMemo(() => [...new Set(catches.map((c) => c.map))], [catches]);

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const okFish = (f: string) => !needle || f.toLowerCase().includes(needle);
    const out: Row[] = [];
    if (kind !== "gamble") for (const c of catches) if ((!who || c.pid === who) && (map === "all" || c.map === map) && okFish(c.fish)) out.push({ kind: "catch", c, at: c.at });
    if (kind !== "catch" && map === "all") for (const g of gambles) if ((!who || g.pid === who) && okFish(g.fish)) out.push({ kind: "gamble", g, at: g.at });
    const w = (r: Row) => (r.kind === "catch" ? r.c.weight : -1);
    const gold = (r: Row) => (r.kind === "catch" ? catchGold(r.c) ?? 0 : r.g.after - r.g.before);
    return out.sort((a, b) => (sort === "new" ? b.at - a.at : sort === "weight" ? w(b) - w(a) : gold(b) - gold(a)));
  }, [catches, gambles, who, map, kind, q, sort]);
  const nC = rows.filter((r) => r.kind === "catch").length;

  return (
    <div className="gc-bg" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <OverlayScroll className="gc gc-wide" bodyClassName="gc-body" role="dialog" aria-label="Catch log">
        <div className="gc-head">
          <h2>Catch log <small className="cl-count">{nC} catches{rows.length > nC ? ` · ${rows.length - nC} gambles` : ""}</small></h2>
          <button className="fclose" onClick={onClose} title="Close (Esc)">✕</button>
        </div>
        <div className="gc-filter" role="group" aria-label="Show catches by">
          <button aria-pressed={!who} onClick={() => setWho(null)}>Everyone <small>{catches.length}</small></button>
          {players.map(([pid, n]) => (
            <button key={pid} aria-pressed={who === pid} onClick={() => setWho(pid)}>
              <i style={{ background: members[pid]?.color ?? "#888" }} />{name(pid)} <small>{n}</small>
            </button>
          ))}
        </div>
        <div className="cl-tools">
          <input type="search" placeholder="Fish name…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Filter by fish name" />
          {maps.length > 1 && (
            <select value={map} onChange={(e) => setMap(e.target.value)} aria-label="Map">
              <option value="all">All maps</option>
              {maps.map((m) => <option key={m} value={m}>{m.replace(/^The /, "")}</option>)}
            </select>
          )}
          <div className="seg sm" role="group" aria-label="Show">
            {([["all", "All"], ["catch", "Catches"], ["gamble", "Gambles"]] as const).map(([k, l]) => <button key={k} aria-pressed={kind === k} onClick={() => setKind(k)}>{l}</button>)}
          </div>
          <span className="grow" />
          <div className="seg sm" role="group" aria-label="Sort by">
            {([["new", "Newest"], ["weight", "Heaviest"], ["gold", "Gold"]] as const).map(([k, l]) => <button key={k} aria-pressed={sort === k} onClick={() => setSort(k)}>{l}</button>)}
          </div>
        </div>
        <div className="cl-table" role="table">
          <div className="cl-row cl-th" role="row">
            <span>When</span><span>Player</span><span /><span>Fish</span><span className="n">Weight</span><span className="n">Gold</span><span>Bait</span><span className="n">Depth</span><span>Where</span>
          </div>
          {rows.length === 0 && <p className="hint">Nothing matches.</p>}
          {rows.map((r) => r.kind === "catch"
            ? <CatchRow key={`c${r.c.id}`} c={r.c} m={members[r.c.pid]} onPick={(c) => { onPick(c); onClose(); }} />
            : <GambleRow key={`g${r.g.id}`} g={r.g} m={members[r.g.pid]} />)}
        </div>
      </OverlayScroll>
    </div>
  );
}

const Who = ({ m, pid }: { m?: Member; pid: string }) => (
  <span className="cl-who">
    {m?.avatar ? <img src={m.avatar} alt="" referrerPolicy="no-referrer" loading="lazy" /> : <i style={{ background: m?.color ?? "#888" }} />}
    <span>{m?.name ?? pid}</span>
  </span>
);
const When = ({ at, sid }: { at: number; sid?: string }) => (
  <span className="cl-when" title={dateFmt({ dateStyle: "medium", timeStyle: "short" }).format(at)}>{sid ? `${dateFmt(MD).format(at)} ` : ""}{clock(at)}<small><Ago t={at} /></small></span>
);

const CatchRow = memo(function CatchRow({ c, m, onPick }: { c: Catch; m?: Member; onPick: (c: Catch) => void }) {
  const sz = sizeOf(c.fish, c.weight), g = catchGold(c), mid = mapId(c.map), img = fishImg(c.fish, 96), tier = FISH[c.fish]?.tier;
  return (
    <button className="cl-row" role="row" style={{ ["--pc" as string]: m?.color ?? "#888" }} onClick={() => onPick(c)} title={c.x != null ? "Show on the map" : "No map position for this catch"}>
      <When at={c.at} sid={c.sid} />
      <Who m={m} pid={c.pid} />
      {img ? <img className="cl-pic" src={img} alt="" loading="lazy" /> : <span className="cl-pic" />}
      <span className="cl-fish"><b className={`t-${tier ?? "c"}`}>{c.fish}</b>{tier && tier !== "c" && <span className={`tier ${tier}`}>{tierLabel(c.fish)}</span>}{sz && <span className={`sz ${sz.k}`}>{sz.label}</span>}</span>
      <span className="n mono">{lb(c.weight)}</span>
      <span className="n mono gold">{g != null ? `≈${fmt(g, g < 100 ? 1 : 0)}g` : "—"}</span>
      <span className="cl-bait">{c.bait ?? "—"}{c.score != null && <small> {fmt(c.score, 0)}</small>}</span>
      <span className="n mono">{c.depth != null ? fmt(c.depth, 0) : "—"}</span>
      <span className="cl-where">{mid && <span className="md" style={{ background: MAPS[mid].color }}>{MAPS[mid].code}</span>}day {c.day}{c.x != null && <span className="pin" title="Has a map position">◉</span>}</span>
    </button>
  );
});

const GambleRow = memo(function GambleRow({ g, m }: { g: Gamble; m?: Member }) {
  const d = g.after - g.before, img = fishImg(g.fish, 96);
  return (
    <div className="cl-row cl-gam" role="row" style={{ ["--pc" as string]: m?.color ?? "#888" }}>
      <When at={g.at} sid={g.sid} />
      <Who m={m} pid={g.pid} />
      {img ? <img className="cl-pic" src={img} alt="" loading="lazy" /> : <span className="cl-pic" />}
      <span className="cl-fish"><b>{g.fish}</b><span className="sz gam">gamble</span></span>
      <span className="n mono muted">{fmt(g.before, 1)}g → {fmt(g.after, 1)}g</span>
      <span className={`n mono ${d >= 0 ? "up" : "down"}`}>{signed(d)}g</span>
      <span className="cl-bait">{g.before > 0 ? <span className={d >= 0 ? "up" : "down"}>{signed((d / g.before) * 100, 0)}%</span> : "—"}</span>
      <span />
      <span />
    </div>
  );
});
