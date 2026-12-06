import { useSyncExternalStore } from "react";
import { api, cacheReady, type ApiGamble, type ApiLogCatch, type ApiPlayer, type CatchDetail, type StreamCatch, type StreamGamble } from "./api";
import { emptyEvidence, evidence, sessionStartFrom, upgrades, verdict, type Evidence, type Pt, type Verdict } from "./detect";
import { kvGet, kvSet } from "./store";
import { getLobby, getSession, getSessions, publishLobby, type CatchRow, type Extra, type GambleRow, type SharedLobby, type SharedSession, type SharedSummary } from "./lobby";

export interface Catch {
  id: number; pid: string; fish: string; weight: number; map: string; day: number; bait: string | null; score: number | null; at: number;
  sid?: string; // set on catches shown from a past session
  x?: number; y?: number; depth?: number; mult?: number; line?: number; rod?: number; sinker?: number; fresh?: number;
  jw?: boolean; // caught on Jeremy Wade difficulty (from the catch's details)
}
/** a gamble at the trader: the fish's gold before and after */
export interface Gamble { id: number; pid: string; fish: string; before: number; after: number; at: number; sid?: string; fresh?: number }
export interface Member {
  pid: string; name: string; color: string; status: "me" | "crew" | "ignored"; auto?: boolean; shared?: boolean; // shared: added from the shared lobby
  avatar?: string; inGame?: boolean; lastActive?: string; upgrades?: { line: number; rod: number; sinker: number }; player?: ApiPlayer;
}
export interface Candidate { pid: string; name: string; ev: Evidence; verdict: Verdict; verified: boolean; lastSeen: number }
/** a finished (or saved) play session: everything needed to show or compare it later */
export interface SessionRecord {
  kind: "gone-fishing-session"; v: 1; id: string; start: number; end: number; savedAt: number; title?: string;
  shared?: boolean; // stored on the server (everyone in it can open it), not only in this browser
  maps: string[]; crew: { pid: string; name: string; avatar?: string; color: string }[]; catches: Catch[]; gambles?: Gamble[];
}
export interface Scan { running: boolean; done: number; total: number; sameSpot: number; checked: number; cached?: boolean }
export interface State {
  meId: string; sessionStart: number; sessionMode: "auto" | "manual"; autoAdd: boolean;
  catches: Catch[]; gambles: Gamble[]; members: Record<string, Member>; candidates: Record<string, Candidate>;
  status: "loading" | "live" | "reconnecting" | "error"; error?: string; restoredAt?: number; ratePerMin: number; myMap: string | null; myDay: number | null;
  scan: Scan;
  /** the shared lobby this session is part of (worker/lobby.ts) */
  lobby: { id: string; members: number; syncedAt: number } | null;
  sessions: SessionRecord[]; compareId: string | null; includeIds: string[];
  /** sessions stored on the server that you were in (null until loaded), and the ones opened so far */
  shared: SharedSummary[] | null; sharedRecs: Record<string, SessionRecord>;
  /** a past session shown instead of the live one */
  viewId: string | null;
  /** latest known line / rod / sinker levels (the crew shares them) */
  gear: { line: number; rod: number; sinker: number; at: number } | null;
}

const COLORS = ["#f59e0b", "#a855f7", "#ef4444", "#22c55e", "#3b82f6", "#ec4899", "#eab308", "#14b8a6"];
const ME_COLOR = "#3fb6a8";
const LS_KEY = "gfl-v1";
const HOUR = 3_600_000;

const fromLog = (pid: string, c: ApiLogCatch): Catch => ({
  id: c.id, pid, fish: c.fishtype, weight: +c.weight, map: c.map, day: +c.daycaught || 0, bait: c.bait, score: c.baitscore, at: Date.parse(c.created_at),
});
const fromStream = (c: StreamCatch): Catch => ({
  id: c.id, pid: String(c.profileId), fish: c.fishtype, weight: +c.weight, map: c.map, day: +c.daycaught || 0, bait: c.bait, score: c.baitscore,
  at: Date.parse(c.createdAt), line: c.linelevel, rod: c.rodlevel, sinker: c.sinkerlevel,
});
const pt = (c: Catch): Pt => ({ at: c.at, map: c.map, day: c.day, ...(c.line != null && c.rod != null && c.sinker != null ? { g: { line: c.line, rod: c.rod, sinker: c.sinker } } : {}) });
const fromApiGamble = (pid: string, g: ApiGamble): Gamble => ({ id: g.id, pid, fish: g.fish_type, before: +g.before_price, after: +g.after_price, at: Date.parse(g.created_at) });
const fromStreamGamble = (g: StreamGamble): Gamble => ({ id: g.id, pid: String(g.profileId), fish: g.fishType, before: +g.beforePrice, after: +g.afterPrice, at: Date.parse(g.createdAt) });

class SessionStore {
  state: State;
  private listeners = new Set<() => void>();
  private es: EventSource | null = null;
  private gs: EventSource | null = null; // live gamble feed
  private mine = new Map<number, Pt>();                  // my catches (last ~12 h) for detection
  private others = new Map<string, { name: string; pts: Map<number, Pt> }>(); // non-crew players seen
  private verifying = new Set<string>();
  private checked = new Set<string>(); // players whose history we already pulled
  private posTimers = new Map<string, number>();
  private rateAts = new Map<number, number>(); // catch id -> catch time, for the game-wide catches/min
  private maxId = 0;            // newest global catch id seen
  private scanGen = 0;          // cancels an older scan when a new one starts
  private scanHi = 0;           // newest catch id already covered by a history scan…
  private scanFor = 0;          // …for this session start
  private ruledOut = new Map<string, number>(); // player -> when their history showed they're not in my lobby
  private loggedFrom = new Map<string, number>(); // player -> oldest time their catch log has been fully fetched back to
  private saveT = 0;
  private started = false;
  private syncInterval = 0;
  private adopted = false;
  // shared lobby
  private lobbyExtras = new Map<number, Extra>(); // catch id -> position etc. published by any member
  private publishedExtras = new Set<number>();    // ids we've already sent
  private publishedCatches = new Set<number>();
  private publishedGambles = new Set<number>();
  private lastPublish = 0;
  private publishT = 0;
  private joining = false;                         // adding members from the lobby: don't publish each one

  constructor(prev?: SessionStore) {
    let saved = (() => { try { return JSON.parse(localStorage.getItem(LS_KEY) || "null"); } catch { return null; } })();
    // whose session? ?player=<profile id> in the URL wins, then the player picked last time; otherwise the app asks
    const fromUrl = new URLSearchParams(location.search).get("player")?.trim();
    if (fromUrl && /^\d+$/.test(fromUrl) && fromUrl !== saved?.meId) saved = { meId: fromUrl }; // someone else's link: fresh crew/settings
    const meId: string = saved?.meId ?? "";
    const members: Record<string, Member> = { [meId]: { pid: meId, name: "You", color: ME_COLOR, status: "me" } };
    for (const m of saved?.members ?? []) if (m.pid !== meId) members[m.pid] = { ...m };
    const candidates: Record<string, Candidate> = {};
    for (const c of saved?.candidates ?? []) candidates[c.pid] = { pid: c.pid, name: c.name, ev: emptyEvidence(), verdict: "no", verified: false, lastSeen: 0 };
    this.state = {
      meId, sessionStart: saved?.sessionMode === "manual" ? saved.sessionStart : 0, sessionMode: saved?.sessionMode ?? "auto",
      autoAdd: saved?.autoAdd ?? true, catches: [], gambles: [], members, candidates, status: "loading", ratePerMin: 0, myMap: null, myDay: null,
      scan: { running: false, done: 0, total: 0, sameSpot: 0, checked: 0 },
      sessions: [], compareId: null, includeIds: [], lobby: null, shared: null, sharedRecs: {}, viewId: null, gear: null,
    };
    if (prev) this.adopt(prev);
  }

  /** hot reload: take over the previous instance's data so the page keeps everything */
  private adopt(prev: SessionStore) {
    this.state = { ...prev.state, scan: { ...prev.state.scan, running: false } };
    this.mine = prev.mine; this.others = prev.others; this.checked = prev.checked; this.ruledOut = prev.ruledOut;
    this.maxId = prev.maxId; this.scanHi = prev.scanHi; this.scanFor = prev.scanFor; this.rateAts = prev.rateAts;
    this.lobbyExtras = prev.lobbyExtras; this.publishedExtras = prev.publishedExtras; this.publishedCatches = prev.publishedCatches; this.publishedGambles = prev.publishedGambles; this.lastPublish = prev.lastPublish;
    this.adopted = prev.started;
    this.resumeScan = prev.state.scan.running;
  }
  private resumeScan = false;
  /** stop the old instance's network activity (its data lives on in the new instance) */
  dispose() {
    this.es?.close(); this.es = null;
    this.gs?.close(); this.gs = null;
    clearInterval(this.syncInterval);
    clearTimeout(this.publishT);
    for (const t of this.posTimers.values()) clearTimeout(t);
    this.scanGen++;
    clearTimeout(this.saveT); this.saveT = 0;
    this.started = false; // stops its pagehide save and further scheduling
    this.saveSnapshot();
  }

  // ---- external store plumbing
  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => this.listeners.delete(fn); };
  get = () => this.state;
  // State changes apply at once (reads see them immediately) but React hears about them at most once a frame:
  // the live feeds deliver several events per second, each of which used to re-render the whole page.
  private notifyQueued = false;
  private set(patch: Partial<State>) {
    this.state = { ...this.state, ...patch };
    if (!this.notifyQueued) {
      this.notifyQueued = true;
      const flush = () => { this.notifyQueued = false; this.listeners.forEach((f) => f()); };
      if (document.hidden) setTimeout(flush, 250); else requestAnimationFrame(flush);
    }
    this.scheduleSave();
  }
  private persist() {
    const s = this.state;
    localStorage.setItem(LS_KEY, JSON.stringify({
      meId: s.meId, sessionStart: s.sessionStart, sessionMode: s.sessionMode, autoAdd: s.autoAdd,
      members: Object.values(s.members).filter((m) => m.status !== "me").map(({ pid, name, color, status, auto, shared }) => ({ pid, name, color, status, auto, shared })),
      candidates: Object.values(s.candidates).filter((c) => c.verdict !== "no").map(({ pid, name }) => ({ pid, name })),
    }));
  }
  // ---- snapshot: everything needed to redraw instantly on the next visit (IndexedDB)
  private snapKey = () => `snap:${this.state.meId}`;
  /** throttled, not debounced: the live stream changes state every second, so a debounce would never fire */
  private scheduleSave() {
    if (!this.started || this.saveT) return;
    this.saveT = window.setTimeout(() => { this.saveT = 0; this.saveSnapshot(); }, 5000);
  }
  private saveSnapshot() {
    const s = this.state, keepFrom = s.sessionStart - HOUR;
    const info: Record<string, Partial<Member>> = {};
    for (const m of Object.values(s.members)) info[m.pid] = { name: m.name, avatar: m.avatar, inGame: m.inGame, lastActive: m.lastActive, upgrades: m.upgrades };
    void kvSet(this.snapKey(), {
      v: 1, savedAt: Date.now(), sessionStart: s.sessionStart, maxId: this.maxId,
      catches: s.catches.filter((c) => c.at >= keepFrom).map(({ fresh: _f, ...c }) => c),
      gambles: s.gambles.filter((g) => g.at >= keepFrom).map(({ fresh: _f, ...g }) => g),
      gear: s.gear,
      mine: [...this.mine.entries()].filter(([, p]) => p.at > Date.now() - 12 * HOUR).map(([id, p]) => [id, p.at, p.map, p.day]),
      members: info, scan: { hi: this.scanHi, forStart: this.scanFor, total: s.scan.total, sameSpot: s.scan.sameSpot },
      ruledOut: [...this.ruledOut.entries()].filter(([, at]) => Date.now() - at < 30 * 60_000),
      loggedFrom: [...this.loggedFrom.entries()],
    });
  }
  private restoredStart = 0;
  private async restoreSnapshot() {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const snap: any = await kvGet(this.snapKey());
    if (!snap || snap.v !== 1) return;
    for (const [id, at, map, day] of snap.mine ?? []) this.mine.set(id, { at, map, day });
    this.maxId = snap.maxId ?? 0;
    this.restoredStart = snap.sessionStart ?? 0;
    this.scanHi = snap.scan?.hi ?? 0; this.scanFor = snap.scan?.forStart ?? 0;
    for (const [pid, at] of snap.ruledOut ?? []) { this.ruledOut.set(pid, at); this.checked.add(pid); }
    for (const [pid, at] of snap.loggedFrom ?? []) this.loggedFrom.set(pid, at);
    const members = { ...this.state.members };
    for (const [pid, inf] of Object.entries(snap.members ?? {})) if (members[pid]) members[pid] = { ...members[pid], ...(inf as Partial<Member>) };
    this.set({
      members, catches: (snap.catches ?? []).sort((a: Catch, b: Catch) => b.at - a.at), gambles: (snap.gambles ?? []).sort((a: Gamble, b: Gamble) => b.at - a.at), gear: snap.gear ?? null, restoredAt: snap.savedAt,
      sessionStart: this.state.sessionMode === "manual" ? this.state.sessionStart : snap.sessionStart,
      scan: { running: false, done: snap.scan?.total ?? 0, total: snap.scan?.total ?? 0, sameSpot: snap.scan?.sameSpot ?? 0, checked: this.checked.size, cached: true },
    });
    this.updateMyState();
  }

  // ---- shared lobby: join on start, publish what we know, pick up members others found
  /** fold a lobby from the server into this session: its members become crew, its start becomes ours */
  private applyLobby(l: SharedLobby | null) {
    if (!l || !l.members.some((m) => m.pid === this.state.meId)) return;
    if (this.state.lobby && this.state.lobby.id !== l.id) { // a different lobby (new session, or merged into another): send it everything
      this.publishedCatches.clear(); this.publishedExtras.clear(); this.publishedGambles.clear();
      this.schedulePublish();
    }
    for (const [id, e] of Object.entries(l.extras ?? {})) this.lobbyExtras.set(Number(id), e);
    if (l.extras) this.applyExtras();
    this.joining = true;
    for (const m of l.members) {
      if (m.pid === this.state.meId) continue;
      const cur = this.state.members[m.pid];
      if (cur?.status === "ignored") continue; // you said they're not in your game
      if (!cur) void this.addIfGearFits(m.pid, m.name, true);
      if (m.avatar && !this.state.members[m.pid]?.avatar) this.patchMember(m.pid, { avatar: m.avatar });
    }
    this.joining = false;
    // join mid-session: show the lobby's whole session, not just since your first catch
    if (this.state.sessionMode === "auto" && l.start < this.state.sessionStart) {
      this.set({ sessionStart: l.start });
      for (const pid of this.crewIds()) this.backfill(pid);
    }
    this.set({ lobby: { id: l.id, members: l.members.length, syncedAt: Date.now() } });
  }
  private applyExtras() {
    let changed = false;
    const catches = this.state.catches.map((c) => {
      const e = c.x == null || c.depth == null || c.mult == null ? this.lobbyExtras.get(c.id) : undefined;
      if (!e) return c;
      changed = true;
      return { ...c, x: c.x ?? e[0], y: c.y ?? e[1], depth: c.depth ?? e[2] ?? undefined, mult: c.mult ?? e[3] ?? undefined };
    });
    if (changed) this.set({ catches });
  }
  /** tell the server who's playing (at most once a minute, or right away when the crew changes) */
  private schedulePublish(now = false) {
    if (!this.started || this.joining) return;
    clearTimeout(this.publishT);
    const wait = now ? 0 : Math.max(0, this.lastPublish + 60_000 - Date.now());
    this.publishT = window.setTimeout(() => void this.publish(), wait);
  }
  /** a crew, or anyone with a catch this session: the session is stored on the server (and shared with the crew) */
  private canPublish() {
    const s = this.state;
    // only while the session is live (a crew catch in the last 45 min): the server ignores anything else anyway
    const now = Date.now();
    return !!s.meId && s.catches.some((c) => !c.sid && c.at >= s.sessionStart && now - c.at < 45 * 60_000);
  }
  private async publish() {
    const s = this.state;
    const crew = Object.values(s.members).filter((m) => m.status !== "ignored");
    if (!this.canPublish()) return;
    this.lastPublish = Date.now();
    const crewIds = new Set(crew.map((m) => m.pid));
    const extras: Record<string, Extra> = {};
    const catches: Record<string, CatchRow> = {};
    let n = 0, k = 0;
    for (const c of s.catches) {
      if (c.at < s.sessionStart || c.sid || !crewIds.has(c.pid)) continue;
      if (k < 500 && !this.publishedCatches.has(c.id)) { catches[c.id] = [c.pid, c.fish, c.weight, c.at, c.map, c.day, c.bait, c.score]; k++; }
      if (n < 500 && c.x != null && c.y != null && !this.publishedExtras.has(c.id)) { extras[c.id] = [c.x, c.y, c.depth ?? null, c.mult ?? null]; n++; }
    }
    const gambles: Record<string, GambleRow> = {};
    let gk = 0;
    for (const g of s.gambles) {
      if (gk >= 500 || g.at < s.sessionStart || g.sid || !crewIds.has(g.pid) || this.publishedGambles.has(g.id)) continue;
      gambles[g.id] = [g.pid, g.fish, g.before, g.after, g.at];
      gk++;
    }
    const l = await publishLobby({
      player: s.meId, start: s.sessionStart, map: s.myMap, day: s.myDay,
      members: crew.map((m) => ({ pid: m.pid, name: m.name, ...(m.avatar ? { avatar: m.avatar } : {}) })),
      removed: Object.values(s.members).filter((m) => m.status === "ignored").map((m) => m.pid),
      extras, catches, gambles,
    });
    if (!l) return;
    const fresh = !s.lobby;
    this.applyLobby(l);
    Object.keys(extras).forEach((id) => this.publishedExtras.add(Number(id)));
    Object.keys(catches).forEach((id) => this.publishedCatches.add(Number(id)));
    Object.keys(gambles).forEach((id) => this.publishedGambles.add(Number(id)));
    if (n >= 500 || k >= 500 || gk >= 500) this.schedulePublish(); // more to send
    if (fresh) void this.loadShared();
  }
  /** periodic: publish this session, or (nothing to publish yet) check whether someone put us in a lobby */
  private async syncLobby() {
    if (this.canPublish()) await this.publish();
    else this.applyLobby(await getLobby(this.state.meId, true));
    if (Date.now() - this.sharedAt > 10 * 60_000) void this.loadShared();
  }

  // ---- stored sessions (server): list, open, view
  private sharedAt = 0;
  async loadShared() {
    if (!this.state.meId) return;
    this.sharedAt = Date.now();
    const list = await getSessions(this.state.meId);
    if (list) this.set({ shared: list });
  }
  /** fetch a stored session's catches (once) and turn it into a SessionRecord like a local one */
  async openShared(id: string): Promise<SessionRecord | null> {
    const have = this.state.sharedRecs[id];
    if (have) return have;
    const r = await getSession(id);
    if (!r) return null;
    const rec = this.fromShared(r);
    this.set({ sharedRecs: { ...this.state.sharedRecs, [id]: rec } });
    return rec;
  }
  private fromShared(r: SharedSession): SessionRecord {
    const catches: Catch[] = Object.entries(r.catches).map(([id, [pid, fish, weight, at, map, day, bait, score]]) => {
      const e = r.extras[id];
      return {
        id: Number(id), pid, fish, weight, at, map, day, bait, score, sid: r.id,
        ...(e ? { x: e[0], y: e[1], depth: e[2] ?? undefined, mult: e[3] ?? undefined } : {}),
      };
    }).sort((a, b) => b.at - a.at);
    const gambles: Gamble[] = Object.entries(r.gambles ?? {}).map(([id, [pid, fish, before, after, at]]) => ({ id: Number(id), pid, fish, before, after, at, sid: r.id })).sort((a, b) => b.at - a.at);
    const used = new Set<string>();
    const crew = r.members.filter((m) => m.n > 0 || (m.g ?? 0) > 0).map((m, i) => {
      const color = m.pid === this.state.meId ? ME_COLOR : this.state.members[m.pid]?.color ?? COLORS.find((c) => !used.has(c)) ?? COLORS[i % COLORS.length];
      used.add(color);
      return { pid: m.pid, name: m.pid === this.state.meId ? this.state.members[m.pid]?.name ?? m.name : m.name, avatar: m.avatar, color };
    });
    return { kind: "gone-fishing-session", v: 1, id: r.id, start: r.start, end: r.end, savedAt: Date.now(), shared: true, maps: r.maps, crew, catches, gambles };
  }
  /** show a past session (local or stored) in place of the live one; null goes back to live */
  async view(id: string | null) {
    if (id && !this.state.sessions.some((r) => r.id === id) && !(await this.openShared(id))) return;
    this.set({ viewId: id });
    // remembered, so a refresh shows the same session
    if (id) localStorage.setItem(this.viewKey(), id); else localStorage.removeItem(this.viewKey());
  }
  private viewKey = () => `gfl-view:${this.state.meId}`;

  private crewIds = () => Object.values(this.state.members).filter((m) => m.status !== "ignored").map((m) => m.pid);
  private isCrew = (pid: string) => { const m = this.state.members[pid]; return !!m && m.status !== "ignored"; };

  // ---- lifecycle
  start() {
    if (this.started || !this.state.meId) return; // no player chosen yet: the picker is showing
    this.started = true;
    addEventListener("pagehide", () => { if (this.started) this.saveSnapshot(); }); // a store replaced by hot reload stays quiet
    if (this.adopted) { // hot reload: data is already here, just reconnect
      this.connect();
      this.syncInterval = window.setInterval(() => this.sync(), 90_000);
      if (this.resumeScan) this.scanHistory();
      if (!this.state.shared) void this.loadShared();
      this.schedulePublish();
      return;
    }
    this.load().catch((e) => this.set({ status: "error", error: String(e?.message ?? e) }));
  }
  private async load() {
    const { meId } = this.state;
    await Promise.all([this.restoreSnapshot(), cacheReady, this.loadSessions()]); // draw from the last visit straight away
    // reopen the session that was on screen before the refresh (straight away, before the slower catch-up)
    const viewing = localStorage.getItem(this.viewKey());
    if (viewing) void this.view(viewing).then(() => { if (!this.state.viewId) localStorage.removeItem(this.viewKey()); });
    const [me, myLog] = await Promise.all([api.player(meId), api.catchesSince(meId, Date.now() - 12 * HOUR, 12, (id) => this.mine.has(id))]);
    myLog.forEach((c) => this.mine.set(c.id, pt(fromLog(meId, c))));
    this.patchMember(meId, { name: me.player.playername, player: me.player, avatar: me.player.avatar, inGame: me.player.steamProfile?.isPlayingTarget, lastActive: me.player.lastactive });
    if (this.state.sessionMode === "auto") {
      const times = [...this.mine.values()].map((p) => p.at);
      const start = sessionStartFrom(times);
      const latest = times.length ? Math.max(...times) : 0;
      const live = start !== null && Date.now() - latest < 45 * 60_000;
      this.set({ sessionStart: live ? start! - 60_000 : Date.now() });
    }
    // the session from the last visit is over (a new one started): keep it in the session history
    if (this.restoredStart && this.state.sessionStart - this.restoredStart > 30 * 60_000) {
      await this.archive(this.restoredStart, this.state.sessionStart);
    }
    this.updateMyState();
    // shared lobby: anyone in your game who already uses the app knows your crew and session
    this.applyLobby(await getLobby(meId));
    // session catches for me + saved crew
    await Promise.all(this.crewIds().map((pid) => this.backfill(pid)));
    this.applyRecent(meId, me.recentCatches);
    for (const pid of this.crewIds()) void this.backfillGambles(pid);
    // seed detection from the last minute of global catches, then go live
    try { (await api.recentGlobal()).catches.forEach((c) => this.onCatch(c, false)); } catch { /* optional */ }
    for (const pid of Object.keys(this.state.candidates)) this.verify(pid);
    this.connect();
    this.syncInterval = window.setInterval(() => this.sync(), 90_000);
    this.fillDetails();
    this.scanHistory();
    this.persist();
    this.schedulePublish(true);
    void this.loadShared();
    void this.lookupGear().then(() => this.recheckCrewGear());

  }
  // ---- gear check: everyone in one game fishes with the same line/rod/sinker upgrades
  /** this gear can't be from my game: upgrades only go up, so a crewmate's gear sits between mine on my catch
   *  just before theirs and on my catch just after (this session) */
  private gearOff(g: { line: number; rod: number; sinker: number } | null | undefined, at: number): boolean {
    if (!g || g.line == null || g.rod == null || g.sinker == null) return false;
    if (at < this.state.sessionStart) return false; // from before this session: says nothing about this game
    type G = { line: number; rod: number; sinker: number; at: number };
    const start = this.state.sessionStart;
    const pts: G[] = [];
    if (this.state.gear && this.state.gear.at >= start) pts.push(this.state.gear);
    for (const c of this.state.catches) {
      if (c.pid === this.state.meId && !c.sid && c.at >= start && c.line != null && c.rod != null && c.sinker != null) pts.push({ line: c.line, rod: c.rod, sinker: c.sinker, at: c.at });
    }
    let before: G | null = null, after: G | null = null;
    for (const p of pts) {
      if (p.at <= at) { if (!before || p.at > before.at) before = p; }
      else if (!after || p.at < after.at) after = p;
    }
    const below = (a: Omit<G, "at">, b: Omit<G, "at">) => a.line < b.line || a.rod < b.rod || a.sinker < b.sinker;
    return (!!before && below(g, before)) || (!!after && below(after, g));
  }
  /** does any of their catches this session carry gear that can't be from my game? Looks at the catches already
   *  known with gear, plus up to 8 more looked up across the session */
  private async gearClash(pid: string): Promise<boolean> {
    const start = this.state.sessionStart;
    const known = new Map<number, Pt>();
    for (const [id, p] of this.others.get(pid)?.pts ?? []) if (p.at >= start) known.set(id, p);
    for (const c of this.state.catches) if (c.pid === pid && !c.sid && c.at >= start) known.set(c.id, pt(c));
    const geared = () => [...known.values()].filter((p) => p.g);
    if (geared().some((p) => this.gearOff(p.g, p.at))) return true;
    let log = [...known.keys()];
    if (log.length < 8) log = [...new Set([...log, ...(await api.catchesSince(pid, start, 2).catch(() => [])).map((c) => c.id)])];
    const todo = log.filter((id) => !known.get(id)?.g).sort((a, b) => b - a);
    const pick = todo.length <= 8 ? todo : Array.from({ length: 8 }, (_, i) => todo[Math.round((i * (todo.length - 1)) / 7)]);
    await Promise.all(pick.map(async (id) => {
      const d = await api.catchDetail(id).catch(() => null);
      if (d && d.line != null && d.at >= start) known.set(id, { at: d.at, map: d.map, day: d.day, g: { line: d.line, rod: d.rod, sinker: d.sinker } });
    }));
    return geared().some((p) => this.gearOff(p.g, p.at));
  }
  private gearChecking = new Set<string>();
  private gearRejected = new Map<string, number>();
  /** auto-add only someone whose gear matches mine (when it can be told); a lobby member who doesn't is removed */
  private async addIfGearFits(pid: string, name: string, shared: boolean) {
    if (this.gearChecking.has(pid)) return;
    const rej = this.gearRejected.get(pid);
    if (!shared && rej && Date.now() - rej < 30 * 60_000) return;
    this.gearChecking.add(pid);
    try {
      if (await this.gearClash(pid).catch(() => false)) {
        this.gearRejected.set(pid, Date.now());
        if (shared) this.ignore(pid);
        return;
      }
      if (this.state.members[pid]?.status === "ignored") return;
      this.addCrew(pid, name, true, shared);
    } finally { this.gearChecking.delete(pid); }
  }
  /** my new catch gives an "after" reading: auto-added crew whose catches since don't fit my gear are out */
  private recheckSince(at: number) {
    for (const m of Object.values(this.state.members)) {
      if (m.status !== "crew" || !m.auto) continue;
      const off = this.state.catches.some((x) => x.pid === m.pid && !x.sid && x.at <= at && at - x.at < 30 * 60_000
        && x.line != null && x.rod != null && x.sinker != null && this.gearOff({ line: x.line, rod: x.rod, sinker: x.sinker }, x.at));
      if (off) this.ignore(m.pid);
    }
  }
  /** on load: drop auto-added crew whose gear isn't mine */
  private async recheckCrewGear() {
    for (const m of Object.values(this.state.members)) {
      if (m.status !== "crew" || !m.auto) continue;
      if (await this.gearClash(m.pid).catch(() => false)) this.ignore(m.pid);
    }
  }
  /** no catch this session carried gear levels: read them from my newest catch */
  private async lookupGear() {
    if (this.state.gear) return;
    let newest = 0;
    for (const id of this.mine.keys()) if (id > newest) newest = id;
    if (!newest) return;
    const d = await api.catchDetail(newest, true);
    if (d) this.noteGear(this.state.meId, d.line, d.rod, d.sinker, d.at);
    const mp = d ? this.mine.get(d.id) : undefined;
    if (d && mp && !mp.g) this.mine.set(d.id, { ...mp, g: { line: d.line, rod: d.rod, sinker: d.sinker } });
  }
  private connect() {
    this.es?.close();
    const es = api.stream();
    this.es = es;
    let hadError = false;
    es.addEventListener("catch", (ev) => {
      try { const d = JSON.parse((ev as MessageEvent).data); if (d.catch) this.onCatch(d.catch, true); } catch { /* ignore bad frame */ }
    });
    es.onopen = () => { this.set({ status: "live", error: undefined }); if (hadError) { hadError = false; this.sync(); } };
    es.onerror = () => { hadError = true; this.set({ status: "reconnecting" }); };
    // gambles at the trader: their own live feed
    this.gs?.close();
    const gs = api.gambleStream();
    this.gs = gs;
    gs.addEventListener("gamble", (ev) => {
      try { const d = JSON.parse((ev as MessageEvent).data); if (d.gamble) this.onGamble(fromStreamGamble(d.gamble), true); } catch { /* ignore bad frame */ }
    });
  }
  private onGamble(g: Gamble, live: boolean) {
    if (!this.isCrew(g.pid) || !(g.at >= this.state.sessionStart)) return;
    if (live) g.fresh = Date.now();
    this.addGambles([g]);
  }
  private addGambles(list: Gamble[]) {
    const have = new Set(this.state.gambles.map((g) => g.id));
    const add = list.filter((g) => !have.has(g.id));
    if (!add.length) return;
    this.set({ gambles: [...this.state.gambles, ...add].sort((a, b) => b.at - a.at) });
    this.schedulePublish();
  }
  /** a player's gambles this session (their history; the live feed covers new ones) */
  private async backfillGambles(pid: string) {
    try {
      const list = await api.gambles(pid);
      this.addGambles(list.map((g) => fromApiGamble(pid, g)).filter((g) => g.at >= this.state.sessionStart));
    } catch { /* best-effort */ }
  }
  /** periodic catch-up: anything the stream missed, plus fresh positions and in-game status */
  private async sync() {
    void this.syncLobby();
    for (const pid of this.crewIds()) {
      try {
        const page = await api.catchesPage(pid, 1);
        this.addCatches(page.catches.map((c) => fromLog(pid, c)).filter((c) => c.at >= this.state.sessionStart));
        if (pid === this.state.meId) page.catches.forEach((c) => this.mine.set(c.id, pt(fromLog(pid, c))));
      } catch { /* try again next round */ }
      this.queuePositions(pid, 0);
      void this.backfillGambles(pid);
    }
    this.updateMyState();
  }

  // ---- catches
  /**
   * Game-wide catches per minute from the catches' own timestamps (not arrival time), so it is right from the
   * first second: the ~40 recent catches loaded at start already cover most of a minute. With less than a
   * minute of history, scale up from the span we have.
   */
  private trackRate(id: number, at: number) {
    if (!(at > 0)) return;
    this.rateAts.set(id, at);
    let newest = 0;
    for (const t of this.rateAts.values()) if (t > newest) newest = t;
    for (const [k, t] of this.rateAts) if (newest - t > 90_000) this.rateAts.delete(k);
    const times = [...this.rateAts.values()].filter((t) => newest - t <= 60_000);
    const span = newest - Math.min(...times);
    const rate = span >= 55_000 ? times.length : span >= 15_000 ? Math.round(((times.length - 1) * 60_000) / span) : this.state.ratePerMin;
    if (rate !== this.state.ratePerMin) this.set({ ratePerMin: rate });
  }
  /** remember the newest line/rod/sinker levels seen on a crew catch */
  private noteGear(pid: string, line: number | null | undefined, rod: number | null | undefined, sinker: number | null | undefined, at: number) {
    if (pid !== this.state.meId) return; // mine only: a wrongly added stranger mustn't set it
    if (line == null || rod == null || sinker == null) return;
    const g = this.state.gear;
    if (g && g.at >= at) return;
    if (g && g.line === line && g.rod === rod && g.sinker === sinker) { g.at = at; return; }
    this.set({ gear: { line, rod, sinker, at } });
  }
  private onCatch(raw: StreamCatch, live: boolean) {
    const now = Date.now();
    const c = fromStream(raw);
    if (c.id > this.maxId) this.maxId = c.id;
    if (c.pid === this.state.meId) {
      // back after a 45-minute break with the page still open: that's a new session (the old one is kept)
      const last = this.state.catches.reduce((a, x) => (!x.sid && x.at > a ? x.at : a), 0);
      const isNew = !this.mine.has(c.id);
      this.mine.set(c.id, pt(c));
      if (live && isNew && this.state.sessionMode === "auto" && last && c.at - last > 45 * 60_000) {
        this.trackRate(c.id, c.at);
        void this.newSession("auto");
        return;
      }
      this.updateMyState();
      this.rescoreAll();
    }
    if (this.isCrew(c.pid)) {
      if (c.at >= this.state.sessionStart) {
        if (live) c.fresh = now;
        // auto-added, but fishing with other gear than mine: not in my game after all
        if (c.pid !== this.state.meId && this.state.members[c.pid]?.auto && this.gearOff({ line: raw.linelevel, rod: raw.rodlevel, sinker: raw.sinkerlevel }, c.at)) {
          this.ignore(c.pid);
          return;
        }
        this.addCatches([c]);
        this.noteGear(c.pid, raw.linelevel, raw.rodlevel, raw.sinkerlevel, c.at);
        if (c.pid === this.state.meId && c.line != null) this.recheckSince(c.at);
        this.patchMember(c.pid, { upgrades: { line: raw.linelevel, rod: raw.rodlevel, sinker: raw.sinkerlevel }, lastActive: raw.createdAt, ...(c.pid !== this.state.meId ? { name: raw.playername } : {}) });
        this.queuePositions(c.pid);
        this.fillDetails([c.id]);
      }
    } else if (this.state.members[c.pid]?.status !== "ignored") {
      this.track(c.pid, raw.playername, c);
    }
    this.trackRate(c.id, c.at);
  }
  private addCatches(list: Catch[]) {
    if (!list.length) return;
    const byId = new Map(this.state.catches.map((c) => [c.id, c]));
    let changed = false;
    for (const c of list) {
      const old = byId.get(c.id);
      if (!old) { byId.set(c.id, c); changed = true; }
      else if (c.line != null && old.line == null) { byId.set(c.id, { ...old, line: c.line, rod: c.rod, sinker: c.sinker }); changed = true; }
    }
    if (changed) { this.set({ catches: [...byId.values()].sort((a, b) => b.at - a.at) }); if (this.lobbyExtras.size) this.applyExtras(); }
  }
  private async backfill(pid: string, full = false) {
    try {
      const since = this.state.sessionStart;
      // stopping at the first stored catch is only safe if an earlier fetch already reached back to the session start
      const covered = !full && (this.loggedFrom.get(pid) ?? Infinity) <= since;
      const have = new Set(this.state.catches.filter((c) => c.pid === pid).map((c) => c.id));
      const log = await api.catchesSince(pid, since, 40, covered ? (id) => have.has(id) : undefined);
      if (!covered) this.loggedFrom.set(pid, since);
      const list = log.map((c) => fromLog(pid, c)).filter((c) => c.at >= this.state.sessionStart);
      this.addCatches(list);
      this.queuePositions(pid, 0);
      this.fillDetails(list.map((c) => c.id));
    } catch (e) { console.warn("backfill failed", pid, e); }
  }
  private queuePositions(pid: string, delay = 3000) {
    clearTimeout(this.posTimers.get(pid));
    this.posTimers.set(pid, window.setTimeout(async () => {
      try {
        const r = await api.player(pid);
        this.applyRecent(pid, r.recentCatches);
        this.patchMember(pid, { player: r.player, avatar: r.player.avatar, inGame: r.player.steamProfile?.isPlayingTarget, lastActive: r.player.lastactive, name: pid === this.state.meId ? r.player.playername : r.player.playername || this.state.members[pid]?.name });
      } catch { /* positions are best-effort */ }
    }, delay));
  }
  private applyRecent(pid: string, recent: { id: number; x: number; y: number; fishtype: string; weight: number; map: string; bait: string | null; created_at: string }[]) {
    const pos = new Map(recent.filter((r) => r.x != null).map((r) => [r.id, r]));
    let changed = false;
    const catches = this.state.catches.map((c) => {
      const r = c.pid === pid && c.x == null ? pos.get(c.id) : undefined;
      if (!r) return c;
      changed = true;
      return { ...c, x: r.x, y: r.y };
    });
    if (changed) this.set({ catches });
  }
  private updateMyState() {
    let last: Pt | null = null;
    for (const p of this.mine.values()) if (!last || p.at > last.at) last = p;
    this.set({ myMap: last?.map ?? null, myDay: last?.day ?? null });
  }

  /** positions + depth for session catches (one cached lookup per catch; only the last 10 per player come for free) */
  private async fillDetails(ids?: number[]) {
    const known = (id: number) => { const e = this.lobbyExtras.get(id); return !!e && e[2] != null && e[3] != null; };
    const want = (ids ?? this.state.catches.filter((c) => c.x == null || c.depth == null || c.mult == null).map((c) => c.id)).filter((id) => !known(id));
    await Promise.all(want.map(async (id) => {
      const d = await api.catchDetail(id, true); // crew catches jump the queue ahead of the history scan
      if (d) this.patchCatch(d);
    }));
  }
  private patchCatch(d: CatchDetail) {
    // my gear on each catch: crew detection lines candidates' gear up against it
    const mp = d.pid === this.state.meId ? this.mine.get(d.id) : undefined;
    if (mp && !mp.g && d.line != null) { this.mine.set(d.id, { ...mp, g: { line: d.line, rod: d.rod, sinker: d.sinker } }); this.rescoreAll(); }
    const i = this.state.catches.findIndex((c) => c.id === d.id);
    if (i < 0) return;
    const c = this.state.catches[i];
    if (c.x != null && c.depth != null && c.mult != null && c.jw != null) return;
    const catches = this.state.catches.slice();
    catches[i] = { ...c, x: d.x ?? c.x, y: d.y ?? c.y, depth: d.depth ?? undefined, mult: d.mult, line: c.line ?? d.line, rod: c.rod ?? d.rod, sinker: c.sinker ?? d.sinker, jw: d.bonus.jw };
    this.noteGear(d.pid, d.line, d.rod, d.sinker, d.at);
    this.set({ catches });
    this.schedulePublish();
  }

  /**
   * Look back through everyone's catches during this session for players on my map + day.
   * Catch ids are one global sequence, so the ids between my first and latest catch are "everything caught
   * in the game meanwhile". Sample them (every Nth id, plus a tight window around each of my catches);
   * anyone who matches my map + day gets their own history checked (verify), which settles crew vs stranger.
   */
  async scanHistory(force = false) {
    const gen = ++this.scanGen;
    const myIds = this.state.catches.filter((c) => c.pid === this.state.meId && c.at >= this.state.sessionStart).map((c) => c.id);
    if (!myIds.length) { this.set({ scan: { running: false, done: 0, total: 0, sameSpot: 0, checked: 0 } }); return; }
    const resume = !force && this.scanFor === this.state.sessionStart && this.scanHi > 0;
    const prev = resume ? this.state.scan : { total: 0, sameSpot: 0 };
    const lo = resume ? Math.max(Math.min(...myIds), this.scanHi + 1) : Math.min(...myIds), hi = Math.max(this.maxId, ...myIds);
    if (resume && lo > hi) { this.set({ scan: { ...this.state.scan, running: false } }); return; }
    const ids = new Set<number>();
    // stable sample grid: power-of-two stride, aligned to multiples of it, so repeat visits pick the same
    // (already cached) ids; when the session grows and the stride doubles, half the samples are still cached
    const stride = 2 ** Math.max(0, Math.ceil(Math.log2(Math.max(1, (hi - lo) / 320))));
    for (let id = Math.ceil(lo / stride) * stride; id <= hi; id += stride) ids.add(id);
    for (const m of myIds) if (m >= lo - 4) for (let k = -4; k <= 4; k++) ids.add(m + k);
    const todo = [...ids].filter((id) => !myIds.includes(id)).sort((a, b) => b - a); // newest first
    const seen = new Set<string>();
    let done = 0, sameSpot = 0;
    const report = (running: boolean) => this.set({ scan: { running, done: prev.total + done, total: prev.total + todo.length, sameSpot: prev.sameSpot + sameSpot, checked: this.checked.size } });
    report(true);
    await Promise.all(todo.map(async (id) => {
      const d = await api.catchDetail(id);
      if (gen !== this.scanGen) return;
      done++;
      if (d && d.pid !== this.state.meId) {
        if (this.isCrew(d.pid)) this.patchCatch(d);
        else if (this.state.members[d.pid]?.status !== "ignored") {
          const c: Catch = { id: d.id, pid: d.pid, fish: d.fish, weight: d.weight, map: d.map, day: d.day, bait: d.bait, score: d.score, at: d.at, line: d.line, rod: d.rod, sinker: d.sinker };
          if (d.map === this.state.myMap || [...this.mine.values()].some((p) => p.map === d.map && p.day === d.day)) {
            if (!seen.has(d.pid)) { seen.add(d.pid); sameSpot++; }
          }
          this.track(d.pid, d.name, c);
        }
      }
      if (done % 10 === 0 || done === todo.length) report(done < todo.length);
    }));
    if (gen === this.scanGen) { this.scanHi = hi; this.scanFor = this.state.sessionStart; report(false); this.saveSnapshot(); }
  }

  // ---- crew detection
  private track(pid: string, name: string, c: Catch) {
    let o = this.others.get(pid);
    if (!o) this.others.set(pid, (o = { name, pts: new Map() }));
    o.pts.set(c.id, pt(c));
    // forget players we haven't seen for an hour (keeps memory flat; ~50 catches/min game-wide)
    if (this.others.size > 1500) {
      const cutoff = this.state.sessionStart - HOUR;
      for (const [k, v] of this.others) if (Math.max(...[...v.pts.values()].map((p) => p.at)) < cutoff) this.others.delete(k);
    }
    this.rescore(pid);
  }
  private rescoreAll() { for (const pid of this.others.keys()) this.rescore(pid); }
  private rescore(pid: string) {
    const o = this.others.get(pid);
    if (!o || this.isCrew(pid)) return;
    const ev = evidence([...this.mine.values()], [...o.pts.values()], this.state.sessionStart - 30 * 60_000);
    const v = verdict(ev);
    const prev = this.state.candidates[pid];
    if (v === "no" && !prev) {
      // one catch on my map + day is enough to look at their history: crewmates show lockstep days at once
      if (ev.matches >= 1) this.verify(pid);
      return;
    }
    const cand: Candidate = { pid, name: o.name, ev, verdict: v, verified: prev?.verified || (this.checked.has(pid) && !this.verifying.has(pid)), lastSeen: Math.max(...[...o.pts.values()].map((p) => p.at)) };
    this.set({ candidates: { ...this.state.candidates, [pid]: cand } });
    if (v !== "no" && !cand.verified) this.verify(pid);
    if (v === "likely" && this.state.autoAdd && this.state.members[pid]?.status !== "ignored") void this.addIfGearFits(pid, o.name, false);
  }
  /** pull a candidate's own catch history and re-score with it: one lookup settles most cases */
  private async verify(pid: string) {
    if (this.verifying.has(pid) || this.checked.has(pid) || this.isCrew(pid)) return;
    const out = this.ruledOut.get(pid);
    if (out && Date.now() - out < 30 * 60_000) return; // checked recently (maybe on a previous visit)
    this.verifying.add(pid);
    this.checked.add(pid);
    try {
      const log = await api.catchesSince(pid, this.state.sessionStart - 30 * 60_000, 4);
      let o = this.others.get(pid);
      if (!o) this.others.set(pid, (o = { name: this.state.candidates[pid]?.name ?? `Player ${pid}`, pts: new Map() }));
      log.forEach((c) => { if (!o!.pts.get(c.id)?.g) o!.pts.set(c.id, pt(fromLog(pid, c))); });
      await this.gearAround(pid, log).catch(() => {});
      const prev = this.state.candidates[pid];
      if (prev) this.set({ candidates: { ...this.state.candidates, [pid]: { ...prev, verified: true } } });
      this.verifying.delete(pid);
      this.rescore(pid);
      if (!this.isCrew(pid) && (this.state.candidates[pid]?.verdict ?? "no") === "no") this.ruledOut.set(pid, Date.now());
      this.persist();
    } catch { /* leave unverified */ } finally { this.verifying.delete(pid); }
  }

  /** a candidate's gear on their catches either side of each of my upgrades, plus their newest: a few lookups
   *  that tell whether they upgraded with me (or can't be in my game) */
  private async gearAround(pid: string, log: ApiLogCatch[]) {
    const o = this.others.get(pid);
    if (!o || !log.length) return;
    const since = this.state.sessionStart - 30 * 60_000;
    const theirs = log.map((c) => ({ id: c.id, at: Date.parse(c.created_at) })).filter((c) => c.at >= since).sort((a, b) => a.at - b.at);
    if (!theirs.length) return;
    const want = new Set<number>([theirs[theirs.length - 1].id]);
    for (const u of upgrades([...this.mine.values()].filter((p) => p.at >= since))) {
      const pre = [...theirs].reverse().find((c) => c.at < u.to.at), post = theirs.find((c) => c.at > u.from.at);
      if (pre) want.add(pre.id);
      if (post) want.add(post.id);
    }
    const ids = [...want].filter((id) => !o.pts.get(id)?.g).slice(0, 8);
    await Promise.all(ids.map(async (id) => {
      const d = await api.catchDetail(id).catch(() => null);
      const p = o.pts.get(id);
      if (d && p && d.line != null) o.pts.set(id, { ...p, g: { line: d.line, rod: d.rod, sinker: d.sinker } });
    }));
  }

  // ---- members
  private patchMember(pid: string, patch: Partial<Member>) {
    const m = this.state.members[pid];
    if (!m) return;
    this.set({ members: { ...this.state.members, [pid]: { ...m, ...patch } } });
  }
  addCrew(pid: string, name: string, auto = false, shared = false) {
    pid = String(pid);
    const existing = this.state.members[pid];
    if (existing?.status === "crew" || existing?.status === "me") return;
    const used = new Set(Object.values(this.state.members).map((m) => m.color));
    const color = existing?.color ?? COLORS.find((c) => !used.has(c)) ?? COLORS[Object.keys(this.state.members).length % COLORS.length];
    const { [pid]: _gone, ...candidates } = this.state.candidates;
    void _gone;
    this.set({ members: { ...this.state.members, [pid]: { pid, name, color, status: "crew", auto, ...(shared ? { shared } : {}) } }, candidates });
    this.others.delete(pid);
    this.persist();
    this.backfill(pid);
    void this.backfillGambles(pid);
    this.schedulePublish(true);
  }
  ignore(pid: string) {
    const m = this.state.members[pid];
    const name = m?.name ?? this.state.candidates[pid]?.name ?? pid;
    const { [pid]: _gone, ...candidates } = this.state.candidates;
    void _gone;
    this.set({
      members: { ...this.state.members, [pid]: { pid, name, color: m?.color ?? "#888", status: "ignored" } },
      candidates, catches: this.state.catches.filter((c) => c.pid !== pid), gambles: this.state.gambles.filter((g) => g.pid !== pid),
    });
    this.persist();
    this.schedulePublish(true); // tell the shared lobby too
  }
  unignore(pid: string) {
    const { [pid]: _gone, ...members } = this.state.members;
    void _gone;
    this.set({ members });
    this.persist();
  }
  /** re-fetch every crew member's whole log for this session (in case anything was missed) */
  async resync() {
    this.set({ status: this.state.status });
    await Promise.all(this.crewIds().map((pid) => this.backfill(pid, true)));
    this.fillDetails();
  }
  setAutoAdd(on: boolean) { this.set({ autoAdd: on }); this.persist(); }
  // ---- session history (IndexedDB, per player)
  private sessionsKey = () => `sessions:${this.state.meId}`;
  private async loadSessions() {
    const list = ((await kvGet<SessionRecord[]>(this.sessionsKey())) ?? []).sort((a, b) => b.start - a.start);
    this.set({ sessions: list });
  }
  private async storeSessions(list: SessionRecord[]) {
    list.sort((a, b) => b.start - a.start);
    this.set({ sessions: list });
    await kvSet(this.sessionsKey(), list);
  }
  /** save the session that ran from `start` (to before `until`) into the history; replaces an earlier save of it */
  async archive(start = this.state.sessionStart, until = Infinity, title?: string) {
    const crew = Object.values(this.state.members).filter((m) => m.status !== "ignored");
    const ids = new Set(crew.map((m) => m.pid));
    const catches = this.state.catches.filter((c) => ids.has(c.pid) && c.at >= start && c.at < until && !c.sid).map(({ fresh: _f, ...c }) => c);
    const gambles = this.state.gambles.filter((g) => ids.has(g.pid) && g.at >= start && g.at < until && !g.sid).map(({ fresh: _f, ...g }) => g);
    if (!catches.length) return null;
    const rec: SessionRecord = {
      kind: "gone-fishing-session", v: 1, id: String(start), start, end: Math.max(...catches.map((c) => c.at)), savedAt: Date.now(),
      title: title ?? this.state.sessions.find((r) => r.id === String(start))?.title,
      maps: [...new Set(catches.map((c) => c.map))],
      crew: crew.filter((m) => catches.some((c) => c.pid === m.pid)).map((m) => ({ pid: m.pid, name: m.name, avatar: m.avatar, color: m.color })),
      catches, gambles,
    };
    await this.storeSessions([...this.state.sessions.filter((r) => r.id !== rec.id), rec]);
    return rec;
  }
  async importSession(rec: SessionRecord) {
    if (rec?.kind !== "gone-fishing-session" || !Array.isArray(rec.catches)) throw new Error("Not a GONE Fishing session file");
    await this.storeSessions([...this.state.sessions.filter((r) => r.id !== rec.id), rec]);
  }
  async deleteSession(id: string) {
    this.set({ compareId: this.state.compareId === id ? null : this.state.compareId, includeIds: this.state.includeIds.filter((x) => x !== id) });
    await this.storeSessions(this.state.sessions.filter((r) => r.id !== id));
  }
  async renameSession(id: string, title: string) {
    await this.storeSessions(this.state.sessions.map((r) => (r.id === id ? { ...r, title: title || undefined } : r)));
  }
  async setCompare(id: string | null) {
    if (id && !this.state.sessions.some((r) => r.id === id) && !(await this.openShared(id))) return;
    this.set({ compareId: id });
  }
  async toggleInclude(id: string) {
    const on = this.state.includeIds.includes(id);
    if (!on && !this.state.sessions.some((r) => r.id === id) && !(await this.openShared(id))) return;
    this.set({ includeIds: on ? this.state.includeIds.filter((x) => x !== id) : [...this.state.includeIds, id] });
  }

  async newSession(mode: "manual" | "auto") {
    await this.archive(); // keep the session that's ending
    const at = mode === "manual" ? Date.now() : sessionStartFrom([...this.mine.values()].map((p) => p.at)) ?? Date.now();
    this.set({ sessionMode: mode, sessionStart: mode === "manual" ? at : at - 60_000, catches: [], gambles: [] });
    this.persist();
    Promise.all(this.crewIds().map((pid) => this.backfill(pid))).then(() => {
      for (const pid of this.crewIds()) void this.backfillGambles(pid); this.scanHistory(); this.schedulePublish(true); void this.loadShared(); });
  }
  /** switch to another player's session (keeps a shareable ?player= link) */
  setMe(pid: string) {
    localStorage.setItem(LS_KEY, JSON.stringify({ meId: String(pid) }));
    location.assign(`${location.pathname}?player=${encodeURIComponent(pid)}`);
  }
}

// Hot reload: Vite keeps import.meta.hot.data per module path. The previous store parks itself there; the
// replacement stops it (closing its stream and timers) and takes over all of its data, so the page keeps going.
const previous = import.meta.hot?.data.session as SessionStore | undefined;
previous?.dispose();
export const session = new SessionStore(previous);
if (import.meta.hot) import.meta.hot.data.session = session;
if (import.meta.env.DEV) (window as unknown as { __gfl: SessionStore }).__gfl = session; // for debugging in devtools
export const useSession = () => useSyncExternalStore(session.subscribe, session.get);
