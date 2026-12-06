import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { api, type LeaderEntry } from "../api";
import { FISH, MAPS, mapId } from "../gameData";
import { fishImg } from "../fishImage";
import { dateFmt, lb } from "../util";
import { useModal } from "./GambleChart";
import { OverlayScroll } from "./OverlayScroll";
import { avatarSrc } from "../util";

/**
 * A species' leaderboard (gonefishing.gg's data), with one catch highlighted and scrolled to.
 * gonefishing.gg's own leaderboard keeps its search in the page rather than the URL, so it can't be linked to a
 * fish or a position; this shows the same list here instead.
 *   This season: the top 100, or the entries around the catch when it's further down.
 *   All-time: the top 100 over every season.
 */
type View = "season" | "all";
type Rows = { rows: (LeaderEntry & { rank: number })[]; note?: string };
const memo = new Map<string, Promise<Rows>>();
let seasonsP: Promise<number[]> | null = null;
const seasons = () => (seasonsP ??= api.seasons().then((s) => s.seasons.map((x) => x.season_number)).catch(() => [1, 2]));
const ambiguous = (fish: string) => Object.keys(FISH).some((f) => f !== fish && f.toLowerCase().includes(fish.toLowerCase()));

/** a season's top catches of exactly this species (the search also matches longer names) */
async function seasonTop(fish: string, season: number, want = 100) {
  const out: LeaderEntry[] = [];
  for (let offset = 0; offset < 1200 && out.length < want; offset += 120) {
    const r = await api.leaderSearch(fish, season, 120, offset);
    out.push(...r.entries.filter((e) => e.fishtype === fish));
    if (r.entries.length < 120) break;
  }
  return out.slice(0, want);
}
function load(fish: string, view: View, rank: number | null): Promise<Rows> {
  const key = `${fish}|${view}|${view === "season" && rank != null && rank > 100 ? rank : "top"}`;
  let p = memo.get(key);
  if (!p) {
    p = (async (): Promise<Rows> => {
      const ss = await seasons();
      const current = Math.max(...ss);
      if (view === "all") {
        const lists = await Promise.all(ss.map((s) => seasonTop(fish, s)));
        const rows = lists.flat().sort((a, b) => +b.weight - +a.weight).slice(0, 100).map((e, i) => ({ ...e, rank: i + 1 }));
        return { rows };
      }
      if (rank != null && rank > 100) {
        if (ambiguous(fish)) {
          const rows = (await seasonTop(fish, current)).map((e, i) => ({ ...e, rank: i + 1 }));
          return { rows, note: `This catch is #${rank.toLocaleString("en-US")}: further down than this list can reach for ${fish}.` };
        }
        // the entries just above and below this catch's place
        const from = Math.max(0, rank - 16);
        const r = await api.leaderSearch(fish, current, 31, from);
        return { rows: r.entries.map((e, i) => ({ ...e, rank: from + i + 1 })) };
      }
      return { rows: (await seasonTop(fish, current)).map((e, i) => ({ ...e, rank: i + 1 })) };
    })();
    p.catch(() => memo.delete(key));
    memo.set(key, p);
  }
  return p;
}

export function LeaderboardModal({ fish, catchId, seasonRank, onClose }: { fish: string; catchId: number; seasonRank: number | null; onClose: () => void }) {
  useModal(onClose);
  const [view, setView] = useState<View>("season");
  const [data, setData] = useState<Rows | null>(null);
  const [err, setErr] = useState(false);
  const hot = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let live = true;
    setData(null); setErr(false);
    load(fish, view, seasonRank).then((d) => live && setData(d)).catch(() => live && setErr(true));
    return () => { live = false; };
  }, [fish, view, seasonRank]);
  // bring the highlighted catch into view once the list is in
  useLayoutEffect(() => { hot.current?.scrollIntoView({ block: "center" }); }, [data]); // centred, below the pinned header
  const img = fishImg(fish, 128);
  const found = data?.rows.some((r) => r.id === catchId);
  const when = (t: string) => dateFmt({ month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }).format(Date.parse(t));
  return createPortal(
    // events from this window stop here: it may be opened from inside a clickable row or card
    <div className="gc-bg" onClick={(e) => { e.stopPropagation(); if (e.target === e.currentTarget) onClose(); }} onPointerDown={(e) => e.stopPropagation()}>
      <OverlayScroll className="gc lbm" bodyClassName="gc-body" role="dialog" aria-label={`${fish} leaderboard`}>
        <div className="lbm-head">
        <div className="gc-head">
          <h2 className="lbm-title">{img && <img src={img} alt="" />}{fish} leaderboard</h2>
          <button className="fclose" onClick={onClose} title="Close (Esc)">✕</button>
        </div>
        <div className="lbm-tools">
          <div className="seg sm" role="group" aria-label="Leaderboard">
            <button aria-pressed={view === "season"} onClick={() => setView("season")}>This season</button>
            <button aria-pressed={view === "all"} onClick={() => setView("all")}>All-time</button>
          </div>
          <span className="lbm-sub">{view === "season" && seasonRank != null ? <>This catch: <b>#{seasonRank.toLocaleString("en-US")}</b> this season</> : view === "all" && data && !found ? "This catch isn't in the all-time top 100" : null}</span>
          <a className="lbm-out" href="https://gonefishing.gg/leaderboard" target="_blank" rel="noreferrer">gonefishing.gg leaderboard ↗</a>
        </div>
        </div>
        {err && <p className="hint">Couldn't load the leaderboard. Try again in a moment.</p>}
        {!data && !err && <p className="hint lbm-loading">Loading the leaderboard from gonefishing.gg… (it takes a few seconds)</p>}
        {data?.note && <p className="hint">{data.note}</p>}
        {data && (
          <div className="lbm-list">
            {data.rows.map((e) => {
              const me = e.id === catchId, mid = mapId(e.map);
              return (
                <div key={e.id} ref={me ? hot : undefined} className={`lbm-row${me ? " me" : ""}`}>
                  <span className="lbm-rank">{e.rank.toLocaleString("en-US")}</span>
                  <span className="lbm-who">{e.avatar ? <img src={avatarSrc(e.avatar)} alt="" referrerPolicy="no-referrer" loading="lazy" /> : <i />}<b>{e.playername ?? "?"}</b></span>
                  <span className="lbm-map">{mid ? <span className="md" style={{ background: MAPS[mid].color }}>{MAPS[mid].code}</span> : null}{e.map?.replace(/^The /, "")}{e.jw && <span className="sb-jw lbm-jw">JW</span>}</span>
                  <span className="lbm-w">{lb(+e.weight)}</span>
                  <span className="lbm-when">{when(e.created_at)}</span>
                  <a className="lbm-link" href={`https://gonefishing.gg/catch/${e.id}`} target="_blank" rel="noreferrer" title="This catch on gonefishing.gg">↗</a>
                </div>
              );
            })}
          </div>
        )}
      </OverlayScroll>
    </div>,
    document.body,
  );
}
