import { useEffect, useRef, useState } from "react";
import { api, cachedDetail, type CatchDetail } from "../api";
import { LeaderboardModal } from "./LeaderboardModal";
import { FISH, MAPS, mapId, tierLabel } from "../gameData";
import { fishImg } from "../fishImage";
import type { Catch, Member } from "../session";
import { sizeOfRanked } from "../size";
import { useRecordRank } from "../records";
import { ordinal, topPct, useCatchRanks } from "../catchRanks";
import { clock, fmt, lb } from "../util";
import { baseGold, catchGold } from "../value";
import { Ago } from "./Ago";
import { ValueCurve } from "./ValueCurve";
import { CatchLink, usePixelSnap } from "./FishLink";
import { avatarSrc } from "../util";

/** a card opens below its spot when that's near the top of the map (otherwise above); MapView centres it to match */
export const cardOpensBelow = (yPct: number) => yPct < 30;

/** Detail card for a catch, pinned to its spot on the map (opens when you click the dot or pick it in the feed). */
export function CatchCard({ c, m, x, y, onClose }: { c: Catch; m?: Member; x: number; y: number; onClose: () => void }) {
  const lbRank = useRecordRank(c.fish, c.weight);
  const [board, setBoard] = useState(false);
  const ranks = useCatchRanks(c.id); // exact: this catch's place among the season's catches
  const season = ranks?.sp ?? lbRank?.season ?? null;
  const rank = season != null && season <= 100 ? { season, all: lbRank?.all ?? null } : null;
  const cardRef = useRef<HTMLDivElement>(null);
  usePixelSnap(cardRef);
  const sz = sizeOfRanked(c.fish, c.weight, ranks?.sp, ranks?.spTotal), g = catchGold(c), base = baseGold(c.fish, c.weight), img = fishImg(c.fish, 128);
  const f = FISH[c.fish], mid = mapId(c.map);
  // depth and gear at the time of the catch: on the catch once its details are in; otherwise fetched (cached) for the card
  const [det, setDet] = useState<CatchDetail | null>(() => cachedDetail(c.id) ?? null);
  useEffect(() => {
    if (c.line != null && c.depth != null) return;
    let gone = false;
    void api.catchDetail(c.id, true).then((d) => { if (!gone) setDet(d); });
    return () => { gone = true; };
  }, [c.id, c.line, c.depth]);
  const depth = c.depth ?? det?.depth ?? null;
  const gear = c.line != null ? { line: c.line, rod: c.rod, sinker: c.sinker } : det ? { line: det.line, rod: det.rod, sinker: det.sinker } : null;
  const below = cardOpensBelow(y);
  return (
    <div ref={cardRef} className={`cpop${below ? " below" : ""}`} style={{ left: `${x}%`, top: `${y}%`, ["--pc" as string]: m?.color ?? "#888" }} role="dialog" aria-label={`${c.fish} caught by ${m?.name ?? c.pid}`}
      onPointerDown={(e) => e.stopPropagation()} onWheel={(e) => e.stopPropagation()}>
      <button className="cpop-x" onClick={onClose} aria-label="Close">✕</button>
      <div className="cpop-head">
        {img ? <img className="cpop-pic" src={img} alt="" /> : <span className="cpop-pic" />}
        <div className="cpop-title">
          <b className={`t-${f?.tier ?? "c"}`}><CatchLink id={c.id} fish={c.fish} /></b>
          <span className="cpop-tags">
            {f && <span className={`tier ${f.tier}`}>{tierLabel(c.fish)}</span>}
            {sz && <span className={`sz ${sz.k}`}>{sz.label}</span>}{rank != null && <button className="sz rec lbbadge" onClick={() => setBoard(true)} title={`#${rank.season} ${c.fish} this season (top 100)${rank.all != null ? ` · all-time #${rank.all}` : ""} · show the leaderboard`}>record #{rank.season}</button>}{rank?.all != null && <span className="sz rec alltime" title={`All-time #${rank.all} ${c.fish} (every season)`}>all-time #{rank.all}</span>}
          </span>
        </div>
      </div>
      <div className="cpop-big">
        <span className="cpop-ranks">{ranks?.sp && ranks.spTotal
          ? <button className="lbopen" onClick={() => setBoard(true)} title="Show this catch on the species leaderboard">#{ranks.sp.toLocaleString("en-US")} of {ranks.spTotal.toLocaleString("en-US")} this season · {topPct(ranks.sp, ranks.spTotal)} <span aria-hidden="true">›</span></button>
          : sz && <small>{sz.pct != null ? `heavier than ${Math.round(Math.min(99.9, sz.pct))}% of catches` : `${sz.vsAvg.toFixed(1)}× the average`}</small>}
        {ranks?.all && <small>{ordinal(ranks.all)} largest of {ranks.allTotal?.toLocaleString("en-US")}</small>}</span>
        <span className="cstat"><b>{lb(c.weight)}</b><small>weight</small></span>
        <span className="cstat"><b>{depth != null ? fmt(depth, 0) : "—"}</b><small>deep</small></span>
        <span className="cstat gold"><b>{g != null ? `≈${fmt(g, g < 100 ? 1 : 0)}g` : "—"}</b><small>{c.mult != null && c.mult !== 1 && base != null ? `${fmt(base, 1)}g × ${fmt(c.mult, 2)} bonus` : "trader gold"}</small></span>
        {gear && <span className="cgear" title="Line, rod and sinker levels when this fish was caught">
          <i>Line <b>{gear.line}</b></i><i>Rod <b>{gear.rod}</b></i><i>Sinker <b>{gear.sinker}</b></i>
        </span>}
      </div>
      <ValueCurve fish={c.fish} weight={c.weight} mult={c.mult} exactPct={sz?.pct ?? null} band={sz?.k ?? null} />
      <dl className="cpop-grid">
        <div><dt>Caught by</dt><dd className="cpop-who">{m?.avatar ? <img src={avatarSrc(m.avatar)} alt="" referrerPolicy="no-referrer" /> : <i />}{m?.name ?? c.pid}</dd></div>
        <div><dt>When</dt><dd>{clock(c.at)} · <Ago t={c.at} /></dd></div>
        <div><dt>Bait</dt><dd>{c.bait ?? "—"}{c.score != null && <small> score {fmt(c.score, 0)}</small>}</dd></div>
        <div><dt>Where</dt><dd>{mid ? MAPS[mid].name : c.map} · day {c.day}</dd></div>
      </dl>
      {board && <LeaderboardModal fish={c.fish} catchId={c.id} seasonRank={ranks?.sp ?? lbRank?.season ?? null} onClose={() => setBoard(false)} />}
    </div>
  );
}
