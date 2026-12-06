import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// gonefishing.gg's API sends no CORS headers, so the dev server relays it under /gf-api.
// Read-only allow-list: only what this app uses (profiles, catch logs, single catches, the live catch stream).
const ALLOW = /^\/gf-api\/(player\/|catch\/\d+$|liveview\/recent|livegamble\/recent|leaderboard\?|species\?|seasons|challenges)/;

// each build gets an id: baked into the page, and written to /version.json so open pages can see a newer one
const BUILD = new Date().toISOString();
const versionFile = { name: "version-file", apply: "build" as const, generateBundle(this: { emitFile: (f: { type: "asset"; fileName: string; source: string }) => void }) {
  this.emitFile({ type: "asset", fileName: "version.json", source: JSON.stringify({ build: BUILD }) });
} };

export default defineConfig({
  plugins: [react(), versionFile],
  define: { __BUILD__: JSON.stringify(BUILD) },
  // live/public is filled by scripts/prepare-public.mjs (map images from ../source/maps + the field guide)
  publicDir: "public",
  server: {
    port: 5173,
    host: "127.0.0.1",
    fs: { allow: [".."] },
    proxy: {
      // shared lobbies live in the Worker: `npm run dev` also starts it (wrangler dev, local D1) on port 8787
      "/lobby": { target: "http://127.0.0.1:8787", changeOrigin: true },
      "^/sessions?([?]|$)": { target: "http://127.0.0.1:8787", changeOrigin: true }, // stored sessions (same Worker)
      // fish pictures, resized by gonefishing.gg's image service (the Worker does the same, with edge caching)
      "/gf-img": {
        target: "https://gonefishing.gg",
        changeOrigin: true,
        rewrite: (p) => {
          const m = p.match(/^\/gf-img\/(?:(bait)\/)?([A-Za-z0-9]{2,48}\.(?:png|PNG))\?w=(64|96|128)$/);
          return m ? `/_next/image?url=${encodeURIComponent(`/images/${m[1] ? "Bait" : "Fish"}/${m[2]}`)}&w=${m[3]}&q=75` : "/404";
        },
        headers: { "User-Agent": "GONE Fishing field guide (local session tracker)", Accept: "image/webp,image/png" },
      },
      // Steam avatars from our own origin (the Worker does the same; some browsers block avatars.steamstatic.com)
      "/gf-av": { target: "https://avatars.steamstatic.com", changeOrigin: true, rewrite: (p) => p.replace(/^\/gf-av/, "") },
      "/gf-api": {
        target: "https://gonefishing.gg",
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/gf-api/, "/api"),
        headers: { "User-Agent": "GONE Fishing field guide (local session tracker)" },
        bypass: (req) => (ALLOW.test(req.url ?? "") ? undefined : false), // false -> 404
      },
    },
  },
});
