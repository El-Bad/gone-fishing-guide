# GONE Fishing · Session tracker

A local Vite + React + TypeScript app that follows your GONE Fishing play session live:

- **Who's playing:** works out who is in your lobby automatically, with no lobby data in the API. A lobby shares a map and an in-game day:
  - **History scan:** catch ids are one global sequence, so on start the app samples everyone's catches between your first catch of the session and now (about 400–550 cached lookups, throttled to about 8/s) plus a tight window around each of your catches.
  - **Live:** every new catch on the stream is checked the same way.
  - Anyone found on your map + day gets their own catch history compared with yours; players who changed day in lockstep with you are added as crew. You can also add players by name, or dismiss false matches ("Not them").
- **Live catch list:** every fish caught this session by everyone in the crew, appearing within a second or two of the catch (filter by player).
- **Group totals:** fish, weight, species, fish/hour, biggest catch, legendaries, session length; per-player table; per-species table with who caught what.
- **Catch feed:** a live list overlaid on the map. New catches slide in. It's grouped by in-game day, with each fish coloured by tier, a size badge for its species (tiny to record), its weight and its gold value. Hide it with ✕.
- **Value:** each catch's trader gold, using the game's own weight-to-price curves times that catch's bonuses (Fish Whisperer, hotspot, beer, day, golden totem, doubloons, Jeremy Wade). Cooking, totem shop buffs and gambles aren't included. `src/data/goldTable.json` was sampled from gonefishing.gg/fish-curves on 2026-11-20 and matches the site's per-catch values within a few percent. Sort the players by fish, weight or value.
- **Map:** each catch drawn on the top-down map in the player's colour (dot size = weight), over everything the field guide's map shows: structures, Clinket's shop, boat, bait spawns, enemies, deepest water, labels and the depth chart (all on by default, each with a toggle), plus the bait finder. Drag to pan, scroll to zoom. Click a catch in the list to fly to it.
- **Shared lobbies:** the app publishes who is playing together (plus each catch's map position) to the Worker. When anyone in that game opens the app, they see the whole crew and the session's full history at once, without waiting for detection. Removing a player (×) removes them from the shared lobby too. Only public gonefishing.gg data is stored; catches always come from gonefishing.gg's own logs (`worker/lobby.ts`).
- **Stored sessions:** every session with at least one catch is stored on the Worker automatically (solo or with a crew): who played, when (first to last catch), and every catch with its position. The **Sessions** panel lists everyone's past sessions with date, time span, maps, crew and totals, plus how long you've played with each crewmate. **View** shows a past session on the map, feed and stats in place of the live one, **Compare** puts it next to the current session, and **Include** adds its catches to the live view. With the page left open, a catch after a 45-minute break starts a new session. The live session still reads its catches from gonefishing.gg; stored catches are only used for past sessions. Endpoints: `GET /sessions?player=<id>`, `GET /session?id=<id>`.

## Run

```
npm install
npm run dev        # http://127.0.0.1:5173 (Vite) + the Worker on :8787 (wrangler dev, local D1 for shared lobbies)
```

`npm run dev:app` runs only Vite. The app still works then, just without shared lobbies.

**Deploying:** `npm run deploy`. Shared lobbies use the D1 database `gone-fishing` (its id is in `wrangler.jsonc`); the Worker creates its tables on first use.

Your profile defaults to gonefishing.gg profile 98602. Crew, ignored players and session settings are saved in the browser.

## How it gets data

gonefishing.gg's public API has no CORS headers, so the Vite dev server relays a read-only allow-list under `/gf-api` (see `vite.config.ts`): profiles, catch logs and the live catch stream (`/api/liveview/recent/stream`, server-sent events). Positions and depth come from `/api/catch/{id}` for every session catch (cached in the browser; crew catches go ahead of the history scan in the request queue).

- **Session:** starts at your first catch after a 45+ minute break ("Auto"), or press **New session** to count from now. A new catch after a 45-minute break while the page is open starts the next session.
- **Detection rules:** `src/detect.ts` (unit-tested in `src/detect.test.ts`).
- **Shared data:** map images, markers and depth charts are the field guide's (`../source/maps`); fish and bait facts are read from `../data.js`.

```
npm run typecheck
npm test
```

Local only for now: a hosted copy would need a relay like `../proxy-worker.js`.
