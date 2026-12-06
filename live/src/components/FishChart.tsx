import { useMemo, useState } from "react";
import { FISH, tierLabel } from "../gameData";
import { fishImg } from "../fishImage";
import type { Catch, Member } from "../session";
import { fmt, lb } from "../util";
import { catchGold } from "../value";
import { useModal } from "./GambleChart";
import { CatchLink } from "./FishLink";
import { OverlayScroll } from "./OverlayScroll";

/** What was caught: every species with how many, its share of the catch, weight and gold. Filter by player. */
export function FishChart({ catches, members, initial, onClose }: { catches: Catch[]; members: Record<string, Member>; initial: string | null; onClose: () => void }) {
  const [who, setWho] = useState<string | null>(initial);
  const [sort, setSort] = useState<"n" | "gold" | "best">("n");
  useModal(onClose);
  const name = (pid: string) => members[pid]?.name ?? `Player ${pid}`;

  const players = useMemo(() => {
    const m = new Map<string, number>();
    for (const c of catches) m.set(c.pid, (m.get(c.pid) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [catches]);
  const list = useMemo(() => (who ? catches.filter((c) => c.pid === who) : catches), [catches, who]);
  const species = useMemo(() => {
    const m = new Map<string, { fish: string; n: number; w: number; best: Catch; gold: number; who: Map<string, number> }>();
    for (const c of list) {
      let r = m.get(c.fish);
      if (!r) m.set(c.fish, (r = { fish: c.fish, n: 0, w: 0, best: c, gold: 0, who: new Map() }));
      r.n++; r.w += c.weight; r.gold += catchGold(c) ?? 0; if (c.weight > r.best.weight) r.best = c;
      r.who.set(c.pid, (r.who.get(c.pid) ?? 0) + 1);
    }
    return [...m.values()];
  }, [list]);
  const rows = species.slice().sort((a, b) => (sort === "n" ? b.n - a.n || b.gold - a.gold : sort === "gold" ? b.gold - a.gold : b.best.weight - a.best.weight));
  const max = Math.max(1, ...rows.map((r) => (sort === "n" ? r.n : sort === "gold" ? r.gold : r.best.weight)));
  const total = list.length;
  const top = species.slice().sort((a, b) => b.n - a.n)[0];
  const rare = list.filter((c) => FISH[c.fish]?.tier === "l").length;

  return (
    <div className="gc-bg" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <OverlayScroll className="gc" bodyClassName="gc-body" role="dialog" aria-label="Fish caught this session">
        <div className="gc-head">
          <h2>Fish</h2>
          <button className="fclose" onClick={onClose} title="Close (Esc)">✕</button>
        </div>
        <div className="gc-filter" role="group" aria-label="Show fish caught by">
          <button aria-pressed={!who} onClick={() => setWho(null)}>Everyone <small>{catches.length}</small></button>
          {players.map(([pid, n]) => (
            <button key={pid} aria-pressed={who === pid} onClick={() => setWho(pid)}>
              <i style={{ background: members[pid]?.color ?? "#888" }} />{name(pid)} <small>{n}</small>
            </button>
          ))}
        </div>

        <div className="gc-tiles">
          <div className="gc-hero"><b>{total}</b><small>fish{who ? ` · ${name(who)}` : ""}</small></div>
          <div><b>{species.length}</b><small>species</small></div>
          <div><b>{top ? `${Math.round((top.n / total) * 100)}%` : "—"}</b><small>{top ? `most · ${top.fish}` : "most caught"}</small></div>
          <div><b className="gold">{rare}</b><small>legendary</small></div>
          <div><b>{fmt(list.reduce((a, c) => a + c.weight, 0), 0)}</b><small>lb in all</small></div>
        </div>

        <div className="fc-head">
          <h3 className="eyebrow">By species</h3>
          <div className="seg sm" role="group" aria-label="Sort species by">
            {([["n", "Count"], ["gold", "Gold"], ["best", "Biggest"]] as const).map(([k, l]) => <button key={k} aria-pressed={sort === k} onClick={() => setSort(k)}>{l}</button>)}
          </div>
        </div>
        {rows.length === 0 ? <p className="hint">No fish yet.</p> : (
          <div className="fc-list">
            <div className="fc-row fc-th" aria-hidden="true"><span /><span>Species</span><span /><span>Caught</span><span>%</span><span>Biggest</span><span>Gold</span></div>
            {rows.map((r) => {
              const v = sort === "n" ? r.n : sort === "gold" ? r.gold : r.best.weight;
              const img = fishImg(r.fish, 96);
              const tier = FISH[r.fish]?.tier;
              return (
                <div key={r.fish} className="fc-row" title={`${r.fish} (${tierLabel(r.fish)}): ${r.n} caught · ${lb(r.w)} in all · ≈${fmt(r.gold, 0)}g
Biggest ${lb(r.best.weight)} by ${name(r.best.pid)}
Caught by ${[...r.who.entries()].sort((a, b) => b[1] - a[1]).map(([p, n]) => `${name(p)} ×${n}`).join(", ")}`}>
                  {img ? <img className="fc-pic" src={img} alt="" loading="lazy" /> : <span className="fc-pic" />}
                  <span className={`fc-name t-${tier ?? "c"}`}><CatchLink id={r.best.id} fish={r.fish} /></span>
                  <span className="fc-bar"><i style={{ width: `${(v / max) * 100}%` }} /></span>
                  <span className="fc-n"><b>{r.n}</b>×</span>
                  <span className="fc-p">{Math.round((r.n / total) * 100)}%</span>
                  <span className="fc-best">{lb(r.best.weight)}{!who && <small>{name(r.best.pid)}</small>}</span>
                  <span className="fc-g gold">≈{fmt(r.gold, 0)}g</span>
                </div>
              );
            })}
          </div>
        )}
        <p className="hint">% is the share of all fish caught{who ? ` by ${name(who)}` : ""}. Biggest is the heaviest of that species; gold is its catch value before cooking and totem buffs.</p>
      </OverlayScroll>
    </div>
  );
}
