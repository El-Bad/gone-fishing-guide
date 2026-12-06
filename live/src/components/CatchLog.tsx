import { memo, useMemo, useState } from "react";
import { FISH, MAPS, mapId, tierLabel } from "../gameData";
import { fishImg } from "../fishImage";
import type { Catch, Gamble, Member } from "../session";
import { sizeOf, sizeOfRanked } from "../size";
import { recordRankNow, useRecordRank, useRecordsVersion, useSeasonTotal, useTop100 } from "../records";
import { ordinal, ranksNow, topPct, useCatchRanks, useRanksVersion } from "../catchRanks";
import { clock, dateFmt, fmt, lb } from "../util";
import { catchGold } from "../value";
import { signed } from "../valueMode";
import { Ago } from "./Ago";
import { LeaderboardModal } from "./LeaderboardModal";
import { useModal } from "./GambleChart";
import { OverlayScroll } from "./OverlayScroll";
import { avatarSrc } from "../util";

type Row = { kind: "catch"; c: Catch; at: number } | { kind: "gamble"; g: Gamble; at: number };
/** sortable columns; "size" is the # / Percentile order (records first, then how big for its species) */
type Sort = "at" | "player" | "fish" | "type" | "weight" | "season" | "overall" | "pct" | "pctAll" | "gold" | "bait" | "depth" | "where";
type Dir = "asc" | "desc";
const SORTS: Sort[] = ["at", "player", "type", "fish", "weight", "season", "overall", "pct", "pctAll", "gold", "bait", "depth", "where"];
// first click: the most useful way round (newest, heaviest, best, A–Z)
const FIRST: Record<Sort, Dir> = { at: "desc", player: "asc", fish: "asc", type: "desc", weight: "desc", season: "asc", overall: "asc", pct: "asc", pctAll: "asc", gold: "desc", bait: "desc", depth: "desc", where: "asc" };
const TIER_ORDER: Record<string, number> = { c: 0, m: 1, l: 2 };
const MD = { month: "short", day: "numeric" } as const;

/** The full catch feed: every catch and gamble with all its details, filterable and sortable. Click a catch to see it on the map. */
export function CatchLog({ catches, gambles, members, initial, onPick, onClose }: {
  catches: Catch[]; gambles: Gamble[]; members: Record<string, Member>; initial: string | null; onPick: (c: Catch) => void; onClose: () => void;
}) {
  useModal(onClose);
  const [who, setWho] = useState<string | null>(initial);
  // what's shown is remembered between openings (and visits)
  const [map, setMap] = usePersisted<string>("gfl-log-map", "all");
  const [kind, setKind] = usePersisted<"all" | "catch" | "gamble">("gfl-log-kind", "all");
  const [q, setQ] = usePersisted<string>("gfl-log-q", "");
  const [sortRaw, setSort] = usePersisted<string>("gfl-log-sort2", "at");
  const sort: Sort = (SORTS as string[]).includes(sortRaw) ? (sortRaw as Sort) : "at";
  const [dir, setDir] = usePersisted<Dir>("gfl-log-dir", "desc");
  const sortBy = (k: Sort) => { if (k === sort) setDir(dir === "desc" ? "asc" : "desc"); else { setSort(k); setDir(FIRST[k]); } };
  const name = (pid: string) => members[pid]?.name ?? `Player ${pid}`;

  const players = useMemo(() => {
    const m = new Map<string, number>();
    for (const c of catches) m.set(c.pid, (m.get(c.pid) ?? 0) + 1);
    for (const g of gambles) if (!m.has(g.pid)) m.set(g.pid, 0);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [catches, gambles]);
  const recVersion = useRecordsVersion(); // re-sort as record lookups come in
  const ranksVersion = useRanksVersion(); // ...and as exact catch ranks arrive
  const maps = useMemo(() => [...new Set(catches.map((c) => c.map))], [catches]);
  const mapSel = map !== "all" && maps.includes(map) ? map : "all"; // a remembered map this session doesn't have shows all

  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const okFish = (f: string) => !needle || f.toLowerCase().includes(needle);
    const out: Row[] = [];
    if (kind !== "gamble") for (const c of catches) if ((!who || c.pid === who) && (mapSel === "all" || c.map === mapSel) && okFish(c.fish)) out.push({ kind: "catch", c, at: c.at });
    if (kind !== "catch" && mapSel === "all") for (const g of gambles) if ((!who || g.pid === who) && okFish(g.fish)) out.push({ kind: "gamble", g, at: g.at });
    const w = (r: Row) => (r.kind === "catch" ? r.c.weight : null);
    const gold = (r: Row) => (r.kind === "catch" ? catchGold(r.c) ?? 0 : r.g.after - r.g.before);
    const name = (r: Row) => members[r.kind === "catch" ? r.c.pid : r.g.pid]?.name?.toLowerCase() ?? "";
    const fishOf = (r: Row) => (r.kind === "catch" ? r.c.fish : r.g.fish).toLowerCase();
    // a row without a value for the column (a gamble has no weight) always goes last, whichever way it's sorted
    const key: Record<Sort, (r: Row) => number | string | null> = {
      at: (r) => r.at, player: name, fish: fishOf, weight: w, gold,
      // Season #: the catch's place among its species this season (exact, else the leaderboard's)
      season: (r) => (r.kind === "catch" ? ranksNow(r.c.id)?.sp ?? recordRankNow(r.c.fish, r.c.weight)?.season ?? null : null),
      // Percentile: top X% of its species this season (exact from the rank, else the size table); smaller = bigger fish
      pct: (r) => {
        if (r.kind !== "catch") return null;
        const ex = ranksNow(r.c.id);
        if (ex?.sp && ex.spTotal) return (ex.sp / ex.spTotal) * 100;
        const sz = sizeOf(r.c.fish, r.c.weight);
        return sz?.pct != null ? 100 - sz.pct : null;
      },
      type: (r) => (r.kind === "catch" ? TIER_ORDER[FISH[r.c.fish]?.tier ?? "c"] + (r.c.fish === "Rhizodus" ? 1 : 0) : null),
      overall: (r) => (r.kind === "catch" ? ranksNow(r.c.id)?.all ?? null : null),
      pctAll: (r) => { if (r.kind !== "catch") return null; const ex = ranksNow(r.c.id); return ex?.all && ex.allTotal ? (ex.all / ex.allTotal) * 100 : null; },
      bait: (r) => (r.kind === "catch" ? r.c.score ?? null : null),
      depth: (r) => (r.kind === "catch" ? r.c.depth ?? null : null),
      where: (r) => (r.kind === "catch" ? `${r.c.map}|${String(r.c.day).padStart(4, "0")}` : null),
    };
    const k = key[sort], sign = dir === "asc" ? 1 : -1;
    return out.sort((a, b) => {
      const x = k(a), y = k(b);
      if (x == null || y == null) return x == null && y == null ? b.at - a.at : x == null ? 1 : -1;
      const c = typeof x === "string" ? (x as string).localeCompare(y as string) : (x as number) - (y as number);
      return c !== 0 ? c * sign : b.at - a.at; // ties: newest first
    });
  }, [catches, gambles, who, mapSel, kind, q, sort, dir, members, recVersion, ranksVersion]);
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
            <select value={mapSel} onChange={(e) => setMap(e.target.value)} aria-label="Map">
              <option value="all">All maps</option>
              {maps.map((m) => <option key={m} value={m}>{m.replace(/^The /, "")}</option>)}
            </select>
          )}
          <div className="seg sm" role="group" aria-label="Show">
            {([["all", "All"], ["catch", "Catches"], ["gamble", "Gambles"]] as const).map(([k, l]) => <button key={k} aria-pressed={kind === k} onClick={() => setKind(k)}>{l}</button>)}
          </div>
          <span className="grow" />
          <span className="cl-hint">Click a column to sort</span>
        </div>
        <div className="cl-table" role="table">
          <div className="cl-row cl-th" role="row">
            <Th k="at" sort={sort} dir={dir} on={sortBy}>When</Th>
            <Th k="player" sort={sort} dir={dir} on={sortBy}>Player</Th>
            <Th k="type" sort={sort} dir={dir} on={sortBy} title="Common, mid, legendary or mythic">Rarity</Th>
            <span />
            <Th k="fish" sort={sort} dir={dir} on={sortBy}>Fish</Th>
            <Th k="weight" sort={sort} dir={dir} on={sortBy} n>Weight</Th>
            <Th k="season" sort={sort} dir={dir} on={sortBy} n title="Place among this season's catches of the species (top 100 = record)">Season #</Th>
            <Th k="pct" sort={sort} dir={dir} on={sortBy} title="Percentile among this season's catches of the species (with its size band)">Season %</Th>
            <Th k="overall" sort={sort} dir={dir} on={sortBy} n title="Place among every catch this season, all species">Overall #</Th>
            <Th k="pctAll" sort={sort} dir={dir} on={sortBy} n title="Percentile among every catch this season, all species">Overall %</Th>
            <Th k="gold" sort={sort} dir={dir} on={sortBy} n>Gold</Th>
            <Th k="bait" sort={sort} dir={dir} on={sortBy} title="Sorted by bait score">Bait</Th>
            <Th k="depth" sort={sort} dir={dir} on={sortBy} n>Depth</Th>
            <Th k="where" sort={sort} dir={dir} on={sortBy}>Where</Th>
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
    {m?.avatar ? <img src={avatarSrc(m.avatar)} alt="" referrerPolicy="no-referrer" loading="lazy" /> : <i style={{ background: m?.color ?? "#888" }} />}
    <span>{m?.name ?? pid}</span>
  </span>
);
const When = ({ at, sid }: { at: number; sid?: string }) => (
  <span className="cl-when" title={dateFmt({ dateStyle: "medium", timeStyle: "short" }).format(at)}>{sid ? `${dateFmt(MD).format(at)} ` : ""}{clock(at)}<small><Ago t={at} /></small></span>
);

const CatchRow = memo(function CatchRow({ c, m, onPick }: { c: Catch; m?: Member; onPick: (c: Catch) => void }) {
  // exact ranks from gonefishing.gg (this catch's place among the season's catches of its species, and overall)
  const ranks = useCatchRanks(c.id);
  const [board, setBoard] = useState(false);
  const lbRank = useRecordRank(c.fish, c.weight); // leaderboard lookup: all-time rank for records
  const total = useSeasonTotal(c.fish);
  const sz = sizeOfRanked(c.fish, c.weight, ranks?.sp, ranks?.spTotal), g = catchGold(c), mid = mapId(c.map), img = fishImg(c.fish, 96), tier = FISH[c.fish]?.tier;
  const sp = ranks?.sp ?? null, spTotal = ranks?.spTotal ?? total;
  const season = sp ?? lbRank?.season ?? null; // exact rank first; the leaderboard's while it loads
  const isRecord = season != null && season <= 100;
  const allTime = isRecord ? lbRank?.all ?? null : null;
  // no exact rank yet: estimate from the percentile (#101+ once we know it isn't in the top 100)
  const top = useTop100(c.fish, false);
  const raw = season == null && sz?.pct != null && total ? Math.max(1, Math.round(((100 - sz.pct) / 100) * total)) : null;
  const est = raw != null && top && top.season.length >= 100 ? Math.max(101, raw) : raw;
  const rankTitle = season != null ? `#${season.toLocaleString("en-US")}${spTotal ? ` of ${spTotal.toLocaleString("en-US")}` : ""} ${c.fish} this season${ranks?.all ? ` · ${ordinal(ranks.all)} largest of all ${ranks.allTotal?.toLocaleString("en-US")} catches` : ""}${allTime != null ? ` · all-time #${allTime}` : ""}`
    : est != null ? `About #${est.toLocaleString("en-US")} of ${total!.toLocaleString("en-US")} ${c.fish} this season (estimated from the percentile)` : undefined;
  return (
    <button className="cl-row" role="row" style={{ ["--pc" as string]: m?.color ?? "#888" }} onClick={() => onPick(c)} title={c.x != null ? "Show on the map" : "No map position for this catch"}>
      <When at={c.at} sid={c.sid} />
      <Who m={m} pid={c.pid} />
      <span className="cl-type">{tier && <span className={`tier ${c.fish === "Rhizodus" ? "my" : tier}`}>{tierLabel(c.fish)}</span>}</span>
      {img ? <img className="cl-pic" src={img} alt="" loading="lazy" /> : <span className="cl-pic" />}
      <span className="cl-fish" title={tierLabel(c.fish)}><b className={`t-${c.fish === "Rhizodus" ? "my" : tier ?? "c"}`}>{c.fish}</b></span>
      <span className="n mono">{lb(c.weight)}</span>
      <span className="n mono cl-rank cl-lb" title={rankTitle ? `${rankTitle} · click for the leaderboard` : undefined} onClick={(e) => { if (season == null && est == null) return; e.stopPropagation(); setBoard(true); }}>{season != null
        ? isRecord ? <span className="sz rec" title={rankTitle}>#{season}{allTime != null ? ` · AT #${allTime}` : ""}</span> : `#${season.toLocaleString("en-US")}`
        : est != null ? `~#${est.toLocaleString("en-US")}` : "—"}</span>
      <span className="cl-pctc" title={rankTitle}><span className="cl-pnum mono">{(season != null && spTotal ? topPct(season, spTotal) : sz?.pct != null ? fmtPct(sz.pct) : "—").replace(/^top /, "")}</span>{sz && <span className={`sz ${sz.k}`}>{sz.label}</span>}</span>
      <span className="n mono cl-rank" title={ranks?.all ? `${ordinal(ranks.all)} largest of all ${ranks.allTotal?.toLocaleString("en-US")} catches this season` : undefined}>{ranks?.all ? `#${ranks.all.toLocaleString("en-US")}` : "—"}</span>
      <span className="n mono cl-rank" title={ranks?.all ? `Heavier than ${(100 - (ranks.all / ranks.allTotal!) * 100).toFixed(1)}% of every catch this season` : undefined}>{ranks?.all && ranks.allTotal ? topPct(ranks.all, ranks.allTotal).replace(/^top /, "") : "—"}</span>
      <span className="n mono gold">{g != null ? `≈${fmt(g, g < 100 ? 1 : 0)}g` : "—"}</span>
      <span className="cl-bait" title={c.bait ?? undefined}>{c.bait ? <>{c.score != null && <b className="mono">{fmt(Math.round(c.score) || 0, 0)}</b>} {shortBait(c.bait)}</> : "—"}</span>
      <span className="n mono">{c.depth != null ? fmt(c.depth, 0) : "—"}</span>
      <span className="cl-where">{mid && <span className="md" style={{ background: MAPS[mid].color }}>{MAPS[mid].code}</span>}day {c.day}{c.x != null && <span className="pin" title="Has a map position">◉</span>}</span>
      {board && <LeaderboardModal fish={c.fish} catchId={c.id} seasonRank={season} onClose={() => setBoard(false)} />}
    </button>
  );
});

const GambleRow = memo(function GambleRow({ g, m }: { g: Gamble; m?: Member }) {
  const d = g.after - g.before, img = fishImg(g.fish, 96);
  return (
    <div className="cl-row cl-gam" role="row" style={{ ["--pc" as string]: m?.color ?? "#888" }}>
      <When at={g.at} sid={g.sid} />
      <Who m={m} pid={g.pid} />
      <span className="cl-type">{FISH[g.fish] && <span className={`tier ${g.fish === "Rhizodus" ? "my" : FISH[g.fish].tier}`}>{tierLabel(g.fish)}</span>}</span>
      {img ? <img className="cl-pic" src={img} alt="" loading="lazy" /> : <span className="cl-pic" />}
      <span className="cl-fish" title={`${tierLabel(g.fish)} · gambled`}><b className={`t-${g.fish === "Rhizodus" ? "my" : FISH[g.fish]?.tier ?? "c"}`}>{g.fish}</b></span>
      <span className="n mono muted cl-span2"><span className="sz gam">gamble</span> {fmt(g.before, 1)}g → {fmt(g.after, 1)}g</span>
      <span className="cl-pctc mono"><span className="cl-pnum">{g.before > 0 ? <span className={d >= 0 ? "up" : "down"}>{signed((d / g.before) * 100, 0)}%</span> : null}</span></span>
      <span />
      <span />
      <span className={`n mono ${d >= 0 ? "up" : "down"}`}>{signed(d)}g</span>
      <span />
      <span />
      <span />
    </div>
  );
});

/** useState that survives closing the log and reloading the page */
function usePersisted<T extends string>(key: string, initial: T) {
  const [v, setV] = useState<T>(() => (localStorage.getItem(key) as T | null) ?? initial);
  const set = (x: T) => { setV(x); localStorage.setItem(key, x); };
  return [v, set] as const;
}

/** where a catch sits among its species' catches, always as "top X%" (heavier than 57% of catches = top 43%) */
const fmtPct = (p: number) => { const t = 100 - p; return `top ${t < 1 ? Math.max(0.1, Math.round(t * 10) / 10) : Math.min(99, Math.round(t))}%`; };

/** a sortable column header: click to sort, again to reverse */
function Th({ k, sort, dir, on, n, title, children }: { k: Sort; sort: Sort; dir: Dir; on: (k: Sort) => void; n?: boolean; title?: string; children: React.ReactNode }) {
  const active = sort === k;
  return (
    <button type="button" className={`cl-sort${n ? " n" : ""}${active ? " on" : ""}`} onClick={() => on(k)} title={title ?? "Sort by this column"}
      aria-sort={active ? (dir === "asc" ? "ascending" : "descending") : "none"}>
      {children}<i aria-hidden="true">{active ? (dir === "asc" ? "▲" : "▼") : "↕"}</i>
    </button>
  );
}

/** "Chopped Bait XLarge" -> "XL Chopped" (the chopped baits' names are long) */
const shortBait = (b: string) => {
  const m = b.match(/^Chopped Bait (XLarge|Large|Medium|Small|Heart)$/i);
  if (!m) return b;
  const size = { xlarge: "XL", large: "L", medium: "M", small: "S", heart: "Heart" }[m[1].toLowerCase()];
  return `${size} Chopped`;
};
