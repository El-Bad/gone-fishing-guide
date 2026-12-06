import { useSyncExternalStore } from "react";

/**
 * Gambling odds this season, measured from public gamble histories (Nov 22 – Dec 6 2026). Payouts: a loss is
 * ×0.15–0.625, a normal win ×1.25–2.75, a max win ×5.5–7.0. The fish's species, tier and size made no
 * measurable difference; the difficulty does. Difficulty comes from each player's catch details (the jw flag).
 *   normal:       5,458 gambles by 159 players · 54.0% win · wins avg ×2.70 · losses avg ×0.39 · avg ×1.64
 *   Jeremy Wade:    222 gambles by 4 players   · 36.5% win · wins avg ×2.28 · losses avg ×0.38 · avg ×1.08
 */
export const ODDS = {
  normal: { win: 0.54, winAvg: 2.7, lossAvg: 0.39, sample: 5458, players: 159 },
  jw: { win: 0.365, winAvg: 2.28, lossAvg: 0.38, sample: 222, players: 4 },
};
const odds = (jw: boolean) => (jw ? ODDS.jw : ODDS.normal);
export const winChance = (jw: boolean) => odds(jw).win;
/** expected multiplier on a gambled fish's value (×1.64 normal, ×1.08 Jeremy Wade) */
export const expectedMult = (jw: boolean) => { const o = odds(jw); return o.win * o.winAvg + (1 - o.win) * o.lossAvg; };
export const sampleOf = (jw: boolean) => odds(jw);

// "Jeremy Wade difficulty" checkbox: remembered between visits, shared by every chart
const KEY = "gfl-jw";
let jw = localStorage.getItem(KEY) === "1";
const subs = new Set<() => void>();
export function setJW(v: boolean) { jw = v; localStorage.setItem(KEY, v ? "1" : "0"); subs.forEach((f) => f()); }
// detected from the session's own catches (each catch's details say whether it was Jeremy Wade); wins over the box
let detected: boolean | null = null;
export function setDetectedJW(v: boolean | null) { if (v !== detected) { detected = v; subs.forEach((f) => f()); } }
const sub = (f: () => void) => { subs.add(f); return () => subs.delete(f); };
/** Jeremy Wade odds in effect: detected from the session if known, else the checkbox */
export const useJW = () => useSyncExternalStore(sub, () => detected ?? jw);
export const useDetectedJW = () => useSyncExternalStore(sub, () => detected);
