import { useCallback, useEffect, useMemo, useState } from "react";
import { MAPS, mapId, type MapId } from "./gameData";
import { session, useSession, type Catch, type Member } from "./session";
import { Crew } from "./components/Crew";
import { Feed } from "./components/Feed";
import { PlayerPicker } from "./components/PlayerPicker";
import { Sessions } from "./components/Sessions";
import { MapView } from "./components/MapView";
import { GroupTotals } from "./components/Totals";
import { CatchLog } from "./components/CatchLog";
import { OverlayScroll } from "./components/OverlayScroll";
import { createPortal } from "react-dom";
import { clock, sessionWhen, useNow } from "./util";

export function App() {
  const s = useSession();
  const now = useNow(15000); // session length etc.; "x ago" labels tick on their own (components/Ago.tsx)
  useEffect(() => session.start(), []);
  const [picking, setPicking] = useState(false);

  const liveCrew = useMemo(() => new Set(Object.values(s.members).filter((m) => m.status !== "ignored").map((m) => m.pid)), [s.members]);
  const current = useMemo(() => s.catches.filter((c) => liveCrew.has(c.pid) && c.at >= s.sessionStart), [s.catches, liveCrew, s.sessionStart]);
  // past sessions: kept in this browser, or stored on the server (opened on demand)
  const allRecs = useMemo(() => [...s.sessions, ...Object.values(s.sharedRecs)], [s.sessions, s.sharedRecs]);
  // "View": a past session replaces the live one on the map, feed, stats and lists
  const viewRec = s.viewId ? allRecs.find((r) => r.id === s.viewId) ?? null : null;
  const base = useMemo(() => (viewRec ? viewRec.catches.map((c) => ({ ...c, sid: viewRec.id, fresh: undefined })) : current), [viewRec, current]);
  // past sessions switched on with "Include": their catches join the map, feed, stats and lists
  const included = useMemo(() => allRecs.filter((r) => s.includeIds.includes(r.id) && r.id !== viewRec?.id), [allRecs, s.includeIds, viewRec]);
  const catches = useMemo(() => {
    if (!included.length) return base;
    const have = new Set(base.map((c) => c.id));
    const past = included.flatMap((r) => r.catches.filter((c) => !have.has(c.id)).map((c) => ({ ...c, sid: r.id, fresh: undefined })));
    return [...base, ...past].sort((a, b) => b.at - a.at);
  }, [base, included]);
  const members = useMemo(() => {
    const m: Record<string, Member> = {};
    for (const r of viewRec ? [viewRec, ...included] : included) for (const c of r.crew) if (!m[c.pid] && (viewRec || !s.members[c.pid])) {
      const live = s.members[c.pid];
      m[c.pid] = { pid: c.pid, name: live?.status === "me" ? live.name : c.name, color: c.color, avatar: c.avatar ?? live?.avatar, status: c.pid === s.meId ? "me" : "crew" };
    }
    return viewRec ? { ...s.members, ...m } : { ...m, ...s.members };
  }, [included, viewRec, s.members, s.meId]);
  // gambles at the trader, the same way: live session, or the viewed one, plus included sessions
  const curGambles = useMemo(() => s.gambles.filter((g) => liveCrew.has(g.pid) && g.at >= s.sessionStart), [s.gambles, liveCrew, s.sessionStart]);
  const gambles = useMemo(() => {
    const base = viewRec ? (viewRec.gambles ?? []).map((g) => ({ ...g, sid: viewRec.id, fresh: undefined })) : curGambles;
    if (!included.length) return base;
    const have = new Set(base.map((g) => g.id));
    return [...base, ...included.flatMap((r) => (r.gambles ?? []).filter((g) => !have.has(g.id)).map((g) => ({ ...g, sid: r.id, fresh: undefined })))].sort((a, b) => b.at - a.at);
  }, [viewRec, curGambles, included]);
  const crewIds = useMemo(() => (viewRec ? new Set(viewRec.crew.map((c) => c.pid)) : liveCrew), [viewRec, liveCrew]);

  // maps visited this session, current map first
  // catches per map this session; every map can be picked (handy when not playing), default = where you are
  const perMap = useMemo(() => {
    const seen = new Map<MapId, number>();
    catches.forEach((c) => { const id = mapId(c.map); if (id) seen.set(id, (seen.get(id) ?? 0) + 1); });
    return seen;
  }, [catches]);
  const here = mapId(s.myMap);
  const busiest = [...perMap.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  const [picked, setPicked] = useState<MapId | null>(null);
  // when you move to another map in game, follow it (a tab you picked only holds until then)
  useEffect(() => { if (here) setPicked(null); }, [here]);
  useEffect(() => setPicked(null), [s.viewId]);
  const map: MapId = picked ?? (viewRec ? busiest : here ?? busiest) ?? "lake";
  const [focus, setFocus] = useState<number | null>(null);
  const [logOpen, setLogOpen] = useState(false);
  // a gamble in the feed: fly to that map's gambling pool
  const [spot, setSpot] = useState<{ match: string; n: number } | null>(null);
  const showGambling = useCallback((m: string) => {
    const id = mapId(m);
    if (id) setPicked(id);
    setSpot({ match: "gambl", n: Date.now() });
  }, []);
  const mapCatches = useMemo(() => catches.filter((c) => mapId(c.map) === map), [catches, map]);
  const [feedOpen, setFeedOpen] = useState(() => localStorage.getItem("gfl-feed") !== "0");
  const toggleFeed = () => setFeedOpen((o) => { localStorage.setItem("gfl-feed", o ? "0" : "1"); return !o; });
  const [selected, setSelected] = useState<string | null>(null); // player filter shared by map, cards and list
  const sel = selected && crewIds.has(selected) ? selected : null;
  // stable, so memoised feed / list rows don't re-render just because App did
  const pick = useCallback((c: Catch) => {
    const id = mapId(c.map);
    if (id) setPicked(id);
    setFocus(null);
    requestAnimationFrame(() => setFocus(c.id));
    document.querySelector(".stage")?.scrollIntoView({ behavior: "smooth" });
  }, []);

  // a live session: a crew catch in the last 45 minutes (the app's session break)
  const liveNow = current.some((c) => now - c.at < 45 * 60_000);
  const [showPlayers, setShowPlayers] = useState(false);
  const me = s.members[s.meId];
  const statusPill = s.status === "live" ? <span className="pill live"><i />Live · {s.ratePerMin} catches/min game-wide</span>
    : s.status === "reconnecting" ? <span className="pill warn"><i />Reconnecting…</span>
    : s.status === "error" ? <span className="pill warn"><i />{s.error}</span>
    : <span className="pill"><i />Loading…</span>;

  if (!s.meId) return <PlayerPicker />;

  return (
    <>
      {picking && <PlayerPicker onClose={() => setPicking(false)} />}
      <div className="screen">
        <header className="top">
          <div className="brand" title="Live data from the public gonefishing.gg API. Crewmates are found by matching your map and in-game day; positions and depth come from each catch's details. Unofficial fan tool."><b>GONE Fishing</b><span>Session tracker · data from <a href="https://gonefishing.gg" target="_blank" rel="noreferrer">gonefishing.gg</a></span></div>
          {statusPill}
          <div className="sess">
            {viewRec && <span className="pill viewing" title="A past session is showing instead of the live one">
              <i />Viewing {sessionWhen(viewRec.start, viewRec.end)}
              <button className="btn" onClick={() => void session.view(null)}>Back to live</button>
            </span>}
            <span className="eyebrow">Session since {clock(s.sessionStart)}{s.sessionMode === "auto" ? " (auto)" : ""}</span>
            {s.myMap && <span className="eyebrow">· {me?.name ?? "You"}: {s.myMap.replace(/^The /, "")}, day {s.myDay}</span>}
            <button className="btn" onClick={() => session.newSession("manual")} title="Only count catches from now on">New session</button>
            {s.sessionMode === "manual" && <button className="btn ghost" onClick={() => session.newSession("auto")} title="Start from your first catch after your last 45-minute break">Auto</button>}
            <a className="btn ghost" href="/guide/index.html" title="GONE Fishing field guide: every fish, bait, map and threat">Field guide</a>
            <button className="btn ghost" onClick={() => setPicking(true)} title="Track a different player">Switch player</button>
          </div>
        </header>
        <div className="stage">
          <div className="mapcol">
            <MapView key={map} map={map} catches={mapCatches} members={members} spot={spot} focusId={focus} selected={sel}
              insetLeft={feedOpen ? 420 : 0}
              stats={<GroupTotals catches={sel ? catches.filter((c) => c.pid === sel) : catches} gambles={sel ? gambles.filter((g) => g.pid === sel) : gambles} allCatches={catches} allGambles={gambles} selected={sel} members={members} start={viewRec?.start ?? s.sessionStart} now={viewRec ? viewRec.end : now} label={`${sel ? `${members[sel]?.name} this session` : viewRec ? `Session of ${sessionWhen(viewRec.start, viewRec.end)}` : "Whole group this session"}${included.length ? ` + ${included.length} past` : ""}`} />}
              overlay={<Feed catches={catches} gambles={gambles} members={members} selected={sel} onPick={pick} open={feedOpen} onToggle={toggleFeed} onExpand={() => setLogOpen(true)} onGamble={showGambling} />}
              tabs={(Object.keys(MAPS) as MapId[]).map((id) => ({ id, name: MAPS[id].name, color: MAPS[id].color, on: id === map, count: perMap.get(id) ?? 0, here: id === here, pick: () => { setPicked(id); setSpot(null); } }))} />
          </div>
          <OverlayScroll className="sidewrap" bodyClassName="side">
            {/* playing now: players first. Not playing: past sessions first; viewing one shows its players */}
            {viewRec ? <>
              <Crew s={s} catches={catches} gambles={gambles} now={now} selected={sel} onSelect={setSelected}
                past={{ members: viewRec.crew.map((c) => members[c.pid]).filter(Boolean), label: sessionWhen(viewRec.start, viewRec.end) }} />
              <Sessions s={s} current={current} now={now} />
            </> : liveNow || showPlayers ? <>
              <Crew s={s} catches={catches} gambles={gambles} now={now} selected={sel} onSelect={setSelected} />
              <Sessions s={s} current={current} now={now} />
              {!liveNow && <button className="btn ghost sidetoggle" onClick={() => setShowPlayers(false)}>Hide players</button>}
            </> : <>
              <Sessions s={s} current={current} now={now} />
              <p className="hint sidenote">No one in your crew has caught a fish in the last 45 minutes. Players and crew detection come back with the next catch. <button className="link" onClick={() => setShowPlayers(true)}>Show players now</button></p>
            </>}
          </OverlayScroll>
        </div>
      </div>

      {logOpen && createPortal(<CatchLog catches={catches} gambles={gambles} members={members} initial={sel} onPick={pick} onClose={() => setLogOpen(false)} />, document.body)}
    </>
  );
}
