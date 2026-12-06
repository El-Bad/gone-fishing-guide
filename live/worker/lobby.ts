/// <reference types="@cloudflare/workers-types" />
// Shared lobbies: the app publishes who is playing together (and where each catch was made), so when any
// member opens the app they see the whole crew and the session's history at once instead of re-detecting it.
//
// Every lobby is also a stored session: its catches are kept, so later anyone in it can list their past
// sessions (/sessions?player=) and open one (/session?id=). Lobbies are kept for good; empty ones are pruned.
//
// Only public data is stored (gonefishing.gg profile ids, names, avatars, catches and their positions). The live
// session never takes catches from here: the app reads them from gonefishing.gg's own logs, so a bad post can at
// worst add a wrong player (whom the app lets you remove), move a dot on the map, or put junk in a past session.

export interface LobbyMember { pid: string; name: string; avatar?: string; seen: number }
/** per-catch extras the API only gives one catch at a time: [x, y, depth, gold multiplier] */
export type Extra = [number, number, number | null, number | null];
/** a catch as published: [player, fish, weight lb, caught at (ms), map, in-game day, bait, bait score] */
export type CatchRow = [string, string, number, number, string, number, string | null, number | null];
/** a gamble as published: [player, fish, gold before, gold after, at (ms)] */
export type GambleRow = [string, string, number, number, number];
export interface LobbyData { members: Record<string, LobbyMember>; removed: Record<string, number>; extras: Record<string, Extra>; catches?: Record<string, CatchRow>; gambles?: Record<string, GambleRow> }
export interface Lobby { id: string; start: number; map: string | null; day: number | null; updated: number; data: LobbyData }
export interface Publish {
  player: string; start: number; map: string | null; day: number | null;
  members: { pid: string; name: string; avatar?: string }[]; removed: string[]; extras: Record<string, Extra>; catches: Record<string, CatchRow>; gambles: Record<string, GambleRow>;
}

export const LIVE_MS = 45 * 60_000;        // a lobby is "live" while someone published in the last 45 min (= the app's session break)
const REMOVED_MS = 6 * 3_600_000;          // a member someone removed stays out (6 h) unless they publish themselves
const MAX_EXTRAS = 4000;
const MAX_CATCHES = 6000;
/** a publish whose session starts this long after the lobby's last catch is a new session (the app's break is 45 min) */
const NEW_SESSION_MS = 30 * 60_000;
const PID = /^\d{1,10}$/;

const finite = (n: unknown): n is number => typeof n === "number" && Number.isFinite(n);
const str = (s: unknown, max: number) => (typeof s === "string" ? s.slice(0, max) : "");

/** check and normalise a POST body; returns an error message instead when it is unusable */
export function validate(body: unknown, now: number): Publish | string {
  if (!body || typeof body !== "object") return "body must be JSON";
  const b = body as Record<string, unknown>;
  const player = String(b.player ?? "");
  if (!PID.test(player)) return "bad player";
  if (!finite(b.start) || b.start > now + 60_000 || b.start < now - 24 * 3_600_000) return "bad start";
  if (!Array.isArray(b.members) || b.members.length < 1 || b.members.length > 10) return "members: 1-10";
  const members: Publish["members"] = [];
  for (const m of b.members as Record<string, unknown>[]) {
    const pid = String(m?.pid ?? "");
    if (!PID.test(pid)) return "bad member pid";
    const avatar = str(m.avatar, 300);
    members.push({ pid, name: str(m.name, 40) || `Player ${pid}`, ...(avatar.startsWith("https://avatars.steamstatic.com/") ? { avatar } : {}) });
  }
  if (!members.some((m) => m.pid === player)) return "publisher must be a member";
  const removed = (Array.isArray(b.removed) ? b.removed : []).map(String).filter((p) => PID.test(p) && p !== player).slice(0, 20);
  const extras: Record<string, Extra> = {};
  const ex = b.extras && typeof b.extras === "object" ? Object.entries(b.extras as Record<string, unknown>) : [];
  if (ex.length > 600) return "too many extras";
  for (const [id, v] of ex) {
    if (!/^\d{1,12}$/.test(id) || !Array.isArray(v) || !finite(v[0]) || !finite(v[1])) continue;
    extras[id] = [v[0], v[1], finite(v[2]) ? v[2] : null, finite(v[3]) && v[3] > 0 && v[3] < 10 ? v[3] : null];
  }
  const ids = new Set(members.map((m) => m.pid));
  const catches: Record<string, CatchRow> = {};
  const cs = b.catches && typeof b.catches === "object" ? Object.entries(b.catches as Record<string, unknown>) : [];
  if (cs.length > 600) return "too many catches";
  for (const [id, v] of cs) {
    if (!/^\d{1,12}$/.test(id) || !Array.isArray(v)) continue;
    const [pid, fish, w, at, map, day, bait, score] = v as unknown[];
    if (!ids.has(String(pid)) || !finite(w) || w <= 0 || w > 1e6 || !finite(at) || at < b.start - 2 * 3_600_000 || at > now + 5 * 60_000) continue;
    const f = str(fish, 40), m = str(map, 40);
    if (!f || !m) continue;
    catches[id] = [String(pid), f, w, at, m, finite(day) && day >= 0 && day < 10000 ? Math.floor(day) : 0, str(bait, 40) || null, finite(score) ? score : null];
  }
  const gambles: Record<string, GambleRow> = {};
  const gs = b.gambles && typeof b.gambles === "object" ? Object.entries(b.gambles as Record<string, unknown>) : [];
  if (gs.length > 600) return "too many gambles";
  const gold = (n: unknown): n is number => finite(n) && n >= 0 && n < 1e7;
  for (const [id, v] of gs) {
    if (!/^\d{1,12}$/.test(id) || !Array.isArray(v)) continue;
    const [pid, fish, before, after, at] = v as unknown[];
    if (!ids.has(String(pid)) || !gold(before) || !gold(after) || !finite(at) || at < b.start - 2 * 3_600_000 || at > now + 5 * 60_000) continue;
    const f = str(fish, 40);
    if (f) gambles[id] = [String(pid), f, before, after, at];
  }
  return {
    player, start: b.start, members, removed, extras, catches, gambles,
    map: str(b.map, 40) || null, day: finite(b.day) && b.day >= 0 && b.day < 10000 ? Math.floor(b.day) : null,
  };
}

/** fold one publish into the lobby it belongs to (or start a new one) */
export function merge(existing: Lobby | null, p: Publish, now: number, newId: () => string): Lobby {
  const l: Lobby = existing
    ? { ...existing, data: { members: { ...existing.data.members }, removed: { ...existing.data.removed }, extras: { ...existing.data.extras }, catches: { ...existing.data.catches }, gambles: { ...existing.data.gambles } } }
    : { id: newId(), start: p.start, map: null, day: null, updated: now, data: { members: {}, removed: {}, extras: {} } };
  l.start = Math.min(l.start, p.start);
  if (p.map) l.map = p.map;
  if (p.day != null) l.day = p.day;
  for (const pid of p.removed) { l.data.removed[pid] = now; delete l.data.members[pid]; }
  for (const m of p.members) {
    const out = l.data.removed[m.pid];
    if (m.pid !== p.player && out && now - out < REMOVED_MS) continue; // someone said they're not in this lobby
    if (m.pid === p.player) delete l.data.removed[m.pid];               // you're back: you publish yourself
    l.data.members[m.pid] = { pid: m.pid, name: m.name, ...(m.avatar ? { avatar: m.avatar } : {}), seen: now };
  }
  for (const [pid, at] of Object.entries(l.data.removed)) if (now - at > 2 * REMOVED_MS) delete l.data.removed[pid];
  Object.assign(l.data.extras, p.extras);
  l.data.catches = { ...l.data.catches, ...p.catches };
  l.data.gambles = { ...l.data.gambles, ...p.gambles };
  cap(l.data.gambles, MAX_CATCHES);
  cap(l.data.extras, MAX_EXTRAS);
  cap(l.data.catches, MAX_CATCHES);
  l.updated = now;
  return l;
}
/** keep the newest `max` entries (catch ids grow over time) */
function cap(o: Record<string, unknown>, max: number) {
  const ids = Object.keys(o);
  if (ids.length > max) for (const id of ids.map(Number).sort((a, b) => a - b).slice(0, ids.length - max)) delete o[id];
}

/** time of the lobby's newest catch (its start when it has none yet) */
export const lastCatch = (l: Lobby) => Object.values(l.data.catches ?? {}).reduce((a, c) => Math.max(a, c[3]), l.start);
/** still going: someone published lately and someone caught a fish lately (an open tab alone doesn't keep a session going) */
export const isLive = (l: Lobby, now: number) => l.updated > now - LIVE_MS && lastCatch(l) > now - LIVE_MS;
/** does this publish carry on the lobby's session, or is it a new session by the same people? */
export const continues = (l: Lobby, p: Publish) => p.start <= lastCatch(l) + NEW_SESSION_MS;

/** fold a lobby that only held part of this crew (say, someone solo before they were found) into the main one */
export function absorb(into: Lobby, other: Lobby): Lobby {
  const members = { ...other.data.members };
  for (const [pid, m] of Object.entries(into.data.members)) if (!members[pid] || m.seen >= members[pid].seen) members[pid] = m;
  for (const pid of Object.keys(into.data.removed)) delete members[pid];
  const l: Lobby = {
    ...into, start: Math.min(into.start, other.start),
    data: { members, removed: into.data.removed, extras: { ...other.data.extras, ...into.data.extras }, catches: { ...other.data.catches, ...into.data.catches }, gambles: { ...other.data.gambles, ...into.data.gambles } },
  };
  cap(l.data.extras, MAX_EXTRAS);
  cap(l.data.catches!, MAX_CATCHES);
  return l;
}

/** catches by current members only (someone removed from the lobby takes their catches with them) */
const memberCatches = (l: Lobby) => Object.entries(l.data.catches ?? {}).filter(([, c]) => l.data.members[c[0]]);
const memberGambles = (l: Lobby) => Object.entries(l.data.gambles ?? {}).filter(([, g]) => l.data.members[g[0]]);

/** the row the session list shows: when it ran (first to last catch), who caught what, where */
export function summary(l: Lobby) {
  const cs = memberCatches(l).map(([, c]) => c);
  const per: Record<string, { n: number; w: number }> = {};
  let start = Infinity, end = 0, w = 0, dmin = Infinity, dmax = 0;
  const maps = new Map<string, number>();
  for (const c of cs) {
    (per[c[0]] ??= { n: 0, w: 0 }).n++;
    per[c[0]].w += c[2];
    w += c[2];
    start = Math.min(start, c[3]); end = Math.max(end, c[3]);
    maps.set(c[4], (maps.get(c[4]) ?? 0) + 1);
    if (c[5]) { dmin = Math.min(dmin, c[5]); dmax = Math.max(dmax, c[5]); }
  }
  const gper: Record<string, { n: number; net: number }> = {};
  let gn = 0, gnet = 0;
  for (const [, g] of memberGambles(l)) {
    const d = g[3] - g[2];
    (gper[g[0]] ??= { n: 0, net: 0 }).n++;
    gper[g[0]].net += d;
    gn++; gnet += d;
  }
  const r1 = (n: number) => Math.round(n * 10) / 10;
  return {
    id: l.id, start: cs.length ? start : l.start, end: cs.length ? end : l.start, n: cs.length, weight: Math.round(w * 10) / 10,
    maps: [...maps.entries()].sort((a, b) => b[1] - a[1]).map(([m]) => m),
    days: dmax ? [dmin, dmax] : null,
    nGambles: gn, gambleNet: r1(gnet),
    members: Object.values(l.data.members).map(({ pid, name, avatar }) => ({ pid, name, ...(avatar ? { avatar } : {}), n: per[pid]?.n ?? 0, w: r1(per[pid]?.w ?? 0), g: gper[pid]?.n ?? 0, gnet: r1(gper[pid]?.net ?? 0) })),
  };
}
export type Summary = ReturnType<typeof summary>;

/** what the app gets back */
export const view = (l: Lobby, withExtras: boolean) => ({
  id: l.id, start: l.start, map: l.map, day: l.day, updated: l.updated,
  members: Object.values(l.data.members).map(({ pid, name, avatar }) => ({ pid, name, ...(avatar ? { avatar } : {}) })),
  ...(withExtras ? { extras: l.data.extras } : {}),
});
/** a whole stored session: its summary plus every catch and position */
export const full = (l: Lobby) => ({ ...summary(l), extras: l.data.extras, catches: Object.fromEntries(memberCatches(l)), gambles: Object.fromEntries(memberGambles(l)) });

// ---------------------------------------------------------------- D1 storage

const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS lobbies (id TEXT PRIMARY KEY, start INTEGER NOT NULL, map TEXT, day INTEGER, updated INTEGER NOT NULL, data TEXT NOT NULL)",
  "CREATE INDEX IF NOT EXISTS lobbies_updated ON lobbies(updated)",
  "CREATE TABLE IF NOT EXISTS lobby_members (pid TEXT NOT NULL, lobby TEXT NOT NULL, PRIMARY KEY (pid, lobby))",
  "CREATE INDEX IF NOT EXISTS lobby_members_lobby ON lobby_members(lobby)",
  // per-lobby summary for the session list, so listing doesn't parse every lobby's catches
  "CREATE TABLE IF NOT EXISTS lobby_summary (id TEXT PRIMARY KEY, start INTEGER NOT NULL, end INTEGER NOT NULL, n INTEGER NOT NULL, data TEXT NOT NULL)",
];
let schemaReady: Promise<unknown> | null = null;
const ensureSchema = (db: D1Database) => (schemaReady ??= db.batch(SCHEMA.map((s) => db.prepare(s))).catch((e) => { schemaReady = null; throw e; }));

type Row = { id: string; start: number; map: string | null; day: number | null; updated: number; data: string };
const fromRow = (r: Row): Lobby => ({ id: r.id, start: r.start, map: r.map, day: r.day, updated: r.updated, data: JSON.parse(r.data) });

/**
 * live lobbies containing any of these players, most recently active first.
 * Recent lobbies first (the `updated` index: only the handful published to in the last 45 min), then membership:
 * D1 bills every row read, and joining from the players' side read every lobby they were ever in (thousands).
 */
async function findLive(db: D1Database, pids: string[], now: number): Promise<Lobby[]> {
  const r = await db.prepare(
    `SELECT l.* FROM lobbies l INDEXED BY lobbies_updated WHERE l.updated > ?
     AND EXISTS (SELECT 1 FROM lobby_members m WHERE m.lobby = l.id AND m.pid IN (${pids.map(() => "?").join(",")}))
     ORDER BY l.updated DESC LIMIT 10`,
  ).bind(now - LIVE_MS, ...pids).all<Row>();
  return r.results.map(fromRow).filter((l) => isLive(l, now));
}

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });

/**
 * GET /lobby?player=<id>[&lite=1]  ·  POST /lobby (Publish)
 * GET /sessions?player=<id>   the player's stored sessions (summaries, newest first)
 * GET /session?id=<lobby id>  one stored session with all its catches
 */
export async function handleLobby(req: Request, db: D1Database, ctx: ExecutionContext): Promise<Response> {
  await ensureSchema(db);
  const now = Date.now();
  const url = new URL(req.url);
  if (url.pathname === "/sessions") {
    const player = url.searchParams.get("player") ?? "";
    if (!PID.test(player)) return json({ error: "bad player" }, 400);
    const r = await db.prepare(
      `SELECT s.data FROM lobby_summary s JOIN lobby_members m ON m.lobby = s.id WHERE m.pid = ? AND s.n > 0 ORDER BY s.start DESC LIMIT 300`,
    ).bind(player).all<{ data: string }>();
    return json({ sessions: r.results.map((x) => JSON.parse(x.data)) });
  }
  if (url.pathname === "/session") {
    const id = url.searchParams.get("id") ?? "";
    if (!/^[\w-]{1,64}$/.test(id)) return json({ error: "bad id" }, 400);
    const r = await db.prepare("SELECT * FROM lobbies WHERE id = ?").bind(id).first<Row>();
    return r ? json({ session: full(fromRow(r)) }) : json({ error: "not found" }, 404);
  }
  if (req.method === "GET") {
    const player = url.searchParams.get("player") ?? "";
    if (!PID.test(player)) return json({ error: "bad player" }, 400);
    const l = (await findLive(db, [player], now))[0];
    if (!l || !l.data.members[player]) return json({ lobby: null });
    return json({ lobby: view(l, url.searchParams.get("lite") !== "1") });
  }
  if (req.method !== "POST") return json({ error: "GET or POST" }, 405);
  const text = await req.text();
  if (text.length > 200_000) return json({ error: "too large" }, 413);
  let body: unknown;
  try { body = JSON.parse(text); } catch { return json({ error: "bad JSON" }, 400); }
  const p = validate(body, now);
  if (typeof p === "string") return json({ error: p }, 400);

  // the live lobby this publish belongs to; other live lobbies holding only part of this crew are merged into it
  const crew = new Set(p.members.map((m) => m.pid));
  const live = (await findLive(db, [...crew], now)).filter((l) => continues(l, p));
  let existing = live[0] ?? null;
  // nothing to join and nothing caught lately (an app left open after the session ended): store nothing. Each of these
  // used to start a new empty lobby, every 30 s per open app; thousands of them made every lookup slow and costly.
  const newest = Object.values(p.catches).reduce((a, c) => Math.max(a, c[3]), 0);
  if (!existing && newest < now - LIVE_MS) return json({ lobby: null });
  const absorbed = live.slice(1).filter((o) => Object.keys(o.data.members).every((pid) => crew.has(pid)));
  for (const o of absorbed) existing = absorb(existing!, o);
  const l = merge(existing, p, now, () => crypto.randomUUID());
  const memberIds = Object.keys(l.data.members);
  const sum = summary(l);
  await db.batch([
    db.prepare("INSERT OR REPLACE INTO lobbies (id, start, map, day, updated, data) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(l.id, l.start, l.map, l.day, l.updated, JSON.stringify(l.data)),
    db.prepare("INSERT OR REPLACE INTO lobby_summary (id, start, end, n, data) VALUES (?, ?, ?, ?, ?)")
      .bind(l.id, sum.start, sum.end, sum.n, JSON.stringify(sum)),
    db.prepare("DELETE FROM lobby_members WHERE lobby = ?").bind(l.id),
    ...memberIds.map((pid) => db.prepare("INSERT OR IGNORE INTO lobby_members (pid, lobby) VALUES (?, ?)").bind(pid, l.id)),
    ...absorbed.flatMap((o) => ["lobbies", "lobby_summary"].map((t) => db.prepare(`DELETE FROM ${t} WHERE id = ?`).bind(o.id))
      .concat(db.prepare("DELETE FROM lobby_members WHERE lobby = ?").bind(o.id))),
  ]);
  // now and then, forget lobbies that ended a day ago without a single catch (sessions with catches are kept)
  if (Math.random() < 0.02) {
    const old = now - 86_400_000;
    const empty = "SELECT l.id FROM lobbies l LEFT JOIN lobby_summary s ON s.id = l.id WHERE l.updated < ? AND COALESCE(s.n, 0) = 0";
    ctx.waitUntil(db.batch([
      db.prepare(`DELETE FROM lobby_members WHERE lobby IN (${empty})`).bind(old),
      db.prepare(`DELETE FROM lobby_summary WHERE id IN (${empty})`).bind(old),
      db.prepare(`DELETE FROM lobbies WHERE id IN (${empty})`).bind(old),
    ]));
  }
  return json({ lobby: view(l, false) });
}
