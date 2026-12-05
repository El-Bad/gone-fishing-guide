import { useRef, useState } from "react";
import { api } from "./api";

export interface Hit { profileId: string; playerName: string }

/** the one result whose name is exactly what was typed (any case), if there is exactly one */
const exact = (q: string, hits: Hit[]) => {
  const m = hits.filter((h) => h.playerName.trim().toLowerCase() === q.trim().toLowerCase());
  return m.length === 1 ? m[0] : null;
};

/**
 * Player search as you type (debounced). Enter picks the player whose name you typed in full when only one
 * player has that name, even if you press it before the results are in: it searches straight away and picks
 * once they arrive.
 */
export function usePlayerSearch(onPick: (h: Hit) => void, { limit = 10, ids = false } = {}) {
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Hit[]>([]);
  const [busy, setBusy] = useState(false);
  const timer = useRef(0);
  const seq = useRef(0);          // only the newest search may set results
  const enterFor = useRef<string | null>(null); // Enter was pressed for this query before its results came
  const resultsFor = useRef<string | null>(null); // the query the shown results belong to

  const run = async (v: string) => {
    const n = ++seq.current;
    setBusy(true);
    let list: Hit[] = [];
    try { list = (await api.search(v.trim())).suggestions.slice(0, limit).map((s) => ({ profileId: s.profileId, playerName: s.playerName || s.label || s.profileId })); }
    catch { list = []; }
    if (n !== seq.current) return;
    setHits(list);
    resultsFor.current = v;
    setBusy(false);
    if (enterFor.current === v) {
      enterFor.current = null;
      const one = exact(v, list);
      if (one) onPick(one);
    }
  };
  const search = (v: string) => {
    setQ(v);
    enterFor.current = null;
    resultsFor.current = null;
    clearTimeout(timer.current);
    const id = ids ? v.match(/(?:player\/)?(\d{2,})\s*$/)?.[1] : undefined; // a profile number or a gonefishing.gg/player/<id> link
    if (id) { seq.current++; setBusy(false); setHits([{ profileId: id, playerName: `Profile #${id}` }]); return; }
    if (v.trim().length < 2) { seq.current++; setBusy(false); setHits([]); return; }
    timer.current = window.setTimeout(() => void run(v), 250);
  };
  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    if (hits.length === 1 && hits[0].playerName.startsWith("Profile #")) return onPick(hits[0]);
    if (q.trim().length < 2) return;
    if (resultsFor.current === q) { const one = exact(q, hits); if (one) onPick(one); return; }
    // results for what's typed aren't in yet: search now and pick when they arrive
    clearTimeout(timer.current);
    enterFor.current = q;
    void run(q);
  };
  const reset = () => { clearTimeout(timer.current); seq.current++; enterFor.current = null; resultsFor.current = null; setQ(""); setHits([]); setBusy(false); };
  return { q, hits, busy, search, onKeyDown, reset };
}
