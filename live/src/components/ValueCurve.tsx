import { useState } from "react";
import { FISH } from "../gameData";
import table from "../data/goldTable.json";
import { fmt, lb } from "../util";
import { expectedMult, useJW, winChance } from "../gambleOdds";
import { JWToggle } from "./JWToggle";
import { useTop100 } from "../records";
import { bandsFor } from "../size";
import { SizeHelp } from "./SizeHelp";

type Row = [lo: number, hi: number, values: number[]];
const T = table as unknown as Record<string, Row | number | string>;

// band colours match the size badges
const BAND_COLOR: Record<string, string> = { tiny: "#8a979a", small: "#9fb4ba", avg: "#7cc4dc", big: "#6ee7a0", huge: "#facc15", mon: "#fb923c" };

/**
 * The species' trader value curve (gold for a given weight, like gonefishing.gg/fish-curves), with our size bands
 * shaded behind it and this catch marked on it. Base gold, before the catch's bonuses.
 */
export function ValueCurve({ fish, weight, mult, exactPct, band }: { fish: string; weight: number; mult?: number; exactPct?: number | null; band?: string | null }) {
  const row = T[fish];
  const f = FISH[fish];
  const [hx, setHx] = useState<number | null>(null);
  const top = useTop100(fish); // all-time top 100 for this species (heaviest first)
  const jw = useJW();
  if (!Array.isArray(row) || !f?.avgLb) return null;
  const [lo, hi, vals] = row as Row;
  const n = vals.length - 1;
  const gold = (w: number) => {
    if (w <= lo) return vals[0];
    if (w >= hi) return vals[n];
    const x = (Math.log(w / lo) / Math.log(hi / lo)) * n, i = Math.floor(x);
    return vals[i] + (vals[i + 1] - vals[i]) * (x - i);
  };
  const avg = f.avgLb, rec = f.bestLb || avg * 6;
  // weight range: from well under the average to past the record (and this catch), within the curve's own range
  const w0 = Math.max(lo, Math.min(avg * 0.2, weight * 0.8)), w1 = Math.min(hi, Math.max(rec * 1.15, weight * 1.25, avg * 5));
  const W = 316, H = 124, P = { l: 28, r: 4, t: 22, b: 18 }; // t: room for the band names and the "?" above the plot
  const lx = (w: number) => P.l + (Math.log(w / w0) / Math.log(w1 / w0)) * (W - P.l - P.r);
  const wAt = (x: number) => w0 * Math.pow(w1 / w0, (x - P.l) / (W - P.l - P.r));
  const g0 = gold(w0), g1 = Math.max(gold(w1), gold(weight));
  const gy = (g: number) => P.t + (1 - (g - 0) / (g1 * 1.05)) * (H - P.t - P.b);
  const pts = Array.from({ length: 80 }, (_, i) => { const w = w0 * Math.pow(w1 / w0, i / 79); return `${lx(w).toFixed(1)},${gy(gold(w)).toFixed(1)}`; }).join(" ");
  const cw = Math.min(Math.max(weight, w0), w1), cg = gold(weight);
  // the "record" zone is the real all-time top 100 (from the 100th heaviest catch up)
  const topFrom = top && top.season.length >= 100 ? top.season[99] : null; // this season's top 100, once fully known
  const recX = topFrom != null ? lx(Math.min(Math.max(topFrom, w0), w1)) : W - P.r;
  const h = hx != null ? { w: wAt(hx), g: gold(wAt(hx)) } : null;
  void g0;
  return (
    <div className="vcurve">
      <div className="vc-help"><SizeHelp fish={fish} weight={weight} exactPct={exactPct} band={band} /></div>
      <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${fish} value curve; this catch is ${lb(weight)}, about ${fmt(cg, 1)} gold before bonuses`}
        onPointerMove={(e) => { const r = (e.currentTarget as SVGElement).getBoundingClientRect(); const x = e.clientX - r.left; setHx(x >= P.l && x <= W - P.r ? x : null); }}
        onPointerLeave={() => setHx(null)}>
        {/* size bands */}
        {(bandsFor(fish) ?? []).map((b) => {
          const a = Math.max(w0, b.from), z = Math.min(w1, b.to);
          if (z <= a) return null;
          const x0 = lx(a), x1 = lx(z);
          return (
            <g key={b.k}>
              <rect x={x0} y={P.t} width={x1 - x0} height={H - P.t - P.b} fill={BAND_COLOR[b.k]} opacity={0.09} />
              <line x1={x0} x2={x0} y1={P.t} y2={H - P.b} stroke={BAND_COLOR[b.k]} strokeOpacity={0.25} />
              {x1 - x0 > 26 && <text x={(x0 + x1) / 2} y={P.t - 8} textAnchor="middle" className="vc-band" fill={BAND_COLOR[b.k]}>{b.label}</text>}
            </g>
          );
        })}
        {/* record zone */}
        {recX < W - P.r && <>
          <rect x={recX} y={P.t} width={W - P.r - recX} height={H - P.t - P.b} fill="#f472b6" opacity={0.1} />
          <line x1={recX} x2={recX} y1={P.t} y2={H - P.b} stroke="#f472b6" strokeDasharray="2 2" strokeOpacity={0.6} />
          {W - P.r - recX > 26 && <text x={(recX + W - P.r) / 2} y={H - P.b - 4} textAnchor="middle" className="vc-band" fill="#f472b6">record</text>}
        </>}
        {/* axes */}
        <line x1={P.l} x2={W - P.r} y1={H - P.b} y2={H - P.b} className="vc-axis" />
        <text x={P.l - 4} y={gy(g1)} dy="0.95em" textAnchor="end" className="vc-tick">{fmt(g1, 0)}g</text>
        <text x={P.l - 4} y={H - P.b} dy="0.32em" textAnchor="end" className="vc-tick">0</text>
        <text x={P.l} y={H - 4} className="vc-tick">{lb(w0)}</text>
        <text x={W - P.r} y={H - 4} textAnchor="end" className="vc-tick">{lb(w1)}</text>
        {/* the curve and this catch */}
        <polyline points={pts} className="vc-line" />
        <line x1={lx(cw)} x2={lx(cw)} y1={gy(cg)} y2={H - P.b} className="vc-drop" />
        <circle cx={lx(cw)} cy={gy(cg)} r={4.5} className="vc-dot" />
        {h && <>
          <line x1={hx!} x2={hx!} y1={P.t} y2={H - P.b} className="vc-cross" />
          <circle cx={hx!} cy={gy(h.g)} r={3} className="vc-hdot" />
        </>}
      </svg>
      <div className="vc-gamble">
        {(() => {
          const value = cg * (mult ?? 1), em = expectedMult(jw);
          return <span className="vg-txt" title="Expected value if gambled, from everyone's gambles this season">Gambled ≈ <b className="gold">{fmt(value * em, value * em < 100 ? 1 : 0)}g</b> <b className={em >= 1 ? "up" : "down"}>{em >= 1 ? "+" : ""}{fmt((em - 1) * 100, 0)}%</b> · {Math.round(winChance(jw) * 100)}% win</span>;
        })()}
        <JWToggle compact />
      </div>
      <div className="vc-cap">
        {h ? <><span className="vc-lbl">At</span> <b>{lb(h.w)}</b> → <b className="gold">{fmt(h.g, 1)}g</b> base</>
          : <><span className="vc-lbl">Actual</span> <b>{lb(weight)}</b> → <b className="gold">{fmt(cg, 1)}g</b> base{mult != null && mult !== 1 ? <> × {fmt(mult, 2)} = <b className="gold">{fmt(cg * mult, 1)}g</b></> : null}</>}
      </div>
    </div>
  );
}
