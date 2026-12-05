// Fish pictures from gonefishing.gg (the same art its species pages use), relayed and resized through our Worker
// at /gf-img/<File>.png?w=<px> (edge-cached), so the app never pulls the full 0.5 MB originals.
import FILES from "./data/fishImages.json";

const files = FILES as Record<string, string>;
const key = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, "");
/** image file for a fish name: gonefishing.gg's own table, else its naming rule ("Red Drum" -> RedDrum) */
export function fishFile(name: string): string | null {
  if (!name) return null;
  const f = files[key(name)];
  if (f) return f;
  const guess = name.replace(/[^a-zA-Z0-9\s]/g, "").replace(/\s+(\w)/g, (_, c: string) => c.toUpperCase()).replace(/\s+/g, "").replace(/^[a-z]/, (c) => c.toUpperCase());
  return guess || null;
}
/** a small resized picture (`w` must be one of gonefishing.gg's image sizes) */
export const fishImg = (name: string, w: 64 | 96 | 128 = 128) => {
  const f = fishFile(name);
  return f ? `/gf-img/${f}.png?w=${w}` : null;
};
