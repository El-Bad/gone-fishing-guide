import { useSyncExternalStore } from "react";
import { api, rankListeners } from "./api";

/**
 * Each catch's exact ranks this season, straight from gonefishing.gg's catch details:
 *   sp / spTotal   = its place among the season's catches of that species (e.g. #65 of 42,790 Walleye)
 *   all / allTotal = its place among every catch this season ("588,997th largest")
 * Ranks drift as new fish are caught, so they're kept for a few hours, and go stale when a new session starts
 * (refreshRanks). Only catches on screen are fetched again, a few at a time.
 */
export interface Ranks { sp: number | null; spTotal: number | null; all: number | null; allTotal: number | null }
const KEY = "gfl-ranks-v1", TTL = 4 * 3_600_000;
const cache: Record<number, Ranks & { at: number }> = (() => { try { return JSON.parse(localStorage.getItem(KEY) || "{}"); } catch { return {}; } })();
const subs = new Set<() => void>();
let version = 0, saveT = 0;
const FRESH = "gfl-ranks-fresh";
let freshAfter = Number(localStorage.getItem(FRESH)) || 0;
/** a new session: ranks fetched before now are re-fetched the next time their catch is shown */
export function refreshRanks() { freshAfter = Date.now(); localStorage.setItem(FRESH, String(freshAfter)); }
const queue: number[] = [];
const queued = new Set<number>();
let running = 0;
function pump() {
  while (running < 4 && queue.length) {
    const id = queue.shift()!;
    running++;
    api.catchRanks(id).then((r) => {
      cache[id] = { ...r, at: Date.now() };
      version++; subs.forEach((f) => f());
      clearTimeout(saveT);
      saveT = window.setTimeout(() => { try { localStorage.setItem(KEY, JSON.stringify(cache)); } catch { /* full */ } }, 1500);
    }).catch(() => {}).finally(() => { running--; queued.delete(id); pump(); });
  }
}
// catch details fetched for other reasons (map positions) carry the ranks too: keep them, no extra request
rankListeners.push((id, r) => {
  cache[id] = { ...r, at: Date.now() };
  version++; subs.forEach((f) => f());
  clearTimeout(saveT);
  saveT = window.setTimeout(() => { try { localStorage.setItem(KEY, JSON.stringify(cache)); } catch { /* full */ } }, 1500);
});
function want(id: number) {
  const c = cache[id];
  if ((c && Date.now() - c.at < TTL && c.at >= freshAfter) || queued.has(id)) return;
  queued.add(id); queue.push(id); pump();
}
export const useRanksVersion = () => useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => version);
/** a catch's ranks (null until fetched); fetch = false only uses what's already known (and updates when it arrives) */
export function useCatchRanks(id: number, fetch = true): Ranks | null {
  useRanksVersion();
  if (fetch) want(id);
  return cache[id] ?? null;
}
/** from what's already fetched (no request): for sorting */
export const ranksNow = (id: number): Ranks | null => cache[id] ?? null;
/** exact percentile ("top X%") from a species rank */
export function topPct(rank: number, total: number) {
  const p = (rank / total) * 100;
  return `top ${p < 0.01 ? "<0.01" : p < 1 ? (Math.round(p * 100) / 100).toString() : p < 10 ? (Math.round(p * 10) / 10).toString() : Math.min(99, Math.round(p))}%`;
}
/** 588997 -> "588,997th" */
export const ordinal = (n: number) => { const s = n % 100 >= 11 && n % 100 <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th"); return `${n.toLocaleString("en-US")}${s}`; };
