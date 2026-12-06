import { useEffect, useLayoutEffect, type RefObject } from "react";

/** gonefishing.gg's page for one catch */
export const catchUrl = (id: number) => `https://gonefishing.gg/catch/${id}`;

/** a fish name that opens that catch's page on gonefishing.gg in a new tab */
export function CatchLink({ id, fish, className, children }: { id: number; fish: string; className?: string; children?: React.ReactNode }) {
  return (
    <a className={`fishlink${className ? ` ${className}` : ""}`} href={catchUrl(id)} target="_blank" rel="noreferrer"
      title={`This ${fish} on gonefishing.gg`} onClick={(e) => e.stopPropagation()}>
      {children ?? fish}<svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><path d="M4 2H2v6h6V6M6 2h2v2M8 2 4.5 5.5" /></svg>
    </a>
  );
}

/**
 * Keep a card on whole pixels. Cards sit at a percentage of the map, which lands on fractional pixels and blurs
 * their text; this nudges them back by the leftover fraction (re-run whenever the map moves).
 */
export function usePixelSnap(ref: RefObject<HTMLElement | null>) {
  const snap = () => {
    const el = ref.current;
    if (!el) return;
    el.style.translate = "";
    const r = el.getBoundingClientRect();
    const dx = Math.round(r.left) - r.left, dy = Math.round(r.top) - r.top;
    if (Math.abs(dx) > 0.01 || Math.abs(dy) > 0.01) el.style.translate = `${dx}px ${dy}px`;
  };
  useLayoutEffect(snap);
  useEffect(() => {
    addEventListener("gfl-mapmove", snap);
    return () => removeEventListener("gfl-mapmove", snap);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}
