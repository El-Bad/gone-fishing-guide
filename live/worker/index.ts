/// <reference types="@cloudflare/workers-types" />
// Cloudflare Worker: serves the built app + field guide (static assets) and relays gonefishing.gg's public API
// under /gf-api/ (the API has no CORS headers, so browsers can't call it from another site).
// Read-only allow-list, edge-cached so many users don't multiply the load on gonefishing.gg.
// Also /lobby: shared lobbies, so everyone in a game sees the same crew and session (D1, see lobby.ts).

import { handleLobby } from "./lobby";

interface Env { ASSETS: Fetcher; DB: D1Database; LOBBY_ORIGIN?: string }

const UPSTREAM = "https://gonefishing.gg/api/";
const UA = "GONE Fishing session tracker (+https://github.com/El-Bad/gone-fishing-guide)";
const ALLOW = /^(player\/|catch\/\d+$|liveview\/recent|livegamble\/recent|leaderboard$|species$|seasons|challenges)/;

/** seconds to cache each kind of response at the edge */
function ttl(path: string): number {
  if (/^catch\/\d+$/.test(path)) return 1800;        // the catch itself never changes, but its ranks move as fish are caught
  if (path.startsWith("player/search")) return 300;
  if (path.startsWith("seasons") || path.startsWith("challenges") || path.startsWith("leaderboard") || path.startsWith("species")) return 600;
  return 15;                                          // profiles, catch logs, recent feed
}

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === "/lobby" || url.pathname === "/sessions" || url.pathname === "/session") {
      // LOBBY_ORIGIN set: the lobby store is hosted elsewhere for now (D1 over its free quota), pass these through
      if (env.LOBBY_ORIGIN) return fetch(new Request(env.LOBBY_ORIGIN + url.pathname + url.search, req));
      return handleLobby(req, env.DB, ctx); // shared lobbies (worker/lobby.ts)
    }
    if (url.pathname.startsWith("/gf-img/")) return fishImage(url, ctx);
    if (url.pathname.startsWith("/gf-av/")) return avatar(url, ctx);
    if (!url.pathname.startsWith("/gf-api/")) return env.ASSETS.fetch(req);
    if (req.method !== "GET") return new Response("GET only", { status: 405 });

    const path = url.pathname.slice("/gf-api/".length);
    if (!ALLOW.test(path) || path.includes("..")) return new Response("Not an allowed API path", { status: 404 });
    const params = new URLSearchParams(url.search);
    params.delete("t"); // client cache-busters: ignore, so everyone shares the edge cache
    const qs = params.toString();
    const upstream = UPSTREAM + path + (qs ? `?${qs}` : "");

    // live catch stream (server-sent events): pass straight through, never cached
    if (path.startsWith("liveview/recent/stream") || path.startsWith("livegamble/recent/stream")) {
      const up = await fetch(upstream, { headers: { "User-Agent": UA, Accept: "text/event-stream" } });
      return new Response(up.body, { status: up.status, headers: { "Content-Type": up.headers.get("Content-Type") ?? "text/event-stream", "Cache-Control": "no-store" } });
    }

    const cache = caches.default;
    const key = new Request(upstream, { method: "GET" });
    const hit = await cache.match(key);
    if (hit) return hit;

    const up = await fetch(upstream, { headers: { "User-Agent": UA, Accept: "application/json" } });
    const res = new Response(up.body, { status: up.status, headers: { "Content-Type": up.headers.get("Content-Type") ?? "application/json" } });
    if (up.ok || (up.status === 404 && path.startsWith("catch/"))) {
      res.headers.set("Cache-Control", `public, max-age=${up.ok ? ttl(path) : 600}`);
      ctx.waitUntil(cache.put(key, res.clone()));
    } else {
      res.headers.set("Cache-Control", "no-store");
    }
    return res;
  },
};

/**
 * /gf-img/<File>.png?w=64|96|128: a fish picture (/gf-img/bait/<File>.png: a bait picture) from gonefishing.gg, resized by its own image service (a few KB
 * of webp instead of a 0.5 MB png) and cached at the edge for a month.
 */
async function fishImage(url: URL, ctx: ExecutionContext): Promise<Response> {
  const m = url.pathname.slice("/gf-img/".length).match(/^(?:(bait)\/)?([A-Za-z0-9]{2,48}\.(?:png|PNG))$/);
  const w = url.searchParams.get("w") ?? "128";
  if (!m || !["64", "96", "128"].includes(w)) return new Response("Not a fish or bait image", { status: 404 });
  const upstream = `https://gonefishing.gg/_next/image?url=${encodeURIComponent(`/images/${m[1] ? "Bait" : "Fish"}/${m[2]}`)}&w=${w}&q=75`;
  const cache = caches.default;
  const key = new Request(upstream, { method: "GET" });
  const hit = await cache.match(key);
  if (hit) return hit;
  const up = await fetch(upstream, { headers: { "User-Agent": UA, Accept: "image/webp,image/png" } });
  const ok = up.ok && (up.headers.get("Content-Type") ?? "").startsWith("image/");
  const res = new Response(ok ? up.body : null, { status: ok ? 200 : 404, headers: {
    "Content-Type": ok ? up.headers.get("Content-Type")! : "text/plain",
    "Cache-Control": ok ? "public, max-age=2592000, immutable" : "public, max-age=3600",
  } });
  ctx.waitUntil(cache.put(key, res.clone()));
  return res;
}

/**
 * /gf-av/<hash>[_full|_medium].jpg: a Steam avatar, served from this site (some browsers' tracking protection blocks
 * avatars.steamstatic.com, which showed as question marks). Cached at the edge for a week.
 */
async function avatar(url: URL, ctx: ExecutionContext): Promise<Response> {
  const m = url.pathname.slice("/gf-av/".length).match(/^([0-9a-f]{40}(?:_full|_medium)?\.jpg)$/i);
  if (!m) return new Response("Not an avatar", { status: 404 });
  const upstream = `https://avatars.steamstatic.com/${m[1]}`;
  const cache = caches.default;
  const key = new Request(upstream, { method: "GET" });
  const hit = await cache.match(key);
  if (hit) return hit;
  const up = await fetch(upstream, { headers: { "User-Agent": UA } });
  const ok = up.ok && (up.headers.get("Content-Type") ?? "").startsWith("image/");
  const res = new Response(ok ? up.body : null, { status: ok ? 200 : 404, headers: {
    "Content-Type": ok ? up.headers.get("Content-Type")! : "text/plain",
    "Cache-Control": ok ? "public, max-age=604800" : "public, max-age=600",
  } });
  ctx.waitUntil(cache.put(key, res.clone()));
  return res;
}
