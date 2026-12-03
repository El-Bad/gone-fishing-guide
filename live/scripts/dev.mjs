// `npm run dev`: the Worker (wrangler dev on :8787, with a local D1 for shared lobbies) + Vite (:5173, hot reload).
// Vite serves the app and proxies /lobby to the Worker. Ctrl+C stops both.
import { spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const live = join(dirname(fileURLToPath(import.meta.url)), "..");
mkdirSync(join(live, "dist"), { recursive: true }); // wrangler wants the assets folder to exist

const run = (name, cmd) => {
  const p = spawn(cmd, { cwd: live, shell: true, stdio: ["ignore", "pipe", "pipe"] });
  const tag = (line) => line && process.stdout.write(`[${name}] ${line}\n`);
  for (const s of [p.stdout, p.stderr]) {
    let buf = "";
    s.on("data", (d) => { buf += d; const lines = buf.split(/\r?\n/); buf = lines.pop(); lines.forEach(tag); });
  }
  p.on("exit", (code) => { tag(`exited (${code})`); stop(); });
  return p;
};

const procs = [
  run("worker", "npx wrangler dev --port 8787 --local --show-interactive-dev-session=false"),
  run("vite", "npx vite"),
];
let stopping = false;
function stop() {
  if (stopping) return;
  stopping = true;
  for (const p of procs) { try { process.platform === "win32" ? spawn("taskkill", ["/pid", String(p.pid), "/t", "/f"]) : p.kill(); } catch { /* gone */ } }
  setTimeout(() => process.exit(0), 500);
}
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
