// Client for the Worker's shared lobbies (worker/lobby.ts): who is playing together, the session start, and
// catch positions, so every member's app shows the same crew and history straight away.
export type Extra = [x: number, y: number, depth: number | null, mult: number | null];
export interface SharedLobby {
  id: string; start: number; map: string | null; day: number | null; updated: number;
  members: { pid: string; name: string; avatar?: string }[];
  extras?: Record<string, Extra>;
}
export interface LobbyPublish {
  player: string; start: number; map: string | null; day: number | null;
  members: { pid: string; name: string; avatar?: string }[]; removed: string[]; extras: Record<string, Extra>;
}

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
