import { useRef } from "react";
import { usePixelSnap } from "./FishLink";
import type { MapValue, ValueSpot } from "../gameData";
import { baitImgFor } from "../mapImages";
import { fishImg } from "../fishImage";
import { fmt } from "../util";

export const TIER_COLOR = { gold: "#f59e0b", silver: "#cbd5e1", bronze: "#c47a3a" } as const;
const TIER_NAME = { gold: "Gold", silver: "Silver", bronze: "Bronze" } as const;

/** Card for one of the map's best gold spots: how much people make there, with which bait, catching what. */
export function ValueCard({ s, v, onClose }: { s: ValueSpot; v: MapValue; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  usePixelSnap(ref);
  const pct = Math.round((s.lift - 1) * 100);
  const tier = s.tier ?? "gold", t = v.tiers?.find((x) => x.tier === tier);
  const avg = t?.avg ?? v.avg;
  return (
    <div ref={ref} className={`cpop mpop vpop${s.y < 30 ? " below" : ""}`} style={{ left: `${s.x}%`, top: `${s.y}%`, ["--pc" as string]: TIER_COLOR[tier] }} role="dialog" aria-label={`${TIER_NAME[tier]} spot #${s.rank}`}
      onPointerDown={(e) => e.stopPropagation()} onWheel={(e) => e.stopPropagation()}>
      <button className="cpop-x" onClick={onClose} aria-label="Close">✕</button>
      <div className="cpop-head">
        <span className={`mpop-ico vrank t-${tier}`}>#{s.rank}</span>
        <div className="cpop-title">
          <b>≈{fmt(s.gph, 0)} gold / hour</b>
          <span className="mpop-cat">{TIER_NAME[tier]} spot{t ? ` · ${t.label.toLowerCase()}` : ""} · {pct >= 0 ? "+" : ""}{pct}% vs usual</span>
        </div>
      </div>
      <div className="mpop-sec">
        <div className="mpop-row"><span>{t ? `Map average with ${t.label.toLowerCase().replace(/ \(.*\)/, "")}` : "Map average"}</span><b>{fmt(avg, 0)} g/h</b></div>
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
      <p className="mpop-muted vnote">Gold per hour for an average player{t ? ` using ${t.label.toLowerCase()}` : ""}, without beer, day or other bonuses that travel with you. From {fmt(t?.catches ?? v.catches, 0)} catches by {t?.players ?? v.players} players (as of {v.built}).</p>
    </div>
  );
}

/** what's shown in the corner while the spots layer is on: what the colours mean, and each tier's best baits */
export function ValueLegend({ v }: { v: MapValue }) {
  const tiers = v.tiers ?? [{ tier: "gold" as const, label: "All bait", avg: v.avg, catches: v.catches, players: v.players, baits: v.baits }];
  return (
    <div className="maplegend vlegend">
      <b>Best spots</b>
      <small>Outlined: areas where people make 25%+ more gold per hour than usual with that class of bait. Click one for its best bait.</small>
      {tiers.map((t) => (
        <div key={t.tier} className={`vtier t-${t.tier}`}>
          <div className="vkey"><i /><b>{TIER_NAME[t.tier]}</b><span>{t.label}</span><small>avg {fmt(t.avg, 0)} g/h</small></div>
          {t.baits.length > 0 && <div className="vtb">{t.baits.slice(0, 3).map((b) => <span key={b.b}>{b.b === "?" ? "No bait" : b.b} <b>{fmt(b.gph, 0)}</b></span>)}</div>}
        </div>
      ))}
      <small>{fmt(v.catches, 0)} catches by {v.players} players · gold per hour</small>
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
