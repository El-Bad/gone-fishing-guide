import { useSyncExternalStore } from "react";
import { gambleNet, sumGold } from "./value";
import type { Catch, Gamble } from "./session";

/** which gold the app counts: catches + gamble results, catches only, or gambles only. Shared by stats and player cards.
 *  Not saved: every visit starts at Total. */
export type ValueMode = "total" | "catches" | "gambles";
export const VALUE_MODES: [ValueMode, string][] = [["total", "Total"], ["catches", "Catches"], ["gambles", "Gambles"]];
let mode: ValueMode = "total";
localStorage.removeItem("gfl-valuemode"); // an earlier version saved it
const subs = new Set<() => void>();
export function setValueMode(m: ValueMode) { mode = m; subs.forEach((f) => f()); }
export const useValueMode = () => useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => mode);

export function valueOf(cs: Catch[], gs: Gamble[], m: ValueMode) {
  const c = sumGold(cs), g = gambleNet(gs);
  return m === "catches" ? c : m === "gambles" ? g : c + g;
}
/** "+54.6" / "−3.2" */
export const signed = (n: number, digits = 1) => `${n > 0 ? "+" : n < 0 ? "−" : "±"}${Math.abs(n).toLocaleString("en-US", { maximumFractionDigits: digits })}`;
