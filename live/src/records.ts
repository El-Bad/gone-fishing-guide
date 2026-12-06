import { useSyncExternalStore } from "react";
import { api } from "./api";
import { sizeOf } from "./size";

// Records from gonefishing.gg's leaderboard. A catch is a "record" if it is in its species' top 100 THIS season;
// records also show their all-time rank when they're in the all-time top 100 (every season combined).
// Only heavy catches (90th percentile and up, or 2× the average) are looked up.
type Top = { season: number[]; all: number[]; at: number }; // heaviest first, 100 each
const KEY = "gfl-top100-v3";
const cache: Record<string, Top> = (() => { try { return JSON.parse(localStorage.getItem(KEY) || "{}"); } catch { return {}; } })();
const pending = new Map<string, Promise<void>>();
const subs = new Set<() => void>();
let version = 0;
let seasonsP: Promise<number[]> | null = null;
const seasons = () => (seasonsP ??= api.seasons().then((s) => s.seasons.map((x) => x.season_number)).catch(() => [1, 2]));

/** one season's heaviest catches of exactly this species (the search also matches longer names, e.g. "Catfish") */
async function seasonTop(fish: string, season: number) {
  const out: number[] = [];
  const PAGE = 120;
  for (let offset = 0; offset < 600 && out.length < 100; offset += PAGE) {
    const r = await api.leaderSearch(fish, season, PAGE, offset);
    out.push(...r.entries.filter((e) => e.fishtype === fish).map((e) => +e.weight));
    if (r.entries.length < PAGE) break;
  }
  return out.sort((a, b) => b - a).slice(0, 100);
}
async function load(fish: string) {
  const ss = await seasons();
  const current = Math.max(...ss);
  // a failed season is an error, not "no catches": nothing is saved and it's retried later
  const lists = await Promise.all(ss.map((s) => seasonTop(fish, s)));
  const all = lists.flat().sort((a, b) => b - a).slice(0, 100);
  if (!all.length) throw new Error("no leaderboard entries");
  cache[fish] = { season: lists[ss.indexOf(current)] ?? [], all, at: Date.now() };
  try { localStorage.setItem(KEY, JSON.stringify(cache)); } catch { /* full */ }
  version++;
  subs.forEach((f) => f());
}
// at most three species at a time (the feed can ask for many at once); a failed lookup waits a minute to retry
const MAX_AT_ONCE = 3;
let running = 0;
const waiting: (() => void)[] = [];
const slot = () => new Promise<void>((res) => { if (running < MAX_AT_ONCE) { running++; res(); } else waiting.push(() => { running++; res(); }); });
const release = () => { running--; waiting.shift()?.(); };
const failedAt = new Map<string, number>();
function ensure(fish: string) {
  const c = cache[fish];
  if (c && Date.now() - c.at < 3 * 3_600_000) return;
  if (pending.has(fish) || Date.now() - (failedAt.get(fish) ?? 0) < 60_000) return;
  const job = slot().then(() => load(fish).finally(release)).catch(() => { failedAt.set(fish, Date.now()); }).finally(() => pending.delete(fish));
  pending.set(fish, job as Promise<void>);
}
const useVersion = () => useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => version);
export const useRecordsVersion = useVersion;

/** this season's and the all-time top-100 weights for a species (heaviest first) once loaded */
export function useTop100(fish: string, want = true) {
  useVersion();
  if (want) ensure(fish);
  return cache[fish] ?? null;
}
/** rank (1–100) in a top-100 list, or null if the list isn't complete or the catch isn't in it */
const rankIn = (top: number[] | undefined, weight: number) => (!top || top.length < 100 || weight < top[99] ? null : top.filter((w) => w > weight).length + 1);
export interface RecordRank { season: number; all: number | null }
/** from what's already loaded (no lookup): for sorting lists */
export function recordRankNow(fish: string, weight: number): RecordRank | null {
  const c = cache[fish];
  const season = rankIn(c?.season, weight);
  return season == null ? null : { season, all: rankIn(c?.all, weight) };
}
const isHeavy = (fish: string, weight: number) => { const sz = sizeOf(fish, weight); return sz != null && (sz.pct != null ? sz.pct >= 90 : sz.vsAvg >= 2); };
/** a catch's record ranks: this season's top 100 (required) and all-time (when it's in that too) */
export function useRecordRank(fish: string, weight: number): RecordRank | null {
  const heavy = isHeavy(fish, weight);
  useTop100(fish, heavy);
  return heavy ? recordRankNow(fish, weight) : null;
}

// ---- season totals: how many of each species were caught this season (one request covers every species)
const TKEY = "gfl-season-totals-v2";
let totals: { by: Record<string, number>; at: number } | null = (() => { try { return JSON.parse(localStorage.getItem(TKEY) || "null"); } catch { return null; } })();
let totalsP: Promise<void> | null = null;
function loadTotals() {
  if (totals && Date.now() - totals.at < 3_600_000) return;
  totalsP ??= api.speciesStats().then((r) => {
    totals = { by: Object.fromEntries(r.data.species.map((x) => [x.fishType, +x.totalCatches])), at: Date.now() };
    try { localStorage.setItem(TKEY, JSON.stringify(totals)); } catch { /* full */ }
    version++;
    subs.forEach((f) => f());
  }).catch(() => {}).finally(() => { totalsP = null; });
}
/** this season's catch count for a species (null until loaded) */
export function useSeasonTotal(fish: string, want = true) {
  useVersion();
  if (want) loadTotals();
  return totals?.by[fish] ?? null;
}
/** a record's real place among this season's catches, e.g. "top 1.3%" (rank / season total) */
export function recordPctText(seasonRank: number, total: number | null) {
  if (!total) return null;
  const p = (seasonRank / total) * 100;
  return `top ${p < 0.01 ? "<0.01" : p < 1 ? (Math.round(p * 100) / 100).toString() : p < 10 ? (Math.round(p * 10) / 10).toString() : Math.round(p)}%`;
}
