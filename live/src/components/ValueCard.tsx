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
export function ValueLegend({ v, bait, onBait }: { v: MapValue; bait: string | null; onBait: (b: string | null) => void }) {
  const uses = Object.entries(v.baitAreas ?? {});
  // a tier shows if it has spots data or any bait with usage areas (silver may have baits but too few catches for spots yet)
  const LABEL = { gold: "Top bait (200+)", silver: "Big bait (100-199)", bronze: "Animal bait (60-99)" } as const;
  const tiers = v.tiers
    ? (["gold", "silver", "bronze"] as const).flatMap((t) => {
        const x = v.tiers!.find((y) => y.tier === t);
        return x ? [x] : uses.some(([, u]) => u.tier === t) ? [{ tier: t, label: LABEL[t], avg: 0, catches: 0, players: 0, baits: [] }] : [];
      })
    : [{ tier: "gold" as const, label: "All bait", avg: v.avg, catches: v.catches, players: v.players, baits: v.baits }];
  const sel = bait ? v.baitAreas?.[bait] : null;
  return (
    <div className="maplegend vlegend">
      <b>Best spots</b>
      <small>Outlined: the best areas for each class of bait (25%+ above its usual gold per hour). Click one for details; click a bait to see where it gets used.</small>
      {tiers.map((t) => (
        <div key={t.tier} className={`vtier t-${t.tier}`}>
          <div className="vkey"><i /><b>{TIER_NAME[t.tier]}</b><span>{t.label}</span><small>{t.avg ? `avg ${fmt(t.avg, 0)} g/h` : "too few catches for spots yet"}</small></div>
          <div className="vtb">
            {uses.filter(([, u]) => u.tier === t.tier).sort((a, b) => (b[1].gph ?? 0) - (a[1].gph ?? 0)).map(([b, u]) => (
              <button key={b} className={bait === b ? "on" : ""} aria-pressed={bait === b} onClick={() => onBait(bait === b ? null : b)}
                title={`${b}: where it gets used (${fmt(u.n, 0)} catches by ${u.players} players)${u.gph ? ` · ≈${fmt(u.gph, 0)} gold/h` : ""}${u.depth != null ? ` · catches usually ${fmt(u.depth, 0)} deep` : ""} · click to outline it on the map`}>
                {b}{u.gph ? <b>{u.gph >= 1000 ? `${(u.gph / 1000).toFixed(1)}k` : u.gph}</b> : null}
              </button>
            ))}
          </div>
        </div>
      ))}
      {sel && bait && (
        <div className="vsel">
          <b>{bait}</b> <span>score ≈{sel.score} · {fmt(sel.n, 0)} catches, {sel.players} players{sel.gph ? ` · ≈${fmt(sel.gph, 0)} g/h` : ""}{sel.depth != null ? ` · usually ${fmt(sel.depth, 0)} deep` : ""}</span>
          <small>Dashed outlines: where 75% of its catches happen.</small>
        </div>
      )}
      <small>{fmt(v.catches, 0)} catches by {v.players} players. A bait's gold per hour is its pace while you fish with it (back-to-back catches), not counting time spent switching to it.</small>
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
