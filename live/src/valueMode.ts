import { useSyncExternalStore } from "react";
import { gambleNet, sumGold } from "./value";
import type { Catch, Gamble } from "./session";

/** which gold the app counts: catches + gamble results, catches only, or gambles only. Shared by stats and player cards. */
export type ValueMode = "total" | "catches" | "gambles";
export const VALUE_MODES: [ValueMode, string][] = [["total", "Total"], ["catches", "Catches"], ["gambles", "Gambles"]];
const KEY = "gfl-valuemode";
let mode: ValueMode = (localStorage.getItem(KEY) as ValueMode) || "total";
const subs = new Set<() => void>();
export function setValueMode(m: ValueMode) { mode = m; localStorage.setItem(KEY, m); subs.forEach((f) => f()); }
export const useValueMode = () => useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => mode);

export function valueOf(cs: Catch[], gs: Gamble[], m: ValueMode) {
  const c = sumGold(cs), g = gambleNet(gs);
  return m === "catches" ? c : m === "gambles" ? g : c + g;
}
/** "+54.6" / "−3.2" */
export const signed = (n: number, digits = 1) => `${n > 0 ? "+" : n < 0 ? "−" : "±"}${Math.abs(n).toLocaleString("en-US", { maximumFractionDigits: digits })}`;
