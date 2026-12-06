import { FISH } from "./gameData";
import PCT from "./data/sizePercentiles.json";

/**
 * How big is this fish for its species?
 * With enough community catch data, the bands are percentiles of that species' catches this season
 * (src/data/sizePercentiles.json: weights at the 10th/30th/70th/90th/99th percentile, from public catch logs):
 *   tiny < p10 · small p10–30 · avg p30–70 · big p70–90 · huge p90–99 · monster ≥ p99
 * Otherwise they fall back to multiples of the species' average weight.
 * "record" is not a size band: only a catch in the species' all-time top 100 counts (records.ts).
 */
type Pct = { p: [number, number, number, number, number]; n: number; t?: number }; // t: every catch this season (complete list)
const P = PCT as unknown as Record<string, Pct>;
export const MIN_SAMPLE = 60;

export interface Band { k: string; label: string; from: number; to: number; desc: string; pct?: [number, number] }
const KEYS: [string, string][] = [["tiny", "tiny"], ["small", "small"], ["avg", "avg"], ["big", "big"], ["huge", "huge"], ["mon", "monster"]];
const PCT_DESC = ["smallest 10% of catches", "below typical", "typical: the middle 40%", "above typical", "top 10%", "top 1%: the very biggest"];
const PCT_EDGES = [0, 10, 30, 70, 90, 99, 100];
const AVG_MULT = [0, 0.45, 0.8, 1.25, 2, 4, Infinity];
const AVG_DESC = ["under 0.45× the average", "0.45–0.8× the average", "0.8–1.25× the average", "1.25–2× the average", "2–4× the average", "4× the average or more"];

/** does this species have percentile data? */
export const hasPercentiles = (fish: string) => (P[fish]?.n ?? 0) >= MIN_SAMPLE;
export const sampleSize = (fish: string) => P[fish]?.n ?? 0;

/** the size bands for a species, as weight ranges in lb */
export function bandsFor(fish: string): Band[] | null {
  const pc = P[fish];
  if (pc && pc.n >= MIN_SAMPLE) {
    const e = [0, ...pc.p, Infinity];
    return KEYS.map(([k, label], i) => ({ k, label, from: e[i], to: e[i + 1], desc: PCT_DESC[i], pct: [PCT_EDGES[i], PCT_EDGES[i + 1]] as [number, number] }));
  }
  const avg = FISH[fish]?.avgLb;
  if (!avg) return null;
  return KEYS.map(([k, label], i) => ({ k, label, from: avg * AVG_MULT[i], to: avg * AVG_MULT[i + 1], desc: AVG_DESC[i] }));
}

/** where a weight sits among the species' catches (0–100), from the percentile table; null without data */
export function percentileOf(fish: string, weight: number): number | null {
  const pc = P[fish];
  if (!pc || pc.n < MIN_SAMPLE) return null;
  const pts: [number, number][] = [[0, 0], [10, pc.p[0]], [30, pc.p[1]], [70, pc.p[2]], [90, pc.p[3]], [99, pc.p[4]]];
  for (let i = 1; i < pts.length; i++) {
    const [p1, w1] = pts[i], [p0, w0] = pts[i - 1];
    if (weight <= w1) return p0 + ((weight - w0) / Math.max(1e-9, w1 - w0)) * (p1 - p0);
  }
  return Math.min(99.9, 99 + (weight - pc.p[4]) / Math.max(1e-9, pc.p[4]) * 0.5);
}

export function sizeOf(fish: string, weight: number) {
  const f = FISH[fish];
  const bands = bandsFor(fish);
  if (!f || !bands) return null;
  const vsAvg = f.avgLb ? weight / f.avgLb : 0;
  const vsRecord = f.bestLb ? Math.min(1, weight / f.bestLb) : 0;
  const b = bands.find((x) => weight < x.to) ?? bands[bands.length - 1];
  return { k: b.k, label: b.label, vsAvg, vsRecord, pct: percentileOf(fish, weight) };
}

/** how many of this species were caught this season, when the full list was counted (else null) */
export const seasonTotal = (fish: string) => P[fish]?.t ?? null;

/**
 * Size from the catch's exact place among this season's catches of its species (gonefishing.gg's rank), when known:
 * the band follows that percentile directly, so it always matches the Season % shown next to it.
 */
export function sizeOfRanked(fish: string, weight: number, rank?: number | null, total?: number | null) {
  const base = sizeOf(fish, weight);
  if (!rank || !total) return base;
  const pct = 100 - (rank / total) * 100; // heavier than this share of the season's catches
  const i = pct < 10 ? 0 : pct < 30 ? 1 : pct < 70 ? 2 : pct < 90 ? 3 : pct < 99 ? 4 : 5;
  const [k, label] = KEYS[i];
  const f = FISH[fish];
  return { k, label, pct, vsAvg: base?.vsAvg ?? (f?.avgLb ? weight / f.avgLb : 0), vsRecord: base?.vsRecord ?? 0 };
}
