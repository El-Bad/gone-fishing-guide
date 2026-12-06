import { useLayoutEffect, useRef, useState } from "react";

type SortKey = "fish" | "weight" | "value";
const SORTS: [SortKey, string][] = [["value", "Value"], ["weight", "Weight"], ["fish", "Fish"]];
import { describe } from "../detect";
import { FISH } from "../gameData";
import { Ago } from "./Ago";
import { usePlayerSearch } from "../usePlayerSearch";
import { setValueMode, signed, useValueMode, valueOf, VALUE_MODES, type ValueMode } from "../valueMode";
import { session, type Catch, type Gamble, type Member, type State } from "../session";
import { clock, fmt, lb } from "../util";
import { gambleNet, sumGold } from "../value";
import { avatarSrc } from "../util";

interface Props {
  s: State; catches: Catch[]; gambles: Gamble[]; now: number; selected: string | null; onSelect: (pid: string | null) => void;
  /** a past session being viewed: just its players, no live detection */
  past?: { members: Member[]; label: string };
}

/** Who's playing + per-player stats, one card per crew member. */
export function Crew({ s, catches, gambles, now, selected, onSelect, past }: Props) {
  const vmode = useValueMode();
  const listRef = useRef<HTMLDivElement>(null);
  usePassAnimation(listRef);
  // details: "Show details" opens every card; a card's own Details button flips just that card
  const [allOpen, setAllOpen] = useState(() => localStorage.getItem("gfl-details") === "1");
  const [flipped, setFlipped] = useState<Set<string>>(new Set());
  const toggleOne = (pid: string) => setFlipped((s) => { const n = new Set(s); if (n.has(pid)) n.delete(pid); else n.add(pid); return n; });
  const toggleAll = () => { const v = !allOpen; setAllOpen(v); setFlipped(new Set()); localStorage.setItem("gfl-details", v ? "1" : "0"); };
  // the player you click to filter on opens too (and closes again when you go back to everyone)
  const isOpen = (pid: string) => pid === selected || allOpen !== flipped.has(pid);
  const members = Object.values(s.members);
  const crew = past ? past.members : members.filter((m) => m.status !== "ignored");
  const ignored = members.filter((m) => m.status === "ignored");
  const cands = Object.values(s.candidates).filter((c) => c.verdict !== "no").sort((a, b) => b.ev.matches - a.ev.matches);
  const byPid = new Map<string, Catch[]>();
  catches.forEach((c) => byPid.set(c.pid, [...(byPid.get(c.pid) ?? []), c]));
  const gByPid = new Map<string, Gamble[]>();
  gambles.forEach((g) => gByPid.set(g.pid, [...(gByPid.get(g.pid) ?? []), g]));
  const [sort, setSort] = useState<SortKey>(() => (localStorage.getItem("gfl-sort") as SortKey) || "value");
  const setSortSaved = (k: SortKey) => { setSort(k); localStorage.setItem("gfl-sort", k); };
  const [wmode, setWmode] = useState<"total" | "biggest">(() => (localStorage.getItem("gfl-wmode") as "total" | "biggest") || "total");
  const setWmodeSaved = (k: "total" | "biggest") => { setWmode(k); localStorage.setItem("gfl-wmode", k); };
  const metric = (cs: Catch[], gs: Gamble[]) => (sort === "fish" ? cs.length
    : sort === "weight" ? (wmode === "biggest" ? cs.reduce((a, c) => Math.max(a, c.weight), 0) : cs.reduce((a, c) => a + c.weight, 0))
    : valueOf(cs, gs, vmode));
  const rows = crew.map((m) => ({ m, cs: byPid.get(m.pid) ?? [], gs: gByPid.get(m.pid) ?? [] })).map((r) => ({ ...r, v: metric(r.cs, r.gs) })).sort((a, b) => b.v - a.v);
  const total = Math.max(1e-9, rows.reduce((a, r) => a + Math.max(0, r.v), 0));
  // line / rod / sinker: the crew shares them, so they're shown once (yours if known, else the latest catch that has them)
  // latest known line / rod / sinker: from this session's catches, else the newest the app has seen
  const gear = (() => {
    const c = catches.find((x) => x.line != null);
    return c ? { line: c.line!, rod: c.rod!, sinker: c.sinker! } : s.gear;
  })();

  return (
    <div className="panel crewpanel">
      <div className="ph2">
        <h2>Players</h2>
        <span className="gear" title={gear ? "Latest known line / rod / sinker upgrade levels (the crew shares them)" : "Upgrade levels show up with the next catch"}>
          <span><small>Line</small><b>{gear?.line ?? "—"}</b></span><span><small>Rod</small><b>{gear?.rod ?? "—"}</b></span><span><small>Sinker</small><b>{gear?.sinker ?? "—"}</b></span>
        </span>
        <span className="grow" />
        <div className="seg sm" role="group" aria-label="Sort players by">
          {SORTS.map(([k, l]) => <button key={k} aria-pressed={sort === k} onClick={() => setSortSaved(k)}>{l}</button>)}
        </div>
      </div>
      <div className="ptools">
        <button className={`detbtn${allOpen ? " on" : ""}`} aria-pressed={allOpen} onClick={toggleAll} title="Show every player's full stats">{allOpen ? "Hide details" : "Show details"}<span aria-hidden="true">▾</span></button>
        <span className="grow" />
        <button className={`link showall${selected ? "" : " off"}`} onClick={() => onSelect(null)} tabIndex={selected ? 0 : -1} aria-hidden={!selected} title="Stop filtering to one player">show everyone</button>
        {sort === "weight" && (
          <div className="seg sm" role="group" aria-label="Which weight counts">
            <button aria-pressed={wmode === "total"} onClick={() => setWmodeSaved("total")} title="Everything they caught, added up">Total</button>
            <button aria-pressed={wmode === "biggest"} onClick={() => setWmodeSaved("biggest")} title="Their heaviest single fish">Biggest</button>
          </div>
        )}
        {sort === "value" && (
          <div className="seg sm" role="group" aria-label="Which gold counts">
            {VALUE_MODES.map(([k, l]) => <button key={k} aria-pressed={vmode === k} onClick={() => setValueMode(k)} title={k === "total" ? "Catch value plus gamble results" : k === "catches" ? "Catch value only" : "Gold won or lost gambling"}>{l}</button>)}
          </div>
        )}
      </div>
      <div className="crew" ref={listRef}>
        {rows.map(({ m, cs, gs, v }) => <PlayerCard key={m.pid} past={!!past} open={isOpen(m.pid)} onExpand={() => toggleOne(m.pid)}
          rank={rows.findIndex((r) => r.v === v) + 1} sort={sort} vmode={vmode} wmode={wmode} v={v} gs={gs} share={Math.max(0, v) / total} m={m} cs={cs} now={now} selected={selected === m.pid} dim={!!selected && selected !== m.pid} onClick={() => onSelect(selected === m.pid ? null : m.pid)} />)}
      </div>
      {!past && <Live s={s} crew={crew} cands={cands} ignored={ignored} />}
    </div>
  );
}

/** live-session extras: possible crewmates, lobby sync, history scan, adding players */
function Live({ s, crew, cands, ignored }: { s: State; crew: Member[]; cands: State["candidates"][string][]; ignored: Member[] }) {
  return (
    <>
      {cands.length > 0 && (
        <>
          <h3 className="eyebrow">Maybe in your lobby</h3>
          {cands.map((c) => (
            <div key={c.pid} className="cand">
              <div>
                <b>{c.name}</b> <span className={`tag ${c.verdict}`}>{c.verdict === "likely" ? "likely" : "possible"}</span>
                <div className="sub">{describe(c.ev)}{c.verified ? "" : " · checking history…"}</div>
              </div>
              <button className="btn" onClick={() => session.addCrew(c.pid, c.name)}>Add</button>
              <button className="btn ghost" onClick={() => session.ignore(c.pid)}>Not them</button>
            </div>
          ))}
        </>
      )}
      {!cands.length && crew.length === 1 && (
        <p className="hint">Watching for players on your map and in-game day ({s.myMap?.replace(/^The /, "") ?? "waiting for your first catch"}{s.myDay ? `, day ${s.myDay}` : ""}).</p>
      )}

      {s.lobby && (
        <p className="lobbyline" title="Everyone in this lobby who opens the app sees the same crew and the whole session at once">
          <span className="dot on" />{s.lobby.members > 1 ? `Shared lobby · ${s.lobby.members} players` : "Session stored online"} · synced <Ago t={s.lobby.syncedAt} />
        </p>
      )}
      <div className="scan">
        {s.scan.running
          ? <><span className="sbar"><i style={{ width: `${s.scan.total ? (s.scan.done / s.scan.total) * 100 : 0}%` }} /></span>
              <span className="sub">Looking back through this session: {s.scan.done}/{s.scan.total} catches · {s.scan.sameSpot} players on your map · {s.scan.checked} histories checked</span></>
          : s.scan.total > 0
            ? <span className="sub">Checked {s.scan.total} catches from this session ({s.scan.sameSpot} players on your map, {s.scan.checked} histories compared). <button className="link" onClick={() => session.scanHistory(true)}>Scan again</button> · <button className="link" onClick={() => session.resync()} title="Re-download every crew member's full catch log for this session">Resync catches</button></span>
            : <span className="sub">History scan starts once you've caught a fish this session.</span>}
      </div>
      <AddPlayer />
      <label className="check"><input type="checkbox" checked={s.autoAdd} onChange={(e) => session.setAutoAdd(e.target.checked)} /> Add likely crewmates automatically</label>
      {ignored.length > 0 && (
        <details className="ign"><summary>{ignored.length} ignored</summary>
          {ignored.map((m) => <div key={m.pid} className="sub">{m.name} <button className="link" onClick={() => session.unignore(m.pid)}>undo</button></div>)}
        </details>
      )}
    </>
  );
}

const ORD = ["1st", "2nd", "3rd"];
/** rank for display: 1st/2nd/3rd get medals; ties share a place */
const ordinal = (n: number) => ORD[n - 1] ?? `${n}th`;

function PlayerCard({ m, cs, gs, rank, sort, vmode, wmode, v, share, now, selected, dim, onClick, past, open, onExpand }: { m: Member; cs: Catch[]; gs: Gamble[]; rank: number; sort: SortKey; vmode: ValueMode; wmode: "total" | "biggest"; v: number; share: number; now: number; selected: boolean; dim: boolean; onClick: () => void; past?: boolean; open: boolean; onExpand: () => void }) {
  const gold = sumGold(cs);
  const gnet = gambleNet(gs), gwon = gs.filter((g) => g.after > g.before).length;
  const playing = m.inGame || (m.lastActive != null && now - Date.parse(m.lastActive) < 10 * 60_000);
  const weight = cs.reduce((a, c) => a + c.weight, 0);
  const best = cs.reduce<Catch | null>((a, c) => (!a || c.weight > a.weight ? c : a), null);
  const species = new Set(cs.map((c) => c.fish)).size;
  const big = cs.filter((c) => FISH[c.fish]?.tier === "l").length;
  const scores = cs.map((c) => c.score).filter((x): x is number => x != null);
  const depths = cs.map((c) => c.depth).filter((x): x is number => x != null);
  const baits = new Map<string, number>();
  cs.forEach((c) => c.bait && baits.set(c.bait, (baits.get(c.bait) ?? 0) + 1));
  const topBait = [...baits.entries()].sort((a, b) => b[1] - a[1])[0];
  const latest = cs[0];

  return (
    <div data-pid={m.pid} className={`pcard${rank <= 3 && v > 0 ? ` m${rank}` : ""}${open ? " open" : ""}${selected ? " sel" : ""}${dim ? " dim" : ""}`} style={{ borderLeftColor: m.color }} onClick={onClick} role="button" tabIndex={0}
      onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && e.target === e.currentTarget && (e.preventDefault(), onClick())} title="Show only this player's catches">
      <div className="phead">
        <span className="prank" title={`${ordinal(rank)} place by ${sort === "value" ? `${vmode} gold` : sort}`}><span>#{rank}</span></span>
        {m.avatar ? <img src={avatarSrc(m.avatar)} alt="" referrerPolicy="no-referrer" /> : <span className="ph" style={{ background: m.color }} />}
        <div className="who">
          <div className="wholine">
          <b>{m.name}</b>
          {m.status === "me" ? <span className="tag me">you</span> : past ? null : m.shared ? <span className="tag shared" title="Added from the shared lobby: another player in your game already uses the app">shared</span> : m.auto ? <span className="tag">auto</span> : <span className="tag">added</span>}
          {past ? <div className="sub">{cs.length ? `${clock(cs[cs.length - 1].at)}–${clock(cs[0].at)}` : "no catches"}</div> : <div className="sub">
            <span className={`dot${playing ? " on" : ""}`} title={m.inGame ? "Steam says they're in GONE Fishing" : playing ? "Caught a fish in the last 10 minutes" : ""} />
            {playing ? "playing" : "idle"} · last catch <Ago t={m.lastActive ?? latest?.at} />
          </div>}
          </div>
          <span className="share" title={`${Math.round(share * 100)}% of the group's ${sort === "fish" ? "fish" : sort}`}><i style={{ width: `${share * 100}%`, background: m.color }} /></span>
        </div>
        <div className="num">
          <b className={sort === "value" && vmode === "gambles" ? (v >= 0 ? "up" : "down") : undefined}>{sort === "fish" ? cs.length : sort === "weight" ? fmt(v, 0) : vmode === "gambles" ? signed(v, 0) : `≈${fmt(v, 0)}`}</b>
          <small>{sort === "fish" ? "fish" : sort === "weight" ? (wmode === "biggest" ? "lb biggest" : "lb") : vmode === "total" ? "gold" : vmode === "catches" ? "catch gold" : "gambled"}</small>
        </div>
        {m.status !== "me" && !past && <button className="x" title="Not in my lobby: stop tracking" onClick={(e) => { e.stopPropagation(); session.ignore(m.pid); }}>×</button>}
      </div>
      <div className="pquick">
        {open
          ? <span className="peq" title="Total gold = catch value + gamble results">
              <span className="pt"><b className="gold">≈{fmt(gold + gnet, 0)}g</b><small>total</small></span>
              <span className="op">=</span>
              <span><b className="gold">≈{fmt(gold, 0)}g</b><small>catches</small></span>
              <span className="op">{gnet < 0 ? "−" : "+"}</span>
              <span title={gs.length ? `${gs.length} gambles: ${gwon} won, ${gs.length - gwon} lost` : "No gambles this session"}>
                <b className={gs.length ? (gnet >= 0 ? "up" : "down") : undefined}>{fmt(Math.abs(gnet), 0)}g</b><small>gambles{gs.length ? ` ${gwon}/${gs.length}` : ""}</small>
              </span>
            </span>
          : <>
              <span title="Catch value plus gamble results"><b className="gold">≈{fmt(gold + gnet, 0)}g</b> gold</span>
              <span><b>{cs.length}</b> fish</span>
              <span className="pbig" title={best ? `Biggest: ${best.fish} · ${lb(best.weight)}` : undefined}>{best ? <><b>{lb(best.weight)}</b> {best.fish}</> : <><b>—</b> biggest</>}</span>
            </>}
        <button className="pexp" aria-expanded={open} title={open ? "Hide this player's details" : "Show this player's details"} aria-label={open ? "Hide details" : "Show details"} onClick={(e) => { e.stopPropagation(); onExpand(); }}><svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true"><path d="M3 5.2 7 9.2 11 5.2" /></svg></button>
      </div>
      <div className={`pdetwrap${open ? " open" : ""}`} aria-hidden={!open}><div className="pdet">
        <hr className="psep" />
        <dl className="pgrid">
          <div className="wide"><dt>Biggest</dt><dd>{best ? `${best.fish} · ${lb(best.weight)}` : "—"}</dd></div>
          <div><dt>Fish</dt><dd>{cs.length}</dd></div>
          <div><dt>Weight</dt><dd>{lb(weight)}</dd></div>
          <div><dt>Species</dt><dd>{species}{big ? <span className="gold"> · {big}★</span> : ""}</dd></div>
          <div><dt>Top bait</dt><dd>{topBait ? `${topBait[0]} ×${topBait[1]}` : "—"}</dd></div>
          <div title="average / best bait score"><dt>Bait</dt><dd>{scores.length ? `${fmt(scores.reduce((a, b) => a + b, 0) / scores.length, 0)} / ${fmt(Math.max(...scores), 0)}` : "—"}</dd></div>
          <div><dt>Deepest</dt><dd>{depths.length ? fmt(Math.max(...depths), 0) : "—"}</dd></div>
        </dl>
      </div></div>
    </div>
  );
}

function AddPlayer() {
  const { q, hits, search, onKeyDown, reset } = usePlayerSearch((h) => { session.addCrew(h.profileId, h.playerName); reset(); }, { limit: 8 });
  return (
    <div className="addp">
      <input type="search" placeholder="Add a player by name…" value={q} onChange={(e) => search(e.target.value)} onKeyDown={onKeyDown} title="Type a name in full and press Enter to add them" />
      {hits.length > 0 && (
        <div className="hits">
          {hits.map((h) => <button key={h.profileId} onClick={() => { session.addCrew(h.profileId, h.playerName); reset(); }}>{h.playerName} <small>#{h.profileId}</small></button>)}
        </div>
      )}
    </div>
  );
}

/**
 * When players pass each other, slide the cards to their new places instead of jumping (FLIP: measure where each
 * card was, let React reorder, then animate from the old spot). Only runs when the order actually changes.
 */
function usePassAnimation(ref: React.RefObject<HTMLDivElement | null>) {
  const prev = useRef<{ order: string; tops: Map<string, number> }>({ order: "", tops: new Map() });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const cards = [...el.querySelectorAll<HTMLElement>(":scope > [data-pid]")];
    const order = cards.map((c) => c.dataset.pid).join(",");
    const tops = new Map(cards.map((c) => [c.dataset.pid!, c.offsetTop])); // position in the list (unaffected by scrolling)
    const p = prev.current;
    if (p.order && p.order !== order && !matchMedia("(prefers-reduced-motion: reduce)").matches) {
      for (const c of cards) {
        const before = p.tops.get(c.dataset.pid!);
        const dy = before != null ? before - tops.get(c.dataset.pid!)! : 0;
        if (Math.abs(dy) < 2) continue;
        const up = dy > 0; // moving up the board: lift it above the others while it passes
        c.animate(
          [{ transform: `translateY(${dy}px)`, zIndex: up ? 5 : 1, boxShadow: up ? "0 10px 26px rgba(0,0,0,.55)" : "none" }, { transform: "none", zIndex: up ? 5 : 1, boxShadow: "none" }],
          { duration: 650, easing: "cubic-bezier(.2,.8,.2,1)" },
        );
      }
    }
    prev.current = { order, tops };
  });
}
