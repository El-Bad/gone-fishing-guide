// Turn an exported session file into SQL that adds it to the stored sessions (D1), using the Worker's own summary.
// npx vite-node scripts/session-to-sql.ts <session.json> <out.sql> [--id <stored session id to replace>] [--gambles]
//   then  npx wrangler d1 execute DB --remote --file <out.sql>
// --gambles also fetches each player's gamble history from gonefishing.gg and keeps the ones made during the session.
import { readFileSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { summary, type Lobby, type CatchRow, type Extra, type GambleRow } from "../worker/lobby";
const args = process.argv.slice(2);
const [file, out] = args;
const replaceId = args.includes("--id") ? args[args.indexOf("--id") + 1] : null;
const withGambles = args.includes("--gambles");
const r = JSON.parse(readFileSync(file, "utf8"));
if (r.kind !== "gone-fishing-session") throw new Error("not a session file");
const catches: Record<string, CatchRow> = {}, extras: Record<string, Extra> = {};
for (const c of r.catches) {
  catches[c.id] = [String(c.pid), c.fish, c.weight, c.at, c.map, c.day ?? 0, c.bait ?? null, c.score ?? null];
  if (c.x != null && c.y != null) extras[c.id] = [c.x, c.y, c.depth ?? null, c.mult ?? null];
}
const gambles: Record<string, GambleRow> = {};
for (const g of r.gambles ?? []) gambles[g.id] = [String(g.pid), g.fish, g.before, g.after, g.at];
if (withGambles) {
  for (const m of r.crew) {
    const res = await fetch(`https://gonefishing.gg/api/player/${m.pid}?include=gambles`, { headers: { "User-Agent": "GONE Fishing session tracker (session import)" } });
    const all = ((await res.json()) as { gambles?: { allGambles?: { id: number; fish_type: string; before_price: number; after_price: number; created_at: string }[] } }).gambles?.allGambles ?? [];
    for (const g of all) {
      const at = Date.parse(g.created_at);
      if (at >= r.start - 5 * 60_000 && at <= r.end + 45 * 60_000) gambles[g.id] = [String(m.pid), g.fish_type, +g.before_price, +g.after_price, at];
    }
  }
}
const members: Lobby["data"]["members"] = {};
for (const m of r.crew) members[m.pid] = { pid: String(m.pid), name: m.name, ...(m.avatar?.startsWith("https://avatars.steamstatic.com/") ? { avatar: m.avatar } : {}), seen: r.end };
const days = r.catches.map((c: { day: number }) => c.day).filter(Boolean);
const l: Lobby = { id: replaceId ?? randomUUID(), start: r.start, map: r.maps[0] ?? null, day: days.length ? Math.max(...days) : null, updated: r.end, data: { members, removed: {}, extras, catches, gambles } };
const sum = summary(l);
const q = (s: string) => `'${s.replace(/'/g, "''")}'`;
const sql = [
  ...(replaceId ? ["lobbies", "lobby_summary"].map((t) => `DELETE FROM ${t} WHERE id = ${q(l.id)};`).concat(`DELETE FROM lobby_members WHERE lobby = ${q(l.id)};`) : []),
  `INSERT INTO lobbies (id, start, map, day, updated, data) VALUES (${q(l.id)}, ${l.start}, ${l.map ? q(l.map) : "NULL"}, ${l.day ?? "NULL"}, ${l.updated}, ${q(JSON.stringify(l.data))});`,
  `INSERT INTO lobby_summary (id, start, end, n, data) VALUES (${q(l.id)}, ${sum.start}, ${sum.end}, ${sum.n}, ${q(JSON.stringify(sum))});`,
  ...Object.keys(members).map((pid) => `INSERT INTO lobby_members (pid, lobby) VALUES (${q(pid)}, ${q(l.id)});`),
].join("\n");
writeFileSync(out, sql);
console.log(l.id, sum.n, "catches", sum.nGambles, "gambles", sum.gambleNet, "net", sum.members.map((m) => `${m.name}:${m.n}`).join(" "), new Date(sum.start).toLocaleString(), "→", new Date(sum.end).toLocaleString(), (sql.length / 1024).toFixed(0) + " KB");
