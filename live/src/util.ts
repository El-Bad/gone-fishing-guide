import { useEffect, useState } from "react";

// Number/date formatters are expensive to create (toLocaleString with options builds a new one every call), and the
// app formats thousands of values per render, so each formatter is made once and reused.
const NF = new Map<number, Intl.NumberFormat>();
export const numFmt = (digits: number) => {
  let f = NF.get(digits);
  if (!f) NF.set(digits, (f = new Intl.NumberFormat("en-US", { maximumFractionDigits: digits })));
  return f;
};
export const fmt = (n: number | null | undefined, digits?: number) =>
  n == null || !isFinite(n) ? "—" : numFmt(digits ?? (Math.abs(n) < 10 ? 2 : Math.abs(n) < 1000 ? 1 : 0)).format(n);
const DF = new Map<string, Intl.DateTimeFormat>();
/** cached Intl.DateTimeFormat for these options (default locale) */
export const dateFmt = (opts: Intl.DateTimeFormatOptions) => {
  const k = JSON.stringify(opts);
  let f = DF.get(k);
  if (!f) DF.set(k, (f = new Intl.DateTimeFormat(undefined, opts)));
  return f;
};
export const lb = (n: number | null | undefined) => (n == null ? "—" : `${fmt(n)} lb`);

export function ago(t: number | string | undefined, now = Date.now()) {
  if (t == null) return "—";
  const s = (now - (typeof t === "number" ? t : Date.parse(t))) / 1000;
  if (!isFinite(s)) return "—";
  if (s < 10) return "just now";
  if (s < 60) return `${Math.round(s)} s ago`;
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min ago`;
  return `${Math.floor(s / 86400)} d ago`;
}
export function duration(ms: number) {
  const m = Math.max(0, Math.round(ms / 60000));
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
}
const CLOCK = { hour: "2-digit", minute: "2-digit" } as const;
export const clock = (t: number) => dateFmt(CLOCK).format(t);
/** one shared ticker for "x ago" labels: they update themselves without re-rendering their rows */
const tickSubs = new Set<() => void>();
let tickNow = Date.now(), tickTimer = 0;
export function subscribeTick(f: () => void) {
  tickSubs.add(f);
  if (!tickTimer) tickTimer = window.setInterval(() => { tickNow = Date.now(); tickSubs.forEach((g) => g()); }, 5000);
  return () => { tickSubs.delete(f); if (!tickSubs.size) { clearInterval(tickTimer); tickTimer = 0; } };
}
export const tickValue = () => tickNow;

/** re-render every `ms` so relative times stay fresh */
export function useNow(ms = 15000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const id = setInterval(() => setNow(Date.now()), ms); return () => clearInterval(id); }, [ms]);
  return now;
}

const DAY = 86_400_000;
/** "Today", "Yesterday", or "Thu, Dec 3" */
export function dayLabel(t: number, now = Date.now()) {
  const d = new Date(t), today = new Date(now);
  today.setHours(0, 0, 0, 0);
  const diff = Math.floor((today.getTime() - new Date(d).setHours(0, 0, 0, 0)) / DAY);
  if (diff === 0) return "Today";
  if (diff === 1) return "Yesterday";
  return dateFmt(d.getFullYear() !== today.getFullYear() ? { weekday: "short", month: "short", day: "numeric", year: "numeric" } : { weekday: "short", month: "short", day: "numeric" }).format(d);
}
const HM = { hour: "numeric", minute: "2-digit" } as const;
export const hm = (t: number) => dateFmt(HM).format(t);
/** when a session took place: "Thu, Dec 3 · 7:02 PM – 9:40 PM" */
export const sessionWhen = (start: number, end: number) => `${dayLabel(start)} · ${hm(start)} – ${hm(end)}`;

/** Steam avatars go through our own site (/gf-av/, worker/index.ts): some browsers' tracking protection blocks
 * images from avatars.steamstatic.com, which left question marks where the pictures should be */
export const avatarSrc = (u?: string | null) => {
  const m = u?.match(/^https?:\/\/avatars\.(?:steamstatic|akamai\.steamstatic|cloudflare\.steamstatic)\.com\/([0-9a-f]{40}(?:_full|_medium)?\.jpg)$/i);
  return m ? `/gf-av/${m[1]}` : u ?? undefined;
};
