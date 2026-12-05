// Client for the Worker's shared lobbies (worker/lobby.ts): who is playing together, the session start, and
// catch positions, so every member's app shows the same crew and history straight away.
export type Extra = [x: number, y: number, depth: number | null, mult: number | null];
export type GambleRow = [pid: string, fish: string, before: number, after: number, at: number];
export type CatchRow = [pid: string, fish: string, weight: number, at: number, map: string, day: number, bait: string | null, score: number | null];
export interface SharedLobby {
  id: string; start: number; map: string | null; day: number | null; updated: number;
  members: { pid: string; name: string; avatar?: string }[];
  extras?: Record<string, Extra>;
}
export interface LobbyPublish {
  player: string; start: number; map: string | null; day: number | null;
  members: { pid: string; name: string; avatar?: string }[]; removed: string[]; extras: Record<string, Extra>; catches: Record<string, CatchRow>; gambles: Record<string, GambleRow>;
}
/** a stored session as the list shows it (worker/lobby.ts summary) */
export interface SharedSummary {
  id: string; start: number; end: number; n: number; weight: number; maps: string[]; days: [number, number] | null;
  nGambles?: number; gambleNet?: number;
  members: { pid: string; name: string; avatar?: string; n: number; w: number; g?: number; gnet?: number }[];
}
export interface SharedSession extends SharedSummary { extras: Record<string, Extra>; catches: Record<string, CatchRow>; gambles?: Record<string, GambleRow> }

async function call(init?: RequestInit, query = ""): Promise<SharedLobby | null> {
  try {
    const r = await fetch(`/lobby${query}`, { cache: "no-store", ...init });
    if (!r.ok) return null;
    return ((await r.json()) as { lobby: SharedLobby | null }).lobby;
  } catch {
    return null; // lobby sharing is optional: without the Worker the app works as before
  }
}

/** the live lobby this player is in, if anyone published one; `lite` skips the catch positions */
export const getLobby = (player: string, lite = false) => call(undefined, `?player=${encodeURIComponent(player)}${lite ? "&lite=1" : ""}`);
export const publishLobby = (body: LobbyPublish) =>
  call({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

async function getJson<T>(url: string): Promise<T | null> {
  try {
    const r = await fetch(url, { cache: "no-store" });
    return r.ok ? ((await r.json()) as T) : null;
  } catch {
    return null;
  }
}
/** every stored session this player was in, newest first (null when the Worker can't be reached) */
export const getSessions = async (player: string) =>
  (await getJson<{ sessions: SharedSummary[] }>(`/sessions?player=${encodeURIComponent(player)}`))?.sessions ?? null;
export const getSession = async (id: string) => (await getJson<{ session: SharedSession }>(`/session?id=${encodeURIComponent(id)}`))?.session ?? null;
