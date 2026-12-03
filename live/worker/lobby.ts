/// <reference types="@cloudflare/workers-types" />
// Shared lobbies: the app publishes who is playing together (and where each catch was made), so when any
// member opens the app they see the whole crew and the session's history at once instead of re-detecting it.
//
// Only public data is stored (gonefishing.gg profile ids, names, avatars, catch positions). The catches
// themselves are never taken from here: the app always reads them from gonefishing.gg's own logs, so a bad
// post can at worst add a wrong player (whom the app lets you remove) or move a dot on the map.

export interface LobbyMember { pid: string; name: string; avatar?: string; seen: number }
/** per-catch extras the API only gives one catch at a time: [x, y, depth, gold multiplier] */
export type Extra = [number, number, number | null, number | null];
export interface LobbyData { members: Record<string, LobbyMember>; removed: Record<string, number>; extras: Record<string, Extra> }
export interface Lobby { id: string; start: number; map: string | null; day: number | null; updated: number; data: LobbyData }
export interface Publish {
  player: string; start: number; map: string | null; day: number | null;
  members: { pid: string; name: string; avatar?: string }[]; removed: string[]; extras: Record<string, Extra>;
}

export const LIVE_MS = 45 * 60_000;        // a lobby is "live" while someone published in the last 45 min (= the app's session break)
const REMOVED_MS = 30 * 60_000;            // a member someone removed stays out for 30 min unless they publish themselves
const MAX_EXTRAS = 4000;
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
  return {
    player, start: b.start, members, removed, extras,
    map: str(b.map, 40) || null, day: finite(b.day) && b.day >= 0 && b.day < 10000 ? Math.floor(b.day) : null,
  };
}

/** fold one publish into the lobby it belongs to (or start a new one) */
export function merge(existing: Lobby | null, p: Publish, now: number, newId: () => string): Lobby {
  const l: Lobby = existing
    ? { ...existing, data: { members: { ...existing.data.members }, removed: { ...existing.data.removed }, extras: { ...existing.data.extras } } }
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
  const ids = Object.keys(l.data.extras);
  if (ids.length > MAX_EXTRAS) for (const id of ids.map(Number).sort((a, b) => a - b).slice(0, ids.length - MAX_EXTRAS)) delete l.data.extras[id];
  l.updated = now;
  return l;
}

/** what the app gets back */
export const view = (l: Lobby, withExtras: boolean) => ({
  id: l.id, start: l.start, map: l.map, day: l.day, updated: l.updated,
  members: Object.values(l.data.members).map(({ pid, name, avatar }) => ({ pid, name, ...(avatar ? { avatar } : {}) })),
  ...(withExtras ? { extras: l.data.extras } : {}),
});

// ---------------------------------------------------------------- D1 storage

const SCHEMA = [
  "CREATE TABLE IF NOT EXISTS lobbies (id TEXT PRIMARY KEY, start INTEGER NOT NULL, map TEXT, day INTEGER, updated INTEGER NOT NULL, data TEXT NOT NULL)",
  "CREATE INDEX IF NOT EXISTS lobbies_updated ON lobbies(updated)",
  "CREATE TABLE IF NOT EXISTS lobby_members (pid TEXT NOT NULL, lobby TEXT NOT NULL, PRIMARY KEY (pid, lobby))",
  "CREATE INDEX IF NOT EXISTS lobby_members_lobby ON lobby_members(lobby)",
];
let schemaReady: Promise<unknown> | null = null;
const ensureSchema = (db: D1Database) => (schemaReady ??= db.batch(SCHEMA.map((s) => db.prepare(s))).catch((e) => { schemaReady = null; throw e; }));

type Row = { id: string; start: number; map: string | null; day: number | null; updated: number; data: string };
const fromRow = (r: Row): Lobby => ({ id: r.id, start: r.start, map: r.map, day: r.day, updated: r.updated, data: JSON.parse(r.data) });

/** the most recently active live lobby containing any of these players */
async function findLive(db: D1Database, pids: string[], now: number): Promise<Lobby | null> {
  const r = await db.prepare(
    `SELECT l.* FROM lobbies l JOIN lobby_members m ON m.lobby = l.id
     WHERE m.pid IN (${pids.map(() => "?").join(",")}) AND l.updated > ? ORDER BY l.updated DESC LIMIT 1`,
  ).bind(...pids, now - LIVE_MS).first<Row>();
  return r ? fromRow(r) : null;
}

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });

/** GET /lobby?player=<id>[&lite=1]  ·  POST /lobby (Publish) */
export async function handleLobby(req: Request, db: D1Database, ctx: ExecutionContext): Promise<Response> {
  await ensureSchema(db);
  const now = Date.now();
  if (req.method === "GET") {
    const url = new URL(req.url);
    const player = url.searchParams.get("player") ?? "";
    if (!PID.test(player)) return json({ error: "bad player" }, 400);
    const l = await findLive(db, [player], now);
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

  const existing = await findLive(db, p.members.map((m) => m.pid), now);
  const l = merge(existing, p, now, () => crypto.randomUUID());
  const memberIds = Object.keys(l.data.members);
  await db.batch([
    db.prepare("INSERT OR REPLACE INTO lobbies (id, start, map, day, updated, data) VALUES (?, ?, ?, ?, ?, ?)")
      .bind(l.id, l.start, l.map, l.day, l.updated, JSON.stringify(l.data)),
    db.prepare("DELETE FROM lobby_members WHERE lobby = ?").bind(l.id),
    ...memberIds.map((pid) => db.prepare("INSERT OR IGNORE INTO lobby_members (pid, lobby) VALUES (?, ?)").bind(pid, l.id)),
  ]);
  // now and then, forget lobbies nobody has touched for a week
  if (Math.random() < 0.02) {
    const old = now - 7 * 86_400_000;
    ctx.waitUntil(db.batch([
      db.prepare("DELETE FROM lobby_members WHERE lobby IN (SELECT id FROM lobbies WHERE updated < ?)").bind(old),
      db.prepare("DELETE FROM lobbies WHERE updated < ?").bind(old),
    ]));
  }
  return json({ lobby: view(l, false) });
}
