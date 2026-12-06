import { memo, useMemo, useState } from "react";
import { Ago } from "./Ago";
import { OverlayScroll } from "./OverlayScroll";
import { fishImg } from "../fishImage";
import { BAIT, FISH, MAPS, mapId, tierLabel } from "../gameData";
import type { Catch, Gamble, Member } from "../session";
import { clock, fmt, lb } from "../util";
import { catchGold, gambleNet, sumGold } from "../value";
import { signed } from "../valueMode";
import { sizeOfRanked } from "../size";
import { useCatchRanks } from "../catchRanks";
import { useRecordRank } from "../records";
import { avatarSrc } from "../util";

const tierKey = (fish: string) => {
  const f = FISH[fish];
  if (!f) return "c";
  return f.tier === "l" ? (fish === "Rhizodus" ? "my" : "l") : f.tier;
};
const gold = (n: number | null) => (n == null ? "" : `${fmt(n, n < 100 ? 1 : 0)}g`);

type Item = { kind: "catch"; c: Catch; at: number } | { kind: "gamble"; g: Gamble; at: number; day: number; map: string };
interface Props { catches: Catch[]; gambles: Gamble[]; members: Record<string, Member>; selected: string | null; onPick: (c: Catch) => void; open: boolean; onToggle: () => void; onExpand: () => void;
  /** a gamble row was clicked: show where gambling happens on that map */
  onGamble?: (map: string) => void }

export function Feed({ catches, gambles, members, selected, onPick, open, onToggle, onExpand, onGamble }: Props) {
  // catches and gambles in one timeline; a gamble has no in-game day, so it takes the day + map of the crew's
  // newest catch before it (everyone in a game shares the day; the gambler's own last catch may be from the day before)
  const list = useMemo(() => {
    const cs = selected ? catches.filter((c) => c.pid === selected) : catches;
    const gs = selected ? gambles.filter((g) => g.pid === selected) : gambles;
    const byTime = [...catches].sort((a, b) => b.at - a.at);
    const where = (g: Gamble) => {
      const same = byTime.filter((c) => c.sid === g.sid);
      const c = same.find((x) => x.at <= g.at) ?? same[same.length - 1];
      return { day: c?.day ?? 0, map: c?.map ?? "" };
    };
    const items: Item[] = [...cs.map((c) => ({ kind: "catch" as const, c, at: c.at })), ...gs.map((g) => ({ kind: "gamble" as const, g, at: g.at, ...where(g) }))];
    return items.sort((a, b) => b.at - a.at).slice(0, 250);
  }, [catches, gambles, selected]);
  // group consecutive items by in-game day (and map): newest group first
  const groups = useMemo(() => {
    const out: { key: string; day: number; map: string; sid?: string; items: Item[] }[] = [];
    for (const it of list) {
      const day = it.kind === "catch" ? it.c.day : it.day, map = it.kind === "catch" ? it.c.map : it.map, sid = it.kind === "catch" ? it.c.sid : it.g.sid;
      const last = out[out.length - 1];
      if (last && last.day === day && last.map === map && last.sid === sid) last.items.push(it);
      else out.push({ key: `${sid ?? "now"}-${map}-${day}-${it.kind}${it.kind === "catch" ? it.c.id : it.g.id}`, day, map, sid, items: [it] });
    }
    return out;
  }, [list]);

  if (!open) return (
    <button className="feedpill" onClick={onToggle} title="Show the catch feed">
      <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M4.5 2.5 8 6l-3.5 3.5" /></svg>Catch feed <small>{list.length}</small>
    </button>
  );

  return (
    <div className="feed" role="log" aria-label="Catch feed" aria-live="polite">
      <div className="feedh">
        <b>Catch feed</b>
        <span className="eyebrow">{selected ? members[selected]?.name : "everyone"}</span>
        <span className="grow" />
        <button className="fexpand" onClick={onExpand} title="Open the full catch log: every detail, filters and sorting">
          <svg width="13" height="13" viewBox="0 0 13 13" aria-hidden="true"><path d="M7.5 1.5h4v4M5.5 11.5h-4v-4M11.5 1.5 7.5 5.5M1.5 11.5l4-4" /></svg>Full log
        </button>
        <button className="fcollapse" onClick={onToggle} title="Collapse the feed" aria-label="Collapse the feed">
          <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true"><path d="M7.5 2.5 4 6l3.5 3.5" /></svg>
        </button>
      </div>
      <OverlayScroll className="fitemswrap" bodyClassName="fitems">
        {list.length === 0 && <p className="hint">Waiting for the first catch…</p>}
        {groups.map((g) => {
          const mid = mapId(g.map);
          const cs = g.items.flatMap((it) => (it.kind === "catch" ? [it.c] : []));
          const gs = g.items.flatMap((it) => (it.kind === "gamble" ? [it.g] : []));
          return (
            <section key={g.key} className="fgroup">
              <h4 className="fday">
                <span className="fday-d">Day {g.day}</span>
                {mid && <span className="md" style={{ background: MAPS[mid].color }}>{MAPS[mid].code}</span>}
                <span className="fdaystats" title={`${cs.length} fish · ${lb(cs.reduce((a, c) => a + c.weight, 0))} · ≈${gold(sumGold(cs))}${gs.length ? ` · ${signed(gambleNet(gs), 0)}g from ${gs.length} gambles` : ""}`}>
                  {cs.length} fish · {lb(cs.reduce((a, c) => a + c.weight, 0))} · ≈{gold(sumGold(cs))}{gs.length > 0 && <> · <span className={gambleNet(gs) >= 0 ? "up" : "down"}>{signed(gambleNet(gs), 0)}g gambled</span></>}
                </span>
              </h4>
              {g.items.map((it) => it.kind === "catch"
                ? <FeedRow key={`c${it.c.id}`} c={it.c} m={members[it.c.pid]} onPick={onPick} />
                : <GambleRow key={`g${it.g.id}`} g={it.g} m={members[it.g.pid]} map={it.map} onGamble={onGamble} />)}
            </section>
          );
        })}
      </OverlayScroll>
    </div>
  );
}

/** fish on the left with its stats under the name; the player on the right with bait and time under their name */
// rows only re-render when their own catch or player changes ("x ago" updates itself)
const FeedRow = memo(function FeedRow({ c, m, onPick }: { c: Catch; m?: Member; onPick: (c: Catch) => void }) {
  const known = useCatchRanks(c.id, false); // exact rank when it's already known (no request from the feed)
  const sz = sizeOfRanked(c.fish, c.weight, known?.sp, known?.spTotal);
  const rank = useRecordRank(c.fish, c.weight);
  const g = catchGold(c);
  const fresh = c.fresh && Date.now() - c.fresh < 12_000;
  return (
    <button data-cid={c.id} className={`fi t-${tierKey(c.fish)}${fresh ? " fresh" : ""}`} style={{ ["--pc" as string]: m?.color ?? "#888" }} onClick={() => onPick(c)}
      title={`${c.fish} · ${tierLabel(c.fish)} · ${lb(c.weight)}${sz ? ` (${sz.vsAvg.toFixed(1)}× average, ${Math.round(sz.vsRecord * 100)}% of record)` : ""}${g != null ? ` · ≈${fmt(g, 1)} gold` : ""} · ${clock(c.at)}`}>
      <FishPic name={c.fish} />
      <span className="fl1">
        <b className="fname">{c.fish}</b>
        {sz && <span className={`sz ${sz.k}`}>{sz.label}</span>}{rank != null && <span className="sz rec" title={`#${rank.season} ${c.fish} this season on gonefishing.gg (top 100)${rank.all != null ? ` · all-time #${rank.all}` : ""}`}>record #{rank.season}{rank.all != null && " ★"}</span>}
      </span>
      <span className="fl2">
        <span className="fw">{lb(c.weight)}</span>
        <span className="fg">{gold(g)}</span>
        {c.depth != null && <span className="fdep">↓{fmt(c.depth, 0)}</span>}
      </span>
      <Who m={m} pid={c.pid} />
      <span className="fr2"><span className="fbait" title={baitTip(c)}>{c.bait ?? "—"}{c.score != null ? ` ${fmt(c.score, 0)}` : ""}</span><span className="fago"> · <Ago t={c.at} /></span></span>
      <Avatar m={m} />
      {sz && <span className="frec"><i style={{ width: `${Math.max(3, Math.sqrt(sz.vsRecord) * 100)}%` }} /></span>}
    </button>
  );
});

/** a gamble at the trader: gold before -> after, won or lost */
const GambleRow = memo(function GambleRow({ g, m, map, onGamble }: { g: Gamble; m?: Member; map: string; onGamble?: (map: string) => void }) {
  const d = g.after - g.before, pct = g.before > 0 ? (d / g.before) * 100 : null;
  const fresh = g.fresh && Date.now() - g.fresh < 12_000;
  return (
    <button className={`fi fgam ${d >= 0 ? "won" : "lost"}${fresh ? " fresh" : ""}`} style={{ ["--pc" as string]: m?.color ?? "#888" }} onClick={() => onGamble?.(map)}
      title={`Gamble: ${g.fish} ${fmt(g.before, 1)}g → ${fmt(g.after, 1)}g (${signed(d)}g) · ${clock(g.at)} · show the gambling pool`}>
      <FishPic name={g.fish} />
      <span className="fl1">
        <b className="fname">{g.fish}</b>
        <span className="sz gam">gamble</span>
      </span>
      <span className="fl2">
        <span className="fgx">{fmt(g.before, 1)}g → {fmt(g.after, 1)}g</span>
        <span className={`fgd ${d >= 0 ? "up" : "down"}`}>{signed(d)}g</span>
      </span>
      <Who m={m} pid={g.pid} />
      <span className="fr2">{pct != null && <span className={d >= 0 ? "up" : "down"}>{signed(pct, 0)}%</span>} · <span className="fago"><Ago t={g.at} /></span></span>
      <Avatar m={m} />
    </button>
  );
});

/** hovering the bait: what it is (field guide) and how good this one was */
function baitTip(c: Catch) {
  if (!c.bait) return "No bait recorded";
  const info = BAIT[c.bait.toLowerCase()] ?? Object.values(BAIT).find((b) => b.name.toLowerCase() === c.bait!.toLowerCase());
  return [`Bait: ${c.bait}${c.score != null ? ` · this one scored ${fmt(c.score, 0)}` : ""}`,
    info ? `Usual bait value ${info.score}${info.tier ? ` (${info.tier.t}: ${info.tier.d.toLowerCase()})` : ""} · ${fmt(info.catches, 0)} catches recorded, ${info.species} species` : "",
    info?.note ?? ""].filter(Boolean).join("\n");
}

const Who = ({ m, pid }: { m?: Member; pid: string }) => <span className="fr1"><span className="fwho">{m?.name ?? pid}<i /></span></span>;
/** the player's Steam picture; their initial on their colour if there's none or it won't load */
function Avatar({ m }: { m?: Member }) {
  const [broken, setBroken] = useState(false);
  return m?.avatar && !broken
    ? <img className="fava" src={avatarSrc(m.avatar)} alt="" referrerPolicy="no-referrer" loading="lazy" onError={() => setBroken(true)} />
    : <span className="fava" style={m?.color ? { background: m.color, color: "#0b0f11" } : undefined}>{(m?.name ?? "?").charAt(0).toUpperCase()}</span>;
}

/** the fish's picture (gonefishing.gg art); hidden if there isn't one */
function FishPic({ name }: { name: string }) {
  const src = fishImg(name, 128);
  return src ? <img className="fpic" src={src} alt="" loading="lazy" decoding="async" onError={(e) => { e.currentTarget.style.visibility = "hidden"; }} /> : <span className="fpic" />;
}
