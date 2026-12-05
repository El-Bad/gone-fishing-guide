import type { Marker } from "../gameData";

// Small line icons for map markers (16×16, drawn in white on the marker's category colour).
// gonefishing.gg's own map draws every marker as a plain coloured dot, so these are ours.
const P: Record<string, string> = {
  maincabin: "M2 8.2 8 3l6 5.2M3.6 7v6.4h8.8V7M6.8 13.4V10h2.4v3.4M10.8 5.4V3.2h1.4v3.4",
  house: "M2.5 8.5 8 3.6l5.5 4.9M4 7.4v6h8v-6",
  dice: "M3 3h10v10H3z",
  dock: "M1.8 6.5h12.4M4 6.5v7M8 6.5v7M12 6.5v7M1.8 9.5h12.4",
  respawn: "M12.6 8.4A4.6 4.6 0 1 1 11 4.6M12.4 2.4v2.9H9.5",
  lighthouse: "M6 14 7 5h2l1 9zM5.4 5h5.2M8 1.6V3.4M4 3l1.2.8M12 3l-1.2.8",
  altar: "M2.5 13.5h11M4 13.5V8.6h8v4.9M5.6 8.6V6h4.8v2.6M8 2.2v2",
  portal: "M8 2c2.5 0 4 2.7 4 6s-1.5 6-4 6-4-2.7-4-6 1.5-6 4-6zM8 5c1 0 1.6 1.3 1.6 3S9 11 8 11s-1.6-1.3-1.6-3S7 5 8 5z",
  cave: "M2 13.5V8.4a6 6 0 0 1 12 0v5.1M5.4 13.5V9.6a2.6 2.6 0 0 1 5.2 0v3.9",
  person: "M8 2.4a2.2 2.2 0 1 1 0 4.4 2.2 2.2 0 0 1 0-4.4zM3.6 13.6c.4-2.8 2.2-4.4 4.4-4.4s4 1.6 4.4 4.4",
  crate: "M2.8 4.2h10.4v8.6H2.8zM2.8 4.2l10.4 8.6M13.2 4.2 2.8 12.8",
  shop: "M3.4 5.6h9.2l-.9 8H4.3zM5.8 5.6V4.4a2.2 2.2 0 0 1 4.4 0v1.2",
  boat: "M1.6 9.4h12.8l-2.2 3.8H3.8zM8 9.4V2.4l4.2 5.2H8",
  skull: "M3.8 7.4a4.2 4.2 0 0 1 8.4 0v2.4l-1 1.1v2.3H4.8v-2.3l-1-1.1zM6.6 13.2v-1.6M9.4 13.2v-1.6",
  hook: "M10.2 1.8v7.4a3.2 3.2 0 0 1-6.4 0V7.6l2 1.8",
  deep: "M8 2.6v9.8M4.2 8.8 8 12.6l3.8-3.8",
  pin: "M8 4.6a3.4 3.4 0 1 1 0 6.8 3.4 3.4 0 0 1 0-6.8z",
};

/** which icon a marker gets: by category, and for structures by what they are */
export function iconKind(m: Marker): string {
  const l = m.l.toLowerCase();
  if (m.c === "enemy") return "skull";
  if (m.c === "bait") return "hook";
  if (m.c === "vehicle") return "boat";
  if (m.c === "custom") return "shop";
  if (m.c === "depth") return "deep";
  if (/main cabin/.test(l)) return "maincabin";
  if (/gambl/.test(l)) return "dice";
  if (/dock/.test(l)) return "dock";
  if (/respawn/.test(l)) return "respawn";
  if (/lighthouse cave|mineshaft|cave/.test(l)) return "cave";
  if (/lighthouse/.test(l)) return "lighthouse";
  if (/altar|alter/.test(l)) return "altar";
  if (/teleport|portal/.test(l)) return "portal";
  if (/jeb\b(?!'s)/.test(l)) return "person";
  if (/crate|pallet/.test(l)) return "crate";
  if (/cabin|shack|hut|house/.test(l)) return "house";
  return "pin";
}

export function MarkerIcon({ kind }: { kind: string }) {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path d={P[kind] ?? P.pin} />
      {kind === "dice" && <g className="fill"><circle cx="5.6" cy="5.6" r="1.1" /><circle cx="10.4" cy="10.4" r="1.1" /><circle cx="8" cy="8" r="1.1" /></g>}
      {kind === "skull" && <g className="fill"><circle cx="6.3" cy="7.8" r="1.1" /><circle cx="9.7" cy="7.8" r="1.1" /></g>}
    </svg>
  );
}
