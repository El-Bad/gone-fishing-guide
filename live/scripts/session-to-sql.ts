// Turn an exported session file into SQL that adds it to the stored sessions (D1), using the Worker's own summary.
// npx vite-node scripts/session-to-sql.ts <session.json> <out.sql>  then  npx wrangler d1 execute DB --remote --file <out.sql>
import { readFileSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { summary, type Lobby, type CatchRow, type Extra } from "../worker/lobby";
const [file, out] = process.argv.slice(2);
const r = JSON.parse(readFileSync(file, "utf8"));
if (r.kind !== "gone-fishing-session") throw new Error("not a session file");
const catches: Record<string, CatchRow> = {}, extras: Record<string, Extra> = {};
for (const c of r.catches) {
  catches[c.id] = [String(c.pid), c.fish, c.weight, c.at, c.map, c.day ?? 0, c.bait ?? null, c.score ?? null];
  if (c.x != null && c.y != null) extras[c.id] = [c.x, c.y, c.depth ?? null, c.mult ?? null];
}
const members: Lobby["data"]["members"] = {};
for (const m of r.crew) members[m.pid] = { pid: String(m.pid), name: m.name, ...(m.avatar?.startsWith("https://avatars.steamstatic.com/") ? { avatar: m.avatar } : {}), seen: r.end };
const days = r.catches.map((c: { day: number }) => c.day).filter(Boolean);
const l: Lobby = { id: randomUUID(), start: r.start, map: r.maps[0] ?? null, day: days.length ? Math.max(...days) : null, updated: r.end, data: { members, removed: {}, extras, catches } };
const sum = summary(l);
const q = (s: string) => `'${s.replace(/'/g, "''")}'`;
const sql = [
  `INSERT INTO lobbies (id, start, map, day, updated, data) VALUES (${q(l.id)}, ${l.start}, ${l.map ? q(l.map) : "NULL"}, ${l.day ?? "NULL"}, ${l.updated}, ${q(JSON.stringify(l.data))});`,
  `INSERT INTO lobby_summary (id, start, end, n, data) VALUES (${q(l.id)}, ${sum.start}, ${sum.end}, ${sum.n}, ${q(JSON.stringify(sum))});`,
  ...Object.keys(members).map((pid) => `INSERT INTO lobby_members (pid, lobby) VALUES (${q(pid)}, ${q(l.id)});`),
].join("\n");
writeFileSync(out, sql);
console.log(l.id, sum.n, "catches", sum.members.map((m) => `${m.name}:${m.n}`).join(" "), new Date(sum.start).toLocaleString(), "→", new Date(sum.end).toLocaleString(), (sql.length / 1024).toFixed(0) + " KB");
