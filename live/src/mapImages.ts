// Pictures for map markers, from gonefishing.gg's bait art (relayed + resized by the Worker at /gf-img/bait/<file>).
// Enemies use the picture of the ragdoll bait they turn into, where that match is clear; others keep an icon.
import BAIT_IMG from "./data/baitImages.json";
import { BAIT, THREATS, type BaitInfo } from "./gameData";

const files = BAIT_IMG as Record<string, string>;
const ALIAS: Record<string, string> = {
  frog: "bull frog", roach: "cockroach", anteater: "ant eater", "dart frog": "dart", "desert tortoise": "desert turtle",
  "baby gator": "croc bait", crabs: "crab", komodo: "komodo",
};
const ENEMY: [RegExp, string][] = [
  [/crocodile|gator/i, "croc ragdoll"],
  [/anaconda/i, "snake ragdoll"],
  [/giant frog/i, "toad tongue display"],
  [/moose/i, "moose"],
  [/polar bear/i, "polar bear ragdoll"],
  [/troll/i, "sleeping troll ragdoll"],
];
const url = (file: string) => `/gf-img/bait/${file}?w=128`;

/** the bait keys a spawn marker names ("Puffin, Egg" -> ["puffin", "egg"]) */
export const baitKeys = (label: string) =>
  label.split(",").map((p) => p.replace(/\(.*?\)/g, "").replace(/\bbait\b/gi, "").trim().toLowerCase()).filter(Boolean).map((k) => ALIAS[k] ?? k);
/** picture for a bait spawn marker (the first bait it names), or null */
export function baitImgFor(label: string): string | null {
  const f = files[baitKeys(label)[0] ?? ""];
  return f ? url(f) : null;
}
/** bait facts for each bait a spawn marker names */
export const baitInfosFor = (label: string) => baitKeys(label).map((k) => ({ key: k, info: BAIT[k] as BaitInfo | undefined, img: files[k] ? url(files[k]) : null }));
/** picture for an enemy spawn marker, when the creature has a clear match among the bait art */
export function enemyImgFor(label: string): string | null {
  const hit = ENEMY.find(([re]) => re.test(label));
  const f = hit && files[hit[1]];
  return f ? url(f) : null;
}
const THREAT_FOR: [RegExp, string][] = [[/crocodile|gator/i, "Crocodile"], [/anaconda/i, "Anaconda"], [/troll/i, "Troll"]];
/** what the field guide knows about an enemy: its threat entry and the ragdoll bait it drops */
export function enemyInfo(label: string) {
  const t = THREAT_FOR.find(([re]) => re.test(label));
  const threat = t ? THREATS.find((x) => x.n === t[1]) : undefined;
  const e = ENEMY.find(([re]) => re.test(label));
  return { threat, bait: e ? BAIT[e[1]] : undefined };
}
