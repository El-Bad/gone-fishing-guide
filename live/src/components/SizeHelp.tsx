import { useEffect, useRef, useState } from "react";
import { FISH } from "../gameData";
import { useTop100 } from "../records";
import { bandsFor, hasPercentiles, percentileOf, sampleSize } from "../size";
import { fmt, lb } from "../util";

/** small "?" that explains the size bands for this species and where a catch sits among them */
export function SizeHelp({ fish, weight, exactPct, band }: { fish: string; weight: number; exactPct?: number | null; band?: string | null }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const off = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); setOpen(false); } };
    addEventListener("pointerdown", off, true); addEventListener("keydown", esc, true);
    return () => { removeEventListener("pointerdown", off, true); removeEventListener("keydown", esc, true); };
  }, [open]);
  const bands = bandsFor(fish);
  const pctMode = hasPercentiles(fish);
  const pct = exactPct ?? percentileOf(fish, weight); // the catch's exact season percentile when known
  const top = useTop100(fish, open);
  const seasonFrom = top && top.season.length >= 100 ? top.season[99] : null;
  const allFrom = top && top.all.length >= 100 ? top.all[99] : null;
  const cur = (band ? bands?.find((b) => b.k === band) : null) ?? bands?.find((b) => weight < b.to) ?? bands?.[bands.length - 1];
  if (!bands) return null;
  return (
    <span className="szhelp" ref={ref}>
      <button className="szq" aria-expanded={open} aria-label="What do the size labels mean?" onClick={(e) => { e.stopPropagation(); setOpen((o) => !o); }}>?</button>
      {open && (
        <div className="szpop" role="dialog" aria-label={`Size bands for ${fish}`} onPointerDown={(e) => e.stopPropagation()}>
          <b className="szp-title">Size bands · {fish}</b>
          <p className="szp-how">
            {pctMode
              ? <>Percentiles of <b>{fmt(sampleSize(fish), 0)}</b> {fish} catches by players this season (from public catch logs): each label says how this fish compares with everyone else's.</>
              : <>Not enough catch data for percentiles yet, so these are multiples of the species' average weight ({lb(FISH[fish]?.avgLb ?? 0)}).</>}
          </p>
          <table className="szp-t">
            <tbody>
              {bands.map((b) => (
                <tr key={b.k} className={b === cur ? "on" : undefined}>
                  <td><span className={`sz ${b.k}`}>{b.label}</span></td>
                  <td>{b.pct ? <><b className="szp-pct">{ord(b.pct[0])}–{b.pct[1] === 100 ? "100th" : ord(b.pct[1])}</b> <span className="szp-m">{b.desc}</span></> : b.desc}</td>
                  <td className="n">{b.to === Infinity ? `${lb(b.from)}+` : b.from === 0 ? `< ${lb(b.to)}` : `${lb(b.from)}–${lb(b.to)}`}</td>
                </tr>
              ))}
              <tr>
                <td><span className="sz rec">record</span></td>
                <td><b className="szp-pct">top 100</b> <span className="szp-m">this season (gonefishing.gg leaderboard)</span></td>
                <td className="n">{seasonFrom != null ? `${lb(seasonFrom)}+` : "…"}</td>
              </tr>
              <tr>
                <td><span className="sz rec alltime">all-time</span></td>
                <td><b className="szp-pct">top 100</b> <span className="szp-m">every season; shown on records</span></td>
                <td className="n">{allFrom != null ? `${lb(allFrom)}+` : "…"}</td>
              </tr>
            </tbody>
          </table>
          <p className="szp-this">This one: <b>{lb(weight)}</b>{pct != null && <> · heavier than <b>{fmt(Math.min(99.9, pct), pct >= 99 ? 1 : 0)}%</b> of {fish} catches</>}</p>
        </div>
      )}
    </span>
  );
}

/** 10 -> "10th", 1 -> "1st"; 0 -> "0" */
const ord = (n: number) => (n === 0 ? "0" : `${n}${n % 10 === 1 && n !== 11 ? "st" : n % 10 === 2 && n !== 12 ? "nd" : n % 10 === 3 && n !== 13 ? "rd" : "th"}`);
