import { useLayoutEffect, useMemo, useRef } from "react";
import { FISH, tierLabel } from "../gameData";
import type { Catch, Member } from "../session";
import { duration, fmt, lb } from "../util";
import { sumGold } from "../value";

/** session stats on one line (shown in the map's tab row; scrolls sideways when it doesn't fit) */
export function GroupTotals({ catches, members, start, now, label }: { catches: Catch[]; members: Record<string, Member>; start: number; now: number; label?: string }) {
  const t = useMemo(() => {
    const best = catches.reduce<Catch | null>((a, c) => (!a || c.weight > a.weight ? c : a), null);
    return { gold: sumGold(catches), n: catches.length, w: catches.reduce((a, c) => a + c.weight, 0), species: new Set(catches.map((c) => c.fish)).size, best };
  }, [catches]);
  // right-aligned: when it doesn't fit, keep the right end (session time) in view unless you've scrolled it yourself
  const ref = useRef<HTMLDivElement>(null);
  const pinned = useRef(true);
  useLayoutEffect(() => { const el = ref.current; if (el && pinned.current) el.scrollLeft = el.scrollWidth; });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => { if (pinned.current) el.scrollLeft = el.scrollWidth; });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <div className="sstrip" title={label} ref={ref} onScroll={(e) => { const el = e.currentTarget; pinned.current = el.scrollLeft + el.clientWidth >= el.scrollWidth - 4; }}>
      <span className="ss" title={t.best ? `${t.best.fish} · ${lb(t.best.weight)} by ${members[t.best.pid]?.name ?? "?"}` : undefined}>
        <b>{t.best ? `${t.best.fish} ${lb(t.best.weight)}` : "—"}</b><small>biggest{t.best ? ` · ${members[t.best.pid]?.name ?? "?"}` : ""}</small>
      </span>
      <span className="ss" title="Trader gold before cooking, totem buffs and gambles, from the game's price curves"><b className="gold">≈{fmt(t.gold, 0)}</b><small>gold</small></span>
      <span className="ss"><b>{t.n}</b><small>fish</small></span>
      <span className="ss"><b>{fmt(t.w, 0)}</b><small>lb</small></span>
      <span className="ss"><b>{t.species}</b><small>species</small></span>
      <span className="ss sess"><b>{duration(now - start)}</b><small>session</small></span>
    </div>
  );
}

export function SpeciesTable({ catches, members }: { catches: Catch[]; members: Record<string, Member> }) {
  const rows = useMemo(() => {
    const m = new Map<string, Catch[]>();
    catches.forEach((c) => m.set(c.fish, [...(m.get(c.fish) ?? []), c]));
    return [...m.entries()].map(([fish, cs]) => {
      const best = cs.reduce((a, c) => (c.weight > a.weight ? c : a));
      const who = new Map<string, number>();
      cs.forEach((c) => who.set(c.pid, (who.get(c.pid) ?? 0) + 1));
      return { fish, n: cs.length, w: cs.reduce((a, c) => a + c.weight, 0), best, who: [...who.entries()].sort((a, b) => b[1] - a[1]) };
    }).sort((a, b) => b.n - a.n || b.w - a.w);
  }, [catches]);
  if (!rows.length) return <p className="hint">No fish yet this session.</p>;
  return (
    <div className="tablewrap">
      <table className="t">
        <thead><tr><th>Fish</th><th>Tier</th><th className="n">Caught</th><th className="n">Total</th><th className="n">Biggest</th><th>By</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.fish}>
              <td className="nm">{r.fish}</td>
              <td><span className={`tier ${FISH[r.fish]?.tier ?? ""}`}>{tierLabel(r.fish)}</span></td>
              <td className="n">{r.n}</td>
              <td className="n">{lb(r.w)}</td>
              <td className="n">{lb(r.best.weight)} <small style={{ color: members[r.best.pid]?.color }}>{members[r.best.pid]?.name}</small></td>
              <td><span className="who">{r.who.map(([pid, n]) => <span key={pid} className="chip" style={{ borderColor: members[pid]?.color }}><i style={{ background: members[pid]?.color }} />{members[pid]?.name} ×{n}</span>)}</span></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

