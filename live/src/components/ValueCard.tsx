import { useRef } from "react";
import { usePixelSnap } from "./FishLink";
import type { MapValue, ValueSpot } from "../gameData";
import { baitImgFor } from "../mapImages";
import { fishImg } from "../fishImage";
import { fmt } from "../util";

const VCOLOR = "#f59e0b";

/** Card for one of the map's best gold spots: how much people make there, with which bait, catching what. */
export function ValueCard({ s, v, onClose }: { s: ValueSpot; v: MapValue; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  usePixelSnap(ref);
  const pct = Math.round((s.lift - 1) * 100);
  return (
    <div ref={ref} className={`cpop mpop vpop${s.y < 30 ? " below" : ""}`} style={{ left: `${s.x}%`, top: `${s.y}%`, ["--pc" as string]: VCOLOR }} role="dialog" aria-label={`Gold spot #${s.rank}`}
      onPointerDown={(e) => e.stopPropagation()} onWheel={(e) => e.stopPropagation()}>
      <button className="cpop-x" onClick={onClose} aria-label="Close">✕</button>
      <div className="cpop-head">
        <span className="mpop-ico vrank">#{s.rank}</span>
        <div className="cpop-title">
          <b>≈{fmt(s.gph, 0)} gold / hour</b>
          <span className="mpop-cat">Gold spot · {pct >= 0 ? "+" : ""}{pct}% vs map average</span>
        </div>
      </div>
      <div className="mpop-sec">
        <div className="mpop-row"><span>Map average</span><b>{fmt(v.avg, 0)} g/h</b></div>
        <div className="mpop-row"><span>Average fish here</span><b>{fmt(s.avg, 0)}g</b></div>
        <div className="mpop-row"><span>Based on</span><b>{fmt(s.n, 0)} catches <small>· {s.players} players · {s.hours} h</small></b></div>
      </div>
      {s.baits.length > 0 && (
        <div className="mpop-sec">
          <span className="eyebrow">Best bait here</span>
          {s.baits.map((b) => {
            const img = baitImgFor(b.b);
            return (
              <div key={b.b} className="vbait">
                {img ? <img src={img} alt="" /> : <span />}
                <b>{b.b === "?" ? "No bait recorded" : b.b}</b>
                <span className="vgph">{fmt(b.gph, 0)} g/h</span>
                <small>{b.n} catches · avg {fmt(b.avg, 0)}g</small>
              </div>
            );
          })}
        </div>
      )}
      {s.fish.length > 0 && (
        <div className="mpop-sec">
          <span className="eyebrow">Where the gold comes from</span>
          <div className="vfish">
            {s.fish.map((f) => {
              const img = fishImg(f.f, 64);
              return <span key={f.f}>{img && <img src={img} alt="" />}{f.f} <small>{Math.round(f.share * 100)}%</small></span>;
            })}
          </div>
        </div>
      )}
      <p className="mpop-muted vnote">Gold per hour for an average player, without beer, day or other bonuses that travel with you. From {fmt(v.catches, 0)} catches by {v.players} players (as of {v.built}).</p>
    </div>
  );
}

/** what's shown in the corner while the gold layer is on: the scale, and the map's best baits overall */
export function ValueLegend({ v }: { v: MapValue }) {
  return (
    <div className="maplegend vlegend">
      <b>Gold spots</b>
      <div className="vkey"><i /><span>Areas where people make 25%+ more gold per hour than they usually do. Click one for its best bait.</span></div>
      <small>Map average ≈{fmt(v.avg, 0)} gold / hour · {fmt(v.catches, 0)} catches, {v.players} players</small>
      {v.baits.length > 0 && <>
        <span className="eyebrow">Best bait on this map</span>
        <ol>
          {v.baits.slice(0, 5).map((b) => <li key={b.b}><span>{b.b === "?" ? "No bait recorded" : b.b}</span><b>{fmt(b.gph, 0)}</b><small>g/h</small></li>)}
        </ol>
      </>}
    </div>
  );
}

/** the depth chart's colour bands */
export function DepthLegend({ bands, title = "Depth" }: { bands: [number | null, string][]; title?: string }) {
  return (
    <div className="maplegend dlegend" aria-label="Depth chart colours">
      <b>{title}</b>
      <div className="dbands">{bands.map(([lim, c], i) => <i key={i} style={{ background: c }} title={lim == null ? `deeper than ${fmt(bands[i - 1]?.[0] ?? 0, 0)}` : `up to ${fmt(lim, 0)}`} />)}</div>
      <div className="dlabels">
        <span style={{ left: 0 }}>0</span>
        {[1000, 2500, 4500, 6500, 8500].map((t) => {
          const i = bands.findIndex(([lim]) => lim === t);
          return i < 0 ? null : <span key={t} style={{ left: `${((i + 1) / bands.length) * 100}%` }}>{t >= 1000 ? `${t / 1000}k` : t}</span>;
        })}
      </div>
    </div>
  );
}
