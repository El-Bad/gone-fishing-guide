import { FISH, MAPS, mapId, tierLabel } from "../gameData";
import { fishImg } from "../fishImage";
import type { Catch, Member } from "../session";
import { sizeOf } from "../size";
import { clock, fmt, lb } from "../util";
import { baseGold, catchGold } from "../value";
import { Ago } from "./Ago";

/** Detail card for a catch, pinned to its spot on the map (opens when you click the dot or pick it in the feed). */
export function CatchCard({ c, m, x, y, onClose }: { c: Catch; m?: Member; x: number; y: number; onClose: () => void }) {
  const sz = sizeOf(c.fish, c.weight), g = catchGold(c), base = baseGold(c.fish, c.weight), img = fishImg(c.fish, 128);
  const f = FISH[c.fish], mid = mapId(c.map);
  const below = y < 30; // near the top edge: open downwards
  return (
    <div className={`cpop${below ? " below" : ""}`} style={{ left: `${x}%`, top: `${y}%`, ["--pc" as string]: m?.color ?? "#888" }} role="dialog" aria-label={`${c.fish} caught by ${m?.name ?? c.pid}`}
      onPointerDown={(e) => e.stopPropagation()} onWheel={(e) => e.stopPropagation()}>
      <button className="cpop-x" onClick={onClose} aria-label="Close">✕</button>
      <div className="cpop-head">
        {img ? <img className="cpop-pic" src={img} alt="" /> : <span className="cpop-pic" />}
        <div className="cpop-title">
          <b className={`t-${f?.tier ?? "c"}`}>{c.fish}</b>
          <span className="cpop-tags">
            {f && <span className={`tier ${f.tier}`}>{tierLabel(c.fish)}</span>}
            {sz && <span className={`sz ${sz.k}`}>{sz.label}</span>}
          </span>
        </div>
      </div>
      <div className="cpop-big">
        <span><b>{lb(c.weight)}</b>{sz && <small>{sz.vsAvg.toFixed(1)}× avg · {Math.round(sz.vsRecord * 100)}% of record</small>}</span>
        <span className="gold"><b>{g != null ? `≈${fmt(g, g < 100 ? 1 : 0)}g` : "—"}</b>{c.mult != null && c.mult !== 1 && base != null && <small>{fmt(base, 1)}g × {fmt(c.mult, 2)} bonus</small>}</span>
      </div>
      <dl className="cpop-grid">
        <div><dt>Caught by</dt><dd className="cpop-who">{m?.avatar ? <img src={m.avatar} alt="" referrerPolicy="no-referrer" /> : <i />}{m?.name ?? c.pid}</dd></div>
        <div><dt>When</dt><dd>{clock(c.at)} · <Ago t={c.at} /></dd></div>
        <div><dt>Bait</dt><dd>{c.bait ?? "—"}{c.score != null && <small> score {fmt(c.score, 0)}</small>}</dd></div>
        <div><dt>Depth</dt><dd>{c.depth != null ? fmt(c.depth, 0) : "—"}</dd></div>
        <div><dt>Where</dt><dd>{mid ? MAPS[mid].name : c.map} · day {c.day}</dd></div>
        {c.line != null && <div><dt>Gear</dt><dd>line {c.line} · rod {c.rod} · sinker {c.sinker}</dd></div>}
      </dl>
    </div>
  );
}
