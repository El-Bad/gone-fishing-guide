// Crew detection. The API has no lobby/session id, but a lobby shares its map and its in-game day.
// Someone in your lobby catches on your map + day, and their day ticks over when yours does.
// Strangers can share a map+day for a while, but rarely stay in lockstep across a day change.
// A lobby also shares its line/rod/sinker upgrades, bought at one moment for everyone. Upgrades only go up, so
//   - a crewmate's gear on a catch sits between mine on my catches just before and just after it (else: not my game)
//   - a crewmate who shows my old gear before one of my upgrades and my new gear after it upgraded with me:
//     strong evidence, as strangers rarely upgrade the same thing at the same moment.

export interface Gear { line: number; rod: number; sinker: number }
export interface Pt { at: number; map: string; day: number; g?: Gear }
export interface Evidence {
  matches: number; misses: number; days: number[]; first: number; last: number;
  /** my upgrades they made with me */ gearSteps?: number;
  /** their catches whose gear can't be from my game */ gearClash?: number;
}
export const emptyEvidence = (): Evidence => ({ matches: 0, misses: 0, days: [], first: 0, last: 0, gearSteps: 0, gearClash: 0 });
const sameGear = (a: Gear, b: Gear) => a.line === b.line && a.rod === b.rod && a.sinker === b.sinker;
const below = (a: Gear, b: Gear) => a.line < b.line || a.rod < b.rod || a.sinker < b.sinker;
type GPt = Pt & { g: Gear };
const geared = (ps: Pt[]) => ps.filter((p): p is GPt => !!p.g && p.g.line != null && p.g.rod != null && p.g.sinker != null).sort((a, b) => a.at - b.at);

/** my upgrades: my last catch on the old gear, and my first on the new */
export function upgrades(mine: Pt[]): { from: GPt; to: GPt }[] {
  const g = geared(mine), out: { from: GPt; to: GPt }[] = [];
  for (let i = 1; i < g.length; i++) if (!sameGear(g[i - 1].g, g[i].g)) out.push({ from: g[i - 1], to: g[i] });
  return out;
}
/** could this gear be from my game at that time? null = no gear to compare */
export function gearFits(mine: Pt[], p: Pt): boolean | null {
  if (!p.g) return null;
  let before: GPt | undefined, after: GPt | undefined;
  for (const m of geared(mine)) {
    if (m.at <= p.at) before = m;
    else { after = m; break; }
  }
  if (!before && !after) return null;
  return !((before && below(p.g, before.g)) || (after && below(after.g, p.g)));
}
export type Verdict = "likely" | "possible" | "no";

const WINDOW = 20 * 60_000; // only compare against my catches within 20 min

/** Does a catch at `p` fit my map+day at that time? null = I have no nearby catches to compare with. */
export function fitsMyState(mine: Pt[], p: Pt, windowMs = WINDOW): boolean | null {
  let prev: Pt | undefined, next: Pt | undefined;
  for (const m of mine) {
    if (m.at <= p.at) { if (!prev || m.at > prev.at) prev = m; }
    else if (!next || m.at < next.at) next = m;
  }
  const near = [prev, next].filter((m): m is Pt => !!m && Math.abs(m.at - p.at) <= windowMs);
  if (!near.length) return null;
  return near.some((m) => m.map === p.map && m.day === p.day);
}

export function evidence(mine: Pt[], theirs: Pt[], since = 0): Evidence {
  const e = emptyEvidence();
  const days = new Set<number>();
  for (const p of theirs) {
    if (p.at < since) continue;
    if (gearFits(mine, p) === false) e.gearClash!++;
    const fit = fitsMyState(mine, p);
    if (fit === null) continue;
    if (fit) {
      e.matches++; days.add(p.day);
      e.first = e.first ? Math.min(e.first, p.at) : p.at; e.last = Math.max(e.last, p.at);
    } else e.misses++;
  }
  e.days = [...days].sort((a, b) => a - b);
  const th = geared(theirs.filter((p) => p.at >= since));
  e.gearSteps = upgrades(mine.filter((p) => p.at >= since)).filter((u) =>
    th.some((p) => sameGear(p.g, u.from.g) && p.at < u.to.at) && th.some((p) => sameGear(p.g, u.to.g) && p.at > u.from.at)).length;
  return e;
}

export function merge(a: Evidence, b: Evidence): Evidence {
  const days = [...new Set([...a.days, ...b.days])].sort((x, y) => x - y);
  return {
    matches: a.matches + b.matches, misses: a.misses + b.misses, days, first: Math.min(a.first || Infinity, b.first || Infinity) || 0, last: Math.max(a.last, b.last),
    gearSteps: (a.gearSteps ?? 0) + (b.gearSteps ?? 0), gearClash: (a.gearClash ?? 0) + (b.gearClash ?? 0),
  };
}

export function verdict(e: Evidence): Verdict {
  const total = e.matches + e.misses;
  const ratio = total ? e.matches / total : 0;
  if (e.gearClash) return "no";                                                         // gear that can't be from my game
  if ((e.gearSteps ?? 0) >= 1 && e.matches >= 2 && ratio >= 0.7) return "likely";      // upgraded with me, on my map + day
  if (e.matches >= 4 && e.days.length >= 2 && ratio >= 0.85) return "likely"; // stayed with me through a day change
  if (e.matches >= 2 && ratio >= 0.7) return "possible";
  return "no";
}

export const describe = (e: Evidence) =>
  `${e.matches} catch${e.matches === 1 ? "" : "es"} on your map and day${e.days.length ? ` (day ${e.days.length > 1 ? `${e.days[0]}–${e.days[e.days.length - 1]}` : e.days[0]})` : ""}` +
  (e.misses ? `, ${e.misses} elsewhere` : "") +
  (e.gearSteps ? `; upgraded with you ${e.gearSteps === 1 ? "once" : `${e.gearSteps} times`}` : "") +
  (e.gearClash ? `; different line/rod/sinker` : "");

/** Session start: first catch after the most recent break of >= gapMs (catches newest-first or any order). */
export function sessionStartFrom(times: number[], gapMs = 45 * 60_000): number | null {
  const t = [...times].sort((a, b) => b - a);
  if (!t.length) return null;
  let start = t[0];
  for (let i = 1; i < t.length; i++) {
    if (start - t[i] > gapMs) break;
    start = t[i];
  }
  return start;
}
