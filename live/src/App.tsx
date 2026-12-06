import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MAPS, mapId, type MapId } from "./gameData";
import { session, useSession, type Catch, type Member } from "./session";
import { Crew } from "./components/Crew";
import { Feed } from "./components/Feed";
import { PlayerPicker } from "./components/PlayerPicker";
import { Sessions } from "./components/Sessions";
import { MapView } from "./components/MapView";
import { GroupTotals } from "./components/Totals";
import { CatchLog } from "./components/CatchLog";
import { SessionBar } from "./components/SessionBar";
import { setDetectedJW } from "./gambleOdds";
import { OverlayScroll } from "./components/OverlayScroll";
import { createPortal } from "react-dom";
import { sessionWhen, useNow } from "./util";
import { UpdateToast } from "./components/UpdateToast";
import { refreshRanks } from "./catchRanks";
import { avatarSrc } from "./util";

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
  // Jeremy Wade difficulty, from the catches on screen that have their details (most of them, once loaded)
  const jwDetected = useMemo(() => {
    const known = catches.filter((c) => c.jw != null);
    if (known.length < 2) return null;
    return known.filter((c) => c.jw).length > known.length / 2;
  }, [catches]);
  useEffect(() => setDetectedJW(jwDetected), [jwDetected]);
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

  // your own new catch (live): fly the map to it and open its card, once its position has come in
  const autoShown = useRef(new Set<number>());
  useEffect(() => {
    if (viewRec) return;
    const mine = current.find((c) => c.pid === s.meId && c.fresh);
    if (!mine || mine.x == null || autoShown.current.has(mine.id) || Date.now() - (mine.fresh ?? 0) > 3 * 60_000) return;
    autoShown.current.add(mine.id);
    const id = mapId(mine.map);
    if (id) setPicked(id);
    setFocus(null);
    requestAnimationFrame(() => setFocus(mine.id));
  }, [current, viewRec, s.meId]);

  // a live session: a crew catch in the last 45 minutes (the app's session break)
  const liveNow = current.some((c) => now - c.at < 45 * 60_000);
  // a session goes live while you're looking at an old one: switch to live, once per live session
  // (if you go back to the old one, it stays put)
  useEffect(() => {
    if (!liveNow) return;
    // remember every live session seen, so only one that started since is new
    const key = `gfl-autolive:${s.meId}`, mark = String(s.sessionStart);
    if (localStorage.getItem(key) === mark) return;
    localStorage.setItem(key, mark);
    refreshRanks(); // a new session: fresh leaderboard places
    if (s.viewId) void session.view(null);
  }, [liveNow, s.viewId, s.sessionStart, s.meId]);
  const [showPlayers, setShowPlayers] = useState(false);
  const me = s.members[s.meId];

  if (!s.meId) return <PlayerPicker />;

  return (
    <>
      <UpdateToast />
      {picking && <PlayerPicker onClose={() => setPicking(false)} />}
      <div className="screen">
        <div className="stage">
          <div className="mapcol">
            <MapView key={map} map={map} catches={mapCatches} members={members} spot={spot} gambles={gambles} focusId={focus} selected={sel}
              insetLeft={feedOpen ? 460 : 0} toolsLeft={feedOpen ? 460 : 150}
              stats={<GroupTotals catches={sel ? catches.filter((c) => c.pid === sel) : catches} gambles={sel ? gambles.filter((g) => g.pid === sel) : gambles} allCatches={catches} allGambles={gambles} selected={sel} members={members} start={viewRec?.start ?? s.sessionStart} now={viewRec ? viewRec.end : now} label={`${sel ? `${members[sel]?.name} this session` : viewRec ? `Session of ${sessionWhen(viewRec.start, viewRec.end)}` : "Whole group this session"}${included.length ? ` + ${included.length} past` : ""}`} />}
              overlay={<Feed catches={catches} gambles={gambles} members={members} selected={sel} onPick={pick} open={feedOpen} onToggle={toggleFeed} onExpand={() => setLogOpen(true)} onGamble={showGambling} />}
              tabs={(Object.keys(MAPS) as MapId[]).map((id) => ({ id, name: MAPS[id].name, color: MAPS[id].color, on: id === map, count: perMap.get(id) ?? 0, here: id === here, pick: () => { setPicked(id); setSpot(null); } }))} />
          </div>
          <div className="sidecol">
          {/* the only navigation: field guide + you (click to track someone else) */}
          <nav className="topnav" aria-label="App">
            <SessionBar viewRec={viewRec} catches={catches} now={now} jw={jwDetected} />
            <a className="btn ghost" href="/guide/index.html" title="GONE Fishing field guide: every fish, bait, map and threat">Field guide</a>
            <button className="mebtn" onClick={() => setPicking(true)} title={`Tracking ${me?.name ?? "you"} · click to track a different player`}>
              {me?.avatar ? <img src={avatarSrc(me.avatar)} alt="" referrerPolicy="no-referrer" /> : <span>{(me?.name ?? "?").charAt(0).toUpperCase()}</span>}
            </button>
          </nav>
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
      </div>

      {logOpen && createPortal(<CatchLog catches={catches} gambles={gambles} members={members} initial={sel} onPick={pick} onClose={() => setLogOpen(false)} />, document.body)}
    </>
  );
}
